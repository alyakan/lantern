//! Removing the worktree of a thread whose work is merged, when the user says so on its row. The branch stays, so what could
//! be lost is what isn't in git, and what only git's record of the worktree leads to. Everything of that kind is either named
//! to the user first or keeps the worktree: an offer that is missing costs some disk space, a lost file is gone.
//!
//! It is all or nothing. The whole folder is moved out of its place in one step (to `REMOVING`), git's record of it goes in
//! another, and only then is the folder moved to where things are deleted (see `Aside`). So where it is says how far that got,
//! whoever else changed git's records meanwhile: what is in `REMOVING` always goes back to its place, now when git's record
//! can't go, or at the next launch when Lantern quit in between (`put_back`), and is never deleted.

use super::scan::{self, Env};
use super::threads::{self, Aside, Output, Part, Place, Rest};
use crate::git::{self, At, Checked};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

/// Where a worktree is between the steps: `<this>/<whose, see threads::this_lantern>/<repository>/<worktree>`, beside the worktrees.
pub(super) const REMOVING: &str = ".removing";
/// More than this that isn't in git can't be read through before saying yes, so it isn't offered.
const NAMES: usize = 12;

/// A merged thread's worktree that can go, as the user is asked about it.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Offer {
    /// What it takes on disk now.
    pub bytes: u64,
    /// Everything in it that git ignores, by name (a folder ends in `/`), and Xcode's folders for it (`~/Library/…/`): it is
    /// nowhere else, and goes with it.
    pub ignored: Vec<String>,
}

const TOO_MANY: &str = "There is more in it that isn't in git than can be named.";

