//! When a thread's build output is cleared, over a real repository in a temporary folder. What may be cleared is tested in
//! storage/threads.rs.

use super::super::rest::Rests;
use super::*;
use crate::storage::simulators::tests::{Fake, LOGIN, OTHER, THIRD};
use crate::storage::threads::tests::{cargo_target, write};
use std::sync::atomic::AtomicUsize;

struct World {
    host: Arc<FakeHost>,
    o: Arc<Orchestra>,
    rests: Arc<Rests>,
    changes: Arc<AtomicUsize>,
    /// The folders chats run in, as the app says.
    running: Arc<Mutex<Vec<PathBuf>>>,
    home: PathBuf,
    /// Lantern's, one of another thread, and one of the user's.
    sims: Fake,
    _dirs: (tempfile::TempDir, tempfile::TempDir, tempfile::TempDir),
}

fn rests_at(home: &Path, running: &Arc<Mutex<Vec<PathBuf>>>, changes: &Arc<AtomicUsize>) -> Arc<Rests> {
    rests_with(home, running, changes, &Fake::default())
}

fn rests_with(home: &Path, running: &Arc<Mutex<Vec<PathBuf>>>, changes: &Arc<AtomicUsize>, sims: &Fake) -> Arc<Rests> {
    let (running, changes) = (running.clone(), changes.clone());
    let mut rests = Rests::load(home.to_path_buf(), Some(home.join("rests.json")), move || running.lock().unwrap().clone(), move || {
        changes.fetch_add(1, Ordering::SeqCst);
    });
    // The real one is asked in storage/threads.rs: on a Mac under load it can take longer than a round waits for it.
    rests.lsof = Box::new(|| Some("p1\nn/dev/null\n".into()));
    rests.simctl = sims.simctl();
    Arc::new(rests)
}

/// Whether what `cargo_target` compiled is there.
fn built(target: &Path) -> bool {
    target.join("debug/app").exists()
}

impl World {
    /// Long enough for a worktree that couldn't be cleared to be tried again.
    fn hours_later(&self) {
        self.rests.later.lock().unwrap().values_mut().for_each(|(_, at)| *at = std::time::Instant::now());
        self.rests.offered_again_now();
    }
}

