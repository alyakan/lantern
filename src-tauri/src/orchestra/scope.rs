//! What a coordinator may allow for a thread (`allow_thread_request`), decided in code and not left to the coordinator's judgment:
//! reading and searching files inside the thread's own folder, a few plain shell commands that print files, read-only git on a
//! repository inside the folder, and the project's test runs pinned to the folder. Nothing here installs, publishes, builds, writes
//! on purpose, reaches the network or leaves the folder; the rest is the user's to allow.
//!
//! What is allowed is allowed with its eyes open: a test run runs code the thread wrote, git runs the filters and monitors a
//! repository's config names (the thread may have set them), and a file is read whatever it holds (`.env` too). The user chose that
//! for the switch; what stays out is whatever leaves the folder or changes the machine.

use serde_json::Value;
use std::path::{Component, Path, PathBuf};

mod shell;

/// Shell commands that read files and print them, and take paths.
const SHELL_READ: &[&str] = &["ls", "cat", "head", "tail", "wc"];

/// Whether a file system entry is something a reader can't get stuck on or be fooled by: a directory, or a regular file with one
/// name. A FIFO blocks a reader for ever; a second name (a hard link) can lead to a file outside the folder, which canonicalising
/// a path can't see.
#[cfg(unix)]
fn plain_entry(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    meta.is_dir() || (meta.is_file() && meta.nlink() == 1)
}
#[cfg(not(unix))]
fn plain_entry(meta: &std::fs::Metadata) -> bool {
    meta.is_dir() || meta.is_file()
}

/// Whether `path` (as a tool was given it) names something inside `folder`. It must be absolute: a relative path is read against
/// the directory the thread's shell is in at that moment (a `cd` earlier keeps), which is not necessarily the folder. No `..`, no
/// `~`, and where it really is (a link inside the folder to somewhere else is not inside it) when it exists, and then a plain
/// file or a directory (see `plain_entry`).
fn within(folder: &Path, path: &str) -> bool {
    if path.is_empty() || path.starts_with('~') || path.contains('\0') {
        return false;
    }
    let full = Path::new(path);
    if !full.is_absolute() || full.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    let Ok(root) = std::fs::canonicalize(folder) else { return false };
    if !full.starts_with(folder) && !full.starts_with(&root) {
        return false;
    }
    // Where the nearest part of it that exists really is (a path that doesn't exist yet may still run through a link). A link that
    // can't be resolved (it goes nowhere, or round in a circle) is not "a part that doesn't exist": it is something to refuse.
    for (n, part) in full.ancestors().enumerate() {
        match std::fs::canonicalize(part) {
            Ok(real) => return real.starts_with(&root) && (n > 0 || std::fs::symlink_metadata(&real).is_ok_and(|m| plain_entry(&m))),
            Err(_) if std::fs::symlink_metadata(part).is_ok() => return false,
            Err(_) => {}
        }
    }
    false
}

/// How many entries of a search root are looked at before giving up (a very large tree is left to the user).
const WALK_LIMIT: usize = 20_000;

/// Whether nothing under `dir` is a link that leads out of `folder` (a pattern with a wildcard can match one, and the search would
/// then read what is outside), a file with a second name or a FIFO (see `plain_entry`). Links are not followed, only checked; too
/// large a tree to check counts as not checked.
fn no_link_out(folder: &Path, dir: &str) -> bool {
    let Ok(root) = std::fs::canonicalize(folder) else { return false };
    let mut pending = vec![PathBuf::from(dir)];
    let mut seen = 0usize;
    while let Some(at) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&at) else { continue };
        for entry in entries {
            seen += 1;
            let Ok(entry) = entry else { return false };
            let Ok(meta) = entry.metadata() else { return false };
            if seen > WALK_LIMIT {
                return false;
            }
            if meta.is_symlink() {
                match std::fs::canonicalize(entry.path()) {
                    Ok(real) if real.starts_with(&root) => {}
                    _ => return false,
                }
            } else if !plain_entry(&meta) {
                return false;
            } else if meta.is_dir() {
                pending.push(entry.path());
            }
        }
    }
    true
}

