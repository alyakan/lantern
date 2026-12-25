//! The git a coordinator may allow. Reading is as `git_ok` says. Writing is staging, committing and unstaging, in
//! the thread's own linked worktree, and only where git would run nothing the thread could have written: no hook, no repository
//! inside the folder, and no program named by the repository's config (a filter, a file monitor), which a thread can write to. No `-c`, no rewriting, nothing that reaches out,
//! and no new branch: Lantern merges the one it made the worktree with.

use super::commands::At;
use super::{git_dir_ok, git_ok, pointed_at, read_text, within};
use std::path::{Path, PathBuf};

const FORMS: &str = "only `git status`, `diff`, `log`, `show`, `blame`, `rev-parse` and `branch --list`, and in the thread's own worktree `add`, `commit -m|-F` and `restore --staged`";
const WHERE: &str = "say which folder: `git -C <the thread's folder> ...`, or start the line with `cd <that folder> &&`";
const NOT_THE_THREADS: &str = "git writes only in the thread's own linked worktree, not the project's main checkout or another repository";
const HOOK: &str = "the repository has a git hook, which would run code: the user's to allow";
const RUNS: &str = "the repository's config has git run a program (a file monitor, a filter or a hook): the user's to allow";
const SIGNS: &str = "the repository's own config says how commits are signed, or a signing program is a path into the folder: the user's to allow";
const UNREADABLE: &str = "what git would run here can't be read";
const NESTED: &str = "there is a repository inside the thread's folder, and git may run the programs its config names: the user's to allow";
const SUBMODULE: &str = "the repository has a submodule entry, and git may run the programs that submodule's config names: the user's to allow";
const ENTERS: &str = "this repository has a submodule entry, which `status` and `diff` would look into: add `--ignore-submodules=all`";
const DIFFS: &str = "git's config has a submodule's changes shown by a second git inside it (diff.submodule=diff), which runs what that repository's config names: add `--ignore-submodules=all`";
const TOO_LARGE: &str = "the thread's folder is too large to check for repositories inside it: the user's to allow";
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
        if !git_ok(&full, at.folder, at.repo) {
            return Err(FORMS);
        }
        // Looking into a submodule, git runs what that repository's config names, which the thread may have written.
        let told_not_to = rest.iter().take_while(|a| **a != "--").any(|a| *a == "--ignore-submodules=all");
        if matches!(sub, "status" | "diff") && !told_not_to && has_submodule(&repo)? {
            return Err(ENTERS);
        }
        if matches!(sub, "log" | "show" | "diff") && !told_not_to && diffs_submodules(&repo)? {
            return Err(DIFFS);
        }
        return Ok(());
    }
    if !["add", "commit", "restore"].contains(&sub) {
        return Err(FORMS);
    }
    // The thread's own worktree: its folder, whose `.git` is the pointer file of a linked worktree of this project's repository.
    let own = std::fs::canonicalize(&repo).ok().is_some_and(|r| Some(r) == std::fs::canonicalize(at.folder).ok());
    if !own || !std::fs::symlink_metadata(repo.join(".git")).is_ok_and(|m| m.is_file()) || !git_dir_ok(at.folder, &repo_text, at.repo) {
        return Err(NOT_THE_THREADS);
    }
    nothing_nested(&repo)?;
    if has_submodule(&repo)? {
        return Err(SUBMODULE);
    }
    let signs_here = runs_nothing(&repo, at.repo.ok_or(NOT_THE_THREADS)?)?;
    let file = |name: &str| path_ok(at.folder, &dir, name);
    match sub {
        "add" => add(rest, file),
        "commit" => commit(rest, signs_here, &dir, file),
        _ => restore(rest, file),
    }
}

/// How many entries of a worktree are looked at for a repository inside it: more than `no_link_out`'s, since only names are
/// read, and what is built or installed there counts too (git looks there when told to add it).
const NESTED_WALK: usize = 400_000;

/// Whether no folder below the worktree's root has a `.git` of its own, anywhere, ignored or not.
fn nothing_nested(root: &Path) -> Result<(), &'static str> {
    let mut pending = vec![root.to_path_buf()];
    let mut seen = 0usize;
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(&dir).map_err(|_| UNREADABLE)? {
            seen += 1;
            if seen > NESTED_WALK {
                return Err(TOO_LARGE);
            }
            let entry = entry.map_err(|_| UNREADABLE)?;
            if entry.file_name().eq_ignore_ascii_case(".git") {
                if dir != root {
                    return Err(NESTED);
                }
            } else if entry.file_type().map_err(|_| UNREADABLE)?.is_dir() {
                pending.push(entry.path());
            }
        }
    }
    Ok(())
}

/// Whether the index records a submodule (mode 160000). Listing it runs nothing (Lantern's own git has no file monitor).
fn has_submodule(repo: &Path) -> Result<bool, &'static str> {
    // With no index there is nothing recorded. The pointer in a worktree's .git was checked before this is asked.
    let dot_git = repo.join(".git");
    let git_dir = match dot_git.is_dir() {
        true => dot_git,
        false => read_text(&dot_git).ok().flatten().and_then(|text| pointed_at(&text, "gitdir: ", repo)).ok_or(UNREADABLE)?,
    };
    if std::fs::symlink_metadata(git_dir.join("index")).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
        return Ok(false);
    }
    let listed = crate::git::run_raw(repo, &["ls-files", "-s", "-z"], None).map_err(|_| UNREADABLE)?;
    Ok(listed.split('\0').any(|entry| entry.starts_with("160000 ")))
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

