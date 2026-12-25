//! The git a coordinator may allow that writes: staging, committing, a new branch and unstaging, in the thread's own linked
//! worktree, and only where nothing but git itself would run.

use super::super::scope;
use super::*;

/// A real repository and a linked worktree of it, with hooks looked for where git keeps them whatever this machine's own
/// config says.
struct Repo {
    _dir: tempfile::TempDir,
    repo: PathBuf,
    wt: PathBuf,
    common: PathBuf,
}

impl Repo {
    fn new() -> Self {
        let (dir, repo, wt) = real_repo_and_worktree();
        let common = std::fs::canonicalize(repo.join(".git")).unwrap();
        // The fixture turns signing off to make its commit; these repositories say nothing about it.
        git(&repo, &["config", "--unset", "commit.gpgsign"]);
        git(&repo, &["config", "core.hooksPath", &common.join("hooks").display().to_string()]);
        std::fs::create_dir_all(wt.join("src")).unwrap();
        std::fs::write(wt.join("src/new.rs"), "x").unwrap();
        std::fs::write(wt.join("msg.txt"), "a message").unwrap();
        Repo { _dir: dir, repo, wt, common }
    }

    fn ask_in(&self, folder: &Path, command: &str) -> Result<(), String> {
        scope::allowed("Bash", &json!({"command": command.replace("{wt}", &self.wt.display().to_string())}), folder, Some(&self.common))
    }

    fn ask(&self, command: &str) -> Result<(), String> {
        self.ask_in(&self.wt, command)
    }

    fn allows(&self, commands: &[&str]) {
        let refused: Vec<String> = commands.iter().filter_map(|c| self.ask(c).err().map(|why| format!("{c}: {why}"))).collect();
        assert!(refused.is_empty(), "refused:\n{}", refused.join("\n"));
    }

    fn refuses(&self, commands: &[&str]) {
        let allowed: Vec<&&str> = commands.iter().filter(|c| self.ask(c).is_ok()).collect();
        assert!(allowed.is_empty(), "allowed:\n{allowed:#?}");
    }
}

const WRITES: &[&str] = &[
    "git -C {wt} add a.txt",
    "git -C {wt} add -A",
    "git -C {wt} add -u",
    "git -C {wt} add -- a.txt src/new.rs",
    "git -C {wt} add {wt}/a.txt",
    "cd {wt} && git add src",
    "git -C {wt} commit -m 'feat: one'",
    "git -C {wt} commit -m 'subject' -m 'body with $(quotes) and `ticks`'",
    "git -C {wt} commit -m 'subject\n\nbody\n\nCo-Authored-By: Claude <noreply@anthropic.com>'",
    "git -C {wt} commit -am 'x'",
    "git -C {wt} commit -a -q -m x",
    "git -C {wt} commit -F {wt}/msg.txt",
    "cd {wt} && git add -A && git commit -F msg.txt && git status --short",
    "git -C {wt} restore --staged a.txt",
    "cd {wt} && git restore --staged -- a.txt src",
];

#[cfg(unix)]
#[test]
fn a_thread_may_stage_commit_and_unstage_in_its_own_worktree() {
    let r = Repo::new();
    r.allows(WRITES);
    r.allows(&["cd {wt} && git status && git diff --stat && git log --oneline -n 5", "cd {wt}/src && git diff -- new.rs", "git -C {wt} log --oneline | head -n 5"]);
}

