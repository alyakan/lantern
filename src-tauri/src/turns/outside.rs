//! The switch for jobs from outside Lantern: what it adds to the user's own files, and takes out again.
//!
//! Two kinds of file, and nothing else outside Lantern's folder: Claude Code's `~/.claude/settings.json` gets two hooks, and
//! the `.env` of each GitHub runner the user ticks gets one `BASH_ENV` line. All of them point at scripts in Lantern's folder
//! that do nothing while the switch is off, Lantern is closed, or the folder is gone. A runner that isn't ticked is never
//! written to, and switching off forgets the ticks.
//!
//! A file is never written out again from what was read: text is put into it, and that same text taken out later. So the
//! user's order and layout stay, and off leaves it byte for byte as it was. Should someone have changed it around what was
//! added, only Lantern's own hooks, or its own line, are cut out of it.

use super::{program_id, quoted, Turns, HOOK_SECONDS};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

/// What the setting shows.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Outside {
    pub on: bool,
    /// The files it changes on this Mac, with `~` for the home folder: while on, those that have Lantern's lines.
    pub files: Vec<String>,
    pub runners: Vec<Runner>,
    pub notes: Vec<String>,
}

/// A GitHub runner found on this Mac.
#[derive(Debug, Clone, Serialize)]
pub struct Runner {
    /// Its folder, which is how it is named to `set_outside_runner`.
    pub id: String,
    /// The folder, with `~` for the home folder.
    pub name: String,
    /// What it is registered with, where its own file says.
    pub repo: Option<String>,
    pub ticked: bool,
    /// Why it can't join, if it can't.
    pub note: Option<String>,
}

/// What was added, by file: enough to take it out again. It holds nothing the user wrote.
type Record = BTreeMap<PathBuf, Added>;

/// The `.env` files of the runners the user has ticked, each with what its runner was set up for then.
type Ticks = BTreeMap<PathBuf, Option<String>>;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Added {
    /// The file wasn't there before.
    made: bool,
    /// The settings keys that weren't there before.
    keys: Vec<String>,
    /// The pieces of text put in, in order.
    pieces: Vec<String>,
}

/// Whose the scripts are.
#[derive(Serialize, Deserialize)]
struct Owner {
    /// Which file the program was when they were written.
    id: String,
    program: PathBuf,
    /// The program whose place it took, that one having gone, by being updated or built again say: it has the switch back
    /// when it starts.
    instead_of: Option<PathBuf>,
}

#[derive(Clone, Copy, PartialEq)]
enum Sort {
    Settings,
    Env,
}

/// A file there is to add to.
struct Target {
    path: PathBuf,
    /// The `BASH_ENV` a runner's launch agent gives it, if it gives one.
    agent_env: Option<String>,
}

fn sort_of(path: &Path) -> Sort {
    if path.file_name().is_some_and(|n| n == ".env") { Sort::Env } else { Sort::Settings }
}

/// One change at a time: the app's start and the setting may both be at it.
static CHANGING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Why the last try to change a file didn't, for the setting to say.
static FAILED: std::sync::Mutex<BTreeMap<PathBuf, String>> = std::sync::Mutex::new(BTreeMap::new());

fn note_result(path: &Path, result: &Result<(), String>) {
    let mut failed = FAILED.lock().unwrap_or_else(|e| e.into_inner());
    match result {
        Ok(()) => failed.remove(path),
        Err(why) => failed.insert(path.to_path_buf(), why.clone()),
    };
}

fn failure(path: &Path) -> Option<String> {
    FAILED.lock().unwrap_or_else(|e| e.into_inner()).get(path).cloned()
}

const READ_ONLY: &str = "is read-only";

fn read_only(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.permissions().readonly())
}

const PRUNE_AFTER: std::time::Duration = std::time::Duration::from_secs(30 * 24 * 60 * 60);

