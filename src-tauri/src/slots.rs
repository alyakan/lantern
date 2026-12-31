//! Several conversations at once. Each slot is one chat in the UI: its own claude process, change tracker and
//! permission bridge, so a chat can keep working in the background while another one is open.

use crate::changes::ChangeTracker;
use crate::permission::bridge::{CallerAuth, PermissionBridge};
use crate::permission::rules::FolderRules;
use crate::session::{Session, SessionConfig};
use crate::ui_event::{Sink, UiEvent};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// An event from one slot, as the UI receives it.
#[derive(Debug, Clone, Serialize)]
pub struct SlotEvent {
    pub slot: String,
    pub event: UiEvent,
}

/// A folder, when its files were listed, and the list (paths from the folder).
pub type FileIndex = (std::path::PathBuf, std::time::Instant, Arc<Vec<String>>);

pub struct Slot {
    /// One message or change of settings at a time. Always taken before the orchestra's sleep lock and before `session`: a message
    /// to an asleep thread holds it while it waits to wake the thread.
    pub control: Arc<tokio::sync::Mutex<()>>,
    pub models: Mutex<Vec<crate::ui_event::ModelOption>>,
    /// Its own lock, so starting or stopping one chat never waits on another.
    pub session: tokio::sync::Mutex<Option<Session>>,
    pub config: Mutex<Option<SessionConfig>>,
    pub changes: Arc<Mutex<ChangeTracker>>,
    pub bridge: Arc<PermissionBridge>,
    /// The folder's file list for search, and when it was made: kept briefly so typing doesn't re-walk the folder.
    pub file_index: Mutex<Option<FileIndex>>,
    /// Bumped by every text search, so an older one still running stops.
    pub text_search: std::sync::atomic::AtomicU64,
    /// Commands the user runs from the chat box.
    pub shells: Arc<crate::shell::Shells>,
    /// The process id of this chat's claude (0 before it has started): who the main agent's helper must descend from.
    pub claude_pid: Arc<std::sync::atomic::AtomicU32>,
    /// The folder's state before each of the chat's messages, which "Restore files to here" puts back.
    pub checkpoints: crate::checkpoint::Checkpoints,
    /// The user chose to look at the chat's own folder even while it works in a worktree (see `view_folder`).
    pub view_main: Arc<std::sync::atomic::AtomicBool>,
    /// The worktree the chat was put in, by `enter_worktree` or the Changes pane's picker: it wins over where the chat last
    /// edited (see workdir.rs). Shared with the chat's permission bridge, which answers the tool.
    pub pin: crate::workdir::Pin,
    /// The chat's Permissions or Workflow changed: the note telling Claude so (see args::settings_note), sent with the
    /// user's next message.
    pub settings_note: Mutex<Option<String>>,
    /// The chat's Highlights, as a phone switched it (see highlights::Told).
    pub highlights: Mutex<crate::highlights::Told>,
    /// Widgets: on while they are drawn where the chat is read, which is always on a Mac (see widgets::read_by).
    pub widgets: Mutex<crate::highlights::Told>,
    /// Whether the chat's pre-hook is due, and where its post-hook stands (see hooks.rs).
    pub hooks: crate::hooks::SlotHooks,
    /// A message on its way to claude, and a Stop pressed meanwhile (see `Sending`).
    pub sending: Sending,
    /// Its claude was killed on purpose without the session's own stop (a sleep or a lead stop that couldn't take the session's
    /// lock): the end that follows is that, not a crash, so it is not told (see `quiet_end`).
    pub killed_on_purpose: std::sync::atomic::AtomicBool,
    /// The transcript a chat shown read-only was read from: it runs no claude, so nothing else says where (see message_pictures).
    pub read_from: Mutex<Option<PathBuf>>,
}

