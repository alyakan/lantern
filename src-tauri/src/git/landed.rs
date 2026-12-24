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

/// Whether `branch` has work of its own and every change in it is in the remote's default branch now, to the letter: merged,
/// rebased or squashed. The user is told "merged", so whatever leaves a doubt says no: main went on changing the same lines,
/// the merge was reverted, or the last commit made here was thrown away.
pub fn landed(repo: &Path, branch: &str, path_env: Option<&str>) -> bool {
    if !usable_ref(branch) {
        return false;
    }
    let Some(Landing { tip, there }) = landing(repo, branch, path_env) else { return false };
    // The branch's own log says what was committed on it: one that only moved onto newer work has nothing to merge.
    let made = |what: &str| ["commit", "cherry-pick", "revert", "am"].iter().any(|w| what.strip_prefix(w).is_some_and(|rest| rest.starts_with([':', ' '])));
    let log = run(repo, &["reflog", "show", "--format=%H %gs", &format!("refs/heads/{branch}")], path_env).unwrap_or_default();
    let own: Vec<&str> = log.lines().filter_map(|l| l.split_once(' ')).filter(|(_, what)| made(what)).map(|(commit, _)| commit).collect();
    let Some(newest) = own.first() else { return false };
    let is_in = |commit: &str, other: &str| run(repo, &["merge-base", "--is-ancestor", commit, other], path_env).is_ok();
    let holds = |commit: &str| {
        if !is_in(commit, &there) {
            return merges_to_nothing(repo, commit, None, &there, path_env);
        }
        // Main has the commit itself, but it may have been reverted since: its changes are what counts, from where it came in.
        let first = || own.iter().rev().find(|c| is_in(c, commit)).and_then(|c| run(repo, &["rev-parse", "--verify", "-q", &format!("{c}^")], path_env).ok());
        forked_from(repo, commit, &there, path_env).or_else(first).is_some_and(|from| merges_to_nothing(repo, commit, Some(&from), &there, path_env))
    };
    holds(&tip) && (is_in(newest, &tip) || holds(newest))
}

/// Where the work of `commit`, which `there` has, left the line that a merge brought it into. None when no merge did: main
/// simply went on from it.
fn forked_from(repo: &Path, commit: &str, there: &str, path_env: Option<&str>) -> Option<String> {
    // Every commit after it, the oldest first, each with its parents.
    let after = run(repo, &["rev-list", "--ancestry-path", "--topo-order", "--reverse", "--parents", &format!("{commit}..{there}")], path_env).ok()?;
    let have: std::collections::HashSet<&str> = after.lines().filter_map(|l| l.split(' ').next()).chain([commit]).collect();
    let line = after.lines().map(|l| l.split(' ').collect::<Vec<_>>()).find(|c| c.len() > 2 && !have.contains(c[1]))?;
    run(repo, &["merge-base", line[1], commit], path_env).ok()
}

/// Whether merging what `commit` changed since `from` into `there` would change nothing, though it has changes of its own.
/// Without `from`, since it left `there`.
fn merges_to_nothing(repo: &Path, commit: &str, from: Option<&str>, there: &str, path_env: Option<&str>) -> bool {
    let tree = |of: &str| run(repo, &["rev-parse", "--verify", "-q", &format!("{of}^{{tree}}")], path_env).ok();
    // A merge driver of the user's own may keep one side whatever the other says: none is run, and a file that needs one is a
    // conflict.
    let Ok(config) = run(repo, &["config", "--list", "--name-only"], path_env) else { return false };
    let drivers: Vec<String> = config.lines().filter(|name| name.starts_with("merge.") && name.ends_with(".driver")).map(|name| format!("{name}=/usr/bin/false")).collect();
    if drivers.iter().any(|d| d.matches('=').count() > 1) {
        return false;
    }
    let Some(fork) = from.map(String::from).or_else(|| run(repo, &["merge-base", there, commit], path_env).ok()) else { return false };
    let (Some(before), Some(mine), Some(theirs)) = (tree(&fork), tree(commit), tree(there)) else { return false };
    let base = from.map(|from| format!("--merge-base={from}"));
    let config = drivers.iter().flat_map(|d| ["-c", d.as_str()]);
    let args: Vec<&str> = config.chain(["-c", "merge.renormalize=false", "merge-tree", "--write-tree", "--no-messages"]).chain(base.as_deref()).chain([there, commit]).collect();
    // A conflict is an error here.
    before != mine && run(repo, &args, path_env).is_ok_and(|merged| merged == theirs)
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
    fn a_merge_that_was_reverted_has_not_landed_until_it_is_back() {
        let (_dir, repo) = with_a_job();
        commit(&repo, "c", "other");
        g(&repo, &["merge", "-q", "--no-ff", "-m", "in", "job"]);
        commit(&repo, "d", "after");
        push(&repo);
        assert!(landed(&repo, "job", None));
        g(&repo, &["revert", "--no-edit", "-m", "1", "HEAD~1"]);
        push(&repo);
        assert!(!landed(&repo, "job", None));
        g(&repo, &["revert", "--no-edit", "HEAD"]);
        push(&repo);
        assert!(landed(&repo, "job", None));
    }

    /// The offer is only for what is certain: it is gone for good once main has gone on in the same lines.
    #[test]
    fn a_merge_whose_lines_main_changed_since_is_not_told_from_a_reverted_one() {
        let (_dir, repo) = with_a_job();
        g(&repo, &["merge", "-q", "--no-ff", "-m", "in", "job"]);
        push(&repo);
        assert!(landed(&repo, "job", None));
        commit(&repo, "b", "two\n");
        push(&repo);
        assert!(!landed(&repo, "job", None));
    }

    #[test]
    fn work_pushed_straight_to_main_and_reverted_there_has_not_landed() {
        let (_dir, repo) = with_a_job();
        g(&repo, &["merge", "-q", "--ff-only", "job"]);
        push(&repo);
        assert!(landed(&repo, "job", None));
        // Another branch's merge after it says nothing of this one.
        g(&repo, &["checkout", "-q", "-b", "next"]);
        commit(&repo, "n", "next");
        g(&repo, &["checkout", "-q", "main"]);
        g(&repo, &["merge", "-q", "--no-ff", "-m", "next", "next"]);
        push(&repo);
        assert!(landed(&repo, "job", None));
        // The first of its two commits.
        g(&repo, &["revert", "--no-edit", "job~1"]);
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
        // Work that is all there is found all the same.
        let (_dir, repo) = with_a_job();
        commit(&repo, ".gitattributes", "* merge=ours\n");
        g(&repo, &["config", "merge.ours.driver", "true"]);
        g(&repo, &["merge", "-q", "--no-ff", "-m", "in", "job"]);
        push(&repo);
        assert!(landed(&repo, "job", None));
    }
}
