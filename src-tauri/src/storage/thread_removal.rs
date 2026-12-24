//! Removing the worktree of a thread whose work is merged, when the user says so on its row. The branch stays, so what could
//! be lost is what isn't in git, and what only git's record of the worktree leads to. Everything of that kind is either named
//! to the user first or keeps the worktree: an offer that is missing costs some disk space, a lost file is gone.
//!
//! It is all or nothing. The whole folder is moved out of its place in one step, git's record of it goes in another, and only
//! then is anything deleted (see `Aside`). When git's record can't go, the folder is moved back; when Lantern quits in
//! between, the next one does that (`unfinished`).

use super::scan::{self, Env};
use super::threads::{self, Aside, Output, Part, Place, Rest};
use crate::git::{self, At, Checked};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

/// Where a worktree is between the two steps: `<this>/<process id>/<repository>/<worktree>`, beside the worktrees.
const REMOVING: &str = ".removing";
/// More than this that isn't in git can't be read through before saying yes, so it isn't offered.
const NAMES: usize = 12;

/// A merged thread's worktree that can go, as the user is asked about it.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Offer {
    /// What it takes on disk now.
    pub bytes: u64,
    /// Everything in it that git ignores, by name (a folder ends in `/`): it is nowhere else, and goes with it.
    pub ignored: Vec<String>,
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
    // A name that would read as another one.
    let odd = |c: char| c.is_control() || matches!(c, '\u{fffd}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
    if ignored.len() > NAMES || ignored.iter().any(|n| n.contains(odd)) {
        return Err("There is more in it that isn't in git than can be named.".into());
    }
    if scan::holds_mount(checked.root()) {
        return Err("Another disk is mounted in it.".into());
    }
    Ok(Look { checked, tip, ignored })
}

/// Whether no program has anything open in it. What can't be told is a program.
fn quiet(root: &Path, lsof: &dyn Fn() -> Option<String>) -> Result<(), String> {
    let free = lsof().and_then(|open| threads::in_use(&[root], &open)) == Some(false);
    free.then_some(()).ok_or("A program is using the worktree, or Lantern couldn't check.".into())
}

/// All there is to ask of a worktree before it may go, what costs least first, and what it takes on disk.
fn examine(env: &Env, place: &Place, branch: &str, made_in: &Path, lsof: &dyn Fn() -> Option<String>) -> Result<(Look, u64), String> {
    if !git::landed(&place.repo, branch, env.path_env.as_deref()) {
        return Err("Its branch isn't merged.".into());
    }
    let seen = look(env, place, branch, made_in)?;
    let root = seen.checked.root();
    if env.in_use.iter().any(|f| f.starts_with(root)) {
        return Err("A chat is at work in it.".into());
    }
    quiet(root, lsof)?;
    // Git says nothing of a clone or another worktree in a folder it ignores, and neither does a folder nobody can read.
    let inside: Option<Vec<PathBuf>> = std::fs::read_dir(root).ok().and_then(|rd| rd.map(|e| Some(e.ok()?.path())).collect());
    let all = inside.map(|all| Output { folder: root.to_path_buf(), parts: all.into_iter().filter(|p| p.file_name().is_some_and(|n| n != ".git")).collect() });
    let parts = all.and_then(|all| threads::survey(&all, &mut Default::default())).ok_or("Another repository or worktree is inside it, or a folder that can't be read.")?;
    let bytes = parts.iter().map(|p| p.bytes).sum();
    Ok((seen, bytes))
}

/// Whether the worktree at `place`, whose thread works on `branch`, could be removed without losing work: one Lantern made,
/// with that branch merged (see `git::landed`), nothing running in it, and nothing in it that isn't in git but what is named.
pub fn offer(env: &Env, place: &Place, branch: &str, made_in: &Path, lsof: &dyn Fn() -> Option<String>) -> Result<Offer, String> {
    examine(env, place, branch, made_in, lsof).map(|(seen, bytes)| Offer { bytes, ignored: seen.ignored })
}

/// Takes a merged thread's worktree away: the user said so, shown the files `named`. Everything is asked again first, and what
/// can change in a moment once more with the thread held asleep, and still held when `gone` is called: it is. The caller
/// deletes it; the branch stays.
pub fn remove(env: &Env, place: &Place, branch: &str, named: &[String], rest: &Rest, gone: &dyn Fn()) -> Result<Aside, String> {
    let nothing = |e: String| format!("{e} Nothing was removed.");
    let unnamed = |ignored: &[String]| match ignored.iter().find(|f| !named.contains(f)) {
        Some(f) => Err(format!("{f} is in it, which isn't in git and wasn't named before.")),
        None => Ok(()),
    };
    let (seen, bytes) = examine(env, place, branch, rest.made_in, rest.lsof).map_err(nothing)?;
    unnamed(&seen.ignored).map_err(nothing)?;
    let mut done = Err("The thread is no longer asleep. Nothing was removed.".to_string());
    (rest.hold)(&mut || {
        let still = look(env, place, branch, rest.made_in).and_then(|now| {
            if now.tip != seen.tip {
                return Err("Its branch moved on.".into());
            }
            unnamed(&now.ignored)?;
            quiet(now.checked.root(), rest.lsof)
        });
        done = still.map_err(nothing).and_then(|_| take_away(&seen.checked, rest.made_in));
        if done.is_ok() {
            gone();
        }
    });
    let gone = done?;
    // From here it only has to be deleted, by the next Lantern if not by this one.
    let dir = threads::clearing_folder(rest.made_in).filter(|dir| std::fs::rename(&gone, dir.join("0")).is_ok());
    drop_empty(&gone);
    Ok(Aside { bytes, dir: dir.unwrap_or(gone) })
}