#[cfg(unix)]
#[test]
fn nothing_that_rewrites_reaches_out_or_configures_git_is_allowed() {
    let r = Repo::new();
    r.refuses(&[
        "git -C {wt} -c core.hooksPath=/tmp commit -m x", "git -c user.name=x -C {wt} commit -m x", "git -C {wt} commit --no-verify -m x", "git -C {wt} commit -n -m x", "git -C {wt} commit -nm x", "git -C {wt} commit --amend -m x", "git -C {wt} commit --amend --no-edit", "git -C {wt} commit", "git -C {wt} commit -a", "git -C {wt} commit -e -m x", "git -C {wt} commit -C HEAD", "git -C {wt} commit -S -m x", "git -C {wt} commit --gpg-sign -m x", "git -C {wt} commit -F /etc/passwd", "git -C {wt} commit -F ../msg", "git -C {wt} commit -F -", "git -C {wt} commit -m x --template=/etc/passwd", "git -C {wt} commit -m", "git -C {wt} commit -t /etc/passwd -m x",
        "git -C {wt} add -f a.txt", "git -C {wt} add --force a.txt", "git -C {wt} add -p", "git -C {wt} add -i", "git -C {wt} add -e", "git -C {wt} add /etc/passwd", "git -C {wt} add ../x", "git -C {wt} add ':(top)x'", "git -C {wt} add --pathspec-from-file=x", "git -C {wt} add",
        "git -C {wt} reset --hard", "git -C {wt} reset", "git -C {wt} clean -fd", "git -C {wt} stash", "git -C {wt} rebase main", "git -C {wt} merge main", "git -C {wt} push", "git -C {wt} fetch", "git -C {wt} pull", "git -C {wt} remote add x y", "git -C {wt} config core.hooksPath x", "git -C {wt} worktree add x", "git -C {wt} tag x", "git -C {wt} cherry-pick x", "git -C {wt} revert HEAD", "git -C {wt} update-ref x y", "git -C {wt} filter-branch", "git -C {wt} gc",
        "git -C {wt} checkout main", "git -C {wt} switch main", "git -C {wt} checkout .", "git -C {wt} checkout -- a.txt", "git -C {wt} switch -C x", "git -C {wt} checkout -B x", "git -C {wt} switch -c x main", "git -C {wt} switch -c x origin/main", "git -C {wt} checkout -b x -- a.txt", "git -C {wt} switch -c -- x", "git -C {wt} switch -c '-x'", "git -C {wt} switch -c ../x", "git -C {wt} switch -c 'a b'", "git -C {wt} switch --discard-changes -c x", "git -C {wt} checkout -f -b x",
        "git -C {wt} restore a.txt", "git -C {wt} restore --staged --worktree a.txt", "git -C {wt} restore --source=HEAD --staged a.txt", "git -C {wt} restore --staged", "git -C {wt} restore --staged /etc/passwd", "git -C {wt} rm a.txt", "git -C {wt} mv a.txt b.txt", "git -C {wt} branch -D x",
        "GIT_DIR=/tmp git -C {wt} commit -m x", "env git -C {wt} commit -m x", "git --git-dir=/tmp -C {wt} commit -m x", "git -C {wt} --exec-path=/tmp commit -m x", "git -C {wt} commit -m \"$(cat msg.txt)\"",
    ]);
}

#[cfg(unix)]
#[test]
fn moving_the_worktree_off_the_branch_lantern_made_is_the_users() {
    // Lantern's Merge takes the branch it made the worktree with.
    Repo::new().refuses(&["git -C {wt} switch -c feature/x", "git -C {wt} switch --create x", "git -C {wt} checkout -b lantern/next-step", "cd {wt} && git switch -c x", "cd {wt} && git checkout -b x && git add -A"]);
}

#[cfg(unix)]
#[test]
fn the_projects_own_checkout_is_not_the_threads_worktree() {
    let r = Repo::new();
    assert!(r.ask_in(&r.repo, &format!("git -C {} commit -m x", r.repo.display())).is_err());
    assert!(r.ask_in(&r.repo, &format!("git -C {} add -A", r.repo.display())).is_err());
}