impl Turns {
    /// `home`: the folder the user's own files are looked for in.
    pub fn outside_status(&self, home: &Path) -> Outside {
        let targets = targets(home);
        let on = self.marker().exists();
        let ticks = if on { self.ticks() } else { BTreeSet::new() };
        let record = self.record();
        let mut notes = Vec::new();
        let mut files = Vec::new();
        let mut runners = Vec::new();
        for target in &targets {
            let path = &target.path;
            if sort_of(path) == Sort::Env {
                let folder = path.parent().unwrap_or(path);
                let ticked = ticks.contains(path);
                let note = self.taken(target).map(|why| format!("Can't join: {why}."));
                runners.push(Runner { id: folder.to_string_lossy().into_owned(), name: shown(home, folder), repo: repository(folder), ticked, note });
                if !ticked {
                    continue;
                }
            }
            if let Some(why) = self.taken(target) {
                notes.push(format!("{} is left out: {why}.", shown(home, path)));
                continue;
            }
            // On, a file is listed only while the lines are in it: nothing left to add.
            match on.then(|| self.plan(path, &mut Added::default())) {
                None | Some(Ok(None)) => files.push(shown(home, path)),
                Some(missing) => notes.push(match failure(path).or(missing.err()) {
                    Some(why) => format!("Lantern's lines aren't in {}: the file {why}.", shown(home, path)),
                    None => format!("{} doesn't have Lantern's lines yet. They are added at Lantern's next start.", shown(home, path)),
                }),
            }
        }
        // What is still noted though it should be gone couldn't be taken out.
        for path in record.keys().filter(|p| !on || (sort_of(p) == Sort::Env && !ticks.contains(*p))) {
            let why = failure(path).map(|why| format!(": the file {why}")).unwrap_or_default();
            let meanwhile = if on { "" } else { ", and does nothing while this is off" };
            notes.push(format!("What Lantern added to {} is still there{meanwhile}{why}.", shown(home, path)));
        }
        if let Some(other) = self.outside_elsewhere() {
            notes.push(format!("Another copy of Lantern looks after this: {}.", shown(home, &other)));
        }
        if targets.is_empty() {
            notes.push("No Claude Code settings folder and no GitHub runner were found on this Mac.".into());
        } else if on && !runners.is_empty() {
            notes.push("A runner reads its file when it starts, so a tick takes effect when it restarts: run ./svc.sh stop and then ./svc.sh start in its folder.".into());
        }
        Outside { on, files, runners, notes }
    }

    /// Turns the switch. On: a file that can't be read as it should stops it before anything is changed. Off: always goes off,
    /// and says what it couldn't take out again.
    pub fn set_outside(&self, home: &Path, on: bool) -> Result<Outside, String> {
        let _one = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
        if on {
            self.turn_on(home)?;
        } else {
            self.turn_off(home)?;
        }
        Ok(self.outside_status(home))
    }

    /// Ticks or unticks the runner in folder `id`, which must be one that was found.
    pub fn set_outside_runner(&self, home: &Path, id: &str, ticked: bool) -> Result<Outside, String> {
        let _one = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
        if !self.marker().exists() {
            return Err("Switch this on first.".into());
        }
        let found = targets(home).into_iter().find(|t| sort_of(&t.path) == Sort::Env && t.path.parent() == Some(Path::new(id)));
        let target = found.ok_or("That runner isn't there any more.")?;
        let (path, name) = (target.path.clone(), shown(home, &target.path));
        let mut record = self.record();
        let mut ticks = self.saved_ticks();
        if ticked {
            if let Some(why) = self.taken(&target) {
                return Err(format!("{name} is left out: {why}."));
            }
            // Ticked first: a line that is in and not ticked for would be taken out at the next start, the other way round
            // it is added then.
            ticks.insert(path.clone(), registered(Path::new(id)));
            self.save_ticks(&ticks)?;
            let added = self.add_to(&target, &mut record);
            note_result(&path, &added);
            if let Err(why) = added {
                ticks.remove(&path);
                self.save_ticks(&ticks)?;
                return Err(format!("{name} {why}"));
            }
        } else {
            ticks.remove(&path);
            self.save_ticks(&ticks)?;
            self.take_out(&path, &mut record)?;
        }
        Ok(self.outside_status(home))
    }

