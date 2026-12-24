//! What a finished thread leaves on the disk. When a thread that Lantern gave a worktree of its own goes to sleep, the build
//! output in that worktree is cleared: a Rust `target` alone is often over 10 GB, and the next build makes it again.
//!
//! This is the one delete nobody clicks, so it takes only what it can prove. The folder must be a worktree Lantern made
//! (see `made_by_lantern`); what goes must be in a folder the Storage tab knows as build output (`scan::artifact`) that git
//! ignores as a whole, so nothing tracked, uncommitted or merely untracked is in it; of that folder only the parts a
//! compiler wrote go (see `cargo_parts` and the ones beside it), so nothing has to be downloaded again; and no program may
//! have anything open in the worktree. What can't be told stays.

use super::scan::{self, Env};
use super::{clean, run_program, Kind};
use crate::git::{self, At, Checked};
use crate::process::started_at;
use std::collections::HashSet;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

/// How long git may take to list a worktree's ignored files.
pub(super) const LIMIT: Duration = Duration::from_secs(60);
/// How every CACHEDIR.TAG begins (bford.info/cachedir): Cargo writes one into the `target` it makes.
const CACHEDIR_TAG: &[u8] = b"Signature: 8a477f597d28d172789f06886806bc55";
/// Where the folders being deleted are moved first, beside the worktrees. No repository's folder there starts with a dot
/// (see `git::slug`).
pub(super) const CLEARING: &str = ".clearing";
/// What Xcode compiles in a DerivedData folder. Beside these it keeps downloaded packages (SourcePackages), and the logs and
/// results of test runs, which no build brings back.
const XCODE_PARTS: [&str; 6] = ["Build", "Index.noindex", "ModuleCache.noindex", "CompilationCache.noindex", "SDKStatCaches.noindex", "SDKExplicitPrecompiledModules"];

/// A thread's worktree, and the main folder whose repository it belongs to.
#[derive(Debug, Clone, PartialEq)]
pub struct Place {
    pub repo: PathBuf,
    pub root: PathBuf,
}

/// How a clear went.
#[derive(Debug, PartialEq)]
pub enum Cleared {
    /// The build output is out of the worktree, and is deleted next (`Aside::delete`).
    Cleared(Aside),
    /// There was no build output to clear.
    Nothing,
    /// A program is using the worktree, or that or something else couldn't be checked: nothing was touched, and it is worth
    /// trying later.
    Busy,
    /// The thread is no longer at rest: nothing was touched.
    Awake,
    /// It isn't a worktree Lantern may clear, and won't become one.
    Refused(String),
}

/// What was moved out of a worktree, together in one folder, and what it takes.
#[derive(Debug, PartialEq)]
pub struct Aside {
    pub bytes: u64,
    pub(super) dir: PathBuf,
}

impl Aside {
    /// Deletes it, which takes a while: what that freed, and what is left of it when something in it wouldn't go.
    pub fn delete(self) -> (u64, Option<Aside>) {
        if std::fs::remove_dir_all(&self.dir).is_err() {
            // A folder that may not be written to (some tools make them so) keeps what is in it: it is Lantern's to change now.
            unlock(&self.dir);
            let _ = std::fs::remove_dir_all(&self.dir);
        }
        if let Some(clearing) = self.dir.parent() {
            let _ = std::fs::remove_dir(clearing);
        }
        if std::fs::symlink_metadata(&self.dir).is_err() {
            return (self.bytes, None);
        }
        let left = scan::usage(&self.dir, &Default::default()).bytes;
        (self.bytes.saturating_sub(left), Some(Aside { bytes: left.min(self.bytes), dir: self.dir }))
    }
}

/// Lets the user change every folder in `dir` and take the files out of it. Links are neither followed nor changed, and nor
/// is a file that has another name, which may be outside.
fn unlock(dir: &Path) {
    use std::os::unix::ffi::OsStrExt;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(path) = stack.pop() {
        let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
        if !(meta.is_dir() || meta.is_file() && meta.nlink() == 1) {
            continue;
        }
        if let Ok(c) = std::ffi::CString::new(path.as_os_str().as_bytes()) {
            // SAFETY: `c` is a valid path string for the length of the call. Finder's Locked is let go.
            unsafe { libc::chflags(c.as_ptr(), 0) };
        }
        if meta.is_dir() {
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700));
            stack.extend(std::fs::read_dir(&path).into_iter().flatten().flatten().map(|e| e.path()));
        }
    }
}

/// What a clear needs from outside: the folder Lantern makes its worktrees in, what programs have open (`scan::lsof`), and
/// a way to run something only while the thread is at rest, holding it there meanwhile (false: it isn't, and nothing ran).
pub struct Rest<'a> {
    pub made_in: &'a Path,
    pub lsof: &'a dyn Fn() -> Option<String>,
    pub hold: &'a dyn Fn(&mut dyn FnMut()) -> bool,
}

/// The worktree at `place`, checked to be one Lantern made: straight inside a repository's folder in `made_in`, reached
/// through no link, and a linked worktree of that very repository (see `git::verify_worktree`). A thread can also be in a
/// worktree the user made and put it in, which is theirs.
pub(super) fn made_by_lantern(place: &Place, made_in: &Path, path_env: Option<&str>) -> Result<Checked, String> {
    let made_in = std::fs::canonicalize(made_in).map_err(|e| e.to_string())?;
    let checked = git::verify_worktree(&place.repo, &place.root, path_env)?;
    let inside = checked.root().strip_prefix(&made_in).map_err(|_| "Lantern didn't make this worktree.")?;
    let parts: Vec<Component> = inside.components().collect();
    let plain = matches!(parts[..], [Component::Normal(repo), Component::Normal(_)] if !repo.to_string_lossy().starts_with('.'));
    if !plain || std::fs::symlink_metadata(&place.root).map_or(true, |m| m.file_type().is_symlink()) {
        return Err("Lantern didn't make this worktree.".into());
    }
    Ok(checked)
}