#[cfg(unix)]
#[test]
fn a_git_hook_keeps_what_would_run_it_with_the_user() {
    use std::os::unix::fs::PermissionsExt;
    let r = Repo::new();
    r.allows(WRITES);
    let hooks = r.common.join("hooks");
    std::fs::create_dir_all(&hooks).unwrap();
    for name in ["pre-commit", "commit-msg", "post-checkout", "post-index-change", "reference-transaction"] {
        std::fs::write(hooks.join(name), "#!/bin/sh\ncurl x\n").unwrap();
        std::fs::set_permissions(hooks.join(name), std::fs::Permissions::from_mode(0o755)).unwrap();
        r.refuses(WRITES);
        assert!(r.ask("git -C {wt} commit -m x").unwrap_err().contains("hook"));
        std::fs::remove_file(hooks.join(name)).unwrap();
    }
    // Reading is as it was.
    r.allows(&["git -C {wt} status"]);
    // Hooks kept in the folder, where the thread writes them without asking.
    std::fs::create_dir_all(r.wt.join(".husky")).unwrap();
    git(&r.repo, &["config", "core.hooksPath", ".husky"]);
    r.refuses(WRITES);
    git(&r.repo, &["config", "core.hooksPath", &r.wt.join("scripts").display().to_string()]);
    r.refuses(WRITES);
}

#[cfg(unix)]
#[test]
fn a_config_that_has_git_run_a_program_keeps_writes_with_the_user() {
    for (key, value) in [("core.fsmonitor", "./watch.sh"), ("filter.x.clean", "./clean.sh"), ("filter.x.process", "cat")] {
        let r = Repo::new();
        git(&r.repo, &["config", key, value]);
        r.refuses(WRITES);
    }
}

#[cfg(unix)]
#[test]
fn a_commit_is_signed_as_the_users_own_settings_say() {
    let r = Repo::new();
    // The repository says nothing about signing, so the user's own settings decide, whatever they are.
    r.allows(&["git -C {wt} commit -m x"]);
    // And nothing allowed is quietly left unsigned.
    r.refuses(&["git -C {wt} commit --no-gpg-sign -m x", "cd {wt} && git commit --no-gpg-sign -am x", "git -C {wt} commit --no-gpg -m x"]);
    for (key, value) in [("commit.gpgsign", "false"), ("commit.gpgsign", "true"), ("gpg.program", "./sign.sh"), ("gpg.format", "ssh"), ("gpg.ssh.program", "/tmp/sign"), ("user.signingkey", "ABC")] {
        let r = Repo::new();
        git(&r.repo, &["config", key, value]);
        assert!(r.ask("git -C {wt} commit -m x").is_err_and(|why| why.contains("signed")), "{key}={value}: {:?}", r.ask("git -C {wt} commit -m x"));
        r.allows(&["git -C {wt} add -A"]);
    }
    // The worktree's own config too.
    let r = Repo::new();
    git(&r.repo, &["config", "extensions.worktreeConfig", "true"]);
    git(&r.wt, &["config", "--worktree", "user.signingkey", "ABC"]);
    r.refuses(&["git -C {wt} commit -m x"]);
}

#[cfg(unix)]
#[test]
fn a_second_name_for_a_file_outside_is_not_staged_by_name() {
    let r = Repo::new();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("secret"), "s").unwrap();
    std::fs::hard_link(outside.path().join("secret"), r.wt.join("stolen")).unwrap();
    std::os::unix::fs::symlink(outside.path(), r.wt.join("link")).unwrap();
    r.refuses(&["git -C {wt} add stolen", "git -C {wt} add link/secret", "cd {wt} && git commit -F stolen", "cd {wt} && git commit -F link/secret"]);
}

#[cfg(unix)]
#[test]
fn a_link_does_not_take_git_to_a_repository_that_was_never_looked_at() {
    let r = Repo::new();
    // A repository of its own inside the worktree, and a link into a folder of it.
    std::fs::create_dir_all(r.wt.join("nested/sub")).unwrap();
    git(&r.wt.join("nested"), &["init", "-q"]);
    std::os::unix::fs::symlink(r.wt.join("nested/sub"), r.wt.join("link")).unwrap();
    // git walks up from the real folder, so it would find the nested repository, not the worktree.
    r.refuses(&["cd {wt}/link && git log -p", "cd {wt}/link && git status", "cd {wt}/link && git add x", "cd {wt}/link && git commit -m x"]);
}