    /// At each start of Lantern: a line taken out of a file by hand is put back, and what couldn't be taken out before is
    /// tried again.
    pub fn sync_outside(&self, home: &Path) {
        let _one = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
        if !self.marker().exists() {
            if !self.record().is_empty() {
                let _ = self.turn_off(home);
            }
            return;
        }
        if self.outside_elsewhere().is_some() {
            return;
        }
        let mut record = self.record();
        self.drop_stale_ticks(&mut record);
        let ticks = self.ticks();
        for target in targets(home) {
            let path = &target.path;
            if sort_of(path) == Sort::Env && !ticks.contains(path) {
                if record.contains_key(path) {
                    let _ = self.take_out(path, &mut record);
                }
                continue;
            }
            let added = self.add_to(&target, &mut record);
            note_result(path, &added);
            if let Err(why) = added {
                eprintln!("lantern: jobs from outside: {} {why}", path.display());
            }
        }
        // Notes of which sessions have the stand-ins, long over.
        for note in std::fs::read_dir(self.queue().join("sessions")).into_iter().flatten().flatten() {
            if note.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|age| age > PRUNE_AFTER)) {
                let _ = std::fs::remove_file(note.path());
            }
        }
    }

    /// Now and then while Lantern is open: takes the switch over when the program that had it is no longer there, and drops
    /// the tick of a runner since set up for something else.
    pub fn tend_outside(&self, _home: &Path) {
        let _one = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
        if !self.marker().exists() || self.outside_elsewhere().is_some() {
            return;
        }
        // Its own scripts stay as they are: an update waiting for a restart is this same path.
        if self.owner().is_none_or(|o| o.program != self.exe) {
            if let Err(e) = self.claim_outside(false) {
                eprintln!("lantern: jobs from outside: couldn't write the scripts: {e}");
            }
        }
        self.drop_stale_ticks(&mut self.record());
    }

    /// Unticks each runner whose folder now holds one set up for something else, and takes the line out: the user ticked
    /// what was there before.
    fn drop_stale_ticks(&self, record: &mut Record) {
        let mut ticks = self.saved_ticks();
        let stale: Vec<PathBuf> = ticks.iter().filter(|(env, was)| !still_for(env, was)).map(|(env, _)| env.clone()).collect();
        ticks.retain(|env, _| !stale.contains(env));
        if stale.is_empty() || self.save_ticks(&ticks).is_err() {
            return;
        }
        for env in stale {
            let _ = self.take_out(&env, record);
        }
    }

    /// Takes what was added out of one file. Where that fails it stays noted, to be said and tried again.
    fn take_out(&self, path: &Path, record: &mut Record) -> Result<(), String> {
        let taken = self.take_from(path, record.get(path).cloned().unwrap_or_default());
        note_result(path, &taken);
        if taken.is_ok() {
            record.remove(path);
        }
        self.save(record)
    }

    /// The runners' `.env` files the user has ticked, for the runners that are there now.
    fn ticks(&self) -> BTreeSet<PathBuf> {
        self.saved_ticks().into_iter().filter(|(env, was)| still_for(env, was)).map(|(env, _)| env).collect()
    }

    fn saved_ticks(&self) -> Ticks {
        std::fs::read_to_string(self.outside_dir().join("ticked.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    fn save_ticks(&self, ticks: &Ticks) -> Result<(), String> {
        let text = serde_json::to_vec(ticks).map_err(|e| e.to_string())?;
        replace(&self.outside_dir().join("ticked.json"), &text).map_err(|e| format!("Lantern couldn't write its own folder: {e}"))
    }

    fn marker(&self) -> PathBuf {
        self.queue().join("outside")
    }

    fn owner_file(&self) -> PathBuf {
        self.outside_dir().join("owner")
    }

    fn owner(&self) -> Option<Owner> {
        serde_json::from_str(&std::fs::read_to_string(self.owner_file()).ok()?).ok()
    }

    /// The program of another Lantern that has the switch on: a second copy, or a development build, started beside it or
    /// while it is closed. What the switch uses is left as that one wrote it, so nothing comes to point here. None once that
    /// program is gone (moved, deleted or built again, which its scripts no longer start), or while the switch is off.
    pub(super) fn outside_elsewhere(&self) -> Option<PathBuf> {
        let owner = self.owner()?;
        (self.marker().exists() && owner.program != self.exe && program_id(&owner.program) == Some(owner.id)).then_some(owner.program)
    }

    /// Whether another took the switch over while this program was being replaced.
    pub(super) fn outside_was_ours(&self) -> bool {
        self.marker().exists() && self.owner().is_some_and(|o| o.instead_of.as_ref() == Some(&self.exe))
    }

    /// Writes the outside scripts for this program, and notes that they are its. `chosen`: the user asked for it here, so
    /// whoever had them before doesn't get them back by starting again.
    pub(super) fn claim_outside(&self, chosen: bool) -> std::io::Result<()> {
        let before = self.owner().filter(|_| !chosen && self.marker().exists());
        let instead_of = before.map(|o| o.instead_of.unwrap_or(o.program)).filter(|p| *p != self.exe);
        self.install_outside()?;
        match program_id(&self.exe) {
            // A path that isn't text couldn't have been written into the scripts above.
            Some(id) => replace(&self.owner_file(), &serde_json::to_vec(&Owner { id, program: self.exe.clone(), instead_of })?),
            None => Ok(()),
        }
    }

    fn record_file(&self) -> PathBuf {
        self.outside_dir().join("added.json")
    }

    fn record(&self) -> Record {
        std::fs::read_to_string(self.record_file()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    fn save(&self, record: &Record) -> Result<(), String> {
        let file = self.record_file();
        if record.is_empty() {
            return match std::fs::remove_file(file) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Lantern couldn't write its own folder: {e}")),
                _ => Ok(()),
            };
        }
        let text = serde_json::to_string(record).map_err(|e| e.to_string())?;
        // In one step: half a note reads as none, and then off couldn't tell what was made for the hooks.
        replace(&file, text.as_bytes()).map_err(|e| format!("Lantern couldn't write its own folder: {e}"))
    }

    fn turn_on(&self, home: &Path) -> Result<(), String> {
        let was_on = self.marker().exists();
        if !was_on {
            self.save_ticks(&Ticks::new())?;
        }
        // No runner is ticked for a switch that was off.
        let ticks = self.ticks();
        let targets: Vec<Target> = targets(home).into_iter().filter(|t| sort_of(&t.path) == Sort::Settings || ticks.contains(&t.path)).collect();
        // Every file is looked at before any is changed.
        for target in &targets {
            self.plan(&target.path, &mut Added::default()).map_err(|why| format!("Nothing was changed: {} {why}", shown(home, &target.path)))?;
        }
        // Asked for here: the scripts are this program's from now on.
        self.claim_outside(true).and_then(|()| std::fs::write(self.marker(), "")).map_err(|e| format!("Lantern couldn't write its own folder: {e}"))?;
        let mut record = self.record();
        for target in &targets {
            let (added, path) = (self.add_to(target, &mut record), &target.path);
            note_result(path, &added);
            if let Err(why) = added {
                if !was_on {
                    let _ = self.turn_off(home);
                }
                return Err(format!("{} {why}", shown(home, path)));
            }
        }
        Ok(())
    }

    /// What couldn't be taken out stays noted, to be said and tried again.
    fn turn_off(&self, home: &Path) -> Result<(), String> {
        // First: from here on everything that was added does nothing.
        match std::fs::remove_file(self.marker()) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("Couldn't turn it off: {e}")),
            _ => {}
        }
        let mut record = self.record();
        let mut paths: BTreeSet<PathBuf> = record.keys().cloned().collect();
        paths.extend(self.saved_ticks().into_keys());
        paths.extend(targets(home).into_iter().map(|t| t.path).filter(|p| sort_of(p) == Sort::Settings));
        self.save_ticks(&Ticks::new())?;
        for path in paths {
            // One that fails and had nothing put in it is none of Lantern's business: it isn't noted.
            self.take_out(&path, &mut record)?;
        }
        Ok(())
    }

    /// The hooks' commands. Guarded: with Lantern's folder gone they say and do nothing.
    fn hooks(&self) -> Result<[(&'static str, String, Json); 2], String> {
        let command = |script: PathBuf| quoted(script.as_os_str()).map(|s| format!("if [ -x {s} ]; then {s}; fi")).map_err(|e| format!("can't be given Lantern's folder: {e}"));
        let session = command(self.outside_session())?;
        let ask = command(self.outside_ask())?;
        let hook = |command: &str, more: Vec<(&'static str, Json)>| {
            let mut all = vec![("type", Json::text("command")), ("command", Json::text(command))];
            all.extend(more);
            Json::List(vec![Json::Map(all)])
        };
        let started = Json::Map(vec![("hooks", hook(&session, Vec::new()))]);
        let asked = Json::Map(vec![("matcher", Json::text("Bash")), ("hooks", hook(&ask, vec![("timeout", Json::Plain(HOOK_SECONDS.to_string()))]))]);
        Ok([("SessionStart", session, started), ("PreToolUse", ask, asked)])
    }

    /// The runner's line. bash expands `BASH_ENV`, so a path with anything it would read into can't be used.
    fn env_line(&self) -> Result<String, String> {
        let file = self.outside_env();
        let path = file.to_str().filter(|p| !p.contains(['$', '`', '\\', '\n', '\r'])).ok_or("can't be given Lantern's folder, whose path has characters a runner would read as something else")?;
        Ok(format!("BASH_ENV={path}"))
    }

    /// Why this file is left alone by design, rather than for being broken.
    fn taken(&self, target: &Target) -> Option<&'static str> {
        if sort_of(&target.path) != Sort::Env {
            return None;
        }
        let ours = self.env_line().ok()?;
        let text = std::fs::read_to_string(&target.path).unwrap_or_default();
        if text.lines().any(|l| l.starts_with("BASH_ENV=") && l != ours) {
            return Some("its .env sets its own BASH_ENV");
        }
        // A line in `.env` is put over what the launch agent gives.
        let theirs = target.agent_env.as_deref().is_some_and(|env| format!("BASH_ENV={env}") != ours);
        theirs.then_some("its launch agent sets BASH_ENV")
    }

    /// The file's new text with what Lantern adds, noting it in `added`. None when there is nothing to add.
    fn plan(&self, path: &Path, added: &mut Added) -> Result<Option<(Option<String>, String)>, String> {
        let was = read(path)?;
        let mut text = was.clone().unwrap_or_else(|| if sort_of(path) == Sort::Env { String::new() } else { "{}\n".into() });
        let before = text.clone();
        let mut fresh = Added { made: was.is_none(), ..Added::default() };
        match sort_of(path) {
            Sort::Env => {
                let line = self.env_line()?;
                if !text.lines().any(|l| l.starts_with("BASH_ENV=")) {
                    let newline = if text.is_empty() || text.ends_with('\n') { "" } else { "\n" };
                    let piece = format!("{newline}{line}\n");
                    text.push_str(&piece);
                    fresh.pieces.push(piece);
                }
            }
            Sort::Settings => {
                let style = Style::of(&text);
                for (event, command, entry) in self.hooks()? {
                    let root = parse(&text)?;
                    let (into, key, item, made): (&Node, Option<&str>, Json, &[&str]) = match root.get("hooks") {
                        None => (&root, Some("hooks"), Json::Map(vec![(event, Json::List(vec![entry]))]), &["hooks", event]),
                        Some(hooks) if hooks.open != b'{' => return Err(SHAPE.into()),
                        Some(hooks) => match hooks.get(event) {
                            None => (hooks, Some(event), Json::List(vec![entry]), &[event]),
                            Some(list) if list.open != b'[' => return Err(SHAPE.into()),
                            Some(list) if find_hook(&text, list, &command).is_some() => continue,
                            Some(list) => (list, None, entry, &[]),
                        },
                    };
                    let (new, piece) = insert(&text, into, key, &item, &style);
                    fresh.keys.extend(made.iter().map(|k| k.to_string()));
                    fresh.pieces.push(piece);
                    text = new;
                }
            }
        }
        if text == before {
            return Ok(None);
        }
        if was.is_some() && read_only(path) {
            return Err(READ_ONLY.into());
        }
        // A piece that is gone is forgotten; what was made is remembered, however often it was put back since.
        added.pieces.retain(|piece| before.contains(piece.as_str()));
        added.pieces.extend(fresh.pieces);
        added.made |= fresh.made;
        for key in fresh.keys {
            if !added.keys.contains(&key) {
                added.keys.push(key);
            }
        }
        Ok(Some((was, text)))
    }

    fn add_to(&self, target: &Target, record: &mut Record) -> Result<(), String> {
        let path = &target.path;
        if self.taken(target).is_some() {
            return Ok(());
        }
        again(|| {
            let mut added = record.get(path).cloned().unwrap_or_default();
            let Some((was, text)) = self.plan(path, &mut added)? else { return Ok(true) };
            // Noted first: what is noted and never written is harmless, the other way round couldn't be taken out again.
            record.insert(path.to_path_buf(), added);
            self.save(record)?;
            write(path, was.as_deref(), &text)
        })
    }

    fn take_from(&self, path: &Path, added: Added) -> Result<(), String> {
        again(|| {
            let Some(was) = read(path)? else { return Ok(true) };
            let text = match sort_of(path) {
                // Never the piece as it was put in: its newline may be all that keeps two of the user's lines apart now.
                Sort::Env => {
                    let mut lines: Vec<String> = added.pieces.iter().map(|p| p.trim_matches('\n').to_string()).collect();
                    lines.extend(self.env_line().ok());
                    without_lines(&was, &lines, added.pieces.iter().any(|p| p.starts_with('\n')))
                }
                Sort::Settings => self.without_hooks(&was, &added)?,
            };
            let empty = match sort_of(path) {
                Sort::Env => text.is_empty(),
                Sort::Settings => serde_json::from_str::<Value>(&text).is_ok_and(|v| v == serde_json::json!({})),
            };
            if added.made && empty && !std::fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink()) {
                return std::fs::remove_file(path).map(|()| true).map_err(|e| format!("couldn't be removed: {e}"));
            }
            if text == was { Ok(true) } else { write(path, Some(&was), &text) }
        })
    }

    fn without_hooks(&self, was: &str, added: &Added) -> Result<String, String> {
        parse(was)?;
        // What it should come to: ours cut out, and the keys that were made for them when nothing else is in them.
        let mut cut_out = was.to_string();
        for (event, command, _) in self.hooks()? {
            loop {
                let root = parse(&cut_out)?;
                let Some(hooks) = root.get("hooks") else { break };
                let Some(list) = hooks.get(event) else { break };
                let Some((entry, hook)) = find_hook(&cut_out, list, &command) else { break };
                let inner = list.items[entry].value.get("hooks").ok_or(SHAPE)?;
                cut_out = if inner.items.len() == 1 { cut(&cut_out, list, entry) } else { cut(&cut_out, inner, hook) };
            }
            let root = parse(&cut_out)?;
            let emptied = root.get("hooks").and_then(|h| h.index(event).map(|i| (h, i))).filter(|(h, i)| h.items[*i].value.items.is_empty());
            if let Some((hooks, i)) = emptied.filter(|_| added.keys.iter().any(|k| k == event)) {
                cut_out = cut(&cut_out, hooks, i);
            }
        }
        let root = parse(&cut_out)?;
        let emptied = root.index("hooks").filter(|&i| root.items[i].value.items.is_empty());
        if let Some(i) = emptied.filter(|_| added.keys.iter().any(|k| k == "hooks")) {
            cut_out = cut(&cut_out, &root, i);
        }
        // Taking out the very text that was put in leaves the layout as it was. Only where that says the same.
        let exact = without(was, &added.pieces);
        let same = serde_json::from_str::<Value>(&exact).ok() == serde_json::from_str::<Value>(&cut_out).ok();
        Ok(if same { exact } else { cut_out })
    }
}