/// A glob or pattern for paths, searched from `base` (the tool's absolute `path`): relative to it, never up or home, and the
/// directories it names before its first wildcard are inside the folder too (a link there could lead out of it).
pub(super) fn glob_ok(folder: &Path, base: &str, pattern: &str) -> bool {
    // `..`, `~` and a backslash anywhere, not only as a whole segment: a brace alternative (`{../..,a}/*`) expands to them, and so
    // does one that starts with a slash (`{/etc,a}/*`).
    if pattern.starts_with('/') || pattern.contains("{/") || pattern.contains(",/") || pattern.contains(['~', '\\', '\0']) || pattern.contains("..") {
        return false;
    }
    let mut at = PathBuf::from(base);
    at.extend(pattern.split('/').take_while(|part| !part.contains(['*', '?', '[', '{'])).filter(|d| !d.is_empty()));
    within(folder, &at.to_string_lossy())
}

/// A search (Grep, Glob) from the absolute directory `path`: inside the folder and holding no link that leads out of it.
fn search_ok(folder: &Path, path: Option<&str>) -> bool {
    path.is_some_and(|p| within(folder, p) && no_link_out(folder, p))
}

/// The options of each read-only command that only change what it prints: none that follows a link (`ls -L`, `-H`), recurses
/// (`ls -R`) or follows a file (`tail -f`).
fn shell_flag(program: &str, arg: &str) -> bool {
    let letters = match program {
        "ls" => "alhdtSrA1",
        "cat" => "nbs",
        "head" | "tail" => "ncq",
        "wc" => "lwcm",
        _ => "",
    };
    arg.len() > 1 && arg.starts_with('-') && arg[1..].chars().all(|c| letters.contains(c))
}

/// A word of a test name filter: letters, digits, underscore and colon (`orchestra::tests::a_name`).
fn filter_word(w: &str) -> bool {
    !w.is_empty() && w.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == ':')
}

fn digits(w: &str) -> bool {
    !w.is_empty() && w.chars().all(|c| c.is_ascii_digit())
}

/// The options of each git command that only change what it prints, never one that runs a program (`--ext-diff`, `--textconv`,
/// `-O`), writes a file (`--output`), reads outside the repository (`--no-index`) or points git somewhere else.
fn git_flag(sub: &str, flag: &str) -> bool {
    let flags: &[&str] = match sub {
        "status" => &["-s", "--short", "-b", "--branch", "--porcelain", "--porcelain=v1", "--porcelain=v2"],
        "diff" => &["--stat", "--shortstat", "--numstat", "--name-only", "--name-status", "--cached", "--staged", "--no-color", "--summary", "--patch", "-p", "--no-patch", "-w", "--ignore-all-space"],
        "log" => &["--oneline", "--graph", "--decorate", "--stat", "--name-only", "--name-status", "--no-color", "-p", "--patch", "--all", "--merges", "--no-merges", "--first-parent", "--abbrev-commit"],
        "show" => &["--stat", "--name-only", "--name-status", "--no-color", "--oneline", "-s", "--no-patch", "--summary", "-p", "--patch"],
        "blame" => &["-w", "-s", "-e", "-l"],
        "rev-parse" => &["--short", "--abbrev-ref", "--verify", "--show-toplevel", "--is-inside-work-tree", "--symbolic-full-name", "--quiet"],
        "branch" => &["--list", "-a", "--all", "-r", "--remotes", "-v", "-vv", "--verbose"],
        _ => &[],
    };
    flags.contains(&flag)
        || (sub == "log" && (flag.strip_prefix('-').is_some_and(digits) || flag.strip_prefix("-n").is_some_and(digits) || flag.strip_prefix("--max-count=").is_some_and(digits)))
}

/// A revision, range or pathspec for git: not an option, not pathspec magic (`:/`, `:(top)`), not up out of the repository, and an
/// absolute path only inside the folder.
fn git_word(word: &str, folder: &Path) -> bool {
    !word.starts_with(['-', ':']) && !word.split('/').any(|part| part == "..") && (!word.starts_with('/') || within(folder, word))
}