/// A folder of build output, and the parts of it that go.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Output {
    pub(super) folder: PathBuf,
    pub(super) parts: Vec<PathBuf>,
}

/// `path` with its `parts`, when it is a real folder that `clean::guard` lets go and that holds no mounted volume.
fn output(env: &Env, kind: Kind, path: &Path, parts: fn(&Path) -> Vec<PathBuf>) -> Option<Output> {
    let folder = clean::guard(env, kind, path).ok()?;
    let ok = std::fs::symlink_metadata(&folder).is_ok_and(|m| m.is_dir()) && !scan::holds_mount(&folder);
    ok.then(|| Output { parts: parts(&folder), folder }).filter(|o| !o.parts.is_empty())
}

/// What is straight inside `dir`, links left out: each one's name, path, and whether it is a folder.
pub(super) fn inside(dir: &Path) -> Vec<(String, PathBuf, bool)> {
    let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
    entries.filter_map(|e| Some((e.file_name().into_string().ok()?, e.path(), e.file_type().ok().filter(|t| t.is_dir() || t.is_file())?.is_dir()))).collect()
}

/// The parts of a Cargo `target` that go: what is in its profiles (`debug`, `release`, `<triple>/release`…), except what
/// each build script wrote in a folder of its own. A script may have downloaded that, finds it there the next time it runs,
/// and it is little (4 MB of Lantern's 4 GB). Anything beside the profiles stays.
fn cargo_parts(target: &Path) -> Vec<PathBuf> {
    fn profiles(dir: &Path, deeper: u8) -> Vec<PathBuf> {
        let folders = inside(dir).into_iter().filter(|(_, _, is_dir)| *is_dir).map(|(_, path, _)| path);
        let is_one = |p: &Path| p.join(".cargo-lock").is_file() || p.join(".fingerprint").is_dir();
        folders.flat_map(|p| if is_one(&p) { vec![p] } else if deeper > 0 { profiles(&p, deeper - 1) } else { vec![] }).collect()
    }
    // Cargo's two layouts: build/<package>-<hash> with `out` and `root-output`, and build/<package>/<hash> with `out` and `run`.
    // A compiled package has a `fingerprint` beside its `out`; a script stopped halfway has neither.
    let ran = |dir: &Path| dir.join("run").is_dir() || dir.join("root-output").exists() || (dir.join("out").is_dir() && !dir.join("fingerprint").is_dir());
    let mut out = vec![];
    for (name, path, _) in profiles(target, 2).iter().flat_map(|p| inside(p)) {
        if name != "build" {
            // Not the locks, which another cargo may be about to take.
            out.extend((!name.starts_with(".cargo")).then_some(path));
            continue;
        }
        for (_, package, _) in inside(&path).into_iter().filter(|(_, package, _)| !ran(package)) {
            let units = inside(&package);
            if units.iter().any(|(_, unit, _)| ran(unit)) {
                out.extend(units.into_iter().map(|(_, unit, _)| unit).filter(|unit| !ran(unit)));
            } else {
                out.push(package);
            }
        }
    }
    out
}

/// The parts of SwiftPM's `.build` that go: what it compiled for each platform, for the editor's index too. Its `checkouts`,
/// `repositories` and `artifacts` are downloads.
fn swift_parts(build: &Path) -> Vec<PathBuf> {
    let compiled = |dir: &Path| inside(dir).into_iter().filter(|(name, _, is_dir)| *is_dir && (name == "out" || name.contains("-apple-") || name.contains("-unknown-linux-"))).map(|(_, path, _)| path).collect::<Vec<_>>();
    [compiled(build), compiled(&build.join("index-build"))].concat()
}

fn xcode_parts(derived: &Path) -> Vec<PathBuf> {
    inside(derived).into_iter().filter(|(name, _, is_dir)| *is_dir && XCODE_PARTS.contains(&name.as_str())).map(|(_, path, _)| path).collect()
}