/// `text` without the pieces, the last put in first. A piece that isn't there just once is left.
fn without(text: &str, pieces: &[String]) -> String {
    let mut text = text.to_string();
    for piece in pieces.iter().rev() {
        if text.matches(piece.as_str()).count() == 1 {
            text = text.replacen(piece.as_str(), "", 1);
        }
    }
    text
}

/// A runner's `.env` without Lantern's lines. `newline_added`: the file didn't end with a newline and one was put in front;
/// it goes too while nothing has been written after it.
fn without_lines(text: &str, lines: &[String], newline_added: bool) -> String {
    let (mut kept, mut was_last) = (String::new(), false);
    for line in text.split_inclusive('\n') {
        was_last = lines.iter().any(|ours| line.trim_end_matches(['\n', '\r']) == ours);
        if !was_last {
            kept.push_str(line);
        }
    }
    if was_last && newline_added {
        let end = kept.strip_suffix("\r\n").or_else(|| kept.strip_suffix('\n')).map(str::len);
        kept.truncate(end.unwrap_or(kept.len()));
    }
    kept
}

/// The settings file, and the `.env` of every GitHub runner set up on this Mac. A runner is found by the launch agent its
/// service was installed with, or in a folder of the usual name.
fn targets(home: &Path) -> Vec<Target> {
    let mut targets = Vec::new();
    if home.join(".claude").is_dir() {
        targets.push(Target { path: home.join(".claude").join("settings.json"), agent_env: None });
    }
    let mut folders = Vec::new();
    for agent in std::fs::read_dir(home.join("Library/LaunchAgents")).into_iter().flatten().flatten() {
        let (plist, name) = (agent.path(), agent.file_name().to_string_lossy().into_owned());
        if name.starts_with("actions.runner.") && name.ends_with(".plist") {
            let folder = plist_value(&plist, "WorkingDirectory").map(PathBuf::from).filter(|f| f.is_absolute());
            folders.extend(folder.map(|folder| (folder, plist_value(&plist, "EnvironmentVariables.BASH_ENV"))));
        }
    }
    for entry in std::fs::read_dir(home).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with("actions-runner") {
            folders.push((entry.path(), None));
        }
    }
    // By where it really is, so a folder found twice is one runner, with what its launch agent says.
    let mut runners = BTreeMap::<PathBuf, (PathBuf, Option<String>)>::new();
    for (folder, agent_env) in folders {
        let Ok(real) = std::fs::canonicalize(&folder) else { continue };
        if folder.join(".runner").is_file() {
            let known = runners.entry(real).or_insert((folder, None));
            known.1 = known.1.take().or(agent_env);
        }
    }
    let mut runners: Vec<_> = runners.into_values().collect();
    runners.sort();
    targets.extend(runners.into_iter().map(|(folder, agent_env)| Target { path: folder.join(".env"), agent_env }));
    targets
}

