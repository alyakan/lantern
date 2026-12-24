//! When a thread's build output is cleared, over a real repository in a temporary folder. What may be cleared is tested in
//! storage/threads.rs.

use super::super::rest::Rests;
use super::*;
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
    _dirs: (tempfile::TempDir, tempfile::TempDir, tempfile::TempDir),
}

fn rests_at(home: &Path, running: &Arc<Mutex<Vec<PathBuf>>>, changes: &Arc<AtomicUsize>) -> Arc<Rests> {
    let (running, changes) = (running.clone(), changes.clone());
    let mut rests = Rests::load(home.to_path_buf(), Some(home.join("rests.json")), move || running.lock().unwrap().clone(), move || {
        changes.fetch_add(1, Ordering::SeqCst);
    });
    // The real one is asked in storage/threads.rs: on a Mac under load it can take longer than a round waits for it.
    rests.lsof = Box::new(|| Some("p1\nn/dev/null\n".into()));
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
    let rests = rests_at(&home, &running, &changes);
    (World { host, o, rests, changes, running, home, _dirs: (repo, dir, _w) }, target)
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
    assert!(w.rests.space(&w.o, "s1").is_empty() && w.changes.load(Ordering::SeqCst) == 0);
    assert!(w.rests.note(&folder).unwrap().contains("cleared build output"));
    drop(w.rests.round(&w.o).await);
    assert!(w.o.asleep.try_lock().is_ok(), "a thread can be woken meanwhile");
    done.send(()).unwrap();
    deleting.join().unwrap();
    going.await.unwrap();
    assert!(w.rests.space(&w.o, "s1")["w1"].cleared >= 100_000 && w.changes.load(Ordering::SeqCst) == 1);
}
