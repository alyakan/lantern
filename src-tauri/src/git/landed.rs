//! Whether a branch's work has arrived in the remote's default branch, as the last fetch left it: nothing is fetched here.

use super::*;

/// Where a branch and the branch it is to land in are now: the same two commits have the same answer.
#[derive(Debug, Clone, PartialEq)]
pub struct Landing {
    pub tip: String,
    pub there: String,
}

pub fn landing(repo: &Path, branch: &str, path_env: Option<&str>) -> Option<Landing> {
    let remote = push_remote(repo, path_env)?;
    let there = format!("refs/remotes/{remote}/{}", default_branch(repo, Some(&remote), path_env)?);
    let there = run(repo, &["rev-parse", "--verify", "-q", &format!("{there}^{{commit}}")], path_env).ok()?;
    Some(Landing { tip: tip_of(repo, branch, path_env).ok()?, there })
}

/// Whether `branch` has work of its own and all of it is in the remote's default branch now: merged as it is, or with every
/// change in it there to the letter, as after a rebase or a squash. The user is told "merged", so whatever leaves a doubt says
/// no: main went on changing the same lines, a squash was reverted, or the last commit made here was thrown away.
pub fn landed(repo: &Path, branch: &str, path_env: Option<&str>) -> bool {
    if !usable_ref(branch) {
        return false;
    }
    let Some(Landing { tip, there }) = landing(repo, branch, path_env) else { return false };
    // The branch's own log says what was committed on it: one that only moved onto newer work has nothing to merge.
    let made = |what: &str| ["commit", "cherry-pick", "revert", "am"].iter().any(|w| what.strip_prefix(w).is_some_and(|rest| rest.starts_with([':', ' '])));
    let log = run(repo, &["reflog", "show", "--format=%H %gs", &format!("refs/heads/{branch}")], path_env).unwrap_or_default();
    let Some((newest, _)) = log.lines().filter_map(|l| l.split_once(' ')).find(|(_, what)| made(what)) else { return false };
    let holds = |commit: &str| is_in(repo, commit, &there, path_env) || merges_to_nothing(repo, commit, &there, path_env);
    holds(&tip) && (is_in(repo, newest, &tip, path_env) || holds(newest))
}

fn is_in(repo: &Path, commit: &str, other: &str, path_env: Option<&str>) -> bool {
    run(repo, &["merge-base", "--is-ancestor", commit, other], path_env).is_ok()
}