/// What the runner in `folder` is set up for: the `gitHubUrl` of its `.runner` file, without a name and password should
/// the address carry them. Nothing else of the file is used, and the credentials beside it are never opened.
fn registered(folder: &Path) -> Option<String> {
    let file = folder.join(".runner");
    std::fs::metadata(&file).ok().filter(|m| m.is_file() && m.len() < 64 * 1024)?;
    let text = std::fs::read_to_string(file).ok()?;
    let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    let url = value["gitHubUrl"].as_str()?;
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?.trim_end_matches('/');
    let (site, path) = rest.split_once('/')?;
    let site = site.rsplit_once('@').map_or(site, |(_, site)| site);
    Some(format!("{site}/{path}"))
}

/// Whether the runner that has `env` is still the one that was ticked for `was`. A folder with no runner in it, as while
/// one is being set up again, says nothing yet.
fn still_for(env: &Path, was: &Option<String>) -> bool {
    env.parent().is_none_or(|folder| !folder.join(".runner").is_file() || registered(folder) == *was)
}

/// What the setting shows of it: without the site where that is github.com.
fn repository(folder: &Path) -> Option<String> {
    let full = registered(folder)?;
    let shown = full.strip_prefix("github.com/").unwrap_or(&full);
    (shown.len() <= 100 && !shown.contains(char::is_control)).then(|| shown.to_string())
}

