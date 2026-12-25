//! A command line, command by command: where each one runs, and which program's rules judge it.

use super::shell::{self, Join, Word};
use super::{no_link_out, tree_ok, within};
use std::path::{Path, PathBuf};

pub(super) const NOT_LISTED: &str = "not a program a coordinator may allow";
pub(super) const OUTSIDE: &str = "a path that isn't inside the thread's own folder (or is a link or a second name leading out of it)";
pub(super) const NO_CWD: &str = "a relative path, and the request doesn't say which directory the thread's shell is in: write absolute paths, or start the line with `cd <absolute folder inside the thread's folder> &&`";
pub(super) const NEEDS_FILE: &str = "name the file it reads";
const UNSEARCHABLE: &str = "the folder searched holds a link out of the thread's folder, a file with a second name, or too many files to check: search a subfolder, or name the files";

/// Where one command of a line runs.
pub(super) struct At<'a> {
    pub folder: &'a Path,
    pub repo: Option<&'a Path>,
    /// The shell's directory, known only when the line itself went there first (`cd <folder> &&`): a `cd` in an earlier call
    /// keeps, so no request says where the shell is.
    pub cwd: Option<PathBuf>,
    /// Its input is what the command before it prints.
    pub piped: bool,
}

impl At<'_> {
    /// `word` as a path inside the folder: absolute, or under the directory the line went to.
    pub fn path(&self, word: &str) -> Result<String, &'static str> {
        let full = if word.starts_with('/') {
            PathBuf::from(word)
        } else if word.is_empty() || word == "-" || word.starts_with('~') {
            return Err(OUTSIDE);
        } else {
            self.cwd.as_ref().ok_or(NO_CWD)?.join(word)
        };
        let full = full.to_string_lossy().into_owned();
        if within(self.folder, &full) { Ok(full) } else { Err(OUTSIDE) }
    }

    /// The directory the line went to.
    pub fn dir(&self) -> Result<String, &'static str> {
        let cwd = self.cwd.as_ref().ok_or(NO_CWD)?.to_string_lossy().into_owned();
        if within(self.folder, &cwd) { Ok(cwd) } else { Err(OUTSIDE) }
    }

    /// A file whose contents are read, or a folder whose every file may be.
    pub fn contents(&self, word: &str) -> Result<(), &'static str> {
        let full = self.path(word)?;
        if Path::new(&full).is_dir() && !no_link_out(self.folder, &full) { Err(UNSEARCHABLE) } else { Ok(()) }
    }

    /// Like `contents`, for a program that follows links it finds in a folder: the folder may hold none.
    pub fn unlinked(&self, word: &str) -> Result<(), &'static str> {
        let full = self.path(word)?;
        if Path::new(&full).is_dir() && !tree_ok(self.folder, &full, false) { Err(UNSEARCHABLE) } else { Ok(()) }
    }

    pub fn contents_here(&self) -> Result<(), &'static str> {
        let cwd = self.dir()?;
        if no_link_out(self.folder, &cwd) { Ok(()) } else { Err(UNSEARCHABLE) }
    }
}

/// `cd <absolute folder inside the thread's>` as the first command, with everything after it run only if it worked (`&&`, and
/// the pipes of those commands): then, and only then, is it known where relative paths are read from.
fn cd(rest: &[Word], later: &[shell::Command], folder: &Path) -> Result<PathBuf, &'static str> {
    let [dir] = rest else { return Err("`cd` takes one folder") };
    let text = dir.text.as_str();
    if !text.starts_with('/') || dir.tilde || !within(folder, text) || !Path::new(text).is_dir() {
        return Err("`cd` must name, by absolute path, a folder that exists inside the thread's folder");
    }
    if later.first().is_some_and(|c| c.join != Join::And) || later.iter().any(|c| !matches!(c.join, Join::And | Join::Pipe)) {
        return Err("after `cd` join the commands with `&&` (and pipes), so that none runs if the `cd` failed");
    }
    Ok(PathBuf::from(text))
}

/// Whether every command of `line` may be allowed, and which part may not and why. The part is named by its number and, when it
/// is one of the programs below, its name: never by the thread's own words.
pub(super) fn line_ok(line: &str, folder: &Path, repo: Option<&Path>) -> Result<(), String> {
    let commands = shell::parse(line).map_err(str::to_string)?;
    let mut cwd = None;
    for (n, command) in commands.iter().enumerate() {
        let (program, rest) = command.words.split_first().ok_or("there is no command")?;
        let name = PROGRAMS.iter().find(|p| program.bare && program.text == **p);
        let part = |why: &str| match (name, commands.len()) {
            (Some(name), 1) => format!("`{name}`: {why}"),
            (Some(name), _) => format!("command {} (`{name}`): {why}", n + 1),
            (None, _) => format!("command {}: {why}", n + 1),
        };
        let Some(&name) = name else {
            return Err(part("it is not a program a coordinator may allow (written plainly, as the first word, with nothing set before it)"));
        };
        if name == "cd" {
            if n != 0 {
                return Err(part("`cd` may only be the first command of the line"));
            }
            cwd = Some(cd(rest, &commands[1..], folder).map_err(part)?);
            continue;
        }
        if name != "git" && rest.iter().any(|w| w.tilde) {
            return Err(part("an unquoted `~` may be read as a home folder: write the whole path"));
        }
        let args: Vec<&str> = rest.iter().map(|w| w.text.as_str()).collect();
        let at = At { folder, repo, cwd: cwd.clone(), piped: command.join == Join::Pipe };
        program_ok(name, &args, &at).map_err(part)?;
    }
    Ok(())
}

/// The programs a line may name.
const PROGRAMS: &[&str] = &["cd", "pwd", "echo", "which", "ls", "cat", "head", "tail", "wc", "grep", "rg", "find", "sed", "sort", "uniq", "cut", "tr", "diff", "stat", "du", "file", "git", "cargo", "npm", "swift"];

fn program_ok(name: &str, args: &[&str], at: &At) -> Result<(), &'static str> {
    let pinned = |ok: bool| if ok { Ok(()) } else { Err("not one of the pinned forms: name the thread's folder by absolute path") };
    match name {
        "git" => super::git_ok(args, at.folder, at.repo).then_some(()).ok_or("only read-only git, as `git -C <the thread's checkout>` with status, diff, log, show, blame, rev-parse or branch --list"),
        "cargo" => pinned(super::cargo_ok(args, at.folder)),
        "npm" => pinned(super::npm_ok(args, at.folder)),
        "swift" => pinned(super::swift_ok(args, at.folder)),
        other => super::reads::ok(other, args, at),
    }
}
