//! The git a coordinator may allow. Reading is as `git_ok` says. Writing is staging, committing, a new branch and unstaging, in
//! the thread's own linked worktree, and only where git itself would run nothing: no hook, and no program named by the
//! repository's config (a filter, a file monitor), which a thread can write to. No `-c`, no rewriting, nothing that reaches out.

use super::commands::At;
use super::{git_dir_ok, git_ok, within};
use std::path::{Path, PathBuf};

const FORMS: &str = "only `git status`, `diff`, `log`, `show`, `blame`, `rev-parse` and `branch --list`, and in the thread's own worktree `add`, `commit -m|-F`, `switch -c <new>`, `checkout -b <new>` and `restore --staged`";
const WHERE: &str = "say which folder: `git -C <the thread's folder> ...`, or start the line with `cd <that folder> &&`";
const NOT_THE_THREADS: &str = "git writes only in the thread's own linked worktree, not the project's main checkout or another repository";
const HOOK: &str = "the repository has a git hook, which would run code: the user's to allow";
const RUNS: &str = "the repository's config has git run a program (a file monitor, a filter or a hook): the user's to allow";
const SIGNS: &str = "this repository signs commits, which runs a signing program: add `--no-gpg-sign`";
const UNREADABLE: &str = "what git would run here can't be read";
const PATHS: &str = "name files by their plain paths inside the thread's folder (no patterns, no `..`, no `:`)";

pub(super) fn ok(args: &[&str], at: &At) -> Result<(), &'static str> {
    // The folder git starts in, as where it really is: git walks up from there.
    let (dir, sub, rest) = match args {
        ["-C", dir, sub, rest @ ..] if dir.starts_with('/') => (at.path(dir), *sub, rest),
        [sub, rest @ ..] if !sub.starts_with('-') => (at.dir(), *sub, rest),
        _ => return Err(FORMS),
    };
    let dir = PathBuf::from(dir.map_err(|_| WHERE)?);
    if !dir.is_dir() {
        return Err(WHERE);
    }
    let repo = match args.first() {
        Some(&"-C") => dir.clone(),
        _ => repository(at.folder, &dir)?,
    };
    let repo_text = repo.to_string_lossy().into_owned();
    if ["status", "diff", "log", "show", "blame", "rev-parse", "branch"].contains(&sub) {
        let mut full = vec!["-C", repo_text.as_str(), sub];
        full.extend_from_slice(rest);
        return if git_ok(&full, at.folder, at.repo) { Ok(()) } else { Err(FORMS) };
    }
    if !["add", "commit", "switch", "checkout", "restore"].contains(&sub) {
        return Err(FORMS);
    }
    // The thread's own worktree: its folder, whose `.git` is the pointer file of a linked worktree of this project's repository.
    let own = std::fs::canonicalize(&repo).ok().is_some_and(|r| Some(r) == std::fs::canonicalize(at.folder).ok());
    if !own || !std::fs::symlink_metadata(repo.join(".git")).is_ok_and(|m| m.is_file()) || !git_dir_ok(at.folder, &repo_text, at.repo) {
        return Err(NOT_THE_THREADS);
    }
    let signs = runs_nothing(&repo, at.repo.ok_or(NOT_THE_THREADS)?)?;
    let file = |name: &str| path_ok(at.folder, &dir, name);
    match sub {
        "add" => add(rest, file),
        "commit" => commit(rest, signs, &dir, file),
        "switch" => branch(rest, &["-c", "--create"]),
        "checkout" => branch(rest, &["-b"]),
        _ => restore(rest, file),
    }
}

/// The repository git finds from `dir`: the first folder up with a `.git`, inside the thread's folder. A folder on the way that
/// looks like a repository of its own (it has a `HEAD`) is where git would stop instead, so it is refused.
fn repository(folder: &Path, dir: &Path) -> Result<PathBuf, &'static str> {
    for up in dir.ancestors() {
        if !within(folder, &up.to_string_lossy()) {
            break;
        }
        if std::fs::symlink_metadata(up.join(".git")).is_ok() {
            return Ok(up.to_path_buf());
        }
        if std::fs::symlink_metadata(up.join("HEAD")).is_ok() {
            break;
        }
    }
    Err(WHERE)
}