/// The contents of a file of a repository, `None` when it isn't there, and an error when it is there and can't be read.
fn read_text(path: &Path) -> Result<Option<String>, ()> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(()),
    }
}

/// The path in a one-line pointer file, resolved against `base` when it is relative: `gitdir: <path>` when `key` is "gitdir: " and
/// the bare path in a `commondir` file's case (`key` ""). Read only the way git writes it: the one line, its line end, nothing
/// else, and no space around the path. Anything git might read differently is refused, not guessed at.
fn pointed_at(text: &str, key: &str, base: &Path) -> Option<PathBuf> {
    let line = text.strip_suffix("\r\n").or_else(|| text.strip_suffix('\n')).unwrap_or(text);
    let path = line.strip_prefix(key)?;
    if path.is_empty() || path.contains(['\n', '\r']) || path.trim() != path {
        return None;
    }
    let path = Path::new(path);
    std::fs::canonicalize(if path.is_absolute() { path.to_path_buf() } else { base.join(path) }).ok()
}

/// Whether a repository's config text names a file to read in or a work tree to use (`[include]`, `[includeIf ...]`, `core.worktree`):
/// where git would be sent to somewhere this check never looked. Any mention counts, in any case and spacing.
fn config_redirects(text: &str) -> bool {
    text.to_ascii_lowercase().lines().any(|line| {
        let line = line.trim();
        let (header, body) = match line.strip_prefix('[') {
            Some(rest) => (rest.split(']').next().unwrap_or(rest).trim(), rest.rsplit_once(']').map_or("", |(_, after)| after.trim())),
            None => ("", line),
        };
        header.starts_with("include") || body.strip_prefix("worktree").is_some_and(|rest| rest.trim_start().is_empty() || rest.trim_start().starts_with('='))
    })
}

/// Whether the `.git` of the folder `repo` (inside `folder`) is the project's own repository, whose real git common directory is
/// `common`, and nothing in it sends git somewhere else:
/// - a `.git` directory must be the common directory itself (the folder is the project's own checkout);
/// - a worktree's `.git` file must name `<common>/worktrees/<name>`, whose `commondir` leads back to `<common>` and whose `gitdir`
///   leads back to this very `.git` file;
/// - the common directory borrows no objects (`objects/info/alternates`), and neither its config nor the worktree's reads another
///   file or sets a work tree. All read as files: git is not run.
fn git_dir_ok(folder: &Path, repo: &str, common: Option<&Path>) -> bool {
    let Some(common) = common.and_then(|c| std::fs::canonicalize(c).ok()) else { return false };
    let dot_git = Path::new(repo).join(".git");
    if !within(folder, &dot_git.to_string_lossy()) {
        return false;
    }
    let Ok(meta) = std::fs::symlink_metadata(&dot_git) else { return false };
    let mut configs = vec![common.join("config")];
    if meta.is_dir() {
        if std::fs::canonicalize(&dot_git).ok().as_deref() != Some(common.as_path()) {
            return false;
        }
        // The checkout's own per-worktree config, which git reads beside the shared one.
        configs.push(common.join("config.worktree"));
    } else if meta.is_file() {
        let Ok(Some(text)) = read_text(&dot_git) else { return false };
        let Some(admin) = pointed_at(&text, "gitdir: ", Path::new(repo)) else { return false };
        let leads_back = |file: &str, key: &str, to: &Path| matches!(read_text(&admin.join(file)), Ok(Some(t)) if pointed_at(&t, key, &admin).as_deref() == Some(to));
        let own_file = std::fs::canonicalize(&dot_git).ok();
        if admin.parent() != Some(common.join("worktrees").as_path()) || !leads_back("commondir", "", &common) || own_file.as_deref().is_none_or(|own| !leads_back("gitdir", "", own)) {
            return false;
        }
        configs.push(admin.join("config.worktree"));
    } else {
        return false;
    }
    if std::fs::symlink_metadata(common.join("objects/info/alternates")).is_ok() {
        return false;
    }
    configs.iter().all(|c| match read_text(c) {
        Ok(text) => text.is_none_or(|t| !config_redirects(&t)),
        Err(()) => false,
    })
}

