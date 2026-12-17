//! What a coordinator may allow for a thread (`allow_thread_request`), decided in code and not left to the coordinator's judgment:
//! reading and searching files inside the thread's own folder, and a few plain shell commands that print files. Nothing here runs
//! what the thread wrote (a test, a build, a linter run its code), reaches the network, writes, or leaves the folder: those are
//! the user's to allow. Not git either: its status, diff and log run programs a repository's config names (a pager, a file system
//! monitor, a diff driver), which the thread may have set.

use serde_json::Value;
use std::path::{Component, Path, PathBuf};

/// Shell commands that read files and print them, and take paths.
const SHELL_READ: &[&str] = &["ls", "cat", "head", "tail", "wc"];

/// Whether `path` (as a tool was given it) names something inside `folder`. It must be absolute: a relative path is read against
/// the directory the thread's shell is in at that moment (a `cd` earlier keeps), which is not necessarily the folder. No `..`, no
/// `~`, and where it really is (a link inside the folder to somewhere else is not inside it) when it exists.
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
    // Where the nearest part of it that exists really is (a path that doesn't exist yet may still run through a link).
    match full.ancestors().find_map(|a| std::fs::canonicalize(a).ok()) {
        Some(real) => real.starts_with(root),
        None => false,
    }
}

/// How many entries of a search root are looked at before giving up (a very large tree is left to the user).
const WALK_LIMIT: usize = 20_000;

/// Whether nothing under `dir` is a link that leads out of `folder` (a pattern with a wildcard can match one, and the search would
/// then read what is outside). Links are not followed, only checked; too large a tree to check counts as not checked.
fn no_link_out(folder: &Path, dir: &str) -> bool {
    let Ok(root) = std::fs::canonicalize(folder) else { return false };
    let mut pending = vec![PathBuf::from(dir)];
    let mut seen = 0usize;
    while let Some(at) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&at) else { continue };
        for entry in entries {
            seen += 1;
            let Ok(entry) = entry else { return false };
            let Ok(kind) = entry.file_type() else { return false };
            if seen > WALK_LIMIT {
                return false;
            }
            if kind.is_symlink() {
                match std::fs::canonicalize(entry.path()) {
                    Ok(real) if real.starts_with(&root) => {}
                    _ => return false,
                }
            } else if kind.is_dir() {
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

/// A command a coordinator may allow: plain words only (no quote, expansion, redirection, pipe, list, glob, comment or line
/// break, which is what a shell does more than the words say), and one of the read-only commands above, on paths inside the folder.
fn command_ok(command: &str, folder: &Path) -> bool {
    if !command.chars().all(|c| c.is_ascii_alphanumeric() || " _./=:@%+,^~-".contains(c)) {
        return false;
    }
    let words: Vec<&str> = command.split(' ').collect();
    if words.iter().any(|w| w.is_empty() || w.starts_with('~')) {
        return false;
    }
    let (program, args) = (words[0], &words[1..]);
    match program {
        "pwd" => args.is_empty(),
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

/// Whether request `tool` with `input` is one of those a coordinator may allow for a thread working in `folder`, and why not
/// when it isn't (a sentence for the coordinator).
pub(super) fn allowed(tool: &str, input: &Value, folder: &Path) -> Result<(), String> {
    let text = |k: &str| input[k].as_str();
    let ok = match tool {
        "Bash" => text("command").is_some_and(|c| command_ok(c, folder)),
        "Read" => text("file_path").is_some_and(|p| within(folder, p)),
        "LS" => text("path").is_some_and(|p| within(folder, p)),
        "Grep" => search_ok(folder, text("path")) && text("glob").is_none_or(|g| glob_ok(folder, text("path").unwrap_or_default(), g)),
        "Glob" => search_ok(folder, text("path")) && text("pattern").is_some_and(|g| glob_ok(folder, text("path").unwrap_or_default(), g)),
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err("a coordinator allows only reading and searching files inside the thread's own folder, by absolute path (Grep and Glob with their `path` set), and ls, cat, head, tail, wc and pwd with plain words on such files by absolute path; not git, and not anything that runs code the thread wrote (tests, builds, linters), writes, reaches the network or leaves the folder".into())
    }
}