/// Moves the worktree out of its place and has git forget it, or leaves both as they were: where it is now.
fn take_away(wt: &Checked, made_in: &Path) -> Result<PathBuf, String> {
    let nothing = |e: String| format!("{e} Nothing was removed.");
    let root = wt.root();
    let (made_in, meta) = std::fs::canonicalize(made_in).and_then(|m| Ok((m, std::fs::symlink_metadata(root)?))).map_err(|e| nothing(format!("{e}.")))?;
    let removing = made_in.join(REMOVING);
    let _ = std::fs::create_dir(&removing);
    let to = root.strip_prefix(&made_in).ok().map(|rel| removing.join(std::process::id().to_string()).join(rel));
    let to = to.filter(|_| std::fs::symlink_metadata(&removing).is_ok_and(|m| m.is_dir())).filter(|to| to.parent().is_some_and(|up| std::fs::create_dir_all(up).is_ok()));
    let part = Part { path: root.to_path_buf(), id: (meta.dev(), meta.ino()), bytes: 0 };
    let Some(to) = to.filter(|to| threads::move_aside(&part, to)) else { return Err(nothing("The folder can't be moved.".into())) };
    let Err(e) = git::forget_worktree(wt) else { return Ok(to) };
    if std::fs::rename(&to, root).is_err() {
        return Err(format!("{e} The worktree couldn't be put back in its place: it is whole, in {}, and Lantern puts it back the next time it starts.", to.display()));
    }
    drop_empty(&to);
    Err(nothing(e))
}

/// Deletes the empty folders `gone` was in, up to `REMOVING`.
fn drop_empty(gone: &Path) {
    for up in gone.ancestors().skip(1).take(3) {
        if std::fs::remove_dir(up).is_err() || up.file_name().is_some_and(|n| n == REMOVING) {
            return;
        }
    }
}

/// Ends the removals an earlier Lantern quit in the middle of: a worktree git still knows goes back to its place, and one it
/// has forgotten is to be deleted. What can't be told stays where it is. For launch.
pub fn unfinished(made_in: &Path) -> Vec<Aside> {
    let Ok(made_in) = std::fs::canonicalize(made_in) else { return vec![] };
    let removing = made_in.join(REMOVING);
    if !std::fs::symlink_metadata(&removing).is_ok_and(|m| m.is_dir()) {
        return vec![];
    }
    let folders = |dir: &Path| threads::inside(dir).into_iter().filter(|(_, _, is_dir)| *is_dir);
    let mut forgotten = vec![];
    for (_, by, _) in folders(&removing).filter(|(pid, _, _)| !threads::runs(pid)) {
        for (repo, worktrees, _) in folders(&by) {
            for (name, at, _) in folders(&worktrees) {
                let place = made_in.join(&repo).join(name);
                let record = std::fs::read_to_string(at.join(".git")).ok().and_then(|p| Some(PathBuf::from(p.trim().strip_prefix("gitdir:")?.trim()))).filter(|p| p.is_absolute());
                // Its repository is there, so whether it has the record can be told (it may be on a disk that isn't).
                let Some(record) = record.filter(|r| r.ancestors().nth(2).is_some_and(Path::is_dir)) else { continue };
                if !record.is_dir() {
                    forgotten.extend(threads::clearing_folder(&made_in).filter(|dir| std::fs::rename(&at, dir.join("0")).is_ok()).map(|dir| Aside { bytes: 0, dir }));
                } else if git::worktree_gone(&place) {
                    let _ = std::fs::create_dir_all(place.parent().unwrap_or(&made_in));
                    let _ = std::fs::rename(&at, &place);
                }
                drop_empty(&at);
            }
        }
    }
    forgotten
}

#[cfg(test)]
mod tests {
    use super::super::scan::tests::git;
    use super::super::threads::tests::{asleep, cargo_target, quiet, thread, write, Thread};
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
        assert!(!t.place.root.exists() && !t.made_in.join(REMOVING).exists());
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

    #[test]
    fn a_removal_lantern_quit_in_the_middle_of_is_undone_or_finished_at_the_next_launch() {
        let t = merged();
        let aside = |pid: &str| t.made_in.join(REMOVING).join(pid).join("app/job-w1");
        let quit = |pid: &str| {
            std::fs::create_dir_all(aside(pid).parent().unwrap()).unwrap();
            std::fs::rename(&t.place.root, aside(pid)).unwrap();
        };
        let launch = || unfinished(&t.made_in).into_iter().map(|a| a.delete().1).collect::<Vec<_>>();
        // Moved aside, and git still knows it: it goes back.
        quit("1");
        assert!(launch().is_empty() && t.is_whole());
        // Another Lantern is at it now.
        let ours = std::process::id().to_string();
        quit(&ours);
        assert!(launch().is_empty() && aside(&ours).exists());
        std::fs::rename(aside(&ours), &t.place.root).unwrap();
        std::fs::remove_dir_all(t.made_in.join(REMOVING)).unwrap();
        // Something else is in its place: both stay.
        quit("1");
        write(&t.place.root.join("new.txt"), "mine");
        assert!(launch().is_empty() && aside("1").join("feature.txt").exists() && t.place.root.join("new.txt").exists());
        std::fs::remove_dir_all(&t.place.root).unwrap();
        // Git's record is gone, so everything had been checked and agreed: it is finished.
        git(&t.w.repo, &["worktree", "remove", t.place.root.to_str().unwrap()]);
        assert_eq!(launch(), [None]);
        assert!(!t.made_in.join(REMOVING).exists() && !t.place.root.exists());
    }
}