/// `git -C <repository inside the folder> <status|diff|log|show|blame|rev-parse|branch --list> ...` with the options above.
fn git_ok(args: &[&str], folder: &Path, common: Option<&Path>) -> bool {
    let [c, repo, sub, rest @ ..] = args else { return false };
    if *c != "-C" || !within(folder, repo) || !git_dir_ok(folder, repo, common) || !["status", "diff", "log", "show", "blame", "rev-parse", "branch"].contains(sub) {
        return false;
    }
    let (mut paths, mut list, mut count) = (false, false, false);
    for arg in rest {
        if paths {
            // After `--`: paths, relative to the repository or absolute inside the folder.
            if !git_word(arg, folder) {
                return false;
            }
        } else if *arg == "--" {
            paths = true;
        } else if *arg == "-n" && *sub == "log" {
            count = true;
        } else if count {
            if !digits(arg) {
                return false;
            }
            count = false;
        } else if arg.starts_with('-') {
            if !git_flag(sub, arg) {
                return false;
            }
            list |= *arg == "--list";
        } else if !git_word(arg, folder) {
            return false;
        }
    }
    !count && (*sub != "branch" || list)
}

/// `cargo test|clippy --manifest-path <Cargo.toml inside the folder>`, with a few options and, for a test, name filters and the
/// test program's own few options after `--`.
fn cargo_ok(args: &[&str], folder: &Path) -> bool {
    let Some((sub, rest)) = args.split_first() else { return false };
    if !["test", "clippy"].contains(sub) {
        return false;
    }
    let (mut manifest, mut after, mut i) = (false, false, 0);
    while i < rest.len() {
        let arg = rest[i];
        i += 1;
        if after {
            let fine = if *sub == "test" {
                ["--nocapture", "--exact", "--ignored", "--show-output"].contains(&arg) || arg.strip_prefix("--test-threads=").is_some_and(digits) || filter_word(arg)
            } else {
                matches!(arg, "-D" | "warnings")
            };
            if !fine {
                return false;
            }
        } else if arg == "--" {
            after = true;
        } else if arg == "--manifest-path" {
            let Some(path) = rest.get(i) else { return false };
            i += 1;
            if manifest || !path.ends_with("/Cargo.toml") || !within(folder, path) {
                return false;
            }
            manifest = true;
        } else if !(["--lib", "--bins", "--all-targets"].contains(&arg) || (*sub == "test" && (arg == "--no-fail-fast" || filter_word(arg)))) {
            return false;
        }
    }
    manifest
}

/// `npm --prefix <folder> test` or `run test`: the folder's own test script.
fn npm_ok(args: &[&str], folder: &Path) -> bool {
    matches!(args, ["--prefix", dir, "test"] | ["--prefix", dir, "run", "test"] if within(folder, dir))
}

/// `swift test --package-path <folder>` and a test filter.
fn swift_ok(args: &[&str], folder: &Path) -> bool {
    match args {
        ["test", "--package-path", dir] => within(folder, dir),
        ["test", "--package-path", dir, "--filter", name] => within(folder, dir) && !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || "_:./".contains(c)) && !name.contains(".."),
        _ => false,
    }
}

/// A command line a coordinator may allow: every command of it (see `shell::parse`) is one that may be allowed by itself.
fn command_ok(command: &str, folder: &Path, common: Option<&Path>) -> bool {
    shell::parse(command).is_ok_and(|commands| commands.iter().all(|c| one_ok(&c.words, folder, common)))
}