fn truthy(value: &str) -> bool {
    !["false", "no", "off", "0", ""].contains(&value.to_ascii_lowercase().as_str())
}

/// Whether a commit, a stage or a new branch in `repo` would run nothing but git, read from the config the thread's git reads
/// and the hooks folder it names. Returns whether commits are signed. Reading the config runs nothing.
fn runs_nothing(repo: &Path, common: &Path) -> Result<bool, &'static str> {
    let listed = crate::git::run_with(crate::git::At::Dir(repo), &["config", "--list", "--show-scope", "-z"], None, std::time::Duration::from_secs(10), &[("GIT_CONFIG_NOSYSTEM", "0".as_ref())]).map_err(|_| UNREADABLE)?;
    let (mut signs, mut hooks) = (false, None::<String>);
    let mut parts = listed.split('\0');
    while let (Some(scope), Some(entry)) = (parts.next(), parts.next()) {
        // What Lantern itself passes with `-c` for its own command is not what the thread's git reads.
        if scope == "command" {
            continue;
        }
        let (key, value) = entry.split_once('\n').map_or((entry, "true"), |(k, v)| (k, v));
        let key = key.to_ascii_lowercase();
        let own = matches!(scope, "local" | "worktree");
        let monitor = key == "core.fsmonitor" && !["true", "false", "yes", "no", "on", "off", "1", "0", ""].contains(&value.to_ascii_lowercase().as_str());
        let filter = key.starts_with("filter.") && [".clean", ".smudge", ".process"].iter().any(|end| key.ends_with(end));
        if (own && (monitor || filter || key == "gc.recentobjectshook")) || (key.starts_with("hook.") && key.ends_with(".command")) {
            return Err(RUNS);
        }
        match key.as_str() {
            "commit.gpgsign" => signs = truthy(value),
            "core.hookspath" => hooks = Some(value.to_string()),
            _ => {}
        }
    }
    let hooks = match hooks {
        None => common.join("hooks"),
        Some(path) => match path.strip_prefix("~/") {
            Some(rest) => PathBuf::from(std::env::var_os("HOME").ok_or(UNREADABLE)?).join(rest),
            None if path.is_empty() || path.starts_with(['~', '%']) => return Err(UNREADABLE),
            // A relative one is read from the worktree's root.
            None => repo.join(path),
        },
    };
    // Where it really is, though it may not be there yet.
    let real = crate::permission::rules::resolve(&hooks).ok_or(UNREADABLE)?;
    let inside = std::fs::canonicalize(repo).is_ok_and(|r| real.starts_with(r)) || hooks.starts_with(repo);
    if inside {
        return Err("the repository's git hooks are kept in the thread's own folder, where the thread writes them: a hook would run code, the user's to allow");
    }
    match std::fs::read_dir(&hooks) {
        Ok(entries) => {
            for entry in entries {
                let entry = entry.map_err(|_| UNREADABLE)?;
                let sample = entry.file_name().to_string_lossy().ends_with(".sample");
                if !sample && std::fs::metadata(entry.path()).map_or(true, |m| runnable(&m)) {
                    return Err(HOOK);
                }
            }
        }
        Err(e) if matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => {}
        Err(_) => return Err(UNREADABLE),
    }
    Ok(signs)
}

#[cfg(unix)]
fn runnable(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.is_file() && meta.permissions().mode() & 0o111 != 0
}
#[cfg(not(unix))]
fn runnable(meta: &std::fs::Metadata) -> bool {
    meta.is_file()
}

/// A file or folder named to git: plain (git reads no pattern or magic in it) and inside the thread's folder.
fn path_ok(folder: &Path, dir: &Path, name: &str) -> bool {
    !name.is_empty() && !name.starts_with(':') && !name.contains(['*', '?', '[', '\\']) && !name.split('/').any(|p| p == "..") && within(folder, &dir.join(name).to_string_lossy())
}

