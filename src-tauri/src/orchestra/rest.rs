//! Threads at rest: which worktrees may have their build output cleared (storage/threads.rs does the clearing, and says what
//! may go), when, and what is remembered of it. A thread's worktree is cleared once for each time it goes to sleep, so what
//! the user builds there by hand meanwhile stays.

use super::*;
use crate::storage::scan::Env;
use crate::storage::threads::{self, Aside, Cleared, Place, Rest};
use std::time::Instant;
use tokio::task::JoinHandle;

/// How soon a worktree that was in use, or whose thread wasn't still asleep, is tried again; each time after that, twice as
/// late, up to `AGAIN` * 2^`DOUBLINGS` (a bit under three hours).
const AGAIN: Duration = Duration::from_secs(600);
const DOUBLINGS: u32 = 4;
/// How long lsof may take: it answers in well under a second, and a thread that is woken meanwhile waits for it.
const LSOF: Duration = Duration::from_secs(10);

/// A thread asleep whose worktree wasn't cleared yet.
#[derive(Debug, Clone, PartialEq)]
struct Due {
    /// None: its whole team went to sleep, and the orchestra no longer holds it.
    slot: Option<String>,
    place: Place,
}

/// What a clear left to say of a worktree.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize)]
struct Kept {
    /// The bytes cleared, once they are really gone from the disk, that its thread wasn't told of yet.
    bytes: u64,
    /// Its build output went, and its thread wasn't told yet. True before `bytes` is known: deleting takes a while.
    #[serde(default)]
    tell: bool,
    /// It was looked at since its thread last worked: it is left alone until the thread sleeps again.
    settled: bool,
}

/// What the window says of a sleeping thread's worktree, on the thread's row.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
pub struct Space {
    /// The build output cleared as it slept.
    pub cleared: u64,
}

/// The clears of one app: what was cleared (saved, so a thread woken after a relaunch still hears of it) and what is due.
pub struct Rests {
    home: PathBuf,
    path: Option<PathBuf>,
    /// By a worktree's real path.
    kept: Mutex<HashMap<PathBuf, Kept>>,
    /// The worktrees of threads whose whole team went to sleep.
    left: Mutex<Vec<Place>>,
    /// The worktrees that couldn't be cleared: how often they were tried, and when they are again.
    pub(super) later: Mutex<HashMap<PathBuf, (u32, Instant)>>,
    /// How many messages went to the chats in each folder: what was seen of a worktree before one of them is out of date.
    worked: Mutex<HashMap<PathBuf, u64>>,
    /// What was moved aside and wouldn't go: tried again after the next clear. Held while anything is deleted.
    pub(super) stuck: Mutex<Vec<Aside>>,
    /// The folders chats are running in now.
    running: Box<dyn Fn() -> Vec<PathBuf> + Send + Sync>,
    pub(super) lsof: Box<dyn Fn() -> Option<String> + Send + Sync>,
    changed: Box<dyn Fn() + Send + Sync>,
    /// One round at a time.
    round: tokio::sync::Mutex<()>,
    bell: tokio::sync::Notify,
}