/// Whether merging `commit` into `there` would change nothing, though it has changes of its own.
fn merges_to_nothing(repo: &Path, commit: &str, there: &str, path_env: Option<&str>) -> bool {
    let tree = |of: &str| run(repo, &["rev-parse", "--verify", "-q", &format!("{of}^{{tree}}")], path_env).ok();
    // A merge driver of the user's own may keep one side whatever the other says.
    let Ok(config) = run(repo, &["config", "--list", "--name-only"], path_env) else { return false };
    if config.lines().any(|name| name.starts_with("merge.") && name.ends_with(".driver")) {
        return false;
    }
    let Ok(fork) = run(repo, &["merge-base", there, commit], path_env) else { return false };
    let (Some(before), Some(mine), Some(theirs)) = (tree(&fork), tree(commit), tree(there)) else { return false };
    // A conflict is an error here.
    let merged = run(repo, &["-c", "merge.renormalize=false", "merge-tree", "--write-tree", "--no-messages", there, commit], path_env);
    before != mine && merged.is_ok_and(|m| m == theirs)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn g(repo: &Path, args: &[&str]) -> String {
        let out = Command::new("git").args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]).args(args).current_dir(repo).output().unwrap();
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn commit(repo: &Path, name: &str, text: &str) {
        std::fs::write(repo.join(name), text).unwrap();
        g(repo, &["add", "-A"]);
        g(repo, &["commit", "-q", "-m", name]);
    }

    /// Commits on `branch`, and goes back to main.
    fn on(repo: &Path, branch: &str, files: &[(&str, &str)]) {
        g(repo, &["checkout", "-q", branch]);
        files.iter().for_each(|(name, text)| commit(repo, name, text));
        g(repo, &["checkout", "-q", "main"]);
    }

    fn squash(repo: &Path) {
        g(repo, &["merge", "-q", "--squash", "job"]);
        g(repo, &["commit", "-q", "-m", "job, in one (#1)"]);
    }

    fn push(repo: &Path) {
        g(repo, &["push", "-q", "-u", "origin", "main"]);
    }

    const TEXT: &str = "fn a() {\n1\n2\n3\n}\n";

    /// A repository on `main` with a remote, and a branch `job` with two commits on it.
    fn with_a_job() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        g(dir.path(), &["init", "-q", "--bare", "-b", "main", "remote.git"]);
        g(&repo, &["init", "-q", "-b", "main"]);
        commit(&repo, "a", TEXT);
        g(&repo, &["remote", "add", "origin", "../remote.git"]);
        push(&repo);
        g(&repo, &["branch", "job"]);
        on(&repo, "job", &[("b", "one\n"), ("a", "fn a() {\n1\n2\n3\n4\n}\n")]);
        (dir, repo)
    }

    #[test]
    fn work_has_landed_when_it_was_merged_rebased_or_squashed_into_the_remotes_main() {
        type Merge = dyn Fn(&Path);
        let merged: [(&str, &Merge); 3] = [
            ("merged", &|r| drop(g(r, &["merge", "-q", "--no-ff", "-m", "in", "job"]))),
            ("picked one by one", &|r| drop(g(r, &["cherry-pick", "job~1", "job"]))),
            ("squashed", &squash),
        ];
        for (how, merge) in merged {
            let (_dir, repo) = with_a_job();
            assert!(!landed(&repo, "job", None), "{how}: not yet");
            // Main went on meanwhile, so nothing is a plain fast-forward, and goes on after.
            commit(&repo, "c", "other");
            merge(&repo);
            commit(&repo, "d", "after");
            assert!(!landed(&repo, "job", None), "{how}, but only on this Mac");
            push(&repo);
            // The main checkout may be anywhere.
            g(&repo, &["reset", "-q", "--hard", "HEAD~3"]);
            assert!(landed(&repo, "job", None), "{how}");
            // One more commit, and it is unmerged again.
            on(&repo, "job", &[("e", "more")]);
            assert!(!landed(&repo, "job", None), "{how}, and one more");
        }
    }

    #[test]
    fn a_branch_with_no_work_of_its_own_has_not_landed() {
        let (_dir, repo) = with_a_job();
        g(&repo, &["branch", "unused"]);
        assert!(!landed(&repo, "unused", None));
        // Moved onto newer work, and still nothing of its own.
        commit(&repo, "c", "newer");
        push(&repo);
        g(&repo, &["checkout", "-q", "unused"]);
        g(&repo, &["merge", "-q", "--ff-only", "main"]);
        g(&repo, &["checkout", "-q", "main"]);
        assert!(!landed(&repo, "unused", None));
        assert!(!landed(&repo, "gone", None) && !landed(&repo, "--all", None));
        // Work that was taken back comes to nothing: there is no change on main to be found, so it isn't called merged.
        g(&repo, &["checkout", "-q", "-b", "undone"]);
        commit(&repo, "f", "x");
        g(&repo, &["revert", "--no-edit", "HEAD"]);
        g(&repo, &["checkout", "-q", "main"]);
        assert!(!landed(&repo, "undone", None));
    }

    #[test]
    fn work_thrown_away_by_a_reset_has_not_landed() {
        let (_dir, repo) = with_a_job();
        g(&repo, &["checkout", "-q", "job"]);
        g(&repo, &["reset", "-q", "--hard", "main"]);
        g(&repo, &["checkout", "-q", "main"]);
        assert!(!landed(&repo, "job", None));
        // One of two commits is thrown away, and only the other is merged.
        on(&repo, "job", &[("g", "kept"), ("h", "thrown away")]);
        g(&repo, &["branch", "-f", "job", "job~1"]);
        g(&repo, &["merge", "-q", "--no-ff", "-m", "in", "job"]);
        push(&repo);
        assert!(!landed(&repo, "job", None));
    }

    #[test]
    fn work_that_was_amended_before_it_was_merged_has_landed() {
        let (_dir, repo) = with_a_job();
        g(&repo, &["checkout", "-q", "job"]);
        std::fs::write(repo.join("b"), "two\n").unwrap();
        g(&repo, &["commit", "-q", "-a", "--amend", "-m", "better"]);
        g(&repo, &["checkout", "-q", "main"]);
        squash(&repo);
        push(&repo);
        assert!(landed(&repo, "job", None));
    }

    #[test]
    fn a_main_checkout_that_is_on_the_work_itself_says_nothing_of_a_merge() {
        let (_dir, repo) = with_a_job();
        g(&repo, &["checkout", "-q", "--detach", "job"]);
        assert!(!landed(&repo, "job", None));
        // Nor does a repository with no remote.
        g(&repo, &["checkout", "-q", "main"]);
        g(&repo, &["merge", "-q", "--no-ff", "-m", "in", "job"]);
        g(&repo, &["remote", "remove", "origin"]);
        assert!(!landed(&repo, "job", None));
    }

    #[test]
    fn a_squash_that_was_reverted_has_not_landed() {
        let (_dir, repo) = with_a_job();
        squash(&repo);
        push(&repo);
        assert!(landed(&repo, "job", None));
        g(&repo, &["revert", "--no-edit", "HEAD"]);
        push(&repo);
        assert!(!landed(&repo, "job", None));
    }

    #[test]
    fn a_change_that_differs_only_in_its_spaces_is_another_change() {
        let (_dir, repo) = with_a_job();
        g(&repo, &["branch", "spaced"]);
        on(&repo, "spaced", &[("a", "fn a() {\n1\n2\n3\n    4\n}\n")]);
        commit(&repo, "a", "fn a() {\n1\n2\n3\n4\n}\n");
        push(&repo);
        assert!(!landed(&repo, "spaced", None));
    }

    #[test]
    fn a_merge_driver_of_the_users_own_is_never_taken_at_its_word() {
        let (_dir, repo) = with_a_job();
        // It keeps main's side of every file, so anything seems to be in already.
        commit(&repo, ".gitattributes", "* merge=ours\n");
        g(&repo, &["config", "merge.ours.driver", "true"]);
        commit(&repo, "b", "main's own\n");
        commit(&repo, "a", "fn a() {\n1\n2\n5\n}\n");
        push(&repo);
        assert!(!landed(&repo, "job", None));
        // A real merge is one all the same.
        g(&repo, &["merge", "-q", "--no-ff", "-X", "ours", "-m", "in", "job"]);
        push(&repo);
        assert!(landed(&repo, "job", None));
    }
}
