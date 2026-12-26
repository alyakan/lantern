//! The simulators threads create for themselves. A thread is told to name one `Lantern temp <mark>` (see args.rs), where the
//! mark is its worktree's: nobody names their own simulator like that, so the name is the proof, and Lantern deletes exactly
//! those, once their thread is done (see orchestra/rest.rs). No other simulator is ever touched.

use super::{run_program, scan};
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

pub const PREFIX: &str = "Lantern temp ";
/// How long simctl may take for one thing.
const LIMIT: Duration = Duration::from_secs(20);

/// Runs `xcrun simctl` with these arguments, and gives what it printed.
pub type Simctl = Box<dyn Fn(&[&str]) -> Result<String, String> + Send + Sync>;

/// The real one. A home without simulators isn't asked about: on a Mac without Xcode `xcrun` offers to install it.
pub fn simctl(home: &Path) -> Simctl {
    let devices = home.join("Library/Developer/CoreSimulator/Devices");
    Box::new(move |args| {
        if !devices.is_dir() {
            return Ok(r#"{"devices":{}}"#.into());
        }
        run_program("/usr/bin/xcrun", &[&["simctl"], args].concat(), LIMIT)
    })
}

/// A simulator with a mark.
#[derive(Debug)]
pub struct Device {
    udid: String,
    pub mark: String,
    pub off: bool,
}

fn real(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// The repository's and the worktree's folder names, when `folder` is in a worktree Lantern made in `made_in`.
fn names(made_in: &Path, folder: &Path) -> Option<(String, String)> {
    let folder = real(folder);
    let mut parts = folder.strip_prefix(real(made_in)).ok()?.components().map(|c| match c {
        Component::Normal(name) => name.to_str().filter(|n| slug(n)).map(String::from),
        _ => None,
    });
    Some((parts.next()??, parts.next()??))
}

fn slug(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| matches!(c, 'a'..='z' | '0'..='9' | '-'))
}

/// The top of the worktree `folder` is in, when Lantern made it, or else `folder` itself.
pub fn root(made_in: &Path, folder: &Path) -> PathBuf {
    names(made_in, folder).map_or_else(|| real(folder), |(repo, name)| real(made_in).join(repo).join(name))
}

/// The mark of the thread in `folder`: `<repository>.<worktree>`, which no other thread has and which a restart doesn't change.
/// In a worktree of the user's it is made from the path, and has no dot: whether that one is gone can't be told from it.
pub fn mark(made_in: &Path, folder: &Path) -> String {
    use std::os::unix::ffi::OsStrExt;
    names(made_in, folder).map_or_else(
        || Sha256::digest(real(folder).as_os_str().as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect(),
        |(repo, name)| format!("{repo}.{name}"),
    )
}

/// The simulators named `Lantern temp <mark>`, with or without more words after it, as simctl lists them now.
pub fn marked(simctl: &Simctl) -> Result<Vec<Device>, String> {
    let list: serde_json::Value = serde_json::from_str(&simctl(&["list", "devices", "-j"])?).map_err(|e| e.to_string())?;
    let all = list["devices"].as_object().ok_or("simctl listed no devices.")?.values().filter_map(|on| on.as_array()).flatten();
    let one = |d: &serde_json::Value| {
        let mark = d["name"].as_str()?.strip_prefix(PREFIX)?.split(' ').next().filter(|m| !m.is_empty())?;
        let udid = d["udid"].as_str().filter(|u| scan::uuid_ok(u))?;
        Some(Device { udid: udid.into(), mark: mark.into(), off: d["state"] == "Shutdown" })
    };
    Ok(all.filter_map(one).collect())
}

/// Shuts down and deletes the marked simulators that `which` picks, listed anew for it. An error when one of them is still there.
pub fn delete(simctl: &Simctl, which: impl Fn(&Device) -> bool) -> Result<(), String> {
    let mut all = Ok(());
    for d in marked(simctl)?.iter().filter(|d| which(d)) {
        let off = if d.off { Ok(String::new()) } else { simctl(&["shutdown", &d.udid]) };
        if let Err(e) = off.and_then(|_| simctl(&["delete", &d.udid])) {
            all = Err(e);
        }
    }
    all
}

/// Whether the worktree a mark was made for is surely gone, and its thread with it: it has nowhere left to work. Also not when
/// the name of one that is there was only written on without a space.
pub fn ownerless(made_in: &Path, mark: &str) -> bool {
    let Some((repo, name)) = mark.split_once('.').filter(|(repo, name)| slug(repo) && slug(name)) else { return false };
    let there = |worktree: &str| name.strip_prefix(worktree).is_some_and(|more| more.is_empty() || more.starts_with('-'));
    let gone = std::fs::read_dir(made_in).is_ok()
        && match std::fs::read_dir(made_in.join(repo)) {
            Ok(worktrees) => worktrees.into_iter().all(|w| w.is_ok_and(|w| !there(&w.file_name().to_string_lossy()))),
            Err(e) => e.kind() == std::io::ErrorKind::NotFound,
        };
    gone && super::thread_removal::aside(made_in, &made_in.join(repo).join(name)).is_none()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    pub const LOGIN: &str = "0A0A0A0A-0000-4000-8000-000000000001";
    pub const OTHER: &str = "0A0A0A0A-0000-4000-8000-000000000002";
    pub const THIRD: &str = "0A0A0A0A-0000-4000-8000-000000000003";

    /// The devices of a simctl that isn't one: id, name and state. What it was asked, but for lists, and what it can't do.
    #[derive(Clone, Default)]
    pub struct Fake {
        pub devices: Arc<Mutex<Vec<(String, String, String)>>>,
        pub asked: Arc<Mutex<Vec<String>>>,
        pub lists: Arc<Mutex<u32>>,
        pub fails: Arc<Mutex<Option<&'static str>>>,
    }

    impl Fake {
        pub fn has(&self, udid: &str, name: &str, state: &str) {
            self.devices.lock().unwrap().push((udid.into(), name.into(), state.into()));
        }

        pub fn left(&self) -> Vec<String> {
            self.devices.lock().unwrap().iter().map(|d| d.0.clone()).collect()
        }

        pub fn simctl(&self) -> Simctl {
            let me = self.clone();
            Box::new(move |args| {
                if *me.fails.lock().unwrap() == Some(args[0]) {
                    return Err("simctl took longer than 20 seconds and was stopped.".into());
                }
                let mut devices = me.devices.lock().unwrap();
                if args == ["list", "devices", "-j"] {
                    *me.lists.lock().unwrap() += 1;
                    let all: Vec<_> = devices.iter().map(|(udid, name, state)| serde_json::json!({"udid": udid, "name": name, "state": state})).collect();
                    return Ok(serde_json::json!({"devices": {"com.apple.CoreSimulator.SimRuntime.iOS-27-2": all}}).to_string());
                }
                me.asked.lock().unwrap().push(args.join(" "));
                match args {
                    ["shutdown", udid] => devices.iter_mut().filter(|d| d.0 == *udid).for_each(|d| d.2 = "Shutdown".into()),
                    ["delete", udid] => devices.retain(|d| d.0 != *udid),
                    _ => panic!("asked simctl for {args:?}"),
                }
                Ok(String::new())
            })
        }
    }

    #[test]
    fn a_mark_is_the_worktrees_own_and_the_same_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let (made_in, mine) = (dir.path().join("worktrees"), dir.path().join("my-worktree"));
        let login = made_in.join("app/login-w1");
        std::fs::create_dir_all(login.join("ios")).unwrap();
        std::fs::create_dir_all(&mine).unwrap();
        assert_eq!(mark(&made_in, &login), "app.login-w1");
        assert_eq!(mark(&made_in, &login.join("ios")), "app.login-w1");
        assert_eq!(root(&made_in, &login.join("ios")), std::fs::canonicalize(&login).unwrap());
        // A worktree of the user's: from its path, and never one the launch sweep would take for a removed worktree's.
        let theirs = mark(&made_in, &mine);
        assert_eq!(theirs, mark(&made_in, &mine));
        assert_ne!(theirs, mark(&made_in, dir.path()));
        assert!(slug(&theirs) && !ownerless(&made_in, &theirs), "{theirs}");
    }

    #[test]
    fn only_the_simulators_with_the_whole_mark_are_deleted_and_by_id() {
        let fake = Fake::default();
        fake.has(LOGIN, "Lantern temp app.login-1", "Booted");
        fake.has(OTHER, "Lantern temp app.login-1 iPad; rm -rf ~", "Shutdown");
        let kept = ["Lantern temp app.login-12", "Lantern temp app.login-1-b", "Lantern temp  app.login-1", "Lantern temp", "lantern temp app.login-1", "My Lantern temp app.login-1", "app.login-1", "iPhone 17 Pro"];
        for (i, name) in kept.iter().enumerate() {
            fake.has(&format!("0B0B0B0B-0000-4000-8000-00000000000{i}"), name, "Shutdown");
        }
        // Not an id: never passed on.
        fake.has("all", "Lantern temp app.login-1", "Shutdown");
        delete(&fake.simctl(), |d| d.mark == "app.login-1").unwrap();
        assert_eq!(*fake.asked.lock().unwrap(), [format!("shutdown {LOGIN}"), format!("delete {LOGIN}"), format!("delete {OTHER}")]);
        assert_eq!(fake.left().len(), kept.len() + 1);
    }

    #[test]
    fn one_that_wont_shut_down_stays_and_the_others_go() {
        let fake = Fake::default();
        fake.has(LOGIN, "Lantern temp app.login-1", "Booted");
        fake.has(OTHER, "Lantern temp app.login-1 iPad", "Shutdown");
        *fake.fails.lock().unwrap() = Some("shutdown");
        assert!(delete(&fake.simctl(), |_| true).is_err());
        assert_eq!(fake.left(), [LOGIN]);
        let nonsense: Simctl = Box::new(|_| Ok("no devices".into()));
        assert!(delete(&nonsense, |_| true).is_err());
    }

    #[test]
    fn a_mark_is_ownerless_only_when_its_worktree_is_surely_gone() {
        let dir = tempfile::tempdir().unwrap();
        let made_in = dir.path().join("worktrees");
        assert!(!ownerless(&made_in, "app.login-w1"), "the worktrees can't be read");
        std::fs::create_dir_all(made_in.join("app/login-w1")).unwrap();
        std::fs::write(made_in.join("odd"), "").unwrap();
        for (mark, gone) in [("app.login-w1", false), ("app.login-w1-iphone", false), ("app.login-w12", true), ("app.old-w3", true), ("gone.old-w3", true), ("odd.old-w3", false), ("app.Old", false), ("app..", false), ("app./old", false), ("old", false), ("", false)] {
            assert_eq!(ownerless(&made_in, mark), gone, "{mark}");
        }
        // Its removal failed half way, and it couldn't be put back: its thread may still get it back.
        std::fs::create_dir_all(made_in.join(super::super::thread_removal::REMOVING).join("1-1/app/old-w3")).unwrap();
        assert!(!ownerless(&made_in, "app.old-w3"));
    }

    #[test]
    fn a_mac_without_simulators_is_never_asked() {
        let home = tempfile::tempdir().unwrap();
        assert!(marked(&simctl(home.path())).unwrap().is_empty());
    }
}