fn real(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

impl Rests {
    pub fn load(home: PathBuf, path: Option<PathBuf>, running: impl Fn() -> Vec<PathBuf> + Send + Sync + 'static, changed: impl Fn() + Send + Sync + 'static) -> Self {
        let mut kept: HashMap<PathBuf, Kept> = path.as_deref().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        // A worktree that is gone has no thread left to tell.
        kept.retain(|root, _| root.is_dir());
        Self { home, path, kept: Mutex::new(kept), left: Default::default(), later: Default::default(), worked: Default::default(), stuck: Default::default(), running: Box::new(running), lsof: Box::new(|| crate::storage::scan::lsof_within(LSOF)), changed: Box::new(changed), round: Default::default(), bell: Default::default() }
    }

    fn kept(&self) -> std::sync::MutexGuard<'_, HashMap<PathBuf, Kept>> {
        self.kept.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Changes what is kept of the worktree `root`, and saves it: written beside the file and renamed over it. Nothing to say
    /// and not settled is nothing to keep.
    fn keep(&self, root: &Path, change: impl FnOnce(&mut Kept)) {
        let mut kept = self.kept();
        let mut entry = kept.remove(root).unwrap_or_default();
        change(&mut entry);
        if entry != Kept::default() {
            kept.insert(root.to_path_buf(), entry);
        }
        let (Some(path), Ok(json)) = (&self.path, serde_json::to_vec(&*kept)) else { return };
        let _ = path.parent().map(std::fs::create_dir_all);
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, json).is_ok() {
            let _ = std::fs::rename(&tmp, path);
        }
    }

    /// What is kept of the worktree `folder` is in, and its top.
    fn of(&self, folder: &Path) -> Option<(PathBuf, Kept)> {
        let folder = real(folder);
        self.kept().iter().find(|(root, _)| folder.starts_with(root)).map(|(root, kept)| (root.clone(), kept.clone()))
    }

    /// Something went to sleep: a round starts now, not at the next `AGAIN`.
    pub fn ring(&self) {
        self.bell.notify_one();
    }

    /// Until the next round is due.
    pub async fn wait(&self) {
        let _ = tokio::time::timeout(AGAIN, self.bell.notified()).await;
    }

    /// What a chat in `folder` is told with its next message when its build output was cleared as it slept: a block, then a
    /// blank line, as every note of Lantern's in front of a message (see history::without_lantern_note).
    pub fn note(&self, folder: &Path) -> Option<String> {
        let bytes = self.of(folder).filter(|(_, k)| k.tell).map(|(_, k)| k.bytes)?;
        let size = if bytes > 0 { format!("{} of ", crate::storage::size_text(bytes)) } else { String::new() };
        Some(format!("[Lantern note: while this thread was asleep, Lantern cleared {size}build output from its worktree to free disk space (what Cargo, SwiftPM and Xcode compiled for it). Sources, commits, loose files, installed packages and downloaded dependencies are as they were. The next build compiles everything again, so it takes longer than usual.]"))
    }

    /// The chat in `folder` was sent a message, `told` the note with it or not: it works again, so what it builds from here is
    /// cleared at its next sleep.
    pub fn works(&self, folder: &Path, told: bool) {
        let folder = real(folder);
        *self.worked.lock().unwrap().entry(folder.clone()).or_default() += 1;
        self.left.lock().unwrap().retain(|p| !folder.starts_with(real(&p.root)));
        self.later.lock().unwrap().retain(|root, _| !folder.starts_with(root));
        let Some((root, _)) = self.of(&folder) else { return };
        self.keep(&root, |k| {
            k.settled = false;
            if told {
                (k.bytes, k.tell) = (0, false);
            }
        });
        (self.changed)();
    }

    /// What to say of the worktrees of `main`'s threads, by slot: only the threads there is something to say of.
    pub fn space(&self, o: &Orchestra, main: &str) -> HashMap<String, Space> {
        o.asleep_in_worktrees(main).into_iter().filter_map(|(slot, root)| Some((slot, self.of(&root)?.1.bytes))).filter(|(_, b)| *b > 0).map(|(slot, cleared)| (slot, Space { cleared })).collect()
    }

    /// How many messages went to chats in the worktree `root` so far.
    fn worked(&self, root: &Path) -> u64 {
        self.worked.lock().unwrap().iter().filter(|(folder, _)| folder.starts_with(root)).map(|(_, n)| n).sum()
    }

    /// Finishes what a Lantern that quit was still deleting. For launch, before the first round. Doesn't wait for the deleting:
    /// the handle does.
    pub async fn sweep(self: &Arc<Self>, o: &Arc<Orchestra>) -> JoinHandle<()> {
        let made_in = o.host.worktree_root();
        let left = tokio::task::spawn_blocking(move || threads::left_behind(&made_in)).await.unwrap_or_default();
        self.stuck.lock().unwrap().extend(left);
        self.discard(vec![])
    }

    /// Clears what is due, one worktree after the other. What was moved out of them is deleted after that, which can take
    /// minutes and holds nothing up: the handle is for whoever wants to wait for it.
    pub async fn round(self: &Arc<Self>, o: &Arc<Orchestra>) -> JoinHandle<()> {
        let _one = self.round.lock().await;
        let made_in = o.host.worktree_root();
        let now = Instant::now();
        let mut due: Vec<Due> = o.due();
        due.extend(self.left.lock().unwrap().iter().map(|p| Due { slot: None, place: p.clone() }));
        due.retain(|d| self.later.lock().unwrap().get(&real(&d.place.root)).is_none_or(|(_, at)| *at <= now));
        if due.is_empty() {
            return self.discard(vec![]);
        }
        let path_env = o.host.path_env().await;
        let (me, o) = (self.clone(), o.clone());
        let moved = tokio::task::spawn_blocking(move || due.into_iter().filter_map(|d| me.clear_one(&o, d, &made_in, path_env.clone())).collect()).await;
        self.discard(moved.unwrap_or_default())
    }

    /// Clears the worktree of `due`, unless it was looked at since its thread last worked: what was moved out of it, and from
    /// where. It is settled then until its thread sleeps again; or it is tried later.
    fn clear_one(&self, o: &Arc<Orchestra>, due: Due, made_in: &Path, path_env: Option<String>) -> Option<(PathBuf, Aside)> {
        let root = real(&due.place.root);
        let worked = self.worked(&root);
        let settled = self.kept().get(&root).is_some_and(|k| k.settled);
        let cleared = if settled {
            Cleared::Nothing
        } else {
            let env = Env::for_threads(self.home.clone(), path_env, (self.running)());
            // Asked again with the thread held asleep: a chat may have started there since the look above.
            let hold = |run: &mut dyn FnMut()| o.while_asleep(&due.place.root, &mut || !(self.running)().iter().any(|f| real(f).starts_with(&root)), run);
            threads::clear(&env, &due.place, &Rest { made_in, lsof: &*self.lsof, hold: &hold })
        };
        if matches!(cleared, Cleared::Busy | Cleared::Awake) {
            let mut later = self.later.lock().unwrap();
            let tries = later.get(&root).map_or(0, |(n, _)| *n);
            later.insert(root, (tries + 1, Instant::now() + AGAIN * 2u32.pow(tries.min(DOUBLINGS))));
            return None;
        }
        self.later.lock().unwrap().remove(&root);
        let ours = !matches!(cleared, Cleared::Refused(_));
        let aside = if let Cleared::Cleared(aside) = cleared { Some(aside) } else { None };
        // Unless the thread worked meanwhile: what was seen says nothing of what it built, and it is due again when it sleeps.
        let still = self.worked(&root) == worked;
        if aside.is_some() || (still && ours) {
            self.keep(&root, |k| (k.settled, k.tell) = (still, k.tell || aside.is_some()));
        }
        if still {
            if let Some(slot) = &due.slot {
                o.inner.lock().unwrap().workers.entry(slot.clone()).and_modify(|w| w.rested = false);
            }
            self.left.lock().unwrap().retain(|p| *p != due.place);
        }
        if aside.is_some() {
            o.recount(&root);
        }
        aside.map(|a| (root, a))
    }

    /// Deletes what was moved out of these worktrees, and says of each how much that freed. What wouldn't go is tried again
    /// with the next ones.
    fn discard(self: &Arc<Self>, moved: Vec<(PathBuf, Aside)>) -> JoinHandle<()> {
        let me = self.clone();
        tokio::task::spawn_blocking(move || {
            let mut stuck = me.stuck.lock().unwrap_or_else(|e| e.into_inner());
            let before = std::mem::take(&mut *stuck);
            stuck.extend(before.into_iter().filter_map(|aside| aside.delete().1));
            for (root, aside) in moved {
                let (freed, left) = aside.delete();
                stuck.extend(left);
                // A thread that was told meanwhile works again: there is nothing more to say of this clear.
                if freed > 0 && me.kept().get(&root).is_some_and(|k| k.tell) {
                    me.keep(&root, |k| k.bytes += freed);
                    (me.changed)();
                }
            }
        })
    }
}

