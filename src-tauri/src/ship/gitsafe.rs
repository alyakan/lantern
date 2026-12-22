//! How every git that the Ship code starts is run: without what a repository's own settings could make it run.
//!
//! A repository's `.git/config` (shared by all of its worktrees) and its `.git/hooks` are not part of the commit the person confirmed
//! and are not checked into anything the release scripts check: `core.fsmonitor` runs a program on `git status`, `core.hooksPath` and
//! `.git/hooks/pre-push` run on a push. So each git here (the card's reads and the recipe's own git steps) is started with those two
//! turned off.
//!
//! Left over, on purpose: the system-wide config (on this Mac Xcode's `git-core/gitconfig`) is root-owned, so a chat can't write it, and it
//! is trusted: it supplies the `osxkeychain` credential helper the tag push signs in with, and a git without it would likely fail to push.
//! The user's own global `~/.gitconfig` (and `$XDG_CONFIG_HOME/git/config`) is still read. It is theirs and
//! outside the project, and a git that ignored it would lose their sign-in helpers and their ssh settings. A global `core.sshCommand`
//! or `credential.helper` is a program the user chose to run for every git they use.
//! Also left: the repository's own `core.sshCommand`, `credential.helper` and `url.*.insteadOf` in `.git/config` (they can't be turned off
//! without breaking the same global ones), and an alias a recipe's own git arguments could name (the recipe check refuses those).
//!
//! Both ways are used, since a script a step runs starts its own git: the arguments go before a `git` program's own, and the same
//! settings are in the environment (git 2.31 and later), which reaches every git below it.

/// Put before the arguments of a `git` that is started here.
pub const ARGS: [&str; 4] = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];

/// Set on everything that is started here.
pub const ENV: [(&str, &str); 5] =
    [("GIT_CONFIG_COUNT", "2"), ("GIT_CONFIG_KEY_0", "core.fsmonitor"), ("GIT_CONFIG_VALUE_0", "false"), ("GIT_CONFIG_KEY_1", "core.hooksPath"), ("GIT_CONFIG_VALUE_1", "/dev/null")];

/// Whether a program is git, by name.
pub fn is_git(program: &str) -> bool {
    program.rsplit('/').next() == Some("git")
}

/// The arguments to start `program` with: its own, with the safe settings in front when it is git.
pub fn args_for(program: &str, args: &[&str]) -> Vec<String> {
    let mut out: Vec<String> = if is_git(program) { ARGS.iter().map(|a| a.to_string()).collect() } else { Vec::new() };
    out.extend(args.iter().map(|a| a.to_string()));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_git_gets_the_settings_in_front_of_its_arguments() {
        assert_eq!(args_for("git", &["status"]), ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "status"]);
        assert_eq!(args_for("/usr/bin/git", &["push"])[4], "push");
        assert_eq!(args_for("gh", &["run", "list"]), ["run", "list"]);
        assert_eq!(args_for("bash", &["git"]), ["git"]);
        assert!(!is_git("git-evil") && !is_git("bash") && is_git("/opt/homebrew/bin/git"));
    }
}