/// A lead with one idle thread, `w1`, whose worktree is in a home folder and has a Rust build in it.
async fn world() -> (World, PathBuf) {
    let (host, o, repo, _w) = setup();
    let dir = tempfile::tempdir().unwrap();
    let home = std::fs::canonicalize(dir.path()).unwrap();
    *host.worktrees.lock().unwrap() = home.join("worktrees");
    write(&repo.path().join(".gitignore"), "target\n");
    write(&repo.path().join("Cargo.toml"), "[package]");
    git(repo.path(), &["add", "-A"]);
    git(repo.path(), &["commit", "-q", "-m", "a crate"]);
    spawn_idle(&o, "Login form").await;
    let folder = worktree_folder(&host);
    let target = cargo_target(&folder);
    let (running, changes): (Arc<Mutex<Vec<PathBuf>>>, Arc<AtomicUsize>) = Default::default();
    let sims = Fake::default();
    sims.has(LOGIN, "Lantern temp repo.login-form-w1 iPad", "Booted");
    sims.has(OTHER, "Lantern temp repo.login-form-w12", "Shutdown");
    sims.has(THIRD, "iPhone 17 Pro", "Booted");
    let rests = rests_with(&home, &running, &changes, &sims);
    (World { host, o, rests, changes, running, home, sims, _dirs: (repo, dir, _w) }, target)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_that_finished_and_went_to_sleep_is_cleared_and_told_when_it_works_again() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    w.o.rest_agent("w1").await.unwrap();
    w.rests.round(&w.o).await.await.unwrap();
    assert!(!built(&target) && folder.join("Cargo.toml").exists());
    assert_eq!(w.changes.load(Ordering::SeqCst), 1);
    // The next message says so, once, and also after Lantern was opened again.
    let again = rests_at(&w.home, &w.running, &w.changes);
    for rests in [&w.rests, &again] {
        let note = rests.note(&folder).unwrap();
        assert!(note.starts_with("[Lantern note:") && note.contains("KB of build output") && !note.contains("\n"), "{note}");
    }
    // A command can't carry it, so the message after it does.
    w.rests.works(&folder, false);
    assert!(w.rests.note(&folder).is_some());
    w.rests.works(&folder, true);
    assert!(w.rests.note(&folder).is_none());
    assert!(rests_at(&w.home, &w.running, &w.changes).note(&folder).is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_that_works_or_only_rests_keeps_its_build_output() {
    let (w, target) = world().await;
    for status in [Status::Idle, Status::Working, Status::Waiting, Status::Stopped, Status::Ended] {
        set_status(&w.o, "w1", status);
        w.rests.round(&w.o).await.await.unwrap();
        assert!(built(&target), "{status:?}");
    }
    // Put to sleep for a changed key, not because it was done.
    set_status(&w.o, "w1", Status::Idle);
    w.o.sleep_agent("w1").await.unwrap();
    w.rests.round(&w.o).await.await.unwrap();
    assert!(built(&target));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_asleep_in_the_middle_of_something_is_left_alone_until_that_is_over() {
    let (w, target) = world().await;
    w.o.rest_agent("w1").await.unwrap();
    let with = |change: &dyn Fn(&mut Worker)| change(w.o.inner.lock().unwrap().workers.get_mut("w1").unwrap());
    // Its merge is going in, or a message is on its way to it.
    with(&|t| t.merge = Merge::Merging);
    w.rests.round(&w.o).await.await.unwrap();
    with(&|t| (t.merge, t.reserved) = (Merge::None, true));
    w.rests.round(&w.o).await.await.unwrap();
    with(&|t| t.reserved = false);
    // A chat of the user's runs in its worktree.
    w.hours_later();
    w.running.lock().unwrap().push(target.parent().unwrap().to_path_buf());
    w.rests.round(&w.o).await.await.unwrap();
    assert!(built(&target));
    w.running.lock().unwrap().clear();
    w.hours_later();
    w.rests.round(&w.o).await.await.unwrap();
    assert!(!built(&target));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_that_wakes_before_the_clear_keeps_its_build_output() {
    let (w, target) = world().await;
    w.o.rest_agent("w1").await.unwrap();
    // It is being woken: whoever holds this has its claude starting.
    let waking = w.o.asleep.lock().await;
    let (rests, o) = (w.rests.clone(), w.o.clone());
    let round = tokio::spawn(async move { rests.round(&o).await.await });
    tokio::time::sleep(Duration::from_millis(1500)).await;
    set_status(&w.o, "w1", Status::Idle);
    drop(waking);
    round.await.unwrap().unwrap();
    assert!(built(&target));
}

#[tokio::test(flavor = "multi_thread")]
async fn what_is_built_in_a_worktree_after_it_was_cleared_stays_until_its_thread_works_again() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    w.o.rest_agent("w1").await.unwrap();
    w.rests.round(&w.o).await.await.unwrap();
    // The user tries the branch out by hand, and Lantern is opened again meanwhile.
    cargo_target(&folder);
    w.rests.round(&w.o).await.await.unwrap();
    w.o.forget("w1");
    w.o.register_asleep("s1", "w1", "Login form", &folder, "sess-1", Some("lantern/login-form"), false).await.unwrap();
    let again = rests_at(&w.home, &w.running, &w.changes);
    again.round(&w.o).await.await.unwrap();
    assert!(built(&target));
    // It works, and sleeps.
    again.works(&folder, true);
    set_status(&w.o, "w1", Status::Idle);
    w.o.rest_agent("w1").await.unwrap();
    again.round(&w.o).await.await.unwrap();
    assert!(!built(&target));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_team_that_sleeps_together_is_cleared_after_it_left_the_list() {
    let (w, target) = world().await;
    let slots = ["s1".to_string(), "w1".to_string()];
    // Not a thread that works, whatever the window thinks.
    set_status(&w.o, "w1", Status::Working);
    w.o.leave_to_rest(&w.rests, &slots);
    w.rests.round(&w.o).await.await.unwrap();
    assert!(built(&target));
    set_status(&w.o, "w1", Status::Idle);
    w.o.leave_to_rest(&w.rests, &slots);
    w.o.forget("w1");
    w.o.forget("s1");
    // Its claude is still stopping.
    w.running.lock().unwrap().push(target.parent().unwrap().to_path_buf());
    w.rests.round(&w.o).await.await.unwrap();
    assert!(built(&target));
    w.running.lock().unwrap().clear();
    w.hours_later();
    w.rests.round(&w.o).await.await.unwrap();
    assert!(!built(&target));
    let _ = &w.host;
}

#[tokio::test(flavor = "multi_thread")]
async fn threads_already_asleep_when_their_lead_opens_are_cleared_too_but_not_in_the_users_own_worktree() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    w.o.forget("w1");
    let repo = w._dirs.0.path().to_path_buf();
    let theirs = w.home.join("mine/feature");
    std::fs::create_dir_all(theirs.parent().unwrap()).unwrap();
    git(&repo, &["worktree", "add", "-q", "-b", "feature", theirs.to_str().unwrap()]);
    let kept = [cargo_target(&theirs), cargo_target(&repo)];
    w.o.register_asleep("s1", "w1", "Login form", &folder, "sess-1", Some("lantern/login-form"), false).await.unwrap();
    w.o.register_asleep("s1", "s7", "Feature", &theirs, "sess-7", None, true).await.unwrap();
    w.o.register_asleep("s1", "s8", "In the folder", &repo, "sess-8", None, true).await.unwrap();
    w.rests.round(&w.o).await.await.unwrap();
    assert!(!built(&target));
    assert!(kept.iter().all(|t| t.join("debug/app").exists()));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_that_worked_and_slept_again_during_its_clear_is_cleared_again() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    w.o.rest_agent("w1").await.unwrap();
    // As the clear is told of, the thread works, builds and goes to sleep once more.
    let (o, me): (_, Arc<Mutex<Option<Arc<Rests>>>>) = (w.o.clone(), Default::default());
    let (again, at) = (me.clone(), folder.clone());
    let rests = Arc::new(Rests::load(w.home.clone(), None, Vec::new, move || {
        let Some(rests) = again.lock().unwrap().take() else { return };
        cargo_target(&at);
        rests.works(&at, true);
        o.inner.lock().unwrap().workers.get_mut("w1").unwrap().rested = true;
    }));
    *me.lock().unwrap() = Some(rests.clone());
    rests.round(&w.o).await.await.unwrap();
    assert!(built(&target));
    rests.round(&w.o).await.await.unwrap();
    assert!(!built(&target));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_that_worked_and_slept_again_while_nothing_was_found_is_cleared_next_time() {
    let (mut w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    std::fs::remove_dir_all(&target).unwrap();
    w.o.rest_agent("w1").await.unwrap();
    // It wakes while its worktree is looked at, before there is anything in it to clear.
    let (o, at, told) = (w.o.clone(), folder.clone(), Arc::new(AtomicUsize::new(0)));
    let me: Arc<Mutex<Option<std::sync::Weak<Rests>>>> = Default::default();
    let (again, asked) = (me.clone(), told.clone());
    Arc::get_mut(&mut w.rests).unwrap().lsof = Box::new(move || {
        if asked.fetch_add(1, Ordering::SeqCst) == 0 {
            again.lock().unwrap().as_ref().unwrap().upgrade().unwrap().works(&at, true);
            o.inner.lock().unwrap().workers.get_mut("w1").unwrap().rested = true;
        }
        Some("p1\nn/dev/null\n".into())
    });
    *me.lock().unwrap() = Some(Arc::downgrade(&w.rests));
    w.rests.round(&w.o).await.await.unwrap();
    cargo_target(&folder);
    w.rests.round(&w.o).await.await.unwrap();
    assert!(!built(&target));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_worktree_that_is_in_use_is_asked_about_less_and_less_often() {
    let (mut w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    let asked = Arc::new(AtomicUsize::new(0));
    let (count, open) = (asked.clone(), format!("p1\nn/dev/null\nn{}/server.log\n", std::fs::canonicalize(&folder).unwrap().display()));
    Arc::get_mut(&mut w.rests).unwrap().lsof = Box::new(move || {
        count.fetch_add(1, Ordering::SeqCst);
        Some(open.clone())
    });
    w.o.rest_agent("w1").await.unwrap();
    // A bell that rings for some other thread doesn't look at this one again.
    for _ in 0..5 {
        w.rests.round(&w.o).await.await.unwrap();
    }
    assert_eq!(asked.load(Ordering::SeqCst), 1);
    let mut waits = vec![];
    for _ in 0..7 {
        waits.push(w.rests.later.lock().unwrap().values().next().unwrap().1.saturating_duration_since(std::time::Instant::now()).as_secs().div_ceil(60));
        w.hours_later();
        w.rests.round(&w.o).await.await.unwrap();
    }
    assert_eq!(waits, [10, 20, 40, 80, 160, 160, 160]);
    // Its thread works again: the next sleep starts over.
    w.rests.works(&folder, true);
    assert!(w.rests.later.lock().unwrap().is_empty() && built(&target));
}

#[tokio::test(flavor = "multi_thread")]
async fn deleting_holds_nothing_up_and_is_said_only_when_it_is_done() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    // Something big is being deleted.
    let (done, until) = std::sync::mpsc::channel::<()>();
    let (rests, (started, begun)) = (w.rests.clone(), std::sync::mpsc::channel());
    let deleting = std::thread::spawn(move || {
        let _held = rests.stuck.lock().unwrap();
        started.send(()).unwrap();
        until.recv().unwrap();
    });
    begun.recv().unwrap();
    w.o.rest_agent("w1").await.unwrap();
    let going = w.rests.round(&w.o).await;
    assert!(!built(&target) && !going.is_finished());
    // Its row doesn't say so yet, but the thread is told: its build output is gone from where it was. And rounds go on.
    assert!(w.rests.space(&w.o, "s1", &Folders::new()).is_empty() && w.changes.load(Ordering::SeqCst) == 0);
    assert!(w.rests.note(&folder).unwrap().contains("cleared build output"));
    drop(w.rests.round(&w.o).await);
    assert!(w.o.asleep.try_lock().is_ok(), "a thread can be woken meanwhile");
    done.send(()).unwrap();
    deleting.join().unwrap();
    going.await.unwrap();
    assert!(w.rests.space(&w.o, "s1", &Folders::new())["w1"].cleared >= 100_000 && w.changes.load(Ordering::SeqCst) == 1);
}

/// Commits something on w1's branch in its worktree, merges it, and pushes that to a remote.
fn merged(w: &World, folder: &Path) {
    let repo = w._dirs.0.path();
    write(&folder.join("feature.txt"), "done");
    git(folder, &["add", "-A"]);
    git(folder, &["commit", "-q", "-m", "the feature"]);
    let remote = w.home.join("remote.git");
    std::fs::create_dir_all(&remote).unwrap();
    git(&remote, &["init", "-q", "--bare"]);
    git(repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    let main = git::current_branch(repo).unwrap();
    git(repo, &["push", "-q", "-u", "origin", &main]);
    git(repo, &["remote", "set-head", "origin", &main]);
    land(w);
}

fn land(w: &World) {
    let repo = w._dirs.0.path();
    git(repo, &["merge", "-q", "--no-ff", "-m", "in", "lantern/login-form"]);
    git(repo, &["push", "-q"]);
}

type Folders = super::super::rest::Chats;

impl World {
    async fn round(&self) {
        self.rests.round(&self.o).await.await.unwrap();
    }

    fn offer(&self) -> Option<crate::storage::thread_removal::Offer> {
        self.rests.space(&self.o, "s1", &Folders::new()).remove("w1").and_then(|s| s.offer)
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_merged_threads_worktree_is_offered_while_it_sleeps_and_no_longer() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    merged(&w, &folder);
    // Resting is not asleep: its claude, and whatever it started, would have to be stopped for it.
    w.round().await;
    assert!(w.offer().is_none());
    w.o.rest_agent("w1").await.unwrap();
    w.round().await;
    let space = w.rests.space(&w.o, "s1", &Folders::new());
    let offer = space["w1"].offer.clone().unwrap();
    // What it takes now, after the clear; what is left of the target is named all the same.
    assert!(space["w1"].cleared >= 100_000 && offer.bytes > 0 && offer.bytes < 100_000, "{space:?}");
    assert_eq!(offer.ignored, ["target/"]);
    // Not in another chat's list, and not while another chat of the window's is in it, asleep or not. Its own is no other.
    assert!(w.rests.space(&w.o, "s2", &Folders::new()).is_empty());
    let at = |slot: &str, place: String| Folders::from([(slot.to_string(), vec!["/elsewhere".to_string(), place])]);
    let chats = |slot: &str| at(slot, folder.join("src").to_str().unwrap().to_string());
    assert!(w.rests.space(&w.o, "s1", &chats("u1"))["w1"].offer.is_none());
    assert!(w.rests.space(&w.o, "s1", &chats("w1"))["w1"].offer.is_some());
    // One that was put in it may have named it by its branch or its folder's name.
    for (name, free) in [("lantern/login-form", false), (folder.file_name().unwrap().to_str().unwrap(), false), ("other", true)] {
        assert_eq!(w.rests.space(&w.o, "s1", &at("u1", name.into()))["w1"].offer.is_some(), free, "{name}");
    }
    // The moment it works again it is gone, and it doesn't come back with the next sleep unless it is still so.
    w.rests.works(&folder, true);
    set_status(&w.o, "w1", Status::Working);
    assert!(w.offer().is_none());
    write(&folder.join("more.txt"), "more");
    set_status(&w.o, "w1", Status::Idle);
    w.o.rest_agent("w1").await.unwrap();
    assert!(w.offer().is_none());
    w.round().await;
    assert!(w.offer().is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_worktree_where_a_program_runs_is_not_offered_until_it_ends_and_asked_about_less_and_less_often() {
    let (mut w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    merged(&w, &folder);
    std::fs::remove_dir_all(&target).unwrap();
    let asked = Arc::new(AtomicUsize::new(0));
    let open = Arc::new(Mutex::new(Some(folder.clone())));
    let (n, o) = (asked.clone(), open.clone());
    Arc::get_mut(&mut w.rests).unwrap().lsof = Box::new(move || {
        n.fetch_add(1, Ordering::SeqCst);
        Some(format!("p1\nn/dev/null\n{}", o.lock().unwrap().as_ref().map_or(String::new(), |f| format!("n{}\n", f.join("a.txt").display()))))
    });
    w.o.rest_agent("w1").await.unwrap();
    w.round().await;
    assert!(w.offer().is_none());
    // A bell for some other thread asks nothing of this one.
    let before = asked.load(Ordering::SeqCst);
    w.round().await;
    w.round().await;
    assert_eq!(asked.load(Ordering::SeqCst), before);
    *open.lock().unwrap() = None;
    w.hours_later();
    w.round().await;
    assert!(w.offer().is_some());
    // And one that was offered isn't any more once a program is at it.
    *open.lock().unwrap() = Some(folder);
    w.hours_later();
    w.round().await;
    assert!(w.offer().is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn an_unmerged_thread_is_asked_about_again_only_when_a_branch_moved() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    merged(&w, &folder);
    write(&folder.join("feature.txt"), "better");
    git(&folder, &["commit", "-q", "-a", "-m", "better"]);
    w.o.rest_agent("w1").await.unwrap();
    w.round().await;
    assert!(w.offer().is_none());
    let looked = w.rests.asked_again();
    w.hours_later();
    w.round().await;
    assert_eq!(w.rests.asked_again(), looked);
    // Merged outside Lantern: found by the next round, with nobody telling it.
    land(&w);
    w.round().await;
    assert!(w.offer().is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn removing_a_merged_threads_worktree_keeps_the_branch_and_tells_the_lead() {
    let (w, target) = world().await;
    let (folder, repo) = (target.parent().unwrap().to_path_buf(), w._dirs.0.path().to_path_buf());
    merged(&w, &folder);
    let named = || vec!["target/".to_string()];
    let remove = |named: Vec<String>, chats: Folders| async { w.o.remove_merged(&w.rests, "w1", named, chats).await.map(drop) };
    // It is awake, then a chat of the user's sleeps in its worktree, then there is a file the row didn't name.
    assert!(remove(named(), Folders::new()).await.unwrap_err().contains("isn't asleep"));
    assert!(w.host.stopped.lock().unwrap().is_empty(), "nor is it put to sleep for it");
    w.o.rest_agent("w1").await.unwrap();
    w.round().await;
    let chats = Folders::from([("u1".to_string(), vec![folder.to_str().unwrap().to_string()])]);
    assert!(remove(named(), chats).await.unwrap_err().contains("chat is open"));
    write(&repo.join(".git/info/exclude"), ".env\n");
    write(&folder.join(".env"), "KEY=1");
    assert!(remove(named(), Folders::new()).await.unwrap_err().contains(".env"));
    assert!(folder.exists() && w.o.is_worker("w1") && queued(&w.o, "s1").is_empty());
    // The row names it from here on.
    w.round().await;
    let all = w.offer().unwrap().ignored;
    assert_eq!(all, [".env", "target/"]);
    remove(all, Folders::new()).await.unwrap();
    assert!(!folder.exists() && !w.o.is_worker("w1"));
    git(&repo, &["rev-parse", "--verify", "-q", "refs/heads/lantern/login-form"]);
    let told = queued(&w.o, "s1").join("\n");
    assert!(told.contains("the user closed thread \"Login form\" (w1) and removed its worktree") && told.contains("was kept"), "{told}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_can_be_woken_while_a_removed_worktree_is_being_deleted() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    merged(&w, &folder);
    w.o.rest_agent("w1").await.unwrap();
    w.round().await;
    // Deleting is held up, as it is for minutes with a big folder.
    let (held, let_go) = (std::sync::mpsc::channel::<()>(), std::sync::mpsc::channel::<()>());
    let rests = w.rests.clone();
    let holder = std::thread::spawn(move || {
        let _stuck = rests.stuck.lock().unwrap();
        held.0.send(()).unwrap();
        let _ = let_go.1.recv();
    });
    held.1.recv().unwrap();
    let deleting = w.o.remove_merged(&w.rests, "w1", vec!["target/".into()], Folders::new()).await.unwrap();
    assert!(!folder.exists() && !deleting.is_finished());
    // Neither lock is held: another thread wakes, and another round runs.
    drop(tokio::time::timeout(Duration::from_secs(5), w.o.asleep.lock()).await.unwrap());
    let round = tokio::time::timeout(Duration::from_secs(5), w.rests.round(&w.o)).await.unwrap();
    let_go.0.send(()).unwrap();
    holder.join().unwrap();
    deleting.await.unwrap();
    round.await.unwrap();
    assert!(!w.home.join("worktrees/.clearing").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_threads_row_says_where_its_worktree_is_when_it_couldnt_be_put_back() {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    w.o.rest_agent("w1").await.unwrap();
    // Lantern quit in the middle of removing it, and somebody made a folder in its place.
    let made_in = w.home.join("worktrees");
    let at = made_in.join(".removing/1-1").join(folder.strip_prefix(&made_in).unwrap());
    std::fs::create_dir_all(at.parent().unwrap()).unwrap();
    std::fs::rename(&folder, &at).unwrap();
    write(&folder.join("new.txt"), "mine");
    let aside = || w.rests.space(&w.o, "s1", &Folders::new()).remove("w1").and_then(|s| s.aside);
    w.rests.sweep(&w.o).await.await.unwrap();
    assert_eq!(aside(), Some(at.clone()));
    assert!(at.join("Cargo.toml").exists() && w.changes.load(Ordering::SeqCst) == 1);
    std::fs::remove_dir_all(&folder).unwrap();
    w.rests.sweep(&w.o).await.await.unwrap();
    assert!(aside().is_none() && folder.join("Cargo.toml").exists());
}

/// The name of the simulator `world` made for `w1` is put right: its worktree's folder is in a temporary repository's.
fn name_sims(w: &World, folder: &Path) {
    let mark = w.o.simulator_mark(&crate::args::Role::Worker { name: "Login form".into(), read_only: false }, folder).unwrap();
    assert!(mark.ends_with(".login-form-w1"), "{mark}");
    let mut devices = w.sims.devices.lock().unwrap();
    devices.iter_mut().for_each(|d| d.1 = d.1.replace("repo.login-form-w1", &mark));
}

/// A thread and its worktree, whose simulators are named by its mark.
async fn simulated() -> (World, PathBuf) {
    let (w, target) = world().await;
    let folder = target.parent().unwrap().to_path_buf();
    name_sims(&w, &folder);
    (w, folder)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_that_came_to_rest_gives_back_its_simulators_and_no_others() {
    let (w, _) = simulated().await;
    w.round().await;
    assert_eq!(*w.sims.lists.lock().unwrap(), 0, "nobody rests, so nothing is asked");
    w.o.rest_agent("w1").await.unwrap();
    w.round().await;
    assert_eq!(*w.sims.asked.lock().unwrap(), [format!("shutdown {LOGIN}"), format!("delete {LOGIN}")]);
    assert_eq!(w.sims.left(), [OTHER, THIRD]);
    // Nor is anything asked again once they are gone.
    let lists = *w.sims.lists.lock().unwrap();
    w.hours_later();
    w.round().await;
    assert_eq!(*w.sims.lists.lock().unwrap(), lists);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_thread_keeps_its_simulators_while_it_is_awake_or_something_runs_in_its_worktree() {
    let (mut w, folder) = simulated().await;
    let open = Arc::new(Mutex::new(None::<String>));
    let says = open.clone();
    Arc::get_mut(&mut w.rests).unwrap().lsof = Box::new(move || says.lock().unwrap().clone());
    w.o.rest_agent("w1").await.unwrap();
    // It can't be told what runs there, then a job does, then a chat.
    w.round().await;
    *open.lock().unwrap() = Some(format!("p7\nfcwd\nn{}\n", folder.display()));
    w.hours_later();
    w.round().await;
    *open.lock().unwrap() = Some("p1\nn/dev/null\n".into());
    w.running.lock().unwrap().push(folder.clone());
    w.hours_later();
    w.round().await;
    w.running.lock().unwrap().clear();
    // It was woken, and works: not due until it rests again, though it only looks idle.
    set_status(&w.o, "w1", Status::Idle);
    w.round().await;
    w.rests.works(&folder, true);
    w.round().await;
    assert!(w.sims.asked.lock().unwrap().is_empty());
    w.o.rest_agent("w1").await.unwrap();
    w.round().await;
    assert_eq!(w.sims.left(), [OTHER, THIRD]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_simctl_that_fails_or_hangs_is_asked_again_with_the_next_round() {
    let (w, _) = simulated().await;
    w.o.rest_agent("w1").await.unwrap();
    for fails in ["list", "shutdown", "delete"] {
        *w.sims.fails.lock().unwrap() = Some(fails);
        w.round().await;
        assert_eq!(w.sims.left(), [LOGIN, OTHER, THIRD], "{fails}");
    }
    *w.sims.fails.lock().unwrap() = None;
    w.round().await;
    assert_eq!(w.sims.left(), [OTHER, THIRD]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_closed_thread_gives_back_its_simulators_unless_a_chat_is_still_in_its_worktree() {
    let (w, folder) = simulated().await;
    let role = |read_only| crate::args::Role::Worker { name: "Login form".into(), read_only };
    // Whether it ran since Lantern was opened or not; and once it is a chat of its own.
    let left = w.o.simulators_left("w1", None).unwrap();
    w.o.forget("w1");
    assert_eq!(w.o.simulators_left("w1", Some((role(false), folder.clone()))), Some(folder.clone()));
    for ran in [None, Some((role(true), folder.clone())), Some((crate::args::Role::Normal, folder.clone()))] {
        assert_eq!(w.o.simulators_left("w1", ran), None);
    }
    w.rests.closed(&w.o, &left);
    w.running.lock().unwrap().push(folder.clone());
    // It rings, so the next round doesn't wait for its time.
    tokio::time::timeout(Duration::from_secs(5), w.rests.wait()).await.unwrap();
    w.round().await;
    assert_eq!(w.sims.left(), [LOGIN, OTHER, THIRD]);
    w.running.lock().unwrap().clear();
    w.round().await;
    assert_eq!(w.sims.left(), [OTHER, THIRD]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_removed_worktrees_simulators_go_with_it() {
    let (w, folder) = simulated().await;
    merged(&w, &folder);
    // Put to sleep, not at rest: only the removal makes them due.
    w.o.sleep_agent("w1").await.unwrap();
    w.round().await;
    assert_eq!(w.sims.left(), [LOGIN, OTHER, THIRD]);
    w.o.remove_merged(&w.rests, "w1", vec!["target/".into()], Folders::new()).await.unwrap().await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), w.rests.wait()).await.unwrap();
    w.round().await;
    assert_eq!(w.sims.left(), [OTHER, THIRD]);
}

#[tokio::test(flavor = "multi_thread")]
async fn at_launch_a_simulator_goes_when_its_worktree_is_gone_and_it_is_off() {
    let (w, _) = simulated().await;
    let fourth = "0A0A0A0A-0000-4000-8000-000000000004";
    w.sims.has(fourth, "Lantern temp app.old-w3", "Booted");
    w.rests.sweep_simulators(&w.o).await.unwrap();
    // The thread's own is still wanted, and another one is running.
    assert_eq!(w.sims.left(), [LOGIN, THIRD, fourth]);
    assert_eq!(*w.sims.asked.lock().unwrap(), [format!("delete {OTHER}")]);
}

#[test]
fn only_a_thread_that_can_run_commands_has_a_mark() {
    use crate::args::Role;
    let (_host, o, repo, _w) = setup();
    let mark = |role| o.simulator_mark(&role, repo.path());
    assert!(mark(Role::Worker { name: "x".into(), read_only: false }).is_some());
    assert!([Role::Worker { name: "x".into(), read_only: true }, Role::Main, Role::Normal].into_iter().all(|r| mark(r).is_none()));
}