impl Worker {
    /// Asleep, with nothing under way that uses its worktree.
    fn sleeps(&self) -> bool {
        self.status == Status::Asleep && self.pending.is_none() && !self.reserved && self.merge != Merge::Merging && self.tests.running.is_none()
    }
}

impl Orchestra {
    /// `sleep_agent` for a thread that has rested as long as Settings says: it is done for now, so its build output goes.
    pub async fn rest_agent(self: &Arc<Self>, slot: &str) -> Result<(), String> {
        self.sleep_agent(slot).await?;
        if let Some(w) = self.inner.lock().unwrap().workers.get_mut(slot).filter(|w| w.status == Status::Asleep) {
            w.rested = true;
        }
        Ok(())
    }

    /// The build output in the worktree `root` is gone: what tidying up would free (see story.rs) is counted again.
    fn recount(&self, root: &Path) {
        for w in self.inner.lock().unwrap().workers.values_mut().filter(|w| w.worktree.as_ref().is_some_and(|wt| real(&wt.root) == root)) {
            w.story.tidy_bytes = None;
        }
    }

    /// The sleeping threads of `main` with a worktree of their own: each one's slot and worktree.
    fn asleep_in_worktrees(&self, main: &str) -> Vec<(String, PathBuf)> {
        let inner = self.inner.lock().unwrap();
        inner.workers.iter().filter(|(_, w)| w.parent == main && w.status == Status::Asleep).filter_map(|(id, w)| Some((id.clone(), w.worktree.as_ref()?.root.clone()))).collect()
    }

