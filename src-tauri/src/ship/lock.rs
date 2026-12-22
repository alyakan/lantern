//! The release lock: one file, `lantern-release.lock`, in the repository's git directory (shared by every worktree of it, so a
//! release started from another window, another chat or a script is seen too). While a Ship run holds it, any other release is
//! refused; the release scripts (`scripts/release/lock.sh`, `lock.mjs`) read the same file in the same format, so a chat that runs
//! them by hand is refused too, and a script run by hand holds the lock for as long as it runs.
//!
//! The file is lines of `key=value`: who holds it (`token`, the holder's `pid`), what it is doing (`what`) and since when
//! (`since`, seconds since 1970). It is made whole and linked into place, so it is never seen half written. A lock whose holder
//! is gone (its process doesn't exist, or it is older than any release takes) is taken over, so a crash never blocks releases
//! for good. A run's own scripts are given its `token` in `LANTERN_RELEASE_LOCK` and pass.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const FILE_NAME: &str = "lantern-release.lock";
/// The environment variable that tells a run's own scripts the lock is theirs.
pub const ENV_TOKEN: &str = "LANTERN_RELEASE_LOCK";
/// A lock older than this is no release's: nothing takes this long.
const MAX_AGE_SECS: u64 = 6 * 60 * 60;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holder {
    pub token: String,
    pub pid: u32,
    pub what: String,
    /// Seconds since 1970.
    pub since: u64,
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// The git directory every worktree of a project shares. None when the folder isn't in a repository.
fn common_dir(folder: &Path) -> Option<PathBuf> {
    let out = std::process::Command::new("git").arg("-C").arg(folder).args(["rev-parse", "--git-common-dir"]).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let dir = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
    Some(if dir.is_absolute() { dir } else { folder.join(dir) })
}

/// Where a project's lock is: in the git directory shared by all its worktrees. None when the folder isn't in a repository.
pub fn path_for(folder: &Path) -> Option<PathBuf> {
    common_dir(folder).map(|d| d.join(FILE_NAME))
}

/// The project's main checkout, for a folder that may be one of its worktrees: a release is the project's, not a branch's, and its
/// recipe and scripts are the main checkout's. The folder itself when it isn't in a repository (or the repository is bare).
pub fn project_root(folder: &Path) -> PathBuf {
    match common_dir(folder) {
        Some(dir) if dir.file_name().is_some_and(|n| n == ".git") => dir.parent().map(Path::to_path_buf).unwrap_or_else(|| folder.to_path_buf()),
        _ => folder.to_path_buf(),
    }
}

fn parse(text: &str) -> Option<Holder> {
    let (mut token, mut pid, mut what, mut since) = (None, None, None, None);
    for line in text.lines() {
        match line.split_once('=') {
            Some(("token", v)) => token = Some(v.to_string()),
            Some(("pid", v)) => pid = v.parse().ok(),
            Some(("what", v)) => what = Some(v.to_string()),
            Some(("since", v)) => since = v.parse().ok(),
            _ => {}
        }
    }
    Some(Holder { token: token.filter(|t| !t.is_empty())?, pid: pid?, what: what.unwrap_or_default(), since: since.unwrap_or(0) })
}

/// Who holds the lock, if anyone does. A lock that is stale still reads as held until it is taken over.
pub fn read(path: &Path) -> Option<Holder> {
    parse(&std::fs::read_to_string(path).ok()?)
}

fn alive(pid: u32) -> bool {
    // Signal 0 only asks whether the process exists (EPERM: it does, and is someone else's).
    pid > 1 && (unsafe { libc::kill(pid as libc::pid_t, 0) } == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
}

/// Whether a holder is gone: its process doesn't exist, or the lock is older than a release can take.
pub fn stale(holder: &Holder) -> bool {
    !alive(holder.pid) || now_secs().saturating_sub(holder.since) > MAX_AGE_SECS
}

fn token() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("the system has randomness");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// What the lock says to a person who is refused.
pub fn words(holder: &Holder) -> String {
    format!("Another release is running: {}. Wait for it to finish, or stop it from the Ship card.", if holder.what.is_empty() { "a release" } else { &holder.what })
}

/// A held lock. Dropping it releases the lock, if the file is still this one's.
#[derive(Debug)]
pub struct Guard {
    path: PathBuf,
    token: String,
    armed: bool,
}

impl Guard {
    pub fn token(&self) -> &str {
        &self.token
    }

    /// The lock now belongs to a script that was started detached (the swap that quits this app): dropping this no longer releases it.
    pub fn hand_off(mut self) -> String {
        self.armed = false;
        self.token.clone()
    }

    /// Releases the lock now, if it is this one's.
    pub fn release(mut self) {
        self.armed = false;
        remove_if(&self.path, &self.token);
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        if self.armed {
            remove_if(&self.path, &self.token);
        }
    }
}

/// Where a held lock's file is.
pub fn path_of(guard: &Guard) -> PathBuf {
    guard.path.clone()
}

/// Releases the lock if (and only if) it is the one with this token: for a handed-off lock whose script never started.
pub fn release_token(path: &Path, token: &str) {
    remove_if(path, token);
}

fn remove_if(path: &Path, token: &str) {
    if read(path).is_some_and(|h| h.token == token) {
        let _ = std::fs::remove_file(path);
    }
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// How long a taker's own lock (see `take_over`) may stand before it is taken to be left by a taker that died.
const TAKEOVER_STALE_SECS: u64 = 60;
/// How many times, 20 ms apart, `acquire` looks again while another taker is taking a stale lock over.
const TAKE_TRIES: usize = 100;

/// Takes a stale lock out of the way, for one taker at a time. `seen` is the token read as stale ("" for a file that isn't a lock).
/// Two takers that both read the same stale lock must not both remove it: the first would link its own lock, and the second would then
/// delete that one, and both would hold the lock. So taking over is done under a second lock of its own (`<lock>.takeover`), made by
/// linking `tmp` (whole or not at all: one taker gets it; one left by a taker that died is cleared after a minute). Whoever holds it
/// renames the lock file to a name of its own (atomic) and reads its token again: the one it read as stale means it is the stale one,
/// deleted; any other means a live lock was just made, and it is linked back. (Looked at once more first, under its own lock, so a
/// taker that was late for its turn leaves the winner's live lock alone.) True when it took its turn (look again), false when
/// another taker is at it (wait a moment). `scripts/release/lock.sh` and `lock.mjs` do the same.
fn take_over(path: &Path, tmp: &Path, seen: &str) -> bool {
    // The same name in lock.sh and lock.mjs: `<lock file>.takeover`, so takers in different languages wait for each other.
    let mutex = sibling(path, ".takeover");
    if std::fs::hard_link(tmp, &mutex).is_err() {
        let old = std::fs::metadata(&mutex).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age.as_secs() > TAKEOVER_STALE_SECS);
        if old {
            let _ = std::fs::remove_file(&mutex);
        }
        return false;
    }
    // Our turn: look again. Another taker may have finished its own turn before we got this one, and the file is its live lock now.
    // Only the lock read as stale is moved: nothing but a takeover (which this excludes) puts a lock where a stale one is.
    let now_there = read(path).map(|h| h.token).unwrap_or_default();
    if now_there != seen {
        let _ = std::fs::remove_file(&mutex);
        return true;
    }
    let moved = sibling(path, &format!(".stale.{}.{}", std::process::id(), &token()[..8]));
    if std::fs::rename(path, &moved).is_ok() {
        let got = read(&moved).map(|h| h.token).unwrap_or_default();
        if got != seen {
            let _ = std::fs::hard_link(&moved, path);
        }
        let _ = std::fs::remove_file(&moved);
    }
    let _ = std::fs::remove_file(&mutex);
    true
}

/// Takes the lock for `what` (a line for the person who is refused: "shipping 0.1.191"), for the process `pid`. `Err` says who holds it.
pub fn acquire(path: &Path, what: &str, pid: u32) -> Result<Guard, Holder> {
    let what: String = what.chars().filter(|c| !c.is_control()).take(120).collect();
    let token = token();
    let body = format!("token={token}\npid={pid}\nwhat={what}\nsince={}\n", now_secs());
    let tmp = path.with_extension(format!("tmp-{}", &token[..8]));
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    std::fs::write(&tmp, body).map_err(|_| Holder { token: String::new(), pid: 0, what: "the lock file can't be written".into(), since: 0 })?;
    let result = (|| {
        for _ in 0..TAKE_TRIES {
            // A link fails when the lock is already there: made whole or not at all.
            if std::fs::hard_link(&tmp, path).is_ok() {
                return Ok(Guard { path: path.to_path_buf(), token: token.clone(), armed: true });
            }
            let seen = read(path);
            match &seen {
                Some(h) if !stale(h) => return Err(h.clone()),
                // Stale (its holder is gone), or not a lock at all: taken over, by one taker only.
                _ => {
                    if !take_over(path, &tmp, seen.as_ref().map_or("", |h| h.token.as_str())) {
                        std::thread::sleep(std::time::Duration::from_millis(20));
                    }
                }
            }
        }
        Err(read(path).unwrap_or(Holder { token: String::new(), pid: 0, what: "another release".into(), since: 0 }))
    })();
    let _ = std::fs::remove_file(&tmp);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lock_in(dir: &Path) -> PathBuf {
        dir.join(FILE_NAME)
    }
    fn me() -> u32 {
        std::process::id()
    }

    #[test]
    fn a_second_release_is_refused_while_the_first_holds_the_lock_and_told_what_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let first = acquire(&lock_in(dir.path()), "shipping 0.1.191", me()).unwrap();
        let refused = acquire(&lock_in(dir.path()), "shipping 0.1.192", me()).unwrap_err();
        assert_eq!(refused.what, "shipping 0.1.191");
        assert_eq!(refused.token, first.token());
        assert!(words(&refused).contains("shipping 0.1.191"));
    }

    #[test]
    fn dropping_the_guard_releases_it_and_the_next_release_may_go() {
        let dir = tempfile::tempdir().unwrap();
        drop(acquire(&lock_in(dir.path()), "one", me()).unwrap());
        assert!(!lock_in(dir.path()).exists());
        assert!(acquire(&lock_in(dir.path()), "two", me()).is_ok());
    }

    #[test]
    fn a_lock_whose_holder_is_gone_is_taken_over() {
        let dir = tempfile::tempdir().unwrap();
        // A process that has ended: its id is no one's now.
        let mut gone = std::process::Command::new("true").spawn().unwrap();
        let pid = gone.id();
        gone.wait().unwrap();
        std::fs::write(lock_in(dir.path()), format!("token=deadbeef\npid={pid}\nwhat=a crashed release\nsince={}\n", now_secs())).unwrap();
        let mine = acquire(&lock_in(dir.path()), "shipping", me()).expect("a dead holder's lock is taken over");
        assert_eq!(read(&lock_in(dir.path())).unwrap().token, mine.token());
    }

    #[test]
    fn a_lock_older_than_any_release_takes_is_taken_over_even_if_its_pid_exists() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(lock_in(dir.path()), format!("token=old\npid={}\nwhat=forgotten\nsince={}\n", me(), now_secs() - MAX_AGE_SECS - 10)).unwrap();
        assert!(acquire(&lock_in(dir.path()), "shipping", me()).is_ok());
    }

    #[test]
    fn a_file_that_is_not_a_lock_does_not_block_releases_for_good() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(lock_in(dir.path()), "garbage").unwrap();
        assert!(acquire(&lock_in(dir.path()), "shipping", me()).is_ok());
    }

    #[test]
    fn a_guard_never_removes_a_lock_that_is_another_holders() {
        let dir = tempfile::tempdir().unwrap();
        let guard = acquire(&lock_in(dir.path()), "mine", me()).unwrap();
        // The lock was taken over (it looked stale) and is another's now.
        std::fs::write(lock_in(dir.path()), format!("token=theirs\npid={}\nwhat=theirs\nsince={}\n", me(), now_secs())).unwrap();
        drop(guard);
        assert_eq!(read(&lock_in(dir.path())).unwrap().token, "theirs");
    }

    #[test]
    fn handing_the_lock_off_leaves_it_for_the_script_that_now_holds_it() {
        let dir = tempfile::tempdir().unwrap();
        let guard = acquire(&lock_in(dir.path()), "installing", me()).unwrap();
        let token = guard.hand_off();
        assert_eq!(read(&lock_in(dir.path())).unwrap().token, token);
        assert!(acquire(&lock_in(dir.path()), "another", me()).is_err());
    }

    #[test]
    fn the_lock_is_found_in_the_git_directory_every_worktree_shares() {
        let dir = tempfile::tempdir().unwrap();
        let git = |args: &[&str], cwd: &Path| {
            assert!(std::process::Command::new("git").arg("-C").arg(cwd).args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"]).args(args).output().unwrap().status.success(), "{args:?}");
        };
        let main = dir.path().join("main");
        std::fs::create_dir(&main).unwrap();
        git(&["init", "-q", "-b", "main"], &main);
        git(&["commit", "-q", "--allow-empty", "-m", "x"], &main);
        let wt = dir.path().join("wt");
        git(&["worktree", "add", "-q", wt.to_str().unwrap()], &main);
        let from_main = path_for(&main).unwrap();
        let from_wt = path_for(&wt).unwrap();
        assert_eq!(from_main.parent().unwrap().canonicalize().unwrap(), from_wt.parent().unwrap().canonicalize().unwrap());
        assert!(from_main.to_string_lossy().ends_with(".git/lantern-release.lock"));
        assert_eq!(path_for(dir.path()), None);
        // A worktree's project is the main checkout, where the recipe and the scripts are.
        assert_eq!(project_root(&wt).canonicalize().unwrap(), main.canonicalize().unwrap());
        assert_eq!(project_root(&main).canonicalize().unwrap(), main.canonicalize().unwrap());
        assert_eq!(project_root(dir.path()), dir.path());
    }

    /// A lock whose holder is gone: pid 0 is no process.
    fn write_stale(path: &Path, token: &str) {
        std::fs::write(path, format!("token={token}\npid=0\nwhat=a crashed release\nsince={}\n", now_secs())).unwrap();
    }

    #[test]
    fn many_takers_of_one_stale_lock_never_both_get_it() {
        for round in 0..60 {
            let dir = tempfile::tempdir().unwrap();
            let path = lock_in(dir.path());
            write_stale(&path, "deadbeef");
            let start = std::sync::Arc::new(std::sync::Barrier::new(12));
            let takers: Vec<_> = (0..12)
                .map(|i| {
                    let (path, start) = (path.clone(), start.clone());
                    std::thread::spawn(move || {
                        start.wait();
                        acquire(&path, &format!("taker {i}"), std::process::id())
                    })
                })
                .collect();
            let results: Vec<_> = takers.into_iter().map(|t| t.join().unwrap()).collect();
            let won: Vec<_> = results.iter().filter_map(|r| r.as_ref().ok()).collect();
            assert_eq!(won.len(), 1, "round {round}: {} takers got a lock that only one may hold", won.len());
            assert_eq!(read(&path).unwrap().token, won[0].token(), "round {round}: the file is the winner's");
            let refused = results.iter().filter_map(|r| r.as_ref().err()).all(|h| h.token == won[0].token());
            assert!(refused, "round {round}: the others are told who holds it");
            drop(results);
            let names: Vec<String> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            assert!(names.is_empty(), "round {round}: nothing is left behind: {names:?}");
        }
    }

    #[test]
    fn taking_over_never_removes_a_lock_that_is_live_but_only_the_one_that_was_read_as_stale() {
        let dir = tempfile::tempdir().unwrap();
        let path = lock_in(dir.path());
        let tmp = dir.path().join("mine.tmp");
        std::fs::write(&tmp, "token=mine\npid=0\nwhat=x\nsince=0\n").unwrap();
        // A taker that read token "old" as stale finds another's live lock when it gets its turn: put back untouched.
        std::fs::write(&path, format!("token=live\npid={}\nwhat=somebody\nsince={}\n", me(), now_secs())).unwrap();
        assert!(take_over(&path, &tmp, "old"));
        assert_eq!(read(&path).unwrap().token, "live");
        assert_eq!(read(&path).unwrap().what, "somebody");
        // The one it did read is removed, and the way is clear.
        write_stale(&path, "old");
        assert!(take_over(&path, &tmp, "old"));
        assert!(!path.exists());
        // A file that isn't a lock reads as "" and is cleared by a taker that saw it so.
        std::fs::write(&path, "garbage").unwrap();
        assert!(take_over(&path, &tmp, ""));
        assert!(!path.exists());
        let names: Vec<String> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["mine.tmp"], "no takeover file or moved lock is left behind");
    }

    #[test]
    fn another_takers_turn_is_waited_for_and_one_left_by_a_taker_that_died_is_cleared_after_a_minute() {
        let dir = tempfile::tempdir().unwrap();
        let path = lock_in(dir.path());
        let tmp = dir.path().join("mine.tmp");
        std::fs::write(&tmp, "token=mine\npid=0\nwhat=x\nsince=0\n").unwrap();
        write_stale(&path, "old");
        let mutex = sibling(&path, ".takeover");
        std::fs::write(&mutex, "token=other\n").unwrap();
        assert!(!take_over(&path, &tmp, "old"), "somebody else is taking it over: wait");
        assert!(path.exists(), "and nothing was touched");
        // Left a long time ago by a taker that died.
        let long_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(TAKEOVER_STALE_SECS + 30);
        std::fs::File::options().write(true).open(&mutex).unwrap().set_modified(long_ago).unwrap();
        assert!(!take_over(&path, &tmp, "old"), "this look clears it");
        assert!(!mutex.exists());
        let mine = acquire(&path, "shipping", me()).expect("and the next one gets through");
        assert_eq!(read(&path).unwrap().token, mine.token());
    }

    #[test]
    fn what_a_holder_says_is_one_short_line() {
        let dir = tempfile::tempdir().unwrap();
        let g = acquire(&lock_in(dir.path()), &format!("a\nb\u{1b}[0m{}", "x".repeat(500)), me()).unwrap();
        let h = read(&lock_in(dir.path())).unwrap();
        assert!(!h.what.contains('\n') && !h.what.contains('\u{1b}') && h.what.chars().count() <= 120);
        assert_eq!(h.token, g.token());
    }
}
