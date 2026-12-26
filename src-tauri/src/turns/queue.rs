//! The line of heavy jobs, as files any of them can read, so it needs no server: it goes on working whether Lantern is
//! running or not.
//!
//! Each job has a ticket, `t-<number>`, which it holds an `flock` on for as long as it lives: a ticket nobody holds is a
//! dead job's and is removed. A ticket waits or runs; the lowest-numbered waiting one runs when fewer chats have a turn
//! than there are slots. The jobs of one chat share its turn. A turn the hook keeps for a command that hasn't started is
//! a `r-<number>` file with the time it lapses. `lock` is held while any of them is read or changed.
//!
//! A running job holds nobody up when its wait ran out, or once its chat's turn is older than `MAX_HOLD`. It stays
//! listed all the same, so that what it starts is known to be part of it.
//!
//! `budgets` holds how long each chat's jobs have waited in the last `WINDOW`: a command has a time limit and may start
//! several builds, so a chat's jobs share one wait, and once it is used up they run at once, until the window is over or
//! the chat has a turn.
//!
//! For jobs from outside Lantern, `outside` is there while that switch is on, and Lantern holds `app` for as long as it runs.

use super::Kind;
use std::collections::{HashMap, HashSet};
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How long a chat's jobs that have started wait for a turn, on their own time, before they run without one.
const WAIT: Duration = Duration::from_secs(45);
/// How long that wait is for.
const WINDOW: Duration = Duration::from_secs(10 * 60);
/// How long the hook waits, before a command's time starts: not for ever, as a command may go on to ask the user.
pub const HOOK_WAIT: Duration = Duration::from_secs(5 * 60);
/// How long a kept turn waits for its command, which may never come (it was denied, or failed before the tool).
const RESERVE: Duration = Duration::from_secs(15);
/// A chat's turn holds the others this long at most, so a job that hangs can't stop the line.
const MAX_HOLD: Duration = Duration::from_secs(15 * 60);
/// A waiting job that hasn't looked for this long is passed over, so a suspended one can't stop the line.
const STALE: Duration = Duration::from_secs(60);
/// How often a waiting job looks.
pub const POLL: Duration = Duration::from_millis(200);
/// How long to try for the queue's lock, which is only ever held for a moment.
const LOCK_WAIT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct Ticket {
    pub pid: u32,
    pub kind: Kind,
    pub running: bool,
    /// When its chat's turn began, in milliseconds since 1970.
    #[serde(default)]
    pub since_ms: u64,
    /// The chat it is a job of; empty when that isn't known, and it is then a chat of its own.
    #[serde(default)]
    chat: String,
    /// Its wait ran out: it runs without a turn.
    #[serde(default)]
    late: bool,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Reservation {
    chat: String,
    since_ms: u64,
    until_ms: u64,
}

/// One job's ticket, held for as long as `file` is open.
pub struct Held {
    pub file: File,
    pub path: PathBuf,
    pub number: u64,
    ticket: Ticket,
}

/// What a chat has spent of its wait.
#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
struct Spent {
    /// When its window began.
    from_ms: u64,
    waited_ms: u64,
    /// Up to when the waiting is counted: jobs that wait side by side are one wait.
    counted_ms: u64,
}

/// What one look at the queue found.
struct State {
    waiting: Vec<(u64, Ticket, bool)>,
    /// Every job that runs, whether or not it holds anyone up.
    running: Vec<(u64, Ticket)>,
    reservations: Vec<(PathBuf, Reservation)>,
    now: u64,
    max_hold: u64,
}

impl State {
    /// The running jobs whose turn counts.
    fn holding(&self) -> impl Iterator<Item = &Ticket> {
        self.running.iter().map(|(_, t)| t).filter(|t| !t.late && self.now.saturating_sub(t.since_ms) < self.max_hold)
    }

    fn kept(&self, chat: &str) -> Option<&(PathBuf, Reservation)> {
        self.reservations.iter().find(|(_, r)| !chat.is_empty() && r.chat == chat)
    }

    /// When `chat`'s turn began, if it has one by a job that runs.
    fn turn_of(&self, chat: &str) -> Option<u64> {
        self.holding().filter(|t| !chat.is_empty() && t.chat == chat).map(|t| t.since_ms).min()
    }

    /// How many turns are taken: one for each chat that has one, however many jobs it runs.
    fn taken(&self) -> usize {
        let mut chats = HashSet::new();
        let mut unknown = 0;
        for chat in self.holding().map(|t| &t.chat).chain(self.reservations.iter().map(|(_, r)| &r.chat)) {
            if chat.is_empty() {
                unknown += 1;
            } else {
                chats.insert(chat);
            }
        }
        unknown + chats.len()
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or_default()
}

/// A number a file of the queue's holds, when the file is there: how the tests shorten the times.
fn setting(dir: &Path, name: &str) -> Option<u64> {
    std::fs::read_to_string(dir.join(name)).ok()?.trim().parse().ok()
}

fn time(dir: &Path, name: &str, otherwise: Duration) -> Duration {
    setting(dir, name).map_or(otherwise, Duration::from_millis)
}

/// How long a chat's jobs wait before they run anyway.
pub fn wait(dir: &Path) -> Duration {
    time(dir, "wait_ms", WAIT)
}

/// How long the hook waits before it lets the command start.
pub fn hook_wait(dir: &Path) -> Duration {
    time(dir, "hook_wait_ms", HOOK_WAIT)
}

/// One heavy job at a time on a Mac with 16 GB or less, two up to 32 GB, and one more for each 16 GB above that.
pub fn slots_for(memory: u64) -> usize {
    memory.div_ceil(16 << 30).max(1) as usize
}

#[cfg(target_os = "macos")]
fn memory() -> u64 {
    let mut bytes = 0u64;
    let mut size = std::mem::size_of::<u64>();
    // SAFETY: the name is a C string, and the buffer is ours and as long as is said.
    let got = unsafe { libc::sysctlbyname(c"hw.memsize".as_ptr(), (&mut bytes as *mut u64).cast(), &mut size, std::ptr::null_mut(), 0) };
    if got == 0 { bytes } else { 0 }
}

#[cfg(not(target_os = "macos"))]
fn memory() -> u64 {
    0
}

fn flock(file: &File, how: libc::c_int) -> bool {
    // SAFETY: the descriptor is the open file's own.
    unsafe { libc::flock(file.as_raw_fd(), how) == 0 }
}

/// The queue's lock, held while the returned file is open.
fn lock(dir: &Path) -> std::io::Result<File> {
    let file = OpenOptions::new().read(true).write(true).create(true).truncate(false).mode(0o600).open(dir.join("lock"))?;
    let end = std::time::Instant::now() + LOCK_WAIT;
    while !flock(&file, libc::LOCK_EX | libc::LOCK_NB) {
        if std::time::Instant::now() > end {
            return Err(std::io::Error::other("the queue stayed locked"));
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    Ok(file)
}

/// The tickets and kept turns there are, removing what the dead left. Only under the lock.
fn read(dir: &Path) -> std::io::Result<State> {
    let max_hold = time(dir, "max_hold_ms", MAX_HOLD).as_millis() as u64;
    let mut state = State { waiting: Vec::new(), running: Vec::new(), reservations: Vec::new(), now: now_ms(), max_hold };
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        if let Some(number) = name.strip_prefix("t-").and_then(|n| n.parse::<u64>().ok()) {
            let Ok(mut file) = File::open(&path) else { continue };
            // Nobody holds it: its job has ended, however it ended.
            if flock(&file, libc::LOCK_EX | libc::LOCK_NB) {
                let _ = std::fs::remove_file(&path);
                continue;
            }
            let mut text = String::new();
            let Some(ticket) = file.read_to_string(&mut text).ok().and_then(|_| serde_json::from_str::<Ticket>(&text).ok()) else { continue };
            if ticket.running {
                state.running.push((number, ticket));
            } else {
                let looked = file.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
                state.waiting.push((number, ticket, looked.is_some_and(|since| since > STALE)));
            }
        } else if name.starts_with("r-") {
            match std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str::<Reservation>(&t).ok()).filter(|r| r.until_ms > state.now) {
                Some(reservation) => state.reservations.push((path, reservation)),
                None => {
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
    }
    Ok(state)
}

fn write(file: &mut File, ticket: &Ticket) -> std::io::Result<()> {
    let text = serde_json::to_vec(ticket)?;
    file.rewind()?;
    file.set_len(0)?;
    file.write_all(&text)
}

fn next_number(dir: &Path) -> std::io::Result<u64> {
    let number = setting(dir, "number").unwrap_or(0) + 1;
    std::fs::write(dir.join("number"), number.to_string())?;
    Ok(number)
}

/// Whether the setting is off.
pub fn off(dir: &Path) -> bool {
    dir.join("off").exists()
}

/// Whether jobs from outside Lantern take turns now: their switch is on, and Lantern is open.
pub fn outside(dir: &Path) -> bool {
    // Lantern holds `app`, alone, for as long as it runs. It is asked for shared, so that others asking at the same moment
    // are never taken for Lantern.
    dir.join("outside").exists() && File::open(dir.join("app")).is_ok_and(|file| !flock(&file, libc::LOCK_SH | libc::LOCK_NB))
}

/// Says Lantern is open, for as long as the returned file is. Where something else has it (another Lantern, or a job looking
/// this instant), a thread waits and takes it over: the start of Lantern never waits.
pub fn hold_open(dir: &Path) -> std::io::Result<Arc<File>> {
    let file = Arc::new(OpenOptions::new().read(true).write(true).create(true).truncate(false).mode(0o600).open(dir.join("app"))?);
    if !flock(&file, libc::LOCK_EX | libc::LOCK_NB) {
        let waiting = Arc::clone(&file);
        std::thread::Builder::new().name("lantern-open".into()).spawn(move || flock(&waiting, libc::LOCK_EX))?;
    }
    Ok(file)
}

/// A place in the line for this process.
pub struct Place {
    dir: PathBuf,
    held: Held,
}

/// What a look for a turn found.
pub enum Turn {
    Waiting(Place),
    /// Its turn has come: the job runs for as long as the ticket is held.
    Mine(Held),
}

impl Place {
    /// Joins the end of the line, or has `chat`'s turn at once if it has one.
    pub fn take(dir: &Path, kind: Kind, chat: &str) -> std::io::Result<Turn> {
        let held = {
            let _lock = lock(dir)?;
            let number = next_number(dir)?;
            let path = dir.join(format!("t-{number}"));
            let mut file = OpenOptions::new().read(true).write(true).create_new(true).mode(0o600).open(&path)?;
            if !flock(&file, libc::LOCK_EX | libc::LOCK_NB) {
                return Err(std::io::Error::other("a new ticket was already held"));
            }
            let ticket = Ticket { pid: std::process::id(), kind, running: false, since_ms: 0, chat: chat.to_string(), late: false };
            write(&mut file, &ticket)?;
            Held { file, path, number, ticket }
        };
        Place { dir: dir.to_path_buf(), held }.look()
    }

    /// Takes the turn if it has come.
    pub fn look(mut self) -> std::io::Result<Turn> {
        let _lock = lock(&self.dir)?;
        let state = read(&self.dir)?;
        let chat = self.held.ticket.chat.as_str();
        // When the turn it gets began: its chat's, which it doesn't start again, or now.
        let since = match state.kept(chat) {
            Some((path, kept)) => {
                std::fs::remove_file(path)?;
                Some(kept.since_ms)
            }
            None => state.turn_of(chat).or_else(|| {
                let slots = setting(&self.dir, "slots").map(|n| n as usize).unwrap_or_else(|| slots_for(memory()));
                let first = state.waiting.iter().filter(|w| !w.2).map(|w| w.0).min();
                (state.taken() < slots && first.is_none_or(|first| first >= self.held.number)).then_some(state.now)
            }),
        };
        if let Some(since) = since {
            self.held.ticket.running = true;
            self.held.ticket.since_ms = since;
        }
        // Written even when nothing changed: the file's time says this job is still looking.
        write(&mut self.held.file, &self.held.ticket)?;
        Ok(if since.is_some() { Turn::Mine(self.held) } else { Turn::Waiting(self) })
    }

    /// The wait has run out: the job runs without a turn, and holds nobody up.
    pub fn run_late(mut self) -> std::io::Result<Held> {
        let _lock = lock(&self.dir)?;
        self.held.ticket.running = true;
        self.held.ticket.late = true;
        self.held.ticket.since_ms = now_ms();
        write(&mut self.held.file, &self.held.ticket)?;
        Ok(self.held)
    }
}

/// Turns the hook's turn into one kept for `chat`'s next command.
pub fn keep(dir: &Path, held: Held, chat: &str) -> std::io::Result<()> {
    let _lock = lock(dir)?;
    if !chat.is_empty() {
        let until_ms = now_ms() + time(dir, "reserve_ms", RESERVE).as_millis() as u64;
        let text = serde_json::to_vec(&Reservation { chat: chat.to_string(), since_ms: held.ticket.since_ms, until_ms })?;
        OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(dir.join(format!("r-{}", held.number)))?.write_all(&text)?;
    }
    std::fs::remove_file(&held.path)
}

/// Whether this is a part of a job that runs: it carries the job's `mark`, or the job is one of the processes above it
/// (`above`: a build system can drop the mark).
pub fn part_of_a_job(dir: &Path, mark: Option<u64>, above: impl Fn(u32) -> bool) -> bool {
    lock(dir).and_then(|_lock| read(dir)).is_ok_and(|state| state.running.iter().any(|(number, t)| Some(*number) == mark || above(t.pid)))
}

/// Whether `chat` has a turn now, by a job that runs or one kept for it.
pub fn has_turn(dir: &Path, chat: &str) -> bool {
    lock(dir).and_then(|_lock| read(dir)).is_ok_and(|state| state.kept(chat).is_some() || state.turn_of(chat).is_some())
}

/// Changes what the chats have spent, under the lock, dropping what is past its window.
fn budgets<T>(dir: &Path, change: impl FnOnce(&mut HashMap<String, Spent>, u64) -> T) -> std::io::Result<T> {
    let _lock = lock(dir)?;
    let path = dir.join("budgets");
    let mut all: HashMap<String, Spent> = std::fs::read(&path).ok().and_then(|t| serde_json::from_slice(&t).ok()).unwrap_or_default();
    let (now, window) = (now_ms(), time(dir, "window_ms", WINDOW).as_millis() as u64);
    all.retain(|_, spent| now.checked_sub(spent.from_ms).is_some_and(|age| age < window));
    let out = change(&mut all, now);
    let next = dir.join("budgets.new");
    std::fs::write(&next, serde_json::to_vec(&all)?)?;
    std::fs::rename(&next, &path)?;
    Ok(out)
}

/// Counts what a job of `chat`'s has waited since `counted`, which is moved on, and gives what the chat has left.
/// Nothing is left where that can't be written down, so the job runs.
pub fn spend(dir: &Path, chat: &str, counted: &mut u64) -> Duration {
    let allowed = wait(dir);
    budgets(dir, |all, now| {
        let spent = all.entry(chat.to_string()).or_insert(Spent { from_ms: now, waited_ms: 0, counted_ms: 0 });
        spent.waited_ms += now.saturating_sub((*counted).max(spent.counted_ms));
        (spent.counted_ms, *counted) = (now, now);
        allowed.saturating_sub(Duration::from_millis(spent.waited_ms))
    })
    .unwrap_or_default()
}

/// A job of `chat`'s runs without its turn: the chat's next ones don't wait either.
pub fn use_up(dir: &Path, chat: &str) {
    let allowed = wait(dir).as_millis() as u64;
    let _ = budgets(dir, |all, now| {
        let spent = all.entry(chat.to_string()).or_insert(Spent { from_ms: now, waited_ms: 0, counted_ms: now });
        spent.waited_ms = spent.waited_ms.max(allowed);
    });
}

/// A job of `chat`'s has a turn: a chat that had used its wait up may wait again.
pub fn turn_came(dir: &Path, chat: &str) {
    let allowed = wait(dir).as_millis() as u64;
    if dir.join("budgets").exists() {
        let _ = budgets(dir, |all, _| all.retain(|one, spent| one != chat || spent.waited_ms < allowed));
    }
}

/// The jobs waiting now.
pub fn waiting(dir: &Path) -> Vec<Ticket> {
    lock(dir).and_then(|_lock| read(dir)).map(|state| state.waiting.into_iter().map(|w| w.1).collect()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A second Lantern (a development build, say) doesn't hang at its start, and says Lantern is open once the first quits.
    #[test]
    fn a_second_lantern_takes_over_when_the_first_quits() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("outside"), "").unwrap();
        assert!(!outside(dir.path()));
        let first = hold_open(dir.path()).unwrap();
        let _second = hold_open(dir.path()).unwrap();
        assert!(outside(dir.path()));
        drop(first);
        // The waiting thread gets it when the system wakes it, which under load takes a while.
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while !outside(dir.path()) {
            assert!(std::time::Instant::now() < until, "the second never took over");
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }

    /// One slot, and a chat whose turn began `minutes` ago.
    fn held_for(dir: &Path, chat: &str, minutes: u64) -> Held {
        std::fs::write(dir.join("slots"), "1").unwrap();
        let Ok(Turn::Mine(mut held)) = Place::take(dir, Kind::Cargo, chat) else { panic!("the first job has the turn") };
        held.ticket.since_ms = now_ms() - minutes * 60_000;
        write(&mut held.file, &held.ticket).unwrap();
        held
    }

    #[test]
    fn a_turn_counts_for_fifteen_minutes() {
        for (minutes, waits) in [(14, true), (16, false)] {
            let dir = tempfile::tempdir().unwrap();
            let _a = held_for(dir.path(), "a", minutes);
            let next = Place::take(dir.path(), Kind::Cargo, "b").unwrap();
            assert_eq!(matches!(next, Turn::Waiting(_)), waits, "after {minutes} minutes");
        }
    }

    /// Or jobs that overlap would keep a chat's turn for ever.
    #[test]
    fn a_chats_next_job_joins_its_turn_and_does_not_start_it_again() {
        let dir = tempfile::tempdir().unwrap();
        let a = held_for(dir.path(), "a", 14);
        let Ok(Turn::Mine(second)) = Place::take(dir.path(), Kind::Cargo, "a") else { panic!("a chat never waits for itself") };
        assert_eq!(second.ticket.since_ms, a.ticket.since_ms);
    }

    #[test]
    fn a_turn_nothing_takes_is_kept_for_fifteen_seconds() {
        let dir = tempfile::tempdir().unwrap();
        let held = held_for(dir.path(), "a", 0);
        let path = dir.path().join(format!("r-{}", held.number));
        keep(dir.path(), held, "a").unwrap();
        let kept: Reservation = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let ms = kept.until_ms - now_ms();
        assert!((10_000..=15_000).contains(&ms), "{ms}");
    }

    #[test]
    fn slots_follow_the_macs_memory() {
        let gb = |n: u64| slots_for(n << 30);
        assert_eq!([gb(8), gb(16), gb(18), gb(24), gb(32), gb(36), gb(48), gb(64), gb(128)], [1, 1, 2, 2, 2, 3, 3, 4, 8]);
        // Unknown memory: one at a time.
        assert_eq!(slots_for(0), 1);
    }
}