fn plist_value(plist: &Path, key: &str) -> Option<String> {
    let out = std::process::Command::new("/usr/bin/plutil").args(["-extract", key, "raw", "-o", "-"]).arg(plist).output().ok()?;
    let value = String::from_utf8(out.stdout).ok()?;
    out.status.success().then(|| value.trim_end_matches('\n').to_string())
}

fn shown(home: &Path, path: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

/// None when there is no such file. A link that leads nowhere, or to something that isn't a file, is an error.
fn read(path: &Path) -> Result<Option<String>, String> {
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_file() => std::fs::read_to_string(path).map(Some).map_err(|e| format!("can't be read: {e}")),
        Ok(_) => Err("isn't a file".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && std::fs::symlink_metadata(path).is_err() => Ok(None),
        Err(e) => Err(format!("can't be read: {e}")),
    }
}

/// Runs `change` until it says it got through: it says not when someone else wrote the file meanwhile.
fn again(mut change: impl FnMut() -> Result<bool, String>) -> Result<(), String> {
    for _ in 0..5 {
        if change()? {
            return Ok(());
        }
    }
    Err("keeps being changed by something else".into())
}

/// Puts `text` in the file's place in one step: beside the file a link leads to, so the link stays, and with the mode it had.
/// False, and nothing written, when the file isn't as it was read any more (Claude Code writes its settings too).
fn write(path: &Path, was: Option<&str>, text: &str) -> Result<bool, String> {
    let fail = |e: std::io::Error| format!("couldn't be written: {e}");
    let target = if was.is_some() { std::fs::canonicalize(path).map_err(fail)? } else { path.to_path_buf() };
    // A new file is put in the old one's place, which being read-only wouldn't stop.
    if was.is_some() && read_only(&target) {
        return Err(READ_ONLY.into());
    }
    let mode = std::fs::metadata(&target).map(|m| m.permissions().mode() & 0o777).unwrap_or(0o600);
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".lantern-{}", std::process::id()));
    let temp = target.with_file_name(name);
    let _ = std::fs::remove_file(&temp);
    let written = (|| {
        // Its own mode from the start: a runner's `.env` or the settings may hold secrets.
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(mode).open(&temp)?;
        file.set_permissions(std::fs::Permissions::from_mode(mode))?;
        file.write_all(text.as_bytes())?;
        file.sync_all()
    })();
    let unchanged = read(&target).is_ok_and(|now| now.as_deref() == was);
    let done = match written {
        Ok(()) if unchanged => std::fs::rename(&temp, &target).map(|()| true),
        Ok(()) => Ok(false),
        Err(e) => Err(e),
    };
    if !matches!(done, Ok(true)) {
        let _ = std::fs::remove_file(&temp);
    }
    done.map_err(fail)
}

