//! A command line, command by command: where each one runs, and which program's rules judge it.

use super::shell::{self, Join, Word};
use super::{no_link_out, tree_ok, within};
use crate::permission::rules;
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
    /// `word` as written, made absolute: under the directory the line went to when it is relative.
    fn written(&self, word: &str) -> Result<PathBuf, &'static str> {
        if word.starts_with('/') {
            Ok(PathBuf::from(word))
        } else if word.is_empty() || word == "-" || word.starts_with('~') {
            Err(OUTSIDE)
        } else {
            Ok(self.cwd.as_ref().ok_or(NO_CWD)?.join(word))
        }
    }

    /// `word` as a path inside the folder, given as where it really is, whatever links it is written through: a program that
    /// looks around a path (up it, beside it) looks around that place, so it is the one that has to be judged.
    pub fn path(&self, word: &str) -> Result<String, &'static str> {
        real(self.folder, &self.written(word)?)
    }

    /// Like `path`, for a program that may read what is around the path as it is written or as it really is: no link is on the
    /// way to it, so the two are the same place.
    pub fn straight(&self, word: &str) -> Result<String, &'static str> {
        let path = self.path(word)?;
        let written = self.written(word)?;
        let root = std::fs::canonicalize(self.folder).map_err(|_| OUTSIDE)?;
        let linked = written.ancestors().take_while(|up| *up != self.folder && *up != root).any(|up| std::fs::symlink_metadata(up).is_ok_and(|m| m.is_symlink()));
        if linked { Err(OUTSIDE) } else { Ok(path) }
    }

    /// The directory the line went to.
    pub fn dir(&self) -> Result<String, &'static str> {
        real(self.folder, self.cwd.as_ref().ok_or(NO_CWD)?)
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

/// Where `path` really is, when that is inside the folder.
fn real(folder: &Path, path: &Path) -> Result<String, &'static str> {
    let written = path.to_str().ok_or(OUTSIDE)?;
    if !within(folder, written) {
        return Err(OUTSIDE);
    }
    rules::resolve(path).and_then(|real| real.into_os_string().into_string().ok()).ok_or(OUTSIDE)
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
    // The shell goes where the links lead, and so does every program it runs from there.
    real(folder, Path::new(text)).map(PathBuf::from)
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
const PROGRAMS: &[&str] = &["cd", "pwd", "echo", "which", "ls", "cat", "head", "tail", "wc", "grep", "rg", "find", "sed", "sort", "uniq", "cut", "tr", "diff", "stat", "du", "file", "git", "cargo", "npm", "npx", "swift", "xcodegen", "xcodebuild", "xcrun"];

fn program_ok(name: &str, args: &[&str], at: &At) -> Result<(), &'static str> {
    match name {
        "git" => super::git_ops::ok(args, at),
        "cargo" => super::builds::cargo(args, at),
        "npm" => super::builds::npm(args, at),
        "npx" => super::builds::npx(args, at),
        "swift" => super::builds::swift(args, at),
        "xcodegen" => super::builds::xcodegen(args, at),
        "xcodebuild" => super::builds::xcodebuild(args, at),
        "xcrun" => super::sim::ok(args, at),
        other => super::reads::ok(other, args, at),
    }
}
