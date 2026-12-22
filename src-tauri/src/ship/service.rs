//! The Ship service: what a window or a phone talks to. It reads a project's card (the recipe, the state against it, what can be
//! done now), keeps which recipes the user trusted, and starts, follows and stops a run.
//!
//! What can be asked is small on purpose. A request names a folder, one of four actions (ship, publish, install, roll back), which
//! release a ship is for (both, the Mac, the phone), and a `token`: the Mac's own description of what it showed the person (the
//! recipe's hash, the commit, the version, the build number). A request whose token is not what the Mac works out again at that
//! moment is refused, so a confirm given for one proposal can never start another. A request never carries a command: the commands
//! come from the recipe the user trusted, and the values in them from the Mac's own reading of git and GitHub.

use super::lock::{self, Holder};
use super::recipe::{self, Planned, Recipe, Step, Values, Which};
use super::rules::Needs;
use super::run::{self, Job, RunState, RunView};
use super::status::{self, DraftState, Probe, Status};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::watch;

/// How long a read of git and GitHub is kept for the next card read (the phone asks every few seconds). A run moving, trusting a
/// recipe or dismissing a card throws it away.
const CACHE_TTL: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Ship(Which),
    Publish,
    Install,
    Rollback,
}

impl Action {
    /// What a window or a phone says; anything else is refused.
    pub fn parse(action: &str, which: Option<&str>) -> Option<Action> {
        match (action, which) {
            ("ship", Some(w)) => Which::parse(w).map(Action::Ship),
            ("publish", None) => Some(Action::Publish),
            ("install", None) => Some(Action::Install),
            ("rollback", None) => Some(Action::Rollback),
            _ => None,
        }
    }
    pub fn word(self) -> &'static str {
        match self {
            Action::Ship(_) => "ship",
            Action::Publish => "publish",
            Action::Install => "install",
            Action::Rollback => "rollback",
        }
    }
    /// What the lock says while this runs.
    pub fn doing(self) -> &'static str {
        match self {
            Action::Ship(_) => "shipping",
            Action::Publish => "publishing",
            Action::Install => "installing",
            Action::Rollback => "rolling back",
        }
    }
    pub fn which(self) -> Option<Which> {
        match self {
            Action::Ship(w) => Some(w),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CommandInfo {
    pub id: String,
    pub label: String,
    /// "release", "publish", "install" or "rollback".
    pub group: &'static str,
    pub track: Option<&'static str>,
    /// The command as it is written in the recipe, `{values}` not yet filled.
    pub command: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecipeCard {
    pub title: String,
    pub hash: String,
    pub trusted: bool,
    pub commands: Vec<CommandInfo>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProposedStep {
    pub label: String,
    /// The exact command, with its values filled in.
    pub command: String,
}

/// Something the Mac offers to do now, and the token a request must carry to be taken as the person agreeing to exactly this.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub action: &'static str,
    pub which: Option<&'static str>,
    pub token: String,
    pub version: Option<String>,
    pub build: Option<u32>,
    pub steps: Vec<ProposedStep>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunCard {
    pub action: &'static str,
    pub which: Option<&'static str>,
    pub version: Option<String>,
    pub build: Option<u32>,
    /// Seconds since 1970.
    pub started: u64,
    pub view: RunView,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub version: String,
    /// A build made from source, not one CI built: its version is the repository's at that time, so it says nothing about what is shipped.
    pub dev: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub recipe: Option<RecipeCard>,
    pub recipe_error: Option<String>,
    pub status: Option<Status>,
    pub installed: Installed,
    /// Another release holds the lock (a run of this app in another window, a chat running the scripts): why a new run is refused.
    pub busy: Option<String>,
    pub run: Option<RunCard>,
    pub ship: Vec<Proposal>,
    pub recommended: Option<&'static str>,
    pub publish: Option<Proposal>,
    pub install: Option<Proposal>,
    pub rollback: Option<Proposal>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn quote(arg: &str) -> String {
    if !arg.is_empty() && arg.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-./:=@+,{}".contains(&b)) {
        arg.to_string()
    } else {
        format!("'{}'", arg.replace('\'', "'\\''"))
    }
}

fn shown(command: &[String]) -> String {
    command.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" ")
}

fn track_word(t: Option<recipe::Track>) -> Option<&'static str> {
    t.map(|t| match t {
        recipe::Track::Mac => "mac",
        recipe::Track::Phone => "phone",
    })
}

pub fn commands_of(recipe: &Recipe) -> Vec<CommandInfo> {
    let info = |s: &Step, group: &'static str| CommandInfo { id: s.id.clone(), label: s.label.clone(), group, track: track_word(s.track), command: shown(&s.command) };
    let mut out: Vec<CommandInfo> = recipe.steps.iter().map(|s| info(s, "release")).collect();
    // The phone's `latest` command runs on every trusted card read, so it is read before it is trusted like the rest.
    if let Some(latest) = recipe.phone.as_ref().and_then(|p| p.latest.as_ref()) {
        out.push(CommandInfo { id: "phone-latest".into(), label: "Ask TestFlight for the newest build".into(), group: "release", track: Some("phone"), command: shown(latest) });
    }
    out.extend(recipe.publish.iter().map(|s| info(s, "publish")));
    out.extend(recipe.install.iter().map(|s| info(s, "install")));
    if let Some(r) = &recipe.rollback {
        out.push(info(&r.mark, "rollback"));
        out.extend(r.restore.iter().map(|s| info(s, "rollback")));
    }
    out
}

fn token_of(key: &str, recipe: &Recipe, action: Action, v: &Values) -> String {
    let text = format!(
        "{key}\n{}\n{}\n{}\n{}\n{}\n{}\n{}",
        recipe.hash,
        action.word(),
        action.which().map_or("", Which::word),
        v.version.as_deref().unwrap_or(""),
        v.sha.as_deref().unwrap_or(""),
        v.build.map_or(String::new(), |b| b.to_string()),
        v.prev.as_deref().unwrap_or("")
    );
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// The steps an action runs, with their values filled in.
fn steps_for(recipe: &Recipe, action: Action, v: &Values) -> Result<Vec<Planned>, String> {
    match action {
        Action::Ship(which) => recipe::plan(recipe, which, v),
        Action::Publish => recipe.publish.as_ref().map(|s| recipe::plan_step(s, v).map(|p| vec![p])).unwrap_or_else(|| Err("This recipe has no publish step.".into())),
        Action::Install => {
            if recipe.install.is_empty() {
                return Err("This recipe has no install steps.".into());
            }
            recipe.install.iter().map(|s| recipe::plan_step(s, v)).collect()
        }
        Action::Rollback => {
            let r = recipe.rollback.as_ref().ok_or("This recipe has no rollback.")?;
            std::iter::once(&r.mark).chain(r.restore.iter()).map(|s| recipe::plan_step(s, v)).collect()
        }
    }
}

/// The values an action's commands are filled with, worked out from the state just read. None when the action isn't possible now.
fn values_for(action: Action, status: &Status) -> Values {
    match action {
        Action::Ship(which) => Values { version: which.has(recipe::Track::Mac).then(|| status.next_version.clone()).flatten(), sha: status.head.clone(), build: which.has(recipe::Track::Phone).then_some(status.next_build).flatten(), prev: None },
        Action::Publish => Values { version: status.next_version.clone(), sha: status.head.clone(), build: None, prev: None },
        Action::Install => Values { version: status.published.clone(), ..Values::default() },
        Action::Rollback => Values { version: status.published.clone(), prev: status.previous.clone(), ..Values::default() },
    }
}

fn proposal(key: &str, recipe: &Recipe, status: &Status, installed: &Installed, action: Action) -> Option<Proposal> {
    let v = values_for(action, status);
    match action {
        Action::Ship(which) => {
            if status.changes.is_empty() || status.head.is_none() {
                return None;
            }
            if which.has(recipe::Track::Mac) && (recipe.mac.is_none() || v.version.is_none()) || which.has(recipe::Track::Phone) && (recipe.phone.is_none() || v.build.is_none()) {
                return None;
            }
        }
        Action::Publish => {
            recipe.publish.as_ref()?;
            if status.draft.state != DraftState::Ready || v.version.is_none() || v.sha.is_none() {
                return None;
            }
        }
        Action::Install => {
            if installed.dev || recipe.install.is_empty() || v.version.is_none() || v.version.as_deref() == Some(installed.version.as_str()) {
                return None;
            }
        }
        Action::Rollback => {
            if installed.dev || recipe.rollback.is_none() || v.version.is_none() || v.prev.is_none() {
                return None;
            }
        }
    }
    let planned = steps_for(recipe, action, &v).ok()?;
    if planned.is_empty() {
        return None;
    }
    Some(Proposal {
        action: action.word(),
        which: action.which().map(|w| match w {
            Which::Both => "both",
            Which::Mac => "mac",
            Which::Phone => "phone",
        }),
        token: token_of(key, recipe, action, &v),
        version: v.version.clone(),
        build: v.build,
        steps: planned.iter().map(|p| ProposedStep { label: p.label.clone(), command: shown(&p.argv) }).collect(),
    })
}

fn recommended(needs: Needs) -> Option<&'static str> {
    match (needs.mac, needs.phone) {
        (true, true) => Some("both"),
        (true, false) => Some("mac"),
        (false, true) => Some("phone"),
        _ => None,
    }
}

struct Active {
    action: Action,
    version: Option<String>,
    build: Option<u32>,
    started: u64,
    view: RunView,
    stop: Option<watch::Sender<bool>>,
}

#[derive(Default)]
struct Inner {
    trusted: BTreeMap<String, Vec<String>>,
    runs: HashMap<String, Active>,
}

type Listener = Arc<dyn Fn() + Send + Sync>;
type OnChange = Arc<Mutex<Vec<(String, Listener)>>>;

/// What one read of git and GitHub found, kept briefly: the status, and why a run is refused from this folder (if it is).
type Read = (Status, Option<String>);

pub struct Service {
    inner: Arc<Mutex<Inner>>,
    cache: Mutex<HashMap<String, (Instant, Read)>>,
    cache_ttl: Duration,
    trust_file: Option<PathBuf>,
    probe: Arc<dyn Probe>,
    on_change: OnChange,
}

impl Service {
    pub fn load(trust_file: Option<PathBuf>, probe: Arc<dyn Probe>) -> Service {
        let trusted = trust_file.as_ref().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        Service { inner: Arc::new(Mutex::new(Inner { trusted, runs: HashMap::new() })), cache: Mutex::new(HashMap::new()), cache_ttl: CACHE_TTL, trust_file, probe, on_change: Arc::new(Mutex::new(Vec::new())) }
    }

    /// Calls `f` whenever a card or a run moves. A listener is kept under its name: setting the same name again (Remote control
    /// turned off and on) replaces it rather than adding another.
    pub fn set_listener(&self, name: &str, f: impl Fn() + Send + Sync + 'static) {
        let mut all = self.on_change.lock().unwrap();
        all.retain(|(n, _)| n != name);
        all.push((name.to_string(), Arc::new(f)));
    }

    fn changed(&self) {
        let all: Vec<Listener> = self.on_change.lock().unwrap().iter().map(|(_, f)| f.clone()).collect();
        for f in all {
            f();
        }
    }

    fn save(&self, inner: &Inner) {
        let Some(path) = &self.trust_file else { return };
        if let Ok(text) = serde_json::to_string_pretty(&inner.trusted) {
            let tmp = path.with_extension("tmp");
            if std::fs::write(&tmp, text).is_ok() {
                let _ = std::fs::rename(&tmp, path);
            }
        }
    }

    pub fn is_trusted(&self, key: &str, hash: &str) -> bool {
        !hash.is_empty() && self.inner.lock().unwrap().trusted.get(key).is_some_and(|h| h.iter().any(|x| x == hash))
    }

    /// Trusts the recipe as the user saw it (the hash they were shown): refused if the file has changed since.
    pub fn trust(&self, key: &str, folder: &Path, hash: &str) -> Result<(), String> {
        let recipe = recipe::load(folder)?.ok_or("There is no recipe in this project.")?;
        if recipe.hash != hash {
            return Err("The recipe changed since you read it. Look at it again.".into());
        }
        let mut inner = self.inner.lock().unwrap();
        // Only the recipe the person just read is trusted. An older one that was trusted before is not kept: putting a file back to
        // what it was is a change too, and the commands are read again.
        inner.trusted.insert(key.to_string(), vec![hash.to_string()]);
        self.save(&inner);
        drop(inner);
        self.forget_reads(key);
        self.changed();
        Ok(())
    }

    fn lock_path(&self, folder: &Path) -> Option<PathBuf> {
        lock::path_for(folder)
    }

    /// The whole card for a project. Reads git and GitHub, so it is slow (seconds): call it off the main thread.
    pub fn card(&self, folder: &Path, key: &str, installed: Installed) -> Card {
        self.card_with(folder, key, installed, false)
    }

    /// `fresh`: read git and GitHub again now, not what a read in the last half minute found.
    pub fn card_with(&self, folder: &Path, key: &str, installed: Installed, fresh: bool) -> Card {
        let mut card = Card { recipe: None, recipe_error: None, status: None, installed: installed.clone(), busy: None, run: self.run_card(key), ship: vec![], recommended: None, publish: None, install: None, rollback: None };
        let recipe = match recipe::load(folder) {
            Ok(Some(r)) => r,
            Ok(None) => return card,
            Err(e) => {
                card.recipe_error = Some(e);
                return card;
            }
        };
        let trusted = self.is_trusted(key, &recipe.hash);
        card.recipe = Some(RecipeCard { title: recipe.title.clone(), hash: recipe.hash.clone(), trusted, commands: commands_of(&recipe) });
        card.busy = self.lock_path(folder).and_then(|p| lock::read(&p)).filter(|h: &Holder| !lock::stale(h)).filter(|h| !self.holds(key, h)).map(|h| lock::words(&h));
        let (mut status, scripts) = self.read(folder, key, &recipe, trusted, fresh);
        if let Some(why) = &scripts {
            status.problems.push(why.clone());
        }
        // Nothing is offered from a folder whose scripts aren't what main has: a confirm would run them.
        if trusted && scripts.is_none() {
            card.ship = [Which::Both, Which::Mac, Which::Phone].into_iter().filter_map(|w| proposal(key, &recipe, &status, &installed, Action::Ship(w))).collect();
            card.recommended = recommended(status.needs).filter(|w| card.ship.iter().any(|p| p.which == Some(*w)));
            card.publish = proposal(key, &recipe, &status, &installed, Action::Publish);
            card.install = proposal(key, &recipe, &status, &installed, Action::Install);
            card.rollback = proposal(key, &recipe, &status, &installed, Action::Rollback);
        }
        card.status = Some(status);
        card
    }

    fn read(&self, folder: &Path, key: &str, recipe: &Recipe, trusted: bool, fresh: bool) -> Read {
        let cache_key = format!("{key}\n{}\n{trusted}", recipe.hash);
        if !fresh {
            if let Some((at, read)) = self.cache.lock().unwrap().get(&cache_key) {
                if at.elapsed() < self.cache_ttl {
                    return read.clone();
                }
            }
        }
        let (status, scripts) = status::gather_checked(self.probe.as_ref(), folder, recipe, trusted);
        self.cache.lock().unwrap().insert(cache_key, (Instant::now(), (status.clone(), scripts.clone())));
        (status, scripts)
    }

    /// Throws away what was read for a project: its numbers and its draft are about to be different.
    fn forget_reads(&self, key: &str) {
        let prefix = format!("{key}\n");
        self.cache.lock().unwrap().retain(|k, _| !k.starts_with(&prefix));
    }

    fn holds(&self, key: &str, holder: &Holder) -> bool {
        let inner = self.inner.lock().unwrap();
        inner.runs.get(key).is_some_and(|a| a.view.state == RunState::Running) && holder.pid == std::process::id()
    }

    pub fn run_card(&self, key: &str) -> Option<RunCard> {
        let inner = self.inner.lock().unwrap();
        inner.runs.get(key).map(|a| RunCard { action: a.action.word(), which: a.action.which().map(|w| w.word()), version: a.version.clone(), build: a.build, started: a.started, view: a.view.clone() })
    }

    /// Forgets a finished run (its card is dismissed). A run that is still going stays.
    pub fn dismiss(&self, key: &str) {
        let mut inner = self.inner.lock().unwrap();
        if inner.runs.get(key).is_some_and(|a| a.view.state != RunState::Running) {
            inner.runs.remove(key);
        }
        drop(inner);
        self.forget_reads(key);
        self.changed();
    }

    pub fn stop(&self, key: &str) -> bool {
        let inner = self.inner.lock().unwrap();
        match inner.runs.get(key).filter(|a| a.view.state == RunState::Running).and_then(|a| a.stop.as_ref()) {
            Some(tx) => tx.send(true).is_ok(),
            None => false,
        }
    }

    /// Starts an action. Everything is worked out again here, from the recipe and a fresh reading of git and GitHub: the request
    /// only says which action and carries the token of what the person was shown. Returns once the run is under way.
    pub fn start(self: &Arc<Self>, folder: &Path, key: &str, action: Action, token: &str, installed: &Installed, path_env: String) -> Result<(), String> {
        if path_env.trim().is_empty() {
            return Err("Lantern couldn't read your shell's PATH, so it can't run a release. Try again in a moment.".into());
        }
        if !path_is_safe(&path_env) {
            return Err("Your shell's PATH has an empty or relative folder in it (which means the current folder, where a project's own file could stand in for a tool), so Lantern won't run a release with it.".into());
        }
        let recipe = recipe::load(folder)?.ok_or("There is no recipe in this project.")?;
        if !self.is_trusted(key, &recipe.hash) {
            return Err("You haven't trusted this recipe yet. Read its commands and trust it first.".into());
        }
        if self.inner.lock().unwrap().runs.get(key).is_some_and(|a| a.view.state == RunState::Running) {
            return Err("A release is already running in this project.".into());
        }
        let lock_path = self.lock_path(folder).ok_or("This project isn't a git repository.")?;
        // Refused up front, before anything is read: another release (a script run by hand, another window) holds the lock.
        let guard = lock::acquire(&lock_path, &format!("{} {}", action.doing(), recipe.title), std::process::id()).map_err(|h| lock::words(&h))?;
        // The scripts this run executes are the ones the person trusted: main's, with nothing changed in them. Checked before anything
        // of the recipe is run (the phone's `latest` too: gather skips it when they aren't), and again before each step, against the
        // commit confirmed (a script that fetches moves origin/main).
        let (status, scripts) = status::gather_checked(self.probe.as_ref(), folder, &recipe, true);
        if let Some(why) = scripts {
            return Err(why);
        }
        let confirmed = status.head.clone().unwrap_or_else(|| recipe.base.clone());
        let proposed = proposal(key, &recipe, &status, installed, action).ok_or("That isn't possible right now. Look at the card again.")?;
        if proposed.token != token {
            return Err("What you confirmed isn't what the Mac would run now (a new commit, version or build number). Look at the card again.".into());
        }
        let values = values_for(action, &status);
        let steps = steps_for(&recipe, action, &values)?;
        let (tx, rx) = watch::channel(false);
        let view = run::initial_view(&steps);
        self.inner.lock().unwrap().runs.insert(key.to_string(), Active { action, version: values.version.clone(), build: values.build, started: now(), view, stop: Some(tx) });
        let before: run::Before = {
            let (probe, folder, recipe) = (self.probe.clone(), folder.to_path_buf(), recipe.clone());
            Arc::new(move || status::scripts_problem(probe.as_ref(), &folder, &recipe, &confirmed).map_or(Ok(()), Err))
        };
        let job = Job { folder: folder.to_path_buf(), steps, path_env, before: Some(before) };
        self.forget_reads(key);
        let me = self.clone();
        let key = key.to_string();
        tokio::spawn(async move {
            let on = me.clone();
            let k = key.clone();
            let final_view = run::execute(job, guard, rx, move |v| {
                if let Some(a) = on.inner.lock().unwrap().runs.get_mut(&k) {
                    a.view = v.clone();
                }
                on.forget_reads(&k);
                on.changed();
            })
            .await;
            if let Some(a) = me.inner.lock().unwrap().runs.get_mut(&key) {
                a.view = final_view;
                a.stop = None;
            }
            me.forget_reads(&key);
            me.changed();
        });
        self.changed();
        Ok(())
    }
}

/// Whether a PATH can be run a release with: every folder in it is a full path. An empty entry, ".", or a relative one stands for the
/// current folder (the project's own), where a file of that project could take the place of `git` or `node`.
pub fn path_is_safe(path: &str) -> bool {
    !path.trim().is_empty() && path.split(':').all(|e| e.starts_with('/') && !e.split('/').any(|p| p == "." || p == ".."))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;
    use std::time::Duration;

    const SHA: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    struct Script {
        // (program-and-args prefix, answer); first match wins; later `set` calls go first.
        answers: StdMutex<Vec<(String, Result<String, String>)>>,
        asked: StdMutex<Vec<String>>,
    }
    impl Script {
        fn set(&self, prefix: &str, answer: Result<String, String>) {
            self.answers.lock().unwrap().insert(0, (prefix.into(), answer));
        }
    }
    impl Probe for Script {
        fn run(&self, _f: &Path, program: &str, args: &[&str], _t: Duration) -> Result<String, String> {
            let line = format!("{program} {}", args.join(" "));
            self.asked.lock().unwrap().push(line.clone());
            self.answers.lock().unwrap().iter().find(|(k, _)| line.starts_with(k.as_str())).map(|(_, v)| v.clone()).unwrap_or_else(|| Err(format!("not scripted: {line}")))
        }
    }

    fn probe() -> Arc<Script> {
        let s = Script { answers: StdMutex::new(Vec::new()), asked: StdMutex::new(Vec::new()) };
        s.set("gh run list", Ok("[]".into()));
        s.set("git log --reverse", Ok(format!("\u{1e}{SHA}\u{1f}feat: the Ship card\n\nsrc/a.ts\n\u{1e}{SHA}\u{1f}fix: the phone\n\napple/a.swift\n")));
        s.set("gh api repos/acme/app/releases", Ok(r#"[{"tag_name":"v0.1.190","draft":false,"prerelease":false},{"tag_name":"v0.1.189","draft":false,"prerelease":false}]"#.into()));
        s.set("git tag --list", Ok("v0.1.189\nv0.1.190\nbuild-142\n".into()));
        s.set("git ls-remote --tags origin", Ok("1111111111111111111111111111111111111111\trefs/tags/v0.1.189\n2222222222222222222222222222222222222222\trefs/tags/v0.1.190\n".into()));
        s.set("git rev-parse origin/main", Ok(format!("{SHA}\n")));
        s.set("git fetch", Ok(String::new()));
        s.set("git diff --name-only", Ok(String::new()));
        s.set("git status --porcelain", Ok(String::new()));
        s.set("git ls-files", Ok(String::new()));
        Arc::new(s)
    }

    /// A project folder (a real git repository, so the lock has a place) whose recipe runs fake scripts that log what they were given.
    fn project(recipe_extra: &str) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let git = |args: &[&str]| assert!(std::process::Command::new("git").arg("-C").arg(&root).args(args).output().unwrap().status.success());
        git(&["init", "-q"]);
        std::fs::create_dir_all(root.join(".lantern")).unwrap();
        std::fs::create_dir_all(root.join("fake")).unwrap();
        for (name, body) in [("draft.sh", "echo \"draft $1 $2\" >> ../ran.log"), ("upload.sh", "echo \"upload $1\" >> ../ran.log"), ("process.sh", "echo \"process $1\" >> ../ran.log"), ("publish.sh", "echo \"publish $1 $2\" >> ../ran.log"), ("fail.sh", "echo boom; exit 4")] {
            std::fs::write(root.join("fake").join(name), format!("#!/bin/bash\ncd \"$(dirname \"$0\")\"\n{body}\n")).unwrap();
        }
        let recipe = format!(
            r#"{{"title":"App","repo":"acme/app","workflow":"release.yml",
              "mac":{{"tagPrefix":"v","paths":["src/"]}},"phone":{{"tagPrefix":"build-","paths":["apple/"]}},
              "steps":[
                {{"id":"draft","track":"mac","label":"Draft {{version}}","command":["bash","fake/draft.sh","{{version}}","{{sha}}"]}},
                {{"id":"upload","track":"phone","label":"Upload {{build}}","command":["bash","fake/upload.sh","{{build}}"]}},
                {{"id":"process","track":"phone","label":"Process {{build}}","command":["bash","fake/process.sh","{{build}}"]}}],
              "publish":{{"id":"publish","label":"Publish {{version}}","command":["bash","fake/publish.sh","{{version}}","{{sha}}"]}}
              {recipe_extra}}}"#
        );
        std::fs::write(root.join(".lantern/ship.json"), recipe).unwrap();
        (dir, root)
    }

    /// A service that reads git and GitHub on every card (no kept read), so a test sees each change it makes to the script.
    fn service(p: Arc<Script>, dir: &Path) -> Arc<Service> {
        let mut svc = Service::load(Some(dir.join("trust.json")), p);
        svc.cache_ttl = Duration::ZERO;
        Arc::new(svc)
    }
    fn installed(v: &str) -> Installed {
        Installed { version: v.into(), dev: false }
    }
    const PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin";

    async fn finished(svc: &Service, key: &str) -> RunCard {
        for _ in 0..200 {
            if let Some(r) = svc.run_card(key).filter(|r| r.view.state != RunState::Running) {
                return r;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("the run did not finish");
    }

    #[test]
    fn a_recipe_must_be_trusted_before_anything_is_offered_and_the_card_shows_its_commands() {
        let (dir, root) = project("");
        let svc = service(probe(), dir.path());
        let card = svc.card(&root, "k", installed("0.1.190"));
        let recipe = card.recipe.clone().unwrap();
        assert!(!recipe.trusted && card.ship.is_empty() && card.publish.is_none());
        assert_eq!(recipe.commands[0].command, "bash fake/draft.sh {version} {sha}", "the commands are shown as written");
        svc.trust("k", &root, &recipe.hash).unwrap();
        let card = svc.card(&root, "k", installed("0.1.190"));
        assert!(card.recipe.unwrap().trusted);
        assert_eq!(card.ship.len(), 3);
        assert_eq!(card.recommended, Some("both"));
        // Trusting survives a restart of the app.
        assert!(Service::load(Some(dir.path().join("trust.json")), probe()).is_trusted("k", &svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash));
    }

    #[test]
    fn trusting_a_recipe_that_has_changed_since_it_was_read_is_refused() {
        let (dir, root) = project("");
        let svc = service(probe(), dir.path());
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        let path = root.join(".lantern/ship.json");
        std::fs::write(&path, std::fs::read_to_string(&path).unwrap().replace("Draft {version}", "Draft  {version}")).unwrap();
        assert!(svc.trust("k", &root, &hash).unwrap_err().contains("changed"));
        assert!(!svc.is_trusted("k", &hash));
    }

    #[test]
    fn what_is_offered_follows_what_changed_and_the_proposal_shows_the_commands_with_their_values() {
        let (dir, root) = project("");
        let svc = service(probe(), dir.path());
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        svc.trust("k", &root, &hash).unwrap();
        let card = svc.card(&root, "k", installed("0.1.190"));
        let both = card.ship.iter().find(|p| p.which == Some("both")).unwrap();
        assert_eq!((both.version.as_deref(), both.build), (Some("0.1.191"), Some(143)));
        assert_eq!(both.steps.iter().map(|s| s.command.as_str()).collect::<Vec<_>>(), [format!("bash fake/draft.sh 0.1.191 {SHA}").as_str(), "bash fake/upload.sh 143", "bash fake/process.sh 143"]);
        let phone = card.ship.iter().find(|p| p.which == Some("phone")).unwrap();
        assert_eq!(phone.version, None, "a TestFlight-only run has no Mac version");
        assert_ne!(both.token, phone.token);
        // Nothing to publish, install or roll back yet: the draft isn't built.
        assert!(card.publish.is_none() && card.install.is_none());
    }

    #[test]
    fn a_dev_build_is_never_offered_an_install_or_a_rollback_and_the_newest_published_is_offered_to_a_real_one() {
        let (dir, root) = project(r#","install":[{"id":"stage","label":"Get {version}","command":["bash","fake/draft.sh","{version}","x"]}]"#);
        let svc = service(probe(), dir.path());
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        svc.trust("k", &root, &hash).unwrap();
        assert!(svc.card(&root, "k", installed("0.1.190")).install.is_none(), "already running the published version");
        let behind = svc.card(&root, "k", installed("0.1.189")).install.unwrap();
        assert_eq!(behind.version.as_deref(), Some("0.1.190"));
        assert!(svc.card(&root, "k", Installed { version: "0.1.189".into(), dev: true }).install.is_none());
    }

    #[tokio::test]
    async fn a_request_whose_token_is_not_what_the_mac_works_out_now_starts_nothing() {
        let (dir, root) = project("");
        let p = probe();
        let svc = service(p.clone(), dir.path());
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        // Untrusted: refused whatever the token.
        let token = "x".to_string();
        assert!(svc.start(&root, "k", Action::Ship(Which::Mac), &token, &installed("0.1.190"), PATH.into()).unwrap_err().contains("trust"));
        svc.trust("k", &root, &hash).unwrap();
        let shown = svc.card(&root, "k", installed("0.1.190")).ship.into_iter().find(|p| p.which == Some("mac")).unwrap();
        // Main moved on between the card and the confirm.
        p.set("git rev-parse origin/main", Ok(format!("{}\n", "c".repeat(40))));
        assert!(svc.start(&root, "k", Action::Ship(Which::Mac), &shown.token, &installed("0.1.190"), PATH.into()).unwrap_err().contains("isn't what the Mac would run"));
        // A token for another release is no good for this one either.
        p.set("git rev-parse origin/main", Ok(format!("{SHA}\n")));
        let phone = svc.card(&root, "k", installed("0.1.190")).ship.into_iter().find(|p| p.which == Some("phone")).unwrap();
        assert!(svc.start(&root, "k", Action::Ship(Which::Mac), &phone.token, &installed("0.1.190"), PATH.into()).is_err());
        // An empty PATH (the login shell couldn't be read) would mean the current directory: refused before anything is read.
        for empty in ["", "  "] {
            assert!(svc.start(&root, "k", Action::Ship(Which::Mac), &shown.token, &installed("0.1.190"), empty.into()).unwrap_err().contains("PATH"));
        }
        // So would an empty entry (`::`, or one at either end), a ".", or any folder that isn't a full path: all mean the project's own folder.
        for bad in ["/usr/bin::/bin", ":/usr/bin", "/usr/bin:", ".:/usr/bin", "/usr/bin:.", "bin:/usr/bin", "/usr/bin:./bin", "/usr/bin:/bin/../x", "/usr/bin: :/bin"] {
            assert!(!path_is_safe(bad), "{bad:?}");
            assert!(svc.start(&root, "k", Action::Ship(Which::Mac), &shown.token, &installed("0.1.190"), bad.into()).unwrap_err().contains("PATH"), "{bad:?}");
        }
        assert!(path_is_safe(PATH) && path_is_safe("/opt/homebrew/bin:/Users/a b/.nvm/versions/node/v24.0.0/bin"));
        assert!(!root.join("ran.log").exists(), "nothing ran");
        assert!(svc.run_card("k").is_none());
        assert!(lock::read(&lock::path_for(&root).unwrap()).is_none(), "a refused start leaves no lock behind");
    }

    #[tokio::test]
    async fn a_folder_whose_scripts_are_not_what_main_has_offers_nothing_and_starts_nothing() {
        let (dir, root) = project("");
        let p = probe();
        let svc = service(p.clone(), dir.path());
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        svc.trust("k", &root, &hash).unwrap();
        let shown = svc.card(&root, "k", installed("0.1.190")).ship.into_iter().find(|p| p.which == Some("mac")).unwrap();
        for (what, answer) in [("git diff --name-only", "fake/draft.sh\n"), ("git status --porcelain", "?? fake/new.sh\n")] {
            p.set(what, Ok(answer.into()));
            let card = svc.card(&root, "k", installed("0.1.190"));
            assert!(card.ship.is_empty() && card.publish.is_none(), "{what}: nothing is offered");
            assert!(card.status.unwrap().problems.iter().any(|m| m.contains("release scripts")), "{what}: the card says why");
            // Even with a token that was right a moment ago, the Mac refuses to run what the person did not trust.
            let err = svc.start(&root, "k", Action::Ship(Which::Mac), &shown.token, &installed("0.1.190"), PATH.into()).unwrap_err();
            assert!(err.contains("release scripts"), "{err}");
            assert!(!root.join("ran.log").exists(), "{what}: nothing ran");
            assert!(lock::read(&lock::path_for(&root).unwrap()).is_none(), "{what}: no lock left behind");
            p.set(what, Ok(String::new()));
        }
        // Compared with the commit the person confirmed, not with whatever origin/main has become.
        svc.start(&root, "k", Action::Ship(Which::Mac), &shown.token, &installed("0.1.190"), PATH.into()).unwrap();
        let asked = p.asked.lock().unwrap().clone();
        assert!(asked.iter().any(|a| a == &format!("git diff --name-only {SHA} -- .lantern fake")), "{asked:?}");
        finished(&svc, "k").await;
    }

    #[tokio::test]
    async fn the_phones_latest_command_is_not_run_while_the_scripts_are_not_mains_not_on_a_read_and_not_on_a_start() {
        let (dir, root) = project("");
        let path = root.join(".lantern/ship.json");
        let with_latest = std::fs::read_to_string(&path).unwrap().replace(r#""paths":["apple/"]}"#, r#""paths":["apple/"],"latest":["bash","fake/latest.sh"]}"#);
        assert!(with_latest.contains("fake/latest.sh"));
        std::fs::write(&path, with_latest).unwrap();
        let p = probe();
        p.set("bash fake/latest.sh", Ok(String::new()));
        let svc = service(p.clone(), dir.path());
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        svc.trust("k", &root, &hash).unwrap();
        let ran_latest = |p: &Script| p.asked.lock().unwrap().iter().any(|a| a == "bash fake/latest.sh");
        // Clean scripts: it is asked, as a trusted recipe's command.
        svc.card(&root, "k", installed("0.1.190"));
        assert!(ran_latest(&p), "a clean folder reads TestFlight");
        p.asked.lock().unwrap().clear();
        // An edited script, and one added and not committed: neither is run, on a read or on a start.
        for (what, answer) in [("git diff --name-only", "fake/latest.sh\n"), ("git status --porcelain", "?? fake/latest.sh\n")] {
            p.set(what, Ok(answer.into()));
            let card = svc.card_with(&root, "k", installed("0.1.190"), true);
            assert!(card.status.unwrap().problems.iter().any(|m| m.contains("release scripts")), "{what}");
            let err = svc.start(&root, "k", Action::Ship(Which::Phone), "whatever", &installed("0.1.190"), PATH.into()).unwrap_err();
            assert!(err.contains("release scripts"), "{what}: {err}");
            assert!(!ran_latest(&p), "{what}: latest was run from a folder whose scripts aren't main's");
            p.set(what, Ok(String::new()));
        }
    }

    #[test]
    fn only_the_recipe_just_read_is_trusted_so_putting_an_old_one_back_asks_again() {
        let (dir, root) = project("");
        let svc = service(probe(), dir.path());
        let path = root.join(".lantern/ship.json");
        let original = std::fs::read_to_string(&path).unwrap();
        let first = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        svc.trust("k", &root, &first).unwrap();
        std::fs::write(&path, original.replace("Draft {version}", "Draft  {version}")).unwrap();
        let second = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        svc.trust("k", &root, &second).unwrap();
        assert!(svc.is_trusted("k", &second) && !svc.is_trusted("k", &first), "the older one is no longer trusted");
        std::fs::write(&path, &original).unwrap();
        let card = svc.card(&root, "k", installed("0.1.190"));
        assert!(!card.recipe.unwrap().trusted, "back to the first recipe: it has to be trusted again");
        assert!(card.ship.is_empty());
        // And it stays that way after a restart.
        assert!(!Service::load(Some(dir.path().join("trust.json")), probe()).is_trusted("k", &first));
    }

    #[test]
    fn the_phones_latest_command_is_listed_among_the_commands_the_person_trusts() {
        let recipe = recipe::parse(include_str!("../../../.lantern/ship.json")).unwrap();
        let latest = commands_of(&recipe).into_iter().find(|c| c.id == "phone-latest").expect("it runs on every card read, so it is shown");
        assert_eq!((latest.command.as_str(), latest.track, latest.group), ("bash scripts/release/testflight-latest.sh", Some("phone"), "release"));
    }

    #[test]
    fn what_was_read_from_git_and_github_is_kept_briefly_and_thrown_away_when_something_changes() {
        let (dir, root) = project("");
        let p = probe();
        let mut svc = Service::load(Some(dir.path().join("trust.json")), p.clone());
        svc.cache_ttl = Duration::from_secs(60);
        let svc = Arc::new(svc);
        let fetches = || p.asked.lock().unwrap().iter().filter(|a| a.starts_with("git fetch")).count();
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        assert_eq!(fetches(), 1);
        for _ in 0..5 {
            svc.card(&root, "k", installed("0.1.190"));
        }
        assert_eq!(fetches(), 1, "a phone asking every few seconds does not fetch every time");
        svc.card_with(&root, "k", installed("0.1.190"), true);
        assert_eq!(fetches(), 2, "asking for a fresh read reads again");
        svc.trust("k", &root, &hash).unwrap();
        assert!(!svc.card(&root, "k", installed("0.1.190")).ship.is_empty(), "trusting is seen at once");
        assert_eq!(fetches(), 3);
        svc.card(&root, "k", installed("0.1.190"));
        svc.dismiss("k");
        svc.card(&root, "k", installed("0.1.190"));
        assert_eq!(fetches(), 4, "dismissing a card reads again");
        // The live parts are never kept: another release taking the lock shows at once.
        let lock_path = lock::path_for(&root).unwrap();
        let _held = lock::acquire(&lock_path, "shipping elsewhere", std::process::id()).map_err(|h| lock::words(&h)).unwrap();
        assert!(svc.card(&root, "k", installed("0.1.190")).busy.is_some());
        assert_eq!(fetches(), 4);
    }

    #[tokio::test]
    async fn a_swap_that_was_started_and_left_running_is_over_for_the_card_so_it_offers_no_stop() {
        let (dir, root) = project(r#","install":[{"id":"stage","label":"Get {version}","command":["bash","fake/upload.sh","{version}"]},{"id":"swap","label":"Swap to {version}","command":["bash","fake/publish.sh","{version}","x"],"detached":true}]"#);
        let svc = service(probe(), dir.path());
        let hash = svc.card(&root, "k", installed("0.1.189")).recipe.unwrap().hash;
        svc.trust("k", &root, &hash).unwrap();
        let install = svc.card(&root, "k", installed("0.1.189")).install.unwrap();
        svc.start(&root, "k", Action::Install, &install.token, &installed("0.1.189"), PATH.into()).unwrap();
        let done = finished(&svc, "k").await;
        // The run is Done the moment the swap is handed off: the card shows no Stop (it shows one only while a run is running), and a
        // stop that is sent anyway finds nothing to stop, since the script is on its own and quits this app by itself.
        assert_eq!(done.view.state, RunState::Done);
        assert!(!svc.stop("k"));
        // The lock is the script's now, not the run's: nothing else starts in between.
        assert!(lock::read(&lock::path_for(&root).unwrap()).is_some());
    }

    #[test]
    fn only_four_actions_can_be_named_and_a_ship_names_one_of_three_releases() {
        assert_eq!(Action::parse("ship", Some("both")), Some(Action::Ship(Which::Both)));
        assert_eq!(Action::parse("publish", None), Some(Action::Publish));
        assert_eq!(Action::parse("install", None), Some(Action::Install));
        assert_eq!(Action::parse("rollback", None), Some(Action::Rollback));
        for (a, w) in [("ship", None), ("ship", Some("everything")), ("publish", Some("mac")), ("run", None), ("bash", None), ("", None), ("ship; rm -rf ~", Some("mac"))] {
            assert_eq!(Action::parse(a, w), None, "{a:?} {w:?}");
        }
    }

    /// The dry run: a whole release with a fake GitHub and fake scripts, every step and the lock refusing a second run. Run with
    /// `cargo test ship::service::tests::a_full_release_dry_run -- --nocapture` to see it.
    #[tokio::test]
    async fn a_full_release_dry_run_goes_step_by_step_and_the_lock_refuses_a_second_run() {
        let (dir, root) = project("");
        let p = probe();
        let svc = service(p.clone(), dir.path());
        let events = Arc::new(StdMutex::new(Vec::<String>::new()));
        let (e2, s2) = (events.clone(), svc.clone());
        let last = Arc::new(StdMutex::new(String::new()));
        svc.set_listener("test", move || {
            if let Some(r) = s2.run_card("k") {
                let line = r.view.steps.iter().map(|s| format!("{}={:?}", s.id, s.state)).collect::<Vec<_>>().join(" ");
                let line = format!("[{:?}] {line}", r.view.state);
                let mut last = last.lock().unwrap();
                if *last != line {
                    println!("dry run: {line}");
                    e2.lock().unwrap().push(line.clone());
                    *last = line;
                }
            }
        });
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        svc.trust("k", &root, &hash).unwrap();
        println!("dry run: card shows {} proposals, recommends both", svc.card(&root, "k", installed("0.1.190")).ship.len());
        let both = svc.card(&root, "k", installed("0.1.190")).ship.into_iter().find(|p| p.which == Some("both")).unwrap();
        for s in &both.steps {
            println!("dry run: will run   {}   ({})", s.command, s.label);
        }
        // The first run goes. A script is slow, so it is still holding the lock when the second is tried.
        std::fs::write(root.join("fake/upload.sh"), "#!/bin/bash\ncd \"$(dirname \"$0\")\"\nsleep 1\necho \"upload $1\" >> ../ran.log\n").unwrap();
        svc.start(&root, "k", Action::Ship(Which::Both), &both.token, &installed("0.1.190"), PATH.into()).unwrap();
        let second = svc.start(&root, "k", Action::Ship(Which::Both), &both.token, &installed("0.1.190"), PATH.into()).unwrap_err();
        println!("dry run: a second run is refused: {second}");
        assert!(second.contains("already running") || second.contains("Another release"));
        // A release started by a script, in another process, is refused by the lock too.
        let held = lock::acquire(&lock::path_for(&root).unwrap(), "x", 1).map_err(|h| lock::words(&h));
        println!("dry run: the lock file refuses a script too: {held:?}");
        assert!(held.is_err());
        let done = finished(&svc, "k").await;
        assert_eq!(done.view.state, RunState::Done, "{:?}", done.view);
        assert_eq!(std::fs::read_to_string(root.join("ran.log")).unwrap(), format!("draft 0.1.191 {SHA}\nupload 143\nprocess 143\n"));
        assert!(lock::read(&lock::path_for(&root).unwrap()).is_none(), "the lock is let go at the end");
        // CI's draft is built: now publishing is offered, and goes.
        let draft = format!(
            r#"{{"tag_name":"v0.1.191","draft":true,"prerelease":false,"target_commitish":"{SHA}","assets":[{{"name":"A_aarch64.dmg"}},{{"name":"B.app.tar.gz"}},{{"name":"B.app.tar.gz.sig"}},{{"name":"latest.json"}}]}}"#
        );
        p.set("gh api repos/acme/app/releases", Ok(format!(r#"[{draft},{{"tag_name":"v0.1.190","draft":false,"prerelease":false}},{{"tag_name":"v0.1.189","draft":false,"prerelease":false}}]"#)));
        p.set("gh run list", Ok(format!(r#"[{{"databaseId":9,"headSha":"{SHA}","status":"completed","conclusion":"success","url":"https://github.com/acme/app/actions/runs/9"}}]"#)));
        let publish = svc.card(&root, "k", installed("0.1.190")).publish.expect("publish is offered once the draft is ready");
        println!("dry run: publish offered: {}", publish.steps[0].command);
        svc.dismiss("k");
        svc.start(&root, "k", Action::Publish, &publish.token, &installed("0.1.190"), PATH.into()).unwrap();
        let done = finished(&svc, "k").await;
        assert_eq!(done.view.state, RunState::Done);
        assert!(std::fs::read_to_string(root.join("ran.log")).unwrap().ends_with(&format!("publish 0.1.191 {SHA}\n")));
        println!("dry run: published, {} events recorded", events.lock().unwrap().len());
    }

    #[tokio::test]
    async fn a_failed_step_shows_on_the_card_with_what_it_printed_and_the_lock_is_let_go() {
        let (dir, root) = project("");
        let svc = service(probe(), dir.path());
        std::fs::write(root.join("fake/upload.sh"), "#!/bin/bash\necho boom\nexit 4\n").unwrap();
        let hash = svc.card(&root, "k", installed("0.1.190")).recipe.unwrap().hash;
        svc.trust("k", &root, &hash).unwrap();
        let p = svc.card(&root, "k", installed("0.1.190")).ship.into_iter().find(|p| p.which == Some("phone")).unwrap();
        svc.start(&root, "k", Action::Ship(Which::Phone), &p.token, &installed("0.1.190"), PATH.into()).unwrap();
        let done = finished(&svc, "k").await;
        assert_eq!(done.view.state, RunState::Failed);
        assert_eq!(done.view.steps[0].tail, ["boom"]);
        assert!(done.view.error.unwrap().contains("exit 4"));
        assert!(lock::read(&lock::path_for(&root).unwrap()).is_none());
    }

    #[test]
    fn a_listener_kept_under_a_name_is_replaced_by_the_same_name_and_each_name_is_told() {
        let dir = tempfile::tempdir().unwrap();
        let svc = service(probe(), dir.path());
        let calls = Arc::new(StdMutex::new(Vec::<&'static str>::new()));
        for (name, mark) in [("window", "window-old"), ("phone", "phone"), ("window", "window-new")] {
            let calls = calls.clone();
            svc.set_listener(name, move || calls.lock().unwrap().push(mark));
        }
        svc.dismiss("nothing");
        let mut got = calls.lock().unwrap().clone();
        got.sort();
        assert_eq!(got, vec!["phone", "window-new"], "turning Remote control off and on does not tell a listener twice");
    }
}