/// `file`, one of Lantern's own, with `bytes`: written beside it and moved over it.
fn replace(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let temp = file.with_extension(format!("new-{}", std::process::id()));
    let mut out = std::fs::File::create(&temp)?;
    out.write_all(bytes)?;
    out.sync_all()?;
    std::fs::rename(&temp, file)
}

// JSON, by where each part of it is in the text, so text can be put in and cut out and the rest stay as written.

const SHAPE: &str = "isn't laid out as Claude Code's settings are";

struct Node {
    start: usize,
    end: usize,
    /// `{`, `[`, or 0 for a plain value.
    open: u8,
    items: Vec<Item>,
}

struct Item {
    key: Option<String>,
    /// Where it starts: its key, in an object.
    start: usize,
    value: Node,
}

impl Node {
    /// The last one of a name, as whoever reads the file takes it.
    fn index(&self, key: &str) -> Option<usize> {
        self.items.iter().rposition(|i| i.key.as_deref() == Some(key))
    }

    fn get(&self, key: &str) -> Option<&Node> {
        self.index(key).map(|i| &self.items[i].value)
    }
}

/// The settings object in `text`. An error for anything that isn't one.
fn parse(text: &str) -> Result<Node, String> {
    // This also bounds how deep `scan` can go.
    let value: Value = serde_json::from_str(text).map_err(|e| format!("can't be read as JSON ({e})"))?;
    if !value.is_object() {
        return Err(SHAPE.into());
    }
    Ok(scan(text.as_bytes(), &mut 0))
}

fn space(text: &[u8], at: &mut usize) {
    while text.get(*at).is_some_and(u8::is_ascii_whitespace) {
        *at += 1;
    }
}

/// One value of JSON already known to be good.
fn scan(text: &[u8], at: &mut usize) -> Node {
    space(text, at);
    let start = *at;
    let mut items = Vec::new();
    let mut open = 0;
    match text[*at] {
        b @ (b'{' | b'[') => {
            open = b;
            *at += 1;
            loop {
                space(text, at);
                match text[*at] {
                    b'}' | b']' => break,
                    b',' => *at += 1,
                    _ => {
                        let from = *at;
                        let key = (open == b'{').then(|| {
                            let name = scan(text, at);
                            space(text, at);
                            *at += 1; // the colon
                            serde_json::from_slice::<String>(&text[name.start..name.end]).unwrap_or_default()
                        });
                        items.push(Item { key, start: from, value: scan(text, at) });
                    }
                }
            }
            *at += 1;
        }
        b'"' => {
            *at += 1;
            while text[*at] != b'"' {
                *at += if text[*at] == b'\\' { 2 } else { 1 };
            }
            *at += 1;
        }
        _ => {
            while *at < text.len() && !(b",]}".contains(&text[*at]) || text[*at].is_ascii_whitespace()) {
                *at += 1;
            }
        }
    }
    Node { start, end: *at, open, items }
}