fn add(args: &[&str], file: impl Fn(&str) -> bool) -> Result<(), &'static str> {
    let (mut all, mut paths, mut after) = (false, 0, false);
    for arg in args {
        if !after && *arg == "--" {
            after = true;
        } else if !after && arg.starts_with('-') {
            match *arg {
                "-A" | "--all" | "-u" | "--update" => all = true,
                "-N" | "--intent-to-add" | "-v" | "--verbose" | "-n" | "--dry-run" => {}
                _ => return Err("`git add` may only have -A, -u, -N, -v or -n"),
            }
        } else if file(arg) {
            paths += 1;
        } else {
            return Err(PATHS);
        }
    }
    if all || paths > 0 { Ok(()) } else { Err("say what to add: paths, -A or -u") }
}

fn commit(args: &[&str], signs: bool, dir: &Path, file: impl Fn(&str) -> bool) -> Result<(), &'static str> {
    const ONLY: &str = "`git commit` may only have -m <message> or -F <file in the folder>, -a, -q and --no-gpg-sign (no --amend, --no-verify or signing)";
    let (mut message, mut unsigned, mut i) = (false, false, 0);
    while i < args.len() {
        let arg = args[i];
        i += 1;
        // The flag that takes a value, and the value written against it.
        let (takes, joined) = match arg {
            "-a" | "--all" | "-q" | "--quiet" => continue,
            "--no-gpg-sign" => {
                unsigned = true;
                continue;
            }
            "--message" => ('m', None),
            "--file" => ('F', None),
            _ if arg.starts_with("--message=") => ('m', Some(&arg["--message=".len()..])),
            _ if arg.starts_with("--file=") => ('F', Some(&arg["--file=".len()..])),
            _ if arg.starts_with('-') && !arg.starts_with("--") => {
                let bundle = arg[1..].trim_start_matches(['a', 'q']);
                let Some(takes) = bundle.chars().next() else {
                    if arg.len() > 1 { continue } else { return Err(ONLY) }
                };
                if !matches!(takes, 'm' | 'F') {
                    return Err(ONLY);
                }
                (takes, Some(&bundle[1..]).filter(|rest| !rest.is_empty()))
            }
            _ => return Err(ONLY),
        };
        let value = match joined {
            Some(value) => value,
            None => {
                i += 1;
                args.get(i - 1).ok_or(ONLY)?
            }
        };
        if takes == 'F' && !(value != "-" && file(value) && dir.join(value).is_file()) {
            return Err("the message file (-F) must be a plain file inside the thread's folder");
        }
        message = true;
    }
    if !message {
        return Err("give the message with -m or -F: an editor can't be answered");
    }
    if signs && !unsigned { Err(SIGNS) } else { Ok(()) }
}

/// `switch -c <name>` and `checkout -b <name>`: a new branch where the worktree stands, never an existing one or another start.
fn branch(args: &[&str], flags: &[&str]) -> Result<(), &'static str> {
    const ONLY: &str = "only a new branch where the worktree stands: `git switch -c <name>` or `git checkout -b <name>`, with a plain name and no start point";
    let [flag, name] = args else { return Err(ONLY) };
    let plain = !name.starts_with(['-', '/', '.']) && !name.ends_with(['/', '.']) && !name.contains("..") && !name.contains("//") && !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || "._/-".contains(c));
    if flags.contains(flag) && plain { Ok(()) } else { Err(ONLY) }
}

/// `restore --staged <paths>`: takes them out of the index; the files stay as they are.
fn restore(args: &[&str], file: impl Fn(&str) -> bool) -> Result<(), &'static str> {
    const ONLY: &str = "only unstaging: `git restore --staged <paths>`";
    let ["--staged", rest @ ..] = args else { return Err(ONLY) };
    let paths = match rest {
        ["--", paths @ ..] => paths,
        paths if paths.iter().any(|p| p.starts_with('-')) => return Err(ONLY),
        paths => paths,
    };
    if !paths.is_empty() && paths.iter().all(|p| file(p)) { Ok(()) } else { Err(PATHS) }
}
