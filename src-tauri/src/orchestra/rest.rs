//! Threads at rest: which worktrees may have their build output cleared (storage/threads.rs does the clearing, and says what
//! may go), when, and what is remembered of it. A thread's worktree is cleared once for each time it goes to sleep, so what
//! the user builds there by hand meanwhile stays.
//!
//! Also which sleeping threads' worktrees could go altogether, their work being merged (storage/thread_removal.rs says when, and
//! removes one when the user says so).

use super::*;
use crate::storage::scan::Env;
use crate::storage::simulators::{self, Simctl};
use crate::storage::thread_removal::{self, Offer};
use crate::storage::threads::{self, Aside, Cleared, Place, Rest};
use std::collections::HashSet;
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

/// A sleeping thread that is alone in a worktree with a branch.
#[derive(Debug, Clone)]
struct Resting {
    slot: String,
    place: Place,
    branch: String,
}

/// What was found when it was last asked whether a worktree could go.
#[derive(Debug, Clone)]
struct Looked {
    /// Where its branch and the remote's default branch were, and how many messages its thread had had: with other ones it is
    /// asked again.
    at: (git::Landing, u64),
    /// None: not until one of those changes.
    again: Option<Instant>,
    tries: u32,
    offer: Option<Offer>,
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
    /// The build output cleared as it slept (0: none).
    pub cleared: u64,
    /// Its work is merged, so its worktree can go.
    pub offer: Option<Offer>,
    /// Its worktree was being removed when that failed or Lantern quit, and something is in its place: where it is instead.
    pub aside: Option<PathBuf>,
}