/// What the config the thread's git reads says it would run.
struct Told {
    /// Signing is the user's own to set, in their global or the system's config, and then a commit is signed as they say. This
    /// is true when the repository's or worktree's config, which the thread can write to, says anything about it, or when a
    /// signing program is named by a path that is read from the folder git runs in.
    signs_here: bool,
    hooks: Option<String>,
}

/// Judges `git config --list --show-scope -z`: `scope NUL key LF value NUL`, over and over.
fn told(listed: &str) -> Result<Told, &'static str> {
    let (mut signs_here, mut hooks) = (false, None::<String>);
    let mut parts = listed.split('\0');
    while let (Some(scope), Some(entry)) = (parts.next(), parts.next()) {
        // What Lantern itself passes with `-c` for its own command is not what the thread's git reads.
        if scope == "command" {
            continue;
        }
        let (key, value) = entry.split_once('\n').map_or((entry, "true"), |(k, v)| (k, v));
        let key = key.to_ascii_lowercase();
        // Anything not plainly the user's counts as the repository's, which the thread can write.
        let own = !matches!(scope, "global" | "system");
        let monitor = key == "core.fsmonitor" && !["true", "false", "yes", "no", "on", "off", "1", "0", ""].contains(&value.to_ascii_lowercase().as_str());
        let filter = key.starts_with("filter.") && [".clean", ".smudge", ".process"].iter().any(|end| key.ends_with(end));
        if (own && (monitor || filter || key == "gc.recentobjectshook")) || (key.starts_with("hook.") && key.ends_with(".command")) {
            return Err(RUNS);
        }
        let signing = key == "commit.gpgsign" || key == "user.signingkey" || key.starts_with("gpg.");
        let program = key.starts_with("gpg.") && (key.ends_with("program") || key.ends_with("command"));
        if (own && signing) || (program && value.contains('/') && !value.starts_with(['/', '~'])) {
            signs_here = true;
        }
        if key == "core.hookspath" {
            hooks = Some(value.to_string());
        }
    }
    Ok(Told { signs_here, hooks })
}

/// The config the thread's git reads in `repo`, as `scope NUL key LF value NUL`. Reading it runs nothing.
fn config(repo: &Path) -> Result<String, &'static str> {
    crate::git::run_with(crate::git::At::Dir(repo), &["config", "--list", "--show-scope", "-z"], None, std::time::Duration::from_secs(10), &[("GIT_CONFIG_NOSYSTEM", "0".as_ref())]).map_err(|_| UNREADABLE)
}

/// Whether any config git reads in `repo` says `diff.submodule=diff`.
fn diffs_submodules(repo: &Path) -> Result<bool, &'static str> {
    let listed = config(repo)?;
    let mut parts = listed.split('\0');
    while let (Some(scope), Some(entry)) = (parts.next(), parts.next()) {
        if scope != "command" && entry.split_once('\n').is_some_and(|(key, value)| key.eq_ignore_ascii_case("diff.submodule") && value.eq_ignore_ascii_case("diff")) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Whether a commit or a stage in `repo` would run nothing but git and the user's own signing, read from the config and the
/// hooks folder it names. Returns whether the repository itself has a say in signing. Reading the config runs nothing.
fn runs_nothing(repo: &Path, common: &Path) -> Result<bool, &'static str> {
    let Told { signs_here, hooks } = told(&config(repo)?)?;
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
    Ok(signs_here)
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

fn commit(args: &[&str], signs_here: bool, dir: &Path, file: impl Fn(&str) -> bool) -> Result<(), &'static str> {
    const ONLY: &str = "`git commit` may only have -m <message> or -F <file in the folder>, -a and -q (no --amend or --no-verify, and nothing about signing: it is signed as the user's settings say)";
    let (mut message, mut i) = (false, 0);
    while i < args.len() {
        let arg = args[i];
        i += 1;
        // The flag that takes a value, and the value written against it.
        let (takes, joined) = match arg {
            "-a" | "--all" | "-q" | "--quiet" => continue,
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
    if signs_here { Err(SIGNS) } else { Ok(()) }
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

#[cfg(test)]
mod tests {
    use super::told;

    #[test]
    fn signing_set_by_the_user_stands_and_set_by_the_repository_does_not() {
        let listed = |scope: &str, entry: &str| told(&format!("{scope}\0{entry}\0")).map(|t| t.signs_here);
        for entry in ["commit.gpgsign\ntrue", "commit.gpgsign\nfalse", "gpg.program\n/opt/homebrew/bin/gpg", "gpg.format\nssh", "gpg.ssh.program\n~/bin/sign", "gpg.program\ngpg", "user.signingkey\nABC", "gpg.ssh.defaultkeycommand\nssh-add -L"] {
            for scope in ["global", "system"] {
                assert_eq!(listed(scope, entry), Ok(false), "{scope} {entry}");
            }
            // Any scope that is not plainly the user's counts as the repository's.
            for scope in ["local", "worktree", "unknown"] {
                assert_eq!(listed(scope, entry), Ok(true), "{scope} {entry}");
            }
        }
        // A program named by a path that starts in the folder git runs in is the thread's to write, whoever named it.
        for entry in ["gpg.program\n./sign", "gpg.program\ntools/gpg", "gpg.ssh.defaultkeycommand\n./key.sh"] {
            assert_eq!(listed("global", entry), Ok(true), "{entry}");
        }
    }
}