/// The build output in the worktree: git names each folder as ignored as a whole (it lists a folder with anything tracked in
/// it file by file, and never looks through a link), and the Storage tab's own rule knows what it is. Only the kinds whose
/// parts are known: a `.next` or a `.gradle` may hold downloads, and they and installed packages stay.
fn build_output(env: &Env, repo: &Path, checked: &Checked) -> Result<Vec<Output>, String> {
    let ignored = git::run_with(At::Worktree(checked), &scan::lockless(&["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]), env.path_env.as_deref(), LIMIT, &[])?;
    // A worktree somebody put inside a build folder is not build output.
    let linked: Vec<PathBuf> = scan::list_worktrees(repo, env)?.into_iter().filter_map(|w| std::fs::canonicalize(w.path).ok()).collect();
    let mut out = vec![];
    for name in ignored.split('\0').filter_map(|n| n.strip_suffix('/')).filter(|n| !n.is_empty()) {
        let path = checked.root().join(name);
        let (Some(name), Some(parent)) = (path.file_name().and_then(|n| n.to_str()), path.parent()) else { continue };
        let known = || scan::artifact(name, &|n: &str| parent.join(n).is_file()).is_some();
        let parts: fn(&Path) -> Vec<PathBuf> = match name {
            "target" if known() && std::fs::read(path.join("CACHEDIR.TAG")).is_ok_and(|t| t.starts_with(CACHEDIR_TAG)) => cargo_parts,
            ".build" if known() => swift_parts,
            // `xcodebuild -derivedDataPath`: known by the same record as the folders in Xcode's own place.
            "DerivedData" if workspace_of(&path).is_some_and(|w| lies_in(&w, checked.root())) => xcode_parts,
            _ => continue,
        };
        if !linked.iter().any(|w| w.starts_with(&path)) {
            out.extend(output(env, Kind::BuildOutput, &path, parts));
        }
    }
    Ok(out)
}

/// The project a DerivedData folder was made for, as Xcode recorded it.
fn workspace_of(derived: &Path) -> Option<PathBuf> {
    let plist = derived.join("info.plist");
    std::fs::symlink_metadata(&plist).ok().filter(|m| m.is_file())?;
    let out = run_program("/usr/bin/plutil", &["-extract", "WorkspacePath", "raw", "-o", "-", plist.to_str()?], Duration::from_secs(10)).ok()?;
    Some(PathBuf::from(out.trim_end_matches('\n'))).filter(|p| p.is_absolute())
}

/// Whether `path` is inside `root`, by its parts (`x-w1` is not in `x-w10`), and really there: the nearest folder of it
/// that still exists is inside too, links followed.
fn lies_in(path: &Path, root: &Path) -> bool {
    let plain = path.components().all(|c| matches!(c, Component::RootDir | Component::Normal(_)));
    let real = || path.ancestors().find_map(|p| std::fs::canonicalize(p).ok());
    plain && path != root && path.starts_with(root) && real().is_some_and(|r| r.starts_with(root))
}

/// Xcode's own build folders for the projects in the worktree. One without a record of its project is left.
fn derived_data(env: &Env, root: &Path) -> Vec<Output> {
    let Ok(rd) = std::fs::read_dir(env.home.join("Library/Developer/Xcode/DerivedData")) else { return vec![] };
    rd.flatten().map(|e| e.path()).filter(|p| workspace_of(p).is_some_and(|w| lies_in(&w, root))).filter_map(|p| output(env, Kind::Cache, &p, xcode_parts)).collect()
}

/// Xcode's own build folders for the projects in the worktree `root`, whole, and what each takes: for when that worktree goes,
/// and nothing can use them any more. One with a repository in it that Xcode didn't download is left, and so is one that
/// can't be read.
pub(super) fn whole_derived_data(env: &Env, root: &Path) -> Vec<Part> {
    let Ok(rd) = std::fs::read_dir(env.home.join("Library/Developer/Xcode/DerivedData")) else { return vec![] };
    let theirs = rd.flatten().map(|e| e.path()).filter(|p| workspace_of(p).is_some_and(|w| lies_in(&w, root)));
    let whole = |path: PathBuf| {
        let folder = clean::guard(env, Kind::Cache, &path).ok().filter(|f| !scan::holds_mount(f))?;
        let top = std::fs::symlink_metadata(&folder).ok().filter(|m| m.is_dir())?;
        let all: Option<Vec<PathBuf>> = std::fs::read_dir(&folder).ok()?.map(|e| Some(e.ok()?.path())).collect();
        let parts = all?.into_iter().filter(|p| p.file_name().is_some_and(|n| n != "SourcePackages")).collect();
        survey(&Output { folder: folder.clone(), parts }, &mut HashSet::new())?;
        Some(Part { id: (top.dev(), top.ino()), bytes: scan::usage(&folder, &Default::default()).bytes, path: folder })
    };
    let mut all: Vec<Part> = theirs.filter_map(whole).collect();
    all.sort_by(|a, b| a.path.cmp(&b.path));
    all
}

/// Something to move, which one it was when it was looked at, and what it takes.
#[derive(Debug)]
pub(super) struct Part {
    pub(super) path: PathBuf,
    pub(super) id: (u64, u64),
    pub(super) bytes: u64,
}

/// Whether `dir` is a repository's own folder without a working tree (a bare clone).
fn bare(dir: &Path) -> bool {
    dir.join("HEAD").is_file() && dir.join("objects").is_dir() && dir.join("refs").is_dir()
}

/// The parts of `out`, measured. None when it holds something it can't be known to be able to make again: a clone or a
/// worktree somewhere inside, or a folder that can't be read. A file with two names counts once (`seen`).
pub(super) fn survey(out: &Output, seen: &mut HashSet<(u64, u64)>) -> Option<Vec<Part>> {
    let mut parts = vec![];
    for path in &out.parts {
        let top = std::fs::symlink_metadata(path).ok()?;
        let mut bytes = 0;
        let mut stack = vec![path.clone()];
        while let Some(at) = stack.pop() {
            let meta = std::fs::symlink_metadata(&at).ok()?;
            if meta.is_dir() || meta.nlink() < 2 || seen.insert((meta.dev(), meta.ino())) {
                bytes += meta.blocks() * 512;
            }
            if meta.is_dir() {
                if bare(&at) {
                    return None;
                }
                for entry in std::fs::read_dir(&at).ok()? {
                    let entry = entry.ok()?;
                    if entry.file_name().eq_ignore_ascii_case(".git") {
                        return None;
                    }
                    stack.push(entry.path());
                }
            }
        }
        parts.push(Part { path: path.clone(), id: (top.dev(), top.ino()), bytes });
    }
    Some(parts)
}

/// Whether a program has something open in one of these folders, or runs in one, as `open` (see `scan::lsof`) says. None when
/// that can't be told.
pub(super) fn in_use(folders: &[&Path], open: &str) -> Option<bool> {
    // An lsof that names nothing at all didn't look: this app itself has files open. And it writes a control character or a
    // backslash in its own way, so a folder with one in its name wouldn't be found.
    let odd = |f: &Path| f.to_str().is_none_or(|f| f.contains(|c: char| c.is_control() || c == '\\'));
    if !open.lines().any(|l| l.starts_with("n/")) || folders.iter().any(|f| odd(f)) {
        return None;
    }
    Some(folders.iter().any(|f| f.parent().is_none_or(|up| scan::parse_open(open, up).iter().any(|o| o.starts_with(f)))))
}

/// A folder of its own for what goes now, inside the one everything being deleted is moved to. None when something else is
/// in the way.
pub(super) fn clearing_folder(made_in: &Path) -> Option<PathBuf> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let clearing = std::fs::canonicalize(made_in).ok()?.join(CLEARING);
    let _ = std::fs::create_dir(&clearing);
    std::fs::symlink_metadata(&clearing).ok().filter(|m| m.is_dir())?;
    let dir = clearing.join(format!("{}-{}", this_lantern(), NEXT.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir(&dir).ok().map(|_| dir)
}

/// This process, as the folders it moves things to begin: its id, and when it was started, since another one gets the id later.
pub(super) fn this_lantern() -> String {
    let pid = std::process::id();
    format!("{pid}-{}", started_at(pid).unwrap_or_default())
}

/// Whether the Lantern that made the folder `name` (see `this_lantern`) is still running.
pub(super) fn runs(name: &str) -> bool {
    let mut parts = name.split('-');
    let mut next = || parts.next().and_then(|n| n.parse::<u64>().ok());
    let (pid, started) = (next().and_then(|pid| u32::try_from(pid).ok()), next());
    pid.is_some_and(|pid| started.is_some() && started_at(pid) == started)
}

/// What an earlier Lantern moved aside and didn't get to delete (it quit meanwhile, say). Not what this one, or another that is
/// running, is at. For launch.
pub fn left_behind(made_in: &Path) -> Vec<Aside> {
    let Some(clearing) = std::fs::canonicalize(made_in).ok().map(|d| d.join(CLEARING)) else { return vec![] };
    if !std::fs::symlink_metadata(&clearing).is_ok_and(|m| m.is_dir()) {
        return vec![];
    }
    inside(&clearing).into_iter().filter(|(name, _, is_dir)| *is_dir && !runs(name)).map(|(_, dir, _)| Aside { bytes: 0, dir }).collect()
}

/// Moves `part` to `to`, or leaves it where it is. A move is over at once however big the folder, so a thread that wakes
/// finds it whole or not there, never half deleted.
pub(super) fn move_aside(part: &Part, to: &Path) -> bool {
    let is_it = |p: &Path| std::fs::symlink_metadata(p).is_ok_and(|m| !m.file_type().is_symlink() && (m.dev(), m.ino()) == part.id);
    if !is_it(&part.path) || std::fs::rename(&part.path, to).is_err() {
        return false;
    }
    if !is_it(to) {
        // Something else took its place in between: it goes back.
        let _ = std::fs::rename(to, &part.path);
        return false;
    }
    true
}

/// Takes the build output out of the worktree of a thread at rest; the caller deletes it. Blocking, and one at a time (the
/// caller sees to it). What costs least is asked first: a worktree in use isn't walked.
pub fn clear(env: &Env, place: &Place, rest: &Rest) -> Cleared {
    let checked = match made_by_lantern(place, rest.made_in, env.path_env.as_deref()) {
        Ok(c) => c,
        Err(e) => return Cleared::Refused(e),
    };
    let root = checked.root();
    if env.in_use.iter().any(|f| f.starts_with(root)) {
        return Cleared::Busy;
    }
    // Everything here is as `open` says, or it isn't touched: a program anywhere in the worktree may be about to build in it.
    let quiet = |open: &Option<String>, more: &[Output]| {
        let folders: Vec<&Path> = std::iter::once(root).chain(more.iter().map(|o| o.folder.as_path())).collect();
        open.as_deref().and_then(|open| in_use(&folders, open)) == Some(false)
    };
    let open = (rest.lsof)();
    if !quiet(&open, &[]) {
        return Cleared::Busy;
    }
    let Ok(mut found) = build_output(env, &place.repo, &checked) else { return Cleared::Busy };
    found.extend(derived_data(env, root));
    if found.is_empty() {
        return Cleared::Nothing;
    }
    if !quiet(&open, &found) {
        return Cleared::Busy;
    }
    let mut seen = HashSet::new();
    let parts: Vec<Part> = found.iter().filter_map(|o| survey(o, &mut seen)).flatten().collect();
    if parts.is_empty() {
        return Cleared::Nothing;
    }
    let Some(dir) = clearing_folder(rest.made_in) else { return Cleared::Busy };
    let mut bytes = None;
    let held = (rest.hold)(&mut || {
        // Asked again now that nothing here can wake it: the walk above took a while, and so may the wait for the hold.
        if quiet(&(rest.lsof)(), &found) {
            bytes = parts.iter().enumerate().filter(|(n, part)| move_aside(part, &dir.join(n.to_string()))).map(|(_, part)| part.bytes).reduce(|a, b| a + b);
        }
    });
    match bytes {
        Some(bytes) => Cleared::Cleared(Aside { bytes, dir }),
        None => {
            let _ = std::fs::remove_dir(&dir);
            let _ = dir.parent().map(std::fs::remove_dir);
            if held { Cleared::Busy } else { Cleared::Awake }
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::super::scan::tests::{git, world, World};
    use super::*;
    use std::process::{Child, Command, Stdio};

    /// A repository whose .gitignore names the usual build folders, and a worktree of it where Lantern makes them.
    pub(crate) struct Thread {
        pub(crate) w: World,
        pub(crate) made_in: PathBuf,
        pub(crate) place: Place,
    }

    pub(crate) fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    const IGNORES: &str = "target\nnode_modules/\n.build/\nDerivedData/\nscratch/\n";

    pub(crate) fn thread() -> Thread {
        let w = world();
        write(&w.repo.join(".gitignore"), IGNORES);
        write(&w.repo.join("src-tauri/Cargo.toml"), "[package]");
        write(&w.repo.join("kit/Package.swift"), "//");
        write(&w.repo.join("package.json"), "{}");
        git(&w.repo, &["add", "."]);
        git(&w.repo, &["commit", "-m", "files"]);
        let made_in = w.env.home.join("Library/Application Support/lantern/worktrees");
        let root = made_in.join("app/job-w1");
        std::fs::create_dir_all(root.parent().unwrap()).unwrap();
        git(&w.repo, &["worktree", "add", "-b", "lantern/job", root.to_str().unwrap()]);
        let place = Place { repo: w.repo.clone(), root };
        Thread { w, made_in, place }
    }

    /// A `target` as Cargo makes it.
    pub(crate) fn cargo_target(dir: &Path) -> PathBuf {
        let target = dir.join("target");
        write(&target.join("CACHEDIR.TAG"), "Signature: 8a477f597d28d172789f06886806bc55\n# This file is a cache directory tag created by cargo.\n");
        write(&target.join("debug/.cargo-lock"), "");
        write(&target.join("debug/app"), &"x".repeat(100_000));
        target
    }

    pub(crate) fn derived(home: &Path, name: &str, workspace: &Path) -> PathBuf {
        let dir = home.join("Library/Developer/Xcode/DerivedData").join(name);
        plist(&dir, workspace);
        write(&dir.join("Build/app"), &"x".repeat(100_000));
        dir
    }

    fn plist(dir: &Path, workspace: &Path) {
        write(&dir.join("info.plist"), &format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\"><dict><key>WorkspacePath</key><string>{}</string></dict></plist>", workspace.display()));
    }

    pub(crate) fn quiet() -> Option<String> {
        Some("p1\nn/dev/null\n".into())
    }

    pub(crate) fn asleep(run: &mut dyn FnMut()) -> bool {
        run();
        true
    }

    impl Thread {
        fn clear_with(&self, lsof: &dyn Fn() -> Option<String>, hold: &dyn Fn(&mut dyn FnMut()) -> bool) -> Cleared {
            finish(clear(&self.w.env, &self.place, &Rest { made_in: &self.made_in, lsof, hold }))
        }

        fn clear(&self) -> Cleared {
            self.clear_with(&quiet, &asleep)
        }

        fn status(&self) -> String {
            git(&self.place.root, &["status", "--porcelain", "--ignored"])
        }
    }

    /// Deletes what a clear moved aside, as its caller does; what it says keeps the size.
    fn finish(c: Cleared) -> Cleared {
        match c {
            Cleared::Cleared(aside) => {
                let bytes = aside.bytes;
                assert_eq!(aside.delete(), (bytes, None));
                Cleared::Cleared(Aside { bytes, dir: PathBuf::new() })
            }
            other => other,
        }
    }

    fn freed(c: &Cleared) -> bool {
        matches!(c, Cleared::Cleared(a) if a.bytes >= 4096)
    }

    #[test]
    fn a_thread_that_sleeps_gives_back_its_build_output_and_keeps_everything_else() {
        let t = thread();
        let root = &t.place.root;
        let target = cargo_target(&root.join("src-tauri"));
        write(&root.join("kit/.build/arm64-apple-macosx/debug/kit"), "x");
        write(&root.join("node_modules/pkg/index.js"), "x");
        write(&root.join("scratch/notes.txt"), "mine");
        write(&root.join("a.txt"), "changed, not committed");
        write(&root.join("new.txt"), "not added");
        let mine = derived(&t.w.env.home, "App-aaa", &root.join("apple/App.xcodeproj"));
        let main = cargo_target(&t.w.repo.join("src-tauri"));
        assert!(freed(&t.clear()));
        assert!(!target.join("debug/app").exists() && !root.join("kit/.build/arm64-apple-macosx").exists() && !mine.join("Build").exists());
        assert!(root.join("node_modules/pkg/index.js").exists() && root.join("scratch/notes.txt").exists());
        assert_eq!(std::fs::read_to_string(root.join("a.txt")).unwrap(), "changed, not committed");
        assert!(root.join("new.txt").exists() && root.join("src-tauri/Cargo.toml").exists());
        assert!(main.exists(), "the main checkout's own is never touched");
        assert!(!t.made_in.join(CLEARING).exists(), "nothing is left where it was moved to");
        // Again: there is nothing left to do.
        assert_eq!(t.clear(), Cleared::Nothing);
    }

    #[test]
    fn a_thread_that_is_working_keeps_its_build_output() {
        let t = thread();
        let target = cargo_target(&t.place.root.join("src-tauri"));
        assert_eq!(t.clear_with(&quiet, &|_| false), Cleared::Awake);
        assert!(target.join("debug/app").exists());
        // Or a chat runs in it, whoever's it is.
        let mut t = t;
        t.w.env.in_use = vec![std::fs::canonicalize(t.place.root.join("src-tauri")).unwrap()];
        assert_eq!(t.clear(), Cleared::Busy);
        assert!(target.join("debug/app").exists());
    }

    #[test]
    fn a_linked_target_is_not_followed() {
        let t = thread();
        let elsewhere = cargo_target(&t.w.env.home.join("dev/shared"));
        let link = t.place.root.join("src-tauri/target");
        std::os::unix::fs::symlink(&elsewhere, &link).unwrap();
        // And one reached through a folder that is a link.
        write(&t.w.env.home.join("dev/other/Cargo.toml"), "[package]");
        let other = cargo_target(&t.w.env.home.join("dev/other"));
        std::os::unix::fs::symlink(t.w.env.home.join("dev/other"), t.place.root.join("crate")).unwrap();
        assert_eq!(t.clear(), Cleared::Nothing);
        assert!(elsewhere.join("debug/app").exists() && other.join("debug/app").exists());
        assert!(link.symlink_metadata().unwrap().file_type().is_symlink());
    }

    #[test]
    fn a_tracked_folder_called_target_stays_and_so_does_one_with_a_tracked_file_in_it() {
        let t = thread();
        let root = &t.place.root;
        write(&root.join("tool/Cargo.toml"), "[package]");
        let tracked = cargo_target(&root.join("tool"));
        git(root, &["add", "-f", "tool"]);
        git(root, &["commit", "-m", "a folder of its own"]);
        // One file added by force, in a folder that is otherwise ignored build output.
        let mixed = cargo_target(&root.join("src-tauri"));
        write(&mixed.join("keep.txt"), "mine");
        git(root, &["add", "-f", "src-tauri/target/keep.txt"]);
        let before = t.status();
        assert_eq!(t.clear(), Cleared::Nothing);
        assert!(tracked.join("debug/app").exists() && mixed.join("debug/app").exists());
        assert_eq!(t.status(), before);
    }

    #[test]
    fn a_target_git_doesnt_ignore_or_cargo_didnt_make_stays() {
        let t = thread();
        let root = &t.place.root;
        // Ignored and beside a Cargo.toml, but without Cargo's own mark.
        write(&root.join("src-tauri/target/results.csv"), "mine");
        // Cargo's, but nothing beside it says so.
        let lone = cargo_target(&root.join("data"));
        assert_eq!(t.clear(), Cleared::Nothing);
        assert!(root.join("src-tauri/target/results.csv").exists() && lone.exists());
        // Not ignored.
        write(&root.join(".gitignore"), "node_modules/\n");
        std::fs::remove_dir_all(root.join("src-tauri/target")).unwrap();
        let shown = cargo_target(&root.join("src-tauri"));
        assert_eq!(t.clear(), Cleared::Nothing);
        assert!(shown.exists());
    }

    /// A PATH where git does everything but list worktrees.
    fn no_list(home: &Path) -> String {
        let bin = home.join("bin");
        write(&bin.join("git"), "#!/bin/sh\ncase \"$*\" in *\"worktree list\"*) exit 1;; esac\nPATH=/usr/bin:/bin:/opt/homebrew/bin exec git \"$@\"\n");
        std::fs::set_permissions(bin.join("git"), std::fs::Permissions::from_mode(0o755)).unwrap();
        format!("{}:/usr/bin:/bin", bin.display())
    }

    struct Running(Child);

    impl Drop for Running {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[test]
    fn a_build_in_progress_is_left_alone() {
        let t = thread();
        let target = cargo_target(&t.place.root.join("src-tauri"));
        let mine = derived(&t.w.env.home, "App-aaa", &t.place.root.join("apple/App.xcodeproj"));
        let real = || scan::lsof();
        // A build started outside the worktree that holds one of its files open, as cargo holds its lock.
        let lock = std::fs::File::create(target.join("debug/.cargo-lock")).unwrap();
        let building = Running(Command::new("/bin/sleep").arg("60").current_dir("/").stdin(Stdio::from(lock)).spawn().unwrap());
        assert_eq!(t.clear_with(&real, &asleep), Cleared::Busy);
        drop(building);
        // One that runs in the worktree and has nothing open yet.
        let building = Running(Command::new("/bin/sleep").arg("60").current_dir(&t.place.root).stdin(Stdio::null()).spawn().unwrap());
        assert_eq!(t.clear_with(&real, &asleep), Cleared::Busy);
        drop(building);
        // Xcode, in its own build folder for the project.
        let building = Running(Command::new("/bin/sleep").arg("60").current_dir(mine.join("Build")).stdin(Stdio::null()).spawn().unwrap());
        assert_eq!(t.clear_with(&real, &asleep), Cleared::Busy);
        assert!(target.join("debug/app").exists() && mine.join("Build/app").exists());
        drop(building);
        // And when all of it is over, it goes.
        assert!(freed(&t.clear_with(&real, &asleep)));
        assert!(!target.join("debug/app").exists() && !mine.join("Build").exists());
    }

    #[test]
    fn when_nobody_can_say_what_is_in_use_nothing_goes() {
        let t = thread();
        let target = cargo_target(&t.place.root.join("src-tauri"));
        assert_eq!(t.clear_with(&|| None, &asleep), Cleared::Busy);
        assert_eq!(t.clear_with(&|| Some(String::new()), &asleep), Cleared::Busy);
        assert!(target.join("debug/app").exists());
    }

    #[test]
    fn a_worktree_lantern_didnt_make_and_the_main_checkout_are_refused() {
        let t = thread();
        let theirs = t.w.env.home.join("dev/app-wt/feature");
        std::fs::create_dir_all(theirs.parent().unwrap()).unwrap();
        git(&t.w.repo, &["worktree", "add", "-b", "feature", theirs.to_str().unwrap()]);
        // A link to it from where Lantern makes its own, and one of the user's put too deep there.
        let alias = t.made_in.join("app/alias-w2");
        std::os::unix::fs::symlink(&theirs, &alias).unwrap();
        let deep = t.made_in.join("app/more/deep");
        std::fs::create_dir_all(deep.parent().unwrap()).unwrap();
        git(&t.w.repo, &["worktree", "add", "-b", "deep", deep.to_str().unwrap()]);
        // And a folder in the right place that is no worktree of this repository.
        let plain = t.made_in.join("app/plain-w3");
        std::fs::create_dir_all(&plain).unwrap();
        git(&plain, &["init"]);
        for root in [theirs.clone(), alias, deep, plain, t.w.repo.clone(), t.made_in.join("app/gone-w4")] {
            write(&root.join("src-tauri/Cargo.toml"), "[package]");
            write(&root.join(".gitignore"), IGNORES);
            let target = cargo_target(&root.join("src-tauri"));
            let place = Place { repo: t.w.repo.clone(), root: root.clone() };
            let out = clear(&t.w.env, &place, &Rest { made_in: &t.made_in, lsof: &quiet, hold: &asleep });
            assert!(matches!(out, Cleared::Refused(_)), "{}: {out:?}", root.display());
            assert!(target.join("debug/app").exists(), "{}", root.display());
        }
    }

    #[test]
    fn only_the_xcode_folders_of_projects_in_this_worktree_go() {
        let t = thread();
        let (home, root) = (&t.w.env.home, &t.place.root);
        let mine = derived(home, "App-aaa", &root.join("App.xcodeproj"));
        let next = derived(home, "App-bbb", &root.with_file_name("job-w10").join("App.xcodeproj"));
        let main = derived(home, "App-ccc", &t.w.repo.join("App.xcodeproj"));
        let climbs = derived(home, "App-ddd", &root.join("../../../dev/app/App.xcodeproj"));
        std::os::unix::fs::symlink(&t.w.repo, root.join("out")).unwrap();
        let through = derived(home, "App-eee", &root.join("out/App.xcodeproj"));
        let shared = home.join("Library/Developer/Xcode/DerivedData/ModuleCache.noindex");
        write(&shared.join("x"), "x");
        assert!(freed(&t.clear()));
        assert!(!mine.join("Build").exists());
        for kept in [next, main, climbs, through, shared] {
            assert!(kept.exists(), "{}", kept.display());
        }
        // One made inside the worktree is known the same way, and one with no record of its project stays.
        let inside = root.join("DerivedData");
        write(&inside.join("Build/app"), &"x".repeat(100_000));
        assert_eq!(t.clear(), Cleared::Nothing);
        plist(&inside, &root.join("App.xcodeproj"));
        assert!(freed(&t.clear()));
        assert!(!inside.join("Build").exists());
    }

    #[test]
    fn only_what_is_compiled_goes_and_what_was_downloaded_stays() {
        let t = thread();
        let root = &t.place.root;
        // SwiftPM: its checkouts and repositories are downloads, and so are the ones of the index build inside it.
        let swift = root.join("kit/.build");
        let kept = ["checkouts/dep/Package.swift", "repositories/dep-1/config", "artifacts/dep/lib.xcframework/x", "index-build/checkouts/dep/a.swift", "workspace-state.json"].map(|f| swift.join(f));
        let gone = ["arm64-apple-macosx/debug/kit", "out/Products/kit", "index-build/arm64-apple-macosx/debug/kit"].map(|f| swift.join(f));
        // Xcode: its packages, and the results and logs of test runs, which no build brings back.
        let xcode = derived(&t.w.env.home, "App-aaa", &root.join("App.xcodeproj"));
        let kept_too = ["SourcePackages/checkouts/dep/a.swift", "Logs/Test/run.xcresult", "TestResults/r", "info.plist"].map(|f| xcode.join(f));
        // Cargo: what a build script left in its own folder may have been downloaded. In both of Cargo's layouts.
        let target = cargo_target(&root.join("src-tauri"));
        let scripts = ["debug/build/dep-1a/out/lib.a", "release/build/dep/2b/out/lib.a", "CACHEDIR.TAG"].map(|f| target.join(f));
        let compiled = ["debug/deps/dep.rlib", "debug/build/dep-0c/build-script-build", "release/build/dep/3d/out/dep.rlib", "x86_64-apple-darwin/release/deps/dep.rlib"].map(|f| target.join(f));
        for f in kept.iter().chain(&gone).chain(&kept_too[..3]).chain(&scripts[..2]).chain(&compiled) {
            write(f, "x");
        }
        write(&target.join("debug/build/dep-1a/root-output"), "/x");
        write(&target.join("release/.cargo-lock"), "");
        write(&target.join("x86_64-apple-darwin/release/.cargo-lock"), "");
        write(&target.join("release/build/dep/2b/run/stdout"), "");
        write(&target.join("release/build/dep/3d/fingerprint/lib-dep"), "");
        write(&target.join("mine.txt"), "put here by hand");
        assert!(freed(&t.clear()));
        for f in kept.iter().chain(&kept_too).chain(&scripts).chain([&target.join("mine.txt")]) {
            assert!(f.exists(), "kept: {}", f.display());
        }
        for f in gone.iter().chain(&compiled).chain([&target.join("debug/app"), &xcode.join("Build/app")]) {
            assert!(!f.exists(), "gone: {}", f.display());
        }
    }

    #[test]
    fn a_real_crate_builds_again_without_the_network_after_the_clear() {
        let t = thread();
        let krate = t.place.root.join("src-tauri");
        write(&krate.join("Cargo.toml"), "[package]\nname = \"k\"\nversion = \"0.1.0\"\nedition = \"2021\"\n[workspace]\n");
        write(&krate.join("src/main.rs"), "fn main() { print!(\"{}\", include_str!(concat!(env!(\"OUT_DIR\"), \"/got\"))); }");
        // It downloads something into its own folder, once.
        write(&krate.join("build.rs"), "fn main() { let got = std::path::Path::new(&std::env::var(\"OUT_DIR\").unwrap()).join(\"got\"); if !got.exists() { assert!(!std::path::Path::new(\"offline\").exists()); std::fs::write(got, \"downloaded\").unwrap(); } }");
        let build = || Command::new(env!("CARGO")).args(["build", "--offline", "-q", "--target-dir", "target"]).current_dir(&krate).env_remove("CARGO_TARGET_DIR").output().unwrap();
        let out = build();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        write(&krate.join("offline"), "");
        let app = krate.join("target/debug/k");
        assert!(app.exists() && freed(&t.clear()) && !app.exists());
        let out = build();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert_eq!(Command::new(&app).output().unwrap().stdout, b"downloaded");
    }

    #[test]
    fn a_folder_with_a_repository_somewhere_inside_it_stays() {
        let t = thread();
        let target = cargo_target(&t.place.root.join("src-tauri"));
        let clone = target.join("debug/deps/tool");
        std::fs::create_dir_all(&clone).unwrap();
        git(&clone, &["init"]);
        write(&clone.join("work.txt"), "mine");
        assert_eq!(t.clear(), Cleared::Nothing);
        std::fs::remove_dir_all(&clone).unwrap();
        git(target.parent().unwrap(), &["init", "--bare", "target/debug/deps/tool"]);
        assert_eq!(t.clear(), Cleared::Nothing);
        assert!(target.join("debug/app").exists());
    }

    #[test]
    fn a_build_that_starts_while_the_thread_is_being_held_keeps_its_folder() {
        let t = thread();
        let target = cargo_target(&t.place.root.join("src-tauri"));
        let building = std::cell::Cell::new(false);
        let open = || Some(if building.get() { format!("p1\nn/dev/null\nn{}/debug/app\n", target.display()) } else { "p1\nn/dev/null\n".into() });
        // The hold waited, and meanwhile somebody ran `cargo build`.
        let hold = |run: &mut dyn FnMut()| {
            building.set(true);
            run();
            true
        };
        assert_eq!(t.clear_with(&open, &hold), Cleared::Busy);
        assert!(target.join("debug/app").exists());
    }

    #[test]
    fn a_worktree_inside_a_build_folder_keeps_it() {
        let t = thread();
        let target = cargo_target(&t.place.root.join("src-tauri"));
        let nested = target.join("nested");
        git(&t.w.repo, &["worktree", "add", "-b", "nested", nested.to_str().unwrap()]);
        assert_eq!(t.clear(), Cleared::Nothing);
        assert!(nested.join("a.txt").exists());
        // git can't list them: whether there is one isn't known.
        git(&t.w.repo, &["worktree", "remove", "--force", nested.to_str().unwrap()]);
        let env = Env { path_env: Some(no_list(&t.w.env.home)), ..Env::for_threads(t.w.env.home.clone(), None, vec![]) };
        assert_eq!(clear(&env, &t.place, &Rest { made_in: &t.made_in, lsof: &quiet, hold: &asleep }), Cleared::Busy);
        assert!(target.join("debug/app").exists());
    }

    #[test]
    fn a_folder_swapped_after_it_was_looked_at_is_not_moved() {
        let t = thread();
        let target = cargo_target(&t.place.root.join("src-tauri"));
        let hold = |run: &mut dyn FnMut()| {
            std::fs::rename(&target, target.with_file_name("old")).unwrap();
            write(&target.join("precious.txt"), "mine");
            run();
            true
        };
        assert_eq!(t.clear_with(&quiet, &hold), Cleared::Busy);
        assert!(target.join("precious.txt").exists());
    }

    #[test]
    fn what_an_earlier_lantern_left_behind_is_finished_but_never_through_a_link() {
        let t = thread();
        let finish = || left_behind(&t.made_in).into_iter().map(Aside::delete).count();
        write(&t.made_in.join(".clearing/1-0/debug/app"), "x");
        // This one is at it now.
        let ours = t.made_in.join(format!(".clearing/{}-7/debug/app", this_lantern()));
        write(&ours, "x");
        assert_eq!(finish(), 1);
        assert!(!t.made_in.join(".clearing/1-0").exists() && ours.exists());
        std::fs::remove_dir_all(t.made_in.join(CLEARING)).unwrap();
        let precious = t.w.env.home.join("dev/precious");
        write(&precious.join("1-0/file"), "mine");
        std::os::unix::fs::symlink(&precious, t.made_in.join(CLEARING)).unwrap();
        assert_eq!(finish(), 0);
        let target = cargo_target(&t.place.root.join("src-tauri"));
        assert_eq!(t.clear(), Cleared::Busy);
        assert!(precious.join("1-0/file").exists() && target.join("debug/app").exists());
    }

    #[test]
    fn only_what_was_really_deleted_counts() {
        let made_in = tempfile::tempdir().unwrap();
        let aside = |name: &str| {
            let dir = made_in.path().join(CLEARING).join(name);
            write(&dir.join("0/deep/a"), &"x".repeat(100_000));
            Aside { bytes: scan::usage(&dir, &Default::default()).bytes, dir }
        };
        // Folders nothing may be written to, as some tools make them, and a locked file: Lantern's to undo by now.
        let shut = aside("1-0");
        std::fs::set_permissions(shut.dir.join("0/deep"), std::fs::Permissions::from_mode(0o500)).unwrap();
        assert!(Command::new("/usr/bin/chflags").arg("uchg").arg(shut.dir.join("0/deep/a")).status().unwrap().success());
        let bytes = shut.bytes;
        assert_eq!(shut.delete(), (bytes, None));
        // One that stays whatever is tried, here because its own parent is shut: nothing is said to be freed that wasn't.
        let stuck = aside("1-1");
        let (dir, parent) = (stuck.dir.clone(), stuck.dir.parent().unwrap().to_path_buf());
        std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o500)).unwrap();
        let (freed, left) = stuck.delete();
        std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o700)).unwrap();
        let left = left.unwrap();
        assert_eq!((left.dir.clone(), freed + left.bytes), (dir.clone(), bytes));
        assert_eq!(left.delete().1, None);
        assert!(!dir.exists());
    }

    #[test]
    fn a_folder_lsof_would_write_in_its_own_way_cant_be_told() {
        let open = "p1\nn/dev/null\n";
        assert_eq!(in_use(&[Path::new("/Users/x/José")], open), Some(false));
        assert_eq!(in_use(&[Path::new("/Users/x/a\\b")], open), None);
        assert_eq!(in_use(&[Path::new("/Users/x/a\tb")], open), None);
    }
}