/// A message on its way to claude. Sending holds the session while the folder's restore point is taken (up to 8 seconds),
/// and Stop needed the same session to interrupt: a Stop pressed just after Send waited for all of it, while the window
/// already said "stopped". Now Stop says so here instead: the send stops waiting for the restore point, sends, and
/// interrupts at once. The message still goes, so the turn ends as any stopped turn does, on every client.
#[derive(Default)]
pub struct Sending {
    on: std::sync::atomic::AtomicBool,
    stop: std::sync::atomic::AtomicBool,
    now: tokio::sync::Notify,
}

/// While it lives, a message is on its way.
pub struct OnItsWay<'a>(&'a Sending);

impl Drop for OnItsWay<'_> {
    fn drop(&mut self) {
        self.0.on.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

impl Sending {
    /// A message starts on its way; a Stop from before it isn't its.
    pub fn begin(&self) -> OnItsWay<'_> {
        use std::sync::atomic::Ordering::SeqCst;
        self.stop.store(false, SeqCst);
        self.on.store(true, SeqCst);
        OnItsWay(self)
    }

    /// Stop was pressed. True when a message is on its way: it will interrupt once it's in.
    pub fn stop(&self) -> bool {
        use std::sync::atomic::Ordering::SeqCst;
        if !self.on.load(SeqCst) {
            return false;
        }
        self.stop.store(true, SeqCst);
        self.now.notify_waiters();
        true
    }

    /// Resolves when Stop is pressed for the message on its way (at once if it already was).
    pub async fn stopped(&self) {
        let notified = self.now.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        if self.stop.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        notified.await;
    }

    /// Whether a Stop came for this message and hasn't been acted on: whoever takes it interrupts.
    pub fn take(&self) -> bool {
        self.stop.swap(false, std::sync::atomic::Ordering::SeqCst)
    }
}