/// In a name, it would read as another one.
fn odd(c: char) -> bool {
    c.is_control() || matches!(c, '\u{fffd}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// What a worktree is like now, as far as can be asked again in the moment it goes.
struct Look {
    checked: Checked,
    tip: String,
    ignored: Vec<String>,
}

fn look(env: &Env, place: &Place, branch: &str, made_in: &Path) -> Result<Look, String> {
    let path_env = env.path_env.as_deref();
    let checked = threads::made_by_lantern(place, made_in, path_env)?;
    let run = |args: &[&str]| git::run_with(At::Worktree(&checked), &scan::lockless(args), path_env, threads::LIMIT, &[]);
    if let Some(what) = git::only_there(&checked) {
        return Err(format!("Git keeps something for this worktree alone ({what})."));
    }
    // Git isn't asked about repositories inside it, whose own settings it would follow: one of those keeps the worktree anyway.
    let git::Snapshot { tip, loose } = git::snapshot(&place.repo, &checked, branch, path_env)?;
    if !loose.is_empty() {
        return Err("It has uncommitted changes.".into());
    }
    // Every file is marked H unless git was told to overlook it (assume-unchanged, skip-worktree).
    if run(&["ls-files", "-v", "-z"])?.split('\0').any(|l| !l.is_empty() && !l.starts_with("H ")) {
        return Err("Git was told to overlook changes to some of its files.".into());
    }
    if git::commits_only_there(&place.repo, &checked, branch, path_env)? > 0 {
        return Err("Commits were made in it that are on no branch.".into());
    }
    let list = run(&["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"])?;
    let ignored: Vec<String> = list.split('\0').filter(|n| !n.is_empty() && n.rsplit('/').next() != Some(".DS_Store")).map(String::from).collect();
    if ignored.len() > NAMES || ignored.iter().any(|n| n.contains(odd)) {
        return Err(TOO_MANY.into());
    }
    if scan::holds_mount(checked.root()) {
        return Err("Another disk is mounted in it.".into());
    }
    Ok(Look { checked, tip, ignored })
}

/// Whether no program has anything open in it, or in Xcode's folders for it. What can't be told is a program.
fn quiet(root: &Path, xcode: &[Part], lsof: &dyn Fn() -> Option<String>) -> Result<(), String> {
    let folders: Vec<&Path> = std::iter::once(root).chain(xcode.iter().map(|p| p.path.as_path())).collect();
    let free = lsof().and_then(|open| threads::in_use(&folders, &open)) == Some(false);
    free.then_some(()).ok_or("A program is using the worktree, or Lantern couldn't check.".into())
}

/// All there is to ask of a worktree before it may go, what costs least first: what it is like, Xcode's folders for it, and
/// what they and it take on disk and are called.
fn examine(env: &Env, place: &Place, branch: &str, made_in: &Path, lsof: &dyn Fn() -> Option<String>) -> Result<(Look, Vec<Part>, Offer), String> {
    if !git::landed(&place.repo, branch, env.path_env.as_deref()) {
        return Err("Its branch isn't merged.".into());
    }
    let seen = look(env, place, branch, made_in)?;
    let root = seen.checked.root();
    if env.in_use.iter().any(|f| f.starts_with(root)) {
        return Err("A chat is at work in it.".into());
    }
    quiet(root, &[], lsof)?;
    // Git says nothing of a clone or another worktree in a folder it ignores, and neither does a folder nobody can read.
    let inside: Option<Vec<PathBuf>> = std::fs::read_dir(root).ok().and_then(|rd| rd.map(|e| Some(e.ok()?.path())).collect());
    let all = inside.map(|all| Output { folder: root.to_path_buf(), parts: all.into_iter().filter(|p| p.file_name().is_some_and(|n| n != ".git")).collect() });
    let parts = all.and_then(|all| threads::survey(&all, &mut Default::default())).ok_or("Another repository or worktree is inside it, or a folder that can't be read.")?;
    let xcode = threads::whole_derived_data(env, root);
    let called = |p: &Part| p.path.strip_prefix(&env.home).ok().and_then(|p| p.to_str()).filter(|p| !p.contains(odd)).map(|p| format!("~/{p}/"));
    let ignored: Vec<String> = seen.ignored.iter().cloned().map(Some).chain(xcode.iter().map(called)).collect::<Option<_>>().filter(|all: &Vec<_>| all.len() <= NAMES).ok_or(TOO_MANY)?;
    let bytes = parts.iter().chain(&xcode).map(|p| p.bytes).sum();
    Ok((seen, xcode, Offer { bytes, ignored }))
}

/// Whether the worktree at `place`, whose thread works on `branch`, could be removed without losing work: one Lantern made,
/// with that branch merged (see `git::landed`), nothing running in it, and nothing in it that isn't in git but what is named.
pub fn offer(env: &Env, place: &Place, branch: &str, made_in: &Path, lsof: &dyn Fn() -> Option<String>) -> Result<Offer, String> {
    examine(env, place, branch, made_in, lsof).map(|(_, _, offer)| offer)
}

/// Takes a merged thread's worktree away: the user said so, shown the files `named`. Everything is asked again first, and what
/// can change in a moment once more with the thread held asleep, and still held when `gone` is called: it is. The caller
/// deletes it; the branch stays.
pub fn remove(env: &Env, place: &Place, branch: &str, named: &[String], rest: &Rest, gone: &dyn Fn()) -> Result<Aside, String> {
    let nothing = |e: String| format!("{e} Nothing was removed.");
    let unnamed = |ignored: &[String]| match ignored.iter().find(|f| !named.contains(f)) {
        Some(f) => Err(format!("{f} would go with it, which isn't in git and wasn't named before.")),
        None => Ok(()),
    };
    let (seen, xcode, offer) = examine(env, place, branch, rest.made_in, rest.lsof).map_err(nothing)?;
    unnamed(&offer.ignored).map_err(nothing)?;
    let mut done = Err("The thread is no longer asleep. Nothing was removed.".to_string());
    (rest.hold)(&mut || {
        let still = look(env, place, branch, rest.made_in).and_then(|now| {
            if now.tip != seen.tip {
                return Err("Its branch moved on.".into());
            }
            unnamed(&now.ignored)?;
            quiet(now.checked.root(), &xcode, rest.lsof)
        });
        done = still.map_err(nothing).and_then(|_| take_away(&seen.checked, rest.made_in));
        if let Ok(dir) = &done {
            gone();
            for (n, part) in xcode.iter().enumerate() {
                threads::move_aside(part, &dir.join((n + 1).to_string()));
            }
        }
    });
    Ok(Aside { bytes: offer.bytes, dir: done? })
}

/// Moves the worktree out of its place, has git forget it, and moves it to a folder that is to be deleted: that folder. Or
/// leaves both as they were.
fn take_away(wt: &Checked, made_in: &Path) -> Result<PathBuf, String> {
    let nothing = |e: String| format!("{e} Nothing was removed.");
    let root = wt.root();
    let (made_in, meta) = std::fs::canonicalize(made_in).and_then(|m| Ok((m, std::fs::symlink_metadata(root)?))).map_err(|e| nothing(format!("{e}.")))?;
    let removing = made_in.join(REMOVING);
    let _ = std::fs::create_dir(&removing);
    let to = root.strip_prefix(&made_in).ok().map(|rel| removing.join(threads::this_lantern()).join(rel));
    let to = to.filter(|_| std::fs::symlink_metadata(&removing).is_ok_and(|m| m.is_dir())).filter(|to| to.parent().is_some_and(|up| std::fs::create_dir_all(up).is_ok()));
    let part = Part { path: root.to_path_buf(), id: (meta.dev(), meta.ino()), bytes: 0 };
    let (Some(to), Some(dir)) = (to, threads::clearing_folder(&made_in)) else { return Err(nothing("The folder can't be moved.".into())) };
    let undone = |e: String| {
        let _ = std::fs::remove_dir(&dir);
        let _ = dir.parent().map(std::fs::remove_dir);
        drop_empty(&to);
        Err(e)
    };
    if !threads::move_aside(&part, &to) {
        return undone(nothing("The folder can't be moved.".into()));
    }
    let whole = format!("It is whole, in {}, and stays there until Lantern can put it back, which it tries at each start.", to.display());
    if let Err(e) = git::forget_worktree(wt) {
        return undone(if std::fs::rename(&to, root).is_ok() { nothing(e) } else { format!("{e} And the worktree couldn't be put back in its place. {whole}") });
    }
    if std::fs::rename(&to, dir.join("0")).is_err() {
        return undone(format!("Git has forgotten the worktree, but its folder can't be deleted. {whole}"));
    }
    drop_empty(&to);
    Ok(dir)
}

/// Deletes the empty folders `gone` was in, up to `REMOVING`.
fn drop_empty(gone: &Path) {
    for up in gone.ancestors().skip(1).take(3) {
        if std::fs::remove_dir(up).is_err() || up.file_name().is_some_and(|n| n == REMOVING) {
            return;
        }
    }
}

/// The folders in `REMOVING`, one for each Lantern that was removing something.
fn removers(made_in: &Path) -> Vec<(String, PathBuf)> {
    let Some(removing) = std::fs::canonicalize(made_in).ok().map(|m| m.join(REMOVING)).filter(|r| std::fs::symlink_metadata(r).is_ok_and(|m| m.is_dir())) else { return vec![] };
    folders(&removing)
}

fn folders(dir: &Path) -> Vec<(String, PathBuf)> {
    threads::inside(dir).into_iter().filter(|(_, _, is_dir)| *is_dir).map(|(name, path, _)| (name, path)).collect()
}

/// Puts back the worktrees an earlier Lantern moved out of their place and then quit, whatever git knows of them now: whether
/// there were any. One whose place is taken stays where it is (see `aside`). For launch.
pub fn put_back(made_in: &Path) -> bool {
    let Ok(made_in) = std::fs::canonicalize(made_in) else { return false };
    let mut any = false;
    for (_, by) in removers(&made_in).into_iter().filter(|(by, _)| !threads::runs(by)) {
        // A repository's folder is a real one, and never one of Lantern's own here, such as where things are deleted.
        for (repo, worktrees) in folders(&by).into_iter().filter(|(repo, _)| !repo.starts_with('.')) {
            let repo = made_in.join(repo);
            let _ = std::fs::create_dir(&repo);
            if !std::fs::symlink_metadata(&repo).is_ok_and(|m| m.is_dir()) {
                continue;
            }
            for (name, at) in folders(&worktrees) {
                any = true;
                // Over nothing or an empty folder; a rename onto anything else fails, and changes nothing.
                if std::fs::rename(&at, repo.join(name)).is_ok() {
                    drop_empty(&at);
                }
            }
        }
    }
    any
}

/// Where the worktree whose place is `root` is instead, when it was being removed and couldn't be put back.
pub fn aside(made_in: &Path, root: &Path) -> Option<PathBuf> {
    let place = Path::new(root.parent()?.file_name()?).join(root.file_name()?);
    removers(made_in).into_iter().map(|(_, by)| by.join(&place)).find(|at| std::fs::symlink_metadata(at).is_ok_and(|m| m.is_dir()))
}

#[cfg(test)]
mod tests {
    use super::super::scan::tests::git;
    use super::super::threads::tests::{asleep, cargo_target, derived, quiet, thread, write, Thread};
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// A thread's worktree with a commit on its branch, which is merged on the remote.
    fn merged() -> Thread {
        let t = thread();
        work(&t);
        land(&t);
        t
    }

    fn work(t: &Thread) {
        write(&t.place.root.join("feature.txt"), "done");
        git(&t.place.root, &["add", "."]);
        git(&t.place.root, &["commit", "-m", "the feature"]);
    }

    fn land(t: &Thread) {
        git(&t.w.repo, &["merge", "--no-ff", "-m", "merged", "lantern/job"]);
        git(&t.w.repo, &["push", "origin", "main"]);
    }

    fn ignore(t: &Thread, lines: &str) {
        write(&t.w.repo.join(".git/info/exclude"), lines);
    }

    fn mode(path: &Path, mode: u32) {
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
    }

    impl Thread {
        fn offer(&self) -> Result<Offer, String> {
            offer(&self.w.env, &self.place, "lantern/job", &self.made_in, &quiet)
        }

        fn named(&self) -> Vec<String> {
            self.offer().unwrap().ignored
        }

        fn remove_with(&self, named: &[String], lsof: &dyn Fn() -> Option<String>, hold: &dyn Fn(&mut dyn FnMut()) -> bool) -> Result<u64, String> {
            let said = std::cell::Cell::new(0);
            let aside = remove(&self.w.env, &self.place, "lantern/job", named, &Rest { made_in: &self.made_in, lsof, hold }, &|| said.set(said.get() + 1));
            assert_eq!(said.get(), usize::from(aside.is_ok()), "said to be gone when it is, and only then");
            let aside = aside?;
            assert!(!self.place.root.exists(), "gone at once, however long deleting it takes");
            let (freed, left) = aside.delete();
            assert_eq!(left, None);
            Ok(freed)
        }

        fn remove(&self, named: &[String]) -> Result<u64, String> {
            self.remove_with(named, &quiet, &asleep)
        }

        /// It can be worked in as before: git knows it, and nothing in it changed.
        fn is_whole(&self) -> bool {
            self.place.root.join("feature.txt").exists() && git(&self.place.root, &["status", "--porcelain"]).is_empty() && git(&self.w.repo, &["worktree", "list"]).contains("job-w1 ") && !self.made_in.join(REMOVING).exists()
        }
    }

    #[test]
    fn a_worktree_is_offered_once_its_branch_is_merged_with_everything_in_it_that_isnt_in_git() {
        let t = thread();
        assert!(t.offer().unwrap_err().contains("isn't merged"), "nothing was done in it");
        work(&t);
        assert!(t.offer().unwrap_err().contains("isn't merged"));
        land(&t);
        assert_eq!(t.named(), Vec::<String>::new());
        // By name, whatever the name: a folder called build or target may hold anything.
        ignore(&t, "build/\n.env\n.DS_Store\n");
        write(&t.place.root.join("build/thesis.txt"), "mine");
        write(&t.place.root.join("target/results.csv"), "mine");
        write(&t.place.root.join("node_modules/pkg/index.js"), "x");
        write(&t.place.root.join(".env"), "KEY=1");
        write(&t.place.root.join(".DS_Store"), "x");
        cargo_target(&t.place.root.join("src-tauri"));
        let offer = t.offer().unwrap();
        assert_eq!(offer.ignored, [".env", "build/", "node_modules/", "src-tauri/target/", "target/"]);
        assert!(offer.bytes >= 100_000);
        // Not committed, or on another branch, or a worktree of the user's own: not offered.
        write(&t.place.root.join("new.txt"), "mine");
        assert!(t.offer().unwrap_err().contains("uncommitted"));
        std::fs::remove_file(t.place.root.join("new.txt")).unwrap();
        git(&t.place.root, &["checkout", "-b", "other"]);
        assert!(t.offer().is_err());
        let theirs = t.w.env.home.join("dev/app-wt");
        git(&t.w.repo, &["worktree", "add", theirs.to_str().unwrap(), "lantern/job"]);
        let place = Place { repo: t.w.repo.clone(), root: theirs };
        assert!(offer_of(&t, &place).unwrap_err().contains("didn't make"));
    }

    fn offer_of(t: &Thread, place: &Place) -> Result<Offer, String> {
        offer(&t.w.env, place, "lantern/job", &t.made_in, &quiet)
    }

    #[test]
    fn more_that_isnt_in_git_than_can_be_named_is_not_offered() {
        let t = merged();
        ignore(&t, "*.log\n");
        (0..12).for_each(|n| write(&t.place.root.join(format!("{n}.log")), "x"));
        assert_eq!(t.named().len(), 12);
        write(&t.place.root.join("12.log"), "x");
        assert!(t.offer().is_err());
        std::fs::remove_file(t.place.root.join("12.log")).unwrap();
        std::fs::remove_file(t.place.root.join("11.log")).unwrap();
        // Nor one whose name can't be shown as it is.
        write(&t.place.root.join("a\nb.log"), "x");
        assert!(t.offer().is_err());
    }

    #[test]
    fn a_worktree_with_a_repository_anywhere_in_it_is_neither_offered_nor_removed() {
        type Make = dyn Fn(&Thread) -> PathBuf;
        fn unsaved(at: &Path) -> PathBuf {
            write(&at.join("unsaved.txt"), "mine");
            at.join("unsaved.txt")
        }
        fn clone(t: &Thread, at: &str) -> PathBuf {
            let at = t.place.root.join(at);
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            git(&t.w.repo, &["clone", "-q", t.w.repo.to_str().unwrap(), at.to_str().unwrap()]);
            unsaved(&at)
        }
        let cases: [(&str, &Make); 6] = [
            ("a worktree", &|t| {
                let at = t.place.root.join(".worktrees/other");
                git(&t.w.repo, &["worktree", "add", "-q", "-b", "other", at.to_str().unwrap()]);
                unsaved(&at)
            }),
            ("a clone", &|t| clone(t, ".worktrees/clone")),
            ("one in target", &|t| (cargo_target(&t.place.root.join("src-tauri")), clone(t, "src-tauri/target/debug/deep/clone")).1),
            ("one in node_modules", &|t| clone(t, "node_modules/a/node_modules/b")),
            ("a bare one", &|t| {
                let at = t.place.root.join("scratch/bare");
                std::fs::create_dir_all(at.parent().unwrap()).unwrap();
                git(&t.w.repo, &["clone", "-q", "--bare", t.w.repo.to_str().unwrap(), at.to_str().unwrap()]);
                at.join("HEAD")
            }),
            ("a folder that can't be read", &|t| {
                write(&t.place.root.join("scratch/shut/file"), "mine");
                mode(&t.place.root.join("scratch/shut"), 0o000);
                t.place.root.join("scratch/shut")
            }),
        ];
        for (what, make) in cases {
            let t = merged();
            ignore(&t, ".worktrees/\n");
            let file = make(&t);
            let names = [".worktrees/", "scratch/", "node_modules/", "src-tauri/target/"].map(String::from);
            let (offered, removed) = (t.offer(), t.remove(&names));
            let there = std::fs::symlink_metadata(&file).is_ok();
            if what.contains("read") && there {
                mode(&file, 0o700);
            }
            assert!(offered.is_err() && removed.is_err() && there, "{what}: {offered:?} {removed:?} {there}");
        }
    }

    #[test]
    fn nothing_a_repository_inside_the_worktree_is_set_up_to_run_is_run() {
        let t = thread();
        let (sub, marker) = (t.place.root.join("sub"), t.w.env.home.join("ran"));
        git(&t.w.repo, &["clone", "-q", t.w.repo.to_str().unwrap(), sub.to_str().unwrap()]);
        // Its commit is part of the work, and its own settings run a program when git looks at its files.
        work(&t);
        land(&t);
        write(&sub.join(".git/info/attributes"), "* filter=x\n");
        git(&sub, &["config", "filter.x.clean", &format!("touch '{}'; cat", marker.display())]);
        write(&sub.join("a.txt"), "HELLO");
        assert!(t.offer().is_err() && t.remove(&[]).is_err());
        assert!(!marker.exists());
        // It is one git would run.
        git(&t.place.root, &["status", "--ignore-submodules=none"]);
        assert!(marker.exists());
    }

    #[test]
    fn work_git_status_doesnt_show_keeps_the_worktree() {
        type Make = dyn Fn(&Thread);
        let cases: [(&str, &Make); 5] = [
            ("a change git was told to overlook", &|t| {
                git(&t.place.root, &["update-index", "--assume-unchanged", "a.txt"]);
                write(&t.place.root.join("a.txt"), "mine");
            }),
            ("another way to overlook it", &|t| {
                git(&t.place.root, &["update-index", "--skip-worktree", "a.txt"]);
                write(&t.place.root.join("a.txt"), "mine");
            }),
            ("a commit on no branch", &|t| {
                git(&t.place.root, &["checkout", "-q", "--detach"]);
                write(&t.place.root.join("lone.txt"), "mine");
                git(&t.place.root, &["add", "."]);
                git(&t.place.root, &["commit", "-q", "-m", "on no branch"]);
                git(&t.place.root, &["checkout", "-q", "lantern/job"]);
            }),
            ("a bisect under way", &|t| drop(git(&t.place.root, &["bisect", "start"]))),
            ("a worktree the user locked", &|t| drop(git(&t.w.repo, &["worktree", "lock", t.place.root.to_str().unwrap()]))),
        ];
        for (what, make) in cases {
            let t = merged();
            make(&t);
            let (offered, removed) = (t.offer(), t.remove(&[]));
            assert!(offered.is_err() && removed.is_err() && t.place.root.join("feature.txt").exists(), "{what}: {offered:?} {removed:?}");
        }
    }

    #[test]
    fn removing_a_merged_worktree_keeps_its_branch_and_every_other_worktree() {
        let t = merged();
        // Another one whose folder is missing (on a drive that isn't there, say), and git is not to forget it.
        let away = t.w.env.home.join("away");
        git(&t.w.repo, &["worktree", "add", "-b", "away", away.to_str().unwrap()]);
        std::fs::rename(&away, t.w.env.home.join("elsewhere")).unwrap();
        let target = cargo_target(&t.place.root.join("src-tauri"));
        // Folders git can't delete from: it would stop halfway, with its record gone.
        mode(&target.join("debug"), 0o500);
        assert!(t.remove(&t.named()).unwrap() >= 100_000);
        assert!(!t.place.root.exists() && !t.made_in.join(REMOVING).exists() && !t.made_in.join(threads::CLEARING).exists());
        assert!(git(&t.w.repo, &["branch", "--list", "lantern/job"]).contains("lantern/job"));
        let list = git(&t.w.repo, &["worktree", "list"]);
        assert!(!list.contains("job-w1") && list.contains("away"), "{list}");
    }

    #[test]
    fn a_removal_git_refuses_leaves_the_worktree_as_it_was() {
        let t = merged();
        let admin = t.w.repo.join(".git/worktrees");
        // Git can't drop its record.
        let shut = |run: &mut dyn FnMut()| {
            mode(&admin, 0o500);
            run();
            mode(&admin, 0o700);
            true
        };
        let e = t.remove_with(&[], &quiet, &shut).unwrap_err();
        assert!(e.contains("Nothing was removed") && t.is_whole(), "{e}");
        // Locked in the last moment.
        let lock = |run: &mut dyn FnMut()| {
            git(&t.w.repo, &["worktree", "lock", t.place.root.to_str().unwrap()]);
            run();
            git(&t.w.repo, &["worktree", "unlock", t.place.root.to_str().unwrap()]);
            true
        };
        assert!(t.remove_with(&[], &quiet, &lock).unwrap_err().contains("Nothing was removed") && t.is_whole());
        assert!(t.remove(&[]).is_ok());
    }

    #[test]
    fn a_merged_worktree_is_not_removed_over_new_work_a_program_or_a_thread_that_woke() {
        let t = merged();
        let not = |r: Result<u64, String>, why: &str| {
            let e = r.unwrap_err();
            assert!(e.contains(why) && e.contains("Nothing was removed") && t.place.root.join("feature.txt").exists(), "{why}: {e}");
        };
        not(t.remove_with(&[], &quiet, &|_| false), "asleep");
        let open = format!("p1\nn{}/feature.txt\n", t.place.root.display());
        not(t.remove_with(&[], &|| Some(open.clone()), &asleep), "program");
        not(t.remove_with(&[], &|| None, &asleep), "program");
        // Nor is it offered.
        assert!(offer(&t.w.env, &t.place, "lantern/job", &t.made_in, &|| Some(open.clone())).is_err());
        // One that starts while the thread is being held asleep.
        let started = std::cell::Cell::new(false);
        let late = |run: &mut dyn FnMut()| {
            started.set(true);
            run();
            true
        };
        not(t.remove_with(&[], &|| if started.get() { Some(open.clone()) } else { quiet() }, &late), "program");
        // A file that isn't in git and wasn't named, there before or made as it was being removed.
        ignore(&t, ".env\n");
        let env = |run: &mut dyn FnMut()| {
            write(&t.place.root.join(".env"), "KEY=1");
            run();
            true
        };
        not(t.remove_with(&[], &quiet, &env), ".env");
        not(t.remove(&["other".into()]), ".env");
        // Work saved meanwhile, and then committed.
        let save = |run: &mut dyn FnMut()| {
            write(&t.place.root.join("late.txt"), "mine");
            run();
            true
        };
        not(t.remove_with(&[".env".into()], &quiet, &save), "uncommitted");
        let commit = |run: &mut dyn FnMut()| {
            git(&t.place.root, &["add", "."]);
            git(&t.place.root, &["commit", "-m", "late"]);
            run();
            true
        };
        not(t.remove(&[".env".into()]), "uncommitted");
        std::fs::remove_file(t.place.root.join("late.txt")).unwrap();
        let commit = |run: &mut dyn FnMut()| {
            write(&t.place.root.join("late.txt"), "mine");
            commit(run)
        };
        not(t.remove_with(&[".env".into()], &quiet, &commit), "moved on");
        not(t.remove(&[".env".into()]), "isn't merged");
    }

    /// What a removal by the process `by` leaves when it is cut short between the two moves.
    fn cut_short(t: &Thread, by: &str) -> PathBuf {
        let at = t.made_in.join(REMOVING).join(by).join("app/job-w1");
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        std::fs::rename(&t.place.root, &at).unwrap();
        at
    }

    #[test]
    fn a_worktree_with_a_relative_link_to_its_repository_goes_back_too() {
        let t = merged();
        git(&t.w.repo, &["config", "worktree.useRelativePaths", "true"]);
        git(&t.w.repo, &["worktree", "repair", t.place.root.to_str().unwrap()]);
        let link = std::fs::read_to_string(t.place.root.join(".git")).unwrap();
        assert!(link.starts_with("gitdir: ../"), "{link}");
        assert!(t.offer().is_ok());
        cut_short(&t, "1");
        assert!(put_back(&t.made_in));
        assert!(t.is_whole());
    }

    #[test]
    fn a_worktree_whose_record_somebody_else_dropped_goes_back_and_is_never_deleted() {
        let t = merged();
        ignore(&t, ".env\n");
        write(&t.place.root.join(".env"), "KEY=1");
        cut_short(&t, "1");
        git(&t.w.repo, &["worktree", "prune", "--expire=now"]);
        assert!(put_back(&t.made_in));
        assert!(t.place.root.join(".env").exists() && !t.made_in.join(REMOVING).exists() && !t.made_in.join(threads::CLEARING).exists());
    }

    #[test]
    fn a_process_id_another_program_has_now_holds_nothing_back() {
        let t = merged();
        let mut other = std::process::Command::new("sleep").arg("30").spawn().unwrap();
        cut_short(&t, &other.id().to_string());
        assert!(put_back(&t.made_in));
        let _ = (other.kill(), other.wait());
        assert!(t.is_whole());
    }

    #[test]
    fn xcodes_folder_for_a_removed_worktree_goes_with_it_and_is_named_and_counted() {
        let t = merged();
        let home = &t.w.env.home;
        let before = t.offer().unwrap().bytes;
        // What the clear at its sleep leaves of one, and what else may be there.
        let mine = derived(home, "App-aaa", &t.place.root.join("App.xcodeproj"));
        std::fs::remove_dir_all(mine.join("Build")).unwrap();
        write(&mine.join("SourcePackages/checkouts/dep/.git/HEAD"), "ref: refs/heads/main");
        write(&mine.join("Logs/Test/run.xcresult"), &"x".repeat(200_000));
        let main = derived(home, "App-bbb", &t.w.repo.join("App.xcodeproj"));
        let cloned = derived(home, "App-ccc", &t.place.root.join("Other.xcodeproj"));
        write(&cloned.join("mine/.git/HEAD"), "ref: refs/heads/main");
        let offer = t.offer().unwrap();
        assert_eq!(offer.ignored, ["~/Library/Developer/Xcode/DerivedData/App-aaa/"]);
        assert!(offer.bytes >= before + 200_000);
        // Not agreed to, or Xcode has the project open: both stay.
        assert!(t.remove(&[]).unwrap_err().contains("App-aaa"));
        let open = format!("p1\nn{}/Logs/x\n", mine.display());
        assert!(t.remove_with(&offer.ignored, &|| Some(open.clone()), &asleep).unwrap_err().contains("program"));
        assert!(t.is_whole() && mine.exists());
        assert!(t.remove(&offer.ignored).unwrap() >= before + 200_000);
        assert!(!t.place.root.exists() && !mine.exists() && main.exists() && cloned.exists());
    }

    #[test]
    fn a_removal_lantern_quit_in_the_middle_of_is_undone_at_the_next_launch_or_kept_and_found() {
        let t = merged();
        assert!(!put_back(&t.made_in) && aside(&t.made_in, &t.place.root).is_none());
        cut_short(&t, "1");
        assert!(put_back(&t.made_in) && t.is_whole());
        // Another Lantern is at it now.
        let at = cut_short(&t, &threads::this_lantern());
        assert!(!put_back(&t.made_in) && at.exists());
        std::fs::rename(&at, &t.place.root).unwrap();
        std::fs::remove_dir_all(t.made_in.join(REMOVING)).unwrap();
        // Something else is in its place: both stay, and where it is can be said.
        let at = cut_short(&t, "1");
        write(&t.place.root.join("new.txt"), "mine");
        assert!(put_back(&t.made_in));
        assert!(at.join("feature.txt").exists() && t.place.root.join("new.txt").exists());
        assert_eq!(aside(&t.made_in, &t.place.root), Some(std::fs::canonicalize(&at).unwrap()));
        // What isn't a repository's folder is never moved: not to where things are deleted, nor through a link.
        let elsewhere = t.w.env.home.join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::fs::create_dir_all(t.made_in.join(threads::CLEARING)).unwrap();
        std::os::unix::fs::symlink(&elsewhere, t.made_in.join("link")).unwrap();
        let odd = [".clearing/2-2", "link/x"].map(|p| t.made_in.join(REMOVING).join("1").join(p));
        odd.iter().for_each(|p| write(&p.join("mine.txt"), "mine"));
        put_back(&t.made_in);
        assert!(odd.iter().all(|p| p.join("mine.txt").exists()));
        std::fs::remove_dir_all(t.made_in.join(REMOVING).join("1/.clearing")).unwrap();
        std::fs::remove_dir_all(t.made_in.join(REMOVING).join("1/link")).unwrap();
        // Until the place is free.
        std::fs::remove_dir_all(&t.place.root).unwrap();
        assert!(put_back(&t.made_in) && t.is_whole() && aside(&t.made_in, &t.place.root).is_none());
    }
}