/// One command: the program first, written plainly (no variable set before it), and one of the commands below, on paths inside
/// the folder.
fn one_ok(words: &[shell::Word], folder: &Path, common: Option<&Path>) -> bool {
    let Some((program, rest)) = words.split_first() else { return false };
    let program = match program.bare {
        true => program.text.as_str(),
        false => return false,
    };
    if program != "git" && rest.iter().any(|w| w.tilde) {
        return false;
    }
    let args: Vec<&str> = rest.iter().map(|w| w.text.as_str()).collect();
    let args = args.as_slice();
    match program {
        "pwd" => args.is_empty(),
        "git" => git_ok(args, folder, common),
        "cargo" => cargo_ok(args, folder),
        "npm" => npm_ok(args, folder),
        "swift" => swift_ok(args, folder),
        p if SHELL_READ.contains(&p) => {
            let (mut files, mut after_count) = (0, false);
            for arg in args {
                if arg.starts_with('-') {
                    // A count follows `-n` and `-c` (`head -n 5`).
                    after_count = p != "ls" && matches!(*arg, "-n" | "-c");
                    if !shell_flag(p, arg) {
                        return false;
                    }
                } else if after_count && arg.chars().all(|c| c.is_ascii_digit()) {
                    after_count = false;
                } else if within(folder, arg) {
                    (files, after_count) = (files + 1, false);
                } else {
                    return false;
                }
            }
            // `ls` with no path lists the shell's current directory, and `cat`, `head`, `tail` and `wc` with no file read what is
            // typed at them: not the folder, as far as anyone can tell from the words.
            files > 0
        }
        _ => false,
    }
}

/// The git common directory of the repository the folder `start` (or a folder above it) belongs to, as a real path: where its
/// worktrees' git directories live. Read from the files, never by running git, which would run what the repository's config names.
/// Taken from the coordinator's own folder, which is the user's, to say which repository a thread's worktree must belong to.
pub(super) fn common_dir(start: &Path) -> Option<PathBuf> {
    let dot_git = start.ancestors().map(|a| a.join(".git")).find(|g| std::fs::symlink_metadata(g).is_ok())?;
    if dot_git.is_dir() {
        return std::fs::canonicalize(&dot_git).ok();
    }
    // A linked worktree's `.git` file leads to its own directory, whose `commondir` leads to the common one (a submodule's has none).
    let text = read_text(&dot_git).ok()??;
    let admin = pointed_at(&text, "gitdir: ", dot_git.parent()?)?;
    match read_text(&admin.join("commondir")) {
        Ok(Some(t)) => pointed_at(&t, "", &admin),
        Ok(None) => Some(admin),
        Err(()) => None,
    }
}

/// Whether request `tool` with `input` is one of those a coordinator may allow for a thread working in `folder`, and why not
/// when it isn't (a sentence for the coordinator).
pub(super) fn allowed(tool: &str, input: &Value, folder: &Path, repo: Option<&Path>) -> Result<(), String> {
    let text = |k: &str| input[k].as_str();
    let ok = match tool {
        "Bash" => text("command").is_some_and(|c| command_ok(c, folder, repo)),
        "Read" => text("file_path").is_some_and(|p| within(folder, p)),
        "LS" => text("path").is_some_and(|p| within(folder, p)),
        "Grep" => search_ok(folder, text("path")) && text("glob").is_none_or(|g| glob_ok(folder, text("path").unwrap_or_default(), g)),
        "Glob" => search_ok(folder, text("path")) && text("pattern").is_some_and(|g| glob_ok(folder, text("path").unwrap_or_default(), g)),
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err("a coordinator allows only: reading and searching files inside the thread's own folder, by absolute path (Grep and Glob with their `path` set); ls, cat, head, tail, wc and pwd in plain words on such files; read-only git as `git -C <the thread's own checkout of this project's repository>` with status, diff, log, show, blame, rev-parse or branch --list; and test runs pinned to the folder (`cargo test` or `cargo clippy` with `--manifest-path <folder>/.../Cargo.toml`, `npm --prefix <folder> test`, `swift test --package-path <folder>/...`). Never an install, a publish, a build, a write, anything that reaches the network or leaves the folder".into())
    }
}