    /// The threads asleep whose worktree wasn't cleared since.
    fn due(&self) -> Vec<Due> {
        let found: Vec<(String, String, PathBuf)> = {
            let inner = self.inner.lock().unwrap();
            inner.order.iter().filter_map(|id| Some((id, inner.workers.get(id)?))).filter(|(_, w)| w.rested && w.sleeps()).filter_map(|(id, w)| Some((id.clone(), w.parent.clone(), w.worktree.as_ref()?.root.clone()))).collect()
        };
        found.into_iter().filter_map(|(slot, main, root)| Some(Due { slot: Some(slot), place: Place { repo: self.host.main_folder(&main).ok()?, root } })).collect()
    }

    /// Before the chats `slots` go to sleep together, which takes them off every list here: the worktrees of the threads among
    /// them are cleared once they have stopped.
    pub fn leave_to_rest(&self, rests: &Rests, slots: &[String]) {
        let found: Vec<(String, PathBuf)> = {
            let inner = self.inner.lock().unwrap();
            slots.iter().filter_map(|id| inner.workers.get(id)).filter(|w| matches!(w.status, Status::Idle | Status::Asleep) && w.pending.is_none()).filter_map(|w| Some((w.parent.clone(), w.worktree.as_ref()?.root.clone()))).collect()
        };
        let mut left = rests.left.lock().unwrap();
        for (main, root) in found {
            let Ok(repo) = self.host.main_folder(&main) else { continue };
            let place = Place { repo, root };
            if !left.contains(&place) {
                left.push(place);
            }
        }
    }

    /// Runs `f` if `also` says so and every thread that has the worktree `root` is asleep, and keeps them asleep meanwhile: a
    /// message that wakes one waits. False when it didn't run. Blocking: not from an async thread.
    fn while_asleep(&self, root: &Path, also: &mut dyn FnMut() -> bool, f: &mut dyn FnMut()) -> bool {
        let _held = self.asleep.blocking_lock();
        let root = real(root);
        let all = self.inner.lock().unwrap().workers.values().filter(|w| w.worktree.as_ref().is_some_and(|wt| real(&wt.root) == root)).all(Worker::sleeps);
        let go = all && also();
        if go {
            f();
        }
        go
    }
}