/// Slot ids come from the UI and end up in a socket path (macOS allows ~104 bytes), so they're short and plain.
pub fn valid_slot(id: &str) -> bool {
    (1..=16).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[derive(Default)]
pub struct Slots {
    slots: Mutex<HashMap<String, Arc<Slot>>>,
}

impl Slots {
    /// The slot with this id, created (with its permission bridge) the first time it's asked for.
    /// `emit` sends a slot-tagged event to the UI; `folder_rules` are the folder rules every chat shares; `auth` says,
    /// from the cell that will hold the chat's claude's pid, who may ask its bridge anything.
    pub fn get_or_create(
        &self,
        id: &str,
        socket_dir: &std::path::Path,
        emit: impl Fn(SlotEvent) + Send + Sync + 'static,
        folder_rules: Arc<FolderRules>,
        auth: impl FnOnce(Arc<std::sync::atomic::AtomicU32>) -> CallerAuth,
    ) -> Result<Arc<Slot>, String> {
        if !valid_slot(id) {
            return Err(format!("{id:?} is not a slot id."));
        }
        let mut slots = self.slots.lock().unwrap();
        if let Some(s) = slots.get(id) {
            return Ok(s.clone());
        }
        let socket = socket_dir.join(format!("lantern-{}-{id}.sock", std::process::id()));
        let claude_pid: Arc<std::sync::atomic::AtomicU32> = Arc::default();
        let bridge = PermissionBridge::start(socket, tagged(id, emit), folder_rules, auth(claude_pid.clone())).map_err(|e| e.to_string())?;
        let slot = Arc::new(Slot { control: Default::default(), models: Default::default(), session: tokio::sync::Mutex::new(None), config: Mutex::new(None), changes: Arc::default(), bridge, file_index: Mutex::new(None), text_search: Default::default(), shells: Arc::default(), claude_pid, checkpoints: Default::default(), view_main: Default::default(), pin: Default::default(), settings_note: Mutex::new(None), highlights: Default::default(), widgets: Mutex::new(crate::widgets::at_first()), hooks: Default::default(), sending: Default::default(), killed_on_purpose: Default::default(), read_from: Default::default() });
        slots.insert(id.to_string(), slot.clone());
        Ok(slot)
    }

    pub fn get(&self, id: &str) -> Result<Arc<Slot>, String> {
        self.slots.lock().unwrap().get(id).cloned().ok_or_else(|| "That chat is no longer open.".into())
    }

    /// Takes the slot out; the caller stops its session.
    pub fn remove(&self, id: &str) -> Option<Arc<Slot>> {
        self.slots.lock().unwrap().remove(id)
    }

    /// Each chat that runs an agent, with its process id.
    pub fn pids(&self) -> Vec<(String, u32)> {
        self.slots.lock().unwrap().iter().map(|(id, s)| (id.clone(), s.claude_pid.load(std::sync::atomic::Ordering::SeqCst))).filter(|(_, pid)| *pid != 0).collect()
    }

    /// The folders of the chats whose claude is running (or being started or stopped, which can't be told from here, so
    /// it counts): a worktree or project one of them is in is in use. A stopped agent's chat has no session, so its folder
    /// isn't in the list.
    pub fn running_folders(&self) -> Vec<PathBuf> {
        let slots: Vec<Arc<Slot>> = self.slots.lock().unwrap().values().cloned().collect();
        slots.iter().filter(|s| s.session.try_lock().map(|g| g.is_some()).unwrap_or(true)).filter_map(|s| s.folder().ok()).collect()
    }

    /// The worktrees that running chats work in without having been opened there (see `Slot::work_folder`).
    pub fn running_worktrees(&self) -> Vec<PathBuf> {
        let slots: Vec<Arc<Slot>> = self.slots.lock().unwrap().values().cloned().collect();
        slots.iter().filter(|s| s.session.try_lock().map(|g| g.is_some()).unwrap_or(true)).filter_map(|s| s.work_folder().map(|w| PathBuf::from(w.path))).collect()
    }

    /// Whether a chat that is open (running or asleep) is on the Claude account whose folder is `dir`.
    pub fn uses_config_dir(&self, dir: &std::path::Path) -> bool {
        let slots: Vec<Arc<Slot>> = self.slots.lock().unwrap().values().cloned().collect();
        slots.iter().any(|s| s.config.lock().unwrap().as_ref().is_some_and(|c| c.config_dir.as_deref() == Some(dir)))
    }

    /// The conversations open in a chat, running or asleep: the session its claude runs, or the one it resumes on waking.
    pub fn session_ids(&self) -> Vec<String> {
        let slots: Vec<Arc<Slot>> = self.slots.lock().unwrap().values().cloned().collect();
        slots
            .iter()
            .filter_map(|s| {
                let running = s.session.try_lock().ok().and_then(|g| g.as_ref().and_then(|x| x.session_id()));
                running.or_else(|| s.config.lock().unwrap().as_ref().and_then(|c| c.resume.clone()))
            })
            .collect()
    }

    pub fn drain(&self) -> Vec<Arc<Slot>> {
        self.slots.lock().unwrap().drain().map(|(_, s)| s).collect()
    }
}

/// Shuts chats down together (the app is quitting), so one slow claude doesn't hold up the rest.
pub async fn shut_down_all(slots: Vec<Arc<Slot>>) {
    let mut tasks = tokio::task::JoinSet::new();
    for s in slots {
        tasks.spawn(async move { s.shut_down().await });
    }
    while tasks.join_next().await.is_some() {}
}

/// A sink for one slot's events.
pub fn tagged(id: &str, emit: impl Fn(SlotEvent) + Send + Sync + 'static) -> Sink {
    let id = id.to_string();
    Arc::new(move |event| emit(SlotEvent { slot: id.clone(), event }))
}

impl Slot {
    /// Whether `event` is the end of a claude that was killed on purpose (`killed_on_purpose`), which a session's own stop never
    /// says either: it is dropped, not shown as a crash. The next session's start clears the mark, so a later real crash is told.
    pub fn quiet_end(&self, event: &crate::ui_event::UiEvent) -> bool {
        use crate::ui_event::UiEvent;
        use std::sync::atomic::Ordering::SeqCst;
        match event {
            UiEvent::SessionEnded { .. } => self.killed_on_purpose.swap(false, SeqCst),
            UiEvent::SessionStarted { .. } => {
                self.killed_on_purpose.store(false, SeqCst);
                false
            }
            _ => false,
        }
    }

    /// Stops the session (denying pending prompts) and removes the bridge's socket.
    pub async fn shut_down(&self) {
        self.bridge.cancel_all();
        self.shells.stop_all();
        // Taken out before stopping: the lock would otherwise be held while claude stops, blocking send and stop_task.
        let session = self.session.lock().await.take();
        if let Some(s) = session {
            s.stop().await;
        }
        self.bridge.close().await;
    }

    pub fn folder(&self) -> Result<PathBuf, String> {
        self.config.lock().unwrap().as_ref().map(|c| c.folder.clone()).ok_or_else(|| "No folder is open".into())
    }

    /// The linked worktree the chat is working in: the one it was put in, else the one Claude entered and edited in (see
    /// workdir.rs).
    pub fn work_folder(&self) -> Option<crate::workdir::WorkFolder> {
        let folder = self.folder().ok()?;
        let last = self.changes.lock().unwrap().last_edit();
        let pin = self.pin.lock().unwrap().clone();
        crate::workdir::current(&folder, pin.as_deref(), last.as_deref())
    }

    /// Where the Changes pane reads git from: the worktree the chat works in, unless the user asked for its own folder.
    pub fn view_folder(&self) -> Result<PathBuf, String> {
        if !self.view_main.load(std::sync::atomic::Ordering::Relaxed) {
            if let Some(w) = self.work_folder() {
                return Ok(PathBuf::from(w.path));
            }
        }
        self.folder()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    /// A Stop while a message is on its way is that message's to act on, once; one with nothing on its way isn't kept.
    #[tokio::test]
    async fn a_stop_while_sending_is_taken_once_and_wakes_the_wait() {
        let sending = Arc::new(Sending::default());
        assert!(!sending.stop(), "nothing on its way");
        let way = sending.begin();
        assert!(!sending.take(), "the earlier Stop isn't this message's");
        let waiting = tokio::spawn({
            let sending = sending.clone();
            async move { sending.stopped().await }
        });
        tokio::task::yield_now().await;
        assert!(sending.stop());
        tokio::time::timeout(std::time::Duration::from_secs(1), waiting).await.expect("the wait ends").unwrap();
        // Already stopped: waiting again ends at once.
        tokio::time::timeout(std::time::Duration::from_secs(1), sending.stopped()).await.expect("ends at once");
        assert!(sending.take());
        assert!(!sending.take());
        drop(way);
        assert!(!sending.stop(), "sent: a Stop now is the turn's");
    }

    /// The test itself is what connects here, in-process.
    fn this_process(_: Arc<std::sync::atomic::AtomicU32>) -> CallerAuth {
        Arc::new(|pid| pid == std::process::id())
    }

    #[test]
    fn slot_ids_are_short_and_plain() {
        assert!(valid_slot("s1"));
        assert!(valid_slot("s-12"));
        assert!(!valid_slot(""));
        assert!(!valid_slot("../x"));
        assert!(!valid_slot("a b"));
        assert!(!valid_slot(&"s".repeat(17)));
    }

    #[tokio::test]
    async fn the_end_of_a_claude_killed_on_purpose_is_dropped_once_and_a_later_crash_is_told() {
        use crate::ui_event::UiEvent;
        use std::sync::atomic::Ordering::SeqCst;
        let dir = tempfile::tempdir().unwrap();
        let slots = Slots::default();
        let slot = slots.get_or_create("s1", dir.path(), |_| {}, Arc::new(FolderRules::load(None)), this_process).unwrap();
        let ended = UiEvent::SessionEnded { code: Some(137), stderr_tail: String::new() };
        let started = UiEvent::SessionStarted { session_id: "s".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() };
        assert!(!slot.quiet_end(&ended), "a crash nobody caused is told");
        slot.killed_on_purpose.store(true, SeqCst);
        assert!(slot.quiet_end(&ended), "the end of the claude that was killed on purpose is not");
        assert!(!slot.quiet_end(&ended), "and only that one");
        // A kill whose end never came is forgotten when the next session starts, so it can't hide that session's crash.
        slot.killed_on_purpose.store(true, SeqCst);
        assert!(!slot.quiet_end(&started));
        assert!(!slot.quiet_end(&ended));
        slot.shut_down().await;
    }

    #[tokio::test]
    async fn slots_are_created_once_tag_their_events_and_can_be_removed() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let slots = Slots::default();
        let rules = Arc::new(FolderRules::load(None));
        let emit = move |e: SlotEvent| {
            let _ = tx.send(e);
        };
        let a = slots.get_or_create("s1", dir.path(), emit.clone(), rules.clone(), this_process).unwrap();
        let again = slots.get_or_create("s1", dir.path(), emit.clone(), rules.clone(), this_process).unwrap();
        assert!(Arc::ptr_eq(&a, &again));
        let b = slots.get_or_create("s2", dir.path(), emit, rules.clone(), this_process).unwrap();
        assert_ne!(a.bridge.socket_path, b.bridge.socket_path, "each chat has its own permission socket");
        assert!(slots.get_or_create("../bad", dir.path(), |_| {}, rules.clone(), this_process).is_err());

        // A permission request on s1's socket reaches the UI tagged with s1.
        let socket = a.bridge.socket_path.display().to_string();
        let req = crate::permission::protocol::BridgeRequest::permission("Bash".into(), serde_json::json!({}), None);
        let helper = tokio::task::spawn_blocking(move || crate::permission::helper::ask_bridge(Some(&socket), &req));
        let ev = tokio::time::timeout(std::time::Duration::from_secs(5), rx.recv()).await.unwrap().unwrap();
        assert_eq!(ev.slot, "s1");
        a.shut_down().await;
        assert!(!helper.await.unwrap().allow, "closing a chat denies its pending prompts");
        assert!(!a.bridge.socket_path.exists());

        assert!(slots.remove("s1").is_some());
        assert!(slots.get("s1").is_err());
        assert_eq!(slots.drain().len(), 1);
    }

    #[tokio::test]
    async fn chats_shut_down_together_and_a_stopping_session_does_not_hold_its_lock() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        // Ignores SIGTERM, so each one takes the whole grace period to stop. It says so once it has, as a SIGTERM
        // before that would simply kill it.
        let fake = dir.path().join("claude");
        let ready = dir.path().join("ready");
        let body = format!("#!/bin/sh\ntrap '' TERM\necho ready > {}\nwhile true; do sleep 1; done\n", ready.display());
        std::fs::write(&fake, body).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let cfg = crate::session::SessionConfig {
            provider: crate::provider::ProviderId::Claude,
            binary: fake,
            folder: dir.path().to_path_buf(),
            mode: crate::args::Mode::Ask,
            auto_approve: false,
            resume: None,
            model: None,
            effort: None,
            advisor: None,
            subagent_model: None,
            plugins_off: false,
            helper: crate::args::HelperConfig { exe: "/usr/bin/true".into(), socket: "/tmp/none.sock".into(), role: Default::default(), endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None },
            path_env: None,
            endpoint: None,
            config_dir: None,
        };
        let slots = Slots::default();
        let mut open = vec![];
        for id in ["s1", "s2"] {
            let slot = slots.get_or_create(id, dir.path(), |_| {}, Arc::new(FolderRules::load(None)), this_process).unwrap();
            let session = Session::spawn(&cfg, Arc::new(|_: UiEvent| {}), Arc::new(|_: &str, _: Option<String>| {})).unwrap();
            *slot.session.lock().await = Some(session);
            open.push(slot);
        }
        for _ in 0..500 {
            if ready.exists() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        let started = std::time::Instant::now();
        let closing = tokio::spawn(shut_down_all(open.clone()));
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        assert!(open[0].session.try_lock().is_ok(), "the session lock is held while claude stops");
        closing.await.unwrap();
        assert!(started.elapsed() < std::time::Duration::from_secs(9), "the chats were shut down one after another");
        assert!(open.iter().all(|s| !s.bridge.socket_path.exists()));
    }
}