/// Where `command` is among an event's hooks: which entry, and which of its hooks.
fn find_hook(text: &str, list: &Node, command: &str) -> Option<(usize, usize)> {
    list.items.iter().enumerate().find_map(|(entry, item)| {
        let hooks = item.value.get("hooks")?;
        let is = |hook: &Item| hook.value.get("command").is_some_and(|c| serde_json::from_str::<String>(&text[c.start..c.end]).is_ok_and(|c| c == command));
        hooks.items.iter().position(is).map(|hook| (entry, hook))
    })
}

/// `text` without the item `index` of `from`, and the comma that went with it.
fn cut(text: &str, from: &Node, index: usize) -> String {
    let items = &from.items;
    let (start, end) = match (index.checked_sub(1), items.get(index + 1)) {
        (None, None) => (from.start + 1, from.end - 1),
        (_, Some(next)) => (items[index].start, next.start),
        (Some(before), None) => (items[before].value.end, items[index].value.end),
    };
    format!("{}{}", &text[..start], &text[end..])
}

/// A value to put in, its keys in the order given.
enum Json {
    Plain(String),
    List(Vec<Json>),
    Map(Vec<(&'static str, Json)>),
}

impl Json {
    fn text(value: &str) -> Json {
        Json::Plain(Value::from(value).to_string())
    }

    /// `lines`: the indent this value's first line has, when it is laid out over lines.
    fn render(&self, lines: Option<&str>, style: &Style) -> String {
        let (open, close, items): (char, char, Vec<(Option<&str>, &Json)>) = match self {
            Json::Plain(text) => return text.clone(),
            Json::List(all) => ('[', ']', all.iter().map(|v| (None, v)).collect()),
            Json::Map(all) => ('{', '}', all.iter().map(|(k, v)| (Some(*k), v)).collect()),
        };
        let inner = lines.map(|indent| format!("{indent}{}", style.unit));
        let parts: Vec<String> = items.into_iter().map(|(key, value)| named(key, value.render(inner.as_deref(), style))).collect();
        match (lines, inner) {
            (Some(indent), Some(inner)) => {
                let nl = style.newline;
                format!("{open}{nl}{inner}{}{nl}{indent}{close}", parts.join(&format!(",{nl}{inner}")))
            }
            _ => format!("{open}{}{close}", parts.join(", ")),
        }
    }
}

fn named(key: Option<&str>, value: String) -> String {
    match key {
        Some(key) => format!("\"{key}\": {value}"),
        None => value,
    }
}

/// How the file is laid out.
struct Style {
    unit: String,
    newline: &'static str,
    /// Over lines, rather than all on one.
    lines: bool,
}

impl Style {
    fn of(text: &str) -> Style {
        let unit = text.lines().skip(1).map(|l| &l[..l.len() - l.trim_start().len()]).find(|i| !i.is_empty()).unwrap_or("  ").to_string();
        let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
        Style { unit, newline, lines: text.trim().contains('\n') || text.trim() == "{}" }
    }
}

/// `text` with `value` last in `into`, and the text that was put in.
fn insert(text: &str, into: &Node, key: Option<&str>, value: &Json, style: &Style) -> (String, String) {
    let line = |at: usize| &text[text[..at].rfind('\n').map_or(0, |i| i + 1)..at];
    let indent = |at: usize| {
        let start = text[..at].rfind('\n').map_or(0, |i| i + 1);
        let rest = &text[start..];
        rest[..rest.len() - rest.trim_start_matches([' ', '\t']).len()].to_string()
    };
    let nl = style.newline;
    let (at, piece) = match into.items.last() {
        Some(last) => {
            let own_line = style.lines && line(last.start).trim().is_empty();
            let (gap, inner) = if own_line { (format!("{nl}{}", indent(last.start)), Some(indent(last.start))) } else { (" ".to_string(), None) };
            (last.value.end, format!(",{gap}{}", named(key, value.render(inner.as_deref(), style))))
        }
        None if style.lines => {
            let close = indent(into.start);
            let inner = format!("{close}{}", style.unit);
            // Blank space already inside stays after what is added; an empty pair needs the closing line.
            let after = if into.end - into.start == 2 { format!("{nl}{close}") } else { String::new() };
            (into.start + 1, format!("{nl}{inner}{}{after}", named(key, value.render(Some(&inner), style))))
        }
        None => (into.start + 1, named(key, value.render(None, style))),
    };
    (format!("{}{piece}{}", &text[..at], &text[at..]), piece)
}
