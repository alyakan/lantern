//! The line of heavy jobs, as files any of them can read, so it needs no server: it goes on working whether Lantern is
//! running or not.
//!
//! Each job has a ticket, `t-<number>`, which it holds an `flock` on for as long as it lives: a ticket nobody holds is a
//! dead job's and is removed. A ticket waits or runs; the lowest-numbered waiting one runs when fewer jobs run than there
//! are slots. A turn the hook keeps for a command that hasn't started is a `r-<number>` file with the time it lapses.
//! `lock` is held while any of them is read or changed.

use super::Kind;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How long a kept turn waits for its command: a permission card or a command's first steps may come between.
const RESERVE: Duration = Duration::from_secs(60);
/// A job running longer than this no longer counts, so one that hangs can't stop the line for good.
const MAX_HOLD: Duration = Duration::from_secs(60 * 60);
/// A waiting job that hasn't looked for this long is passed over, so a suspended one can't stop the line.
const STALE: Duration = Duration::from_secs(60);
/// How often a waiting job looks.
pub const POLL: Duration = Duration::from_millis(200);
/// How long to try for the queue's lock, which is only ever held for a moment.
const LOCK_WAIT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct Ticket {
    pub pid: u32,
    pub kind: Kind,
    pub running: bool,
    /// When it started running, in milliseconds since 1970.
    #[serde(default)]
    pub since_ms: u64,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Reservation {
    session: String,
    until_ms: u64,
}

/// One job's ticket, held for as long as `file` is open.
pub struct Held {
    pub file: File,
    pub path: PathBuf,
    pub number: u64,
    ticket: Ticket,
}

/// What one look at the queue found.
struct State {
    waiting: Vec<(u64, Ticket, bool)>,
    running: Vec<(u64, Ticket)>,
    reservations: Vec<(PathBuf, Reservation)>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or_default()
}

/// A number a file of the queue's holds, when the file is there: how the tests shorten the times.
fn setting(dir: &Path, name: &str) -> Option<u64> {
    std::fs::read_to_string(dir.join(name)).ok()?.trim().parse().ok()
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

/// The tickets and kept turns that still count, removing what the dead left. Only under the lock.
fn read(dir: &Path) -> std::io::Result<State> {
    let mut state = State { waiting: Vec::new(), running: Vec::new(), reservations: Vec::new() };
    let now = now_ms();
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
            match std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str::<Reservation>(&t).ok()).filter(|r| r.until_ms > now) {
                Some(reservation) => state.reservations.push((path, reservation)),
                None => {
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
    }
    let max_hold = setting(dir, "max_hold_ms").unwrap_or(MAX_HOLD.as_millis() as u64);
    state.running.retain(|(_, t)| now.saturating_sub(t.since_ms) < max_hold);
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

/// A place in the line for this process.
pub struct Place {
    dir: PathBuf,
    held: Held,
    /// The Claude session it belongs to, whose kept turn it may take.
    session: String,
}

/// What a look for a turn found.
pub enum Turn {
    Waiting(Place),
    /// Its turn has come: the job runs for as long as the ticket is held.
    Mine(Held),
}

impl Place {
    /// Joins the end of the line, or takes the turn kept for `session`.
    pub fn take(dir: &Path, kind: Kind, session: &str) -> std::io::Result<Turn> {
        let held = {
            let _lock = lock(dir)?;
            let number = next_number(dir)?;
            let path = dir.join(format!("t-{number}"));
            let mut file = OpenOptions::new().read(true).write(true).create_new(true).mode(0o600).open(&path)?;
            if !flock(&file, libc::LOCK_EX | libc::LOCK_NB) {
                return Err(std::io::Error::other("a new ticket was already held"));
            }
            let ticket = Ticket { pid: std::process::id(), kind, running: false, since_ms: 0 };
            write(&mut file, &ticket)?;
            Held { file, path, number, ticket }
        };
        Place { dir: dir.to_path_buf(), held, session: session.to_string() }.look()
    }

    /// Takes the turn if it has come.
    pub fn look(mut self) -> std::io::Result<Turn> {
        let _lock = lock(&self.dir)?;
        let state = read(&self.dir)?;
        let kept = state.reservations.iter().find(|(_, r)| !self.session.is_empty() && r.session == self.session);
        let mine = match kept {
            Some((path, _)) => {
                std::fs::remove_file(path)?;
                true
            }
            None => {
                let slots = setting(&self.dir, "slots").map(|n| n as usize).unwrap_or_else(|| slots_for(memory()));
                let first = state.waiting.iter().filter(|w| !w.2).map(|w| w.0).min();
                state.running.len() + state.reservations.len() < slots && first.is_none_or(|first| first >= self.held.number)
            }
        };
        if mine {
            self.held.ticket.running = true;
            self.held.ticket.since_ms = now_ms();
        }
        // Written even when nothing changed: the file's time says this job is still looking.
        write(&mut self.held.file, &self.held.ticket)?;
        Ok(if mine { Turn::Mine(self.held) } else { Turn::Waiting(self) })
    }
}

/// Turns the hook's turn into one kept for `session`'s next command.
pub fn keep(dir: &Path, held: Held, session: &str) -> std::io::Result<()> {
    let _lock = lock(dir)?;
    if !session.is_empty() {
        let ms = setting(dir, "reserve_ms").unwrap_or(RESERVE.as_millis() as u64);
        let text = serde_json::to_vec(&Reservation { session: session.to_string(), until_ms: now_ms() + ms })?;
        OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(dir.join(format!("r-{}", held.number)))?.write_all(&text)?;
    }
    std::fs::remove_file(&held.path)
}

/// Whether this is a part of a job that has a turn: it carries the job's `mark`, or the job is one of the processes above
/// it (`above`: a build system can drop the mark).
pub fn part_of_a_job(dir: &Path, mark: Option<u64>, above: impl Fn(u32) -> bool) -> bool {
    lock(dir).and_then(|_lock| read(dir)).is_ok_and(|state| state.running.iter().any(|(number, t)| Some(*number) == mark || above(t.pid)))
}

/// Whether the turn is already kept for `session`.
pub fn kept_for(dir: &Path, session: &str) -> bool {
    !session.is_empty() && lock(dir).and_then(|_lock| read(dir)).is_ok_and(|state| state.reservations.iter().any(|(_, r)| r.session == session))
}

/// The jobs waiting now.
pub fn waiting(dir: &Path) -> Vec<Ticket> {
    lock(dir).and_then(|_lock| read(dir)).map(|state| state.waiting.into_iter().map(|w| w.1).collect()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slots_follow_the_macs_memory() {
        let gb = |n: u64| slots_for(n << 30);
        assert_eq!([gb(8), gb(16), gb(18), gb(24), gb(32), gb(36), gb(48), gb(64), gb(128)], [1, 1, 2, 2, 2, 3, 3, 4, 8]);
        // Unknown memory: one at a time.
        assert_eq!(slots_for(0), 1);
    }
}