/// The places the window's open chats are in, asleep or not, by slot: a chat's folder, and the worktree it was put in, as it
/// was named (its path, its folder's name or its branch, see workdir.rs).
pub type Chats = HashMap<String, Vec<String>>;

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
    /// The sleeping threads' worktrees, by their real path.
    looked: Mutex<HashMap<PathBuf, Looked>>,
    /// How many messages went to the chats in each folder: what was seen of a worktree before one of them is out of date.
    worked: Mutex<HashMap<PathBuf, u64>>,
    /// What was moved aside and wouldn't go: tried again after the next clear. Held while anything is deleted.
    pub(super) stuck: Mutex<Vec<Aside>>,
    /// The folders chats are running in now.
    running: Box<dyn Fn() -> Vec<PathBuf> + Send + Sync>,
    pub(super) lsof: Box<dyn Fn() -> Option<String> + Send + Sync>,
    /// The worktrees, there or removed, whose threads' temporary simulators go next (see storage/simulators.rs).
    temp: Mutex<HashSet<PathBuf>>,
    pub(super) simctl: Simctl,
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
        let simctl = simulators::simctl(&home);
        Self { home, path, kept: Mutex::new(kept), left: Default::default(), later: Default::default(), looked: Default::default(), worked: Default::default(), stuck: Default::default(), running: Box::new(running), lsof: Box::new(|| crate::storage::scan::lsof_within(LSOF)), temp: Default::default(), simctl, changed: Box::new(changed), round: Default::default(), bell: Default::default() }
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
        self.temp.lock().unwrap().retain(|root| !folder.starts_with(root));
        self.looked.lock().unwrap().retain(|root, _| !folder.starts_with(root));
        let Some((root, _)) = self.of(&folder) else { return };
        self.keep(&root, |k| {
            k.settled = false;
            if told {
                (k.bytes, k.tell) = (0, false);
            }
        });
        (self.changed)();
    }

    /// What to say of the worktrees of `main`'s threads, by slot: only the threads there is something to say of. A worktree
    /// that another one of `chats` is in isn't offered.
    pub fn space(&self, o: &Orchestra, main: &str, chats: &Chats) -> HashMap<String, Space> {
        let alone: HashMap<String, String> = o.resting().into_iter().map(|r| (r.slot, r.branch)).collect();
        let made_in = o.host.worktree_root();
        let of = |(slot, root): (String, PathBuf)| {
            let cleared = self.of(&root).map_or(0, |(_, k)| k.bytes);
            let offer = self.looked.lock().unwrap().get(&real(&root)).and_then(|l| l.offer.clone());
            let offer = offer.filter(|_| alone.get(&slot).is_some_and(|branch| !visited(chats, &slot, &root, branch)));
            (slot, Space { cleared, offer, aside: thread_removal::aside(&made_in, &root) })
        };
        o.asleep_in_worktrees(main).into_iter().map(of).filter(|(_, s)| *s != Space::default()).collect()
    }

    /// Asks which sleeping threads' worktrees could go. One where nothing changed isn't looked at again, but for the ones whose
    /// work is merged: a program or a file there may have come or gone, and they are, less and less often.
    fn look(&self, o: &Orchestra, made_in: &Path, path_env: Option<String>) {
        let resting: Vec<(PathBuf, Resting)> = o.resting().into_iter().map(|r| (real(&r.place.root), r)).collect();
        let offers = |looked: &HashMap<PathBuf, Looked>| looked.iter().filter_map(|(root, l)| Some((root.clone(), l.offer.clone()?))).collect::<HashMap<_, _>>();
        let before = {
            let mut looked = self.looked.lock().unwrap();
            let before = offers(&looked);
            looked.retain(|root, _| resting.iter().any(|(r, _)| r == root));
            before
        };
        for (root, r) in resting {
            let worked = self.worked(&root);
            let Some(landing) = git::landing(&r.place.repo, &r.branch, path_env.as_deref()) else {
                self.looked.lock().unwrap().remove(&root);
                continue;
            };
            let at = (landing, worked);
            let last = self.looked.lock().unwrap().get(&root).filter(|l| l.at == at).cloned();
            if last.as_ref().is_some_and(|l| l.again.is_none_or(|again| again > Instant::now())) {
                continue;
            }
            let landed = last.is_some() || git::landed(&r.place.repo, &r.branch, path_env.as_deref());
            let env = Env::for_threads(self.home.clone(), path_env.clone(), (self.running)());
            let offer = landed.then(|| thread_removal::offer(&env, &r.place, &r.branch, made_in, &*self.lsof).ok()).flatten();
            let tries = last.map_or(0, |l| l.tries + 1);
            let again = landed.then(|| Instant::now() + AGAIN * 2u32.pow(tries.min(DOUBLINGS)));
            let mut looked = self.looked.lock().unwrap();
            // A thread that worked meanwhile is asked about when it sleeps again.
            if self.worked(&root) == worked {
                looked.insert(root, Looked { at, again, tries, offer });
            }
        }
        if offers(&self.looked.lock().unwrap()) != before {
            (self.changed)();
        }
    }

    /// Whether a chat runs in the worktree `root` now.
    fn runs_in(&self, root: &Path) -> bool {
        (self.running)().iter().any(|f| real(f).starts_with(root))
    }

    /// For the tests: every worktree that was asked about is due again.
    #[cfg(test)]
    pub(super) fn offered_again_now(&self) {
        self.looked.lock().unwrap().values_mut().filter_map(|l| l.again.as_mut()).for_each(|at| *at = Instant::now());
    }

    /// For the tests: how often the worktrees were asked about, all together.
    #[cfg(test)]
    pub(super) fn asked_again(&self) -> u32 {
        self.looked.lock().unwrap().values().map(|l| l.tries + 1).sum()
    }

    /// How many messages went to chats in the worktree `root` so far.
    fn worked(&self, root: &Path) -> u64 {
        self.worked.lock().unwrap().iter().filter(|(folder, _)| folder.starts_with(root)).map(|(_, n)| n).sum()
    }

    /// Finishes what a Lantern that quit was still deleting. For launch, before the first round. Doesn't wait for the deleting:
    /// the handle does.
    pub async fn sweep(self: &Arc<Self>, o: &Arc<Orchestra>) -> JoinHandle<()> {
        let made_in = o.host.worktree_root();
        let (moved, left) = tokio::task::spawn_blocking(move || (thread_removal::put_back(&made_in), threads::left_behind(&made_in))).await.unwrap_or_default();
        if moved {
            (self.changed)();
        }
        self.stuck.lock().unwrap().extend(left);
        self.discard(vec![])
    }

    /// Clears what is due, one worktree after the other, then asks which could go altogether. What was moved out of them is deleted after that, which can take
    /// minutes and holds nothing up: the handle is for whoever wants to wait for it.
    pub async fn round(self: &Arc<Self>, o: &Arc<Orchestra>) -> JoinHandle<()> {
        let _one = self.round.lock().await;
        let made_in = o.host.worktree_root();
        let now = Instant::now();
        let mut due: Vec<Due> = o.due();
        due.extend(self.left.lock().unwrap().iter().map(|p| Due { slot: None, place: p.clone() }));
        self.temp.lock().unwrap().extend(due.iter().map(|d| real(&d.place.root)));
        due.retain(|d| self.later.lock().unwrap().get(&real(&d.place.root)).is_none_or(|(_, at)| *at <= now));
        let path_env = o.host.path_env().await;
        let (me, o) = (self.clone(), o.clone());
        let moved = tokio::task::spawn_blocking(move || {
            let moved = due.into_iter().filter_map(|d| me.clear_one(&o, d, &made_in, path_env.clone())).collect();
            me.look(&o, &made_in, path_env);
            me.clear_simulators(&o, &made_in);
            moved
        })
        .await;
        self.discard(moved.unwrap_or_default())
    }

    /// A thread that ran in `folder` was closed: the temporary simulators it left go, unless a chat still works there.
    pub fn closed(&self, o: &Orchestra, folder: &Path) {
        self.temp.lock().unwrap().insert(simulators::root(&o.host.worktree_root(), folder));
        self.ring();
    }

    /// Deletes the temporary simulators of the threads that are done, each while its thread is held asleep and nothing runs in
    /// its worktree. The rest, and what simctl couldn't do, is tried again with the next round.
    fn clear_simulators(&self, o: &Orchestra, made_in: &Path) {
        let due: Vec<PathBuf> = self.temp.lock().unwrap().iter().cloned().collect();
        if due.is_empty() {
            return;
        }
        let Ok(marked) = simulators::marked(&self.simctl) else { return };
        for root in due {
            let mark = simulators::mark(made_in, &root);
            let mut gone = !marked.iter().any(|d| d.mark == mark);
            if !gone {
                let mut unused = || !self.runs_in(&root) && (self.lsof)().and_then(|open| threads::in_use(&[&root], &open)) == Some(false);
                o.while_asleep(&root, &mut unused, &mut || gone = simulators::delete(&self.simctl, |d| d.mark == mark).is_ok());
            }
            if gone {
                self.temp.lock().unwrap().remove(&root);
            }
        }
    }

    /// Deletes the temporary simulators whose thread's worktree is gone, unless they are running. For launch, after `sweep`,
    /// which puts back a worktree that was half removed.
    pub fn sweep_simulators(self: &Arc<Self>, o: &Orchestra) -> JoinHandle<()> {
        let (me, made_in) = (self.clone(), o.host.worktree_root());
        tokio::task::spawn_blocking(move || {
            let _ = simulators::delete(&me.simctl, |d| d.off && simulators::ownerless(&made_in, &d.mark));
        })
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
            let hold = |run: &mut dyn FnMut()| o.while_asleep(&due.place.root, &mut || !self.runs_in(&root), run);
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
            self.looked.lock().unwrap().remove(&root);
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

/// Whether one of `chats`, but for the thread `slot` itself, is in the worktree `root`, which is on `branch`.
fn visited(chats: &Chats, slot: &str, root: &Path, branch: &str) -> bool {
    let is_it = |place: &String| if Path::new(place).is_absolute() { real(Path::new(place)).starts_with(real(root)) } else { place == branch || root.file_name().is_some_and(|n| n == place.as_str()) };
    chats.iter().any(|(chat, places)| chat != slot && places.iter().any(is_it))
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

    /// What a thread in `folder` names the simulators it creates by. None for a chat that isn't one, or can't run commands.
    pub fn simulator_mark(&self, role: &crate::args::Role, folder: &Path) -> Option<String> {
        matches!(role, crate::args::Role::Worker { read_only: false, .. }).then(|| simulators::mark(&self.host.worktree_root(), folder))
    }

    /// Where chat `slot`, about to be closed, may have left temporary simulators: a thread's worktree, also of one that didn't
    /// run since Lantern was opened, or the folder of a chat that was a thread before its coordinator was closed (`ran`: the role
    /// and folder it ran in).
    pub fn simulators_left(&self, slot: &str, ran: Option<(crate::args::Role, PathBuf)>) -> Option<PathBuf> {
        let worktree = self.inner.lock().unwrap().workers.get(slot).and_then(|w| Some(w.worktree.as_ref()?.root.clone()));
        worktree.or_else(|| ran.filter(|(role, folder)| self.simulator_mark(role, folder).is_some()).map(|(_, folder)| folder))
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

    /// The threads asleep whose worktree has a branch and no other thread in it.
    fn resting(&self) -> Vec<Resting> {
        let found: Vec<(String, String, git::Worktree)> = {
            let inner = self.inner.lock().unwrap();
            let shared = |id: &str, root: &Path| inner.workers.iter().any(|(other, w)| other != id && (w.folder.starts_with(root) || w.worktree.as_ref().is_some_and(|wt| wt.root == root)));
            let theirs = inner.workers.iter().filter(|(_, w)| w.sleeps()).filter_map(|(id, w)| Some((id, w, w.worktree.as_ref().filter(|wt| !wt.detached())?)));
            theirs.filter(|(id, _, wt)| !shared(id, &wt.root)).map(|(id, w, wt)| (id.clone(), w.parent.clone(), wt.clone())).collect()
        };
        found.into_iter().filter_map(|(slot, main, wt)| Some(Resting { slot, place: Place { repo: self.host.main_folder(&main).ok()?, root: wt.root }, branch: wt.branch })).collect()
    }

    /// The user had the worktree of a sleeping thread whose work is merged removed, from its row, which named the files `named`
    /// that go with it: everything is asked again (see `thread_removal::remove`), the branch is kept, and the thread leaves the
    /// list, since it has nowhere left to work. The main agent is told. `chats`: see `Rests::space`.
    pub async fn remove_merged(self: &Arc<Self>, rests: &Arc<Rests>, worker: &str, named: Vec<String>, chats: Chats) -> Result<JoinHandle<()>, String> {
        let (main, name, wt) = self.worktree_of(worker)?;
        // Not while a clear is at it.
        let _one = rests.round.lock().await;
        let found = self.resting().into_iter().find(|r| r.slot == worker).ok_or("The thread isn't asleep now, or another one shares its worktree. Nothing was removed.")?;
        let (made_in, path_env) = (self.host.worktree_root(), self.host.path_env().await);
        let (o, r, slot) = (self.clone(), rests.clone(), worker.to_string());
        let done = tokio::task::spawn_blocking(move || {
            let root = real(&found.place.root);
            if visited(&chats, &slot, &root, &found.branch) {
                return Err("Another chat is open in its worktree. Close it first. Nothing was removed.".to_string());
            }
            let env = Env::for_threads(r.home.clone(), path_env, (r.running)());
            let hold = |run: &mut dyn FnMut()| o.while_asleep(&found.place.root, &mut || !r.runs_in(&root), run);
            // Before anything can wake it: it has nowhere to wake in.
            let leave = || o.leave(&main, &name, &slot, None, &format!("removed its worktree; its branch {} is merged, and was kept", untrusted(&wt.branch, 120)));
            let gone = thread_removal::remove(&env, &found.place, &found.branch, &named, &Rest { made_in: &made_in, lsof: &*r.lsof, hold: &hold }, &leave);
            // Whichever it was, what was said of it before is no longer so.
            r.looked.lock().unwrap().remove(&root);
            if gone.is_ok() {
                r.keep(&root, |k| *k = Kept::default());
            }
            gone.map(|aside| (root, aside))
        })
        .await
        .map_err(|e| e.to_string())?;
        if let Ok((root, _)) = &done {
            rests.temp.lock().unwrap().insert(root.clone());
        }
        rests.ring();
        done.map(|gone| rests.discard(vec![gone]))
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