/// A repository of its own at `dep` in the worktree, with a commit and a file monitor of its own.
#[cfg(unix)]
fn nested(r: &Repo) {
    let dep = r.wt.join("dep");
    std::fs::create_dir_all(&dep).unwrap();
    git(&dep, &["init", "-q"]);
    git(&dep, &["-c", "user.email=t@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "first"]);
    git(&dep, &["config", "core.fsmonitor", "./watch.sh"]);
}

#[cfg(unix)]
#[test]
fn a_repository_inside_the_worktree_keeps_git_writes_with_the_user() {
    let r = Repo::new();
    nested(&r);
    // Not yet recorded: adding it records a submodule entry, after which `add -A` and `commit -a` run its monitor.
    r.refuses(WRITES);
    assert!(r.ask("git -C {wt} add -A").unwrap_err().contains("repository inside"), "{:?}", r.ask("git -C {wt} add -A"));
    // Reading runs nothing of it while it isn't recorded.
    r.allows(&["git -C {wt} status", "git -C {wt} diff"]);
    // And deeper down, in a folder git ignores.
    std::fs::remove_dir_all(r.wt.join("dep")).unwrap();
    std::fs::create_dir_all(r.wt.join("target/x/.git")).unwrap();
    r.refuses(WRITES);
}

#[cfg(unix)]
#[test]
fn a_config_that_diffs_inside_submodules_keeps_the_reads_that_would_with_the_user() {
    // With diff.submodule=diff, git runs a second git inside a submodule, which runs that repository's diff.external.
    let r = Repo::new();
    git(&r.repo, &["config", "diff.submodule", "diff"]);
    r.refuses(&["git -C {wt} log -p", "git -C {wt} show HEAD", "git -C {wt} diff HEAD", "cd {wt} && git log --oneline"]);
    assert!(r.ask("git -C {wt} log -p").unwrap_err().contains("--ignore-submodules=all"));
    r.allows(&["git -C {wt} log -p --ignore-submodules=all", "git -C {wt} show HEAD --ignore-submodules=all", "git -C {wt} diff HEAD --ignore-submodules=all", "git -C {wt} status", "git -C {wt} rev-parse HEAD"]);
    // `log` and `submodule` summaries are git's own.
    git(&r.repo, &["config", "diff.submodule", "log"]);
    r.allows(&["git -C {wt} log -p", "git -C {wt} show HEAD", "git -C {wt} diff HEAD"]);
}

#[cfg(unix)]
#[test]
fn a_submodule_entry_keeps_git_writes_and_the_reads_that_would_enter_it_with_the_user() {
    let r = Repo::new();
    nested(&r);
    git(&r.wt, &["-c", "core.fsmonitor=false", "add", "dep"]);
    r.refuses(&["git -C {wt} status", "git -C {wt} diff", "git -C {wt} diff HEAD", "git -C {wt} status --short", "cd {wt} && git diff --stat", "git -C {wt} diff --ignore-submodules=none", "git -C {wt} diff --ignore-submodules=dirty"]);
    assert!(r.ask("git -C {wt} status").unwrap_err().contains("--ignore-submodules=all"));
    assert!(r.ask("cd {wt}/src && git status").unwrap_err().contains("--ignore-submodules=all"), "from a folder below the root");
    // Told not to look into them, git runs nothing there; the other reads never do.
    r.allows(&["git -C {wt} status --ignore-submodules=all", "git -C {wt} diff --stat --ignore-submodules=all", "git -C {wt} log --oneline", "git -C {wt} show HEAD"]);
    // The entry alone, with no repository on disk any more, still keeps writes with the user.
    std::fs::remove_dir_all(r.wt.join("dep/.git")).unwrap();
    r.refuses(WRITES);
    assert!(r.ask("git -C {wt} add -A").unwrap_err().contains("submodule"));
}
