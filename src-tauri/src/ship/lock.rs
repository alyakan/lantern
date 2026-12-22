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
    let out = std::process::Command::new("git").args(super::gitsafe::ARGS).envs(super::gitsafe::ENV).arg("-C").arg(folder).args(["rev-parse", "--git-common-dir"]).output().ok()?;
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

/// Who a file is, for "is it still the one I looked at": the token, the process and the time of a lock (`token:pid:since`: a hand-off
/// rewrites a lock with the same token and another process, and that is not the file that was read as stale); `?` and a digest of what
/// it says for a file that isn't a lock; None when there is no file. Two reads that give the same answer are the same file.
fn identity(path: &Path) -> Option<String> {
    use std::hash::{Hash, Hasher};
    match std::fs::read(path) {
        Ok(bytes) => Some(match parse(&String::from_utf8_lossy(&bytes)) {
            Some(h) => format!("{}:{}:{}", h.token, h.pid, h.since),
            None => {
                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                bytes.hash(&mut hasher);
                format!("?{:016x}", hasher.finish())
            }
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => Some("?unreadable".into()),
    }
}

/// Moves `path` away and deletes it, only if it is the file that was looked at (`seen`, from `identity`). Whatever else it turns out
/// to be (a new file made between the look and the move) is linked back as it was. True when the file looked at was removed.
fn remove_if_same(path: &Path, seen: &str) -> bool {
    let moved = sibling(path, &format!(".stale.{}.{}", std::process::id(), &token()[..8]));
    if std::fs::rename(path, &moved).is_err() {
        return false; // Gone already.
    }
    let same = identity(&moved).as_deref() == Some(seen);
    if !same {
        let _ = std::fs::hard_link(&moved, path);
    }
    let _ = std::fs::remove_file(&moved);
    same
}

/// Takes a stale lock out of the way, for one taker at a time. `seen` is the identity (see `identity`) of the file read as stale: a
/// file that exists, and is a dead holder's lock or isn't a lock at all. A lock that is missing is never taken over: the caller links
/// its own again (a taker that moved a file away on the strength of having read none could move a live lock that was linked since).
///
/// Two takers that both read the same stale lock must not both remove it: the first would link its own lock, and the second would then
/// delete that one, and both would hold the lock. So taking over is done under a second lock of its own (`<lock>.takeover`), made by
/// linking a file written for it alone (whole or not at all: one taker gets it, and its time is when it was made). Whoever holds it looks
/// at the lock once more and leaves it alone unless it is still the file read as stale, then moves it away (atomic) and checks it was
/// that one (`remove_if_same`). A takeover lock left by a taker that died (its process gone, or a minute old) is cleared by the same
/// rule: only the file that was seen to be stale. True when it took its turn (look again), false when another taker is at it (wait a
/// moment). `scripts/release/lock.sh` and `lock.mjs` do the same.
///
/// What is left: a lock released after more than six hours, in the instant between the second look and the move, while another
/// process links its own; and two cleaners of the same dead takeover lock arriving after a third made a new one. Both need a holder that
/// outlived any release, or a taker that died, and then the exact instant.
fn take_over(path: &Path, seen: &str) -> bool {
    // The same name in lock.sh and lock.mjs: `<lock file>.takeover`, so takers in different languages wait for each other.
    let mutex = sibling(path, ".takeover");
    let mine = token();
    let fresh = sibling(path, &format!(".takeover-new.{}.{}", std::process::id(), &mine[..8]));
    if std::fs::write(&fresh, format!("token={mine}\npid={}\nwhat=taking over a release lock\nsince={}\n", std::process::id(), now_secs())).is_err() {
        return false;
    }
    let linked = std::fs::hard_link(&fresh, &mutex).is_ok();
    let _ = std::fs::remove_file(&fresh);
    if !linked {
        if let Some(id) = identity(&mutex) {
            let dead = match read(&mutex) {
                Some(h) => !alive(h.pid) || now_secs().saturating_sub(h.since) > TAKEOVER_STALE_SECS,
                None => std::fs::metadata(&mutex).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age.as_secs() > TAKEOVER_STALE_SECS),
            };
            if dead {
                remove_if_same(&mutex, &id);
            }
        }
        return false;
    }
    // Our turn: look again. Another taker may have finished its own turn before we got this one, and the file is its live lock now.
    if identity(path).as_deref() == Some(seen) {
        remove_if_same(path, seen);
    }
    remove_if(&mutex, &mine);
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
            // No file: it was released since the link failed. Nothing to take over: link again.
            let Some(seen) = identity(path) else {
                std::thread::yield_now();
                continue;
            };
            match read(path) {
                Some(h) if !stale(&h) => return Err(h),
                // Stale (its holder is gone), or not a lock at all: taken over, by one taker only.
                _ => {
                    if !take_over(path, &seen) {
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

    fn names_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    }

    #[test]
    fn taking_over_never_removes_a_lock_that_is_live_but_only_the_one_that_was_read_as_stale() {
        let dir = tempfile::tempdir().unwrap();
        let path = lock_in(dir.path());
        // A taker that read token "old" as stale finds another's live lock when it gets its turn: put back untouched.
        std::fs::write(&path, format!("token=live\npid={}\nwhat=somebody\nsince={}\n", me(), now_secs())).unwrap();
        assert!(take_over(&path, "old"));
        assert_eq!(read(&path).unwrap().token, "live");
        assert_eq!(read(&path).unwrap().what, "somebody");
        // The one it did read is removed, and the way is clear.
        write_stale(&path, "old");
        let seen = identity(&path).unwrap();
        assert!(take_over(&path, &seen));
        assert!(!path.exists());
        // A file that isn't a lock is known by what it says, and is cleared by a taker that saw that.
        std::fs::write(&path, "garbage").unwrap();
        let seen = identity(&path).unwrap();
        assert!(seen.starts_with('?'));
        std::fs::write(&path, "other garbage").unwrap();
        assert!(take_over(&path, &seen));
        assert!(path.exists(), "a different file is not the one that was seen");
        let seen = identity(&path).unwrap();
        assert!(take_over(&path, &seen));
        assert!(!path.exists());
        assert!(names_in(dir.path()).is_empty(), "no takeover file or moved lock is left behind: {:?}", names_in(dir.path()));
    }

    #[test]
    fn a_lock_a_hand_off_rewrote_with_the_same_token_and_another_process_is_not_the_stale_one_that_was_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = lock_in(dir.path());
        // The dead holder's lock is read as stale. Before the taker's turn, the script it handed the lock to made it its own: the same token,
        // this live process, a new time.
        write_stale(&path, "same");
        let seen = identity(&path).unwrap();
        std::fs::write(&path, format!("token=same\npid={}\nwhat=a crashed release\nsince={}\n", me(), now_secs() + 1)).unwrap();
        assert_ne!(identity(&path).unwrap(), seen, "the token alone is not who a lock is");
        assert!(take_over(&path, &seen));
        assert_eq!(read(&path).unwrap().pid, me(), "the handed-off lock is left as it is");
        // The same token and process written again later is another file too.
        let seen = identity(&path).unwrap();
        std::fs::write(&path, format!("token=same\npid={}\nwhat=x\nsince={}\n", me(), now_secs() + 2)).unwrap();
        assert!(take_over(&path, &seen));
        assert!(path.exists());
        assert!(names_in(dir.path()).len() == 1, "{:?}", names_in(dir.path()));
    }

    #[test]
    fn a_lock_that_is_missing_is_left_alone_and_nothing_is_made_in_its_place() {
        let dir = tempfile::tempdir().unwrap();
        let path = lock_in(dir.path());
        // A taker that read a stale lock finds none when it gets its turn (released, or taken over by another): it does nothing.
        assert!(take_over(&path, "old"));
        assert!(!path.exists());
        assert!(names_in(dir.path()).is_empty());
        // And a live lock linked at that moment is never moved: it is not the file that was seen.
        std::fs::write(&path, format!("token=live\npid={}\nwhat=x\nsince={}\n", me(), now_secs())).unwrap();
        assert!(take_over(&path, "old"));
        assert_eq!(read(&path).unwrap().token, "live");
        // `acquire` treats a missing lock as a lock to link, never to take over: it just gets it.
        std::fs::remove_file(&path).unwrap();
        let mine = acquire(&path, "shipping", me()).unwrap();
        assert_eq!(read(&path).unwrap().token, mine.token());
        assert_eq!(identity(&dir.path().join("nothing")), None);
    }

    #[test]
    fn another_takers_turn_is_waited_for_and_one_left_by_a_taker_that_died_is_cleared() {
        let dir = tempfile::tempdir().unwrap();
        let path = lock_in(dir.path());
        write_stale(&path, "old");
        let mutex = sibling(&path, ".takeover");
        // A live taker that has just started its turn: wait, touch nothing.
        std::fs::write(&mutex, format!("token=other\npid={}\nwhat=x\nsince={}\n", me(), now_secs())).unwrap();
        assert!(!take_over(&path, "old"), "somebody else is taking it over: wait");
        assert!(path.exists() && mutex.exists(), "and nothing was touched");
        // A taker whose process is gone.
        std::fs::write(&mutex, format!("token=dead\npid=0\nwhat=x\nsince={}\n", now_secs())).unwrap();
        assert!(!take_over(&path, "old"), "this look clears it");
        assert!(!mutex.exists());
        // One too old to be a taker's turn (its process id may be someone else's by now).
        std::fs::write(&mutex, format!("token=old\npid={}\nwhat=x\nsince={}\n", me(), now_secs() - TAKEOVER_STALE_SECS - 30)).unwrap();
        assert!(!take_over(&path, "old"));
        assert!(!mutex.exists());
        // One that isn't a takeover lock at all, left a long time ago.
        std::fs::write(&mutex, "token=other\n").unwrap();
        let long_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(TAKEOVER_STALE_SECS + 30);
        std::fs::File::options().write(true).open(&mutex).unwrap().set_modified(long_ago).unwrap();
        assert!(!take_over(&path, "old"), "this look clears it");
        assert!(!mutex.exists());
        let mine = acquire(&path, "shipping", me()).expect("and the next one gets through");
        assert_eq!(read(&path).unwrap().token, mine.token());
        assert_eq!(names_in(dir.path()), [FILE_NAME.to_string()]);
    }

    #[test]
    fn a_takeover_lock_that_was_made_a_moment_ago_is_not_old_because_the_taker_waited_before_making_it() {
        // The takeover lock's age is when it was made, not when the taker's own lock file was written.
        let dir = tempfile::tempdir().unwrap();
        let path = lock_in(dir.path());
        write_stale(&path, "old");
        let mutex = sibling(&path, ".takeover");
        std::fs::write(&mutex, format!("token=fresh\npid={}\nwhat=x\nsince={}\n", me(), now_secs())).unwrap();
        // The file's own time is old (as a hard link to an old file's would be); what it says is what counts.
        let long_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(TAKEOVER_STALE_SECS + 30);
        std::fs::File::options().write(true).open(&mutex).unwrap().set_modified(long_ago).unwrap();
        assert!(!take_over(&path, "old"));
        assert!(mutex.exists(), "a live taker's turn is not cleared");
    }

    /// Releases come and go while others look: at no moment may two of them hold the lock. The lock is missing for an instant after
    /// every release, and a taker that reads it as missing must never treat that as a lock to take over (it could move away the live
    /// one another process has just linked, and a third would then link its own beside it).
    #[test]
    fn a_lock_that_vanishes_and_comes_back_is_never_held_by_two() {
        for round in 0..15 {
            let dir = tempfile::tempdir().unwrap();
            let path = lock_in(dir.path());
            if round % 2 == 0 {
                write_stale(&path, "deadbeef");
            }
            let inside = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
            let both = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
            let start = std::sync::Arc::new(std::sync::Barrier::new(10));
            let threads: Vec<_> = (0..10)
                .map(|i| {
                    let (path, inside, both, start) = (path.clone(), inside.clone(), both.clone(), start.clone());
                    std::thread::spawn(move || {
                        start.wait();
                        let mut got = 0;
                        while got < 40 {
                            let Ok(guard) = acquire(&path, &format!("t{i}"), std::process::id()) else {
                                std::thread::sleep(std::time::Duration::from_millis(1));
                                continue;
                            };
                            {
                                if inside.fetch_add(1, std::sync::atomic::Ordering::SeqCst) > 0 {
                                    both.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                                }
                                // The file says who holds it while they do.
                                if read(&path).map(|h| h.token) != Some(guard.token().to_string()) {
                                    both.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                                }
                                inside.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                                drop(guard);
                                got += 1;
                            }
                        }
                    })
                })
                .collect();
            for t in threads {
                t.join().unwrap();
            }
            assert_eq!(both.load(std::sync::atomic::Ordering::SeqCst), 0, "round {round}: two held the lock at once");
        }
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
