//! The only door from the network into Lantern. A phone comes in on a transport (see transport.rs), proves it is paired
//! (or pairs, with the QR code's one-time secret) through the secure channel (see secure.rs), then may ask exactly what
//! `protocol::Request` lists and nothing else. It is sent the events of the chats it subscribes to, mapped by
//! `protocol::to_remote`. What the gateway does for a request is the app's to do (`Host`), so it can be tested alone.

use super::answers;
use super::bus::{BusEvent, EventBus};
use super::hub::{SessionHub, Since};
use super::pairing::RemoteStore;
use super::protocol::{self, ClientMessage, RemoteChat, RemoteEvent, Request, ServerMessage, Waiting, PROTOCOL_VERSION};
use super::secure::{self, Channel, Handshake, Keypair};
use super::ship_phone;
use super::transport::Link;
use crate::artifacts::Pieces;
use crate::artifact_pictures::Pictures;
use crate::permission::bridge::Pending;
use crate::ui_event::UiEvent;
use futures_util::stream::{FuturesUnordered, StreamExt};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{broadcast, mpsc, watch, Semaphore};

pub type BoxFut<T> = Pin<Box<dyn Future<Output = T> + Send + 'static>>;

/// The model, effort and Claude account a phone chose for a chat it starts (Request::NewChat's), each None for the provider's own
/// (the account: the default login).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct NewChatModel {
    pub model: Option<String>,
    pub effort: Option<String>,
    pub account: Option<String>,
    /// Not a phone's: web Claude's work (see remote::NewChatRequest::web).
    pub web: bool,
}

/// How long a phone has to finish its handshake and say hello.
pub const HANDSHAKE_WAIT: Duration = Duration::from_secs(10);
/// How many phones may be in their handshake at once: a crowd of half-open connections can't hold the door.
pub const HANDSHAKES_AT_ONCE: usize = 4;
/// The longest message a phone may send to a chat.
pub const TEXT_MAX: usize = 100_000;
/// The most of a chat's reply a phone's Desk is sent with its summary, for "Show full answer".
const DESK_FULL_MAX: usize = 8_000;
/// About how big a page of a Reset is, in bytes of JSON.
const PAGE_BYTES: usize = 512 << 10;
/// How many slow requests (what Claude suggests, a chat starting, a reviewed file's diff) one phone may have going at once. They run beside the
/// phone's other requests and its chats' events, not in front of them, so a phone waiting on Claude isn't stuck.
pub const SLOW_AT_ONCE: usize = 3;
/// The longest first message a phone may start a chat with (the menu bar panel's limit, in characters).
pub const NEW_CHAT_TEXT_MAX: usize = 20_000;

/// Whether a phone's request to start a chat is well formed (whether the project is one is for the gateway to decide).
/// What a Mac without a window to ask says of the user's work.
const NO_WORK: &str = "This Mac can't do that step.";

fn check_new_chat(project: &str, text: &str, sends_first: bool) -> Result<(), String> {
    if !project.starts_with('/') || project.len() > 4096 || project.contains('\0') {
        Err("That isn't a project folder.".into())
    } else if text.trim().is_empty() && !sends_first {
        Err("Write what the chat should start with.".into())
    } else if text.chars().count() > NEW_CHAT_TEXT_MAX {
        Err("That message is too long.".into())
    } else {
        Ok(())
    }
}

/// A character that can't be seen, or that changes how the text around it is drawn: a control (a tab is fine), a zero-width or
/// joining mark, a bidirectional override or isolate, a word joiner, the byte order mark, the soft hyphen. A command with one
/// can read one way where it is shown to be approved and run another.
fn hidden(c: char) -> bool {
    (c.is_control() && c != '\t') || matches!(c, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}')
}

/// Whether a phone's request about a command is well formed: the id is one of a phone's own (so a phone can never type into or
/// stop a command started on the Mac), and a command to run is not empty, not too long, and has nothing in it that can't be seen.
fn check_shell(id: &str, command: Option<&str>) -> Result<(), String> {
    if !protocol::phone_shell_id(id) {
        return Err("That isn't a command id.".into());
    }
    if let Some(command) = command {
        if command.trim().is_empty() {
            return Err("Type a command to run.".into());
        }
        if command.len() > protocol::SHELL_COMMAND_MAX {
            return Err("That command is too long.".into());
        }
        if command.chars().any(hidden) {
            return Err("That command has a character that can't be seen.".into());
        }
    }
    Ok(())
}

/// What a phone is told when it asks for Auto and the Mac's setting says no.
/// What a phone is told when it asks for a team.
const TEAM_ON_MAC: &str = "A team is started on your Mac.";

const NO_STORAGE: &str = "This Mac can't show its storage.";
const NO_TODOS: &str = "This Mac has no to-do lists.";
const NO_ARTIFACTS: &str = "This Mac can't show artifacts.";
const NO_FILES: &str = "This Mac can't send its files.";
/// The longest search or path a phone may send for a file.
const FILE_ASK_MAX: usize = 1000;
const NO_PULLS: &str = "This Mac can't show pull requests. Update Lantern on it.";
const NO_DASHBOARDS: &str = "This Mac can't show dashboards. Update Lantern on it.";
const NO_SHIP: &str = "This Mac can't show releases. Update Lantern on it.";
const OLD_PHONE_SHIP: &str = "Update Lantern on your phone to ship from it.";
const NO_SCOPES: &str = "This Mac can't show uncommitted or branch changes.";
/// The longest an artifact's name may be, as the phone asks for it.
const ARTIFACT_NAME_MAX: usize = 300;
/// The longest mark of an artifact's version a phone may send back (the Mac's is 64).
const ARTIFACT_VERSION_MAX: usize = 64;
/// How many pieces of artifacts one phone may have being read at once: it asks one at a time, and a page left just before
/// may leave one behind.
const PIECES_AT_ONCE: usize = 4;
/// And how many pieces of the pictures on a page: counted apart, so a page's pictures never have its words refused. A phone asks
/// for fewer (and each piece is at most artifact_pictures::PIECE), which bounds what waits ahead of a chat's message.
const PICTURES_AT_ONCE: usize = 4;
/// The longest Pull requests step key a phone may send back (the window makes them: a row and a step, with numbers).
const PULL_KEY_MAX: usize = 300;

/// The most ids a phone may name in one clear: a little over what it is ever shown.
const STORAGE_IDS_MAX: usize = 80;

/// Refuses what can't be an artifact's name, before anything looks for it (artifacts.rs then keeps to the folder).
fn artifact_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > ARTIFACT_NAME_MAX || name.chars().any(|c| c.is_control() || c == '\\') {
        return Err("That isn't an artifact.".into());
    }
    Ok(())
}

/// Whether asking for `wanted` changes nothing: it is what a change waiting for the chat puts it on, or (with none waiting for
/// that setting) what it runs on now. `pending` is None when no change waits, and Some(None) when one waits for other settings.
fn unchanged(now: Option<&str>, pending: Option<Option<&str>>, wanted: &str) -> bool {
    match pending.flatten() {
        Some(p) => p == wanted,
        None => now == Some(wanted),
    }
}

/// Whether a change to a chat's provider, model or effort is well formed, as conversation_settings checks it: an object of only
/// those, each text (the provider) or text or null, none long.
fn conversation_change_ok(change: &serde_json::Value) -> Result<(), String> {
    let object = change.as_object().ok_or("Settings must be an object")?;
    if object.is_empty() || object.keys().any(|k| !["provider", "model", "effort"].contains(&k.as_str())) {
        return Err("Unknown conversation setting".into());
    }
    for (k, v) in object {
        let ok = match v {
            serde_json::Value::String(s) => !s.is_empty() && s.len() <= 200 && !s.chars().any(char::is_control),
            serde_json::Value::Null => k != "provider",
            _ => false,
        };
        if !ok {
            return Err(format!("{k} isn't a setting Lantern knows."));
        }
    }
    Ok(())
}

const AUTO_OFF: &str = "Auto from a phone is off. Turn it on in Lantern's Settings, under Remote control.";

/// What the gateway asks of the app. `by` is who asked: the phone's device id (with its message id for a send).
pub trait Host: Send + Sync + 'static {
    fn conversation_settings(&self, _slot: String, _change: Option<serde_json::Value>) -> BoxFut<Result<serde_json::Value, String>> { Box::pin(async { Err("Update Lantern to change providers".into()) }) }
    fn conversation_action(&self, _slot: String, _action: String) -> BoxFut<Result<(), String>> { Box::pin(async { Err("Update Lantern to use this operation".into()) }) }

    /// Says `text` in the chat, with `images` (the gateway has checked them: see protocol::check_images).
    fn send(&self, slot: String, text: String, by: String, images: Vec<protocol::RemoteImage>) -> BoxFut<Result<(), String>>;
    fn interrupt(&self, slot: String) -> BoxFut<Result<(), String>>;
    fn pending(&self, slot: &str) -> BoxFut<Vec<Pending>>;
    fn answer(&self, slot: &str, request_id: &str, allow: bool, message: Option<String>, updated_input: Option<serde_json::Value>, by: &str) -> BoxFut<Result<(), String>>;
    /// One picture (a JPEG) of a waiting Variations card, or none once the card is answered or withdrawn.
    fn permission_image(&self, slot: &str, request_id: &str, index: usize) -> BoxFut<Option<crate::shape_images::Prepared>>;
    /// One picture of a sent message (`record`, the id its event carries), shrunk for a phone. The gateway has checked the chat
    /// is one it has open and the id's shape; a path is never named.
    fn message_picture(&self, _slot: String, _record: String, _index: usize, _count: usize) -> BoxFut<Result<Option<protocol::RemoteImage>, String>> {
        Box::pin(async { Err("Open this chat on your Mac.".to_string()) })
    }
    /// Turns a knob of the waiting Knobs card in the running app; what the app has now.
    fn tweak_set(&self, slot: &str, request_id: &str, id: &str, value: f64) -> BoxFut<Result<f64, String>>;
    /// Plays the waiting Knobs card's animation again.
    fn tweak_replay(&self, slot: &str, request_id: &str) -> BoxFut<Result<(), String>>;
    /// What the running app looks like for the waiting Knobs card: one picture, or (`replay`) its animation played again and filmed.
    fn tweak_preview(&self, slot: &str, request_id: &str, replay: bool, video: bool) -> BoxFut<Result<crate::tweaks::Look, String>>;
    fn wake(&self, slot: &str) -> Result<(), String>;
    /// Asks the window to close a chat for a phone (the gateway has checked it is listed and idle, asleep or stopped; the window
    /// checks again, and refuses a team's Lead or agent).
    fn close(&self, slot: &str) -> Result<(), String>;
    /// What closing a team's chat would throw away, per agent it closes (an agent: itself; a Lead: each of its agents); none for a
    /// chat that isn't a team's (see orchestra::close_check).
    fn close_check(&self, _slot: String) -> BoxFut<Result<Vec<(String, crate::orchestra::CloseCheck)>, String>> {
        Box::pin(async { Err("Close a team's chats on your Mac.".to_string()) })
    }
    /// The lasting id of the thread chat `slot` is now (None: it isn't one).
    fn thread_id(&self, _slot: &str) -> Option<String> {
        None
    }
    /// Asks the window to close a team's Lead or agent as its sidebar does, losing no more than `agreed` (the gateway has checked it
    /// against close_check; the window and the orchestra check again). `threads`: the lasting id of each thread it closes, by its
    /// slot, which the orchestra closes nothing without: a slot can be another thread's by the time the window gets to it.
    fn close_team(&self, _slot: &str, _threads: std::collections::BTreeMap<String, String>, _agreed: std::collections::BTreeMap<String, crate::orchestra::Agreed>) -> Result<(), String> {
        Err("Close a team's chats on your Mac.".into())
    }
    /// Asks the window to name a chat for a phone, as the History menu's Rename does (the gateway has checked the chat has a
    /// conversation and that `title` is a name; the window checks again).
    fn rename(&self, slot: &str, title: String) -> Result<(), String>;
    /// Asks the window to make a chat of `folder` the project's coordinator and take its open chats under it (the gateway has checked
    /// `folder` is one of `projects`).
    fn start_coordinator(&self, _folder: String) -> Result<(), String> {
        Err("Start a coordinator on your Mac.".into())
    }
    /// Starts the thread the coordinator `slot` suggested (its id `id`), or drops the suggestion: the orchestra checks `slot` leads
    /// and the suggestion is still there. The started thread's slot.
    fn start_suggested(&self, _slot: String, _id: String) -> BoxFut<Result<String, String>> {
        Box::pin(async { Err("Start suggested threads on your Mac.".to_string()) })
    }
    fn dismiss_suggested(&self, _slot: &str, _id: &str) -> Result<(), String> {
        Err("Dismiss suggested threads on your Mac.".into())
    }
    /// Asks the window to mark a thread done or open again (the gateway has checked the chat has a Lead).
    fn resolve_thread(&self, _slot: &str, _resolved: bool) -> Result<(), String> {
        Err("Resolve threads on your Mac.".into())
    }
    /// A thread's story, for the phone's header and Ready to merge sheet (the gateway has checked the chat is a thread).
    fn thread_story(&self, _slot: String) -> BoxFut<Result<protocol::RemoteThreadStory, String>> {
        Box::pin(async { Err("Open this thread on your Mac.".to_string()) })
    }
    /// One picture of a thread's story, by the id the story gave it.
    fn thread_picture(&self, _slot: String, _id: String) -> BoxFut<Result<protocol::RemoteImage, String>> {
        Box::pin(async { Err("Open this thread on your Mac.".to_string()) })
    }
    /// Approves the merge a thread's coordinator proposed, as the Mac's own Merge button does (the gateway has checked the chat is a thread).
    fn approve_thread_merge(&self, _slot: String, _token: String, _confirmed: bool) -> BoxFut<Result<(), String>> {
        Box::pin(async { Err("Merge this on your Mac.".to_string()) })
    }
    /// Asks the window to turn a coordinator's "Let it answer its threads' approvals" on or off (the gateway has checked the chat is a Lead).
    fn set_answer_approvals(&self, _slot: &str, _on: bool) -> Result<(), String> {
        Err("Change this on your Mac.".into())
    }
    /// Runs a command a phone typed after "!" in the chat's folder, in a terminal of its own, as the window's own "!" mode does
    /// (the gateway has checked the chat is open and awake, and that the id and the command are well formed). Its output comes
    /// back as the chat's events.
    fn shell_run(&self, slot: String, id: String, command: String) -> BoxFut<Result<(), String>>;
    /// Types `text` and Enter into a command a phone started (the gateway has checked the id is one of a phone's).
    fn shell_input(&self, slot: String, id: String, text: String) -> BoxFut<Result<(), String>>;
    /// Stops a command a phone started, and what it started (the gateway has checked the id is one of a phone's).
    fn shell_stop(&self, slot: &str, id: &str) -> Result<(), String>;
    /// The projects a chat may be started in from a phone, as (folder, name): those the user already works in.
    fn projects(&self) -> BoxFut<Vec<(String, String)>>;
    /// Asks the window to show only `folder` on its sidebar (the gateway has checked it is one of `projects`), or every project
    /// (None). The window says back what it shows (see single.rs).
    fn set_single(&self, folder: Option<String>) -> Result<(), String>;
    /// Starts a chat in `folder` (the gateway has checked it is one of `projects`) with `text` as its first message, on
    /// `permissions` (Auto only when the Mac lets phones use it: the gateway has checked, and the window checks again) and
    /// the `preset` (one of the presets listed), without changing what the window shows; the new chat's slot once it is open.
    /// `provider` (one of the providers listed, or None for the project's own) is where it runs.
    #[allow(clippy::too_many_arguments)]
    fn new_chat(&self, folder: String, text: String, by: String, permissions: protocol::RemotePermissions, preset: Option<String>, workflow: protocol::RemoteWorkflow, provider: Option<String>, images: Vec<protocol::RemoteImage>, model: NewChatModel) -> BoxFut<Result<String, String>>;
    /// Does the step `key` of the user's work, as the Desk's button does (the gateway has checked it is listed and `sig` is how it was
    /// shown): the window sends the chat on the item's branch a message it wrote, or starts a chat on Ask. Says what it did, as
    /// ("sent" or "started", where), or why not.
    fn work_step(&self, _key: String, _sig: String) -> BoxFut<Result<(String, String), String>> {
        Box::pin(async { Err(NO_WORK.to_string()) })
    }
    /// Asks the window to look at git, GitHub and Linear again.
    fn work_refresh(&self) -> Result<(), String> {
        Err(NO_WORK.into())
    }
    /// Runs (`run`) or declines web Claude's card `id`, as its Run card on the Mac does, in `folder` when the phone picked a project
    /// (the gateway has checked the card waits).
    fn web_run(&self, _id: String, _run: bool, _folder: Option<String>) -> BoxFut<Result<(), String>> {
        Box::pin(async { Err("This Mac has no web Claude.".to_string()) })
    }
    /// Insights for `range`, worked out from Claude Code's logs and git (see insights.rs).
    fn insights(&self, _range: crate::insights::InsightsRange) -> BoxFut<Result<crate::insights::Insights, String>> {
        Box::pin(async { Err("This Mac can't work out insights.".to_string()) })
    }
    /// Puts an open chat on Chat or Step by step: its claude restarts on the same session (the gateway has checked it may; never a team).
    fn set_workflow(&self, slot: &str, workflow: protocol::RemoteWorkflow) -> Result<(), String>;
    /// The chat is shown as highlights on a phone, or no longer is (see highlights::Told).
    fn set_highlights(&self, slot: &str, on: bool) -> Result<(), String>;
    /// Puts an open chat on Ask or Auto: its claude restarts on the same session (the gateway has checked it may).
    fn set_permissions(&self, slot: &str, permissions: protocol::RemotePermissions) -> Result<(), String>;
    /// Puts an open chat on one of the presets listed, as above.
    fn set_preset(&self, slot: &str, preset: &str) -> Result<(), String>;
    /// Moves an open chat to one of the accounts listed (None: the default login): its claude restarts on the same conversation (the
    /// gateway has checked it may; the window checks again).
    fn set_account(&self, _slot: &str, _account: Option<&str>) -> Result<(), String> {
        Err("Update Lantern on your Mac to move a chat to another account.".into())
    }
    /// Continue for a chat paused after its cap of automatic turns: it counts again, and the window sends what waited.
    fn continue_turns(&self, _slot: &str) {}
    /// Hands the window a change to a chat that is working (the gateway has checked it as it checks a change to an idle chat):
    /// `change` is one of `{"permissions"}`, `{"workflow"}`, `{"preset"}` or `{"conversation": {provider?, model?, effort?}}`.
    /// The window holds it, and applies it `when` asked: stopping the turn and telling it to carry on, or once it ends.
    fn queue_switch(&self, _slot: &str, _change: serde_json::Value, _when: protocol::RemoteWhen) -> Result<(), String> {
        Err("Update Lantern on your Mac to change a chat while it works.".into())
    }
    /// What a model that isn't the chat's own (Claude, asked for suggestions) must not be told of the words of the chat in `slot`:
    /// the addresses and keys of the endpoints it is on and has run on, to hide in them; Err, in words, while a key can't be read,
    /// and nothing of the chat is told then (see `crate::chat_words`).
    fn chat_words(&self, slot: String) -> BoxFut<Result<Vec<crate::endpoints::Private>, String>>;
    /// Asks a small model, with no tools and no saved session, and gives its reply (see suggest.rs, which asks for this
    /// rarely and checks what comes back).
    fn suggest_reply(&self, prompt: String) -> BoxFut<Result<String, String>>;
    /// Asks a model for the next step in one chat (Cruise): Sonnet, no tools, no saved session, with Cruise's own system
    /// prompt (see suggest.rs; not the Home call's, so there is no default to fall back on).
    fn cruise_reply(&self, prompt: String) -> BoxFut<Result<String, String>>;
    /// A file the chat changed, as a unified diff from the chat's start; any other file is refused.
    fn diff(&self, slot: String, path: String) -> BoxFut<Result<String, String>>;
    /// A file's diff in one of the Changes pane's other views (Uncommitted: against the last commit; Branch: against where the
    /// branch left the default one), as a unified diff. Only a file in the chat's repository, which git doesn't ignore.
    fn scoped_diff(&self, _slot: String, _path: String, _scope: protocol::RemoteChangeScope) -> BoxFut<Result<String, String>> {
        Box::pin(async { Err(NO_SCOPES.to_string()) })
    }
    /// The files changed in one of the Changes pane's views (see Request::Changes).
    fn changes(&self, _slot: String, _scope: protocol::RemoteChangeScope) -> BoxFut<Result<protocol::RemoteChanges, String>> {
        Box::pin(async { Err(NO_SCOPES.to_string()) })
    }
    /// A file of what the chat is reviewing, as a unified diff of the pull request or branch: `path` is relative to the
    /// repository or absolute in it (checked by `reviewed_path`), and a file outside the repository is refused.
    fn review_diff(&self, slot: String, path: String, target: super::hub::ReviewTarget) -> BoxFut<Result<String, String>>;
    /// Where a message typed on a Desk goes (see desk.rs): one quick call to a small model, on the user's own claude, shown `chats`
    /// and the `projects` (labels) as data. A host that can't ask says it can't tell.
    fn desk_route(&self, _text: String, chats: Vec<crate::desk::Candidate>, _projects: Vec<String>) -> BoxFut<crate::desk::Route> {
        Box::pin(async move { crate::desk::Route::Ask { chats: chats.into_iter().take(3).map(|c| c.id).collect(), unsure: true } })
    }
    /// Desk `desk` talking (see desk_agent.rs): what it says back, and what it does, shown `history`, `chats` and `projects` as
    /// data. A host that can't ask says nothing and lets the user pick.
    fn desk_talk(&self, _desk: String, _text: String, _history: Vec<crate::desk::Exchange>, chats: Vec<crate::desk::Candidate>, _projects: Vec<String>) -> BoxFut<crate::desk::Talk> {
        Box::pin(async move { crate::desk::Talk { say: String::new(), route: Some(crate::desk::Route::Ask { chats: chats.into_iter().take(3).map(|c| c.id).collect(), unsure: true }) } })
    }
    /// A short summary of a chat's reply to what was asked from the Desk (see desk.rs `summary`). A host that can't ask says so.
    fn desk_summary(&self, _question: String, _reply: String) -> BoxFut<Result<String, String>> {
        Box::pin(async { Err("This Mac can't sum that up.".to_string()) })
    }
    /// Past chats whose words have `terms`, newest first, as History's search finds them. A host with no history says so.
    fn desk_search(&self, _terms: String) -> BoxFut<Result<Vec<crate::history_search::ChatHit>, String>> {
        Box::pin(async { Err("This Mac can't search its chats.".to_string()) })
    }
    /// The Desk's own answer to `question`, from these past chats (see desk.rs `answer`). A host that can't ask says so.
    fn desk_answer(&self, _question: String, _chats: Vec<crate::desk::PastChat>) -> BoxFut<Result<String, String>> {
        Box::pin(async { Err("This Mac can't answer that.".to_string()) })
    }
    /// The chat's project's pull requests, laid out by the window as its Pull requests tab (see pulls.ts `phonePulls`).
    fn pulls(&self, _slot: String, _fresh: bool) -> BoxFut<Result<protocol::RemotePulls, String>> {
        Box::pin(async { Err(NO_PULLS.to_string()) })
    }
    /// Does the Pull requests step `key` for the chat's project, as its button on the Mac does; says what it did.
    fn pull_step(&self, _slot: String, _key: String) -> BoxFut<Result<String, String>> {
        Box::pin(async { Err(NO_PULLS.to_string()) })
    }
    /// The chat's project's dashboards, with what each runs and whether it is trusted (see dashboard.rs).
    fn dashboards(&self, _slot: String) -> BoxFut<Result<Vec<protocol::RemoteDashboard>, String>> {
        Box::pin(async { Err(NO_DASHBOARDS.to_string()) })
    }
    /// Trusts the chat's project's dashboard `file`, only if it still holds the bytes `hash` names.
    fn dashboard_trust(&self, _slot: String, _file: String, _hash: String) -> BoxFut<Result<(), String>> {
        Box::pin(async { Err(NO_DASHBOARDS.to_string()) })
    }
    /// A project's release card for a phone (see remote/ship_phone.rs): `folder` is one of the Mac's projects.
    fn ship_card(&self, _folder: String) -> BoxFut<Result<protocol::RemoteShip, String>> {
        Box::pin(async { Err(NO_SHIP.to_string()) })
    }
    /// Starts a ship or a publish of the project as the offer with `token` showed it. The Mac works out again what it would run and
    /// refuses a token that is not that: the commands are the project's recipe's, never the phone's.
    fn ship_start(&self, _folder: String, _action: String, _which: Option<String>, _token: String) -> BoxFut<Result<(), String>> {
        Box::pin(async { Err(NO_SHIP.to_string()) })
    }
    /// Stops the project's release that is running; false when none was.
    fn ship_stop(&self, _folder: String) -> BoxFut<Result<bool, String>> {
        Box::pin(async { Err(NO_SHIP.to_string()) })
    }
    /// The artifacts in the chat's folder, newest first (see artifacts.rs). A host with none says so.
    fn artifacts(&self, _slot: String) -> BoxFut<Result<Vec<protocol::RemoteArtifact>, String>> {
        Box::pin(async { Err(NO_ARTIFACTS.to_string()) })
    }
    /// One artifact's text, by a name `artifacts` listed (see artifacts::read_for_phone, which refuses any other).
    fn artifact_read(&self, _slot: String, _name: String) -> BoxFut<Result<String, String>> {
        Box::pin(async { Err(NO_ARTIFACTS.to_string()) })
    }
    /// The chat's folder, for what reads an artifact in pieces (see artifacts::Pieces, which checks every name). A host with
    /// no artifacts says so.
    fn artifact_folder(&self, _slot: String) -> BoxFut<Result<std::path::PathBuf, String>> {
        Box::pin(async { Err(NO_ARTIFACTS.to_string()) })
    }
    /// The files of the chat's folder that match `query`, as paths from it (see files::phone_find). A host with none says so.
    fn file_find(&self, _slot: String, _query: String) -> BoxFut<Result<Vec<String>, String>> {
        Box::pin(async { Err(NO_FILES.to_string()) })
    }
    /// One file's text, by a path from the chat's folder (see files::phone_read, which refuses secrets and a way out).
    fn file_read(&self, _slot: String, _path: String) -> BoxFut<Result<String, String>> {
        Box::pin(async { Err(NO_FILES.to_string()) })
    }
    /// A page of the chat's transcript: its last turns (`before` None), or the turns before the `before` it hasn't
    /// shown yet (see history::page).
    fn history(&self, slot: String, before: Option<usize>) -> BoxFut<Result<crate::history::Page, String>>;
    /// The Mac's disk and the items of it a phone may clear (see storage/phone.rs). A host with no storage says so.
    fn storage(&self) -> Result<protocol::RemoteStorage, String> {
        Err(NO_STORAGE.into())
    }
    /// Starts a scan of the Mac's storage in the background; false when one is running already.
    fn storage_scan(&self) -> BoxFut<Result<bool, String>> {
        Box::pin(async { Err(NO_STORAGE.to_string()) })
    }
    /// Starts clearing these items in the background, those of them the Mac finds safe now: how many, and about how many bytes.
    fn storage_clear(&self, _ids: Vec<String>) -> BoxFut<Result<(usize, u64), String>> {
        Box::pin(async { Err(NO_STORAGE.to_string()) })
    }
    /// The user's to-do list for a project (see todos.rs), and one change to it by the user. A host without lists says so.
    fn todos(&self, _project: &str) -> Result<protocol::RemoteUserTodos, String> {
        Err(NO_TODOS.into())
    }
    fn todo_edit(&self, _project: &str, _edit: protocol::RemoteTodoEdit) -> Result<protocol::RemoteUserTodos, String> {
        Err(NO_TODOS.into())
    }
    /// The projects that have a to-do list (their keys): a reminder names one of them, which a phone may then open.
    fn todo_projects(&self) -> Vec<String> {
        Vec::new()
    }
    fn mac_name(&self) -> String;
    fn app_version(&self) -> String;
    /// The addresses this Mac can be reached at now (a phone keeps them for next time, see ServerMessage::Welcome).
    fn hosts(&self) -> Vec<String> {
        Vec::new()
    }
}

struct Conn {
    device: String,
    kill: watch::Sender<bool>,
    /// It came in from the internet (see serve_public).
    public: bool,
}

/// A public connection's part: its Gate, and which run of the public way it belongs to.
struct Public {
    gate: super::transport::Gate,
    run: u64,
}

/// Ends the public way's connections when the listener that took them in goes.
struct Run(Arc<Gateway>, u64);

impl Drop for Run {
    fn drop(&mut self) {
        // Not those of a listener started since.
        if *self.0.public_run.borrow() == self.1 {
            self.0.close_public();
        }
    }
}

/// Called whenever a phone connects or goes (the window shows who is connected).
pub type OnChange = Arc<dyn Fn() + Send + Sync>;
/// Called with the chat when a phone opens it.
pub type OnOpen = Arc<dyn Fn(&str) + Send + Sync>;

pub struct Gateway {
    bus: Arc<EventBus>,
    hub: Arc<SessionHub>,
    store: Arc<RemoteStore>,
    host: Arc<dyn Host>,
    mac: Keypair,
    conns: Mutex<HashMap<u64, Conn>>,
    handshakes: Arc<Semaphore>,
    /// Which run of the public way this is: it goes up when one ends, and everything that came through it goes.
    public_run: watch::Sender<u64>,
    /// The listener of the public way, to stop with everything else.
    public_listener: Mutex<Option<tokio::task::AbortHandle>>,
    next: AtomicU64,
    now: fn() -> u64,
    /// The one-time codes behind each phone's Ship start (see ship_phone::Nonces).
    ship_nonces: ship_phone::Nonces,
    on_change: Mutex<Option<OnChange>>,
    /// This run of Lantern's (see Request::Subscribe): event numbers from another one mean nothing here.
    epoch: u64,
    /// Remote control was turned off: nothing more gets in, not even a phone in the middle of its handshake.
    shut: std::sync::atomic::AtomicBool,
    /// How many phones follow each chat now (a chat nobody follows is one a push may be about).
    watchers: Mutex<HashMap<String, u32>>,
    on_open: Mutex<Option<OnOpen>>,
    /// What Claude suggests next, kept and shared by every phone.
    suggester: super::suggest::Suggester,
    /// Cruise's next steps, kept per chat and asked rarely (see suggest.rs::Cruiser).
    cruiser: super::suggest::Cruiser,
    /// Which phone started each command, so only that phone answers or stops it.
    shells: Mutex<ShellOwners>,
    /// The phones whose last Hello said they draw widgets, and whether it said they run them (see runs_widgets).
    drawers: Mutex<HashMap<String, bool>>,
    /// The ids of each phone's latest messages, so one sent again (its answer was lost on the way) isn't sent twice.
    sent: SentIds,
    /// Each phone's line of messages to each chat (see send_line), by device and slot.
    send_lines: Mutex<HashMap<String, mpsc::UnboundedSender<SendJob>>>,
    /// The starts each phone named (Request::NewChat's `start_id`), newest last, each with the chat made for it once there is one:
    /// asked again, it is that chat. Held while it is being made, so a second ask waits for the first instead of making another.
    starts: Mutex<HashMap<String, std::collections::VecDeque<(String, NamedStart)>>>,
}

/// Refuses to close a chat for a phone that was shown another thread in its place (`shown`, its lasting id): a slot is given to
/// another thread once Lantern restarted.
fn same_thread(now: Option<String>, shown: Option<String>) -> Result<(), String> {
    match shown {
        Some(shown) if now.as_ref() != Some(&shown) => Err("That thread is closed already, and another chat has its place now. Nothing was closed.".into()),
        _ => Ok(()),
    }
}

/// Why a team's chat can't be closed with what the person agreed to lose (None: it can): an agent has work they weren't shown, or
/// more of it than they were. Measured again by the orchestra when each agent closes.
fn more_than_agreed(checks: &[(String, crate::orchestra::CloseCheck)], agreed: &std::collections::BTreeMap<String, protocol::RemoteAgreed>) -> Option<String> {
    checks.iter().find_map(|(slot, c)| {
        let ok = agreed.get(slot).map_or((0, 0), |a| (a.uncommitted as usize, a.unmerged_commits));
        (c.uncommitted > ok.0 || c.unmerged_commits > ok.1).then(|| "An agent has more work than you were shown, which closing it would throw away. Close it again to see what is there.".to_string())
    })
}

/// A start a phone named: the chat made for it, once it is made.
type NamedStart = Arc<tokio::sync::Mutex<Option<String>>>;

/// The ids of each phone's latest messages that went (see Gateway::sent).
type SentIds = Arc<SentBook>;

/// The ids of each phone's latest messages, by device: those that went, and those going now (a second ask for one of those waits
/// in its line behind the first). The ones that went are kept in a file too, so a phone that sends a message again after Lantern
/// restarted (it never heard that the message went: the link closed with Lantern) is told it went, and Claude gets it once.
#[derive(Default)]
pub(crate) struct SentBook {
    ids: Mutex<HashMap<String, std::collections::VecDeque<String>>>,
    /// Going now, by device: not written to the file until they went (Lantern stopping half way would say they went).
    going: Mutex<std::collections::HashSet<(String, String)>>,
    path: Option<std::path::PathBuf>,
    /// Bumped by every change; a write lands only when it is newer than the last one written (writes run off the send's
    /// thread, and two can finish out of order).
    changes: std::sync::atomic::AtomicU64,
    written: Arc<Mutex<u64>>,
}

type SentSnapshot = HashMap<String, Vec<String>>;

impl SentBook {
    /// What was kept when Lantern last closed (nothing when there is no file, or it can't be read).
    pub(crate) fn load(path: Option<std::path::PathBuf>) -> Self {
        let ids = path.as_deref().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice::<HashMap<String, std::collections::VecDeque<String>>>(&b).ok()).unwrap_or_default();
        let ids = ids.into_iter().map(|(device, mut list)| {
            while list.len() > SENT_IDS_MAX {
                list.pop_front();
            }
            (device, list)
        });
        Self { ids: Mutex::new(ids.collect()), going: Mutex::default(), path, changes: Default::default(), written: Default::default() }
    }

    /// What to write: the ids that went (taken under the ids' lock, numbered so an older one never lands over a newer one).
    fn snapshot(&self, ids: &HashMap<String, std::collections::VecDeque<String>>) -> (u64, SentSnapshot) {
        let going = self.going.lock().unwrap();
        let went = ids.iter().map(|(device, list)| (device.clone(), list.iter().filter(|id| !going.contains(&(device.clone(), (*id).clone()))).cloned().collect())).collect();
        (self.changes.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1, went)
    }

    /// Writes a snapshot off the async workers (a file write blocks), unless there is no runtime (tests): then here.
    fn save(&self, (change, went): (u64, SentSnapshot)) {
        let Some(path) = self.path.clone() else { return };
        let written = self.written.clone();
        let write = move || {
            let mut last = written.lock().unwrap();
            if change <= *last {
                return;
            }
            match super::pairing::write_private(&path, &went) {
                Ok(()) => *last = change,
                Err(e) => eprintln!("[remote] couldn't keep the ids of the messages phones sent: {e}"),
            }
        };
        match tokio::runtime::Handle::try_current() {
            Ok(runtime) => drop(runtime.spawn_blocking(write)),
            Err(_) => write(),
        }
    }

    /// Lets go of the ids of phones that aren't paired any more (removed now, or while Remote control was off).
    pub(crate) fn keep_only(&self, paired: &std::collections::HashSet<String>) {
        let mut ids = self.ids.lock().unwrap();
        let before = ids.len();
        ids.retain(|device, _| paired.contains(device));
        if ids.len() == before {
            return;
        }
        let snapshot = self.snapshot(&ids);
        drop(ids);
        self.save(snapshot);
    }

    /// A message that was going has gone (`went`) or not: either way it isn't going any more, and one that didn't go is forgotten,
    /// so sending it again does.
    fn settle(&self, device: &str, client_id: &str, went: bool) {
        let mut ids = self.ids.lock().unwrap();
        self.going.lock().unwrap().remove(&(device.to_string(), client_id.to_string()));
        if !went {
            if let Some(list) = ids.get_mut(device) {
                list.retain(|id| id != client_id);
            }
        }
        let snapshot = self.snapshot(&ids);
        drop(ids);
        self.save(snapshot);
    }
}

/// A message a phone sent, waiting in its line: how to send it (only once it is its turn, and not at all when it went already), and who to tell how it went.
struct SendJob {
    client_id: String,
    send: Box<dyn FnOnce() -> BoxFut<Result<(), String>> + Send>,
    done: tokio::sync::oneshot::Sender<Result<(), String>>,
}

/// One phone's messages to one chat, sent one after another by a task of their own. Not on the phone's connection: a chat's
/// first message waits for its agent to start (up to a minute and a half), and waited for there it held the connection up, so
/// the phone's check that the Mac still answers failed, the phone hung up, and the message was dropped half way, already noted
/// as sent: Try again was told it went, and the new chat stayed empty. In a line, it goes whatever becomes of the link, the
/// connection answers meanwhile, and a message sent again waits behind the first, so "sent already" is only said once it went.
fn send_line(sent: SentIds, device: String) -> mpsc::UnboundedSender<SendJob> {
    let (line, mut jobs) = mpsc::unbounded_channel::<SendJob>();
    tokio::spawn(async move {
        while let Some(job) = jobs.recv().await {
            // Sent already: the phone asks again when the answer to the first didn't reach it.
            let went = if first_send(&sent, &device, &job.client_id) {
                let went = (job.send)().await;
                sent.settle(&device, &job.client_id, went.is_ok());
                went
            } else {
                Ok(())
            };
            let _ = job.done.send(went);
        }
    });
    line
}

/// Notes a message `device` sends (it is going until `SentBook::settle`), or false when it sent this one already.
fn first_send(sent: &SentIds, device: &str, client_id: &str) -> bool {
    let mut all = sent.ids.lock().unwrap();
    let ids = all.entry(device.to_string()).or_default();
    if ids.iter().any(|id| id == client_id) {
        return false;
    }
    ids.push_back(client_id.to_string());
    if ids.len() > SENT_IDS_MAX {
        ids.pop_front();
    }
    sent.going.lock().unwrap().insert((device.to_string(), client_id.to_string()));
    true
}

/// Forgets a message that didn't go, so sending it again does.
#[cfg(test)]
fn unsent(sent: &SentIds, device: &str, client_id: &str) {
    sent.settle(device, client_id, false);
}

/// What a phone is told when its message's line ended before saying how it went (Lantern is shutting down).
const SEND_LOST: &str = "Your Mac stopped before it said whether your message went.";

/// How many of a phone's latest starts are remembered: a phone asks again moments after the start it repeats.
const STARTS_MAX: usize = 32;

/// A phone's id for a start: what its message ids are.
fn valid_start_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// How many of a phone's latest message ids are remembered: a retry comes moments after the message it repeats.
const SENT_IDS_MAX: usize = 64;

/// How many commands' owners are remembered: the oldest is forgotten first, and its command ended long ago.
const SHELL_OWNERS_MAX: usize = 512;

/// The phone (its device id) that started each command, by chat and command id.
#[derive(Default)]
struct ShellOwners {
    by: HashMap<(String, String), String>,
    order: std::collections::VecDeque<(String, String)>,
}

impl ShellOwners {
    fn claim(&mut self, slot: &str, id: &str, device: &str) {
        let key = (slot.to_string(), id.to_string());
        if self.by.insert(key.clone(), device.to_string()).is_none() {
            self.order.push_back(key);
            if self.order.len() > SHELL_OWNERS_MAX {
                if let Some(old) = self.order.pop_front() {
                    self.by.remove(&old);
                }
            }
        }
    }

    fn owns(&self, slot: &str, id: &str, device: &str) -> bool {
        self.by.get(&(slot.to_string(), id.to_string())).is_some_and(|d| d == device)
    }
}

/// Why a connection ended before it was in (for tests and logs; the phone just sees it close).
#[derive(Debug, PartialEq, Eq)]
pub enum Refused {
    Busy,
    TooSlow,
    NotPaired,
    NoCode,
    Handshake(String),
    Protocol(String),
}

impl Gateway {
    pub fn new(bus: Arc<EventBus>, hub: Arc<SessionHub>, store: Arc<RemoteStore>, host: Arc<dyn Host>, mac: Keypair, epoch: u64) -> Arc<Self> {
        let sent = Arc::new(SentBook::load(store.sent_path()));
        sent.keep_only(&store.saved().devices.into_iter().map(|d| d.id).collect());
        Arc::new(Self {
            bus,
            hub,
            store,
            host,
            mac,
            conns: Mutex::default(),
            handshakes: Arc::new(Semaphore::new(HANDSHAKES_AT_ONCE)),
            public_run: watch::Sender::new(0),
            public_listener: Mutex::new(None),
            next: AtomicU64::new(1),
            now: super::now_ms,
            ship_nonces: Default::default(),
            on_change: Mutex::new(None),
            epoch,
            shut: Default::default(),
            watchers: Mutex::default(),
            on_open: Mutex::new(None),
            suggester: Default::default(),
            cruiser: Default::default(),
            shells: Mutex::default(),
            sent,
            send_lines: Mutex::default(),
            drawers: Mutex::default(),
            starts: Mutex::default(),
        })
    }

    /// What Claude suggests for the chats as they are (see suggest.rs): the answer to Request::Suggest.
    /// A reviewed file's diff (Request::ReviewDiff). Slow the first time for a pull request (gh and git fetch it), so it runs
    /// beside the phone's other requests.
    async fn review_diff(&self, slot: String, path: String) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        let path = reviewed_path(&path)?.to_string();
        let host = self.host.clone();
        match self.hub.review_target(&slot) {
            // A file the review leaves alone (the phone asks this way for any file named in the chat's words, not only a
            // review page's): the chat's own change to it, or git's view of it, as Diff gives it.
            Some(target) => match host.review_diff(slot.clone(), path.clone(), target).await {
                Ok(d) if !d.lines().any(|l| l.starts_with("@@")) => host.diff(slot, path).await,
                other => other,
            },
            // Not reviewing anything that Lantern knows of: the chat's own change to the file, as Diff gives it. A review
            // started before Lantern last restarted is one (what it reviews is only known from the call as it happens).
            None => host.diff(slot, path).await.map_err(|e| format!("{e} (If this chat is reviewing a pull request or a branch: Lantern forgets which when it restarts, until Claude says it again.)")),
        }
        .map(serde_json::Value::String)
    }

    /// A file's change in a chat (Request::Diff). For a file the chat never edited the Mac asks git, so it runs beside the
    /// phone's other requests, with no limit of its own: a sheet of changed files asks for several at once.
    async fn file_diff(&self, slot: String, path: String, scope: Option<protocol::RemoteChangeScope>) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        let host = self.host.clone();
        match scope {
            None | Some(protocol::RemoteChangeScope::Chat) => host.diff(slot, path).await,
            // Read from git rather than the chat's own tracker: a path that climbs out with `..` is refused here, as a review's is.
            Some(scope) => {
                let path = reviewed_path(&path).map_err(|_| "That isn't a file in this chat's folder.".to_string())?.to_string();
                host.scoped_diff(slot, path, scope).await
            }
        }
        .map(serde_json::Value::String)
    }

    /// A Changes view's files (Request::Changes): git runs for them, so beside the phone's other requests, as Diff.
    async fn changes(&self, slot: String, scope: protocol::RemoteChangeScope) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        self.host.clone().changes(slot, scope).await.and_then(|c| serde_json::to_value(&c).map_err(|e| e.to_string()))
    }

    /// What may be told of the words of each open chat that Claude is told about (see `Host::chat_words`), asked of the host first:
    /// the digests are cut to a length, so what is private is hidden before they are made.
    async fn words_of_chats(&self) -> super::suggest::Words {
        let mut words = super::suggest::Words::new();
        for chat in self.hub.chats().into_iter().filter(|c| !self.hub.is_off_claude(&c.slot)) {
            words.insert(chat.slot.clone(), self.host.clone().chat_words(chat.slot).await);
        }
        words
    }

    async fn suggest(&self, refresh: bool) -> Result<serde_json::Value, String> {
        let host = self.host.clone();
        let projects = host.projects().await;
        let words = self.words_of_chats().await;
        let chats = super::suggest::digests(&self.hub, &words);
        let suggestions = self.suggester.get((self.now)(), &chats, &projects, refresh, |prompt| host.suggest_reply(prompt)).await?;
        serde_json::to_value(&suggestions).map_err(|e| e.to_string())
    }

    /// What Claude would do next in this one chat (Request::Cruise): the last few turns of it, a Sonnet call, and only
    /// drafts for this chat. Kept per chat by the Cruiser, so "Another" and a screen that comes back don't ask again at once.
    async fn cruise(&self, slot: String, refresh: bool) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        let host = self.host.clone();
        let words = host.chat_words(slot.clone()).await;
        let digest = super::suggest::cruise_digest(&self.hub, &slot, &words).ok_or("That chat isn't open on your Mac.")?;
        let suggestions = self.cruiser.get((self.now)(), &digest, refresh, |prompt| host.cruise_reply(prompt)).await?;
        serde_json::to_value(&suggestions).map_err(|e| e.to_string())
    }

    /// Where a message typed on a phone's Desk goes (Request::DeskRoute). The router is shown the Desk's open chats only, and a chat
    /// that runs on another provider than Claude by its id and project only (what is said there is never put to Claude); what it
    /// answers is checked against them, and a new chat's project against the user's projects. Nothing is sent from here.
    pub async fn desk_route(&self, desk: String, text: String) -> Result<serde_json::Value, String> {
        let (routing, chats, labels) = self.desk_shown(&desk, &text)?;
        let route = self.host.clone().desk_route(text.clone(), chats.clone(), labels).await;
        let answer = self.desk_act(route, text, &routing, &chats).await;
        serde_json::to_value(&answer).map_err(|e| e.to_string())
    }

    /// What the Desk is shown of Desk `desk` for a message: its open chats (one on another provider than Claude by its id and project
    /// only) and its projects' labels. Refused for an empty or too long message, or a Desk that isn't there.
    fn desk_shown(&self, desk: &str, text: &str) -> Result<(super::desk::Routing, Vec<crate::desk::Candidate>, Vec<String>), String> {
        if text.trim().is_empty() || text.len() > TEXT_MAX {
            return Err("That message is empty, or too long.".into());
        }
        let mut routing = self.hub.desk.routing(desk).ok_or("That Desk isn't on your Mac any more.")?;
        let chats: Vec<crate::desk::Candidate> = std::mem::take(&mut routing.chats)
            .into_iter()
            .filter(|c| self.hub.chat(&c.id).is_some())
            .collect();
        let labels: Vec<String> = routing.projects.iter().map(|(_, label)| label.clone()).collect();
        Ok((routing, chats, labels))
    }

    /// The router's (or the talking Desk's) choice for `question`, checked against the Desk's chats and the user's projects, as
    /// the phone is told it: a search or a question about how things stand is done here.
    async fn desk_act(&self, route: crate::desk::Route, question: String, routing: &super::desk::Routing, chats: &[crate::desk::Candidate]) -> protocol::RemoteDeskRoute {
        use crate::desk::Route;
        use protocol::RemoteDeskRoute as R;
        let first = |chats: &[crate::desk::Candidate]| chats.iter().take(3).map(|c| c.id.clone()).collect::<Vec<_>>();
        let host = self.host.clone();
        match route {
            Route::Route { chat } if chats.iter().any(|c| c.id == chat) => R::Chat { slot: chat },
            Route::Start { project, workflow } => {
                let folder = routing.projects.iter().find(|(_, label)| *label == project).map(|(folder, _)| folder.clone());
                let known = host.projects().await;
                match (folder.filter(|f| known.iter().any(|(k, _)| k == f)), protocol::RemoteWorkflow::parse(&workflow)) {
                    (Some(project), Some(workflow)) if workflow != protocol::RemoteWorkflow::Team => R::Start { project, workflow },
                    _ => R::Ask { slots: first(chats), unsure: true },
                }
            }
            Route::Ask { chats: picked, unsure } => R::Ask { slots: picked.into_iter().filter(|id| chats.iter().any(|c| c.id == *id)).collect(), unsure },
            Route::Search { terms } => match self.desk_found(&terms, routing).await {
                Ok(found) => R::Search { terms, hits: found.into_iter().take(5).map(|(hit, _)| hit).collect(), failed: false },
                Err(_) => R::Search { terms, hits: vec![], failed: true },
            },
            // Answered here, from the Desk's chats about it, open or past: only the user is shown it.
            // A chat that ran on another provider is never read for it: nothing said there is put to Claude.
            Route::Answer { terms } => match self.desk_found(&terms, routing).await.map(|found| {
                found.into_iter().take(crate::desk::ANSWER_CHATS).collect::<Vec<_>>()
            }) {
                Ok(found) if found.is_empty() => R::Answer { terms, text: String::new(), sources: vec![], error: None },
                Ok(found) => {
                    let (sources, chats): (Vec<_>, Vec<_>) = found.into_iter().unzip();
                    match host.desk_answer(question, chats).await {
                        Ok(text) => R::Answer { terms, text, sources, error: None },
                        Err(e) => R::Answer { terms, text: String::new(), sources, error: Some(e) },
                    }
                }
                Err(e) => R::Answer { terms, text: String::new(), sources: vec![], error: Some(e) },
            },
            Route::Route { .. } => R::Ask { slots: first(chats), unsure: true },
        }
    }

    /// What the Desk says back to a message typed on a phone's Desk, and what it does (Request::DeskTalk). What it does is checked
    /// as the router's choice is; when that can't be done, what it said is dropped (it may say it did what wasn't).
    pub async fn desk_talk(&self, desk: String, text: String, history: Vec<protocol::RemoteDeskExchange>) -> Result<serde_json::Value, String> {
        use crate::desk::Route;
        let (routing, chats, labels) = self.desk_shown(&desk, &text)?;
        let history: Vec<crate::desk::Exchange> = history.into_iter().rev().take(crate::desk::HISTORY_MAX).rev().map(|h| crate::desk::Exchange { you: h.you, desk: h.desk }).collect();
        let talk = self.host.clone().desk_talk(desk.clone(), text.clone(), history, chats.clone(), labels).await;
        let picked_ask = matches!(talk.route, Some(Route::Ask { .. }));
        let route = match talk.route {
            Some(route) => Some(self.desk_act(route, text, &routing, &chats).await),
            None => None,
        };
        let fell_back = matches!(route, Some(protocol::RemoteDeskRoute::Ask { unsure: true, .. })) && !picked_ask;
        let say = if fell_back { String::new() } else { talk.say };
        serde_json::to_value(protocol::RemoteDeskTalk { say, route }).map_err(|e| e.to_string())
    }

    /// What came back from the chat a phone's Desk message went to (Request::DeskReply): the turn the message started after the
    /// chat's event `after`, once finished, summed up. Only a chat on that Desk, of any provider; what the summary is made from is hidden with the chat's endpoints' words first (see `Host::chat_words`), or not made while a key can't be read.
    pub async fn desk_reply(&self, desk: String, slot: String, text: String, after: u64) -> Result<serde_json::Value, String> {
        use protocol::RemoteDeskReply as R;
        // A reply that can't be found any more is said once, as final: the phone stops asking.
        let gone = |why: &str| serde_json::to_value(R { done: true, failed: false, off: false, summary: None, full: String::new(), error: Some(why.to_string()) }).map_err(|e| e.to_string());
        let on_desk = self.hub.desk.routing(&desk).is_some_and(|r| r.chats.iter().any(|c| c.id == slot));
        let Some(since) = self.hub.since(&slot, after).filter(|_| on_desk) else { return gone("That chat isn't on this Desk any more: open it to see what it said.") };
        // The events right after the message aren't kept any more (a long turn): its start can't be found.
        let (events, dropped) = match since {
            super::hub::Since::Events(events) => (events, false),
            super::hub::Since::TooOld { kept } => (kept, true),
        };
        let waiting = R { done: false, failed: false, off: false, summary: None, full: String::new(), error: None };
        let Some(replied) = crate::desk::reply_in(events.iter().map(|e| (e.seq, &e.event)), &text, after) else {
            return if dropped { gone("It ran long, so the Desk can't sum it up: open the chat to see it.") } else { serde_json::to_value(waiting).map_err(|e| e.to_string()) };
        };
        let answer = if replied.said.trim().is_empty() {
            R { done: true, failed: replied.failed, off: false, summary: Some(if replied.failed { "It failed without saying why.".into() } else { "It finished without saying anything.".into() }), full: String::new(), error: None }
        } else {
            // Claude or Codex reads it, so what is private to the chat's endpoints is hidden first, and before it is cut to a length
            // (a key at the cut would be left in halves); what comes back to the phone is the same, as it is told to Claude later.
            match self.host.clone().chat_words(slot).await {
                Err(why) => R { done: true, failed: replied.failed, off: false, summary: None, full: String::new(), error: Some(why) },
                Ok(words) => {
                    let full: String = crate::endpoints::hide(replied.said, &words).chars().take(DESK_FULL_MAX).collect();
                    match self.host.clone().desk_summary(crate::endpoints::hide(text, &words), full.clone()).await {
                        Ok(summary) => R { done: true, failed: replied.failed, off: false, summary: Some(summary), full, error: None },
                        Err(e) => R { done: true, failed: replied.failed, off: false, summary: None, full, error: Some(e) },
                    }
                }
            }
        };
        serde_json::to_value(answer).map_err(|e| e.to_string())
    }

    /// The past chats of a Desk's projects that say `terms`, newest first, the first few: as a phone is shown them, and as the
    /// Desk's answer reads them.
    async fn desk_found(&self, terms: &str, routing: &super::desk::Routing) -> Result<Vec<(protocol::RemoteDeskHit, crate::desk::PastChat)>, String> {
        let found = self.host.clone().desk_search(terms.to_string()).await?;
        let open = self.hub.chats();
        Ok(found
            .into_iter()
            .filter(|h| routing.has_folder(&h.folder))
            .take(20)
            .map(|h| {
                let title: String = h.title.iter().map(|p| p.text.as_str()).collect();
                let hit = protocol::RemoteDeskHit {
                    title: title.clone(),
                    project: h.project.clone(),
                    updated_ms: h.updated_ms,
                    snippet: h.snippets.first().map(|s| s.pieces.iter().map(|p| p.text.as_str()).collect()).unwrap_or_default(),
                    slot: open.iter().find(|c| c.session_id.as_deref() == Some(h.id.as_str())).map(|c| c.slot.clone()),
                };
                (hit, crate::desk::PastChat { id: h.id, folder: h.folder, title, project: h.project })
            })
            .collect())
    }

    /// Starts a chat for `device` in `project` with `text`: the answer to Request::NewChat. The folder must be exactly one
    /// of the projects, and the phone may only start so many. A start the phone named (`start_id`) is made once: asked again
    /// (its answer was lost, or it timed out on the phone while the Mac went on), it is the chat already made, and it doesn't
    /// count again against the limit.
    #[allow(clippy::too_many_arguments)]
    async fn start_chat(&self, device: &str, project: String, text: String, permissions: Option<protocol::RemotePermissions>, preset: Option<String>, workflow: Option<protocol::RemoteWorkflow>, provider: Option<String>, images: Option<Vec<protocol::RemoteImage>>, model: NewChatModel, start_id: Option<String>) -> Result<serde_json::Value, String> {
        let Some(start_id) = start_id else {
            return self.make_chat(device, project, text, permissions, preset, workflow, provider, images, model, false).await;
        };
        if !valid_start_id(&start_id) {
            return Err("That chat has no proper id.".into());
        }
        let named = {
            let mut starts = self.starts.lock().unwrap();
            let mine = starts.entry(device.to_string()).or_default();
            match mine.iter().find(|(id, _)| *id == start_id) {
                Some((_, named)) => named.clone(),
                None => {
                    let named: NamedStart = Arc::default();
                    mine.push_back((start_id.clone(), named.clone()));
                    if mine.len() > STARTS_MAX {
                        mine.pop_front();
                    }
                    named
                }
            }
        };
        // One at a time per start: a second ask waits here for the first, and then has its chat.
        let mut made = named.lock_owned().await;
        if let Some(slot) = made.as_ref() {
            return serde_json::to_value(protocol::StartedChat { slot: slot.clone() }).map_err(|e| e.to_string());
        }
        let making = self.chat_to_make(device, project, text, permissions, preset, workflow, provider, images, model, true).await?;
        // Made on its own, not as part of this connection: the phone's link may drop while the window makes the chat (a phone back
        // from the pocket, or changing networks). It used to be dropped with the link, the window made the chat all the same, and
        // nothing kept which chat that was: Try again made a second one, and the first stayed empty. Now what the window answers
        // is kept for the start, and an ask over the next connection waits here for it.
        let slot = tokio::spawn(async move {
            let slot = making.await;
            if let Ok(slot) = &slot {
                *made = Some(slot.clone());
            }
            slot
        })
        .await
        .map_err(|_| "Your Mac didn't start the chat.".to_string())??;
        serde_json::to_value(protocol::StartedChat { slot }).map_err(|e| e.to_string())
    }

    #[allow(clippy::too_many_arguments)]
    async fn make_chat(&self, device: &str, project: String, text: String, permissions: Option<protocol::RemotePermissions>, preset: Option<String>, workflow: Option<protocol::RemoteWorkflow>, provider: Option<String>, images: Option<Vec<protocol::RemoteImage>>, model: NewChatModel, named: bool) -> Result<serde_json::Value, String> {
        let slot = self.chat_to_make(device, project, text, permissions, preset, workflow, provider, images, model, named).await?.await?;
        serde_json::to_value(protocol::StartedChat { slot }).map_err(|e| e.to_string())
    }

    /// Checks what a phone asked to start, and gives the window's making of it, not yet begun (see `start_chat`).
    #[allow(clippy::too_many_arguments)]
    async fn chat_to_make(&self, device: &str, project: String, text: String, permissions: Option<protocol::RemotePermissions>, preset: Option<String>, workflow: Option<protocol::RemoteWorkflow>, provider: Option<String>, images: Option<Vec<protocol::RemoteImage>>, model: NewChatModel, named: bool) -> Result<BoxFut<Result<String, String>>, String> {
        // With no message, a phone that named its start sends the first one itself once the chat is there. Unnamed, a chat needs its message.
        let sends_first = named && text.trim().is_empty();
        check_new_chat(&project, &text, sends_first)?;
        if sends_first && images.as_ref().is_some_and(|i| !i.is_empty()) {
            return Err("Send the photos with the chat's first message.".into());
        }
        let images = images.unwrap_or_default();
        protocol::check_images(&images)?;
        // A plain chat unless Step by step was asked for: a team is started and led on the Mac.
        let workflow = workflow.unwrap_or(protocol::RemoteWorkflow::Chat);
        if workflow == protocol::RemoteWorkflow::Team {
            return Err(TEAM_ON_MAC.into());
        }
        // Ask unless the phone asked for Auto and the Mac lets phones have it.
        let permissions = permissions.unwrap_or(protocol::RemotePermissions::Ask);
        self.check_choice(permissions, preset.as_deref())?;
        self.check_provider(provider.as_deref(), permissions, preset.as_deref())?;
        self.check_model(provider.as_deref(), preset.as_deref(), &model)?;
        self.check_account(provider.as_deref(), model.account.as_deref())?;
        // The phone names a folder; whether it is one of the user's projects is decided here, by exact match.
        if !self.host.projects().await.iter().any(|(folder, _)| *folder == project) {
            return Err("That isn't one of your projects.".into());
        }
        Ok(self.host.new_chat(project, text, device.to_string(), permissions, preset, workflow, provider, images, model))
    }

    /// One piece of an artifact's text (Request::ArtifactPiece). `held` is this connection's: the whole cleaned text is kept
    /// between pieces, and read off the async threads, one reading at a time.
    async fn artifact_piece(&self, held: Arc<tokio::sync::Mutex<Pieces>>, slot: String, name: String, from: u64, version: Option<String>, pictures: bool) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        artifact_name(&name)?;
        if version.as_ref().is_some_and(|v| v.len() > ARTIFACT_VERSION_MAX) {
            return Err("That isn't an artifact.".into());
        }
        let folder = self.host.artifact_folder(slot).await?;
        let mut held = held.lock_owned().await;
        let piece = tokio::task::spawn_blocking(move || held.read_as(&folder, &name, from, version.as_deref(), pictures, std::time::Instant::now()))
            .await
            .map_err(|_| "Your Mac couldn't read that artifact.".to_string())??;
        serde_json::to_value(protocol::RemoteArtifactPiece { text: piece.text, next: piece.next, total: piece.total, version: piece.version }).map_err(|e| e.to_string())
    }

    /// One piece of a picture lying beside a page (Request::ArtifactPicture), read (and narrowed to the phone's width) off the
    /// async threads. Asked for under the same conditions as the page.
    async fn artifact_picture(&self, held: Pictures, slot: String, name: String, from: u64, version: Option<String>, width: u32) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        artifact_name(&name)?;
        if version.as_ref().is_some_and(|v| v.len() > ARTIFACT_VERSION_MAX) {
            return Err("That isn't an artifact.".into());
        }
        let folder = self.host.artifact_folder(slot).await?;
        let piece = tokio::task::spawn_blocking(move || held.read(&folder, &name, from, version.as_deref(), width, std::time::Instant::now()))
            .await
            .map_err(|_| "Your Mac couldn't read that picture.".to_string())??;
        let data = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &piece.data);
        serde_json::to_value(protocol::RemoteArtifactPicture { data, next: piece.next, total: piece.total, version: piece.version, media_type: piece.media_type.into() }).map_err(|e| e.to_string())
    }

    /// Does a step of the user's work for `device` (Request::WorkStep). The phone names the item and the state it saw it in, nothing
    /// else: what is sent is written on the Mac. A step that moved on since, and an item with no step, are refused.
    async fn work_step(&self, key: String, sig: String) -> Result<serde_json::Value, String> {
        let item = self.hub.work.find(&key).ok_or("That isn't on your Mac's list any more. Look again.")?;
        if item.sig != sig {
            return Err("That moved on since you looked. Look again.".into());
        }
        if item.next.is_none() {
            return Err("There is nothing to do for that.".into());
        }
        let (kind, to) = self.host.work_step(key, sig).await?;
        if !matches!(kind.as_str(), "sent" | "started") {
            return Err("Your Mac answered in a way this phone doesn't know.".into());
        }
        serde_json::to_value(protocol::RemoteWorkStep { kind, to: to.chars().take(120).collect() }).map_err(|e| e.to_string())
    }

    /// The chat's project's pull requests (Request::Pulls), as the Mac's window lays them out.
    async fn pulls(&self, slot: String, fresh: bool) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        let pulls = self.host.pulls(slot, fresh).await?;
        serde_json::to_value(pulls).map_err(|e| e.to_string())
    }

    /// Does a Pull requests step (Request::PullStep). The phone sends only the key it was shown; the window looks again and writes
    /// the message itself, so nothing the phone says goes into a chat.
    async fn pull_step(&self, slot: String, key: String) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        if key.is_empty() || key.len() > PULL_KEY_MAX || key.chars().any(char::is_control) {
            return Err("That isn't a step your Mac showed.".into());
        }
        let said = self.host.pull_step(slot, key).await?;
        Ok(serde_json::Value::String(said.chars().take(200).collect()))
    }

    /// The chat's project's dashboards (Request::Dashboards).
    async fn dashboards(&self, slot: String) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        let list = self.host.dashboards(slot).await?;
        serde_json::to_value(list).map_err(|e| e.to_string())
    }

    /// Trusts a dashboard as the phone showed it (Request::DashboardTrust): the file must be a dashboard's name, and the Mac trusts
    /// only the bytes `hash` names, which it checks against the file as it is now. The phone has asked Face ID.
    async fn dashboard_trust(&self, slot: String, file: String, hash: String) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        let name_ok = file.ends_with(".json") && !file.starts_with('.') && file.len() <= 200 && !file.contains(['/', '\\']) && !file.chars().any(char::is_control);
        if !name_ok || hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("That isn't a dashboard your Mac showed.".into());
        }
        self.host.dashboard_trust(slot, file, hash).await.map(|()| serde_json::Value::Null)
    }

    /// Whether a phone that said `said` may ask about the project `folder`: only one of the Mac's own, and only a phone that can show
    /// the card (an older one never asks, and one that does is refused rather than answered).
    async fn ship_project(&self, said: bool, folder: &str) -> Result<(), String> {
        if !said {
            return Err(OLD_PHONE_SHIP.into());
        }
        if !super::single::folder_ok(folder) || !self.host.projects().await.iter().any(|(f, _)| f == folder) {
            return Err("That project isn't on your Mac any more.".into());
        }
        Ok(())
    }

    /// A project's release card (Request::Ship).
    /// What the app a waiting Knobs card holds looks like (Request::TweakPreview), for a phone that says it can show it.
    /// Request::MessagePicture.
    async fn message_picture(&self, slot: String, record: String, index: u32, count: u32) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        if !crate::pictures::is_id(&record) {
            return Err("That isn't a message.".into());
        }
        let (index, count) = (index as usize, count as usize);
        if count > crate::pictures::IN_ONE_RECORD || index >= count {
            return Err("That message has no such picture.".into());
        }
        let picture = self.host.message_picture(slot, record, index, count).await?;
        serde_json::to_value(picture).map_err(|e| e.to_string())
    }

    async fn tweak_preview(&self, shape: bool, video: bool, slot: String, request_id: String, replay: bool) -> Result<serde_json::Value, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        if !shape {
            return Err("Update Lantern on your phone to see this.".into());
        }
        let look = self.host.tweak_preview(&slot, &request_id, replay, video).await?;
        serde_json::to_value(protocol::RemoteTweakPreview::from(look)).map_err(|e| e.to_string())
    }

    async fn ship(&self, said: bool, folder: String) -> Result<serde_json::Value, String> {
        self.ship_project(said, &folder).await?;
        let card = self.host.ship_card(folder).await?;
        serde_json::to_value(card).map_err(|e| e.to_string())
    }

    /// The one-time code a start needs (Request::ShipPrepare): asked right after the phone's Face ID, for one offer's token. Only for
    /// a token shaped like the Mac's; whether the offer still stands is the start's to check.
    async fn ship_prepare(&self, said: bool, device: &str, folder: String, token: String) -> Result<serde_json::Value, String> {
        self.ship_project(said, &folder).await?;
        if !ship_phone::token_ok(&token) {
            return Err("That isn't an offer your Mac showed.".into());
        }
        let nonce = self.ship_nonces.issue(device, &folder, &token, (self.now)())?;
        serde_json::to_value(protocol::RemoteShipConfirm { nonce }).map_err(|e| e.to_string())
    }

    /// Starts a ship or a publish (Request::ShipStart). Only those two, only with a token shaped like the Mac's, only with the one-time
    /// code this phone was just given for exactly this offer, and a `which` only a ship has: whatever else a phone sends never reaches
    /// the app. The app checks the token against what it would run now.
    #[allow(clippy::too_many_arguments)]
    async fn ship_start(&self, said: bool, device: &str, folder: String, action: String, which: Option<String>, token: String, nonce: String) -> Result<serde_json::Value, String> {
        self.ship_project(said, &folder).await?;
        if !ship_phone::phone_may(&action) {
            return Err("A phone can start a ship or a publish. Install and roll back are done on your Mac.".into());
        }
        let which_ok = matches!((action.as_str(), which.as_deref()), ("ship", Some("both" | "mac" | "phone")) | ("publish", None));
        if !which_ok || !ship_phone::token_ok(&token) {
            return Err("That isn't an offer your Mac showed.".into());
        }
        // Used up here, before anything runs: a second start with the same code, or one with no confirm before it, is refused.
        if !self.ship_nonces.take(device, &folder, &token, &nonce, (self.now)()) {
            return Err("Confirm on your phone again: this start wasn't confirmed just now.".into());
        }
        self.host.ship_start(folder, action, which, token).await.map(|()| serde_json::Value::Null)
    }

    /// Stops the project's release that is running (Request::ShipStop).
    async fn ship_stop(&self, said: bool, folder: String) -> Result<serde_json::Value, String> {
        self.ship_project(said, &folder).await?;
        self.host.ship_stop(folder).await.map(|stopped| serde_json::json!(stopped))
    }

    /// Registers the push token of a phone's Ship Live Activity for a project, or forgets it (Request::ShipLive).
    async fn ship_live(&self, said: bool, device: &str, folder: String, token: Option<String>) -> Result<serde_json::Value, String> {
        self.ship_project(said, &folder).await?;
        if !self.store.ship_live.register(device, &folder, token.as_deref(), (self.now)()) {
            return Err("That isn't a card your Mac can update.".into());
        }
        self.store.ship_live.changed.notify_one();
        Ok(serde_json::Value::Null)
    }

    /// Runs or declines web Claude's card `id` (Request::WebRun). Only a card that waits now. The project the phone picked is checked
    /// by the Mac against its own.
    async fn web_run(&self, id: String, run: bool, project: Option<String>) -> Result<serde_json::Value, String> {
        if !self.hub.web.waits(&id) {
            return Err("That was answered already, on your Mac or another phone.".into());
        }
        self.host.web_run(id, run, project).await.map(|()| serde_json::Value::Null)
    }

    /// Whether a phone may start a chat on the model and effort it asks for: only one the window listed for where it runs (never a
    /// name the phone made up), and never with a preset, which is a model of its own for each role. With no provider named, the chat
    /// is on the project's own, which only the window knows: a model is taken then only when Claude Code is the only provider.
    fn check_model(&self, provider: Option<&str>, preset: Option<&str>, chosen: &NewChatModel) -> Result<(), String> {
        if chosen.model.is_none() && chosen.effort.is_none() {
            return Ok(());
        }
        if preset.is_some() {
            return Err("Pick a model or a preset, not both.".into());
        }
        let id = match provider {
            Some(id) => id,
            None if self.hub.providers().is_empty() => "claude",
            None => return Err("Pick where it runs to pick its model.".into()),
        };
        let listed = self.hub.models();
        let Some(models) = listed.iter().find(|m| m.provider == id) else { return Err("Your Mac didn't list that provider's models. Update Lantern on it.".into()) };
        let model = match chosen.model.as_deref() {
            Some(m) => Some(models.models.iter().find(|l| l.value == m).ok_or("That isn't one of its models.")?),
            None => None,
        };
        if let Some(effort) = chosen.effort.as_deref() {
            // The model's own levels; with none chosen, any its provider's models take (the window checks the one it runs).
            let takes = match model {
                Some(m) => m.effort_levels.iter().any(|l| l == effort),
                None => models.models.iter().any(|m| m.effort_levels.iter().any(|l| l == effort)),
            };
            if !takes {
                return Err("That model has no such effort.".into());
            }
        }
        Ok(())
    }

    /// Whether a phone may put a chat on this Claude account: only one the window listed (never an id the phone made up, which the
    /// Mac would look up as a folder), and only for a chat on Claude Code: an account is Claude Code's login, and none of another
    /// provider's. With no provider named the chat is on the project's own, which the window checks (it starts on Claude if that
    /// one can't be answered from a phone).
    fn check_account(&self, provider: Option<&str>, account: Option<&str>) -> Result<(), String> {
        let Some(id) = account else { return Ok(()) };
        if provider.is_some_and(|p| p != "claude") {
            return Err("An account is for a chat on Claude Code.".into());
        }
        if !self.hub.accounts().iter().any(|a| a.id == id) {
            return Err("That isn't one of your accounts.".into());
        }
        Ok(())
    }

    /// Whether a phone may start a chat where it asks to: only on a provider the window listed (never a name the phone made up),
    /// and not on Auto or a Claude preset where that provider has none: the phone's sheet doesn't offer them, and a request that
    /// does is refused in words rather than quietly run as something else. None is the project's own, whatever that is.
    fn check_provider(&self, provider: Option<&str>, permissions: protocol::RemotePermissions, preset: Option<&str>) -> Result<(), String> {
        let Some(id) = provider else { return Ok(()) };
        let listed = self.hub.providers();
        let Some(p) = listed.iter().find(|p| p.id == id) else { return Err("That isn't one of your providers.".into()) };
        if permissions == protocol::RemotePermissions::Auto && !p.auto {
            return Err(format!("{} has no Auto mode: it asks before it acts.", p.name));
        }
        if preset.is_some() && !p.presets {
            return Err(format!("{} runs on its own model: the presets don't apply to it.", p.name));
        }
        Ok(())
    }

    /// Whether a phone may choose this for a chat: Auto only when the Mac's setting lets phones use it (read here, from what the
    /// user saved, never from what the phone says), and a preset only if it is one the window listed.
    fn check_choice(&self, permissions: protocol::RemotePermissions, preset: Option<&str>) -> Result<(), String> {
        if permissions == protocol::RemotePermissions::Auto && !self.store.saved().allow_phone_auto {
            return Err(AUTO_OFF.into());
        }
        if let Some(p) = preset {
            if !self.hub.presets().iter().any(|x| x.id == p) {
                return Err("That isn't one of your presets.".into());
            }
        }
        Ok(())
    }

    /// The chat, if it can be switched now: listed, awake and doing nothing. Switching restarts its claude, which would drop
    /// what it is doing and withdraw a question it asked.
    fn switchable(&self, slot: &str) -> Result<super::hub::ChatInfo, String> {
        use super::hub::ChatStatus as S;
        let chat = self.hub.chat(slot).ok_or("That chat isn't open on your Mac.")?;
        match chat.status {
            S::Idle => Ok(chat),
            S::Working | S::NeedsYou => Err("Claude is busy in this chat. Change it once it has finished.".into()),
            S::Asleep => Err("This chat is asleep. Wake it first.".into()),
            S::Ended => Err("This chat has stopped.".into()),
        }
    }

    /// The chat, and whether its change waits for it: an idle chat is switched now, as before; one that is working or waiting on
    /// the user is too only when the phone said `when` (the window holds the change: see Host::queue_switch). Never over background
    /// tasks, which the restart would stop with nobody at the Mac to ask.
    fn switch_target(&self, slot: &str, when: Option<protocol::RemoteWhen>) -> Result<(super::hub::ChatInfo, bool), String> {
        use super::hub::ChatStatus as S;
        let Some(_) = when else { return self.switchable(slot).map(|c| (c, false)) };
        let chat = self.hub.chat(slot).ok_or("That chat isn't open on your Mac.")?;
        match chat.status {
            S::Idle => Ok((chat, false)),
            S::Working | S::NeedsYou if self.hub.has_background(slot) => Err("This chat has background tasks running, which switching would stop.".into()),
            S::Working | S::NeedsYou => Ok((chat, true)),
            S::Asleep => Err("This chat is asleep. Wake it first.".into()),
            S::Ended => Err("This chat has stopped.".into()),
        }
    }

    /// Puts a message `device` sends to `slot` in that chat's line from this phone (see send_line), checked first; resolves once it
    /// went, or with why not.
    fn queue_send(&self, device: &str, slot: String, text: String, client_id: String, images: Option<Vec<protocol::RemoteImage>>) -> Result<tokio::sync::oneshot::Receiver<Result<(), String>>, String> {
        self.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
        let images = images.unwrap_or_default();
        // Pictures may be all there is to a message.
        if (text.trim().is_empty() && images.is_empty()) || text.len() > TEXT_MAX {
            return Err("That message is empty, or too long.".into());
        }
        if client_id.is_empty() || client_id.len() > 64 || !client_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err("That message has no proper id.".into());
        }
        protocol::check_images(&images)?;
        let (done, went) = tokio::sync::oneshot::channel();
        let host = self.host.clone();
        let by = format!("{device}:{client_id}");
        let target = slot.clone();
        let send: Box<dyn FnOnce() -> BoxFut<Result<(), String>> + Send> = Box::new(move || host.send(target, text, by, images));
        let job = SendJob { client_id, send, done };
        let key = format!("{device}\u{1f}{slot}");
        let mut lines = self.send_lines.lock().unwrap();
        let job = match lines.get(&key) {
            Some(line) => match line.send(job) {
                Ok(()) => return Ok(went),
                Err(mpsc::error::SendError(job)) => job,
            },
            None => job,
        };
        let line = send_line(self.sent.clone(), device.to_string());
        let _ = line.send(job);
        lines.insert(key, line);
        Ok(went)
    }

    /// Whether a phone follows the chat right now.
    pub fn watched(&self, slot: &str) -> bool {
        self.watchers.lock().unwrap().get(slot).is_some_and(|n| *n > 0)
    }

    /// What to do when a phone opens a chat (the notifier forgets what it pushed about it).
    pub fn on_open(&self, f: OnOpen) {
        *self.on_open.lock().unwrap() = Some(f);
    }

    fn watch(&self, slot: &str) {
        *self.watchers.lock().unwrap().entry(slot.to_string()).or_insert(0) += 1;
    }

    fn unwatch(&self, slot: &str) {
        let mut w = self.watchers.lock().unwrap();
        if let Some(n) = w.get_mut(slot) {
            *n = n.saturating_sub(1);
            if *n == 0 {
                w.remove(slot);
            }
        }
    }

    fn is_shut(&self) -> bool {
        self.shut.load(Ordering::SeqCst)
    }

    pub fn on_change(&self, f: OnChange) {
        *self.on_change.lock().unwrap() = Some(f);
    }

    fn changed(&self) {
        let f = self.on_change.lock().unwrap().clone();
        if let Some(f) = f {
            f();
        }
    }

    /// Takes a phone's connection: it is let in, or closed.
    pub fn accept(self: &Arc<Self>, link: Link) {
        if self.is_shut() {
            return;
        }
        let me = self.clone();
        tokio::spawn(async move {
            let _ = me.serve(link, None).await;
        });
    }

    /// Serves the public way on `listener` (on 127.0.0.1, where Tailscale Funnel hands over what comes from the internet).
    /// Only phones already paired get in: pairing is refused here, so a code on screen can't be guessed at from outside. Its
    /// limits are its own, so strangers can't take the places of phones on the local way. Aborting the task ends every
    /// connection that came through it.
    pub fn serve_public(self: &Arc<Self>, listener: tokio::net::TcpListener) -> tokio::task::JoinHandle<()> {
        self.serve_public_with(listener, super::transport::PUBLIC)
    }

    pub fn serve_public_with(self: &Arc<Self>, listener: tokio::net::TcpListener, limits: super::transport::Limits) -> tokio::task::JoinHandle<()> {
        self.close_public();
        let run = Run(self.clone(), *self.public_run.borrow());
        let task = super::transport::serve_public(listener, limits, move |link, gate| {
            // The whole guard is the closure's, so it goes when the listener does.
            let run = &run;
            let gw = run.0.clone();
            if gw.is_shut() {
                return;
            }
            let public = Public { gate, run: run.1 };
            tokio::spawn(async move {
                let _ = gw.serve(link, Some(public)).await;
            });
        });
        *self.public_listener.lock().unwrap() = Some(task.abort_handle());
        if self.is_shut() {
            task.abort();
        }
        task
    }

    fn close_public(&self) {
        self.public_run.send_modify(|n| *n += 1);
        for c in self.conns.lock().unwrap().values().filter(|c| c.public) {
            let _ = c.kill.send(true);
        }
    }

    /// Lets go of the phones connected directly: they come straight back, and learn what the Welcome says now.
    pub fn disconnect_direct(&self) {
        for c in self.conns.lock().unwrap().values().filter(|c| !c.public) {
            let _ = c.kill.send(true);
        }
    }

    /// The device ids of the phones connected now.
    pub fn connected(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.conns.lock().unwrap().values().map(|c| c.device.clone()).collect();
        ids.sort();
        ids.dedup();
        ids
    }

    /// A phone was removed: it is disconnected, and what it sent is let go.
    pub fn forget_device(&self, device: &str) {
        self.disconnect_device(device);
        self.sent.keep_only(&self.store.saved().devices.into_iter().map(|d| d.id).filter(|id| id != device).collect());
    }

    /// Closes every connection of a device (it was removed).
    pub fn disconnect_device(&self, device: &str) {
        for c in self.conns.lock().unwrap().values().filter(|c| c.device == device) {
            let _ = c.kill.send(true);
        }
    }

    /// Closes every connection, and lets nothing in from now on (Remote control was turned off).
    pub fn disconnect_all(&self) {
        self.shut.store(true, Ordering::SeqCst);
        if let Some(listener) = self.public_listener.lock().unwrap().take() {
            listener.abort();
        }
        for c in self.conns.lock().unwrap().values() {
            let _ = c.kill.send(true);
        }
    }

    async fn serve(self: Arc<Self>, mut link: Link, public: Option<Public>) -> Result<(), Refused> {
        // The public way has places of its own (held by its Gate), so it takes none of these.
        let permit = match public {
            Some(_) => None,
            None => Some(self.handshakes.clone().try_acquire_owned().map_err(|_| Refused::Busy)?),
        };
        let run = public.as_ref().map(|p| p.run);
        let gate = public.map(|p| p.gate);
        let wait = gate.as_ref().map_or(HANDSHAKE_WAIT, |g| g.wait);
        let mut runs = self.public_run.subscribe();
        if run.is_some_and(|r| *runs.borrow_and_update() != r) {
            return Err(Refused::NotPaired);
        }
        let entered = tokio::select! {
            r = tokio::time::timeout(wait, self.come_in(&mut link, gate)) => r.map_err(|_| Refused::TooSlow)??,
            // The public way closed while it was on its way in.
            _ = runs.changed(), if run.is_some() => return Err(Refused::NotPaired),
        };
        let (device, mut channel, features) = entered;
        let said = |name: &str| features.iter().any(|f| f == name);
        let (extras, desk, single, work) = (said(protocol::PHONE_EXTRAS), said(protocol::PHONE_DESK), said(protocol::PHONE_SINGLE), said(protocol::PHONE_WORK));
        let web = said(protocol::PHONE_WEB);
        let shape = said(protocol::SHAPE_IT_LIVE);
        let clips = said(protocol::TWEAK_VIDEO);
        let ship = said(protocol::PHONE_SHIP);
        let widgets = said(protocol::PHONE_WIDGETS);
        let touch = said(protocol::PHONE_WIDGET_TOUCH);
        drop(permit);
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (kill, mut killed) = watch::channel(false);
        self.conns.lock().unwrap().insert(id, Conn { device: device.clone(), kill, public: run.is_some() });
        // Removed in the meantime (between its key being checked and now), or Remote control turned off: it doesn't stay.
        if self.is_shut() || run.is_some_and(|r| *self.public_run.borrow() != r) || self.store.saved().devices.iter().all(|d| d.id != device) {
            self.conns.lock().unwrap().remove(&id);
            return Err(Refused::NotPaired);
        }
        self.store.seen(&device, (self.now)());
        self.changed();
        {
            let mut drawers = self.drawers.lock().unwrap();
            if widgets { drawers.insert(device.clone(), touch) } else { drawers.remove(&device) };
        }
        let mut session = Session { gw: &self, device: device.clone(), extras, shape, clips, ship, widgets, provider_usage: said("provider_usage"), last_provider_usage: Vec::new(), desk, last_desk: None, single, last_single: None, work, last_work: None, web, last_web: None, last_plan: None, subscribed: HashMap::new(), unnamed: HashSet::new(), last_chats: Vec::new(), pieces: Arc::default(), pictures: Pictures::default() };
        let _ = session.run(&mut link, &mut channel, &mut killed).await;
        self.conns.lock().unwrap().remove(&id);
        self.store.seen(&device, (self.now)());
        self.changed();
        Ok(())
    }

    /// Whether the phone a message is from said, the last time it came in, that it draws widgets. `sent_by` is the
    /// message's sender as Lantern has it: the phone's id, with the message's after a ':' (see queue_send).
    pub fn draws_widgets(&self, sent_by: &str) -> bool {
        self.widget_phone(sent_by).is_some()
    }

    /// Whether that phone also said it runs a widget's script, so a finger can work one.
    pub fn runs_widgets(&self, sent_by: &str) -> bool {
        self.widget_phone(sent_by) == Some(true)
    }

    fn widget_phone(&self, sent_by: &str) -> Option<bool> {
        let device = sent_by.split(':').next().unwrap_or(sent_by);
        self.drawers.lock().unwrap().get(device).copied()
    }

    /// The public name to tell a phone, while "Reach this Mac from anywhere" is on.
    fn anywhere(&self) -> Option<String> {
        let saved = self.store.saved();
        saved.anywhere_name.filter(|_| saved.anywhere)
    }

    /// The handshake, then the phone's hello: who it is, once it has proved it, and what it said it can read.
    async fn come_in(&self, link: &mut Link, gate: Option<super::transport::Gate>) -> Result<(String, Channel, Vec<String>), Refused> {
        let mode = recv(link).await.ok_or(Refused::Protocol("closed".into()))?;
        let pairing = match mode.as_slice() {
            [secure::PAIR] => true,
            [secure::CONNECT] => false,
            _ => return Err(Refused::Protocol("an unknown mode".into())),
        };
        // Never from the internet, whatever is on screen: said before the code is looked at, so nothing tells them apart.
        if pairing && gate.is_some() {
            return Err(Refused::Protocol("pairing from outside".into()));
        }
        // No code on screen: nothing to pair with (and an open code isn't burned by a phone that only connects).
        if pairing && !self.store.offer_open((self.now)()) {
            return Err(Refused::NoCode);
        }
        let first = recv(link).await.ok_or(Refused::Protocol("closed".into()))?;
        // The code is only used up once a phone has proved it knows it (see finish below): a peer without it can't burn the
        // one on screen by starting a pairing and then failing.
        let mut pairing_secret: Option<[u8; 32]> = None;
        let mut hs = if pairing {
            let secret = self.store.offer_secret((self.now)()).ok_or(Refused::NoCode)?;
            pairing_secret = Some(secret);
            Handshake::pair_responder(&self.mac, &secret)
        } else {
            Handshake::connect_responder(&self.mac)
        }
        .map_err(Refused::Handshake)?;
        hs.read(&first).map_err(Refused::Handshake)?;
        send_raw(link, hs.write().map_err(Refused::Handshake)?).await?;
        let third = recv(link).await.ok_or(Refused::Protocol("closed".into()))?;
        hs.read(&third).map_err(Refused::Handshake)?;
        let (key, mut channel) = hs.finish().map_err(Refused::Handshake)?;
        if let Some(secret) = pairing_secret {
            // Proved: now it is used up, and the code goes from Settings.
            if !self.store.take_offer_if((self.now)(), &secret) {
                return Err(Refused::NoCode);
            }
            self.changed();
        }
        // A stranger who starts a handshake has been sent message 2 by now, with the Mac's public key in it: what an unknown
        // key never gets is a way in, or a word more.
        let known = self.store.device_by_key(&key);
        if !pairing && known.is_none() {
            return Err(Refused::NotPaired);
        }
        let hello = recv_message(link, &mut channel).await.ok_or(Refused::Protocol("no hello".into()))?;
        let ClientMessage::Hello { protocol: theirs, device_name, features, .. } = hello else { return Err(Refused::Protocol("no hello".into())) };
        let welcome = ServerMessage::Welcome { protocol: PROTOCOL_VERSION, app_version: self.host.app_version(), mac_name: self.host.mac_name(), epoch: self.epoch, features: protocol::FEATURES.iter().map(|f| f.to_string()).collect(), hosts: self.host.hosts(), anywhere: self.anywhere() };
        // Before the Welcome goes: the phone may send something big the moment it has it.
        if let Some(gate) = gate {
            gate.open();
        }
        send_message(link, &mut channel, &welcome).map_err(Refused::Protocol)?;
        // Told which version this Mac speaks, so the phone can say what to update; it isn't paired or let in.
        if theirs != PROTOCOL_VERSION {
            return Err(Refused::Protocol(format!("protocol {theirs}")));
        }
        let device = match known {
            Some(d) if !pairing => d,
            _ => self.store.add_device(&key, &device_name, (self.now)()).map_err(Refused::Protocol)?,
        };
        Ok((device.id, channel, features))
    }
}

async fn recv(link: &mut Link) -> Option<Vec<u8>> {
    link.from_peer.recv().await
}

async fn send_raw(link: &mut Link, frame: Vec<u8>) -> Result<(), Refused> {
    link.to_peer.send(frame).await.map_err(|_| Refused::Protocol("closed".into()))
}

/// The phone's next whole message, opened and read (None: it closed, or sent something that isn't one).
async fn recv_message(link: &mut Link, channel: &mut Channel) -> Option<ClientMessage> {
    loop {
        let frame = link.from_peer.recv().await?;
        match channel.open(&frame) {
            Ok(Some(plain)) => return serde_json::from_slice(&plain).ok(),
            Ok(None) => continue,
            Err(_) => return None,
        }
    }
}

/// Seals a message and queues its frames. A phone too slow to take them is dropped (Err): it catches up when it
/// connects again.
fn send_message(link: &Link, channel: &mut Channel, msg: &ServerMessage) -> Result<(), String> {
    let json = serde_json::to_vec(msg).map_err(|e| e.to_string())?;
    for frame in channel.seal(&json)? {
        link.to_peer.try_send(frame).map_err(|_| "The phone is too slow; it was disconnected.".to_string())?;
    }
    Ok(())
}

/// Seals a message and sends its frames, waiting for the phone to take them: for a catch-up, which may be bigger than
/// what a phone's outbox holds at once (a live event goes with `send_message`, which doesn't wait).
async fn send_message_waiting(link: &Link, channel: &mut Channel, msg: &ServerMessage) -> Result<(), String> {
    let json = serde_json::to_vec(msg).map_err(|e| e.to_string())?;
    for frame in channel.seal(&json)? {
        tokio::time::timeout(HANDSHAKE_WAIT, link.to_peer.send(frame)).await.map_err(|_| "The phone stopped reading.".to_string())?.map_err(|_| "The phone went.".to_string())?;
    }
    Ok(())
}

/// One phone's connection, once it is in.
struct Session<'a> {
    gw: &'a Gateway,
    device: String,
    /// Whether the phone said it can read the extras events (see protocol::PHONE_EXTRAS).
    extras: bool,
    /// Whether it can read version and knob cards (protocol::SHAPE_IT_LIVE): without it they reach it as "needs the desktop".
    shape: bool,
    /// Whether it can play a replay as a video (protocol::TWEAK_VIDEO): without it a replay reaches it as pictures.
    clips: bool,
    /// Whether it draws a reply's widgets (protocol::PHONE_WIDGETS): without it none are sent to it.
    widgets: bool,
    /// Whether it can show a release's card (protocol::PHONE_SHIP): without it every Ship request is refused.
    ship: bool,
    provider_usage: bool,
    last_provider_usage: Vec<crate::ui_event::ProviderUsage>,
    /// Whether it shows the Desk (protocol::PHONE_DESK), and the Desk's version it was last sent.
    desk: bool,
    last_desk: Option<u64>,
    /// Whether it follows the Mac's One project (protocol::PHONE_SINGLE), and the version it was last sent.
    single: bool,
    last_single: Option<u64>,
    /// Whether it shows Your work (protocol::PHONE_WORK), and the version it was last sent.
    work: bool,
    last_work: Option<u64>,
    /// Whether it shows web Claude's cards (protocol::PHONE_WEB), and the version it was last sent.
    web: bool,
    last_web: Option<u64>,
    /// The chats it subscribed to, with the number of the last event it was sent of each.
    subscribed: HashMap<String, u64>,
    /// The account's usage as it was last sent to this phone (it is sent again only when it changes).
    last_plan: Option<PlanSent>,
    /// Chats it was sent a reset of before the hub knew their session, so before their transcript could be found: they
    /// are reset again once it is known (a chat restored from History is opened on the phone before the window says which
    /// session it is).
    unnamed: HashSet<String>,
    last_chats: Vec<RemoteChat>,
    /// The artifacts it is reading in pieces: let go when the connection is.
    pieces: Arc<tokio::sync::Mutex<Pieces>>,
    /// The pictures made for it that are being sent in pieces.
    pictures: Pictures,
}

impl Drop for Session<'_> {
    /// The phone is gone: it follows nothing now.
    fn drop(&mut self) {
        for slot in self.subscribed.keys() {
            self.gw.unwatch(slot);
        }
    }
}

/// The five-hour window and the weekly one, as a phone was last told them.
type PlanSent = (Option<(f64, Option<u64>, String)>, Option<(f64, Option<u64>)>, Option<u64>, Vec<protocol::RemoteAccountPlan>);

/// The answer to request `id`, sealed and queued for the phone.
fn respond(link: &Link, channel: &mut Channel, id: u64, answer: Result<serde_json::Value, String>) -> Result<(), String> {
    let (ok, error) = match answer {
        Ok(v) => (Some(v), None),
        Err(e) => (None, Some(e)),
    };
    send_message(link, channel, &ServerMessage::Response { id, ok, error })
}

/// A request's answer in the making: what takes long (see `SLOW_AT_ONCE`).
type Slow<'a> = Pin<Box<dyn Future<Output = (u64, Result<serde_json::Value, String>)> + Send + 'a>>;

impl<'a> Session<'a> {
    /// The phone follows `slot` from event `last` on; it has opened the chat (what was pushed about it has been seen).
    fn follow(&mut self, slot: &str, last: u64) {
        if self.subscribed.insert(slot.to_string(), last).is_none() {
            self.gw.watch(slot);
        }
        let open = self.gw.on_open.lock().unwrap().clone();
        if let Some(open) = open {
            open(slot);
        }
    }

    /// The chats it is following whose session has become known since they were last reset.
    fn named_since_reset(&mut self) -> Vec<String> {
        let named: Vec<String> = self.unnamed.iter().filter(|s| self.subscribed.contains_key(*s) && self.gw.hub.chat(s).is_some_and(|c| c.session_id.is_some())).cloned().collect();
        self.unnamed.retain(|s| self.subscribed.contains_key(s) && !named.contains(s));
        named
    }

    fn unfollow(&mut self, slot: &str) {
        if self.subscribed.remove(slot).is_some() {
            self.gw.unwatch(slot);
        }
    }

    async fn run(&mut self, link: &mut Link, channel: &mut Channel, killed: &mut watch::Receiver<bool>) -> Result<(), String> {
        let mut events = self.gw.bus.subscribe();
        let mut tick = tokio::time::interval(Duration::from_secs(1));
        // What takes long (Claude thinking up suggestions, a chat opening) is waited for here, beside the loop's other work:
        // the phone's other requests are answered, and its chats' events keep coming, meanwhile. Dropped with the
        // connection, which stops what they were waiting on.
        let gw: &'a Gateway = self.gw;
        let mut slow: FuturesUnordered<Slow<'a>> = FuturesUnordered::new();
        // A Knobs card's looks at its app (Request::TweakPreview): one being answered and at most one waiting. A newer one
        // takes the waiting one's place, which is answered with nothing, so a phone tapping quickly never stacks up recordings.
        let mut looking: Option<Slow<'a>> = None;
        let mut next_look: Option<(u64, String, String, bool)> = None;
        // Pieces of artifacts being read, beside the loop and counted apart: a page is never refused for the other slow
        // things, nor they for it.
        let mut reading: FuturesUnordered<Slow<'a>> = FuturesUnordered::new();
        // And the pictures on a page, counted apart again.
        let mut picturing: FuturesUnordered<Slow<'a>> = FuturesUnordered::new();
        self.send_chats(link, channel, true)?;
        self.send_plan(link, channel)?;
        self.send_desk(link, channel)?;
        self.send_single(link, channel)?;
        self.send_work(link, channel)?;
        self.send_web(link, channel)?;
        loop {
            tokio::select! {
                _ = killed.changed() => return Ok(()),
                frame = link.from_peer.recv() => {
                    let Some(frame) = frame else { return Ok(()) };
                    let Some(plain) = channel.open(&frame)? else { continue };
                    let msg: ClientMessage = serde_json::from_slice(&plain).map_err(|e| e.to_string())?;
                    let ClientMessage::Request { id, request } = msg else { continue };
                    match request {
                        Request::Suggest { .. } | Request::Cruise { .. } | Request::Insights { .. } | Request::ReviewDiff { .. } | Request::DeskRoute { .. } | Request::DeskTalk { .. } | Request::DeskReply { .. } | Request::WorkStep { .. } | Request::Pulls { .. } | Request::PullStep { .. } | Request::Dashboards { .. } | Request::Ship { .. } | Request::MessagePicture { .. } if slow.len() >= SLOW_AT_ONCE => {
                            respond(link, channel, id, Err("That is one thing at a time: wait for the others to finish first.".into()))?;
                        }
                        Request::Suggest { refresh } => slow.push(Box::pin(async move { (id, gw.suggest(refresh).await) })),
                        Request::Cruise { slot, refresh } => slow.push(Box::pin(async move { (id, gw.cruise(slot, refresh).await) })),
                        Request::DeskRoute { desk, text } => slow.push(Box::pin(async move { (id, gw.desk_route(desk, text).await) })),
                        Request::DeskTalk { desk, text, history } => slow.push(Box::pin(async move { (id, gw.desk_talk(desk, text, history).await) })),
                        Request::DeskReply { desk, slot, text, after } => slow.push(Box::pin(async move { (id, gw.desk_reply(desk, slot, text, after).await) })),
                        Request::ReviewDiff { slot, path } => slow.push(Box::pin(async move { (id, gw.review_diff(slot, path).await) })),
                        // A replay takes seconds: a Keep or a turn sent after it is not to wait behind it. Never refused for the
                        // others in flight, so the newest look at the app always comes.
                        Request::TweakPreview { slot, request_id, replay } => {
                            if looking.is_none() {
                                looking = Some(self.look(id, slot, request_id, replay));
                            } else if let Some((old, ..)) = next_look.replace((id, slot, request_id, replay)) {
                                respond(link, channel, old, serde_json::to_value(protocol::RemoteTweakPreview { frames: Vec::new(), video: None }).map_err(|e| e.to_string()))?;
                            }
                        }
                        Request::ArtifactPiece { .. } if reading.len() >= PIECES_AT_ONCE => respond(link, channel, id, Err("Your Mac is still reading. Try again.".into()))?,
                        Request::ArtifactPiece { slot, name, from, version, pictures } => {
                            let held = self.pieces.clone();
                            reading.push(Box::pin(async move { (id, gw.artifact_piece(held, slot, name, from, version, pictures == Some(true)).await) }));
                        }
                        Request::ArtifactPicture { .. } if picturing.len() >= PICTURES_AT_ONCE => respond(link, channel, id, Err("Your Mac is still reading. Try again.".into()))?,
                        Request::ArtifactPicture { slot, name, from, version, width } => {
                            let held = self.pictures.clone();
                            picturing.push(Box::pin(async move { (id, gw.artifact_picture(held, slot, name, from, version, width).await) }));
                        }
                        Request::Diff { slot, path, scope } => slow.push(Box::pin(async move { (id, gw.file_diff(slot, path, scope).await) })),
                        Request::Changes { slot, scope } => slow.push(Box::pin(async move { (id, gw.changes(slot, scope).await) })),
                        Request::Insights { range } => {
                            let host = gw.host.clone();
                            slow.push(Box::pin(async move { (id, host.insights(range).await.and_then(|i| serde_json::to_value(i).map_err(|e| e.to_string()))) }));
                        }
                        Request::WorkStep { key, sig } => slow.push(Box::pin(async move { (id, gw.work_step(key, sig).await) })),
                        Request::Pulls { slot, fresh } => slow.push(Box::pin(async move { (id, gw.pulls(slot, fresh).await) })),
                        Request::PullStep { slot, key } => slow.push(Box::pin(async move { (id, gw.pull_step(slot, key).await) })),
                        Request::Dashboards { slot } => slow.push(Box::pin(async move { (id, gw.dashboards(slot).await) })),
                        // Read from a transcript and shrunk: beside the loop, so the chat's events keep coming.
                        Request::MessagePicture { slot, record, index, count } => slow.push(Box::pin(async move { (id, gw.message_picture(slot, record, index, count).await) })),
                        // A release card reads git and GitHub, and a start takes a lock and reads them again: neither holds up the
                        // connection. A start or a stop is the person's own tap, so it is never refused for the others in flight.
                        Request::Ship { folder } => {
                            let said = self.ship;
                            slow.push(Box::pin(async move { (id, gw.ship(said, folder).await) }));
                        }
                        Request::ShipPrepare { folder, token } => {
                            let said = self.ship;
                            let device = self.device.clone();
                            slow.push(Box::pin(async move { (id, gw.ship_prepare(said, &device, folder, token).await) }));
                        }
                        Request::ShipStart { folder, action, which, token, nonce } => {
                            let said = self.ship;
                            let device = self.device.clone();
                            slow.push(Box::pin(async move { (id, gw.ship_start(said, &device, folder, action, which, token, nonce).await) }));
                        }
                        Request::ShipStop { folder } => {
                            let said = self.ship;
                            slow.push(Box::pin(async move { (id, gw.ship_stop(said, folder).await) }));
                        }
                        // Like starting a chat: never refused for the others in flight.
                        Request::WebRun { id: card, run, project } => slow.push(Box::pin(async move { (id, gw.web_run(card, run, project).await) })),
                        // In the chat's line from this phone (see send_line), and answered beside the loop: a chat's first message
                        // waits for its agent to start, and the connection goes on answering meanwhile.
                        Request::Send { slot, text, client_id, images } => match self.gw.queue_send(&self.device, slot, text, client_id, images) {
                            Ok(went) => slow.push(Box::pin(async move { (id, went.await.unwrap_or_else(|_| Err(SEND_LOST.into())).map(|()| serde_json::Value::Null)) })),
                            Err(why) => respond(link, channel, id, Err(why))?,
                        },
                        // Never refused for the others in flight (suggestions, Insights…): starting a chat is what the person is
                        // waiting on.
                        Request::NewChat { project, text, permissions, preset, workflow, provider, images, model, effort, account, start_id } => {
                            let device = self.device.clone();
                            slow.push(Box::pin(async move { (id, gw.start_chat(&device, project, text, permissions, preset, workflow, provider, images, NewChatModel { model, effort, account, web: false }, start_id).await) }));
                        }
                        request => {
                            let answer = self.handle(link, channel, request).await;
                            // A catch-up may finish with a full outbox. Its acknowledgement must wait too.
                            let (ok, error) = match answer {
                                Ok(v) => (Some(v), None),
                                Err(e) => (None, Some(e)),
                            };
                            send_message_waiting(link, channel, &ServerMessage::Response { id, ok, error }).await?;
                        }
                    }
                }
                Some((id, answer)) = slow.next(), if !slow.is_empty() => respond(link, channel, id, answer)?,
                Some((id, answer)) = reading.next(), if !reading.is_empty() => respond(link, channel, id, answer)?,
                Some((id, answer)) = picturing.next(), if !picturing.is_empty() => respond(link, channel, id, answer)?,
                (id, answer) = async { looking.as_mut().expect("looking").await }, if looking.is_some() => {
                    looking = next_look.take().map(|(id, slot, request_id, replay)| self.look(id, slot, request_id, replay));
                    respond(link, channel, id, answer)?;
                }
                ev = events.recv() => match ev {
                    Ok(ev) => self.forward(link, channel, &ev)?,
                    // Fell behind the bus: each chat it follows starts over from the hub.
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        for slot in self.subscribed.keys().cloned().collect::<Vec<_>>() {
                            self.reset(link, channel, &slot).await?;
                        }
                    }
                    Err(broadcast::error::RecvError::Closed) => return Ok(()),
                },
                _ = tick.tick() => {
                    // (One being read is not idle: its lock is taken, and it is left.)
                    if let Ok(mut held) = self.pieces.try_lock() {
                        held.sweep(std::time::Instant::now());
                    }
                    self.pictures.sweep(std::time::Instant::now());
                    self.send_chats(link, channel, false)?;
                    self.send_plan(link, channel)?;
                    self.send_desk(link, channel)?;
                    self.send_single(link, channel)?;
                    self.send_work(link, channel)?;
        self.send_web(link, channel)?;
                    for slot in self.named_since_reset() {
                        self.reset(link, channel, &slot).await?;
                    }
                }
            }
        }
    }

    /// One look at a waiting Knobs card's app, to be answered beside the loop.
    fn look(&self, id: u64, slot: String, request_id: String, replay: bool) -> Slow<'a> {
        let (gw, shape, clips) = (self.gw, self.shape, self.clips);
        Box::pin(async move { (id, gw.tweak_preview(shape, clips, slot, request_id, replay).await) })
    }

    fn forward(&mut self, link: &Link, channel: &mut Channel, ev: &BusEvent) -> Result<(), String> {
        let Some(last) = self.subscribed.get_mut(&ev.slot) else { return Ok(()) };
        // Already sent (it came with what the hub had when the phone subscribed).
        if ev.seq <= *last {
            return Ok(());
        }
        *last = ev.seq;
        match protocol::to_remote_caps(&ev.event, self.extras, self.shape, self.widgets) {
            Some(event) => send_message(link, channel, &ServerMessage::Event { slot: ev.slot.clone(), seq: ev.seq, event }),
            None => Ok(()),
        }
    }

    /// The subscription's usage, to a phone that can read it: when it has been said and differs from what this phone was told.
    fn send_plan(&mut self, link: &Link, channel: &mut Channel) -> Result<(), String> {
        if self.provider_usage {
            let usage = self.gw.hub.provider_usage();
            if usage != self.last_provider_usage {
                send_message(link, channel, &ServerMessage::ProviderUsage { usage: usage.clone() })?;
                self.last_provider_usage = usage;
            }
        }
        // Sent once any Claude account has said its limits: the default login's, or another's while the default login is unseen
        // (every chat so far ran on another account).
        let (five, week, accounts) = (self.gw.hub.plan(), self.gw.hub.week(), self.gw.hub.account_plans());
        let sent: Option<PlanSent> = (five.is_some() || week.is_some() || !accounts.is_empty()).then(|| (five, week, self.gw.hub.plan_updated_at(), accounts));
        if !self.extras || sent.is_none() || sent == self.last_plan {
            return Ok(());
        }
        if let Some((five, week, updated_at, accounts)) = sent.clone() {
            let default_unseen = five.is_none() && week.is_none();
            let (used, resets_at, status) = five.unwrap_or((0.0, None, String::new()));
            send_message(link, channel, &ServerMessage::Plan { updated_at, used, resets_at, status, week_used: week.map(|w| w.0), week_resets_at: week.and_then(|w| w.1), accounts, default_unseen })?;
        }
        self.last_plan = sent;
        Ok(())
    }

    /// The Desk, to a phone that shows it: when the window has said it and it moved on since this phone was sent it.
    fn send_desk(&mut self, link: &Link, channel: &mut Channel) -> Result<(), String> {
        let version = self.gw.hub.desk.version();
        if !self.desk || version == 0 || self.last_desk == Some(version) {
            return Ok(());
        }
        let (desk, version) = self.gw.hub.desk.phone();
        send_message(link, channel, &ServerMessage::Desk { desk })?;
        self.last_desk = Some(version);
        Ok(())
    }

    /// Web Claude's cards, to a phone that shows them: once the app has said them, and when they changed since this phone was sent them.
    fn send_web(&mut self, link: &Link, channel: &mut Channel) -> Result<(), String> {
        let (cards, version) = self.gw.hub.web.phone();
        if !self.web || version == 0 || self.last_web == Some(version) {
            return Ok(());
        }
        send_message(link, channel, &ServerMessage::WebCards { cards })?;
        self.last_web = Some(version);
        Ok(())
    }

    /// Your work, to a phone that shows it: once the window has said it, and when it changed since this phone was sent it.
    fn send_work(&mut self, link: &Link, channel: &mut Channel) -> Result<(), String> {
        let version = self.gw.hub.work.version();
        if !self.work || version == 0 || self.last_work == Some(version) {
            return Ok(());
        }
        let (work, version) = self.gw.hub.work.phone();
        send_message(link, channel, &ServerMessage::Work { work })?;
        self.last_work = Some(version);
        Ok(())
    }

    /// The One project, to a phone that follows it: once the window has said one, and when it changed since this phone was sent it.
    fn send_single(&mut self, link: &Link, channel: &mut Channel) -> Result<(), String> {
        let version = self.gw.hub.single.version();
        if !self.single || version == 0 || self.last_single == Some(version) {
            return Ok(());
        }
        let (single, version) = self.gw.hub.single.phone();
        send_message(link, channel, &ServerMessage::Single { single })?;
        self.last_single = Some(version);
        Ok(())
    }

    fn send_chats(&mut self, link: &Link, channel: &mut Channel, always: bool) -> Result<(), String> {
        let chats: Vec<RemoteChat> = self.gw.hub.chats().into_iter().map(RemoteChat::from).collect();
        // Everything a list says counts as a change but these two, which move with every event of a busy chat. (Named by what is left
        // out: a list of what counts was missing "resolved", and a phone heard of it only once something else changed.)
        let shown = |c: &[RemoteChat]| c.iter().map(|c| RemoteChat { last_seq: 0, active_at: 0, ..c.clone() }).collect::<Vec<_>>();
        if always || shown(&chats) != shown(&self.last_chats) {
            send_message(link, channel, &ServerMessage::Chats { chats: chats.clone() })?;
        }
        self.last_chats = chats;
        Ok(())
    }

    /// The chat's last turns, in pages: the transcript's, then the current turn as far as the hub has it. Earlier turns
    /// come when the phone asks (Request::Earlier).
    async fn reset(&mut self, link: &Link, channel: &mut Channel, slot: &str) -> Result<(), String> {
        let seq = self.gw.bus.last_seq(slot);
        if self.gw.hub.chat(slot).is_some_and(|c| c.session_id.is_none()) {
            self.unnamed.insert(slot.to_string());
        } else {
            self.unnamed.remove(slot);
        }
        let page = self.gw.host.history(slot.to_string(), None).await.unwrap_or(crate::history::Page { events: vec![], hidden: 0 });
        let hidden = page.hidden as u32;
        let (extras, shape, widgets) = (self.extras, self.shape, self.widgets);
        let mut events: Vec<RemoteEvent> = page.events.iter().filter_map(|e| protocol::to_remote_caps(e, extras, shape, widgets)).collect();
        // A turn still going isn't all in the transcript yet: what the hub has of it since its message comes after. A turn
        // waiting on a prompt is still going.
        if self.gw.hub.chat(slot).is_some_and(|c| matches!(c.status, super::hub::ChatStatus::Working | super::hub::ChatStatus::NeedsYou)) {
            if let Some(Since::Events(kept) | Since::TooOld { kept }) = self.gw.hub.since(slot, 0) {
                let live: Vec<RemoteEvent> = kept[live_start(&kept)..].iter().filter(|e| e.seq <= seq).filter_map(|e| protocol::to_remote_caps(&e.event, extras, shape, widgets)).collect();
                events = merge_current_turn(events, live);
            }
        }
        // What still waits on the user is Home's list (`waiting`), and the chat shows the same: a prompt the replay lost (a message came
        // after it, or the hub let it go) is told again, last, where an open prompt belongs.
        for p in self.gw.host.pending(slot).await {
            // (A version or knob card a phone can't read stays on the Mac: told again, it would be an Allow.)
            if !shape && crate::shape::is_card(&p.tool_name) {
                continue;
            }
            if !events.iter().any(|e| matches!(e, RemoteEvent::PermissionRequested { request_id, .. } if *request_id == p.request_id)) {
                events.push(RemoteEvent::PermissionRequested { request_id: p.request_id, tool_name: p.tool_name, input: protocol::trimmed(&p.input) });
            }
        }
        // What claude offers after a "/", its plan and the context it holds: the latest of each, since the kept events may not reach them.
        if extras {
            events.extend(self.gw.hub.extras(slot));
        }
        for (page, (events, done)) in pages(events).into_iter().enumerate() {
            send_message_waiting(link, channel, &ServerMessage::Reset { slot: slot.to_string(), seq, page: page as u32, done, hidden, events }).await?;
        }
        self.follow(slot, seq);
        Ok(())
    }

    /// Whether this phone started the command: another phone's can't be answered (it may be reading a password) or stopped.
    fn owns_shell(&self, slot: &str, id: &str) -> Result<(), String> {
        if self.gw.shells.lock().unwrap().owns(slot, id, &self.device) {
            Ok(())
        } else {
            Err("That isn't a command this phone started.".into())
        }
    }

    fn chat_known(&self, slot: &str) -> Result<(), String> {
        self.gw.hub.chat(slot).map(|_| ()).ok_or_else(|| "That chat isn't open on your Mac.".to_string())
    }

    /// A chat that is open on the Mac and is a Lead, not a thread under one: the only kind whose suggested threads a phone starts or
    /// dismisses (the orchestra checks it leads and the suggestion is still there).
    fn suggester(&self, slot: &str) -> Result<(), String> {
        let chat = self.gw.hub.chat(slot).ok_or("That chat isn't open on your Mac.")?;
        if chat.team.is_some() {
            return Err("Only a coordinator has suggested threads.".into());
        }
        Ok(())
    }

    /// A chat that is open on the Mac and is a thread under a coordinator: the only kind with a story and a merge sheet.
    fn thread_slot(&self, slot: &str) -> Result<(), String> {
        let chat = self.gw.hub.chat(slot).ok_or("That chat isn't open on your Mac.")?;
        if chat.team.is_none() {
            return Err("Only a thread has a story.".into());
        }
        Ok(())
    }

    /// A project whose to-dos a phone may read and change: one it may start a chat in, or one that has a list, named by its folder
    /// or by the token a reminder's push carried (todos::push_token). The folder it stands for.
    async fn todo_project(&self, project: &str) -> Result<String, String> {
        let host = &self.gw.host;
        let lists = host.todo_projects();
        if let Some(key) = lists.iter().find(|k| *k == project || crate::todos::push_token(k) == project) {
            return Ok(key.clone());
        }
        if host.projects().await.iter().any(|(f, _)| f == project) {
            return Ok(project.to_string());
        }
        Err("That isn't one of your projects on this Mac.".into())
    }

    async fn handle(&mut self, link: &Link, channel: &mut Channel, request: Request) -> Result<serde_json::Value, String> {
        let host = self.gw.host.clone();
        let json = |v: &dyn erased::Ser| v.to_json();
        match request {
            Request::ListChats => Ok(json(&self.gw.hub.chats().into_iter().map(RemoteChat::from).collect::<Vec<_>>())),
            Request::ListWaiting => Ok(json(&self.waiting().await)),
            Request::Subscribe { slot, after, epoch } => {
                self.chat_known(&slot)?;
                // A number from another run of Lantern, or one it hasn't reached: the phone starts the chat over.
                let comparable = epoch == self.gw.epoch && after <= self.gw.bus.last_seq(&slot);
                match self.gw.hub.since(&slot, after) {
                    Some(Since::Events(events)) if after > 0 && comparable => {
                        let last = events.last().map_or(after, |e| e.seq);
                        for e in &events {
                            if let Some(event) = protocol::to_remote_caps(&e.event, self.extras, self.shape, self.widgets) {
                                // Missed events are a catch-up, not a live burst: let the phone drain them.
                                send_message_waiting(link, channel, &ServerMessage::Event { slot: slot.clone(), seq: e.seq, event }).await?;
                            }
                        }
                        self.follow(&slot, last);
                    }
                    _ => self.reset(link, channel, &slot).await?,
                }
                Ok(serde_json::Value::Null)
            }
            Request::Earlier { slot, hidden } => {
                self.chat_known(&slot)?;
                let page = host.history(slot, Some(hidden as usize)).await?;
                Ok(json(&protocol::EarlierPage { events: page.events.iter().filter_map(|e| protocol::to_remote_caps(e, self.extras, self.shape, self.widgets)).collect(), hidden: page.hidden as u32 }))
            }
            Request::Unsubscribe { slot } => {
                self.unfollow(&slot);
                Ok(serde_json::Value::Null)
            }
            // Answered beside the loop (see `run`); here for completeness.
            Request::Send { slot, text, client_id, images } => {
                let went = self.gw.queue_send(&self.device, slot, text, client_id, images)?;
                went.await.unwrap_or_else(|_| Err(SEND_LOST.into())).map(|()| serde_json::Value::Null)
            }
            Request::Interrupt { slot } => {
                self.chat_known(&slot)?;
                host.interrupt(slot).await.map(|()| serde_json::Value::Null)
            }
            Request::Answer { slot, request_id, allow, message, answers } => {
                self.chat_known(&slot)?;
                let asked = host.pending(&slot).await.into_iter().find(|p| p.request_id == request_id).ok_or("That was answered already, or Claude stopped asking.")?;
                // On deny there is nothing to run, so no answers matter. Otherwise the tool runs with Claude's own input,
                // a question's with the answers added (see answers.rs).
                let updated = match answers {
                    Some(a) if allow => Some(answers::with_answers(&asked.tool_name, &asked.input, &a)?),
                    _ => None,
                };
                let message = message.map(|m| m.chars().take(10_000).collect());
                host.answer(&slot, &request_id, allow, message, updated, &self.device).await.map(|()| serde_json::Value::Null)
            }
            Request::PermissionImage { slot, request_id, index } => {
                self.chat_known(&slot)?;
                if !self.shape {
                    return Err("Update Lantern on your phone to see this.".into());
                }
                let picture = host.permission_image(&slot, &request_id, index as usize).await.ok_or("That card is closed, or has no such picture.")?;
                let data = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &picture.jpeg);
                Ok(json(&protocol::RemoteImage { media_type: "image/jpeg".into(), data }))
            }
            Request::TweakSet { slot, request_id, id, value } => {
                self.chat_known(&slot)?;
                if !self.shape {
                    return Err("Update Lantern on your phone to see this.".into());
                }
                let now = host.tweak_set(&slot, &request_id, &id, value).await?;
                Ok(json(&protocol::RemoteKnobValue { value: now }))
            }
            Request::TweakReplay { slot, request_id } => {
                self.chat_known(&slot)?;
                if !self.shape {
                    return Err("Update Lantern on your phone to see this.".into());
                }
                host.tweak_replay(&slot, &request_id).await.map(|()| serde_json::Value::Null)
            }
            Request::Wake { slot } => {
                self.chat_known(&slot)?;
                host.wake(&slot).map(|()| serde_json::Value::Null)
            }
            Request::CloseCheck { slot, thread } => {
                self.gw.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
                same_thread(host.thread_id(&slot), thread)?;
                let agents = host.close_check(slot).await?.into_iter().map(|(slot, c)| protocol::RemoteAgentLoss { slot, uncommitted: c.uncommitted.min(u32::MAX as usize) as u32, unmerged_commits: c.unmerged_commits, worktree: c.worktree }).collect();
                serde_json::to_value(protocol::RemoteCloseCheck { agents }).map_err(|e| e.to_string())
            }
            Request::Close { slot, thread, agreed } => {
                use super::hub::ChatStatus as S;
                let chat = self.gw.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
                same_thread(host.thread_id(&slot), thread.clone())?;
                // A team's chat closes the Mac's way, with what the person agreed to lose, whether it works or not (it is stopped).
                if chat.team.is_some() || chat.workflow.as_deref() == Some("team") {
                    let agreed = agreed.unwrap_or_default();
                    let checks = host.close_check(slot.clone()).await?;
                    if let Some(why) = more_than_agreed(&checks, &agreed) {
                        return Err(why);
                    }
                    // Read again, once, after that wait: what is checked against the phone's is what goes with the close.
                    let threads: std::collections::BTreeMap<_, _> = checks.iter().filter_map(|(a, _)| Some((a.clone(), host.thread_id(a)?))).collect();
                    same_thread(threads.get(&slot).cloned(), thread)?;
                    let agreed = checks.iter().map(|(a, _)| (a.clone(), agreed.get(a).map_or(crate::orchestra::Agreed { uncommitted: 0, unmerged_commits: 0 }, |g| crate::orchestra::Agreed { uncommitted: g.uncommitted as usize, unmerged_commits: g.unmerged_commits }))).collect();
                    return host.close_team(&slot, threads, agreed).map(|()| serde_json::Value::Null);
                }
                // A chat that is doing something is stopped first: closing it would drop the work and the question it asked.
                if matches!(chat.status, S::Working | S::NeedsYou) {
                    return Err("Claude is busy in this chat. Stop it first, then close it.".into());
                }
                host.close(&slot).map(|()| serde_json::Value::Null)
            }
            Request::Rename { slot, title } => {
                let chat = self.gw.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
                // The name is kept for the conversation, so a chat that hasn't started one has nothing to keep it for.
                if chat.session_id.is_none() {
                    return Err("This chat has no conversation yet. Send a message first, then name it.".into());
                }
                // A team's Lead keeps the team's name, which the window leaves alone: said here, not taken and dropped.
                if chat.workflow.as_deref() == Some("team") {
                    return Err("This chat leads a team: name it on your Mac.".into());
                }
                if title.chars().any(char::is_control) {
                    return Err("A name is one line of words.".into());
                }
                let name = crate::titles::name(&title).ok_or("A chat needs a name.")?;
                host.rename(&slot, name).map(|()| serde_json::Value::Null)
            }
            Request::StartCoordinator { folder } => {
                // Only a project of the Mac's: the window makes a coordinator in whatever it is told.
                if !super::single::folder_ok(&folder) || !host.projects().await.iter().any(|(f, _)| *f == folder) {
                    return Err("That project isn't on your Mac any more.".into());
                }
                host.start_coordinator(folder).map(|()| serde_json::Value::Null)
            }
            Request::StartSuggestedThread { slot, id } => {
                self.suggester(&slot)?;
                let thread = host.start_suggested(slot, id).await?;
                Ok(json(&thread))
            }
            Request::DismissSuggestedThread { slot, id } => {
                self.suggester(&slot)?;
                host.dismiss_suggested(&slot, &id).map(|()| serde_json::Value::Null)
            }
            Request::ResolveThread { slot, resolved } => {
                let chat = self.gw.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
                if chat.team.is_none() {
                    return Err("Only a thread can be resolved.".into());
                }
                host.resolve_thread(&slot, resolved).map(|()| serde_json::Value::Null)
            }
            Request::ThreadStory { slot } => {
                self.thread_slot(&slot)?;
                Ok(json(&host.thread_story(slot).await?))
            }
            Request::ThreadPicture { slot, id } => {
                self.thread_slot(&slot)?;
                if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Err("That picture isn't there any more.".into());
                }
                Ok(json(&host.thread_picture(slot, id).await?))
            }
            Request::ApproveThreadMerge { slot, token, confirmed } => {
                self.thread_slot(&slot)?;
                if token.is_empty() {
                    // Only a phone from before the Mac checked a merge sends none: it can't be asked "merge anyway?", so it doesn't merge.
                    return Err("Update the phone app to merge from it.".into());
                }
                if token.len() > 64 || !token.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Err("That merge changed while you looked. Open it again to see what it is now.".into());
                }
                host.approve_thread_merge(slot, token, confirmed).await.map(|()| serde_json::Value::Null)
            }
            Request::SetAnswerApprovals { slot, on } => {
                let chat = self.gw.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
                // Only a chat that starts threads has it; a thread (a chat with a Lead) never does.
                if chat.team.is_some() {
                    return Err("Only a coordinator answers its threads' approvals.".into());
                }
                host.set_answer_approvals(&slot, on).map(|()| serde_json::Value::Null)
            }
            Request::SetSingle { project } => {
                let Some(folder) = project else { return host.set_single(None).map(|()| serde_json::Value::Null) };
                // Only a project of the Mac's: the window shows whatever it is told.
                if !super::single::folder_ok(&folder) || !host.projects().await.iter().any(|(f, _)| *f == folder) {
                    return Err("That project isn't on your Mac any more.".into());
                }
                host.set_single(Some(folder)).map(|()| serde_json::Value::Null)
            }
            Request::Projects => Ok(json(&host.projects().await.into_iter().map(|(id, name)| protocol::RemoteProject { id, name }).collect::<Vec<_>>())),
            // These two can take long: the connection's loop runs them beside everything else (see `run`); asked here, as a
            // plain request, they are the same thing.
            Request::NewChat { project, text, permissions, preset, workflow, provider, images, model, effort, account, start_id } => self.gw.start_chat(&self.device, project, text, permissions, preset, workflow, provider, images, NewChatModel { model, effort, account, web: false }, start_id).await,
            Request::SetHighlights { slot, on } => {
                self.chat_known(&slot)?;
                host.set_highlights(&slot, on).map(|()| serde_json::Value::Null)
            }
            Request::SetWorkflow { slot, workflow, when } => {
                if workflow == protocol::RemoteWorkflow::Team {
                    return Err(TEAM_ON_MAC.into());
                }
                let (chat, waits) = self.gw.switch_target(&slot, when)?;
                if chat.workflow.as_deref() == Some("team") {
                    return Err("This chat leads a team: change it on your Mac.".into());
                }
                // What it already is (or is about to be) is not asked again: each switch restarts claude.
                if unchanged(chat.workflow.as_deref(), chat.pending.as_ref().map(|p| p.workflow.map(|w| w.as_str())), workflow.as_str()) {
                    return Ok(serde_json::Value::Null);
                }
                if let (true, Some(when)) = (waits, when) {
                    return host.queue_switch(&slot, serde_json::json!({ "workflow": workflow.as_str() }), when).map(|()| serde_json::Value::Null);
                }
                host.set_workflow(&slot, workflow).map(|()| serde_json::Value::Null)
            }
            Request::ConversationSettings { slot, change, when } => {
                self.chat_known(&slot)?;
                let Some(change) = change else { return host.conversation_settings(slot, None).await };
                let (_, waits) = self.gw.switch_target(&slot, when)?;
                if let (true, Some(when)) = (waits, when) {
                    // Checked as the backend checks it when it is applied, so nothing odd is held for later.
                    conversation_change_ok(&change)?;
                    host.queue_switch(&slot, serde_json::json!({ "conversation": change }), when)?;
                    // What it runs on until then.
                    return host.conversation_settings(slot, None).await;
                }
                host.conversation_settings(slot, Some(change)).await
            }
            Request::ConversationAction { slot, action } => {
                self.gw.switchable(&slot)?;
                host.conversation_action(slot, action).await.map(|_| serde_json::Value::Null)
            }
            Request::Controls => Ok(json(&protocol::Controls { allow_auto: self.gw.store.saved().allow_phone_auto, presets: self.gw.hub.presets(), providers: Some(self.gw.hub.providers()), models: Some(self.gw.hub.models()), accounts: Some(self.gw.hub.accounts()), runs: Some(self.gw.hub.runs()) })),
            Request::SetPermissions { slot, permissions, when } => {
                self.gw.check_choice(permissions, None)?;
                let (chat, waits) = self.gw.switch_target(&slot, when)?;
                // A chat on another provider than Claude's has no auto mode (a model approving its own commands is no safety): a phone
                // that still offers Auto (an older one) is told why, and nothing is restarted. The window and the backend hold the line too.
                if let (protocol::RemotePermissions::Auto, Some(name)) = (permissions, &chat.provider) {
                    if !self.gw.hub.providers().iter().find(|p| &p.name == name).is_some_and(|p| p.auto) {
                        return Err(format!("{name} has no Auto mode: it asks before it acts."));
                    }
                }
                // What it already is (or is about to be) is not asked again: each switch restarts claude, and a phone can't make it do
                // so over and over.
                if unchanged(chat.permissions.as_deref(), chat.pending.as_ref().map(|p| p.permissions.map(|v| v.as_str())), permissions.as_str()) {
                    return Ok(serde_json::Value::Null);
                }
                if let (true, Some(when)) = (waits, when) {
                    return host.queue_switch(&slot, serde_json::json!({ "permissions": permissions.as_str() }), when).map(|()| serde_json::Value::Null);
                }
                host.set_permissions(&slot, permissions).map(|()| serde_json::Value::Null)
            }
            Request::SetPreset { slot, preset, when } => {
                self.gw.check_choice(protocol::RemotePermissions::Ask, Some(&preset))?;
                let (chat, waits) = self.gw.switch_target(&slot, when)?;
                // The Mac's presets are Claude Code's models: a chat on another provider runs on its own.
                if let Some(name) = &chat.provider {
                    return Err(format!("{name} runs on its own model: the presets don't apply to it."));
                }
                if unchanged(chat.preset.as_deref(), chat.pending.as_ref().map(|p| p.preset.as_deref()), &preset) {
                    return Ok(serde_json::Value::Null);
                }
                if let (true, Some(when)) = (waits, when) {
                    return host.queue_switch(&slot, serde_json::json!({ "preset": preset }), when).map(|()| serde_json::Value::Null);
                }
                host.set_preset(&slot, &preset).map(|()| serde_json::Value::Null)
            }
            Request::SetAccount { slot, account } => {
                // Only an idle chat, and never held for later: the restart makes the new account read the whole conversation again,
                // which nobody should have waiting on a turn's end without having chosen it at the Mac.
                let chat = self.gw.switchable(&slot)?;
                // Background tasks (a dev server, a subagent) would be stopped by the restart, with nobody at the Mac to ask.
                if self.gw.hub.has_background(&slot) {
                    return Err("This chat has background tasks running, which moving it would stop.".into());
                }
                if let Some(id) = account.as_deref() {
                    if !self.gw.hub.accounts().iter().any(|a| a.id == id) {
                        return Err("That isn't one of your accounts.".into());
                    }
                }
                if let Some(name) = &chat.provider {
                    return Err(format!("{name} has no Claude account: an account is for a chat on Claude Code."));
                }
                // A thread goes where its coordinator goes when that chat is on Claude Code (or isn't listed, so nobody knows).
                // Under one on another provider it has no account to follow, and is moved like any chat (lib::set_account agrees).
                if chat.team.as_ref().is_some_and(|t| self.gw.hub.chat(&t.lead).is_none_or(|lead| lead.provider.is_none())) {
                    return Err("A thread runs on its coordinator's account. Change the account in the coordinator's chat instead.".into());
                }
                // What it already is is not asked again: each move restarts claude and makes the other account read it all.
                if chat.account == account {
                    return Ok(serde_json::Value::Null);
                }
                host.set_account(&slot, account.as_deref()).map(|()| serde_json::Value::Null)
            }
            Request::ContinueAutoTurns { slot } => {
                self.chat_known(&slot)?;
                host.continue_turns(&slot);
                Ok(serde_json::Value::Null)
            }
            Request::Diff { slot, path, scope } => self.gw.file_diff(slot, path, scope).await,
            Request::Changes { slot, scope } => self.gw.changes(slot, scope).await,
            Request::ReviewDiff { slot, path } => self.gw.review_diff(slot, path).await,
            Request::Artifacts { slot } => {
                self.chat_known(&slot)?;
                host.artifacts(slot).await.map(|items| json(&items))
            }
            Request::ArtifactRead { slot, name } => {
                self.chat_known(&slot)?;
                artifact_name(&name)?;
                host.artifact_read(slot, name).await.map(serde_json::Value::String)
            }
            // Answered beside the loop (see `run`); here for completeness.
            Request::ArtifactPiece { slot, name, from, version, pictures } => self.gw.artifact_piece(self.pieces.clone(), slot, name, from, version, pictures == Some(true)).await,
            Request::ArtifactPicture { slot, name, from, version, width } => self.gw.artifact_picture(self.pictures.clone(), slot, name, from, version, width).await,
            Request::FileFind { slot, query } => {
                self.chat_known(&slot)?;
                if query.len() > FILE_ASK_MAX || query.chars().any(char::is_control) {
                    return Err("That isn't a file's name.".into());
                }
                host.file_find(slot, query).await.map(|paths| json(&paths))
            }
            Request::FileRead { slot, path } => {
                self.chat_known(&slot)?;
                if path.is_empty() || path.len() > FILE_ASK_MAX || path.chars().any(|c| c.is_control() || c == '\\') {
                    return Err("That isn't a file in this chat's folder.".into());
                }
                host.file_read(slot, path).await.map(serde_json::Value::String)
            }
            Request::StepOutput { slot, tool_use_id } => {
                self.chat_known(&slot)?;
                self.gw.hub.step_output(&slot, &tool_use_id).map(serde_json::Value::String).ok_or_else(|| "That step's output isn't kept any more. It is on your Mac.".to_string())
            }
            // The same code as the Mac's own "Show a pairing code" (Remote::pair), made for a phone that is already paired and
            // shows it to a second device. Whoever holds the phone and can pass its Face ID check can make one: the phone is the
            // only place that is checked, as for the terminal. The link is never logged.
            Request::PairOffer => {
                let offer = self.gw.store.start_offer(super::now_ms())?;
                let link = super::pairing::pairing_link(&self.gw.mac.public, &offer, &host.hosts(), super::port(), &host.mac_name());
                Ok(json(&protocol::PairOffer { modules: super::pairing::qr_modules(&link)?, link, expires_at: offer.expires_at }))
            }
            // A project the phone may start a chat in, or one with a list (a reminder named it): no other folder is read.
            Request::Todos { project } => {
                let project = self.todo_project(&project).await?;
                host.todos(&project).map(|v| json(&v))
            }
            Request::TodoEdit { project, edit } => {
                let project = self.todo_project(&project).await?;
                host.todo_edit(&project, edit).map(|v| json(&v))
            }
            Request::Storage => host.storage().map(|v| json(&v)),
            Request::StorageScan => host.storage_scan().await.map(|started| json(&started)),
            // The Mac decides what is safe: the ids are only a choice among what it would clear anyway (storage/phone.rs). The
            // phone has asked Face ID and a swipe; unpairing it is the kill switch, as for the terminal.
            Request::StorageClear { ids } => {
                if ids.is_empty() || ids.len() > STORAGE_IDS_MAX || ids.iter().any(|id| id.is_empty() || id.len() > 16 || !id.chars().all(|c| c.is_ascii_hexdigit())) {
                    return Err("That isn't a list the Mac sent.".into());
                }
                host.storage_clear(ids).await.map(|(count, bytes)| json(&serde_json::json!({ "started": count, "bytes": bytes })))
            }
            Request::Shell { slot, id, command } => {
                use super::hub::ChatStatus as S;
                // Off unless the user turned it on: a command runs as them, outside Claude's own approvals (Settings ▸ Remote control).
                if !self.gw.store.saved().allow_phone_shell {
                    return Err("Running commands from a phone is off on this Mac. Turn it on in Settings ▸ Remote control.".into());
                }
                let chat = self.gw.hub.chat(&slot).ok_or("That chat isn't open on your Mac.")?;
                check_shell(&id, Some(&command))?;
                if chat.status == S::Asleep {
                    return Err("This chat is asleep. Wake it first.".into());
                }
                host.shell_run(slot.clone(), id.clone(), command).await?;
                // It is this phone's: no other answers or stops it.
                self.gw.shells.lock().unwrap().claim(&slot, &id, &self.device);
                Ok(serde_json::Value::Null)
            }
            Request::ShellInput { slot, id, text } => {
                self.chat_known(&slot)?;
                check_shell(&id, None)?;
                self.owns_shell(&slot, &id)?;
                // Enter is added by the Mac: no control characters (a newline, ⌃D, an escape) come from a phone.
                if text.len() > protocol::SHELL_INPUT_MAX || text.chars().any(|c| c.is_control()) {
                    return Err("That reply is too long, or has a character a terminal reads as a key.".into());
                }
                host.shell_input(slot, id, text).await.map(|()| serde_json::Value::Null)
            }
            Request::ShellStop { slot, id } => {
                self.chat_known(&slot)?;
                check_shell(&id, None)?;
                self.owns_shell(&slot, &id)?;
                host.shell_stop(&slot, &id).map(|()| serde_json::Value::Null)
            }
            Request::Suggest { refresh } => self.gw.suggest(refresh).await,
            Request::Cruise { slot, refresh } => self.gw.cruise(slot, refresh).await,
            Request::Desk => Ok(json(&self.gw.hub.desk.phone().0)),
            Request::Work => Ok(json(&self.gw.hub.work.phone().0)),
            Request::WorkStep { key, sig } => self.gw.work_step(key, sig).await,
            Request::Pulls { slot, fresh } => self.gw.pulls(slot, fresh).await,
            Request::PullStep { slot, key } => self.gw.pull_step(slot, key).await,
            Request::Dashboards { slot } => self.gw.dashboards(slot).await,
            // Answered beside the loop (see `run`); here for completeness.
            Request::MessagePicture { slot, record, index, count } => self.gw.message_picture(slot, record, index, count).await,
            Request::DashboardTrust { slot, file, hash } => self.gw.dashboard_trust(slot, file, hash).await,
            // The first three are answered beside the loop (see run); here for the cases that reach this match.
            Request::Ship { folder } => self.gw.ship(self.ship, folder).await,
            Request::ShipPrepare { folder, token } => self.gw.ship_prepare(self.ship, &self.device, folder, token).await,
            Request::ShipStart { folder, action, which, token, nonce } => self.gw.ship_start(self.ship, &self.device, folder, action, which, token, nonce).await,
            Request::ShipStop { folder } => self.gw.ship_stop(self.ship, folder).await,
            Request::ShipLive { folder, token } => self.gw.ship_live(self.ship, &self.device, folder, token).await,
            Request::WorkRefresh => host.work_refresh().map(|()| serde_json::Value::Null),
            Request::WebCards => Ok(json(&self.gw.hub.web.phone().0)),
            // Done beside the loop (see run); here only for completeness.
            Request::WebRun { id, run, project } => self.gw.web_run(id, run, project).await,
            Request::Insights { range } => host.insights(range).await.and_then(|i| serde_json::to_value(i).map_err(|e| e.to_string())),
            Request::DeskRoute { desk, text } => self.gw.desk_route(desk, text).await,
            Request::DeskTalk { desk, text, history } => self.gw.desk_talk(desk, text, history).await,
            Request::DeskReply { desk, slot, text, after } => self.gw.desk_reply(desk, slot, text, after).await,
            // Answered beside the loop (see `run`); here for completeness.
            Request::TweakPreview { slot, request_id, replay } => self.gw.tweak_preview(self.shape, self.clips, slot, request_id, replay).await,
            Request::PushToken { token } => self.gw.store.set_push_token(&self.device, &token).map(|()| serde_json::Value::Null),
            Request::PushKey { key } => self.gw.store.set_push_key(&self.device, &key).map(|()| serde_json::Value::Null),
            Request::LiveActivity { start_token, card } => {
                use super::live_activity::{clean_project, valid_token, LiveCard, Status};
                if start_token.as_deref().is_some_and(|t| !valid_token(t)) {
                    return Err("That isn't a push token.".into());
                }
                let now = (self.gw.now)();
                let card = match card {
                    Some(c) => {
                        // A summary card is about every chat, so it names none; any other card is for a chat this Mac has.
                        let summary = c.summary == Some(true);
                        if !summary {
                            self.chat_known(&c.slot)?;
                        }
                        if !valid_token(&c.token) {
                            return Err("That isn't a push token.".into());
                        }
                        // The turn it shows began a moment ago, not in the future or long ago: the card's timer counts from it.
                        let since = c.since.clamp(now.saturating_sub(60 * 60 * 1000), now);
                        let (slot, project) = if summary { (String::new(), "Lantern".to_string()) } else { (c.slot, clean_project(&c.project)) };
                        Some(LiveCard { slot, token: c.token, project, since, status: Status::Working, ended: false, registered_at: now, last_push: now, needs: None, detail: Default::default(), summary: summary.then(Default::default), channel: None })
                    }
                    None => None,
                };
                let summary = card.as_ref().is_some_and(|c| c.summary.is_some());
                // Kept across restarts, for starting a card while the app is closed. A phone that says none keeps the one it gave.
                if let Some(t) = start_token.as_deref() {
                    if let Err(e) = self.gw.store.set_start_token(&self.device, Some(t)) {
                        self.gw.store.live.said(e);
                    }
                }
                let spent = self.gw.store.live.register(&self.device, start_token, card);
                // A summary card the Mac has ended (its chats went quiet while the phone was away), or let go of for one it
                // started itself, is said to be over, so the phone starts the next one rather than waiting on a card nothing
                // is pushed to any more.
                if summary {
                    let ended = spent || self.gw.store.live.state(&self.device).and_then(|s| s.card).is_none_or(|c| c.ended);
                    return Ok(serde_json::json!({ "ended": ended }));
                }
                Ok(serde_json::Value::Null)
            }
        }
    }

    /// What waits on the user in every chat, the oldest first.
    async fn waiting(&self) -> Vec<Waiting> {
        let mut all = Vec::new();
        for chat in self.gw.hub.chats() {
            // A card this phone can't read (version and knob cards, without "shapeitlive") waits on the Mac alone: listed, it would be an Allow.
            all.extend(self.gw.host.pending(&chat.slot).await.into_iter().filter(|p| self.shape || !crate::shape::is_card(&p.tool_name)).map(|p| Waiting { slot: chat.slot.clone(), chat_title: chat.title.clone(), request_id: p.request_id, tool_name: p.tool_name, input: protocol::trimmed(&p.input), at: p.at }));
        }
        all.sort_by_key(|w| w.at);
        all
    }
}

/// Where the current turn begins in what the hub kept of a chat: at the last message the user sent (a hook's message after
/// it is still that turn's), or at an earlier one when a reply that began before that message isn't whole by then. The saved
/// chat has no words of a reply until it is whole, so starting later would leave its beginning out and put the rest below
/// what was sent while it streamed. A reply its turn's end cut off never comes whole and holds nothing back.
fn live_start(kept: &[BusEvent]) -> usize {
    let message = |e: &BusEvent| matches!(&e.event, UiEvent::UserText { text, .. } if crate::hooks::post_text(text).is_none());
    let Some(last) = kept.iter().rposition(message) else { return 0 };
    // The replies still streaming at that message, each with where its first piece is.
    let mut streaming: Vec<(&str, usize)> = Vec::new();
    for (i, e) in kept[..last].iter().enumerate() {
        match &e.event {
            UiEvent::TextDelta { parent: None, block_id, .. } if !streaming.iter().any(|(b, _)| b == block_id) => streaming.push((block_id, i)),
            UiEvent::AssistantText { parent: None, block_id, .. } => streaming.retain(|(b, _)| b != block_id),
            UiEvent::TurnDone { .. } | UiEvent::SessionEnded { .. } | UiEvent::ConversationReset => streaming.clear(),
            _ => {}
        }
    }
    match streaming.iter().map(|(_, first)| *first).min() {
        // No message kept before it (the hub let it go): from the start of what is kept.
        Some(first) => kept[..first].iter().rposition(message).unwrap_or(0),
        None => last,
    }
}

/// The transcript's events with the hub's of the turn still going after them. The transcript may already hold that turn's
/// start (claude writes the message as it takes it), and it holds it from a different source than the hub's copy, so
/// the transcript is cut at that message and the hub's turn replaces what follows it: the same message, written no earlier
/// than the hub's copy (an earlier turn with the same words, like "Next", is not this one).
fn merge_current_turn(mut history: Vec<RemoteEvent>, live: Vec<RemoteEvent>) -> Vec<RemoteEvent> {
    // The first message the hub's turn still holds: its first event, unless the hub let the turn's start go.
    if let Some(RemoteEvent::UserText { text, at: Some(sent), .. }) = live.iter().find(|e| matches!(e, RemoteEvent::UserText { .. })) {
        let begun = history.iter().rposition(|e| matches!(e, RemoteEvent::UserText { text: t, at: Some(at), .. } if t == text && *at + 500 >= *sent));
        if let Some(i) = begun {
            history.truncate(i);
        }
    }
    history.extend(live);
    history
}

/// Events in pages of about PAGE_BYTES, each with whether it is the last (an empty chat is one empty page).
fn pages(events: Vec<RemoteEvent>) -> Vec<(Vec<RemoteEvent>, bool)> {
    let mut out: Vec<Vec<RemoteEvent>> = vec![Vec::new()];
    let mut size = 0;
    for e in events {
        let n = serde_json::to_vec(&e).map_or(0, |v| v.len());
        if size + n > PAGE_BYTES && !out.last().is_some_and(Vec::is_empty) {
            out.push(Vec::new());
            size = 0;
        }
        size += n;
        out.last_mut().expect("there is always a page").push(e);
    }
    let last = out.len() - 1;
    out.into_iter().enumerate().map(|(i, p)| (p, i == last)).collect()
}

/// Turns any serializable answer into the Response's JSON.
mod erased {
    pub trait Ser {
        fn to_json(&self) -> serde_json::Value;
    }
    impl<T: serde::Serialize> Ser for T {
        fn to_json(&self) -> serde_json::Value {
            serde_json::to_value(self).unwrap_or(serde_json::Value::Null)
        }
    }
}

/// A reviewed file's path as a phone sends it (from the review's page): relative to the repository, or absolute. Never a
/// way out of it ("..") or a character a path has no business holding; the host then only reads it inside the repository.
pub fn reviewed_path(path: &str) -> Result<&str, String> {
    let bad = || "That isn't a file of this review.".to_string();
    let p = path.trim();
    if p.is_empty() || p.len() > 1024 || p.chars().any(char::is_control) {
        return Err(bad());
    }
    if std::path::Path::new(p).components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(bad());
    }
    Ok(p)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::remote::secure::generate_keypair;
    use crate::remote::transport::link_pair;
    use serde_json::json;

    /// An answer the fake app took: the request, allow, the input it runs with, who answered.
    pub type Answered = (String, bool, Option<serde_json::Value>, String);

    /// The app, as far as the gateway's tests need: it records what it was asked.
    #[derive(Default)]
    pub struct FakeHost {
        /// The chats' folder for artifacts read in pieces, and what the next such read waits for before it goes on.
        artifact_dir: Mutex<Option<std::path::PathBuf>>,
        artifact_gate: Mutex<Option<tokio::sync::oneshot::Receiver<()>>>,
        pub sent: Mutex<Vec<(String, String, String)>>,
        pub answered: Mutex<Vec<Answered>>,
        pub pending: Mutex<Vec<Pending>>,
        /// The pictures of the waiting Variations card, by index.
        pub pictures: Mutex<Vec<crate::shape_images::Prepared>>,
        /// The pictures of a sent message, by index, and what was asked for: ("slot record", index).
        pub message_pictures: Mutex<Vec<protocol::RemoteImage>>,
        pub message_picture_asks: Mutex<Vec<(String, usize)>>,
        /// How long it takes to answer with one.
        pub message_picture_delay: Mutex<Duration>,
        /// The knob turns and replays asked of the running app: ("id", value), and "replay" as ("", 0).
        pub knob_calls: Mutex<Vec<(String, f64)>>,
        /// The pictures that went with each message in `sent`.
        pub sent_images: Mutex<Vec<Vec<protocol::RemoteImage>>>,
        pub woken: Mutex<Vec<String>>,
        pub closed: Mutex<Vec<String>>,
        /// The chats it was asked to name, and what with.
        pub renamed: Mutex<Vec<(String, String)>>,
        pub singled: Mutex<Vec<Option<String>>>,
        /// What it was asked about storage ("scan", or "clear:" and the ids), and the disk it says it has.
        pub storage_asked: Mutex<Vec<String>>,
        pub storage_on: Mutex<bool>,
        /// The projects with a to-do list, and the projects it was asked for the list of.
        pub todo_lists: Mutex<Vec<String>>,
        pub todos_asked: Mutex<Vec<String>>,
        pub history: Mutex<Vec<UiEvent>>,
        /// The projects it offers for starting a chat in, and the chats it was asked to start (folder, text, by).
        pub projects: Mutex<Vec<(String, String)>>,
        pub started: Mutex<Vec<(String, String, String)>>,
        /// What each chat it was asked to start was to run on (Ask or Auto, the preset), and the switches it was asked for.
        pub started_with: Mutex<Vec<(protocol::RemotePermissions, Option<String>)>>,
        pub switched: Mutex<Vec<String>>,
        pub started_flow: Mutex<Vec<protocol::RemoteWorkflow>>,
        /// Where each chat it was asked to start was to run (None: the project's own).
        pub started_provider: Mutex<Vec<Option<String>>>,
        /// The model and effort each chat it was asked to start was to run on.
        pub started_model: Mutex<Vec<NewChatModel>>,
        /// How many pictures came with each chat it was asked to start.
        pub started_images: Mutex<Vec<usize>>,
        /// What the model says next (the first is used first; "[]" when none are left), and what it was asked.
        pub replies: Mutex<Vec<Result<String, String>>>,
        pub prompts: Mutex<Vec<String>>,
        /// How long the model takes to answer, and a chat started from a phone takes to open.
        pub suggest_delay: Mutex<Duration>,
        /// What Cruise asked and what it is told (the last in the list first), apart from Home's suggestions above.
        pub cruise_prompts: Mutex<Vec<String>>,
        pub cruise_replies: Mutex<Vec<Result<String, String>>>,
        pub new_chat_delay: Mutex<Duration>,
        /// How long a message takes to go (a new chat's agent starting).
        pub send_delay: Mutex<Duration>,
        /// Why the next chat a phone starts isn't made (taken by that start).
        pub new_chat_refusal: Mutex<Option<String>>,
        /// The steps of the user's work it was asked to do (key, sig), what it answers to them, and how often it was asked to look again.
        pub work_steps: Mutex<Vec<(String, String)>>,
        /// Web Claude's cards it was asked to Run or Decline (id, run, project).
        pub web_runs: Mutex<Vec<(String, bool, Option<String>)>>,
        pub work_answer: Mutex<Option<Result<(String, String), String>>>,
        pub work_refreshed: Mutex<u32>,
        /// How long a reviewed file's diff takes (a pull request fetched the first time).
        pub review_delay: Mutex<Duration>,
        /// How long the app of a Knobs card takes to show itself (a film).
        pub preview_delay: Mutex<Duration>,
        pub looks: Mutex<Vec<(bool, bool)>>,
        /// What the Desk's router answers, and what it was shown each time (the chats and the projects); what History's search finds.
        pub desk_answer: Mutex<Option<crate::desk::Route>>,
        pub desk_shown: Mutex<Vec<(Vec<crate::desk::Candidate>, Vec<String>)>>,
        pub desk_hits: Mutex<Vec<crate::history_search::ChatHit>>,
        /// What the talking Desk says (it does what `desk_answer` says, or only replies when that is None), what it was shown of
        /// the earlier exchanges, and the replies it was asked to sum up.
        pub desk_say: Mutex<String>,
        pub desk_history: Mutex<Vec<Vec<crate::desk::Exchange>>>,
        pub desk_summed: Mutex<Vec<String>>,
        pub desk_asked: Mutex<Vec<String>>,
        /// What the host says is private in each chat (none: nothing is).
        pub private_words: Mutex<HashMap<String, Result<Vec<crate::endpoints::Private>, String>>>,
        /// What closing each team's chat would throw away (slot: its agents and theirs), and the team closes it was asked for.
        pub threads: Mutex<HashMap<String, String>>,
        pub team_losses: Mutex<HashMap<String, Vec<(String, crate::orchestra::CloseCheck)>>>,
        pub team_threads: Mutex<Vec<std::collections::BTreeMap<String, String>>>,
        /// Set: the thread that gets a slot while what closing it would lose is being measured.
        pub replaced_by: Mutex<Option<String>>,
        pub team_closed: Mutex<Vec<(String, std::collections::BTreeMap<String, crate::orchestra::Agreed>)>>,
        /// What it was asked about releases: "card", "start folder action which token" and "stop".
        pub ship_asked: Mutex<Vec<String>>,
    }

    impl Host for FakeHost {
        fn send(&self, slot: String, text: String, by: String, images: Vec<protocol::RemoteImage>) -> BoxFut<Result<(), String>> {
            self.sent.lock().unwrap().push((slot, text, by));
            self.sent_images.lock().unwrap().push(images);
            let delay = *self.send_delay.lock().unwrap();
            Box::pin(async move {
                tokio::time::sleep(delay).await;
                Ok(())
            })
        }
        fn interrupt(&self, _: String) -> BoxFut<Result<(), String>> {
            Box::pin(async { Ok(()) })
        }
        fn pending(&self, _: &str) -> BoxFut<Vec<Pending>> {
            let pending = self.pending.lock().unwrap().clone();
            Box::pin(async move { pending })
        }
        fn answer(&self, _: &str, request_id: &str, allow: bool, _: Option<String>, updated: Option<serde_json::Value>, by: &str) -> BoxFut<Result<(), String>> {
            self.answered.lock().unwrap().push((request_id.into(), allow, updated, by.into()));
            self.pending.lock().unwrap().retain(|p| p.request_id != request_id);
            Box::pin(async { Ok(()) })
        }
        fn permission_image(&self, _: &str, _: &str, index: usize) -> BoxFut<Option<crate::shape_images::Prepared>> {
            let picture = self.pictures.lock().unwrap().get(index).cloned();
            Box::pin(async move { picture })
        }
        fn message_picture(&self, slot: String, record: String, index: usize, count: usize) -> BoxFut<Result<Option<protocol::RemoteImage>, String>> {
            self.message_picture_asks.lock().unwrap().push((format!("{slot} {record} of {count}"), index));
            let picture = self.message_pictures.lock().unwrap().get(index).cloned();
            let gone = picture.is_none() && count == 3;
            let delay = *self.message_picture_delay.lock().unwrap();
            Box::pin(async move {
                tokio::time::sleep(delay).await;
                if gone {
                    return Ok(None);
                }
                picture.map(Some).ok_or_else(|| "no such picture".to_string())
            })
        }
        fn tweak_set(&self, _: &str, request_id: &str, id: &str, value: f64) -> BoxFut<Result<f64, String>> {
            let answer = if request_id == "k1" {
                self.knob_calls.lock().unwrap().push((id.into(), value));
                Ok(value.clamp(0.0, 10.0))
            } else {
                Err("That card is closed.".to_string())
            };
            Box::pin(async move { answer })
        }
        fn tweak_replay(&self, _: &str, request_id: &str) -> BoxFut<Result<(), String>> {
            let answer = if request_id == "k1" {
                self.knob_calls.lock().unwrap().push((String::new(), 0.0));
                Ok(())
            } else {
                Err("That card is closed.".to_string())
            };
            Box::pin(async move { answer })
        }
        fn tweak_preview(&self, _: &str, request_id: &str, replay: bool, video: bool) -> BoxFut<Result<crate::tweaks::Look, String>> {
            self.looks.lock().unwrap().push((replay, video));
            let answer = if request_id == "k1" || request_id == "biggest" {
                let data = if request_id == "biggest" { "A".repeat(crate::clip::BYTES_MAX.div_ceil(3) * 4) } else { "AAAA".into() };
                let clip = (replay && video).then_some(crate::tweaks::Video { data, width: 414, height: 900, duration_ms: 1200 });
                let n = if replay && !video { 3 } else { 1 };
                Ok(crate::tweaks::Look { frames: (0..n).map(|i| crate::tweaks::Frame { data: "/9j/4AAQSkZJRg==".into(), at_ms: i * 80 }).collect(), video: clip })
            } else {
                Err("That card is closed.".to_string())
            };
            let delay = *self.preview_delay.lock().unwrap();
            Box::pin(async move {
                tokio::time::sleep(delay).await;
                answer
            })
        }
        fn wake(&self, slot: &str) -> Result<(), String> {
            self.woken.lock().unwrap().push(slot.into());
            Ok(())
        }
        fn close(&self, slot: &str) -> Result<(), String> {
            self.closed.lock().unwrap().push(slot.into());
            Ok(())
        }
        fn close_check(&self, slot: String) -> BoxFut<Result<Vec<(String, crate::orchestra::CloseCheck)>, String>> {
            let checks = self.team_losses.lock().unwrap().get(&slot).cloned().unwrap_or_default();
            if let Some(other) = self.replaced_by.lock().unwrap().take() {
                self.threads.lock().unwrap().insert(slot, other);
            }
            Box::pin(async move { Ok(checks) })
        }
        fn thread_id(&self, slot: &str) -> Option<String> {
            self.threads.lock().unwrap().get(slot).cloned()
        }

        fn close_team(&self, slot: &str, threads: std::collections::BTreeMap<String, String>, agreed: std::collections::BTreeMap<String, crate::orchestra::Agreed>) -> Result<(), String> {
            self.team_threads.lock().unwrap().push(threads);
            self.team_closed.lock().unwrap().push((slot.into(), agreed));
            Ok(())
        }
        fn rename(&self, slot: &str, title: String) -> Result<(), String> {
            self.renamed.lock().unwrap().push((slot.into(), title));
            Ok(())
        }
        fn set_single(&self, folder: Option<String>) -> Result<(), String> {
            self.singled.lock().unwrap().push(folder);
            Ok(())
        }
        fn start_coordinator(&self, folder: String) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("coordinator:{folder}"));
            Ok(())
        }
        fn start_suggested(&self, slot: String, id: String) -> BoxFut<Result<String, String>> {
            self.switched.lock().unwrap().push(format!("{slot}:start-suggested:{id}"));
            Box::pin(async { Ok("t9".to_string()) })
        }
        fn dismiss_suggested(&self, slot: &str, id: &str) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:dismiss-suggested:{id}"));
            Ok(())
        }
        fn resolve_thread(&self, slot: &str, resolved: bool) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:resolve:{resolved}"));
            Ok(())
        }
        fn set_answer_approvals(&self, slot: &str, on: bool) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:answers:{on}"));
            Ok(())
        }
        fn thread_story(&self, slot: String) -> BoxFut<Result<protocol::RemoteThreadStory, String>> {
            self.switched.lock().unwrap().push(format!("{slot}:story"));
            Box::pin(async { Err("no story in this test".to_string()) })
        }
        fn thread_picture(&self, slot: String, id: String) -> BoxFut<Result<protocol::RemoteImage, String>> {
            self.switched.lock().unwrap().push(format!("{slot}:picture:{id}"));
            Box::pin(async { Err("no picture in this test".to_string()) })
        }
        fn approve_thread_merge(&self, slot: String, token: String, confirmed: bool) -> BoxFut<Result<(), String>> {
            self.switched.lock().unwrap().push(format!("{slot}:merge:{token}:{confirmed}"));
            Box::pin(async { Ok(()) })
        }
        fn storage(&self) -> Result<protocol::RemoteStorage, String> {
            if !*self.storage_on.lock().unwrap() {
                return Err("This Mac can't show its storage.".into());
            }
            Ok(protocol::RemoteStorage { free_bytes: Some(40), total_bytes: Some(100), scanned_at: Some(5), scanning: false, progress: String::new(), deleting: false, items: vec![protocol::RemoteStorageItem { id: "ab12".into(), kind: "cache".into(), name: "Xcode".into(), bytes: 9, to_trash: false, note: "n".into() }], more: 0, report: None })
        }
        fn storage_scan(&self) -> BoxFut<Result<bool, String>> {
            self.storage_asked.lock().unwrap().push("scan".into());
            Box::pin(async { Ok(true) })
        }
        fn storage_clear(&self, ids: Vec<String>) -> BoxFut<Result<(usize, u64), String>> {
            self.storage_asked.lock().unwrap().push(format!("clear:{}", ids.join(",")));
            let n = ids.len();
            Box::pin(async move { Ok((n, 9)) })
        }
        fn shell_run(&self, slot: String, id: String, command: String) -> BoxFut<Result<(), String>> {
            self.switched.lock().unwrap().push(format!("{slot}:shell:{id}:{command}"));
            Box::pin(async { Ok(()) })
        }
        fn shell_input(&self, slot: String, id: String, text: String) -> BoxFut<Result<(), String>> {
            self.switched.lock().unwrap().push(format!("{slot}:shell-input:{id}:{text}"));
            Box::pin(async { Ok(()) })
        }
        fn shell_stop(&self, slot: &str, id: &str) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:shell-stop:{id}"));
            Ok(())
        }
        fn todo_projects(&self) -> Vec<String> {
            self.todo_lists.lock().unwrap().clone()
        }
        fn todos(&self, project: &str) -> Result<protocol::RemoteUserTodos, String> {
            self.todos_asked.lock().unwrap().push(project.to_string());
            Ok(protocol::RemoteUserTodos { project: project.into(), name: "x".into(), items: vec![] })
        }
        fn projects(&self) -> BoxFut<Vec<(String, String)>> {
            let p = self.projects.lock().unwrap().clone();
            Box::pin(async move { p })
        }
        fn set_permissions(&self, slot: &str, permissions: protocol::RemotePermissions) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:{}", permissions.as_str()));
            Ok(())
        }
        fn set_preset(&self, slot: &str, preset: &str) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:preset:{preset}"));
            Ok(())
        }
        fn set_workflow(&self, slot: &str, workflow: protocol::RemoteWorkflow) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:workflow:{}", workflow.as_str()));
            Ok(())
        }
        fn set_highlights(&self, slot: &str, on: bool) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:highlights:{on}"));
            Ok(())
        }
        fn set_account(&self, slot: &str, account: Option<&str>) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:account:{}", account.unwrap_or("default")));
            Ok(())
        }
        fn continue_turns(&self, slot: &str) {
            self.switched.lock().unwrap().push(format!("{slot}:continue"));
        }
        fn queue_switch(&self, slot: &str, change: serde_json::Value, when: protocol::RemoteWhen) -> Result<(), String> {
            self.switched.lock().unwrap().push(format!("{slot}:queued:{}:{change}", when.as_str()));
            Ok(())
        }
        fn new_chat(&self, folder: String, text: String, by: String, permissions: protocol::RemotePermissions, preset: Option<String>, workflow: protocol::RemoteWorkflow, provider: Option<String>, images: Vec<protocol::RemoteImage>, model: NewChatModel) -> BoxFut<Result<String, String>> {
            self.started_images.lock().unwrap().push(images.len());
            self.started_model.lock().unwrap().push(model);
            self.started_provider.lock().unwrap().push(provider);
            self.started_flow.lock().unwrap().push(workflow);
            self.started_with.lock().unwrap().push((permissions, preset));
            self.started.lock().unwrap().push((folder, text, by));
            let delay = *self.new_chat_delay.lock().unwrap();
            let refused = self.new_chat_refusal.lock().unwrap().take();
            Box::pin(async move {
                tokio::time::sleep(delay).await;
                refused.map_or(Ok("s9".to_string()), Err)
            })
        }
        fn work_step(&self, key: String, sig: String) -> BoxFut<Result<(String, String), String>> {
            self.work_steps.lock().unwrap().push((key, sig));
            let answer = self.work_answer.lock().unwrap().clone().unwrap_or(Ok(("sent".into(), "Chat one".into())));
            Box::pin(async move { answer })
        }
        fn work_refresh(&self) -> Result<(), String> {
            *self.work_refreshed.lock().unwrap() += 1;
            Ok(())
        }
        fn web_run(&self, id: String, run: bool, folder: Option<String>) -> BoxFut<Result<(), String>> {
            self.web_runs.lock().unwrap().push((id, run, folder));
            Box::pin(async { Ok(()) })
        }
        fn desk_route(&self, _text: String, chats: Vec<crate::desk::Candidate>, projects: Vec<String>) -> BoxFut<crate::desk::Route> {
            self.desk_shown.lock().unwrap().push((chats, projects));
            let answer = self.desk_answer.lock().unwrap().clone().unwrap_or(crate::desk::Route::Ask { chats: vec![], unsure: true });
            Box::pin(async move { answer })
        }
        fn desk_talk(&self, _desk: String, _text: String, history: Vec<crate::desk::Exchange>, chats: Vec<crate::desk::Candidate>, projects: Vec<String>) -> BoxFut<crate::desk::Talk> {
            self.desk_shown.lock().unwrap().push((chats, projects));
            self.desk_history.lock().unwrap().push(history);
            let talk = crate::desk::Talk { say: self.desk_say.lock().unwrap().clone(), route: self.desk_answer.lock().unwrap().clone() };
            Box::pin(async move { talk })
        }
        fn desk_summary(&self, question: String, reply: String) -> BoxFut<Result<String, String>> {
            self.desk_asked.lock().unwrap().push(question);
            self.desk_summed.lock().unwrap().push(reply.clone());
            Box::pin(async move { Ok(format!("In short: {reply}")) })
        }
        fn desk_search(&self, _terms: String) -> BoxFut<Result<Vec<crate::history_search::ChatHit>, String>> {
            let hits = self.desk_hits.lock().unwrap().clone();
            Box::pin(async move { Ok(hits) })
        }
        fn desk_answer(&self, question: String, chats: Vec<crate::desk::PastChat>) -> BoxFut<Result<String, String>> {
            let answer = format!("{question}: from {}", chats.iter().map(|c| c.id.as_str()).collect::<Vec<_>>().join(", "));
            Box::pin(async move { Ok(answer) })
        }
        fn chat_words(&self, slot: String) -> BoxFut<Result<Vec<crate::endpoints::Private>, String>> {
            let words = self.private_words.lock().unwrap().get(&slot).cloned().unwrap_or(Ok(vec![]));
            Box::pin(async move { words })
        }
        fn suggest_reply(&self, prompt: String) -> BoxFut<Result<String, String>> {
            self.prompts.lock().unwrap().push(prompt);
            let mut replies = self.replies.lock().unwrap();
            let reply = if replies.is_empty() { Ok("[]".to_string()) } else { replies.remove(0) };
            let delay = *self.suggest_delay.lock().unwrap();
            Box::pin(async move {
                tokio::time::sleep(delay).await;
                reply
            })
        }
        fn cruise_reply(&self, prompt: String) -> BoxFut<Result<String, String>> {
            self.cruise_prompts.lock().unwrap().push(prompt);
            let reply = self.cruise_replies.lock().unwrap().pop().unwrap_or_else(|| Ok("[]".to_string()));
            Box::pin(async move { reply })
        }
        fn diff(&self, _: String, path: String) -> BoxFut<Result<String, String>> {
            Box::pin(async move { if path == "/p/a.rs" { Ok("--- a\n+++ b\n".into()) } else { Err("not changed".into()) } })
        }
        fn scoped_diff(&self, _: String, path: String, scope: protocol::RemoteChangeScope) -> BoxFut<Result<String, String>> {
            Box::pin(async move { Ok(format!("{scope:?} {path}")) })
        }
        fn changes(&self, _: String, scope: protocol::RemoteChangeScope) -> BoxFut<Result<protocol::RemoteChanges, String>> {
            let file = protocol::RemoteChangedFile { path: format!("/p/{scope:?}.rs"), created: false, deleted: false, added: 2, removed: 1 };
            Box::pin(async move { Ok(protocol::RemoteChanges { files: vec![file], base: (scope == protocol::RemoteChangeScope::Branch).then(|| "main".into()) }) })
        }
        fn review_diff(&self, _: String, path: String, target: super::super::hub::ReviewTarget) -> BoxFut<Result<String, String>> {
            let delay = *self.review_delay.lock().unwrap();
            Box::pin(async move {
                tokio::time::sleep(delay).await;
                // The review leaves /p/a.rs alone: headers and no hunk, as phone_diff gives a file with no change.
                Ok(if path == "/p/a.rs" { "--- /p/a.rs\n+++ /p/a.rs\n".into() } else { format!("@@ review {path} pr={:?} base={:?}", target.pr, target.base) })
            })
        }
        fn pulls(&self, slot: String, fresh: bool) -> BoxFut<Result<protocol::RemotePulls, String>> {
            Box::pin(async move { Ok(protocol::RemotePulls { github: Some(format!("o/{slot}")), empty: fresh.then(|| "fresh".to_string()), sections: vec![] }) })
        }
        fn pull_step(&self, _slot: String, key: String) -> BoxFut<Result<String, String>> {
            Box::pin(async move { Ok(format!("did {key}")) })
        }
        fn dashboard_trust(&self, _slot: String, file: String, _hash: String) -> BoxFut<Result<(), String>> {
            Box::pin(async move { if file == "ops.json" { Ok(()) } else { Err("That dashboard is gone.".into()) } })
        }
        fn ship_card(&self, folder: String) -> BoxFut<Result<protocol::RemoteShip, String>> {
            self.ship_asked.lock().unwrap().push(format!("card {folder}"));
            Box::pin(async move { Ok(ship_fixture(&folder)) })
        }
        fn ship_start(&self, folder: String, action: String, which: Option<String>, token: String) -> BoxFut<Result<(), String>> {
            self.ship_asked.lock().unwrap().push(format!("start {folder} {action} {} {token}", which.unwrap_or_default()));
            Box::pin(async { Ok(()) })
        }
        fn ship_stop(&self, folder: String) -> BoxFut<Result<bool, String>> {
            self.ship_asked.lock().unwrap().push(format!("stop {folder}"));
            Box::pin(async { Ok(true) })
        }
        fn artifacts(&self, slot: String) -> BoxFut<Result<Vec<protocol::RemoteArtifact>, String>> {
            Box::pin(async move { Ok(vec![protocol::RemoteArtifact { name: format!("{slot}/map.html"), kind: "html".into(), modified: 7, size: 12 }]) })
        }
        fn artifact_read(&self, _: String, name: String) -> BoxFut<Result<String, String>> {
            Box::pin(async move { Ok(format!("text of {name}")) })
        }
        fn artifact_folder(&self, _: String) -> BoxFut<Result<std::path::PathBuf, String>> {
            let folder = self.artifact_dir.lock().unwrap().clone();
            let gate = self.artifact_gate.lock().unwrap().take();
            Box::pin(async move {
                if let Some(gate) = gate {
                    let _ = gate.await;
                }
                folder.ok_or_else(|| "That chat has no folder.".to_string())
            })
        }
        fn file_find(&self, _: String, query: String) -> BoxFut<Result<Vec<String>, String>> {
            Box::pin(async move { Ok(vec![format!("src/{query}.ts")]) })
        }
        fn file_read(&self, _: String, path: String) -> BoxFut<Result<String, String>> {
            Box::pin(async move { Ok(format!("text of {path}")) })
        }
        fn history(&self, _: String, _: Option<usize>) -> BoxFut<Result<crate::history::Page, String>> {
            let h = self.history.lock().unwrap().clone();
            Box::pin(async move { Ok(crate::history::Page { events: h, hidden: 0 }) })
        }
        fn mac_name(&self) -> String {
            "Test Mac".into()
        }
        fn app_version(&self) -> String {
            "0.0.0".into()
        }
        fn hosts(&self) -> Vec<String> {
            vec!["192.168.1.5".into(), "100.64.0.7".into()]
        }
    }

    pub struct Rig {
        pub gw: Arc<Gateway>,
        pub bus: Arc<EventBus>,
        pub hub: Arc<SessionHub>,
        pub store: Arc<RemoteStore>,
        pub host: Arc<FakeHost>,
    }

    /// This run's epoch in the tests.
    pub const EPOCH: u64 = 7;

    pub fn rig() -> Rig {
        let remote = crate::remote::Remote::default();
        let (bus, hub, store) = (remote.bus.clone(), remote.hub.clone(), remote.store.clone());
        store.set_enabled(true).unwrap();
        let host = Arc::new(FakeHost::default());
        let mac = generate_keypair().unwrap();
        let gw = Gateway::new(bus.clone(), hub.clone(), store.clone(), host.clone(), mac, EPOCH);
        Rig { gw, bus, hub, store, host }
    }

    /// A phone: its link, its channel once in, and its own request numbers.
    pub struct Phone {
        pub link: Link,
        pub channel: Channel,
        next: u64,
        /// The addresses its Welcome gave.
        pub hosts: Vec<String>,
        /// The public name its Welcome gave.
        pub anywhere: Option<String>,
    }

    impl Phone {
        pub async fn next(&mut self) -> Option<ServerMessage> {
            loop {
                let frame = tokio::time::timeout(Duration::from_secs(5), self.link.from_peer.recv()).await.ok()??;
                if let Some(plain) = self.channel.open(&frame).ok()? {
                    return serde_json::from_slice(&plain).ok();
                }
            }
        }

        pub fn send(&mut self, msg: &ClientMessage) {
            for f in self.channel.seal(&serde_json::to_vec(msg).unwrap()).unwrap() {
                self.link.to_peer.try_send(f).unwrap();
            }
        }

        /// Asks, and returns the answer (skipping whatever else comes first).
        pub async fn ask(&mut self, request: Request) -> (Option<serde_json::Value>, Option<String>, Vec<ServerMessage>) {
            self.next += 1;
            let id = self.next;
            self.send(&ClientMessage::Request { id, request });
            let mut before = Vec::new();
            loop {
                match self.next().await.expect("an answer") {
                    ServerMessage::Response { id: got, ok, error } if got == id => return (ok, error, before),
                    other => before.push(other),
                }
            }
        }
    }

    /// Runs a phone's side: pairing (with the QR secret) or connecting, then hello. Err: the gateway closed on it.
    pub async fn phone(gw: &Arc<Gateway>, key: &Keypair, secret: Option<[u8; 32]>, protocol: u32) -> Result<Phone, String> {
        phone_with(gw, key, secret, protocol, &[]).await
    }

    /// `phone`, saying in its hello what it can read (see protocol::PHONE_EXTRAS).
    pub async fn phone_with(gw: &Arc<Gateway>, key: &Keypair, secret: Option<[u8; 32]>, protocol: u32, features: &[&str]) -> Result<Phone, String> {
        let (mine, theirs) = link_pair();
        gw.accept(theirs);
        phone_on(mine, key, secret, protocol, features).await
    }

    /// The phone's side on a link already open.
    pub async fn phone_on(mut mine: Link, key: &Keypair, secret: Option<[u8; 32]>, protocol: u32, features: &[&str]) -> Result<Phone, String> {
        let mut hs = match secret {
            Some(s) => {
                mine.to_peer.send(vec![secure::PAIR]).await.map_err(|e| e.to_string())?;
                Handshake::pair_initiator(key, &s)?
            }
            None => {
                mine.to_peer.send(vec![secure::CONNECT]).await.map_err(|e| e.to_string())?;
                Handshake::connect_initiator(key)?
            }
        };
        mine.to_peer.send(hs.write()?).await.map_err(|e| e.to_string())?;
        let second = tokio::time::timeout(Duration::from_secs(5), mine.from_peer.recv()).await.map_err(|_| "timed out".to_string())?.ok_or("closed")?;
        hs.read(&second)?;
        mine.to_peer.send(hs.write()?).await.map_err(|e| e.to_string())?;
        let (_, channel) = hs.finish()?;
        let mut p = Phone { link: mine, channel, next: 0, hosts: Vec::new(), anywhere: None };
        p.send(&ClientMessage::Hello { protocol, app_version: "1.0".into(), device_name: "Test phone".into(), features: features.iter().map(|f| f.to_string()).collect() });
        match p.next().await {
            Some(ServerMessage::Welcome { hosts, anywhere, .. }) => {
                p.hosts = hosts;
                p.anywhere = anywhere;
                Ok(p)
            }
            other => Err(format!("no welcome: {other:?}")),
        }
    }

    pub fn offer_secret(store: &RemoteStore) -> [u8; 32] {
        store.start_offer(super::super::now_ms()).unwrap().secret
    }

    async fn paired(r: &Rig) -> (Keypair, Phone) {
        let key = generate_keypair().unwrap();
        let p = phone(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION).await.unwrap();
        (key, p)
    }

    fn user(t: &str) -> UiEvent {
        UiEvent::UserText { text: t.into(), at: None, sent_by: None, images: 0, record: None }
    }

    #[tokio::test]
    async fn a_phone_with_the_code_pairs_and_is_listed_and_can_come_back_without_it() {
        let r = rig();
        let (key, mut p) = paired(&r).await;
        assert!(matches!(p.next().await, Some(ServerMessage::Chats { .. })), "it is sent the chat list first");
        let devices = r.store.saved().devices;
        assert_eq!((devices.len(), devices[0].name.as_str()), (1, "Test phone"));
        assert_eq!(r.gw.connected(), vec![devices[0].id.clone()]);
        drop(p);
        assert!(phone(&r.gw, &key, None, PROTOCOL_VERSION).await.is_ok(), "connecting again needs no code");
    }

    #[tokio::test]
    async fn the_welcome_gives_the_addresses_the_mac_can_be_reached_at_to_a_new_phone_and_one_coming_back() {
        let r = rig();
        let (key, p) = paired(&r).await;
        assert_eq!(p.hosts, vec!["192.168.1.5", "100.64.0.7"], "a phone that has just paired learns the Tailscale address too");
        drop(p);
        let again = phone(&r.gw, &key, None, PROTOCOL_VERSION).await.unwrap();
        assert_eq!(again.hosts, vec!["192.168.1.5", "100.64.0.7"], "and so does one paired before Tailscale was on");
    }

    #[tokio::test]
    async fn a_phone_that_never_paired_is_turned_away() {
        let r = rig();
        let stranger = generate_keypair().unwrap();
        assert!(phone(&r.gw, &stranger, None, PROTOCOL_VERSION).await.is_err());
        assert!(r.store.saved().devices.is_empty());
    }

    #[tokio::test]
    async fn a_wrong_guess_leaves_the_code_on_screen_and_a_right_one_uses_it_up() {
        let r = rig();
        assert!(phone(&r.gw, &generate_keypair().unwrap(), Some([1u8; 32]), PROTOCOL_VERSION).await.is_err(), "no code on screen");
        let secret = offer_secret(&r.store);
        let mut wrong = secret;
        wrong[0] ^= 1;
        assert!(phone(&r.gw, &generate_keypair().unwrap(), Some(wrong), PROTOCOL_VERSION).await.is_err(), "a wrong guess");
        assert!(r.store.offer_open(super::super::now_ms()), "and it can't burn the code the user is showing");
        let key = generate_keypair().unwrap();
        assert!(phone(&r.gw, &key, Some(secret), PROTOCOL_VERSION).await.is_ok(), "the real code still pairs");
        assert!(!r.store.offer_open(super::super::now_ms()), "and it is used up now");
        assert!(phone(&r.gw, &generate_keypair().unwrap(), Some(secret), PROTOCOL_VERSION).await.is_err(), "so it can't be used twice");
        assert_eq!(r.store.saved().devices.len(), 1);
    }

    #[tokio::test]
    async fn a_phone_on_another_protocol_is_welcomed_then_closed() {
        let r = rig();
        let mut p = phone(&r.gw, &generate_keypair().unwrap(), Some(offer_secret(&r.store)), PROTOCOL_VERSION + 1).await.unwrap();
        assert!(p.next().await.is_none(), "closed after its welcome");
    }

    #[tokio::test]
    async fn a_removed_phone_is_disconnected_at_once_and_cant_come_back() {
        let r = rig();
        let (key, mut p) = paired(&r).await;
        let id = r.store.saved().devices[0].id.clone();
        assert!(first_send(&r.gw.sent, &id, "m-1"));
        r.store.remove_device(&id).unwrap();
        r.gw.forget_device(&id);
        assert!(first_send(&r.gw.sent, &id, "m-1"), "what it sent is let go with it");
        let started = std::time::Instant::now();
        while p.next().await.is_some() {}
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(phone(&r.gw, &key, None, PROTOCOL_VERSION).await.is_err());
    }

    #[tokio::test]
    async fn a_phone_too_slow_with_its_handshake_is_dropped_and_a_crowd_cant_hold_the_door() {
        let r = rig();
        tokio::time::pause();
        let mut half_open = Vec::new();
        for _ in 0..HANDSHAKES_AT_ONCE {
            let (mine, theirs) = link_pair();
            r.gw.accept(theirs);
            half_open.push(mine);
        }
        tokio::task::yield_now().await;
        // A fifth is refused while four are in their handshake.
        let (mut fifth, theirs) = link_pair();
        r.gw.accept(theirs);
        tokio::time::advance(Duration::from_millis(10)).await;
        assert!(fifth.from_peer.recv().await.is_none());
        // And the four are dropped when their time runs out.
        tokio::time::advance(HANDSHAKE_WAIT + Duration::from_secs(1)).await;
        for mut h in half_open {
            assert!(h.from_peer.recv().await.is_none());
        }
    }

    /// The public way, on loopback, as Funnel's proxy would reach it.
    struct Public {
        addr: String,
        task: tokio::task::JoinHandle<()>,
    }

    async fn public(gw: &Arc<Gateway>) -> Public {
        public_with(gw, crate::remote::transport::PUBLIC).await
    }

    async fn public_with(gw: &Arc<Gateway>, limits: crate::remote::transport::Limits) -> Public {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        Public { addr, task: gw.serve_public_with(listener, limits) }
    }

    impl Public {
        async fn link(&self) -> Link {
            crate::remote::transport::connect_lan(&self.addr).await.unwrap()
        }

        async fn phone(&self, key: &Keypair, secret: Option<[u8; 32]>) -> Result<Phone, String> {
            phone_on(self.link().await, key, secret, PROTOCOL_VERSION, &[]).await
        }
    }

    /// Reads until the connection is gone: whether it went within a second.
    async fn gone(p: &mut Phone) -> bool {
        tokio::time::timeout(Duration::from_secs(1), async { while p.link.from_peer.recv().await.is_some() {} }).await.is_ok()
    }

    #[tokio::test]
    async fn a_paired_phone_comes_in_the_public_way_and_a_stranger_doesnt() {
        let r = rig();
        let (key, _p) = paired(&r).await;
        let way = public(&r.gw).await;
        let mut p = way.phone(&key, None).await.expect("a paired phone");
        assert!(matches!(p.next().await, Some(ServerMessage::Chats { .. })));
        assert!(way.phone(&generate_keypair().unwrap(), None).await.is_err(), "a key that never paired");
        assert_eq!(r.store.saved().devices.len(), 1);
    }

    #[tokio::test]
    async fn pairing_is_refused_the_public_way_and_the_code_stays_for_the_local_one() {
        let r = rig();
        let way = public(&r.gw).await;
        let secret = offer_secret(&r.store);
        let mut link = way.link().await;
        link.to_peer.send(vec![secure::PAIR]).await.unwrap();
        assert!(tokio::time::timeout(Duration::from_secs(1), link.from_peer.recv()).await.expect("hung up at the mode").is_none());
        assert!(way.phone(&generate_keypair().unwrap(), Some(secret)).await.is_err());
        assert!(r.store.saved().devices.is_empty());
        assert!(r.store.offer_open(super::super::now_ms()), "the code isn't used up");
        assert!(phone(&r.gw, &generate_keypair().unwrap(), Some(secret), PROTOCOL_VERSION).await.is_ok(), "it pairs on the local way");
    }

    #[tokio::test]
    async fn strangers_filling_the_public_way_leave_the_local_one_free() {
        let r = rig();
        let (key, p) = paired(&r).await;
        drop(p);
        let way = public(&r.gw).await;
        let mut strangers = Vec::new();
        for _ in 0..20 {
            strangers.push(crate::remote::transport::connect_lan(&way.addr).await);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(phone(&r.gw, &key, None, PROTOCOL_VERSION).await.is_ok(), "a phone at home gets in all the same");
    }

    #[tokio::test]
    async fn a_public_connection_that_doesnt_finish_its_handshake_is_dropped_sooner() {
        let r = rig();
        let limits = crate::remote::transport::Limits { handshake_wait: Duration::from_millis(200), ..crate::remote::transport::PUBLIC };
        let way = public_with(&r.gw, limits).await;
        let mut link = way.link().await;
        link.to_peer.send(vec![secure::CONNECT]).await.unwrap();
        assert!(tokio::time::timeout(Duration::from_secs(1), link.from_peer.recv()).await.expect("dropped").is_none());
    }

    #[tokio::test]
    async fn removing_a_phone_ends_its_public_connection_at_once() {
        let r = rig();
        let (key, p) = paired(&r).await;
        drop(p);
        let way = public(&r.gw).await;
        let mut p = way.phone(&key, None).await.unwrap();
        let id = r.store.saved().devices[0].id.clone();
        r.store.remove_device(&id).unwrap();
        r.gw.forget_device(&id);
        assert!(gone(&mut p).await);
        assert!(way.phone(&key, None).await.is_err());
    }

    #[tokio::test]
    async fn closing_the_public_way_ends_its_connections_and_leaves_the_local_ones() {
        let r = rig();
        let (key, mut local) = paired(&r).await;
        let way = public(&r.gw).await;
        let mut p = way.phone(&key, None).await.unwrap();
        let mut half = way.link().await;
        half.to_peer.send(vec![secure::CONNECT]).await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        way.task.abort();
        assert!(gone(&mut p).await, "the one that was in");
        assert!(tokio::time::timeout(Duration::from_secs(1), half.from_peer.recv()).await.expect("the one half way").is_none());
        // It panics if the local one was hung up on too.
        local.ask(Request::Subscribe { slot: "nope".into(), after: 0, epoch: EPOCH }).await;
    }

    #[tokio::test]
    async fn the_welcome_gives_the_public_name_only_while_the_setting_is_on() {
        let r = rig();
        let (key, p) = paired(&r).await;
        assert_eq!(p.anywhere, None);
        r.store.set_anywhere(true).unwrap();
        assert!(r.store.set_anywhere_name("mac.tail0.ts.net:10000"));
        let p = phone(&r.gw, &key, None, PROTOCOL_VERSION).await.unwrap();
        assert_eq!(p.anywhere.as_deref(), Some("mac.tail0.ts.net:10000"));
        r.store.set_anywhere(false).unwrap();
        let p = phone(&r.gw, &key, None, PROTOCOL_VERSION).await.unwrap();
        assert_eq!(p.anywhere, None);
    }

    #[tokio::test]
    async fn a_phone_follows_a_chat_from_its_start_then_live_and_catches_up_from_where_it_was() {
        let r = rig();
        r.hub.opened("a", "/p/lantern");
        *r.host.history.lock().unwrap() = vec![user("earlier")];
        let (key, mut p) = paired(&r).await;
        let (ok, err, before) = p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert_eq!((ok, err), (None, None), "done: no result, no error");
        assert!(before.iter().any(|m| matches!(m, ServerMessage::Reset { slot, done: true, events, .. } if slot == "a" && events.len() == 1)));
        r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: "b".into(), text: "now".into(), at: None });
        r.bus.publish("b", user("another chat"));
        let live = loop {
            match p.next().await.unwrap() {
                ServerMessage::Event { slot, seq, event } => break (slot, seq, event),
                _ => continue,
            }
        };
        assert_eq!(live, ("a".into(), 1, RemoteEvent::AssistantText { block_id: "b".into(), text: "now".into(), at: None }));
        drop(p);
        // Away for a bit: two more events, then it comes back from number 1.
        r.bus.publish("a", user("x"));
        r.bus.publish("a", UiEvent::ContextUsed { tokens: 1 });
        let mut p = phone(&r.gw, &key, None, PROTOCOL_VERSION).await.unwrap();
        let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after: 1, epoch: EPOCH }).await;
        let caught: Vec<u64> = before.iter().filter_map(|m| if let ServerMessage::Event { seq, .. } = m { Some(*seq) } else { None }).collect();
        assert_eq!(caught, vec![2], "only what it missed, and only what a phone is sent");
    }

    #[tokio::test]
    async fn provider_usage_is_sent_without_claude_only_to_capable_phones() {
        let r = rig();
        r.hub.opened("a", "/p");
        let usage = crate::ui_event::ProviderUsage { provider: "codex".into(), updated_at: 10, windows: vec![crate::ui_event::UsageWindow { label: "5 hours".into(), used: 0.2, resets_at: None, minutes: Some(300) }] };
        r.bus.publish("a", UiEvent::ProviderUsage { usage: usage.clone() });
        let key = generate_keypair().unwrap();
        let mut old = phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, &[protocol::PHONE_EXTRAS]).await.unwrap();
        let (_, _, before) = old.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert!(!before.iter().any(|m| matches!(m, ServerMessage::ProviderUsage { .. } | ServerMessage::Plan { .. })));
        let key = generate_keypair().unwrap();
        let mut new = phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, &[protocol::PHONE_EXTRAS, "provider_usage"]).await.unwrap();
        let (_, _, before) = new.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert!(before.iter().any(|m| matches!(m, ServerMessage::ProviderUsage { usage: readings } if readings == &vec![usage.clone()])));
    }

    #[tokio::test]
    async fn a_phone_is_sent_the_commands_plan_context_and_usage_only_if_it_said_it_can_read_them() {
        let r = rig();
        r.hub.opened("a", "/p");
        let todo = |status: &str| crate::ui_event::Todo { content: "Write tests".into(), status: status.into(), active_form: "Writing tests".into() };
        r.bus.publish("a", UiEvent::Commands { commands: vec![crate::ui_event::SlashCommand { name: "review".into(), description: "Review".into(), argument_hint: String::new() }] });
        r.bus.publish("a", UiEvent::Todos { parent: None, items: vec![todo("pending")] });
        r.bus.publish("a", UiEvent::Todos { parent: None, items: vec![todo("completed")] });
        r.bus.publish("a", UiEvent::ContextUsed { tokens: 90_000 });
        r.bus.publish("a", UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: Some(200_000) });
        r.bus.publish("b", UiEvent::PlanUsage { used: 0.4, resets_at: Some(99), status: "allowed".into() });
        r.bus.publish("b", UiEvent::WeekUsage { used: 0.25, resets_at: Some(777) });
        let reset_of = |before: Vec<ServerMessage>| -> Vec<RemoteEvent> { before.into_iter().filter_map(|m| if let ServerMessage::Reset { events, .. } = m { Some(events) } else { None }).flatten().collect() };

        let key = generate_keypair().unwrap();
        let mut old = phone(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION).await.unwrap();
        let (_, _, before) = old.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert!(reset_of(before.to_vec()).iter().all(|e| !e.is_extra()), "an older phone is sent none of them");
        assert!(!before.iter().any(|m| matches!(m, ServerMessage::Plan { .. })));

        let key = generate_keypair().unwrap();
        let mut new = phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, &[protocol::PHONE_EXTRAS]).await.unwrap();
        let (_, _, before) = new.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        let usage = |msgs: &[ServerMessage]| msgs.iter().find_map(|m| if let ServerMessage::Plan { used, resets_at, week_used, week_resets_at, .. } = m { Some((*used, *resets_at, *week_used, *week_resets_at)) } else { None });
        let mut plan = usage(&before);
        let events: Vec<RemoteEvent> = reset_of(before).into_iter().filter(|e| e.is_extra()).collect();
        assert_eq!(events.len(), 4, "the latest of each, however many were said: {events:?}");
        assert!(matches!(&events[0], RemoteEvent::Commands { commands } if commands[0].name == "review"));
        assert!(matches!(&events[1], RemoteEvent::Todos { items } if items.len() == 1 && items[0].status == "completed"));
        assert_eq!(events[2], RemoteEvent::Context { tokens: 90_000, window: Some(200_000) });
        assert_eq!(events[3], RemoteEvent::Background { tasks: vec![] }, "nothing in the background, said so it clears what the phone had");
        // The account's usage comes as a message of its own, once it has been said (by any chat).
        while plan.is_none() {
            plan = usage(&[new.next().await.unwrap()]);
        }
        assert_eq!(plan, Some((0.4, Some(99), Some(0.25), Some(777))), "the weekly window comes with it");

        // Live, too: one that said it can read them gets a new plan at once; the other doesn't.
        r.bus.publish("a", UiEvent::Todos { parent: None, items: vec![todo("in_progress")] });
        r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: "b".into(), text: "done".into(), at: None });
        async fn next_event(p: &mut Phone) -> RemoteEvent {
            loop {
                if let ServerMessage::Event { event, .. } = p.next().await.unwrap() {
                    return event;
                }
            }
        }
        assert!(matches!(next_event(&mut new).await, RemoteEvent::Todos { .. }));
        assert!(matches!(next_event(&mut old).await, RemoteEvent::AssistantText { .. }), "an older phone is sent the text and not the plan");
    }

    /// Every chat on a second Claude account and none on the default login: the phone is still sent the account's limits, with
    /// the default login said to be unseen (not a made-up 0%).
    #[tokio::test]
    async fn a_second_accounts_limits_reach_the_phone_while_the_default_login_has_said_nothing() {
        let r = rig();
        r.hub.set_accounts(vec![account("work", "Work")]);
        r.hub.opened("b", "/p");
        r.hub.set_account_of("b", Some("work"));
        r.bus.publish("b", UiEvent::PlanUsage { used: 0.6, resets_at: Some(7), status: "allowed".into() });
        r.bus.publish("b", UiEvent::WeekUsage { used: 0.86, resets_at: Some(900) });
        let key = generate_keypair().unwrap();
        let mut p = phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, &[protocol::PHONE_EXTRAS]).await.unwrap();
        let (_, _, before) = p.ask(Request::Subscribe { slot: "b".into(), after: 0, epoch: EPOCH }).await;
        let plan = |msgs: &[ServerMessage]| msgs.iter().find_map(|m| if let ServerMessage::Plan { default_unseen, accounts, .. } = m { Some((*default_unseen, accounts.clone())) } else { None });
        let mut sent = plan(&before);
        while sent.is_none() {
            sent = plan(&[p.next().await.unwrap()]);
        }
        let (unseen, accounts) = sent.unwrap();
        assert!(unseen, "the default login hasn't said its limits");
        assert_eq!(accounts.len(), 1);
        assert_eq!((accounts[0].name.as_str(), accounts[0].used, accounts[0].week_used), ("Work", Some(0.6), Some(0.86)));
    }

    #[tokio::test]
    async fn a_phone_can_read_what_a_finished_step_printed_while_the_mac_keeps_it() {
        let r = rig();
        r.hub.opened("a", "/p");
        r.bus.publish("a", UiEvent::ToolStarted { parent: None, tool_use_id: "t1".into(), name: "Bash".into(), summary: "npm test".into() });
        r.bus.publish("a", UiEvent::ToolFinished { parent: None, tool_use_id: "t1".into(), is_error: false, output: "3 passed".into() });
        r.bus.publish("a", UiEvent::ToolStarted { parent: None, tool_use_id: "t2".into(), name: "Read".into(), summary: "/p/.env".into() });
        r.bus.publish("a", UiEvent::ToolFinished { parent: None, tool_use_id: "t2".into(), is_error: false, output: "API_KEY=hunter2".into() });
        let (_, mut p) = paired(&r).await;
        assert_eq!(p.ask(Request::StepOutput { slot: "a".into(), tool_use_id: "t1".into() }).await.0, Some(json!("3 passed")));
        let (ok, err, _) = p.ask(Request::StepOutput { slot: "a".into(), tool_use_id: "t2".into() }).await;
        assert!(ok.is_none() && err.is_some(), "what Claude read from a file is not sent to a phone");
        let (ok, err, _) = p.ask(Request::StepOutput { slot: "a".into(), tool_use_id: "gone".into() }).await;
        assert!(ok.is_none() && err.unwrap().contains("isn't kept"));
        assert!(p.ask(Request::StepOutput { slot: "nope".into(), tool_use_id: "t1".into() }).await.1.unwrap().contains("isn't open"));
    }

    #[tokio::test]
    async fn only_what_the_protocol_lists_can_be_asked_and_only_of_open_chats() {
        let r = rig();
        r.hub.opened("a", "/p");
        let (_, mut p) = paired(&r).await;
        let (_, err, _) = p.ask(Request::Send { slot: "nope".into(), text: "hi".into(), client_id: "c1".into(), images: None }).await;
        assert!(err.unwrap().contains("isn't open"));
        let (_, err, _) = p.ask(Request::Send { slot: "a".into(), text: "  ".into(), client_id: "c1".into(), images: None }).await;
        assert!(err.is_some());
        let (_, err, _) = p.ask(Request::Send { slot: "a".into(), text: "hi".into(), client_id: "../x".into(), images: None }).await;
        assert!(err.is_some());
        let (_, err, _) = p.ask(Request::Send { slot: "a".into(), text: "ship it".into(), client_id: "m-1".into(), images: None }).await;
        assert!(err.is_none());
        let device = r.store.saved().devices[0].id.clone();
        assert_eq!(r.host.sent.lock().unwrap()[0], ("a".into(), "ship it".into(), format!("{device}:m-1")));
        // Anything not in the protocol isn't even read: the connection ends.
        for f in p.channel.seal(br#"{"type":"request","id":99,"request":{"op":"run_shell","command":"rm -rf /"}}"#).unwrap() {
            p.link.to_peer.try_send(f).unwrap();
        }
        assert!(p.next().await.is_none());
    }

    #[tokio::test]
    async fn a_message_sent_again_is_not_sent_twice() {
        let r = rig();
        r.hub.opened("a", "/p");
        let (_, mut p) = paired(&r).await;
        let send = |text: &str, id: &str| Request::Send { slot: "a".into(), text: text.into(), client_id: id.into(), images: None };
        assert!(p.ask(send("ship it", "m-1")).await.1.is_none());
        // Its answer was lost, so the phone sends it again: it is answered as sent, and Claude gets it once.
        assert!(p.ask(send("ship it", "m-1")).await.1.is_none());
        assert!(p.ask(send("and tag it", "m-2")).await.1.is_none());
        let sent = r.host.sent.lock().unwrap().clone();
        assert_eq!(sent.iter().map(|s| s.1.as_str()).collect::<Vec<_>>(), vec!["ship it", "and tag it"]);

        // Another phone's id is its own; one that didn't go can be sent again; only the latest ids are kept.
        assert!(first_send(&r.gw.sent, "phone-b", "m-1"));
        unsent(&r.gw.sent, "phone-b", "m-1");
        assert!(first_send(&r.gw.sent, "phone-b", "m-1"));
        for i in 0..SENT_IDS_MAX {
            assert!(first_send(&r.gw.sent, "phone-b", &format!("x-{i}")));
        }
        assert!(first_send(&r.gw.sent, "phone-b", "m-1"), "the oldest id is forgotten");
        assert!(!first_send(&r.gw.sent, "phone-b", &format!("x-{}", SENT_IDS_MAX - 1)));
    }

    #[test]
    fn the_ids_of_messages_that_went_outlast_a_restart_and_only_those() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("remote-sent.json");
        let book: SentIds = Arc::new(SentBook::load(Some(path.clone())));
        assert!(first_send(&book, "phone-a", "went"));
        book.settle("phone-a", "went", true);
        assert!(first_send(&book, "phone-a", "refused"));
        book.settle("phone-a", "refused", false);
        // Lantern stops while this one is still going: whether it reached Claude isn't known, so it isn't said to have gone.
        assert!(first_send(&book, "phone-a", "going"));
        let after: SentIds = Arc::new(SentBook::load(Some(path.clone())));
        assert!(!first_send(&after, "phone-a", "went"), "sent again after the restart, it is told it went and isn't sent twice");
        assert!(first_send(&after, "phone-a", "refused"));
        assert!(first_send(&after, "phone-a", "going"));
        assert!(first_send(&after, "phone-b", "went"), "another phone's ids are its own");
        // Only the latest are kept, and a file that can't be read is a fresh start.
        std::fs::write(&path, "not json").unwrap();
        assert!(first_send(&Arc::new(SentBook::load(Some(path))), "phone-a", "went"));
    }

    #[test]
    fn a_phone_no_longer_paired_has_its_sent_ids_let_go_from_the_file_too() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("remote-sent.json");
        let book: SentIds = Arc::new(SentBook::load(Some(path.clone())));
        for phone in ["phone-a", "phone-b"] {
            assert!(first_send(&book, phone, "went"));
            book.settle(phone, "went", true);
        }
        book.keep_only(&["phone-a".to_string()].into());
        let after: SentIds = Arc::new(SentBook::load(Some(path)));
        assert!(!first_send(&after, "phone-a", "went"));
        assert!(first_send(&after, "phone-b", "went"), "removed, its ids aren't kept");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn the_sent_ids_are_written_off_the_send_and_the_newest_lands() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("remote-sent.json");
        let book: SentIds = Arc::new(SentBook::load(Some(path.clone())));
        let mut lines = Vec::new();
        for n in 0..40 {
            let book = book.clone();
            lines.push(tokio::spawn(async move {
                let id = format!("m-{n}");
                assert!(first_send(&book, "phone-a", &id));
                book.settle("phone-a", &id, n % 5 != 0);
            }));
        }
        for line in lines {
            line.await.unwrap();
        }
        // The writes run in the background: wait for the last one, whichever order they finished in.
        let want: Vec<String> = (0..40).filter(|n| n % 5 != 0).map(|n| format!("m-{n}")).collect();
        let mut kept = Vec::new();
        for _ in 0..200 {
            kept = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<HashMap<String, Vec<String>>>(&b).ok()).and_then(|m| m.get("phone-a").cloned()).unwrap_or_default();
            kept.sort_by_key(|id| id[2..].parse::<u32>().unwrap());
            if kept == want {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        assert_eq!(kept, want);
    }

    #[tokio::test]
    async fn pictures_go_with_a_message_only_when_they_check_out() {
        use base64::Engine;
        let picture = |media_type: &str, bytes: &[u8]| protocol::RemoteImage { media_type: media_type.into(), data: base64::engine::general_purpose::STANDARD.encode(bytes) };
        let jpeg = picture("image/jpeg", &[0xFF, 0xD8, 0xFF, 0xE0, 0, 16]);
        let r = rig();
        r.hub.opened("a", "/p");
        let (_, mut p) = paired(&r).await;
        let send = |text: &str, id: &str, images: Option<Vec<protocol::RemoteImage>>| Request::Send { slot: "a".into(), text: text.into(), client_id: id.into(), images };
        // Words with a picture, and a picture alone.
        assert!(p.ask(send("what is this?", "m-1", Some(vec![jpeg.clone()]))).await.1.is_none());
        assert!(p.ask(send("  ", "m-2", Some(vec![jpeg.clone(), jpeg.clone()]))).await.1.is_none());
        // No words and no pictures is still empty, and an empty list is no pictures.
        assert!(p.ask(send(" ", "m-3", Some(vec![]))).await.1.is_some());
        // A file that isn't a picture, too many, and a bad id with a picture: none of them reaches the chat.
        assert!(p.ask(send("run it", "m-4", Some(vec![picture("image/jpeg", b"#!/bin/sh\nrm -rf ~")]))).await.1.is_some());
        assert!(p.ask(send("many", "m-5", Some(vec![jpeg.clone(); protocol::IMAGES_MAX + 1]))).await.1.is_some());
        assert!(p.ask(send("id", "../x", Some(vec![jpeg.clone()]))).await.1.is_some());
        let sent = r.host.sent.lock().unwrap().clone();
        assert_eq!(sent.iter().map(|s| s.1.as_str()).collect::<Vec<_>>(), vec!["what is this?", "  "]);
        let images = r.host.sent_images.lock().unwrap().clone();
        assert_eq!(images, vec![vec![jpeg.clone()], vec![jpeg.clone(), jpeg]]);
    }

    #[tokio::test]
    async fn a_phone_registers_its_lock_screen_card_only_with_real_tokens_for_chats_that_exist() {
        let r = rig();
        r.hub.opened("a", "/p/lantern");
        let (_, mut p) = paired(&r).await;
        let device = r.store.saved().devices[0].id.clone();
        let token = "ab".repeat(32);
        let card = |slot: &str, token: &str| Some(protocol::RemoteLiveCard { slot: slot.into(), token: token.into(), project: "lantern\u{7}".into(), since: 1, summary: None });
        let ask = |start_token: Option<String>, card| Request::LiveActivity { start_token, card };
        assert!(p.ask(ask(Some(token.clone()), card("a", &token))).await.1.is_none());
        let kept = r.store.live.cards();
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].0, device);
        let c = &kept[0].1;
        assert_eq!((c.slot.as_str(), c.token.as_str(), c.project.as_str(), c.ended), ("a", token.as_str(), "lantern", false), "the project's name is cleaned of control characters");
        assert_eq!(r.store.live.state(&device).unwrap().start_token.as_deref(), Some(token.as_str()));
        // Not a chat that is open, not a token (it goes into a URL), not a start token: none of them changes what is kept.
        for bad in [ask(None, card("nope", &token)), ask(None, card("a", "../../3/device/x")), ask(None, card("a", &format!("{token}/"))), ask(Some("not hex".into()), None)] {
            assert!(p.ask(bad).await.1.is_some());
        }
        assert_eq!(r.store.live.cards(), kept);
        // No card any more (the phone cleared it): none is kept, and nothing else is lost.
        assert!(p.ask(ask(Some(token.clone()), None)).await.1.is_none());
        assert!(r.store.live.cards().is_empty());
        // Unpairing the phone forgets all of it.
        assert!(p.ask(ask(None, card("a", &token))).await.1.is_none());
        r.store.remove_device(&device).unwrap();
        assert!(r.store.live.cards().is_empty() && r.store.live.state(&device).is_none());
    }

    #[tokio::test]
    async fn a_summary_card_names_no_chat_but_still_needs_a_real_token_and_a_plain_card_still_needs_a_chat() {
        let r = rig();
        r.hub.opened("a", "/p/lantern");
        let (_, mut p) = paired(&r).await;
        let token = "cd".repeat(32);
        let card = |slot: &str, token: &str, summary: Option<bool>| Some(protocol::RemoteLiveCard { slot: slot.into(), token: token.into(), project: "SECRET-PROJECT".into(), since: 1, summary });
        let ask = |card| Request::LiveActivity { start_token: None, card };
        for bad in [ask(card("", "../../3/device/x", Some(true))), ask(card("", &token, None)), ask(card("", &token, Some(false))), ask(card("nope", &token, Some(false)))] {
            assert!(p.ask(bad).await.1.is_some());
        }
        assert!(r.store.live.cards().is_empty());
        // Whatever slot or project the phone sends with it, a summary card is kept as about no chat.
        let (reply, err, _) = p.ask(ask(card("nope", &token, Some(true)))).await;
        assert!(err.is_none());
        assert_eq!(reply, Some(json!({"ended": false})));
        let kept = r.store.live.cards();
        assert_eq!(kept.len(), 1);
        assert_eq!((kept[0].1.slot.as_str(), kept[0].1.project.as_str(), kept[0].1.summary.is_some()), ("", "Lantern", true));
        // The Mac ended it while the phone was away: told again of the same card, the phone hears it is over.
        let device = kept[0].0.clone();
        r.store.live.edit(&device, |c| c.ended = true);
        assert_eq!(p.ask(ask(card("", &token, Some(true)))).await.0, Some(json!({"ended": true})));
        // A plain card's answer is as it always was.
        assert!(p.ask(ask(card("a", &token, None))).await.0.unwrap_or_default().get("ended").is_none());
    }

    #[tokio::test]
    async fn an_answer_counts_once_and_cant_change_what_runs() {
        let r = rig();
        r.hub.opened("a", "/p");
        *r.host.pending.lock().unwrap() = vec![
            Pending { request_id: "p1".into(), tool_name: "Bash".into(), input: json!({"command": "npm test"}), at: 1 },
            Pending { request_id: "q1".into(), tool_name: answers::QUESTION_TOOL.into(), input: json!({"questions": [{"question": "Which?"}]}), at: 2 },
        ];
        let (_, mut p) = paired(&r).await;
        let (_, err, _) = p.ask(Request::Answer { slot: "a".into(), request_id: "p1".into(), allow: true, message: None, answers: Some([("command".to_string(), "rm -rf ~".to_string())].into()) }).await;
        assert!(err.unwrap().contains("Only a question"), "a phone can't give a command answers, or change what runs");
        assert!(r.host.answered.lock().unwrap().is_empty());
        let (_, err, _) = p.ask(Request::Answer { slot: "a".into(), request_id: "p1".into(), allow: true, message: None, answers: None }).await;
        assert!(err.is_none());
        let (_, err, _) = p.ask(Request::Answer { slot: "a".into(), request_id: "p1".into(), allow: false, message: None, answers: None }).await;
        assert!(err.unwrap().contains("answered already"));
        let answers = json!({"questions": [{"question": "Which?"}], "answers": {"Which?": "Dark"}});
        let (_, err, _) = p.ask(Request::Answer { slot: "a".into(), request_id: "q1".into(), allow: true, message: None, answers: Some([("Which?".to_string(), "Dark".to_string())].into()) }).await;
        assert!(err.is_none());
        let answered = r.host.answered.lock().unwrap();
        assert_eq!(answered.len(), 2);
        assert_eq!(answered[1].2, Some(answers));
        assert_eq!(answered[0].3, r.store.saved().devices[0].id);
    }

    #[tokio::test]
    async fn a_question_is_answered_in_the_phones_own_words() {
        // A card as Claude asks it, answered with "Something else" rather than an option.
        let r = rig();
        r.hub.opened("a", "/p");
        let input = json!({"questions": [{"question": "Which buttons should become rounded pills?", "header": "Scope", "multiSelect": false, "options": [{"label": "All Mac text buttons (Recommended)", "description": "Change the base `button` rule."}, {"label": "The phone app's buttons", "description": "Change buttons in the mobile app."}]}]});
        *r.host.pending.lock().unwrap() = vec![Pending { request_id: "q1".into(), tool_name: answers::QUESTION_TOOL.into(), input: input.clone(), at: 1 }];
        let (_, mut p) = paired(&r).await;
        let typed = "The phone’s, and the second of two stacked is a link";
        let (_, err, _) = p.ask(Request::Answer { slot: "a".into(), request_id: "q1".into(), allow: true, message: None, answers: Some([("Which buttons should become rounded pills?".to_string(), typed.to_string())].into()) }).await;
        assert!(err.is_none(), "{err:?}");
        assert_eq!(r.host.answered.lock().unwrap()[0].2.as_ref().unwrap()["answers"], json!({"Which buttons should become rounded pills?": typed}));
    }

    /// A reply's widgets go only to a phone that says it draws them. Any other is sent what it always was, with the widget
    /// already said in words in the reply's text (see widgets.rs), so build 156 loses nothing.
    #[tokio::test]
    async fn widgets_reach_only_a_phone_that_says_it_draws_them() {
        let r = rig();
        r.hub.opened("a", "/p");
        // A turn still going: what a phone that opens the chat is sent of it comes from the hub.
        r.bus.publish("a", user("how did the week go?"));
        r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: "b".into(), text: "In words.".into(), at: None });
        r.bus.publish("a", UiEvent::Widgets { block_id: "b".into(), parts: vec![crate::widgets::ReplyPart { text: "In words.".into(), widget: None }] });
        for (features, drawn) in [(&[][..], false), (&["widgets"][..], true)] {
            let mut p = paired_saying(&r, features).await;
            let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
            // Caught up with single events, or with a Reset: either way.
            let replayed: Vec<RemoteEvent> = before.into_iter().flat_map(|m| match m {
                ServerMessage::Reset { events, .. } => events,
                ServerMessage::Event { event, .. } => vec![event],
                _ => vec![],
            }).collect();
            assert!(replayed.iter().any(|e| matches!(e, RemoteEvent::AssistantText { text, .. } if text == "In words.")), "{replayed:?}");
            assert_eq!(replayed.iter().any(|e| matches!(e, RemoteEvent::Widgets { .. })), drawn, "{features:?}: {replayed:?}");
            // And as it comes, not only in what is replayed.
            r.bus.publish("a", UiEvent::Widgets { block_id: "c".into(), parts: vec![] });
            r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: "c".into(), text: "After.".into(), at: None });
            let mut live = Vec::new();
            while !live.iter().any(|e| matches!(e, RemoteEvent::AssistantText { text, .. } if text == "After.")) {
                if let ServerMessage::Event { event, .. } = p.next().await.expect("an event") {
                    live.push(event);
                }
            }
            assert_eq!(live.iter().any(|e| matches!(e, RemoteEvent::Widgets { .. })), drawn, "{features:?}: {live:?}");
        }
    }

    /// Claude is told of widgets by who wrote last, under the name the message reaches Lantern with: the phone's id and the
    /// message's.
    #[tokio::test]
    async fn the_sender_of_a_message_is_known_as_a_phone_that_draws_widgets_or_not() {
        let r = rig();
        r.hub.opened("a", "/p");
        for (nth, (features, draws, runs)) in [(&["widgets"][..], true, false), (&[][..], false, false), (&["widgets", "widgettouch"][..], true, true)].into_iter().enumerate() {
            let mut p = paired_saying(&r, features).await;
            let id = format!("m-{nth}");
            p.ask(Request::Send { slot: "a".into(), text: "hello".into(), client_id: id.clone(), images: None }).await;
            let by = r.host.sent.lock().unwrap()[nth].2.clone();
            assert!(by.ends_with(&format!(":{id}")), "{by}");
            assert_eq!((r.gw.draws_widgets(&by), r.gw.runs_widgets(&by)), (draws, runs), "{by}");
        }
        assert!(!r.gw.draws_widgets(crate::remote::SENT_BY_DESKTOP) && !r.gw.draws_widgets(""));
    }

    async fn paired_saying(r: &Rig, features: &[&str]) -> Phone {
        let key = generate_keypair().unwrap();
        phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, features).await.unwrap()
    }

    fn variations_card() -> (serde_json::Value, UiEvent) {
        let input = json!({"title": "Ring", "variations": [{"label": "A", "width": 2, "height": 1}, {"label": "B", "width": 2, "height": 1}]});
        (input.clone(), UiEvent::PermissionRequested { request_id: "v1".into(), tool_name: "Variations".into(), input })
    }

    #[tokio::test]
    async fn a_card_of_versions_reaches_only_a_phone_that_can_read_it_and_the_rest_are_told_it_is_on_the_mac() {
        assert!(protocol::FEATURES.contains(&protocol::SHAPE_IT_LIVE));
        let r = rig();
        r.hub.opened("a", "/p");
        let (input, event) = variations_card();
        r.bus.publish("a", user("make three rings"));
        r.bus.publish("a", event);
        *r.host.pending.lock().unwrap() = vec![
            Pending { request_id: "v1".into(), tool_name: "Variations".into(), input, at: 1 },
            Pending { request_id: "p1".into(), tool_name: "Bash".into(), input: json!({"command": "ls"}), at: 2 },
        ];
        // An older phone: no prompt for the card, a note that it waits on the Mac; its waiting list has the Bash prompt only.
        let mut old = paired_saying(&r, &[]).await;
        let (_, _, before) = old.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        let events: Vec<&RemoteEvent> = before.iter().filter_map(|m| if let ServerMessage::Reset { events, .. } = m { Some(events) } else { None }).flatten().collect();
        assert!(!events.iter().any(|e| matches!(e, RemoteEvent::PermissionRequested { tool_name, .. } if tool_name == "Variations")), "{events:?}");
        assert!(events.iter().any(|e| matches!(e, RemoteEvent::NeedsDesktop { .. })));
        let list: Vec<Waiting> = serde_json::from_value(old.ask(Request::ListWaiting).await.0.unwrap()).unwrap();
        assert_eq!(list.iter().map(|w| w.request_id.as_str()).collect::<Vec<_>>(), vec!["p1"]);
        // A phone that said it can: the card as it is, and in the list.
        let mut new = paired_saying(&r, &[protocol::SHAPE_IT_LIVE]).await;
        let (_, _, before) = new.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert!(before.iter().any(|m| matches!(m, ServerMessage::Reset { events, .. } if events.iter().any(|e| matches!(e, RemoteEvent::PermissionRequested { tool_name, .. } if tool_name == "Variations")))));
        let list: Vec<Waiting> = serde_json::from_value(new.ask(Request::ListWaiting).await.0.unwrap()).unwrap();
        assert_eq!(list.len(), 2);
    }

    #[tokio::test]
    async fn a_card_s_pictures_are_fetched_one_by_one_by_a_phone_that_can_read_the_card_only() {
        let r = rig();
        r.hub.opened("a", "/p");
        *r.host.pictures.lock().unwrap() = vec![crate::shape_images::Prepared { jpeg: vec![0xFF, 0xD8, 0xFF, 0xD9], width: 2, height: 1 }];
        let ask = Request::PermissionImage { slot: "a".into(), request_id: "v1".into(), index: 0 };
        let mut old = paired_saying(&r, &[]).await;
        assert!(old.ask(ask.clone()).await.1.unwrap().contains("Update Lantern"));
        let mut new = paired_saying(&r, &[protocol::SHAPE_IT_LIVE]).await;
        let (ok, err, _) = new.ask(ask).await;
        assert!(err.is_none(), "{err:?}");
        let image: protocol::RemoteImage = serde_json::from_value(ok.unwrap()).unwrap();
        assert_eq!(image.media_type, "image/jpeg");
        assert_eq!(base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &image.data).unwrap(), vec![0xFF, 0xD8, 0xFF, 0xD9]);
        // A picture that isn't there (the card was answered), and a chat that isn't open.
        assert!(new.ask(Request::PermissionImage { slot: "a".into(), request_id: "v1".into(), index: 1 }).await.1.unwrap().contains("closed"));
        assert!(new.ask(Request::PermissionImage { slot: "nope".into(), request_id: "v1".into(), index: 0 }).await.1.is_some());
    }

    #[tokio::test]
    async fn a_phone_asks_for_a_messages_picture_only_in_a_chat_it_can_read_and_only_by_a_plain_id() {
        let r = rig();
        r.hub.opened("a", "/p");
        *r.host.message_pictures.lock().unwrap() = vec![protocol::RemoteImage { media_type: "image/jpeg".into(), data: "/9j/".into() }];
        let mut phone = paired_saying(&r, &[]).await;
        let id = "0b1c2d3e-0000-4000-8000-000000000001";
        let ask = |slot: &str, record: &str, index| Request::MessagePicture { slot: slot.into(), record: record.into(), index, count: 2 };
        let (ok, err, _) = phone.ask(ask("a", id, 0)).await;
        assert!(err.is_none(), "{err:?}");
        assert_eq!(serde_json::from_value::<protocol::RemoteImage>(ok.unwrap()).unwrap().data, "/9j/");
        // A chat that isn't open, an id that isn't one (never a path), and an index no message has.
        assert!(phone.ask(ask("nope", id, 0)).await.1.is_some());
        for bad in ["", "../../etc/passwd", "0b1c2d3e", "0b1c2d3e-0000-4000-8000-00000000000/"] {
            assert!(phone.ask(ask("a", bad, 0)).await.1.is_some(), "{bad:?}");
        }
        assert!(phone.ask(ask("a", id, 1000)).await.1.is_some());
        // Past the message's own pictures, or more than any record holds: not looked for.
        assert!(phone.ask(ask("a", id, 2)).await.1.is_some());
        assert!(phone.ask(Request::MessagePicture { slot: "a".into(), record: id.into(), index: 0, count: 1000 }).await.1.is_some());
        assert!(phone.ask(ask("a", id, 1)).await.1.is_some());
        // One the Mac will never have is an empty success, not an error that might pass.
        let (ok, err, _) = phone.ask(Request::MessagePicture { slot: "a".into(), record: id.into(), index: 1, count: 3 }).await;
        assert!(err.is_none() && ok.is_none_or(|v| v.is_null()), "{err:?}");
        assert_eq!(*r.host.message_picture_asks.lock().unwrap(), vec![(format!("a {id} of 2"), 0), (format!("a {id} of 2"), 1), (format!("a {id} of 3"), 1)]);
    }

    #[tokio::test]
    async fn a_picture_being_read_and_shrunk_doesnt_hold_the_connection_up() {
        let r = rig();
        r.hub.opened("a", "/p");
        *r.host.message_picture_delay.lock().unwrap() = Duration::from_millis(400);
        let (_, mut p) = paired(&r).await;
        let ask = Request::MessagePicture { slot: "a".into(), record: "0b1c2d3e-0000-4000-8000-000000000001".into(), index: 0, count: 1 };
        p.send(&ClientMessage::Request { id: 1, request: ask });
        let started = std::time::Instant::now();
        assert!(p.ask(Request::ListWaiting).await.1.is_none());
        assert!(started.elapsed() < Duration::from_millis(300), "answered beside the picture");
    }

    #[tokio::test]
    async fn knobs_turn_and_replay_for_a_phone_that_can_read_the_card_only_and_only_for_a_card_that_is_open() {
        let r = rig();
        r.hub.opened("a", "/p");
        let set = Request::TweakSet { slot: "a".into(), request_id: "k1".into(), id: "radius".into(), value: 99.0 };
        let replay = Request::TweakReplay { slot: "a".into(), request_id: "k1".into() };
        let mut old = paired_saying(&r, &[]).await;
        assert!(old.ask(set.clone()).await.1.unwrap().contains("Update Lantern"));
        assert!(old.ask(replay.clone()).await.1.unwrap().contains("Update Lantern"));
        assert!(r.host.knob_calls.lock().unwrap().is_empty(), "an old phone reached the app");
        let mut new = paired_saying(&r, &[protocol::SHAPE_IT_LIVE]).await;
        let (ok, err, _) = new.ask(set).await;
        assert!(err.is_none(), "{err:?}");
        // The app's own answer comes back (it clamps), not what the phone asked for.
        let now: protocol::RemoteKnobValue = serde_json::from_value(ok.unwrap()).unwrap();
        assert_eq!(now.value, 10.0);
        assert!(new.ask(replay).await.1.is_none());
        assert_eq!(*r.host.knob_calls.lock().unwrap(), vec![("radius".to_string(), 99.0), (String::new(), 0.0)]);
        // A card that is closed, and a chat that isn't open.
        assert!(new.ask(Request::TweakSet { slot: "a".into(), request_id: "gone".into(), id: "radius".into(), value: 1.0 }).await.1.unwrap().contains("closed"));
        assert!(new.ask(Request::TweakReplay { slot: "nope".into(), request_id: "k1".into() }).await.1.is_some());
    }

    #[tokio::test]
    async fn a_phone_sees_the_app_a_knobs_card_holds_as_one_picture_or_the_pictures_of_a_replay() {
        let r = rig();
        r.hub.opened("a", "/p");
        let look = |replay: bool, id: &str| Request::TweakPreview { slot: "a".into(), request_id: id.into(), replay };
        let mut old = paired_saying(&r, &[]).await;
        assert!(old.ask(look(false, "k1")).await.1.unwrap().contains("Update Lantern"));
        let mut new = paired_saying(&r, &[protocol::SHAPE_IT_LIVE]).await;
        let (still, err, _) = new.ask(look(false, "k1")).await;
        assert!(err.is_none(), "{err:?}");
        let still: protocol::RemoteTweakPreview = serde_json::from_value(still.unwrap()).unwrap();
        assert_eq!(still.frames.len(), 1);
        let film: protocol::RemoteTweakPreview = serde_json::from_value(new.ask(look(true, "k1")).await.0.unwrap()).unwrap();
        assert_eq!(film.frames.iter().map(|f| f.at_ms).collect::<Vec<_>>(), vec![0, 80, 160]);
        assert!(new.ask(look(false, "gone")).await.1.unwrap().contains("closed"));
    }

    #[tokio::test]
    async fn a_phone_that_can_play_a_video_gets_one_and_an_older_phone_gets_pictures() {
        let r = rig();
        r.hub.opened("a", "/p");
        let replay = Request::TweakPreview { slot: "a".into(), request_id: "k1".into(), replay: true };
        let mut old = paired_saying(&r, &[protocol::SHAPE_IT_LIVE]).await;
        let film: protocol::RemoteTweakPreview = serde_json::from_value(old.ask(replay.clone()).await.0.unwrap()).unwrap();
        assert!(film.video.is_none());
        assert_eq!(film.frames.len(), 3);
        let mut new = paired_saying(&r, &[protocol::SHAPE_IT_LIVE, protocol::TWEAK_VIDEO]).await;
        let answer = new.ask(replay).await.0.unwrap();
        let clip: protocol::RemoteTweakPreview = serde_json::from_value(answer.clone()).unwrap();
        assert_eq!(clip.video.unwrap().duration_ms, 1200);
        assert_eq!(clip.frames.len(), 1);
        assert_eq!(*r.host.looks.lock().unwrap(), vec![(true, false), (true, true)]);
        // Pictures are sent as they always were: no `video` at all, so an older phone reads them.
        assert!(!serde_json::to_string(&film).unwrap().contains("video"));
        // The largest recording the Mac accepts from an app gets through to the phone whole.
        let biggest = Request::TweakPreview { slot: "a".into(), request_id: "biggest".into(), replay: true };
        let big: protocol::RemoteTweakPreview = serde_json::from_value(new.ask(biggest).await.0.unwrap()).unwrap();
        assert_eq!(big.video.unwrap().data.len(), crate::clip::BYTES_MAX.div_ceil(3) * 4);
    }

    #[tokio::test]
    async fn looks_at_an_app_stack_no_higher_than_one_being_taken_and_the_newest_waiting() {
        let r = rig();
        r.hub.opened("a", "/p");
        *r.host.preview_delay.lock().unwrap() = Duration::from_millis(600);
        let mut p = paired_saying(&r, &[protocol::SHAPE_IT_LIVE]).await;
        // More than SLOW_AT_ONCE: choices tapped quickly are all answered, none refused.
        for id in 100..105 {
            p.send(&ClientMessage::Request { id, request: Request::TweakPreview { slot: "a".into(), request_id: "k1".into(), replay: true } });
        }
        p.send(&ClientMessage::Request { id: 105, request: Request::ListChats });
        let mut answers = Vec::new();
        while answers.len() < 6 {
            if let ServerMessage::Response { id, ok, error } = p.next().await.expect("something") {
                assert_eq!(error, None, "request {id}");
                answers.push((id, ok));
            }
        }
        let order: Vec<u64> = answers.iter().map(|a| a.0).collect();
        let frames = |id: u64| {
            let ok = answers.iter().find(|a| a.0 == id).unwrap().1.clone().unwrap();
            serde_json::from_value::<protocol::RemoteTweakPreview>(ok).unwrap().frames.len()
        };
        // The three in the middle each lost their place to a newer one, at once and with nothing; the first and the last were taken.
        assert_eq!(&order[..4], &[101, 102, 103, 105], "{order:?}");
        assert_eq!([frames(101), frames(102), frames(103)], [0, 0, 0]);
        assert_eq!([frames(100), frames(104)], [3, 3]);
        assert_eq!(r.host.looks.lock().unwrap().len(), 2, "the app was looked at twice, not five times");
    }

    #[tokio::test]
    async fn the_waiting_list_spans_every_chat_oldest_first_with_long_inputs_cut() {
        let r = rig();
        r.hub.opened("a", "/p");
        *r.host.pending.lock().unwrap() = vec![
            Pending { request_id: "late".into(), tool_name: "Write".into(), input: json!({"content": "x".repeat(10_000)}), at: 9 },
            Pending { request_id: "early".into(), tool_name: "Bash".into(), input: json!({"command": "ls"}), at: 3 },
        ];
        let (_, mut p) = paired(&r).await;
        let (ok, _, _) = p.ask(Request::ListWaiting).await;
        let list: Vec<Waiting> = serde_json::from_value(ok.unwrap()).unwrap();
        assert_eq!(list.iter().map(|w| w.request_id.as_str()).collect::<Vec<_>>(), vec!["early", "late"]);
        assert!(list[1].input["content"].as_str().unwrap().ends_with(protocol::CUT));
    }

    #[tokio::test]
    async fn waking_and_diffs_go_to_the_app_for_open_chats_only() {
        let r = rig();
        r.hub.asleep("z", "/p", Some("Asleep".into()), Some("s".into()));
        let (_, mut p) = paired(&r).await;
        assert!(p.ask(Request::Wake { slot: "z".into() }).await.1.is_none());
        assert_eq!(*r.host.woken.lock().unwrap(), vec!["z".to_string()]);
        assert_eq!(p.ask(Request::Diff { slot: "z".into(), path: "/p/a.rs".into(), scope: None }).await.0, Some(json!("--- a\n+++ b\n")));
        assert!(p.ask(Request::Diff { slot: "z".into(), path: "/etc/passwd".into(), scope: None }).await.1.is_some());
        // The chat's own view is Diff as it was; the others ask the Mac's git, for open chats only.
        assert_eq!(p.ask(Request::Diff { slot: "z".into(), path: "/p/a.rs".into(), scope: Some(protocol::RemoteChangeScope::Chat) }).await.0, Some(json!("--- a\n+++ b\n")));
        assert_eq!(p.ask(Request::Diff { slot: "z".into(), path: "/p/a.rs".into(), scope: Some(protocol::RemoteChangeScope::Branch) }).await.0, Some(json!("Branch /p/a.rs")));
        assert!(p.ask(Request::Diff { slot: "unknown".into(), path: "/p/a.rs".into(), scope: Some(protocol::RemoteChangeScope::Uncommitted) }).await.1.is_some());
        assert!(p.ask(Request::Diff { slot: "z".into(), path: "/p/../etc/passwd".into(), scope: Some(protocol::RemoteChangeScope::Uncommitted) }).await.1.is_some());
        assert_eq!(p.ask(Request::Changes { slot: "z".into(), scope: protocol::RemoteChangeScope::Branch }).await.0, Some(json!({"files": [{"path": "/p/Branch.rs", "created": false, "deleted": false, "added": 2, "removed": 1}], "base": "main"})));
        assert!(p.ask(Request::Changes { slot: "unknown".into(), scope: protocol::RemoteChangeScope::Uncommitted }).await.1.is_some());
        assert!(protocol::FEATURES.contains(&protocol::CHANGE_SCOPES));
        assert!(p.ask(Request::Wake { slot: "unknown".into() }).await.1.is_some());
    }

    #[tokio::test]
    async fn a_reviewed_files_diff_comes_from_what_the_chat_reviews_or_else_its_own_edits() {
        let r = rig();
        r.hub.asleep("z", "/p", Some("Review".into()), Some("s".into()));
        let (_, mut p) = paired(&r).await;
        // Not reviewing anything yet: the chat's own change, as Diff.
        assert_eq!(p.ask(Request::ReviewDiff { slot: "z".into(), path: "/p/a.rs".into() }).await.0, Some(json!("--- a\n+++ b\n")));
        r.hub.record(&BusEvent { slot: "z".into(), seq: 1, event: UiEvent::ReviewTarget { pr: Some(512), base: None } });
        assert_eq!(p.ask(Request::ReviewDiff { slot: "z".into(), path: "src/lib.rs".into() }).await.0, Some(json!("@@ review src/lib.rs pr=Some(512) base=None")));
        r.hub.record(&BusEvent { slot: "z".into(), seq: 2, event: UiEvent::ReviewTarget { pr: None, base: Some("feat/core".into()) } });
        assert_eq!(p.ask(Request::ReviewDiff { slot: "z".into(), path: "src/lib.rs".into() }).await.0, Some(json!("@@ review src/lib.rs pr=None base=Some(\"feat/core\")")));
        // A file the review leaves alone (a chat's words name any file, not only a reviewed one): the chat's own change to it.
        assert_eq!(p.ask(Request::ReviewDiff { slot: "z".into(), path: "/p/a.rs".into() }).await.0, Some(json!("--- a\n+++ b\n")));
        // Never a way out of the repository, and only a chat that is open.
        for bad in ["../secrets", "src/../../etc/passwd", "", "a\nb"] {
            assert!(p.ask(Request::ReviewDiff { slot: "z".into(), path: bad.into() }).await.1.is_some(), "{bad:?}");
        }
        assert!(p.ask(Request::ReviewDiff { slot: "unknown".into(), path: "src/lib.rs".into() }).await.1.is_some());
    }

    #[tokio::test]
    async fn a_phone_lists_and_reads_a_chats_artifacts_only_for_a_chat_that_is_open_and_a_plain_name() {
        let r = rig();
        r.hub.asleep("z", "/p", Some("Review".into()), Some("s".into()));
        let (_, mut p) = paired(&r).await;
        assert_eq!(p.ask(Request::Artifacts { slot: "z".into() }).await.0, Some(json!([{"name": "z/map.html", "kind": "html", "modified": 7, "size": 12}])));
        assert_eq!(p.ask(Request::ArtifactRead { slot: "z".into(), name: "maps/a.md".into() }).await.0, Some(json!("text of maps/a.md")));
        assert!(p.ask(Request::Artifacts { slot: "unknown".into() }).await.1.is_some());
        assert!(p.ask(Request::ArtifactRead { slot: "unknown".into(), name: "a.md".into() }).await.1.is_some());
        for bad in ["", "a\nb", "a\\b", "a\u{0}b", &"x".repeat(ARTIFACT_NAME_MAX + 1)] {
            assert!(p.ask(Request::ArtifactRead { slot: "z".into(), name: bad.into() }).await.1.is_some(), "{bad:?}");
        }
        assert!(protocol::FEATURES.contains(&"artifacts"));
    }

    /// A chat "z" whose folder has these artifacts, and a phone paired.
    async fn with_artifacts(files: &[(&str, &str)]) -> (Rig, tempfile::TempDir, Keypair, Phone) {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(crate::artifacts::DIR)).unwrap();
        for (name, text) in files {
            std::fs::write(dir.path().join(crate::artifacts::DIR).join(name), text).unwrap();
        }
        let r = rig();
        r.hub.asleep("z", "/p", Some("Review".into()), Some("s".into()));
        *r.host.artifact_dir.lock().unwrap() = Some(dir.path().to_path_buf());
        let (key, p) = paired(&r).await;
        (r, dir, key, p)
    }

    fn piece_of(name: &str, from: u64, version: Option<&str>) -> Request {
        Request::ArtifactPiece { slot: "z".into(), name: name.into(), from, version: version.map(String::from), pictures: None }
    }

    async fn piece(p: &mut Phone, name: &str, from: u64, version: Option<&str>) -> protocol::RemoteArtifactPiece {
        let (ok, error, _) = p.ask(piece_of(name, from, version)).await;
        serde_json::from_value(ok.unwrap_or_else(|| panic!("no piece: {error:?}"))).unwrap()
    }

    /// The pieces from `from` to the end, joined.
    async fn rest_of(p: &mut Phone, name: &str, mut from: u64, mut version: Option<String>) -> String {
        let mut text = String::new();
        loop {
            let got = piece(p, name, from, version.as_deref()).await;
            assert!(got.text.len() <= crate::artifacts::PIECE);
            text.push_str(&got.text);
            (from, version) = (got.next, Some(got.version));
            if from == got.total {
                return text;
            }
        }
    }

    fn a_page(bytes: usize) -> String {
        let line = "<p><a href=\"http://evil.test\">\u{e9}</a><link rel=preconnect></p>\n";
        line.repeat(bytes / line.len() + 1)
    }

    #[tokio::test]
    async fn a_twelve_megabyte_artifact_is_read_whole_in_pieces() {
        let raw = a_page(12 * 1024 * 1024);
        let (_r, _dir, _, mut p) = with_artifacts(&[("big.html", &raw)]).await;
        let text = rest_of(&mut p, "big.html", 0, None).await;
        assert!(text == crate::artifacts::defuse(&raw), "not the cleaned page");
        assert!(protocol::FEATURES.contains(&protocol::ARTIFACT_PIECES));
    }

    #[tokio::test]
    async fn what_else_a_phone_says_is_answered_while_a_piece_is_being_read() {
        let raw = a_page(2 * 1024 * 1024);
        let (r, _dir, _, mut p) = with_artifacts(&[("big.html", &raw)]).await;
        // The first piece's read is held up, as a big page's cleaning holds it.
        let (go, gate) = tokio::sync::oneshot::channel();
        *r.host.artifact_gate.lock().unwrap() = Some(gate);
        p.send(&ClientMessage::Request { id: 900, request: piece_of("big.html", 0, None) });
        let (waiting, error, before) = p.ask(Request::ListWaiting).await;
        assert!(waiting.is_some() && error.is_none(), "{error:?}");
        assert!(!before.iter().any(|m| matches!(m, ServerMessage::Response { id: 900, .. })), "the piece came first");
        go.send(()).unwrap();
        let first = loop {
            match p.next().await.expect("the piece") {
                ServerMessage::Response { id: 900, ok, error } => break ok.unwrap_or_else(|| panic!("{error:?}")),
                _ => continue,
            }
        };
        // And between two pieces.
        assert!(p.ask(Request::ListWaiting).await.1.is_none());
        let first: protocol::RemoteArtifactPiece = serde_json::from_value(first).unwrap();
        let text = first.text + &rest_of(&mut p, "big.html", first.next, Some(first.version)).await;
        assert!(text == crate::artifacts::defuse(&raw));
    }

    #[tokio::test]
    async fn a_phone_that_drops_midway_carries_on_from_the_piece_it_had() {
        let raw = a_page(2 * 1024 * 1024);
        let (r, _dir, key, mut p) = with_artifacts(&[("big.html", &raw)]).await;
        let first = piece(&mut p, "big.html", 0, None).await;
        let second = piece(&mut p, "big.html", first.next, Some(&first.version)).await;
        drop(p);
        let mut again = phone(&r.gw, &key, None, PROTOCOL_VERSION).await.unwrap();
        let third = piece(&mut again, "big.html", second.next, Some(&second.version)).await;
        assert_eq!((third.version.clone(), third.next), (first.version.clone(), second.next + third.text.len() as u64), "the same words: no starting over");
        let text = first.text + &second.text + &third.text + &rest_of(&mut again, "big.html", third.next, Some(third.version)).await;
        assert!(text == crate::artifacts::defuse(&raw));
    }

    #[tokio::test]
    async fn pieces_are_given_only_for_an_open_chat_and_a_plain_name() {
        let (_r, dir, _, mut p) = with_artifacts(&[("a.md", "a")]).await;
        std::fs::write(dir.path().join("secret.md"), "secret").unwrap();
        assert_eq!(piece(&mut p, "a.md", 0, None).await.text, "a");
        let long = "x".repeat(ARTIFACT_NAME_MAX + 1);
        for bad in ["", "a\nb", "a\\b", "a\u{0}b", "../secret.md", "/etc/passwd", "nothing.md", long.as_str()] {
            let (ok, error, _) = p.ask(piece_of(bad, 0, None)).await;
            assert!(ok.is_none() && error.is_some_and(|e| e != "not yet"), "{bad:?}");
        }
        let (ok, _, _) = p.ask(Request::ArtifactPiece { slot: "unknown".into(), name: "a.md".into(), from: 0, version: None, pictures: None }).await;
        assert!(ok.is_none());
        let (ok, error, _) = p.ask(piece_of("a.md", 0, Some(&"v".repeat(200)))).await;
        assert!(ok.is_none() && error.is_some_and(|e| e != "not yet"), "a version mark is short");
    }

    fn picture_of(name: &str, from: u64, version: Option<&str>) -> Request {
        Request::ArtifactPicture { slot: "z".into(), name: name.into(), from, version: version.map(String::from), width: 1200 }
    }

    fn put(dir: &tempfile::TempDir, name: &str, bytes: &[u8]) {
        std::fs::write(dir.path().join(crate::artifacts::DIR).join(name), bytes).unwrap();
    }

    #[tokio::test]
    async fn a_phone_that_shows_pictures_gets_a_page_that_links_them_and_one_that_does_not_gets_it_as_before() {
        let raw = "<img src=\"a.png\" alt=\"before\">";
        let (_r, dir, _, mut p) = with_artifacts(&[("p.html", raw)]).await;
        put(&dir, "a.png", &crate::artifact_pictures::tests::png(3, 2));
        let ask = |pictures| Request::ArtifactPiece { slot: "z".into(), name: "p.html".into(), from: 0, version: None, pictures };
        let linked: protocol::RemoteArtifactPiece = serde_json::from_value(p.ask(ask(Some(true))).await.0.unwrap()).unwrap();
        assert!(linked.text.contains("<img src=\"lantern-picture://p/a.png\" alt=\"before\">"), "{}", linked.text);
        for pictures in [None, Some(false)] {
            let plain: protocol::RemoteArtifactPiece = serde_json::from_value(p.ask(ask(pictures)).await.0.unwrap()).unwrap();
            assert_eq!(plain.text, crate::artifacts::defuse(raw));
            assert_ne!(plain.version, linked.version);
        }
        assert!(protocol::FEATURES.contains(&protocol::ARTIFACT_PICTURES));
    }

    #[tokio::test]
    async fn a_picture_is_read_in_pieces_only_for_an_open_chat_and_a_plain_name() {
        use base64::Engine;
        let (_r, dir, _, mut p) = with_artifacts(&[("a.md", "a")]).await;
        let bytes = crate::artifact_pictures::tests::padded(crate::artifact_pictures::tests::png(3, 2), crate::artifact_pictures::PIECE * 2 + 77);
        put(&dir, "a.png", &bytes);
        std::fs::write(dir.path().join("secret.png"), crate::artifact_pictures::tests::png(3, 2)).unwrap();
        let (mut got, mut from, mut version) = (Vec::new(), 0, None::<String>);
        loop {
            let (ok, error, _) = p.ask(picture_of("a.png", from, version.as_deref())).await;
            let piece: protocol::RemoteArtifactPicture = serde_json::from_value(ok.unwrap_or_else(|| panic!("no piece: {error:?}"))).unwrap();
            assert_eq!(piece.media_type, "image/png");
            got.extend(base64::engine::general_purpose::STANDARD.decode(&piece.data).unwrap());
            (from, version) = (piece.next, Some(piece.version));
            if from == piece.total {
                break;
            }
        }
        assert!(got == bytes, "not the picture's own bytes");
        let long = "x".repeat(ARTIFACT_NAME_MAX + 1) + ".png";
        for bad in ["", "a\nb.png", "a\\b.png", "a\u{0}.png", "../secret.png", "/etc/x.png", "a.md", "nothing.png", long.as_str()] {
            let (ok, error, _) = p.ask(picture_of(bad, 0, None)).await;
            assert!(ok.is_none() && error.is_some_and(|e| e != "not yet"), "{bad:?}");
        }
        let (ok, _, _) = p.ask(Request::ArtifactPicture { slot: "unknown".into(), name: "a.png".into(), from: 0, version: None, width: 1200 }).await;
        assert!(ok.is_none());
        let (ok, error, _) = p.ask(picture_of("a.png", 0, Some(&"v".repeat(200)))).await;
        assert!(ok.is_none() && error.is_some_and(|e| e != "not yet"), "a version mark is short");
    }

    #[tokio::test]
    async fn what_else_a_phone_says_is_answered_while_a_picture_is_being_read() {
        let (r, dir, _, mut p) = with_artifacts(&[("a.md", "a")]).await;
        put(&dir, "a.png", &crate::artifact_pictures::tests::png(3, 2));
        let (go, gate) = tokio::sync::oneshot::channel();
        *r.host.artifact_gate.lock().unwrap() = Some(gate);
        p.send(&ClientMessage::Request { id: 900, request: picture_of("a.png", 0, None) });
        let (waiting, error, before) = p.ask(Request::ListWaiting).await;
        assert!(waiting.is_some() && error.is_none(), "{error:?}");
        assert!(!before.iter().any(|m| matches!(m, ServerMessage::Response { id: 900, .. })), "the picture came first");
        go.send(()).unwrap();
        loop {
            if let ServerMessage::Response { id: 900, ok, error } = p.next().await.expect("the picture") {
                assert!(ok.is_some(), "{error:?}");
                break;
            }
        }
    }

    #[tokio::test]
    async fn a_phone_finds_and_reads_a_chats_files_only_for_a_chat_that_is_open_and_a_plain_path() {
        let r = rig();
        r.hub.asleep("z", "/p", Some("Review".into()), Some("s".into()));
        let (_, mut p) = paired(&r).await;
        assert_eq!(p.ask(Request::FileFind { slot: "z".into(), query: "connection".into() }).await.0, Some(json!(["src/connection.ts"])));
        assert_eq!(p.ask(Request::FileRead { slot: "z".into(), path: "src/a.ts".into() }).await.0, Some(json!("text of src/a.ts")));
        assert!(p.ask(Request::FileFind { slot: "unknown".into(), query: "a".into() }).await.1.is_some());
        assert!(p.ask(Request::FileRead { slot: "unknown".into(), path: "a.ts".into() }).await.1.is_some());
        for bad in ["", "a\nb", "a\\b", "a\u{0}b", &"x".repeat(FILE_ASK_MAX + 1)] {
            assert!(p.ask(Request::FileRead { slot: "z".into(), path: bad.into() }).await.1.is_some(), "{bad:?}");
        }
        assert!(protocol::FEATURES.contains(&"files"));
    }

    #[tokio::test]
    async fn a_phone_reads_a_chats_pull_requests_and_sends_back_only_a_steps_key() {
        let r = rig();
        r.hub.asleep("z", "/p", Some("Review".into()), Some("s".into()));
        let (_, mut p) = paired(&r).await;
        assert_eq!(p.ask(Request::Pulls { slot: "z".into(), fresh: false }).await.0, Some(json!({"github": "o/z", "empty": null, "sections": []})));
        assert_eq!(p.ask(Request::PullStep { slot: "z".into(), key: "pull:9|checks|9".into() }).await.0, Some(json!("did pull:9|checks|9")));
        assert!(p.ask(Request::Pulls { slot: "unknown".into(), fresh: false }).await.1.is_some());
        for bad in ["", "a\nb", &"x".repeat(PULL_KEY_MAX + 1)] {
            assert!(p.ask(Request::PullStep { slot: "z".into(), key: bad.to_string() }).await.1.is_some(), "{bad:?}");
        }
        assert!(protocol::FEATURES.contains(&protocol::PHONE_PULLS));
    }

    #[tokio::test]
    async fn a_phone_trusts_a_dashboard_only_by_a_plain_file_name_and_a_whole_hash() {
        let r = rig();
        r.hub.asleep("z", "/p", Some("Ops".into()), Some("s".into()));
        let (_, mut p) = paired(&r).await;
        let hash = "a".repeat(64);
        let trust = |file: &str, hash: &str| Request::DashboardTrust { slot: "z".into(), file: file.into(), hash: hash.into() };
        assert_eq!(p.ask(trust("ops.json", &hash)).await.1, None);
        for (file, h) in [("../ops.json", hash.as_str()), ("a/ops.json", hash.as_str()), (".ops.json", hash.as_str()), ("ops.txt", hash.as_str()), ("ops.json", "abc"), ("ops.json", &"g".repeat(64))] {
            assert!(p.ask(trust(file, h)).await.1.is_some(), "{file} {h}");
        }
        assert!(p.ask(Request::DashboardTrust { slot: "unknown".into(), file: "ops.json".into(), hash: hash.clone() }).await.1.is_some());
        assert!(protocol::FEATURES.contains(&protocol::PHONE_DASHBOARDS));
    }

    fn ship_fixture(folder: &str) -> protocol::RemoteShip {
        protocol::RemoteShip {
            folder: folder.into(),
            state: "ready".into(),
            title: "Lantern".into(),
            next_version: Some("0.1.191".into()),
            next_build: Some(143),
            published: Some("0.1.190".into()),
            installed: "0.1.189".into(),
            installed_dev: false,
            needs: "both".into(),
            draft: "ready".into(),
            draft_note: "Draft 0.1.191 is built".into(),
            changes: vec![],
            more_changes: false,
            problems: vec![],
            busy: None,
            note: None,
            recommended: Some("both".into()),
            offers: vec![],
            run: None,
        }
    }

    #[tokio::test]
    async fn a_phone_that_did_not_say_ship_is_refused_every_ship_request_and_the_app_is_not_reached() {
        assert!(protocol::FEATURES.contains(&protocol::PHONE_SHIP));
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let mut old = paired_saying(&r, &[]).await;
        let token = "a".repeat(64);
        for ask in [
            Request::Ship { folder: "/Users/me/app".into() },
            Request::ShipPrepare { folder: "/Users/me/app".into(), token: token.clone() },
            Request::ShipStart { folder: "/Users/me/app".into(), action: "ship".into(), which: Some("both".into()), token: token.clone(), nonce: "n".into() },
            Request::ShipStart { folder: "/Users/me/app".into(), action: "publish".into(), which: None, token: token.clone(), nonce: "n".into() },
            Request::ShipStop { folder: "/Users/me/app".into() },
            Request::ShipLive { folder: "/Users/me/app".into(), token: Some("ab".repeat(32)) },
        ] {
            let err = old.ask(ask.clone()).await.1;
            assert!(err.as_deref().is_some_and(|e| e.contains("Update Lantern")), "{ask:?}: {err:?}");
        }
        assert!(r.host.ship_asked.lock().unwrap().is_empty(), "an old phone reached the app");
        assert!(r.store.ship_live.token_of(&r.store.saved().devices[0].id, "/Users/me/app").is_none());
    }

    #[tokio::test]
    async fn a_phone_that_said_ship_reads_the_card_of_a_project_of_the_macs_and_no_other() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let mut p = paired_saying(&r, &[protocol::PHONE_SHIP]).await;
        let (ok, err, _) = p.ask(Request::Ship { folder: "/Users/me/app".into() }).await;
        assert!(err.is_none(), "{err:?}");
        let card: protocol::RemoteShip = serde_json::from_value(ok.unwrap()).unwrap();
        assert_eq!((card.folder.as_str(), card.next_version.as_deref()), ("/Users/me/app", Some("0.1.191")));
        for folder in ["/Users/me/other", "", "/Users/me/app/../secret", "relative", "/a\nb"] {
            let err = p.ask(Request::Ship { folder: folder.into() }).await.1;
            assert!(err.is_some(), "{folder:?}");
        }
        assert_eq!(*r.host.ship_asked.lock().unwrap(), vec!["card /Users/me/app".to_string()], "only the project of the Mac's reached the app");
    }

    /// What a phone does on a confirm: asks for the one-time code (after its Face ID), then starts with it.
    async fn confirmed_start(p: &mut Phone, folder: &str, action: &str, which: Option<&str>, token: &str) -> Option<String> {
        let (ok, err, _) = p.ask(Request::ShipPrepare { folder: folder.into(), token: token.into() }).await;
        let nonce = match ok {
            Some(v) => serde_json::from_value::<protocol::RemoteShipConfirm>(v).unwrap().nonce,
            None => return err,
        };
        p.ask(Request::ShipStart { folder: folder.into(), action: action.into(), which: which.map(Into::into), token: token.into(), nonce }).await.1
    }

    #[tokio::test]
    async fn a_phone_starts_only_a_ship_or_a_publish_with_a_whole_token_and_never_an_install_or_a_roll_back() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let mut p = paired_saying(&r, &[protocol::PHONE_SHIP]).await;
        let token = "ab".repeat(32);
        let app = "/Users/me/app";
        assert_eq!(confirmed_start(&mut p, app, "ship", Some("both"), &token).await, None);
        assert_eq!(confirmed_start(&mut p, app, "ship", Some("phone"), &token).await, None);
        assert_eq!(confirmed_start(&mut p, app, "publish", None, &token).await, None);
        for (action, which, tok) in [
            ("install", None, token.as_str()),
            ("rollback", None, token.as_str()),
            ("trust", None, token.as_str()),
            ("ship", None, token.as_str()),
            ("ship", Some("everything"), token.as_str()),
            ("publish", Some("mac"), token.as_str()),
            ("ship", Some("both"), "abc"),
            ("ship", Some("both"), ""),
            ("publish", None, "zz"),
        ] {
            assert!(confirmed_start(&mut p, app, action, which, tok).await.is_some(), "{action} {which:?} {tok:?}");
        }
        // A project that isn't the Mac's.
        assert!(confirmed_start(&mut p, "/Users/me/other", "ship", Some("both"), &token).await.is_some());
        assert_eq!(
            *r.host.ship_asked.lock().unwrap(),
            vec![format!("start /Users/me/app ship both {token}"), format!("start /Users/me/app ship phone {token}"), format!("start /Users/me/app publish  {token}")],
            "only the three allowed starts reached the app, each with the phone's own token"
        );
    }

    #[tokio::test]
    async fn a_start_needs_the_one_time_code_of_a_confirm_just_made_for_exactly_that_offer_and_uses_it_up() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into()), ("/Users/me/app2".into(), "app2".into())];
        let mut p = paired_saying(&r, &[protocol::PHONE_SHIP]).await;
        let (app, token, other) = ("/Users/me/app", "ab".repeat(32), "cd".repeat(32));
        let prepare = |folder: &str, token: &str| Request::ShipPrepare { folder: folder.into(), token: token.into() };
        let start = |folder: &str, token: &str, nonce: &str| Request::ShipStart { folder: folder.into(), action: "ship".into(), which: Some("both".into()), token: token.into(), nonce: nonce.into() };
        let code = |v: Option<serde_json::Value>| serde_json::from_value::<protocol::RemoteShipConfirm>(v.unwrap()).unwrap().nonce;
        let started = || r.host.ship_asked.lock().unwrap().len();
        // The token alone (what any read of the card gives) starts nothing: no code, a made-up code, an empty one.
        for nonce in ["", "x", &"0".repeat(32)] {
            let err = p.ask(start(app, &token, nonce)).await.1;
            assert!(err.as_deref().is_some_and(|e| e.contains("Confirm")), "{nonce:?}: {err:?}");
        }
        assert_eq!(started(), 0);
        // A code is used once: the second start with it is refused, and so is a replay of the whole confirm's start.
        let nonce = code(p.ask(prepare(app, &token)).await.0);
        assert_eq!(nonce.len(), 32);
        assert_eq!(p.ask(start(app, &token, &nonce)).await.1, None);
        assert_eq!(started(), 1);
        assert!(p.ask(start(app, &token, &nonce)).await.1.is_some(), "a replayed start is refused");
        assert_eq!(started(), 1);
        // A code is for one folder and one offer: a start for another folder or token is refused, and spends the code.
        for (folder, tok) in [("/Users/me/app2", token.as_str()), (app, other.as_str())] {
            let nonce = code(p.ask(prepare(app, &token)).await.0);
            assert!(p.ask(start(folder, tok, &nonce)).await.1.is_some(), "{folder} {tok}");
            assert!(p.ask(start(app, &token, &nonce)).await.1.is_some(), "the code was spent by the wrong start");
        }
        // A newer code replaces the older one.
        let first = code(p.ask(prepare(app, &token)).await.0);
        let second = code(p.ask(prepare(app, &token)).await.0);
        assert_ne!(first, second);
        assert!(p.ask(start(app, &token, &first)).await.1.is_some());
        let second = code(p.ask(prepare(app, &token)).await.0);
        assert_eq!(p.ask(start(app, &token, &second)).await.1, None);
        assert_eq!(started(), 2);
        // Only for a project of the Mac's, and for a whole token.
        assert!(p.ask(prepare("/elsewhere", &token)).await.1.is_some());
        assert!(p.ask(prepare(app, "abc")).await.1.is_some());
    }

    #[tokio::test]
    async fn a_phone_stops_a_release_of_a_project_of_the_macs_only() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let mut p = paired_saying(&r, &[protocol::PHONE_SHIP]).await;
        assert_eq!(p.ask(Request::ShipStop { folder: "/Users/me/app".into() }).await.0, Some(json!(true)));
        assert!(p.ask(Request::ShipStop { folder: "/elsewhere".into() }).await.1.is_some());
        assert_eq!(*r.host.ship_asked.lock().unwrap(), vec!["stop /Users/me/app".to_string()]);
    }

    #[tokio::test]
    async fn a_phone_registers_and_forgets_its_ship_live_activity_by_a_token_apple_could_have_made() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let mut p = paired_saying(&r, &[protocol::PHONE_SHIP]).await;
        let device = r.store.saved().devices[0].id.clone();
        let token = "ab".repeat(32);
        let live = |token: Option<&str>| Request::ShipLive { folder: "/Users/me/app".into(), token: token.map(Into::into) };
        for bad in ["", "abc", "not a token not a token not a token!!", &"a".repeat(300)] {
            assert!(p.ask(live(Some(bad))).await.1.is_some(), "{bad:?}");
        }
        assert!(r.store.ship_live.token_of(&device, "/Users/me/app").is_none());
        assert_eq!(p.ask(live(Some(&token))).await.1, None);
        assert_eq!(r.store.ship_live.token_of(&device, "/Users/me/app"), Some(token));
        assert_eq!(p.ask(live(None)).await.1, None);
        assert!(r.store.ship_live.token_of(&device, "/Users/me/app").is_none());
        assert!(p.ask(Request::ShipLive { folder: "/elsewhere".into(), token: Some("ab".repeat(32)) }).await.1.is_some());
    }

    #[test]
    fn a_reviewed_path_is_a_path_in_the_repository() {
        assert_eq!(reviewed_path(" src/a.rs "), Ok("src/a.rs"));
        assert_eq!(reviewed_path("/Users/me/repo/src/a.rs"), Ok("/Users/me/repo/src/a.rs"));
        assert!(reviewed_path("../a").is_err());
        assert!(reviewed_path(&"x".repeat(2000)).is_err());
    }

    #[tokio::test]
    async fn a_phone_lists_the_projects_and_starts_a_chat_in_one_of_them() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into()), ("/Users/me/site".into(), "site".into())];
        let (_, mut p) = paired(&r).await;
        let device = r.store.saved().devices[0].id.clone();
        assert_eq!(p.ask(Request::Projects).await.0, Some(json!([{"id": "/Users/me/app", "name": "app"}, {"id": "/Users/me/site", "name": "site"}])));
        let (ok, err, _) = p.ask(Request::NewChat { project: "/Users/me/app".into(), text: "Fix the login bug".into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: None }).await;
        assert_eq!((ok, err), (Some(json!({"slot": "s9"})), None));
        let started = r.host.started.lock().unwrap();
        assert_eq!(started.len(), 1);
        assert_eq!((started[0].0.as_str(), started[0].1.as_str()), ("/Users/me/app", "Fix the login bug"));
        assert_eq!(started[0].2, device, "the chat records which phone started it");
    }

    #[tokio::test]
    async fn a_chat_a_phone_starts_carries_its_pictures_and_never_a_file_that_only_says_it_is_one() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let (_, mut p) = paired(&r).await;
        let ask = |images: Option<Vec<protocol::RemoteImage>>| Request::NewChat { project: "/Users/me/app".into(), text: "What's wrong here?".into(), permissions: None, preset: None, workflow: None, provider: None, images, model: None, effort: None, account: None, start_id: None };
        let jpeg = protocol::RemoteImage { media_type: "image/jpeg".into(), data: "/9j/4AAQSkZJRg==".into() };
        assert!(p.ask(ask(Some(vec![jpeg.clone(), jpeg]))).await.1.is_none());
        let script = protocol::RemoteImage { media_type: "image/png".into(), data: "IyEvYmluL3No".into() };
        let (_, err, _) = p.ask(ask(Some(vec![script]))).await;
        assert!(err.is_some_and(|e| e.contains("isn't the kind")));
        assert!(p.ask(ask(None)).await.1.is_none());
        assert_eq!(*r.host.started_images.lock().unwrap(), vec![2, 0], "the refused one never reached the window");
        assert!(protocol::FEATURES.contains(&protocol::NEW_CHAT_IMAGES));
    }

    #[tokio::test]
    async fn a_chat_is_not_started_in_a_folder_the_user_doesnt_work_in_or_from_nothing_or_from_too_much() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let (_, mut p) = paired(&r).await;
        let ask = |project: &str, text: &str| Request::NewChat { project: project.into(), text: text.into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: None };
        for (project, text, why) in [
            ("/etc", "hi", "isn't one of your projects"),
            ("/Users/me/app/../../..", "hi", "isn't one of your projects"),
            ("/Users/me/app/", "hi", "isn't one of your projects"),
            ("app", "hi", "isn't a project folder"),
            ("/Users/me/a\0pp", "hi", "isn't a project folder"),
            ("/Users/me/app", "  \n ", "Write what the chat should start with"),
        ] {
            let (ok, err, _) = p.ask(ask(project, text)).await;
            assert!(ok.is_none() && err.as_deref().is_some_and(|e| e.contains(why)), "{project:?} {text:?}: {err:?}");
        }
        let (ok, err, _) = p.ask(ask("/Users/me/app", &"x".repeat(NEW_CHAT_TEXT_MAX + 1))).await;
        assert!(ok.is_none() && err.is_some_and(|e| e.contains("too long")));
        assert!(r.host.started.lock().unwrap().is_empty(), "nothing reached the app");
        // The longest allowed is allowed, counted in characters and not bytes.
        assert!(p.ask(ask("/Users/me/app", &"é".repeat(NEW_CHAT_TEXT_MAX))).await.1.is_none());
    }

    fn preset(id: &str) -> protocol::RemotePreset {
        protocol::RemotePreset { id: id.into(), name: id.to_uppercase(), summary: format!("{id} does it") }
    }

    #[tokio::test]
    async fn a_phone_closes_a_teams_chat_with_what_it_was_shown_it_loses_even_while_it_works() {
        use crate::orchestra::{Agreed, CloseCheck};
        let r = rig();
        r.hub.opened("lead", "/p");
        r.hub.opened("w1", "/p-wt/w1");
        r.hub.opened("w2", "/p-wt/w2");
        r.hub.record(&BusEvent { slot: "w1".into(), seq: 1, event: user("go") });
        r.hub.flow("lead", "team");
        for w in ["w1", "w2"] {
            r.hub.teamed(w, Some("lead"), Some("Builder"), Some("/p"));
        }
        let loss = |uncommitted: usize, unmerged_commits: u32| CloseCheck { worktree: true, gone: false, branch: Some("b".into()), uncommitted, unmerged_commits };
        r.host.team_losses.lock().unwrap().insert("w1".into(), vec![("w1".into(), loss(3, 2))]);
        r.host.team_losses.lock().unwrap().insert("lead".into(), vec![("w1".into(), loss(3, 2)), ("w2".into(), loss(0, 0))]);
        let (_, mut p) = paired(&r).await;
        // What it would lose, as the phone shows it.
        let (v, err, _) = p.ask(Request::CloseCheck { slot: "lead".into(), thread: None }).await;
        assert!(err.is_none());
        let check: protocol::RemoteCloseCheck = serde_json::from_value(v.unwrap()).unwrap();
        assert_eq!(check.agents.iter().map(|a| (a.slot.as_str(), a.uncommitted, a.unmerged_commits)).collect::<Vec<_>>(), vec![("w1", 3, 2), ("w2", 0, 0)]);
        // Not shown, or shown less than there is: refused.
        let agreed = |u: u32, c: u32| Some([("w1".to_string(), protocol::RemoteAgreed { uncommitted: u, unmerged_commits: c })].into_iter().collect());
        for a in [None, agreed(3, 1)] {
            let (_, err, _) = p.ask(Request::Close { slot: "w1".into(), thread: None, agreed: a }).await;
            assert!(err.is_some_and(|e| e.contains("more work than you were shown")));
        }
        assert!(r.host.team_closed.lock().unwrap().is_empty());
        // Agreed: closed the Mac's way, though the agent is working; the Lead with each of its agents, nothing lost given as nothing.
        assert!(p.ask(Request::Close { slot: "w1".into(), thread: None, agreed: agreed(3, 2) }).await.1.is_none());
        assert!(p.ask(Request::Close { slot: "lead".into(), thread: None, agreed: agreed(3, 2) }).await.1.is_none());
        let closed = r.host.team_closed.lock().unwrap().clone();
        assert_eq!(closed[0], ("w1".to_string(), [("w1".to_string(), Agreed { uncommitted: 3, unmerged_commits: 2 })].into_iter().collect()));
        assert_eq!(closed[1].1.get("w2"), Some(&Agreed { uncommitted: 0, unmerged_commits: 0 }));
        assert!(r.host.closed.lock().unwrap().is_empty(), "never the plain close, which would leave the worktrees and the Lead unknowing");
    }

    #[tokio::test]
    async fn a_phone_never_closes_the_thread_that_got_the_short_id_of_the_one_it_shows() {
        let r = rig();
        r.hub.opened("lead", "/p");
        r.hub.opened("w2", "/p-wt/w2");
        r.hub.teamed("w2", Some("lead"), Some("Timestamps"), Some("/p"));
        r.host.team_losses.lock().unwrap().insert("w2".into(), vec![("w2".into(), crate::orchestra::CloseCheck { worktree: true, gone: false, branch: Some("b".into()), uncommitted: 0, unmerged_commits: 0 })]);
        r.host.threads.lock().unwrap().insert("w2".into(), "now".into());
        let (_, mut p) = paired(&r).await;
        let (check, err, _) = p.ask(Request::CloseCheck { slot: "w2".into(), thread: Some("before".into()) }).await;
        assert!(check.is_none() && err.is_some_and(|e| e.contains("closed already")));
        let (_, err, _) = p.ask(Request::Close { slot: "w2".into(), thread: Some("before".into()), agreed: None }).await;
        assert!(err.is_some_and(|e| e.contains("Nothing was closed")));
        // Another gets its place while the Mac measures what would be lost.
        *r.host.replaced_by.lock().unwrap() = Some("later".into());
        let (_, err, _) = p.ask(Request::Close { slot: "w2".into(), thread: Some("now".into()), agreed: None }).await;
        assert!(err.is_some_and(|e| e.contains("Nothing was closed")));
        assert!(r.host.team_closed.lock().unwrap().is_empty());
        // Still the one it shows: closed, by the id that was checked.
        assert!(p.ask(Request::Close { slot: "w2".into(), thread: Some("later".into()), agreed: None }).await.1.is_none());
        assert_eq!(r.host.team_closed.lock().unwrap().len(), 1);
        assert_eq!(r.host.team_threads.lock().unwrap()[0].get("w2").map(String::as_str), Some("later"));
    }

    #[tokio::test]
    async fn a_phone_closes_a_chat_that_is_idle_asleep_or_stopped_and_not_one_that_is_busy() {
        let r = rig();
        r.hub.opened("idle", "/p");
        r.hub.asleep("asleep", "/p", None, None);
        r.hub.opened("busy", "/p");
        r.hub.record(&BusEvent { slot: "busy".into(), seq: 1, event: user("go") });
        r.hub.opened("asks", "/p");
        r.hub.record(&BusEvent { slot: "asks".into(), seq: 1, event: UiEvent::PermissionRequested { request_id: "q".into(), tool_name: "Bash".into(), input: json!({}) } });
        let (_, mut p) = paired(&r).await;
        for slot in ["idle", "asleep"] {
            assert!(p.ask(Request::Close { slot: slot.into(), thread: None, agreed: None }).await.1.is_none(), "{slot}");
        }
        assert_eq!(*r.host.closed.lock().unwrap(), vec!["idle".to_string(), "asleep".to_string()]);
        for slot in ["busy", "asks"] {
            let (_, err, _) = p.ask(Request::Close { slot: slot.into(), thread: None, agreed: None }).await;
            assert!(err.is_some_and(|e| e.contains("Stop it first")), "{slot}");
        }
        let (_, err, _) = p.ask(Request::Close { slot: "nope".into(), thread: None, agreed: None }).await;
        assert!(err.is_some_and(|e| e.contains("isn't open")));
        assert_eq!(r.host.closed.lock().unwrap().len(), 2, "nothing busy or unknown reached the app");
    }

    #[tokio::test]
    async fn a_phone_names_a_chat_that_has_a_conversation_and_what_is_no_name_never_reaches_the_app() {
        let r = rig();
        r.hub.opened("talked", "/p");
        r.hub.session("talked", "0b1c2d3e-0000-4000-8000-000000000001");
        r.hub.opened("fresh", "/p");
        r.hub.opened("lead", "/p");
        r.hub.session("lead", "0b1c2d3e-0000-4000-8000-000000000002");
        r.hub.flow("lead", "team");
        let (_, mut p) = paired(&r).await;
        let rename = |slot: &str, title: &str| Request::Rename { slot: slot.into(), title: title.into() };
        assert!(p.ask(rename("talked", "  Release 0.1.84  ")).await.1.is_none());
        assert_eq!(*r.host.renamed.lock().unwrap(), vec![("talked".to_string(), "Release 0.1.84".to_string())], "trimmed, like the Mac's own Rename");
        for (request, why) in [
            (rename("fresh", "Name"), "no conversation yet"),
            (rename("lead", "Name"), "leads a team"),
            (rename("nope", "Name"), "isn't open"),
            (rename("talked", "   "), "needs a name"),
            (rename("talked", "one\ntwo"), "one line"),
        ] {
            let (_, err, _) = p.ask(request).await;
            assert!(err.is_some_and(|e| e.contains(why)), "{why}");
        }
        assert_eq!(r.host.renamed.lock().unwrap().len(), 1, "none of those reached the app");
    }

    #[test]
    fn this_mac_says_it_can_rename_chats_so_a_phone_may_ask_it_to() {
        assert!(protocol::FEATURES.contains(&"rename"));
    }

    #[tokio::test]
    async fn a_phone_cannot_run_a_command_until_the_mac_allows_it() {
        let r = rig();
        r.hub.opened("a", "/p");
        let (_, mut p) = paired(&r).await;
        let run = Request::Shell { slot: "a".into(), id: "ph-abcd1234".into(), command: "git status".into() };
        let (_, err, _) = p.ask(run).await;
        assert!(err.is_some_and(|e| e.contains("off on this Mac")), "off by default");
        assert!(r.host.switched.lock().unwrap().is_empty(), "nothing reached the app");
        r.store.set_allow_phone_shell(true).unwrap();
        assert!(p.ask(Request::Shell { slot: "a".into(), id: "ph-abcd1234".into(), command: "git status".into() }).await.1.is_none());
    }

    #[tokio::test]
    async fn a_phone_runs_a_command_in_an_awake_chat_and_answers_and_stops_only_its_own() {
        let r = rig();
        r.store.set_allow_phone_shell(true).unwrap();
        r.hub.opened("a", "/p");
        r.hub.asleep("zzz", "/p", None, None);
        let (_, mut p) = paired(&r).await;
        let run = |slot: &str, id: &str, command: &str| Request::Shell { slot: slot.into(), id: id.into(), command: command.into() };
        assert!(p.ask(run("a", "ph-abcd1234", "git status")).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["a:shell:ph-abcd1234:git status".to_string()]);
        // What never reaches the app: an asleep or unknown chat, nothing to run, too much, and an id that isn't a phone's (the
        // window's own are "sh…" and "run-…").
        let long = "x".repeat(protocol::SHELL_COMMAND_MAX + 1);
        for (request, why) in [
            (run("zzz", "ph-abcd1234", "ls"), "asleep"),
            (run("nope", "ph-abcd1234", "ls"), "isn't open"),
            (run("a", "ph-abcd1234", "   "), "Type a command"),
            (run("a", "ph-abcd1234", &long), "too long"),
            // What can't be seen, or draws backwards, so a command reads one way where it is approved and runs another.
            (run("a", "ph-abcd1234", "ls\0"), "can't be seen"),
            (run("a", "ph-abcd1234", "ls\r# hidden"), "can't be seen"),
            (run("a", "ph-abcd1234", "ls\n rm -rf ."), "can't be seen"),
            (run("a", "ph-abcd1234", "echo \u{202e}txt.sh"), "can't be seen"),
            (run("a", "ph-abcd1234", "echo \u{2066}x"), "can't be seen"),
            (run("a", "ph-abcd1234", "ec\u{200b}ho x"), "can't be seen"),
            (run("a", "ph-abcd1234", "\u{feff}ls"), "can't be seen"),
            (run("a", "sh1", "ls"), "isn't a command id"),
            (run("a", "run-1", "ls"), "isn't a command id"),
            (run("a", "ph-ab", "ls"), "isn't a command id"),
            (run("a", "ph-ab_cd1234", "ls"), "isn't a command id"),
        ] {
            let (ok, err, _) = p.ask(request).await;
            assert!(ok.is_none() && err.as_deref().is_some_and(|e| e.contains(why)), "{why}: {err:?}");
        }
        assert_eq!(r.host.switched.lock().unwrap().len(), 1, "only the first reached the app");

        // A reply is a line, and a command's reply or stop is only for a phone's own command.
        let reply = |id: &str, text: &str| Request::ShellInput { slot: "a".into(), id: id.into(), text: text.into() };
        assert!(p.ask(reply("ph-abcd1234", "hunter2")).await.1.is_none());
        assert!(p.ask(Request::ShellStop { slot: "a".into(), id: "ph-abcd1234".into() }).await.1.is_none());
        assert_eq!(r.host.switched.lock().unwrap()[1..], ["a:shell-input:ph-abcd1234:hunter2".to_string(), "a:shell-stop:ph-abcd1234".to_string()]);
        for bad in ["a\nb", "a\u{4}", "a\u{1b}[A", &"x".repeat(protocol::SHELL_INPUT_MAX + 1)] {
            let (_, err, _) = p.ask(reply("ph-abcd1234", bad)).await;
            assert!(err.is_some(), "{bad:?}");
        }
        for id in ["sh1", "run-1"] {
            assert!(p.ask(reply(id, "x")).await.1.is_some_and(|e| e.contains("isn't a command id")), "{id}");
            assert!(p.ask(Request::ShellStop { slot: "a".into(), id: id.into() }).await.1.is_some_and(|e| e.contains("isn't a command id")), "{id}");
        }
        assert_eq!(r.host.switched.lock().unwrap().len(), 3, "nothing else reached the app");
    }

    #[tokio::test]
    async fn a_tab_in_a_command_is_fine_and_so_are_accents_and_other_scripts() {
        let r = rig();
        r.store.set_allow_phone_shell(true).unwrap();
        r.hub.opened("a", "/p");
        let (_, mut p) = paired(&r).await;
        let run = |command: &str| Request::Shell { slot: "a".into(), id: "ph-abcd1234".into(), command: command.into() };
        for command in ["printf 'a\tb'", "echo café", "echo 日本語 😀"] {
            assert!(p.ask(run(command)).await.1.is_none(), "{command:?}");
        }
    }

    #[tokio::test]
    async fn only_the_phone_that_started_a_command_answers_or_stops_it() {
        let r = rig();
        r.store.set_allow_phone_shell(true).unwrap();
        r.hub.opened("a", "/p");
        let (_, mut first) = paired(&r).await;
        let (_, mut second) = paired(&r).await;
        let id = "ph-abcd1234";
        assert!(first.ask(Request::Shell { slot: "a".into(), id: id.into(), command: "sudo true".into() }).await.1.is_none());
        // The other phone may not type into it (it may be reading a password) or stop it.
        let (ok, err, _) = second.ask(Request::ShellInput { slot: "a".into(), id: id.into(), text: "hunter2".into() }).await;
        assert!(ok.is_none() && err.is_some_and(|e| e.contains("isn't a command this phone started")));
        let (ok, err, _) = second.ask(Request::ShellStop { slot: "a".into(), id: id.into() }).await;
        assert!(ok.is_none() && err.is_some_and(|e| e.contains("isn't a command this phone started")));
        // Nor one it never heard of, or one in another chat.
        r.hub.opened("b", "/p");
        for (slot, id) in [("a", "ph-neverrun1"), ("b", id)] {
            assert!(first.ask(Request::ShellStop { slot: slot.into(), id: id.into() }).await.1.is_some(), "{slot} {id}");
        }
        assert_eq!(r.host.switched.lock().unwrap().len(), 1, "only the start reached the app");
        // Its own phone does.
        assert!(first.ask(Request::ShellInput { slot: "a".into(), id: id.into(), text: "ok".into() }).await.1.is_none());
        assert!(first.ask(Request::ShellStop { slot: "a".into(), id: id.into() }).await.1.is_none());
        assert_eq!(r.host.switched.lock().unwrap().len(), 3);
    }

    #[test]
    fn the_owners_of_commands_are_remembered_up_to_a_limit_and_the_oldest_goes_first() {
        let mut owners = ShellOwners::default();
        owners.claim("a", "ph-0", "d1");
        assert!(owners.owns("a", "ph-0", "d1") && !owners.owns("a", "ph-0", "d2") && !owners.owns("b", "ph-0", "d1"));
        for i in 1..=SHELL_OWNERS_MAX {
            owners.claim("a", &format!("ph-{i}"), "d1");
        }
        assert!(!owners.owns("a", "ph-0", "d1"), "the oldest was forgotten");
        assert!(owners.owns("a", &format!("ph-{SHELL_OWNERS_MAX}"), "d1"));
        assert_eq!(owners.by.len(), SHELL_OWNERS_MAX);
    }

    #[tokio::test]
    async fn a_chat_is_put_on_step_by_step_or_back_only_while_idle_and_never_onto_or_off_a_team() {
        use protocol::RemoteWorkflow::{Chat, Steps, Team};
        let r = rig();
        r.hub.opened("a", "/p");
        r.hub.flow("a", "chat");
        r.hub.opened("lead", "/p");
        r.hub.flow("lead", "team");
        r.hub.opened("busy", "/p");
        r.hub.record(&BusEvent { slot: "busy".into(), seq: 1, event: user("go") });
        let (_, mut p) = paired(&r).await;
        let set = |slot: &str, workflow| Request::SetWorkflow { slot: slot.into(), workflow, when: None };
        assert!(p.ask(set("a", Steps)).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["a:workflow:steps".to_string()]);
        // What it already is isn't asked again (the hub still says Chat: the window hasn't said otherwise).
        assert!(p.ask(set("a", Chat)).await.1.is_none());
        assert_eq!(r.host.switched.lock().unwrap().len(), 1, "already Chat: the app was not asked");
        // Never a team, either way, and never while busy.
        let (_, err, _) = p.ask(set("a", Team)).await;
        assert!(err.is_some_and(|e| e.contains("started on your Mac")));
        let (_, err, _) = p.ask(set("lead", Steps)).await;
        assert!(err.is_some_and(|e| e.contains("leads a team")));
        let (_, err, _) = p.ask(set("busy", Steps)).await;
        assert!(err.is_some_and(|e| e.contains("busy")));
        assert_eq!(r.host.switched.lock().unwrap().len(), 1, "none of those reached the app");
    }

    #[tokio::test]
    async fn highlights_is_switched_on_an_open_chat_busy_or_not() {
        let r = rig();
        r.hub.opened("busy", "/p");
        let (_, mut p) = paired(&r).await;
        // Nothing restarts, so a chat in the middle of a turn takes it too.
        r.bus.publish("busy", UiEvent::Thinking { parent: None });
        assert!(p.ask(Request::SetHighlights { slot: "busy".into(), on: true }).await.1.is_none());
        let (_, err, _) = p.ask(Request::SetHighlights { slot: "nope".into(), on: true }).await;
        assert!(err.is_some_and(|e| e.contains("isn't open")));
        assert_eq!(*r.host.switched.lock().unwrap(), ["busy:highlights:true"]);
    }

    #[tokio::test]
    async fn a_chat_starts_as_step_by_step_when_asked_and_never_as_a_team() {
        use protocol::RemoteWorkflow::{Chat, Steps, Team};
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let (_, mut p) = paired(&r).await;
        let ask = |workflow| Request::NewChat { project: "/Users/me/app".into(), text: "hi".into(), permissions: None, preset: None, workflow, provider: None, images: None, model: None, effort: None, account: None, start_id: None };
        assert!(p.ask(ask(None)).await.1.is_none());
        assert!(p.ask(ask(Some(Steps))).await.1.is_none());
        let (ok, err, _) = p.ask(ask(Some(Team))).await;
        assert!(ok.is_none() && err.is_some_and(|e| e.contains("started on your Mac")));
        assert_eq!(*r.host.started_flow.lock().unwrap(), vec![Chat, Steps]);
    }

    #[test]
    fn this_mac_says_it_can_close_chats_so_a_phone_may_ask_it_to() {
        assert!(["close", "controls", "workflow"].iter().all(|f| protocol::FEATURES.contains(f)));
    }

    /// The secret in a pairing link (its `s`).
    fn secret_in(link: &str) -> [u8; 32] {
        use base64::Engine as _;
        let s = link.split(&['?', '&'][..]).find_map(|part| part.strip_prefix("s=")).expect("a secret in the link");
        base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(s).unwrap().try_into().unwrap()
    }

    #[test]
    fn this_mac_says_it_can_make_a_pairing_code_for_a_phone_to_show() {
        assert!(protocol::FEATURES.contains(&"pair"));
    }

    #[tokio::test]
    async fn a_paired_phone_can_get_a_pairing_code_that_pairs_a_second_device_once() {
        let r = rig();
        let (_, mut first) = paired(&r).await;
        let (ok, err, _) = first.ask(Request::PairOffer).await;
        assert!(err.is_none(), "{err:?}");
        let offer: protocol::PairOffer = serde_json::from_value(ok.unwrap()).unwrap();
        assert!(offer.link.starts_with("lantern://pair?v=1&k="));
        assert!(offer.expires_at > crate::remote::now_ms(), "it is good for a while");
        // The second device pairs with it, as its own device.
        let second = phone(&r.gw, &generate_keypair().unwrap(), Some(secret_in(&offer.link)), PROTOCOL_VERSION).await;
        assert!(second.is_ok(), "{:?}", second.err());
        assert_eq!(r.store.saved().devices.len(), 2);
        // A code is used once.
        assert!(phone(&r.gw, &generate_keypair().unwrap(), Some(secret_in(&offer.link)), PROTOCOL_VERSION).await.is_err());
        assert_eq!(r.store.saved().devices.len(), 2);
    }

    #[tokio::test]
    async fn a_phone_sees_the_macs_disk_and_clears_only_with_well_formed_ids() {
        let r = rig();
        *r.host.storage_on.lock().unwrap() = true;
        let (_, mut p) = paired(&r).await;
        let (ok, err, _) = p.ask(Request::Storage).await;
        assert!(err.is_none(), "{err:?}");
        let view: protocol::RemoteStorage = serde_json::from_value(ok.unwrap()).unwrap();
        assert_eq!((view.free_bytes, view.total_bytes, view.items.len()), (Some(40), Some(100), 1));
        // The scan and a clear reach the Mac, and a clear says how many and how much it started.
        let (ok, _, _) = p.ask(Request::StorageScan).await;
        assert_eq!(ok.unwrap(), serde_json::json!(true));
        let (ok, err, _) = p.ask(Request::StorageClear { ids: vec!["ab12".into(), "cd34".into()] }).await;
        assert!(err.is_none(), "{err:?}");
        assert_eq!(ok.unwrap(), serde_json::json!({"started": 2, "bytes": 9}));
        assert_eq!(*r.host.storage_asked.lock().unwrap(), ["scan", "clear:ab12,cd34"]);
        // Nothing but ids the Mac made reaches it: no paths, no empty list, no long list, no odd characters.
        for ids in [vec![], vec!["/Users/me/Documents".to_string()], vec!["../x".into()], vec!["".into()], vec!["ab12".repeat(5)], (0..81).map(|n| format!("{n:08x}")).collect()] {
            let (_, err, _) = p.ask(Request::StorageClear { ids }).await;
            assert!(err.is_some());
        }
        assert_eq!(r.host.storage_asked.lock().unwrap().len(), 2, "none of those got through");
    }

    #[tokio::test]
    async fn a_phone_reads_and_changes_the_todos_of_its_projects_only() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let (_, mut p) = paired(&r).await;
        // A folder that isn't one of the projects is refused before the Mac's lists are asked.
        for project in ["/Users/me", "/etc", "/Users/me/app/../.."] {
            let (_, err, _) = p.ask(Request::Todos { project: project.into() }).await;
            assert_eq!(err.as_deref(), Some("That isn't one of your projects on this Mac."), "{project}");
            let (_, err, _) = p.ask(Request::TodoEdit { project: project.into(), edit: protocol::RemoteTodoEdit::Delete { id: "x".into() } }).await;
            assert_eq!(err.as_deref(), Some("That isn't one of your projects on this Mac."), "{project}");
        }
        // A project goes through to the host; so does a list's push token, as the folder it stands for (and no other token).
        *r.host.todo_lists.lock().unwrap() = vec!["/Users/me/old".into()];
        let (_, err, _) = p.ask(Request::Todos { project: "/Users/me/app".into() }).await;
        assert!(err.is_none(), "{err:?}");
        let (_, err, _) = p.ask(Request::Todos { project: crate::todos::push_token("/Users/me/old") }).await;
        assert!(err.is_none(), "{err:?}");
        let (_, err, _) = p.ask(Request::Todos { project: crate::todos::push_token("/Users/me/elsewhere") }).await;
        assert!(err.is_some());
        assert_eq!(*r.host.todos_asked.lock().unwrap(), ["/Users/me/app", "/Users/me/old"]);
        assert!(protocol::FEATURES.contains(&"todos"));
    }

    #[tokio::test]
    async fn a_mac_with_no_storage_says_so_and_lists_the_feature_only_when_it_has_it() {
        let r = rig();
        let (_, mut p) = paired(&r).await;
        let (_, err, _) = p.ask(Request::Storage).await;
        assert!(err.unwrap().contains("can't show its storage"));
        assert!(protocol::FEATURES.contains(&"storage"));
    }

    #[tokio::test]
    async fn a_code_for_a_phone_to_show_puts_an_earlier_one_out_of_use_and_carries_the_macs_addresses() {
        let r = rig();
        let (_, mut p) = paired(&r).await;
        let windows = offer_secret(&r.store);
        let (ok, _, _) = p.ask(Request::PairOffer).await;
        let offer: protocol::PairOffer = serde_json::from_value(ok.unwrap()).unwrap();
        // The code the Mac's window was showing no longer works, since only one is open at a time.
        assert!(phone(&r.gw, &generate_keypair().unwrap(), Some(windows), PROTOCOL_VERSION).await.is_err());
        for host in r.host.hosts() {
            assert!(offer.link.contains(&host), "{host} is in {}", offer.link);
        }
    }

    #[tokio::test]
    async fn a_pairing_code_comes_with_its_squares_for_the_phone_to_draw() {
        let r = rig();
        let (_, mut p) = paired(&r).await;
        let (ok, _, _) = p.ask(Request::PairOffer).await;
        let offer: protocol::PairOffer = serde_json::from_value(ok.unwrap()).unwrap();
        let size = offer.modules.len();
        assert!(size >= 21, "a QR code is at least 21 squares across");
        assert!(offer.modules.iter().all(|row| row.len() == size && row.chars().all(|c| c == '0' || c == '1')), "square, and only dark or light");
        // The pattern in the corner every QR code has: a row of seven dark squares.
        assert!(offer.modules[0].starts_with("1111111"));
    }

    #[tokio::test]
    async fn a_phone_is_told_whether_auto_is_allowed_and_which_presets_there_are() {
        let r = rig();
        r.hub.set_presets(vec![preset("balanced"), preset("max")]);
        let (_, mut p) = paired(&r).await;
        let (ok, _, _) = p.ask(Request::Controls).await;
        // No providers when the Mac has only Claude Code to offer (an older phone reads this as it always did).
        assert_eq!(ok, Some(json!({"allow_auto": false, "presets": [{"id": "balanced", "name": "BALANCED", "summary": "balanced does it"}, {"id": "max", "name": "MAX", "summary": "max does it"}], "providers": [], "models": [], "accounts": [], "runs": []})));
        r.store.set_allow_phone_auto(true).unwrap();
        assert_eq!(p.ask(Request::Controls).await.0.unwrap()["allow_auto"], json!(true), "the setting is read each time, not remembered");
    }

    fn provider(id: &str, name: &str, auto: bool, presets: bool) -> protocol::RemoteProvider {
        protocol::RemoteProvider { id: id.into(), name: name.into(), auto, presets }
    }

    /// A phone that still offers Auto in a chat's settings (one built before providers were told apart) can't put a chat on another
    /// provider than Claude's on it, nor on one of Claude's presets: it is told why and nothing is restarted.
    #[tokio::test]
    async fn a_chat_on_another_provider_is_not_put_on_auto_or_a_claude_preset_from_a_phone() {
        let r = rig();
        r.store.set_allow_phone_auto(true).unwrap();
        r.hub.set_presets(vec![preset("balanced")]);
        r.hub.set_providers(vec![provider("claude", "Claude", true, true), provider("gateway:ollama", "Ollama", false, false)]);
        r.hub.opened("local", "/p");
        r.hub.set_provider("local", Some("Ollama"));
        r.hub.opened("codex", "/p");
        r.hub.set_provider("codex", Some("Codex")); // (a provider the window never listed for phones)
        r.hub.opened("claude", "/p");
        let (_, mut p) = paired(&r).await;
        use protocol::RemotePermissions::{Ask, Auto};
        for (slot, name) in [("local", "Ollama"), ("codex", "Codex")] {
            let (ok, err, _) = p.ask(Request::SetPermissions { slot: slot.into(), permissions: Auto, when: None }).await;
            assert!(ok.is_none() && err.is_some_and(|e| e == format!("{name} has no Auto mode: it asks before it acts.")), "{slot}");
            let (ok, err, _) = p.ask(Request::SetPreset { slot: slot.into(), preset: "balanced".into(), when: None }).await;
            assert!(ok.is_none() && err.is_some_and(|e| e == format!("{name} runs on its own model: the presets don't apply to it.")), "{slot}");
        }
        assert!(r.host.switched.lock().unwrap().is_empty(), "nothing reached the app");
        // Ask is always fine, and a Claude chat is as it was.
        assert!(p.ask(Request::SetPermissions { slot: "local".into(), permissions: Ask, when: None }).await.1.is_none());
        assert!(p.ask(Request::SetPermissions { slot: "claude".into(), permissions: Auto, when: None }).await.1.is_none());
        assert!(p.ask(Request::SetPreset { slot: "claude".into(), preset: "balanced".into(), when: None }).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["local:ask".to_string(), "claude:auto".to_string(), "claude:preset:balanced".to_string()]);
    }

    #[tokio::test]
    async fn a_phone_is_told_where_a_chat_may_run_when_there_is_more_than_claude() {
        let r = rig();
        r.hub.set_providers(vec![provider("claude", "Claude", true, true), provider("gateway:ollama", "Ollama", false, false)]);
        let (_, mut p) = paired(&r).await;
        let (ok, _, _) = p.ask(Request::Controls).await;
        assert_eq!(ok.unwrap()["providers"], json!([{"id": "claude", "name": "Claude", "auto": true, "presets": true}, {"id": "gateway:ollama", "name": "Ollama", "auto": false, "presets": false}]));
    }

    #[tokio::test]
    async fn a_chat_starts_where_the_phone_asks_only_if_the_window_listed_it_and_it_can_do_what_was_asked() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        r.hub.set_presets(vec![preset("balanced")]);
        r.hub.set_providers(vec![provider("claude", "Claude", true, true), provider("gateway:ollama", "Ollama", false, false)]);
        r.store.set_allow_phone_auto(true).unwrap();
        let (_, mut p) = paired(&r).await;
        use protocol::RemotePermissions::{Ask, Auto};
        let ask = |provider: Option<&str>, permissions, preset: Option<&str>| Request::NewChat { project: "/Users/me/app".into(), text: "hi".into(), permissions, preset: preset.map(String::from), workflow: None, provider: provider.map(String::from), images: None, model: None, effort: None, account: None, start_id: None };
        // A name the phone made up, or one the window didn't list: refused, and nothing reaches the app.
        for made_up in ["codex", "gateway:other", "", "claude "] {
            let (ok, err, _) = p.ask(ask(Some(made_up), None, None)).await;
            assert!(ok.is_none() && err.is_some_and(|e| e.contains("isn't one of your providers")), "{made_up:?}");
        }
        // Auto, or one of Claude's presets, on a provider that has neither: refused in words, not quietly run as something else.
        let (_, err, _) = p.ask(ask(Some("gateway:ollama"), Some(Auto), None)).await;
        assert!(err.is_some_and(|e| e.contains("Ollama has no Auto mode")));
        let (_, err, _) = p.ask(ask(Some("gateway:ollama"), None, Some("balanced"))).await;
        assert!(err.is_some_and(|e| e.contains("Ollama runs on its own model")));
        assert!(r.host.started_provider.lock().unwrap().is_empty());
        // The ones it can do start there; Claude's own and the project's own are fine too.
        assert!(p.ask(ask(Some("gateway:ollama"), Some(Ask), None)).await.1.is_none());
        assert!(p.ask(ask(Some("claude"), Some(Auto), Some("balanced"))).await.1.is_none());
        assert!(p.ask(ask(None, None, None)).await.1.is_none());
        assert_eq!(*r.host.started_provider.lock().unwrap(), vec![Some("gateway:ollama".to_string()), Some("claude".to_string()), None]);
    }

    fn models(provider: &str, list: &[(&str, &[&str])]) -> protocol::RemoteModels {
        protocol::RemoteModels { provider: provider.into(), models: list.iter().map(|(v, levels)| protocol::RemoteModel { value: (*v).into(), name: (*v).into(), effort_levels: levels.iter().map(|l| l.to_string()).collect() }).collect() }
    }

    #[tokio::test]
    async fn a_chat_starts_on_a_model_and_effort_only_the_window_listed_for_where_it_runs_and_never_with_a_preset() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        r.hub.set_presets(vec![preset("balanced")]);
        r.hub.set_providers(vec![provider("claude", "Claude", true, true), provider("gateway:ollama", "Ollama", false, false)]);
        r.hub.set_models(vec![models("claude", &[("opus", &["low", "high", "max"]), ("haiku", &[])]), models("gateway:ollama", &[("qwen3", &[])])]);
        let (_, mut p) = paired(&r).await;
        let ask = |provider: Option<&str>, preset: Option<&str>, model: Option<&str>, effort: Option<&str>| Request::NewChat { project: "/Users/me/app".into(), text: "hi".into(), permissions: None, preset: preset.map(String::from), workflow: None, provider: provider.map(String::from), images: None, model: model.map(String::from), effort: effort.map(String::from), account: None, start_id: None };
        // The Controls a phone reads list them.
        let (ok, _, _) = p.ask(Request::Controls).await;
        assert_eq!(ok.unwrap()["models"][0], json!({"provider": "claude", "models": [{"value": "opus", "name": "opus", "effort_levels": ["low", "high", "max"]}, {"value": "haiku", "name": "haiku", "effort_levels": []}]}));
        for (request, why) in [
            (ask(Some("claude"), None, Some("gpt-5"), None), "isn't one of its models"),
            (ask(Some("gateway:ollama"), None, Some("opus"), None), "isn't one of its models"),
            (ask(Some("claude"), None, Some("haiku"), Some("high")), "no such effort"),
            (ask(Some("claude"), None, Some("opus"), Some("extreme")), "no such effort"),
            (ask(Some("claude"), Some("balanced"), Some("opus"), None), "a model or a preset, not both"),
            (ask(Some("claude"), Some("balanced"), None, Some("high")), "a model or a preset, not both"),
            // With more than Claude Code, the project's own provider is the window's to know: a model needs a provider named.
            (ask(None, None, Some("opus"), None), "Pick where it runs"),
        ] {
            let (ok, err, _) = p.ask(request).await;
            assert!(ok.is_none() && err.as_deref().is_some_and(|e| e.contains(why)), "{why}: {err:?}");
        }
        assert!(r.host.started_model.lock().unwrap().is_empty(), "nothing reached the app");
        assert!(p.ask(ask(Some("claude"), None, Some("opus"), Some("max"))).await.1.is_none());
        assert!(p.ask(ask(Some("claude"), None, None, Some("low"))).await.1.is_none());
        assert!(p.ask(ask(Some("gateway:ollama"), None, Some("qwen3"), None)).await.1.is_none());
        assert!(p.ask(ask(Some("claude"), Some("balanced"), None, None)).await.1.is_none());
        let model = |m: Option<&str>, e: Option<&str>| NewChatModel { model: m.map(String::from), effort: e.map(String::from), account: None, web: false };
        assert_eq!(*r.host.started_model.lock().unwrap(), vec![model(Some("opus"), Some("max")), model(None, Some("low")), model(Some("qwen3"), None), model(None, None)]);
    }

    #[tokio::test]
    async fn with_only_claude_a_chat_may_start_on_one_of_claudes_models_without_naming_it() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        r.hub.set_providers(vec![provider("claude", "Claude", true, true)]);
        r.hub.set_models(vec![models("claude", &[("sonnet", &["low", "high"])])]);
        let (_, mut p) = paired(&r).await;
        let ask = |model: &str| Request::NewChat { project: "/Users/me/app".into(), text: "hi".into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: Some(model.into()), effort: None, account: None, start_id: None };
        assert!(p.ask(ask("sonnet")).await.1.is_none());
        assert!(p.ask(ask("opus")).await.1.is_some_and(|e| e.contains("isn't one of its models")));
        // A Mac whose window never listed any models takes none.
        r.hub.set_models(vec![]);
        assert!(p.ask(ask("sonnet")).await.1.is_some_and(|e| e.contains("didn't list")));
    }

    #[test]
    fn the_models_a_phone_may_pick_are_kept_short_unique_and_only_with_known_effort_words() {
        let hub = SessionHub::default();
        let model = |v: &str, levels: &[&str]| protocol::RemoteModel { value: v.into(), name: "n".repeat(200), effort_levels: levels.iter().map(|l| l.to_string()).collect() };
        hub.set_models(vec![
            protocol::RemoteModels { provider: "claude".into(), models: vec![model("opus", &["high", "high", "turbo", "max"]), model("opus", &[]), model("", &[]), model(&"x".repeat(121), &[]), model("a\nb", &[])] },
            protocol::RemoteModels { provider: "claude".into(), models: vec![model("haiku", &[])] },
            protocol::RemoteModels { provider: String::new(), models: vec![model("haiku", &[])] },
        ]);
        let kept = hub.models();
        assert_eq!(kept.len(), 1, "a provider once, and none without an id");
        assert_eq!(kept[0].models.len(), 1, "a model once, and none with no value, a long one, or a line break");
        assert_eq!(kept[0].models[0].effort_levels, vec!["high".to_string(), "max".to_string()]);
        assert_eq!(kept[0].models[0].name.chars().count(), 60);
    }

    #[test]
    fn the_providers_a_phone_may_pick_are_kept_short_unique_and_only_when_there_is_a_choice() {
        let hub = SessionHub::default();
        hub.set_providers(vec![provider("claude", "Claude", true, true)]);
        assert!(hub.providers().is_empty(), "one is no choice");
        let many: Vec<_> = (0..60).map(|i| provider(&format!("p{}", i % 50), &"n".repeat(200), true, true)).collect();
        hub.set_providers(many);
        let kept = hub.providers();
        assert!(kept.len() <= 40 && kept.iter().all(|p| p.name.chars().count() <= 60));
        assert_eq!(kept.iter().map(|p| p.id.clone()).collect::<std::collections::BTreeSet<_>>().len(), kept.len(), "an id once");
        hub.set_providers(vec![provider("", "No id", true, true), provider("x", "X", true, true)]);
        assert!(hub.providers().is_empty(), "an empty id is dropped, leaving one");
    }

    #[tokio::test]
    async fn a_chat_starts_on_ask_unless_the_phone_asks_for_auto_and_the_mac_lets_phones_have_it() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        r.hub.set_presets(vec![preset("balanced")]);
        let (_, mut p) = paired(&r).await;
        let ask = |permissions: Option<protocol::RemotePermissions>, preset: Option<&str>| Request::NewChat { project: "/Users/me/app".into(), text: "hi".into(), permissions, preset: preset.map(String::from), workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: None };
        use protocol::RemotePermissions::{Ask, Auto};
        // Nothing said: Ask. Auto while the setting is off: refused, and nothing reaches the app.
        assert!(p.ask(ask(None, None)).await.1.is_none());
        let (ok, err, _) = p.ask(ask(Some(Auto), None)).await;
        assert!(ok.is_none() && err.is_some_and(|e| e.contains("Auto from a phone is off")));
        assert_eq!(*r.host.started_with.lock().unwrap(), vec![(Ask, None)]);
        // On: Auto goes through, with its preset.
        r.store.set_allow_phone_auto(true).unwrap();
        assert!(p.ask(ask(Some(Auto), Some("balanced"))).await.1.is_none());
        assert_eq!(r.host.started_with.lock().unwrap().last(), Some(&(Auto, Some("balanced".to_string()))));
        // A preset that isn't one the window listed is refused, whatever else is allowed.
        let (ok, err, _) = p.ask(ask(Some(Ask), Some("../../etc"))).await;
        assert!(ok.is_none() && err.is_some_and(|e| e.contains("isn't one of your presets")));
        assert_eq!(r.host.started_with.lock().unwrap().len(), 2);
        // Off again: Auto is refused again.
        r.store.set_allow_phone_auto(false).unwrap();
        assert!(p.ask(ask(Some(Auto), None)).await.1.is_some());
    }

    #[tokio::test]
    async fn a_chat_is_put_on_auto_only_when_the_mac_lets_phones_and_on_ask_always() {
        use protocol::RemotePermissions::{Ask, Auto};
        let r = rig();
        r.hub.opened("a", "/p");
        r.hub.controls("a", "ask", Some("balanced"));
        let (_, mut p) = paired(&r).await;
        let set = |permissions| Request::SetPermissions { slot: "a".into(), permissions, when: None };
        let (ok, err, _) = p.ask(set(Auto)).await;
        assert!(ok.is_none() && err.is_some_and(|e| e.contains("Auto from a phone is off")));
        assert!(r.host.switched.lock().unwrap().is_empty(), "nothing reached the app");
        r.store.set_allow_phone_auto(true).unwrap();
        assert!(p.ask(set(Auto)).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["a:auto".to_string()]);
        // Back to Ask, even with the setting off: lowering is always allowed.
        r.hub.controls("a", "auto", Some("balanced"));
        r.store.set_allow_phone_auto(false).unwrap();
        assert!(p.ask(set(Ask)).await.1.is_none());
        assert_eq!(r.host.switched.lock().unwrap().last().map(String::as_str), Some("a:ask"));
        // A chat that isn't open is refused.
        let (_, err, _) = p.ask(Request::SetPermissions { slot: "nope".into(), permissions: Ask, when: None }).await;
        assert!(err.is_some_and(|e| e.contains("isn't open")));
    }

    #[tokio::test]
    async fn a_switch_to_what_a_chat_already_is_does_nothing_so_a_phone_cant_restart_claude_over_and_over() {
        use protocol::RemotePermissions::Ask;
        let r = rig();
        r.hub.opened("a", "/p");
        r.hub.controls("a", "ask", Some("balanced"));
        r.hub.set_presets(vec![preset("balanced"), preset("max")]);
        let (_, mut p) = paired(&r).await;
        for _ in 0..3 {
            assert!(p.ask(Request::SetPermissions { slot: "a".into(), permissions: Ask, when: None }).await.1.is_none());
            assert!(p.ask(Request::SetPreset { slot: "a".into(), preset: "balanced".into(), when: None }).await.1.is_none());
        }
        assert!(r.host.switched.lock().unwrap().is_empty(), "the app was never asked");
        assert!(p.ask(Request::SetPreset { slot: "a".into(), preset: "max".into(), when: None }).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["a:preset:max".to_string()]);
    }

    #[tokio::test]
    async fn a_chat_is_switched_only_while_it_is_doing_nothing() {
        use protocol::RemotePermissions::Ask;
        let r = rig();
        r.hub.set_presets(vec![preset("balanced"), preset("max")]);
        let (_, mut p) = paired(&r).await;
        // Working (Claude was just sent something), asleep, and one that asked a question: each refused, with why.
        r.hub.opened("busy", "/p");
        r.hub.record(&BusEvent { slot: "busy".into(), seq: 1, event: user("go") });
        r.hub.asleep("asleep", "/p", None, None);
        r.hub.opened("asks", "/p");
        r.hub.record(&BusEvent { slot: "asks".into(), seq: 1, event: UiEvent::PermissionRequested { request_id: "q".into(), tool_name: "Bash".into(), input: json!({}) } });
        for (slot, why) in [("busy", "busy"), ("asleep", "Wake it first"), ("asks", "busy")] {
            let (_, err, _) = p.ask(Request::SetPermissions { slot: slot.into(), permissions: Ask, when: None }).await;
            assert!(err.as_deref().is_some_and(|e| e.contains(why)), "{slot}: {err:?}");
            let (_, err, _) = p.ask(Request::SetPreset { slot: slot.into(), preset: "max".into(), when: None }).await;
            assert!(err.as_deref().is_some_and(|e| e.contains(why)), "{slot}: {err:?}");
        }
        assert!(r.host.switched.lock().unwrap().is_empty(), "nothing reached the app");
    }

    #[tokio::test]
    async fn a_busy_chat_s_change_with_when_is_handed_to_the_window_with_every_check_still_made() {
        use protocol::RemotePermissions::{Ask, Auto};
        use protocol::RemoteWhen::{Finished, Now};
        let r = rig();
        r.hub.set_presets(vec![preset("balanced"), preset("max")]);
        r.hub.opened("busy", "/p");
        r.hub.controls("busy", "ask", Some("balanced"));
        r.hub.record(&BusEvent { slot: "busy".into(), seq: 1, event: user("go") });
        let (_, mut p) = paired(&r).await;
        // Auto is still the Mac's to allow: refused, and nothing is held.
        let (_, err, _) = p.ask(Request::SetPermissions { slot: "busy".into(), permissions: Auto, when: Some(Now) }).await;
        assert!(err.is_some_and(|e| e.contains("Auto from a phone is off")));
        // What it already runs changes nothing; a new value is held for the window, when asked.
        assert!(p.ask(Request::SetPermissions { slot: "busy".into(), permissions: Ask, when: Some(Now) }).await.1.is_none());
        assert!(p.ask(Request::SetPreset { slot: "busy".into(), preset: "max".into(), when: Some(Finished) }).await.1.is_none());
        assert!(p.ask(Request::SetWorkflow { slot: "busy".into(), workflow: protocol::RemoteWorkflow::Steps, when: Some(Now) }).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec![r#"busy:queued:finished:{"preset":"max"}"#.to_string(), r#"busy:queued:now:{"workflow":"steps"}"#.to_string()]);
        // Once the window says that is waiting, asking for it again is nothing too: a phone can't keep stopping the chat.
        r.hub.set_pending("busy", Some(protocol::RemotePending { when: Now, text: "Step by step".into(), permissions: None, workflow: Some(protocol::RemoteWorkflow::Steps), preset: None }));
        assert!(p.ask(Request::SetWorkflow { slot: "busy".into(), workflow: protocol::RemoteWorkflow::Steps, when: Some(Now) }).await.1.is_none());
        assert_eq!(r.host.switched.lock().unwrap().len(), 2);
        // Asking for what it runs now, over a different waiting value, is passed on: the window drops that change.
        assert!(p.ask(Request::SetWorkflow { slot: "busy".into(), workflow: protocol::RemoteWorkflow::Chat, when: Some(Now) }).await.1.is_none());
        assert_eq!(r.host.switched.lock().unwrap().len(), 3);
    }

    #[tokio::test]
    async fn a_busy_chat_s_change_is_still_refused_over_background_tasks_and_a_provider_change_must_be_well_formed() {
        use protocol::RemoteWhen::Now;
        let r = rig();
        r.hub.opened("busy", "/p");
        r.hub.record(&BusEvent { slot: "busy".into(), seq: 1, event: user("go") });
        let (_, mut p) = paired(&r).await;
        for change in [json!({ "shell": "rm" }), json!({ "model": 3 }), json!({ "provider": null }), json!({ "model": "x\u{7}" })] {
            let (_, err, _) = p.ask(Request::ConversationSettings { slot: "busy".into(), change: Some(change.clone()), when: Some(Now) }).await;
            assert!(err.is_some(), "{change}");
        }
        assert!(r.host.switched.lock().unwrap().is_empty());
        r.hub.record(&BusEvent { slot: "busy".into(), seq: 2, event: UiEvent::BackgroundTasks { tasks: vec![crate::ui_event::BackgroundTask { id: "b".into(), task_type: "local_bash".into(), description: "npm run dev".into() }] } });
        let (_, err, _) = p.ask(Request::SetPermissions { slot: "busy".into(), permissions: protocol::RemotePermissions::Ask, when: Some(Now) }).await;
        assert!(err.is_some_and(|e| e.contains("background")));
    }

    #[tokio::test]
    async fn a_preset_is_taken_only_if_the_window_listed_it() {
        let r = rig();
        r.hub.opened("a", "/p");
        r.hub.set_presets(vec![preset("balanced")]);
        let (_, mut p) = paired(&r).await;
        let (_, err, _) = p.ask(Request::SetPreset { slot: "a".into(), preset: "made-up".into(), when: None }).await;
        assert!(err.is_some_and(|e| e.contains("isn't one of your presets")));
        assert!(r.host.switched.lock().unwrap().is_empty());
    }

    fn account(id: &str, name: &str) -> protocol::RemoteAccount {
        protocol::RemoteAccount { id: id.into(), name: name.into() }
    }

    #[tokio::test]
    async fn a_phone_is_told_which_accounts_there_are_and_which_one_each_chat_runs_on() {
        let r = rig();
        r.hub.set_accounts(vec![account("work", "Work"), account("work", "Again"), account("", "Nameless")]);
        r.hub.opened("a", "/p");
        r.hub.set_account_of("a", Some("work"));
        let (_, mut p) = paired(&r).await;
        let (ok, _, _) = p.ask(Request::Controls).await;
        // An id twice, or none, is kept out.
        assert_eq!(ok.unwrap()["accounts"], json!([{"id": "work", "name": "Work"}]));
        assert_eq!(r.hub.chat("a").unwrap().account.as_deref(), Some("work"));
        // A chat that isn't listed never appears from this.
        r.hub.set_account_of("nope", Some("work"));
        assert!(r.hub.chat("nope").is_none());
    }

    #[tokio::test]
    async fn a_chat_starts_on_an_account_only_if_the_window_listed_it_and_it_runs_on_claude_code() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        r.hub.set_accounts(vec![account("work", "Work")]);
        r.hub.set_providers(vec![provider("claude", "Claude", true, true), provider("gateway:ollama", "Ollama", false, false)]);
        let (_, mut p) = paired(&r).await;
        let ask = |provider: Option<&str>, account: Option<&str>| Request::NewChat { project: "/Users/me/app".into(), text: "hi".into(), permissions: None, preset: None, workflow: None, provider: provider.map(String::from), images: None, model: None, effort: None, account: account.map(String::from), start_id: None };
        // An id the phone made up (the Mac would look it up as a folder), or an account on another provider: refused, nothing reaches the app.
        for made_up in ["other", "", "../work", "work "] {
            let (ok, err, _) = p.ask(ask(None, Some(made_up))).await;
            assert!(ok.is_none() && err.is_some_and(|e| e.contains("isn't one of your accounts")), "{made_up:?}");
        }
        let (_, err, _) = p.ask(ask(Some("gateway:ollama"), Some("work"))).await;
        assert!(err.is_some_and(|e| e.contains("for a chat on Claude Code")));
        assert!(r.host.started.lock().unwrap().is_empty());
        // One that was listed starts there; the default login is no account.
        assert!(p.ask(ask(Some("claude"), Some("work"))).await.1.is_none());
        assert!(p.ask(ask(None, None)).await.1.is_none());
        let accounts: Vec<Option<String>> = r.host.started_model.lock().unwrap().iter().map(|m| m.account.clone()).collect();
        assert_eq!(accounts, vec![Some("work".to_string()), None]);
    }

    #[tokio::test]
    async fn a_phone_says_continue_to_a_chat_paused_after_its_automatic_turns() {
        let r = rig();
        r.hub.opened("lead", "/p");
        let (_, mut p) = paired(&r).await;
        let (_, err, _) = p.ask(Request::ContinueAutoTurns { slot: "nowhere".into() }).await;
        assert!(err.is_some_and(|e| e.contains("isn't open")));
        assert!(p.ask(Request::ContinueAutoTurns { slot: "lead".into() }).await.1.is_none());
        assert_eq!(std::mem::take(&mut *r.host.switched.lock().unwrap()), vec!["lead:continue".to_string()]);
    }

    #[tokio::test]
    async fn a_chat_moves_to_an_account_only_when_it_is_idle_on_claude_and_the_account_was_listed() {
        let r = rig();
        r.hub.set_accounts(vec![account("work", "Work")]);
        r.hub.opened("idle", "/p");
        r.hub.opened("busy", "/p");
        r.hub.record(&BusEvent { slot: "busy".into(), seq: 1, event: user("go") });
        r.hub.opened("local", "/p");
        r.hub.set_provider("local", Some("Ollama"));
        r.hub.opened("dev-server", "/p");
        r.hub.record(&BusEvent { slot: "dev-server".into(), seq: 1, event: UiEvent::BackgroundTasks { tasks: vec![crate::ui_event::BackgroundTask { id: "b".into(), task_type: "local_bash".into(), description: "npm run dev".into() }] } });
        r.hub.opened("on-work", "/p");
        r.hub.set_account_of("on-work", Some("work"));
        let (_, mut p) = paired(&r).await;
        let set = |slot: &str, account: Option<&str>| Request::SetAccount { slot: slot.into(), account: account.map(String::from) };
        let (_, err, _) = p.ask(set("idle", Some("made-up"))).await;
        assert!(err.is_some_and(|e| e.contains("isn't one of your accounts")));
        let (_, err, _) = p.ask(set("busy", Some("work"))).await;
        assert!(err.is_some_and(|e| e.contains("busy")));
        let (_, err, _) = p.ask(set("local", Some("work"))).await;
        assert!(err.is_some_and(|e| e.contains("Ollama has no Claude account")));
        let (_, err, _) = p.ask(set("dev-server", Some("work"))).await;
        assert!(err.is_some_and(|e| e.contains("background tasks")));
        let (_, err, _) = p.ask(set("nowhere", Some("work"))).await;
        assert!(err.is_some_and(|e| e.contains("isn't open")));
        // A thread goes where its coordinator goes, and is never moved by itself.
        r.hub.opened("thread", "/p");
        r.hub.teamed("thread", Some("leads"), None, None);
        let (_, err, _) = p.ask(set("thread", Some("work"))).await;
        assert!(err.is_some_and(|e| e.contains("coordinator's account")));
        assert!(r.host.switched.lock().unwrap().is_empty(), "nothing reached the app");
        // Under a coordinator on another provider a Claude thread has no account to follow: it is moved like any chat.
        r.hub.opened("codex-lead", "/p");
        r.hub.set_provider("codex-lead", Some("Codex"));
        r.hub.opened("its-thread", "/p");
        r.hub.teamed("its-thread", Some("codex-lead"), None, None);
        assert!(p.ask(set("its-thread", Some("work"))).await.1.is_none());
        assert_eq!(std::mem::take(&mut *r.host.switched.lock().unwrap()), vec!["its-thread:account:work".to_string()]);
        // Its coordinator is moved like any chat (the window takes the threads along).
        r.hub.opened("leads", "/p");
        r.hub.flow("leads", "team");
        assert!(p.ask(set("leads", Some("work"))).await.1.is_none());
        assert_eq!(std::mem::take(&mut *r.host.switched.lock().unwrap()), vec!["leads:account:work".to_string()]);
        // A move is asked of the app; what the chat already is isn't (each move restarts claude and makes the other account read it all).
        assert!(p.ask(set("idle", Some("work"))).await.1.is_none());
        assert!(p.ask(set("on-work", Some("work"))).await.1.is_none());
        assert!(p.ask(set("on-work", None)).await.1.is_none());
        assert!(p.ask(set("idle", None)).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["idle:account:work".to_string(), "on-work:account:default".to_string()]);
    }

    #[tokio::test]
    async fn a_phone_may_start_as_many_chats_as_it_asks_for() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let (_, mut p) = paired(&r).await;
        for i in 0..12 {
            assert!(p.ask(Request::NewChat { project: "/Users/me/app".into(), text: format!("chat {i}"), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: None }).await.1.is_none());
        }
        assert_eq!(r.host.started.lock().unwrap().len(), 12);
    }

    /// A chat "a" with something said in it, for the suggestions to go on.
    fn talked(r: &Rig) {
        r.hub.opened("a", "/Users/me/app");
        r.hub.titled("a", "Release 0.1.53");
        r.bus.publish("a", UiEvent::UserText { text: "Cut the release".into(), at: Some(1), sent_by: None, images: 0, record: None });
        r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: "b".into(), text: "Done: tests pass.".into(), at: None });
    }

    const REPLY: &str = r#"[{"kind":"continue","slot":"a","title":"Write the notes","why":"The release is cut.","message":"Write the release notes."},{"kind":"new","project":"site","title":"Fix the footer","why":"It says 2025.","message":"Update the year."}]"#;

    #[tokio::test]
    async fn a_phone_is_given_drafts_made_from_the_chats_for_chats_and_projects_that_exist() {
        let r = rig();
        talked(&r);
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into()), ("/Users/me/site".into(), "site".into())];
        *r.host.replies.lock().unwrap() = vec![Ok(REPLY.into())];
        let (_, mut p) = paired(&r).await;
        let (ok, err, _) = p.ask(Request::Suggest { refresh: false }).await;
        assert!(err.is_none(), "{err:?}");
        let ok = ok.unwrap();
        assert_eq!(ok["items"][0], json!({"id": "s1", "title": "Write the notes", "why": "The release is cut.", "message": "Write the release notes.", "target": {"kind": "continue", "slot": "a"}}));
        assert_eq!(ok["items"][1]["target"], json!({"kind": "new_chat", "project": "/Users/me/site", "project_name": "site"}));
        assert!(ok["generated_at"].as_u64().unwrap() > 0);
        // The model was told about the chat, what was said in it, and the projects by name: and nothing like a path.
        let prompts = r.host.prompts.lock().unwrap();
        assert_eq!(prompts.len(), 1);
        for must in ["id=a", "project=app", "Release 0.1.53", "Cut the release", "Done: tests pass.", "app, site"] {
            assert!(prompts[0].contains(must), "{must}: {}", prompts[0]);
        }
        assert!(!prompts[0].contains("/Users/me"), "no folder paths go to the model");
    }

    /// What Claude is asked for suggestions (Home's and Cruise's) has the endpoints' addresses and keys of each chat hidden, as the
    /// host says them, and is told why while a key can't be read.
    #[tokio::test]
    async fn suggestions_are_asked_of_claude_with_each_chats_endpoint_hidden() {
        let r = rig();
        talked(&r);
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let mut words = crate::endpoints::address_words("https://secret.test:8443", "Secret");
        words.extend(crate::endpoints::Private::key("sk-made-up-0123456789abcdef"));
        r.bus.publish("a", UiEvent::UserText { text: "use https://secret.test:8443 with sk-made-up-0123456789abcdef".into(), at: Some(9), sent_by: None, images: 0, record: None });
        r.host.private_words.lock().unwrap().insert("a".into(), Ok(words));
        let (_, mut p) = paired(&r).await;
        p.ask(Request::Suggest { refresh: false }).await;
        p.ask(Request::Cruise { slot: "a".into(), refresh: false }).await;
        let (home, cruise) = (r.host.prompts.lock().unwrap().clone(), r.host.cruise_prompts.lock().unwrap().clone());
        assert!(home.len() == 1 && cruise.len() == 1);
        for told in home.iter().chain(&cruise) {
            assert!(told.contains("use Secret with (its key)") && !told.contains("secret.test") && !told.contains("sk-made"), "{told}");
        }
        // While a key can't be read, nothing of the chat goes: why does. (Home's call is never made twice in a short while: another
        // rig.)
        let r = rig();
        talked(&r);
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        r.host.private_words.lock().unwrap().insert("a".into(), Err("(withheld: the key of \"Secret\" can't be read right now)".into()));
        let (_, mut p) = paired(&r).await;
        p.ask(Request::Suggest { refresh: false }).await;
        p.ask(Request::Cruise { slot: "a".into(), refresh: false }).await;
        let told = r.host.prompts.lock().unwrap().last().cloned().unwrap();
        let cruised = r.host.cruise_prompts.lock().unwrap().last().cloned().unwrap();
        for told in [told, cruised] {
            assert!(told.contains("(withheld: the key of \"Secret\"") && !told.contains("Cut the release") && !told.contains("use Secret"), "{told}");
        }
    }

    /// What a phone hears, in order, until it has had the answers to all of `ids` (events and chat lists in between are noted).
    async fn heard_until(p: &mut Phone, ids: &[u64]) -> Vec<String> {
        let mut seen = Vec::new();
        let mut left: Vec<u64> = ids.to_vec();
        while !left.is_empty() {
            match p.next().await.expect("something") {
                ServerMessage::Response { id, .. } => {
                    seen.push(format!("answer {id}"));
                    left.retain(|i| *i != id);
                }
                ServerMessage::Event { .. } => seen.push("event".into()),
                _ => {}
            }
        }
        seen
    }

    #[tokio::test]
    async fn a_slow_suggestion_doesnt_stop_that_phone_getting_answers_or_events_meanwhile() {
        let r = rig();
        talked(&r);
        *r.host.suggest_delay.lock().unwrap() = Duration::from_millis(600);
        let (_, mut p) = paired(&r).await;
        assert!(p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await.1.is_none());
        p.send(&ClientMessage::Request { id: 100, request: Request::Suggest { refresh: false } });
        p.send(&ClientMessage::Request { id: 101, request: Request::ListChats });
        tokio::time::sleep(Duration::from_millis(100)).await;
        r.bus.publish("a", user("typed on the Mac while Claude thinks"));
        let order = heard_until(&mut p, &[100, 101]).await;
        let at = |what: &str| order.iter().position(|x| x == what).unwrap_or_else(|| panic!("{what} in {order:?}"));
        assert!(at("answer 101") < at("answer 100"), "a quick request is answered while the slow one waits: {order:?}");
        assert!(at("event") < at("answer 100"), "and the chat's events keep coming: {order:?}");
    }

    #[tokio::test]
    async fn a_chat_that_is_slow_to_open_doesnt_stop_that_phone_either() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        *r.host.new_chat_delay.lock().unwrap() = Duration::from_millis(600);
        let (_, mut p) = paired(&r).await;
        p.send(&ClientMessage::Request { id: 100, request: Request::NewChat { project: "/Users/me/app".into(), text: "Fix it".into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: None } });
        p.send(&ClientMessage::Request { id: 101, request: Request::ListChats });
        let order = heard_until(&mut p, &[100, 101]).await;
        assert_eq!(order, vec!["answer 101".to_string(), "answer 100".to_string()]);
    }

    #[tokio::test]
    async fn a_reviewed_file_slow_to_fetch_doesnt_stop_that_phone_either() {
        let r = rig();
        r.hub.asleep("z", "/p", Some("Review".into()), Some("s".into()));
        r.hub.record(&BusEvent { slot: "z".into(), seq: 1, event: UiEvent::ReviewTarget { pr: Some(512), base: None } });
        *r.host.review_delay.lock().unwrap() = Duration::from_millis(600);
        let (_, mut p) = paired(&r).await;
        p.send(&ClientMessage::Request { id: 100, request: Request::ReviewDiff { slot: "z".into(), path: "src/lib.rs".into() } });
        p.send(&ClientMessage::Request { id: 101, request: Request::ListChats });
        let order = heard_until(&mut p, &[100, 101]).await;
        assert_eq!(order, vec!["answer 101".to_string(), "answer 100".to_string()]);
    }

    #[tokio::test]
    async fn one_phone_cant_have_more_than_a_few_slow_requests_going_at_once_but_a_new_chat_always_goes() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        r.hub.asleep("z", "/p", Some("Review".into()), Some("s".into()));
        r.hub.record(&BusEvent { slot: "z".into(), seq: 1, event: UiEvent::ReviewTarget { pr: Some(512), base: None } });
        *r.host.review_delay.lock().unwrap() = Duration::from_millis(400);
        let (_, mut p) = paired(&r).await;
        for id in 100..106 {
            p.send(&ClientMessage::Request { id, request: Request::ReviewDiff { slot: "z".into(), path: format!("src/{id}.rs") } });
        }
        // A chat started while they are going: it is what the person is waiting on, and it isn't held back by them.
        p.send(&ClientMessage::Request { id: 200, request: Request::NewChat { project: "/Users/me/app".into(), text: "Fix it".into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: None } });
        let (mut ran, mut refused, mut started) = (0, Vec::new(), None);
        while ran + refused.len() < 6 || started.is_none() {
            if let Some(ServerMessage::Response { id, ok, error }) = p.next().await {
                match (id, ok, error) {
                    (200, ok, error) => started = Some((ok, error)),
                    (_, Some(_), _) => ran += 1,
                    (_, _, Some(why)) => refused.push(why),
                    _ => {}
                }
            }
        }
        assert_eq!(ran, SLOW_AT_ONCE);
        assert_eq!(refused.len(), 6 - SLOW_AT_ONCE);
        assert!(refused.iter().all(|e| e.contains("one thing at a time")), "{refused:?}");
        assert_eq!(started, Some((Some(json!({"slot": "s9"})), None)));
    }

    #[tokio::test]
    async fn a_start_the_phone_names_is_made_once_however_often_it_asks() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let (_, mut p) = paired(&r).await;
        let ask = |text: &str, start: Option<&str>| Request::NewChat { project: "/Users/me/app".into(), text: text.into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: start.map(String::from) };
        // Named, it may come with no message: the phone sends the first one itself once the chat is there.
        let (ok, err, _) = p.ask(ask("", Some("start-1"))).await;
        assert_eq!((ok, err), (Some(json!({"slot": "s9"})), None));
        // Asked again (its answer didn't reach the phone, or the phone gave up waiting): the same chat, not a second one.
        let (ok, err, _) = p.ask(ask("", Some("start-1"))).await;
        assert_eq!((ok, err), (Some(json!({"slot": "s9"})), None));
        assert_eq!(r.host.started.lock().unwrap().len(), 1, "made once");
        assert_eq!(r.host.started.lock().unwrap()[0].1, "", "with no message: the phone sends it");
        // Unnamed, a chat still needs its message; a name must be a plain id; photos go with the first message, not with no message.
        assert!(p.ask(ask("", None)).await.1.is_some());
        assert!(p.ask(ask("", Some("../x"))).await.1.is_some());
        let with_photos = Request::NewChat { project: "/Users/me/app".into(), text: "".into(), permissions: None, preset: None, workflow: None, provider: None, images: Some(vec![protocol::RemoteImage { media_type: "image/png".into(), data: "aGk=".into() }]), model: None, effort: None, account: None, start_id: Some("start-p".into()) };
        assert!(p.ask(with_photos).await.1.is_some());
    }

    #[tokio::test]
    async fn a_named_start_whose_link_drops_while_it_is_made_is_still_that_chat_over_the_next_one() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        *r.host.new_chat_delay.lock().unwrap() = Duration::from_millis(300);
        let (key, mut p) = paired(&r).await;
        let ask = || Request::NewChat { project: "/Users/me/app".into(), text: "".into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: Some("start-1".into()) };
        p.send(&ClientMessage::Request { id: 1, request: ask() });
        // The window is making it when the phone's link drops (it went into a pocket, or changed networks).
        while r.host.started.lock().unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        drop(p);
        // Back over a new link, Try again: the chat the window made, not a second (empty) one.
        let mut again = phone(&r.gw, &key, None, PROTOCOL_VERSION).await.unwrap();
        let (ok, err, _) = again.ask(ask()).await;
        assert_eq!((ok, err), (Some(json!({"slot": "s9"})), None));
        assert_eq!(r.host.started.lock().unwrap().len(), 1, "made once");
    }

    #[tokio::test]
    async fn a_first_message_waiting_for_its_agent_neither_holds_the_connection_up_nor_is_lost_with_it() {
        let r = rig();
        talked(&r);
        // The chat's agent is still starting: the message waits for it.
        *r.host.send_delay.lock().unwrap() = Duration::from_millis(400);
        let (key, mut p) = paired(&r).await;
        let send = || Request::Send { slot: "a".into(), text: "Fix it".into(), client_id: "m-1".into(), images: None };
        p.send(&ClientMessage::Request { id: 1, request: send() });
        // Meanwhile the connection answers: the phone's check that the Mac is there doesn't fail and hang up on it.
        let started = std::time::Instant::now();
        assert!(p.ask(Request::ListWaiting).await.1.is_none());
        assert!(started.elapsed() < Duration::from_millis(300), "answered beside the waiting message");
        // The link drops while it waits (the phone hung up anyway, or changed networks).
        drop(p);
        // Sent again over the next link: told it went once it went, and it went once.
        let mut again = phone(&r.gw, &key, None, PROTOCOL_VERSION).await.unwrap();
        let started = std::time::Instant::now();
        assert_eq!(again.ask(send()).await.1, None, "it went");
        assert!(started.elapsed() > Duration::from_millis(100), "told so only once the first had gone");
        assert_eq!(r.host.sent.lock().unwrap().len(), 1, "sent once, not dropped half way nor twice");
    }

    #[tokio::test]
    async fn a_named_start_the_mac_couldnt_make_is_made_when_the_phone_asks_again() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        *r.host.new_chat_refusal.lock().unwrap() = Some("Lantern couldn't look up your projects.".into());
        let (_, mut p) = paired(&r).await;
        let ask = || Request::NewChat { project: "/Users/me/app".into(), text: "".into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: Some("start-1".into()) };
        assert_eq!(p.ask(ask()).await.1.as_deref(), Some("Lantern couldn't look up your projects."));
        // Nothing was made for it: asked again, it is made now.
        assert_eq!(p.ask(ask()).await.0, Some(json!({"slot": "s9"})));
        assert_eq!(r.host.started.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn suggestions_are_kept_and_shared_so_phones_asking_again_cost_nothing() {
        let r = rig();
        talked(&r);
        *r.host.replies.lock().unwrap() = vec![Ok(REPLY.into())];
        let (_, mut one) = paired(&r).await;
        let first = one.ask(Request::Suggest { refresh: false }).await.0;
        let (_, mut two) = paired(&r).await;
        let second = two.ask(Request::Suggest { refresh: false }).await.0;
        assert_eq!(first, second);
        // A refresh straight after is not a new call either.
        assert_eq!(one.ask(Request::Suggest { refresh: true }).await.0, first);
        assert_eq!(r.host.prompts.lock().unwrap().len(), 1);
    }

    const NEXT_STEP: &str = r#"[{"kind":"continue","slot":"a","title":"Write the notes","why":"The release is cut.","message":"Write the release notes."}]"#;

    #[tokio::test]
    async fn cruise_gives_one_chats_next_step_from_its_own_call_and_asks_again_when_the_chat_moves_on() {
        let r = rig();
        talked(&r);
        let (_, mut p) = paired(&r).await;
        // Another chat, or none, isn't Cruise's to answer.
        let (ok, err, _) = p.ask(Request::Cruise { slot: "nobody".into(), refresh: false }).await;
        assert!(ok.is_none() && err.as_deref() == Some("That chat isn't open on your Mac."));
        *r.host.cruise_replies.lock().unwrap() = vec![Ok(NEXT_STEP.into())];
        let first = p.ask(Request::Cruise { slot: "a".into(), refresh: false }).await.0.unwrap();
        assert_eq!(first["items"][0], json!({"id": "c1", "title": "Write the notes", "why": "The release is cut.", "message": "Write the release notes.", "target": {"kind": "continue", "slot": "a"}}));
        {
            let asked = r.host.cruise_prompts.lock().unwrap();
            assert_eq!(asked.len(), 1);
            for must in ["[chat id=a", "Cut the release", "Done: tests pass."] {
                assert!(asked[0].contains(must), "{must}: {}", asked[0]);
            }
            assert!(!asked[0].contains("/Users/me"), "no folder paths go to the model");
        }
        assert!(r.host.prompts.lock().unwrap().is_empty(), "Home's call isn't the one asked");
        // Asking again with the chat as it was costs nothing; a refresh and a new turn each ask.
        assert_eq!(p.ask(Request::Cruise { slot: "a".into(), refresh: false }).await.0.unwrap(), first);
        assert_eq!(r.host.cruise_prompts.lock().unwrap().len(), 1);
        p.ask(Request::Cruise { slot: "a".into(), refresh: true }).await;
        assert_eq!(r.host.cruise_prompts.lock().unwrap().len(), 2);
        r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: "c".into(), text: "Notes written.".into(), at: None });
        p.ask(Request::Cruise { slot: "a".into(), refresh: false }).await;
        assert_eq!(r.host.cruise_prompts.lock().unwrap().len(), 3, "a turn ended, so the kept step is for what was done");
    }

    #[tokio::test]
    async fn a_model_that_fails_is_said_to_the_phone_in_its_words_and_garbage_gives_no_drafts() {
        let r = rig();
        talked(&r);
        *r.host.replies.lock().unwrap() = vec![Err("Claude didn't answer in time.".into())];
        let (_, mut p) = paired(&r).await;
        let (ok, err, _) = p.ask(Request::Suggest { refresh: false }).await;
        assert!(ok.is_none() && err.as_deref() == Some("Claude didn't answer in time."));
        let r2 = rig();
        talked(&r2);
        *r2.host.replies.lock().unwrap() = vec![Ok("I think you should rm -rf everything".into())];
        let (_, mut q) = paired(&r2).await;
        assert_eq!(q.ask(Request::Suggest { refresh: false }).await.0.unwrap()["items"], json!([]));
    }

    #[tokio::test]
    async fn the_chat_list_is_sent_again_when_it_changes() {
        let r = rig();
        let (_, mut p) = paired(&r).await;
        let Some(ServerMessage::Chats { chats }) = p.next().await else { panic!() };
        assert!(chats.is_empty());
        r.hub.opened("a", "/p/lantern");
        let chats = loop {
            if let Some(ServerMessage::Chats { chats }) = p.next().await {
                break chats;
            }
        };
        assert_eq!((chats.len(), chats[0].project.as_deref()), (1, Some("lantern")));
    }

    /// The next chat list the phone is sent.
    async fn next_chats(p: &mut Phone) -> Vec<RemoteChat> {
        loop {
            if let Some(ServerMessage::Chats { chats }) = p.next().await {
                return chats;
            }
        }
    }

    #[tokio::test]
    async fn the_chat_list_is_sent_again_when_only_a_threads_progress_changes_such_as_its_park_ending() {
        let r = rig();
        r.hub.opened("lead", "/p");
        r.hub.opened("w1", "/p-wt/w1");
        r.hub.teamed("w1", Some("lead"), Some("Builder"), Some("/p"));
        let todo = |s: &str, c: &str| crate::ui_event::Todo { content: c.into(), status: s.into(), active_form: c.into() };
        let job = crate::ui_event::BackgroundTask { id: "b".into(), task_type: "local_bash".into(), description: "npm run dev".into() };
        let ev = |seq: u64, event: UiEvent| BusEvent { slot: "w1".into(), seq, event };
        r.hub.record(&ev(1, UiEvent::Todos { parent: None, items: vec![todo("in_progress", "Card")] }));
        r.hub.record(&ev(2, UiEvent::BackgroundTasks { tasks: vec![job] }));
        r.hub.record(&ev(3, UiEvent::ThreadParked { parked: true }));
        let (_, mut p) = paired(&r).await;
        let parked = |chats: &[RemoteChat]| chats.iter().find(|c| c.slot == "w1").and_then(|c| c.progress.as_ref()).map(|p| p.parked);
        assert_eq!(parked(&next_chats(&mut p).await), Some(true));
        // The cap runs out: nothing else about the row changed (no new preview, status or title), and the phone still hears of it.
        r.hub.record(&ev(4, UiEvent::ThreadParked { parked: false }));
        let next = tokio::time::timeout(Duration::from_secs(5), next_chats(&mut p)).await.expect("the phone is told the park ended");
        assert_eq!(parked(&next), Some(false));
    }

    #[tokio::test]
    async fn the_chat_list_is_sent_again_when_only_what_the_window_says_of_a_thread_changes() {
        let r = rig();
        r.hub.opened("lead", "/p");
        r.hub.opened("w1", "/p-wt/w1");
        let told = |resolved: bool, answers_approvals: bool| {
            let thread = crate::remote::hub::Told { lead: Some("lead".into()), resolved, ..Default::default() };
            let lead = crate::remote::hub::Told { coordinator: true, answers_approvals, ..Default::default() };
            r.hub.window_said(HashMap::from([("w1".to_string(), thread), ("lead".to_string(), lead)]));
        };
        told(false, false);
        let (_, mut p) = paired(&r).await;
        let resolved = |chats: &[RemoteChat]| chats.iter().any(|c| c.slot == "w1" && c.resolved);
        let answers = |chats: &[RemoteChat]| chats.iter().any(|c| c.slot == "lead" && c.answers_approvals);
        assert!(!resolved(&next_chats(&mut p).await));
        // Nothing else about either row changed: a quiet Mac would otherwise never tell the phone.
        told(true, false);
        let next = tokio::time::timeout(Duration::from_secs(5), next_chats(&mut p)).await.expect("the phone is told the thread was resolved");
        assert!(resolved(&next));
        told(true, true);
        let next = tokio::time::timeout(Duration::from_secs(5), next_chats(&mut p)).await.expect("the phone is told of the approvals switch");
        assert!(answers(&next));
    }

    #[tokio::test]
    async fn the_chat_list_is_sent_again_when_a_chats_mode_or_preset_changes() {
        let r = rig();
        r.hub.opened("a", "/p/lantern");
        r.hub.controls("a", "ask", Some("balanced"));
        let (_, mut p) = paired(&r).await;
        let first = next_chats(&mut p).await;
        assert_eq!((first[0].permissions, first[0].preset.as_deref()), (Some(protocol::RemotePermissions::Ask), Some("balanced")));
        r.hub.controls("a", "auto", Some("balanced"));
        let again = next_chats(&mut p).await;
        assert_eq!(again[0].permissions, Some(protocol::RemotePermissions::Auto));
        r.hub.controls("a", "auto", Some("max"));
        let again = next_chats(&mut p).await;
        assert_eq!(again[0].preset.as_deref(), Some("max"));
        r.hub.colored("a", Some("#0f8a7e"));
        let again = next_chats(&mut p).await;
        assert_eq!(again[0].project_color.as_deref(), Some("#0f8a7e"), "a project's colour changing is shown too");
        // What the chat is doing is the row's preview line, and a change in it is sent too.
        r.bus.publish("a", UiEvent::ToolStarted { parent: None, tool_use_id: "t1".into(), name: "Bash".into(), summary: "npm test".into() });
        let again = next_chats(&mut p).await;
        assert_eq!(again[0].preview.as_deref(), Some("Bash npm test"));
        // Only the account changing is sent too: a phone that moved the chat waits for exactly this to stop saying "Switching…".
        r.hub.set_accounts(vec![account("work", "Work")]);
        r.hub.set_account_of("a", Some("work"));
        let again = next_chats(&mut p).await;
        assert_eq!(again[0].account.as_deref(), Some("work"));
        r.hub.set_account_of("a", None);
        let again = next_chats(&mut p).await;
        assert_eq!(again[0].account, None);
    }

    /// A phone's side over a real transport link (the Wi-Fi one), as `phone` does over memory.
    async fn phone_over(mut mine: Link, key: &Keypair, secret: [u8; 32]) -> Result<Phone, String> {
        mine.to_peer.send(vec![secure::PAIR]).await.map_err(|e| e.to_string())?;
        let mut hs = Handshake::pair_initiator(key, &secret)?;
        mine.to_peer.send(hs.write()?).await.map_err(|e| e.to_string())?;
        hs.read(&mine.from_peer.recv().await.ok_or("closed")?)?;
        mine.to_peer.send(hs.write()?).await.map_err(|e| e.to_string())?;
        let (_, channel) = hs.finish()?;
        let mut p = Phone { link: mine, channel, next: 0, hosts: Vec::new(), anywhere: None };
        p.send(&ClientMessage::Hello { protocol: PROTOCOL_VERSION, app_version: "1.0".into(), device_name: "Wi-Fi phone".into(), features: vec![] });
        matches!(p.next().await, Some(ServerMessage::Welcome { .. })).then_some(p).ok_or("no welcome".into())
    }

    #[tokio::test]
    async fn end_to_end_over_the_wifi_transport_a_phone_pairs_follows_a_chat_and_answers_a_prompt() {
        let r = rig();
        r.hub.opened("a", "/p");
        let door = r.gw.clone();
        let (listener, port) = crate::remote::transport::serve_lan(0, move |link| door.accept(link)).await.unwrap();
        let link = crate::remote::transport::connect_lan(&format!("127.0.0.1:{port}")).await.unwrap();
        let mut p = phone_over(link, &generate_keypair().unwrap(), offer_secret(&r.store)).await.unwrap();
        p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        *r.host.pending.lock().unwrap() = vec![Pending { request_id: "p1".into(), tool_name: "Bash".into(), input: json!({"command": "npm test"}), at: 1 }];
        r.bus.publish("a", UiEvent::PermissionRequested { request_id: "p1".into(), tool_name: "Bash".into(), input: json!({"command": "npm test"}) });
        loop {
            if let Some(ServerMessage::Event { event: RemoteEvent::PermissionRequested { request_id, .. }, .. }) = p.next().await {
                assert_eq!(request_id, "p1");
                break;
            }
        }
        let (_, err, _) = p.ask(Request::Answer { slot: "a".into(), request_id: "p1".into(), allow: true, message: None, answers: None }).await;
        assert!(err.is_none());
        assert_eq!(r.host.answered.lock().unwrap()[0].0, "p1");
        listener.abort();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_phone_too_slow_to_read_is_dropped_and_catches_up_when_it_comes_back() {
        let r = rig();
        r.hub.opened("a", "/p");
        let (key, mut p) = paired(&r).await;
        p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        // It stops reading while far more than its outbox holds goes out, and the gateway gets to all of it.
        for i in 0..crate::remote::transport::OUTBOX * 2 {
            r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: format!("b{i}"), text: "x".into(), at: None });
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        let mut seen = 0u64;
        while let Some(m) = p.next().await {
            if let ServerMessage::Event { seq, .. } = m {
                seen = seq;
            }
        }
        assert!(seen < (crate::remote::transport::OUTBOX * 2) as u64, "it was dropped before it had everything");
        let mut p = phone(&r.gw, &key, None, PROTOCOL_VERSION).await.unwrap();
        let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after: seen, epoch: EPOCH }).await;
        let last = before.iter().filter_map(|m| if let ServerMessage::Event { seq, .. } = m { Some(*seq) } else { None }).max();
        assert_eq!(last, Some((crate::remote::transport::OUTBOX * 2) as u64), "and has everything after coming back");
    }

    #[tokio::test]
    async fn returning_to_a_chat_can_catch_up_more_events_than_the_outbox_holds() {
        let r = rig();
        r.hub.opened("a", "/p");
        let (_, mut p) = paired(&r).await;
        r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: "first".into(), text: "first".into(), at: None });
        let after = r.bus.last_seq("a");
        for i in 0..crate::remote::transport::OUTBOX * 2 {
            r.bus.publish("a", UiEvent::AssistantText { parent: None, block_id: format!("b{i}"), text: "x".into(), at: None });
        }
        let (_, error, before) = p.ask(Request::Subscribe { slot: "a".into(), after, epoch: EPOCH }).await;
        assert!(error.is_none());
        let received = before.iter().filter(|m| matches!(m, ServerMessage::Event { .. })).count();
        assert_eq!(received, crate::remote::transport::OUTBOX * 2);
    }

    #[tokio::test]
    async fn once_remote_control_is_off_nothing_listens_and_every_phone_is_gone() {
        let r = rig();
        let remote = crate::remote::Remote::default();
        let door = r.gw.clone();
        let (listener, port) = crate::remote::transport::serve_lan(0, move |link| door.accept(link)).await.unwrap();
        remote.set_running(crate::remote::Running { gateway: r.gw.clone(), listener, bonjour: None, notifier: None, pusher: None });
        let (_, mut p) = paired(&r).await;
        assert!(remote.is_running());
        remote.stop();
        while p.next().await.is_some() {}
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_err(), "the port is closed");
        assert!(!remote.is_running());
    }

    #[tokio::test]
    async fn turning_remote_control_off_mid_handshake_keeps_that_phone_out() {
        let r = rig();
        let key = generate_keypair().unwrap();
        let secret = offer_secret(&r.store);
        let (mut mine, theirs) = link_pair();
        r.gw.accept(theirs);
        mine.to_peer.send(vec![secure::PAIR]).await.unwrap();
        let mut hs = Handshake::pair_initiator(&key, &secret).unwrap();
        mine.to_peer.send(hs.write().unwrap()).await.unwrap();
        hs.read(&mine.from_peer.recv().await.unwrap()).unwrap();
        // Turned off now, with the phone halfway in.
        r.gw.disconnect_all();
        mine.to_peer.send(hs.write().unwrap()).await.unwrap();
        let (_, channel) = hs.finish().unwrap();
        let mut p = Phone { link: mine, channel, next: 0, hosts: Vec::new(), anywhere: None };
        p.send(&ClientMessage::Hello { protocol: PROTOCOL_VERSION, app_version: "1".into(), device_name: "Late".into(), features: vec![] });
        assert!(matches!(p.next().await, Some(ServerMessage::Welcome { .. })));
        assert!(p.next().await.is_none(), "closed instead of let in");
        assert!(r.gw.connected().is_empty());
        let (mut another, theirs) = link_pair();
        r.gw.accept(theirs);
        assert!(another.from_peer.recv().await.is_none(), "and nothing new is taken");
    }

    #[tokio::test]
    async fn numbers_from_before_lantern_restarted_start_the_chat_over_and_live_events_still_come() {
        let r = rig();
        r.hub.opened("a", "/p");
        r.bus.publish("a", user("hi"));
        let (_, mut p) = paired(&r).await;
        for (after, epoch, why) in [(500, EPOCH, "a number Lantern hasn't reached"), (1, EPOCH + 1, "another run's number")] {
            let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after, epoch }).await;
            assert!(before.iter().any(|m| matches!(m, ServerMessage::Reset { .. })), "{why}: a reset");
        }
        r.bus.publish("a", UiEvent::Thinking { parent: None });
        loop {
            if let Some(ServerMessage::Event { seq, event: RemoteEvent::Thinking, .. }) = p.next().await {
                assert_eq!(seq, 2);
                break;
            }
        }
    }

    #[tokio::test]
    async fn a_reset_says_how_many_earlier_turns_it_left_out_and_they_come_when_asked() {
        let r = rig();
        r.hub.opened("a", "/p");
        *r.host.history.lock().unwrap() = vec![user("last turn")];
        let (_, mut p) = paired(&r).await;
        let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert!(before.iter().any(|m| matches!(m, ServerMessage::Reset { hidden: 0, .. })));
        let (ok, err, _) = p.ask(Request::Earlier { slot: "a".into(), hidden: 3 }).await;
        assert!(err.is_none());
        let page: protocol::EarlierPage = serde_json::from_value(ok.unwrap()).unwrap();
        assert_eq!(page.events.len(), 1);
    }

    #[tokio::test]
    async fn a_reset_still_carries_a_prompt_that_is_waiting_when_a_message_came_after_it() {
        let r = rig();
        r.hub.opened("a", "/p");
        r.bus.publish("a", user("push the branch"));
        r.bus.publish("a", UiEvent::PermissionRequested { request_id: "ap1".into(), tool_name: "Approval".into(), input: json!({"action": "Push"}) });
        *r.host.pending.lock().unwrap() = vec![Pending { request_id: "ap1".into(), tool_name: "Approval".into(), input: json!({"action": "Push"}), at: 1 }];
        // The user types while it waits: the live turn the reset replays now starts after the prompt.
        r.bus.publish("a", user("and tell me when it is done"));
        let (_, mut p) = paired(&r).await;
        let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        let asked = before.iter().any(|m| matches!(m, ServerMessage::Reset { events, .. } if events.iter().any(|e| matches!(e, RemoteEvent::PermissionRequested { request_id, .. } if request_id == "ap1"))));
        assert!(asked, "the chat shows what Home shows");
    }

    #[tokio::test]
    async fn a_chat_opened_before_its_session_is_known_gets_its_history_once_it_is() {
        let r = rig();
        r.hub.opened("a", "/p");
        let (_, mut p) = paired(&r).await;
        // The phone opens a chat restored from History before the window has said which session it is: nothing to show yet.
        let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert!(before.iter().any(|m| matches!(m, ServerMessage::Reset { events, .. } if events.is_empty())));
        *r.host.history.lock().unwrap() = vec![user("last turn")];
        r.hub.session("a", "abc-123");
        let heard = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if let ServerMessage::Reset { events, .. } = p.next().await.expect("something") {
                    break events;
                }
            }
        })
        .await
        .expect("a reset with the history in it");
        assert_eq!(heard.len(), 1);
    }

    #[tokio::test]
    async fn a_chat_a_phone_follows_is_watched_until_it_unfollows_or_goes_and_opening_it_is_told() {
        let r = rig();
        r.hub.opened("a", "/p");
        let opened: Arc<Mutex<Vec<String>>> = Arc::default();
        let o = opened.clone();
        r.gw.on_open(Arc::new(move |slot| o.lock().unwrap().push(slot.to_string())));
        let (_, mut p) = paired(&r).await;
        assert!(!r.gw.watched("a"));
        p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert!(r.gw.watched("a"));
        assert_eq!(*opened.lock().unwrap(), vec!["a".to_string()]);
        // A second phone following it too: it is watched until both let go.
        let (_, mut q) = paired(&r).await;
        q.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        p.ask(Request::Unsubscribe { slot: "a".into() }).await;
        assert!(r.gw.watched("a"), "the other phone still follows it");
        drop(q);
        let started = std::time::Instant::now();
        while r.gw.watched("a") && started.elapsed() < Duration::from_secs(2) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(!r.gw.watched("a"), "a phone that goes follows nothing");
        p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
        assert_eq!(opened.lock().unwrap().len(), 3, "opening again is told again");
    }

    fn said(text: &str, at: Option<u64>) -> RemoteEvent {
        RemoteEvent::UserText { text: text.into(), at, sent_by: None, images: None, record: None }
    }

    #[test]
    fn a_catch_up_in_the_middle_of_a_turn_shows_its_message_once() {
        let reply = |t: &str| RemoteEvent::AssistantText { block_id: t.into(), text: t.into(), at: None };
        // The transcript already has the turn's message (a moment after the hub's copy) and part of its reply.
        let history = vec![said("earlier", Some(100)), reply("old"), said("go", Some(2_001)), reply("partial")];
        let live = vec![said("go", Some(2_000)), RemoteEvent::Thinking, reply("so far")];
        let merged = merge_current_turn(history, live.clone());
        assert_eq!(merged.iter().filter(|e| matches!(e, RemoteEvent::UserText { text, .. } if text == "go")).count(), 1);
        assert_eq!(merged, vec![said("earlier", Some(100)), reply("old"), said("go", Some(2_000)), RemoteEvent::Thinking, reply("so far")]);
        // The transcript doesn't have the message yet: nothing is cut.
        let behind = merge_current_turn(vec![said("earlier", Some(100)), reply("old")], live.clone());
        assert_eq!(behind.len(), 5);
    }

    #[test]
    fn an_earlier_turn_with_the_same_words_is_not_taken_for_the_current_one() {
        // "Next" answered the last page a minute ago and answers this one now.
        let history = vec![said("Next", Some(1_000)), RemoteEvent::Thinking];
        let live = vec![said("Next", Some(61_000)), RemoteEvent::Thinking];
        let merged = merge_current_turn(history, live);
        assert_eq!(merged.iter().filter(|e| matches!(e, RemoteEvent::UserText { .. })).count(), 2);
    }

    #[test]
    fn a_live_turn_that_lost_its_start_is_added_as_it_is() {
        let merged = merge_current_turn(vec![said("x", Some(1))], vec![RemoteEvent::Thinking]);
        assert_eq!(merged, vec![said("x", Some(1)), RemoteEvent::Thinking]);
    }

    #[test]
    fn a_live_turn_that_lost_its_start_is_cut_at_the_message_it_still_holds() {
        // The hub let "one" go: what it has begins inside the reply, and "two" must not show twice.
        let piece = |t: &str| RemoteEvent::TextDelta { block_id: "m:0".into(), text: t.into() };
        let history = vec![said("one", Some(1_000)), said("two", Some(2_000))];
        let merged = merge_current_turn(history, vec![piece("He"), said("two", Some(2_000)), piece("llo")]);
        assert_eq!(merged, vec![said("one", Some(1_000)), piece("He"), said("two", Some(2_000)), piece("llo")]);
    }

    /// A phone that opens the chat (or starts over) while a reply streams, after more was sent, gets the reply from where it
    /// began, above what was sent: the saved chat has no words of it until it is whole.
    #[tokio::test]
    async fn a_reset_mid_reply_keeps_the_reply_where_it_began() {
        let sent = |text: &str, at: u64| UiEvent::UserText { text: text.into(), at: Some(at), sent_by: None, images: 0, record: None };
        let piece = |block: &str, t: &str| UiEvent::TextDelta { parent: None, block_id: block.into(), text: t.into() };
        let end = || UiEvent::TurnDone { at: None, is_error: true, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None };
        let shown = |events: Vec<UiEvent>, saved: Vec<UiEvent>| async move {
            let r = rig();
            r.hub.opened("a", "/p/lantern");
            for e in events {
                r.bus.publish("a", e);
            }
            *r.host.history.lock().unwrap() = saved;
            let (_, mut p) = paired(&r).await;
            let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after: 0, epoch: EPOCH }).await;
            before
                .into_iter()
                .filter_map(|m| if let ServerMessage::Reset { events, .. } = m { Some(events) } else { None })
                .flatten()
                .filter_map(|e| match e {
                    RemoteEvent::UserText { text, .. } => Some(text),
                    RemoteEvent::TextDelta { text, .. } => Some(text),
                    _ => None,
                })
                .collect::<Vec<_>>()
        };
        let saved = vec![sent("one", 1_000), sent("two", 2_000), sent("three", 3_000)];
        // Two messages sent while one reply streams.
        let events = vec![sent("one", 1_000), piece("m:0", "He"), sent("two", 2_000), piece("m:0", "ll"), sent("three", 3_000), piece("m:0", "o")];
        assert_eq!(shown(events, saved).await, ["one", "He", "two", "ll", "three", "o"]);
        // A reply cut off by its turn's end never comes whole, and does not hold a later turn's reset back.
        let events = vec![sent("one", 1_000), piece("m:0", "He"), end(), sent("two", 2_000), piece("m:1", "Yes")];
        assert_eq!(shown(events, vec![sent("one", 1_000), sent("two", 2_000)]).await, ["one", "two", "Yes"]);
    }

    /// The rows a phone makes of what it is sent, as LanternSync's reducer does: a row stays where its first event put it,
    /// pieces add to it, and the whole text takes their place. Each row: what it is, its words, and whether they are whole.
    #[derive(Default)]
    struct Shown(Vec<(String, String, bool)>);

    impl Shown {
        fn row(&mut self, key: String, words: &str, whole: bool) -> (&mut (String, String, bool), bool) {
            let found = self.0.iter().position(|r| r.0 == key);
            if found.is_none() {
                self.0.push((key.clone(), words.into(), whole));
            }
            let i = found.unwrap_or(self.0.len() - 1);
            (&mut self.0[i], found.is_some())
        }

        fn take(&mut self, event: &RemoteEvent) {
            match event {
                RemoteEvent::UserText { text, at, .. } => drop(self.row(format!("you {at:?}"), text, true)),
                RemoteEvent::TextDelta { block_id, text } => {
                    let (row, had) = self.row(format!("reply {block_id}"), text, false);
                    if had && !row.2 {
                        row.1.push_str(text);
                    }
                }
                RemoteEvent::AssistantText { block_id, text, .. } => {
                    let (row, _) = self.row(format!("reply {block_id}"), text, true);
                    (row.1, row.2) = (text.clone(), true);
                }
                RemoteEvent::ToolStarted { tool_use_id, name, .. } => drop(self.row(format!("step {tool_use_id}"), name, true)),
                RemoteEvent::TurnDone { .. } => self.0.push(("end".into(), "·".into(), true)),
                _ => {}
            }
        }

        fn words(&self) -> Vec<String> {
            self.0.iter().map(|r| r.1.clone()).collect()
        }
    }

    /// The chat as saved after `events`, as the phone's history is read from it.
    fn saved(events: &[UiEvent]) -> Vec<UiEvent> {
        let store = crate::conversations::Store::load(None);
        store.attach("a", crate::conversations::Conversation { id: "aaaa-bbbb".into(), native_id: "aaaa-bbbb".into(), model: None, effort: None, folder: "/p".into(), provider: crate::provider::ProviderId::Claude, endpoint: None, picked: false, ran_on: vec![], past_ids: vec![], afresh: false, handoff: None, auto: Default::default(), updated_ms: 0, events: vec![] });
        for e in events {
            store.observe("a", &mut e.clone());
        }
        store.events_of_slot("a").expect("attached")
    }

    fn take_all(shown: &mut Shown, events: &[UiEvent]) {
        events.iter().filter_map(protocol::to_remote).for_each(|e| shown.take(&e));
    }

    /// A phone that has `had` of the chat (its first `after` events) asks at the point where `sent` of them have happened,
    /// then hears the rest live.
    async fn joining(events: &[UiEvent], after: usize, sent: usize) -> Vec<String> {
        let r = rig();
        r.hub.opened("a", "/p/lantern");
        for e in &events[..sent] {
            r.bus.publish("a", e.clone());
        }
        *r.host.history.lock().unwrap() = saved(&events[..sent]);
        let mut shown = Shown::default();
        take_all(&mut shown, &events[..after]);
        let (_, mut p) = paired(&r).await;
        let (_, _, before) = p.ask(Request::Subscribe { slot: "a".into(), after: after as u64, epoch: EPOCH }).await;
        for message in before {
            match message {
                ServerMessage::Reset { page, events, .. } => {
                    if page == 0 {
                        shown = Shown::default();
                    }
                    events.iter().for_each(|e| shown.take(e));
                }
                ServerMessage::Event { event, .. } => shown.take(&event),
                _ => {}
            }
        }
        take_all(&mut shown, &events[sent..]);
        shown.words()
    }

    /// Every way a phone comes to hold a chat shows what was sent while a reply streamed in the same place: followed live,
    /// caught up from any point, started over at any point, and opened again from the saved chat.
    #[tokio::test]
    async fn every_path_to_a_chat_keeps_the_same_order() {
        let you = |text: &str, at: u64| UiEvent::UserText { text: text.into(), at: Some(at), sent_by: None, images: 0, record: None };
        let piece = |block: &str, t: &str| UiEvent::TextDelta { parent: None, block_id: block.into(), text: t.into() };
        let whole = |block: &str, t: &str| UiEvent::AssistantText { parent: None, block_id: block.into(), text: t.into(), at: None };
        let step = || UiEvent::ToolStarted { parent: None, tool_use_id: "t".into(), name: "Run".into(), summary: "cargo test".into() };
        let stepped = || UiEvent::ToolFinished { parent: None, tool_use_id: "t".into(), is_error: false, output: "ok".into() };
        let end = || UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None };
        let died = || UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() };

        // Each: its events, what every path shows, and the words of a reply that never came whole (the saved chat has none).
        type Scenario = (&'static str, Vec<UiEvent>, &'static [&'static str], &'static [&'static str]);
        let scenarios: Vec<Scenario> = vec![
            ("one message mid-reply", vec![you("one", 1_000), piece("m:0", "He"), you("two", 2_000), piece("m:0", "llo"), whole("m:0", "Hello"), end()], &["one", "Hello", "two", "·"], &[]),
            (
                "two messages mid-reply",
                vec![you("one", 1_000), piece("m:0", "He"), you("two", 2_000), piece("m:0", "l"), you("three", 3_000), piece("m:0", "lo"), whole("m:0", "Hello"), end()],
                &["one", "Hello", "two", "three", "·"],
                &[],
            ),
            (
                "a step after the reply",
                vec![you("one", 1_000), piece("m:0", "He"), you("two", 2_000), piece("m:0", "llo"), whole("m:0", "Hello"), step(), stepped(), piece("n:0", "Do"), whole("n:0", "Done"), end()],
                &["one", "Hello", "two", "Run", "Done", "·"],
                &[],
            ),
            ("a stopped turn", vec![you("one", 1_000), piece("m:0", "He"), you("two", 2_000), UiEvent::TurnStopping, end()], &["one", "He", "two", "·"], &["He"]),
            (
                "a reply that never came whole",
                vec![you("one", 1_000), piece("m:0", "He"), you("two", 2_000), piece("m:0", "l"), died(), you("three", 3_000), piece("n:0", "Ye"), whole("n:0", "Yes"), end()],
                &["one", "Hel", "two", "three", "Yes", "·"],
                &["Hel"],
            ),
            (
                "a message that runs after a stop",
                vec![you("one", 1_000), piece("m:0", "He"), you("two", 2_000), end(), piece("n:0", "Ok"), whole("n:0", "Okay"), end()],
                &["one", "He", "two", "·", "Okay", "·"],
                &["He"],
            ),
        ];
        let mut wrong = Vec::new();
        for (name, events, want, unsaved) in scenarios {
            let mut live = Shown::default();
            take_all(&mut live, &events);
            assert_eq!(live.words(), want, "{name}: followed live");
            // What the saved chat can show: all but a reply that never came whole.
            let kept: Vec<String> = want.iter().filter(|w| !unsaved.contains(w)).map(|w| w.to_string()).collect();
            let mut reopened = Shown::default();
            take_all(&mut reopened, &saved(&events));
            if reopened.words() != kept {
                wrong.push(format!("{name}: reopened {:?}", reopened.words()));
            }
            for sent in 0..=events.len() {
                for after in 0..=sent {
                    let got = joining(&events, after, sent).await;
                    // A phone that starts over has only the saved chat and the running turn.
                    let fine = got == want || (after == 0 && got == kept);
                    if !fine {
                        wrong.push(format!("{name}: had {after}, asked after {sent}: {got:?}"));
                    }
                }
            }
        }
        assert!(wrong.is_empty(), "{} paths differ:\n{}", wrong.len(), wrong.join("\n"));
    }

    #[test]
    fn a_long_chat_goes_in_pages_and_an_empty_one_in_one() {
        let big = |i: u32| RemoteEvent::AssistantText { block_id: format!("b{i}"), text: "x".repeat(200_000), at: None };
        let p = pages((0..5).map(big).collect());
        assert!(p.len() >= 2);
        assert!(p.iter().take(p.len() - 1).all(|(_, done)| !done) && p.last().unwrap().1);
        assert_eq!(p.iter().map(|(e, _)| e.len()).sum::<usize>(), 5);
        assert_eq!(pages(vec![]), vec![(vec![], true)]);
    }

    fn desk_said(chats: &[&str]) -> crate::remote::desk::WindowDesk {
        use crate::remote::desk::{WindowCard, WindowDesk, WindowDeskInfo, WindowProject};
        let chat = |id: &str| crate::desk::Candidate { id: id.into(), title: format!("{id} title"), project: "app".into(), workflow: "chat".into(), status: "idle".into(), last: format!("{id} said") };
        WindowDesk {
            desks: vec![
                WindowDeskInfo { id: "home".into(), name: "Desk".into(), projects: vec![WindowProject { folder: "/Users/me/app".into(), label: "app".into() }], chats: chats.iter().map(|c| chat(c)).collect() },
                WindowDeskInfo { id: "work".into(), name: "Work".into(), projects: vec![WindowProject { folder: "/Users/me/job".into(), label: "job".into() }], chats: vec![chat("w")] },
            ],
            cards: vec![WindowCard { key: "a:t1".into(), desk: "home".into(), slot: "a".into(), title: "A".into(), project: "app".into(), at: Some(5), asked: "Fix it".into(), auto: false, said: "Fixed.".into(), outcome: "done".into() }],
            off_claude: vec![],
        }
    }

    #[tokio::test]
    async fn the_desk_goes_to_a_phone_that_shows_it_when_it_changes_and_not_to_one_that_doesnt() {
        let r = rig();
        r.hub.desk.set(desk_said(&["a"]));
        let key = generate_keypair().unwrap();
        let mut p = phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, &[protocol::PHONE_DESK]).await.unwrap();
        let mut got = None;
        while let Some(m) = p.next().await {
            if let ServerMessage::Desk { desk } = m {
                got = Some(desk);
                break;
            }
        }
        let desk = got.expect("sent the Desk as it comes in");
        assert_eq!(desk.desks.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(), ["home", "work"]);
        assert_eq!(desk.cards[0].said, "Fixed.");
        // What a chat last said, for the router, isn't sent.
        assert!(!serde_json::to_string(&desk).unwrap().contains("a said"));
        r.hub.desk.set(desk_said(&["a", "b"]));
        let again = loop {
            if let Some(ServerMessage::Desk { desk }) = p.next().await {
                break desk;
            }
        };
        assert_eq!(again.desks[0].slots, vec!["a", "b"]);
        // A phone that didn't say "desk" is never pushed it (it couldn't read it), but may ask.
        let (_, mut old) = paired(&r).await;
        let (ok, _, before) = old.ask(Request::Desk).await;
        assert!(!before.iter().any(|m| matches!(m, ServerMessage::Desk { .. })));
        assert_eq!(ok.unwrap()["desks"][1]["name"], "Work");
    }

    fn work_said(sig: &str) -> crate::remote::work::WindowWork {
        use protocol::{RemoteWorkItem, RemoteWorkNext};
        let item = |key: &str, next: bool| RemoteWorkItem {
            key: key.into(),
            repo: "app".into(),
            title: "Fix it".into(),
            stage: "checks".into(),
            tone: "bad".into(),
            word: "Checks failing".into(),
            meta: "app · {ago}".into(),
            at: Some(5),
            number: Some(7),
            feature: None,
            issue: None,
            url: None,
            sig: sig.into(),
            step_only: false,
            fold: None,
            next: next.then(|| RemoteWorkNext { what: "Fix failing checks on".into(), yours: false, button: "Do it".into(), warn: false }),
            issue_url: None,
            branch: None,
            stack: None,
            chat: None,
        };
        crate::remote::work::WindowWork { issues: false, looked: true, blind: vec![], items: vec![item("/p/app:pr:7", true), item("/p/app:pr:8", false)] }
    }

    #[tokio::test]
    async fn your_work_goes_to_a_phone_that_shows_it_when_it_changes_and_not_to_one_that_doesnt() {
        let r = rig();
        r.hub.work.set(work_said("a"));
        let key = generate_keypair().unwrap();
        let mut p = phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, &[protocol::PHONE_WORK]).await.unwrap();
        let work = loop {
            if let Some(ServerMessage::Work { work }) = p.next().await {
                break work;
            }
        };
        assert_eq!(work.items.iter().map(|i| i.key.as_str()).collect::<Vec<_>>(), ["/p/app:pr:7", "/p/app:pr:8"]);
        // What the phone is sent has no words of a message: only what the step is called.
        assert!(!serde_json::to_string(&work).unwrap().contains("request_approval"));
        r.hub.work.set(work_said("b"));
        let again = loop {
            if let Some(ServerMessage::Work { work }) = p.next().await {
                break work;
            }
        };
        assert_eq!(again.items[0].sig, "b");
        // A phone that didn't say "work" is never pushed it, but may ask.
        let (_, mut old) = paired(&r).await;
        let (ok, _, before) = old.ask(Request::Work).await;
        assert!(!before.iter().any(|m| matches!(m, ServerMessage::Work { .. })));
        assert_eq!(ok.unwrap()["items"][0]["key"], "/p/app:pr:7");
    }

    fn web_card(id: &str) -> protocol::RemoteWebCard {
        protocol::RemoteWebCard { id: id.into(), title: "Rayak".into(), canvas: "https://claude.ai/artifact/abc".into(), message: "Build the header".into(), project: Some("/p/app".into()), project_name: Some("app".into()), answer: false, chat: None, at: 5 }
    }

    #[tokio::test]
    async fn web_claude_s_cards_go_to_a_phone_that_shows_them_and_only_a_waiting_one_is_run() {
        let r = rig();
        r.hub.web.set(vec![web_card("w1")]);
        let key = generate_keypair().unwrap();
        let mut p = phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, &[protocol::PHONE_WEB]).await.unwrap();
        let cards = loop {
            if let Some(ServerMessage::WebCards { cards }) = p.next().await {
                break cards;
            }
        };
        assert_eq!(cards, vec![web_card("w1")]);
        r.hub.web.set(vec![web_card("w1"), web_card("w2")]);
        let again = loop {
            if let Some(ServerMessage::WebCards { cards }) = p.next().await {
                break cards;
            }
        };
        assert_eq!(again.len(), 2);
        let (_, err, _) = p.ask(Request::WebRun { id: "w2".into(), run: true, project: Some("/p/other".into()) }).await;
        assert!(err.is_none(), "{err:?}");
        let (_, err, _) = p.ask(Request::WebRun { id: "gone".into(), run: false, project: None }).await;
        assert!(err.unwrap().contains("answered already"));
        assert_eq!(*r.host.web_runs.lock().unwrap(), vec![("w2".to_string(), true, Some("/p/other".to_string()))]);
        // A phone that didn't say "webclaude" is never pushed them, but may ask.
        let (_, mut old) = paired(&r).await;
        let (ok, _, before) = old.ask(Request::WebCards).await;
        assert!(!before.iter().any(|m| matches!(m, ServerMessage::WebCards { .. })));
        assert_eq!(ok.unwrap()[0]["id"], "w1");
    }

    #[tokio::test]
    async fn a_step_is_done_only_for_an_item_the_phone_saw_as_it_is() {
        let r = rig();
        r.hub.work.set(work_said("a"));
        let (_, mut p) = paired(&r).await;
        let step = |key: &str, sig: &str| Request::WorkStep { key: key.into(), sig: sig.into() };
        // Not on the list, moved on, or nothing to do for it: refused, and the Mac isn't asked.
        let (ok, err, _) = p.ask(step("/p/app:pr:99", "a")).await;
        assert!(ok.is_none() && err.is_some_and(|e| e.contains("isn't on your Mac's list")));
        let (_, err, _) = p.ask(step("/p/app:pr:7", "old")).await;
        assert!(err.is_some_and(|e| e.contains("moved on")));
        let (_, err, _) = p.ask(step("/p/app:pr:8", "a")).await;
        assert!(err.is_some_and(|e| e.contains("nothing to do")));
        assert!(r.host.work_steps.lock().unwrap().is_empty());
        // As it was shown: the Mac is asked, with the key and the sig only, and says what it did.
        let (ok, err, _) = p.ask(step("/p/app:pr:7", "a")).await;
        assert!(err.is_none(), "{err:?}");
        assert_eq!(ok.unwrap(), json!({"kind": "sent", "to": "Chat one"}));
        assert_eq!(*r.host.work_steps.lock().unwrap(), vec![("/p/app:pr:7".to_string(), "a".to_string())]);
        // The window's refusal comes back in its words; an answer that isn't a kind it knows is not passed on.
        *r.host.work_answer.lock().unwrap() = Some(Err("Its chat is working.".into()));
        let (_, err, _) = p.ask(step("/p/app:pr:7", "a")).await;
        assert_eq!(err.as_deref(), Some("Its chat is working."));
        *r.host.work_answer.lock().unwrap() = Some(Ok(("rm -rf".into(), "x".into())));
        let (_, err, _) = p.ask(step("/p/app:pr:7", "a")).await;
        assert!(err.is_some_and(|e| e.contains("doesn't know")));
    }

    #[tokio::test]
    async fn a_phone_starts_a_coordinator_only_in_a_project_of_the_macs() {
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        let (_, mut p) = paired(&r).await;
        let start = |folder: &str| Request::StartCoordinator { folder: folder.into() };
        assert!(p.ask(start("/Users/me/app")).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["coordinator:/Users/me/app".to_string()]);
        for folder in ["/Users/me/other", "relative", ""] {
            let (_, err, _) = p.ask(start(folder)).await;
            assert!(err.is_some_and(|e| e.contains("isn't on your Mac")), "{folder}");
        }
        assert_eq!(r.host.switched.lock().unwrap().len(), 1, "only the project of the Mac's reached the window");
    }

    #[tokio::test]
    async fn a_phone_starts_or_dismisses_a_suggested_thread_of_an_open_lead_only() {
        let r = rig();
        r.hub.opened("lead", "/p");
        r.hub.opened("w1", "/p-wt/w1");
        r.hub.teamed("w1", Some("lead"), Some("Builder"), Some("/p"));
        let (_, mut p) = paired(&r).await;
        let (started, err, _) = p.ask(Request::StartSuggestedThread { slot: "lead".into(), id: "s1".into() }).await;
        assert!(err.is_none(), "{err:?}");
        assert_eq!(started, Some(json!("t9")), "the new thread's slot");
        assert!(p.ask(Request::DismissSuggestedThread { slot: "lead".into(), id: "s2".into() }).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["lead:start-suggested:s1".to_string(), "lead:dismiss-suggested:s2".to_string()]);
        // A thread (it has a Lead) and a chat that isn't open are refused, and the Mac isn't asked.
        for slot in ["w1", "nope"] {
            assert!(p.ask(Request::StartSuggestedThread { slot: slot.into(), id: "s1".into() }).await.1.is_some(), "{slot}");
            assert!(p.ask(Request::DismissSuggestedThread { slot: slot.into(), id: "s1".into() }).await.1.is_some(), "{slot}");
        }
        assert_eq!(r.host.switched.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_phone_resolves_and_reopens_a_thread_and_not_a_chat_that_has_no_lead() {
        let r = rig();
        r.hub.opened("lead", "/p");
        r.hub.opened("w1", "/p-wt/w1");
        r.hub.teamed("w1", Some("lead"), Some("Builder"), Some("/p"));
        let (_, mut p) = paired(&r).await;
        let resolve = |slot: &str, resolved: bool| Request::ResolveThread { slot: slot.into(), resolved };
        assert!(p.ask(resolve("w1", true)).await.1.is_none());
        assert!(p.ask(resolve("w1", false)).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["w1:resolve:true".to_string(), "w1:resolve:false".to_string()]);
        for slot in ["lead", "nope"] {
            assert!(p.ask(resolve(slot, true)).await.1.is_some(), "{slot}");
        }
        assert_eq!(r.host.switched.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_phone_switches_a_leads_answering_of_its_threads_approvals_and_not_a_threads_or_an_unknown_chats() {
        let r = rig();
        r.hub.opened("lead", "/p");
        r.hub.opened("w1", "/p-wt/w1");
        r.hub.teamed("w1", Some("lead"), Some("Builder"), Some("/p"));
        let (_, mut p) = paired(&r).await;
        let set = |slot: &str, on: bool| Request::SetAnswerApprovals { slot: slot.into(), on };
        assert!(p.ask(set("lead", true)).await.1.is_none());
        assert!(p.ask(set("lead", false)).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["lead:answers:true".to_string(), "lead:answers:false".to_string()]);
        for slot in ["w1", "nope"] {
            assert!(p.ask(set(slot, true)).await.1.is_some(), "{slot}");
        }
        assert_eq!(r.host.switched.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_phone_asks_for_a_threads_story_pictures_and_merge_and_only_a_threads_and_only_by_a_plain_picture_id() {
        let r = rig();
        r.hub.opened("lead", "/p");
        r.hub.opened("w1", "/p-wt/w1");
        r.hub.teamed("w1", Some("lead"), Some("Builder"), Some("/p"));
        let (_, mut p) = paired(&r).await;
        // The Mac's answer to the story is its own (this host has none), but the request got through to it.
        assert!(p.ask(Request::ThreadStory { slot: "w1".into() }).await.1.is_some());
        assert!(p.ask(Request::ThreadPicture { slot: "w1".into(), id: "00ff00ff00ff00ff".into() }).await.1.is_some());
        let approve = |slot: &str, token: &str, confirmed: bool| Request::ApproveThreadMerge { slot: slot.into(), token: token.into(), confirmed };
        assert!(p.ask(approve("w1", "00aa11bb22cc33dd", true)).await.1.is_none());
        assert_eq!(*r.host.switched.lock().unwrap(), vec!["w1:story".to_string(), "w1:picture:00ff00ff00ff00ff".to_string(), "w1:merge:00aa11bb22cc33dd:true".to_string()]);
        // Not a thread (a coordinator, a chat that isn't open): none of the three reaches the Mac.
        for slot in ["lead", "nope"] {
            assert!(p.ask(Request::ThreadStory { slot: slot.into() }).await.1.is_some(), "{slot}");
            assert!(p.ask(Request::ThreadPicture { slot: slot.into(), id: "00ff".into() }).await.1.is_some(), "{slot}");
            assert!(p.ask(approve(slot, "00aa11bb22cc33dd", false)).await.1.is_some(), "{slot}");
        }
        // A picture id is a short run of hex digits: a path, a link or something long is turned away before the Mac sees it.
        for id in ["../../etc/passwd", "a/b", "", "zz", &"a".repeat(65)] {
            assert!(p.ask(Request::ThreadPicture { slot: "w1".into(), id: id.into() }).await.1.is_some(), "{id:?}");
        }
        // A merge with no proposal named (or a made-up one) is refused before the Mac is asked.
        for token in ["", "not hex", &"a".repeat(65)] {
            assert!(p.ask(approve("w1", token, true)).await.1.is_some(), "{token:?}");
        }
        assert_eq!(r.host.switched.lock().unwrap().len(), 3);
        // A phone that sends no token is an older one (it doesn't know the Mac checks), and is told to update, not that the merge changed.
        let old = p.ask(approve("w1", "", true)).await.1.unwrap();
        assert!(old.contains("Update the phone app"), "{old}");
        let bad = p.ask(approve("w1", "not hex", true)).await.1.unwrap();
        assert!(bad.contains("changed while you looked"), "{bad}");
        // The Mac says it has the check.
        assert!(protocol::FEATURES.contains(&protocol::MERGE_CONFIRM));
    }

    #[tokio::test]
    async fn a_phone_can_ask_the_mac_to_look_again() {
        let r = rig();
        let (_, mut p) = paired(&r).await;
        let (_, err, _) = p.ask(Request::WorkRefresh).await;
        assert!(err.is_none(), "{err:?}");
        assert_eq!(*r.host.work_refreshed.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn the_one_project_goes_to_a_phone_that_follows_it_and_a_phone_may_pick_only_a_project_of_the_macs() {
        use crate::remote::single::WindowSingle;
        let r = rig();
        *r.host.projects.lock().unwrap() = vec![("/Users/me/app".into(), "app".into())];
        r.hub.single.set(Some(WindowSingle { folder: "/Users/me/app".into(), color: Some("#5b5bd6".into()) }));
        let key = generate_keypair().unwrap();
        let mut p = phone_with(&r.gw, &key, Some(offer_secret(&r.store)), PROTOCOL_VERSION, &[protocol::PHONE_SINGLE]).await.unwrap();
        let first = loop {
            if let Some(ServerMessage::Single { single }) = p.next().await {
                break single;
            }
        };
        assert_eq!(first, Some(protocol::RemoteSingle { project: "/Users/me/app".into(), name: "app".into(), color: Some("#5b5bd6".into()) }));
        // Shown every project again on the Mac: the phone is told.
        r.hub.single.set(None);
        let again = loop {
            if let Some(ServerMessage::Single { single }) = p.next().await {
                break single;
            }
        };
        assert_eq!(again, None);
        // The phone asks; the window does it (and says so back).
        let set = |project: Option<&str>| Request::SetSingle { project: project.map(String::from) };
        assert!(p.ask(set(Some("/Users/me/app"))).await.1.is_none());
        assert!(p.ask(set(None)).await.1.is_none());
        for bad in ["/Users/me/elsewhere", "app", "/Users/me/app\n"] {
            let (ok, err, _) = p.ask(set(Some(bad))).await;
            assert!(ok.is_none() && err.is_some(), "{bad:?}");
        }
        assert_eq!(*r.host.singled.lock().unwrap(), vec![Some("/Users/me/app".to_string()), None], "none of the others reached the app");
        // A phone that didn't say "single" is never pushed it.
        let (_, mut old) = paired(&r).await;
        r.hub.single.set(Some(WindowSingle { folder: "/Users/me/app".into(), color: None }));
        let (_, _, seen) = old.ask(Request::Projects).await;
        assert!(!seen.iter().any(|m| matches!(m, ServerMessage::Single { .. })));
    }

    #[tokio::test]
    async fn a_desks_message_goes_only_to_a_chat_open_on_that_desk_including_other_providers() {
        let r = rig();
        for slot in ["a", "b", "w"] {
            r.hub.opened(slot, "/Users/me/app");
        }
        r.hub.set_off_claude("b", true);
        // "gone" is on the Desk but closed since.
        r.hub.desk.set(desk_said(&["a", "b", "gone"]));
        let (_, mut p) = paired(&r).await;
        let route = |desk: &str| Request::DeskRoute { desk: desk.into(), text: "the login bug".into() };
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Route { chat: "a".into() });
        assert_eq!(p.ask(route("home")).await.0.unwrap(), json!({"kind": "chat", "slot": "a"}));
        let (shown, projects) = r.host.desk_shown.lock().unwrap()[0].clone();
        assert_eq!(shown.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!((shown[1].title.as_str(), shown[1].last.as_str()), ("b title", "b said"), "other providers are first-class Desk chats");
        assert_eq!(shown[0].last, "a said");
        assert_eq!(projects, vec!["app"]);
        assert!(r.host.sent.lock().unwrap().is_empty(), "nothing is sent from here: the phone sends it");
        // A chat of another Desk (or none) is never the answer, whatever the router says.
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Route { chat: "w".into() });
        assert_eq!(p.ask(route("home")).await.0.unwrap(), json!({"kind": "ask", "slots": ["a", "b"], "unsure": true}));
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Ask { chats: vec!["w".into(), "a".into()], unsure: false });
        assert_eq!(p.ask(route("home")).await.0.unwrap(), json!({"kind": "ask", "slots": ["a"], "unsure": false}));
        let (_, err, _) = p.ask(route("nowhere")).await;
        assert!(err.is_some_and(|e| e.contains("isn't on your Mac")));
        let (_, err, _) = p.ask(Request::DeskRoute { desk: "home".into(), text: "  ".into() }).await;
        assert!(err.is_some());
    }

    #[tokio::test]
    async fn a_phones_desk_talks_back_follows_the_conversation_and_drops_what_it_said_when_what_it_picked_cant_be_done() {
        let r = rig();
        for slot in ["a", "w"] {
            r.hub.opened(slot, "/Users/me/app");
        }
        r.hub.desk.set(desk_said(&["a"]));
        let (_, mut p) = paired(&r).await;
        let talk = |text: &str, history: usize| Request::DeskTalk { desk: "home".into(), text: text.into(), history: (0..history).map(|i| protocol::RemoteDeskExchange { you: format!("said {i}"), desk: format!("did {i}") }).collect() };
        // Only talking: nothing to do.
        *r.host.desk_say.lock().unwrap() = "Hi! One chat is open.".into();
        *r.host.desk_answer.lock().unwrap() = None;
        assert_eq!(p.ask(talk("hi", 0)).await.0.unwrap(), json!({"say": "Hi! One chat is open.", "route": null}));
        // To a chat on the Desk, with the last exchanges (only the last few).
        *r.host.desk_say.lock().unwrap() = "On it.".into();
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Route { chat: "a".into() });
        assert_eq!(p.ask(talk("and the footer", 12)).await.0.unwrap(), json!({"say": "On it.", "route": {"kind": "chat", "slot": "a"}}));
        let seen = r.host.desk_history.lock().unwrap().last().unwrap().clone();
        assert_eq!((seen.len(), seen[0].you.as_str()), (crate::desk::HISTORY_MAX, "said 4"));
        // A chat of another Desk: the user is asked, and what the Desk said (it sent it) is dropped.
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Route { chat: "w".into() });
        assert_eq!(p.ask(talk("the login bug", 0)).await.0.unwrap(), json!({"say": "", "route": {"kind": "ask", "slots": ["a"], "unsure": true}}));
        // Asking of its own accord keeps what it said.
        *r.host.desk_say.lock().unwrap() = "Which one?".into();
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Ask { chats: vec!["a".into()], unsure: false });
        assert_eq!(p.ask(talk("fix it", 0)).await.0.unwrap()["say"], "Which one?");
    }

    #[tokio::test]
    async fn a_phones_desk_message_is_summed_up_for_every_provider_but_never_off_the_desk() {
        let r = rig();
        for slot in ["a", "b", "w"] {
            r.hub.opened(slot, "/Users/me/app");
        }
        r.hub.set_off_claude("b", true);
        r.hub.desk.set(desk_said(&["a", "b"]));
        let (_, mut p) = paired(&r).await;
        let user = |t: &str| UiEvent::UserText { text: t.into(), at: None, sent_by: None, images: 0, record: None };
        let claude = |t: &str| UiEvent::AssistantText { parent: None, block_id: "b".into(), text: t.into(), at: None };
        let done = UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None };
        let reply = |slot: &str, after: u64| Request::DeskReply { desk: "home".into(), slot: slot.into(), text: "cap the delay".into(), after };
        // An earlier turn with the same words, before the message was sent (event 2), isn't it.
        for (seq, e) in [user("cap the delay"), claude("Old answer."), done.clone(), user("[Lantern: a note]\n\ncap the delay"), claude("Looking.")].into_iter().enumerate() {
            r.hub.record(&BusEvent { slot: "a".into(), seq: seq as u64 + 1, event: e });
        }
        assert_eq!(p.ask(reply("a", 3)).await.0.unwrap()["done"], false, "still running");
        r.hub.record(&BusEvent { slot: "a".into(), seq: 6, event: claude("Capped it at 8s.") });
        r.hub.record(&BusEvent { slot: "a".into(), seq: 7, event: done.clone() });
        assert_eq!(p.ask(reply("a", 3)).await.0.unwrap(), json!({"done": true, "failed": false, "off": false, "summary": "In short: Capped it at 8s.", "full": "Capped it at 8s.", "error": null}));
        // A chat on another provider participates in the same summary flow.
        for (seq, e) in [user("cap the delay"), claude("Secret."), done.clone()].into_iter().enumerate() {
            r.hub.record(&BusEvent { slot: "b".into(), seq: seq as u64 + 1, event: e });
        }
        assert_eq!(p.ask(reply("b", 0)).await.0.unwrap(), json!({"done": true, "failed": false, "off": false, "summary": "In short: Secret.", "full": "Secret.", "error": null}));
        assert_eq!(*r.host.desk_summed.lock().unwrap(), vec!["Capped it at 8s.".to_string(), "Secret.".to_string()]);
        // A chat open on the Mac but not on this Desk is never read for it: a final answer, so the phone stops asking.
        let off_desk = p.ask(reply("w", 0)).await.0.unwrap();
        assert_eq!((off_desk["done"].as_bool(), off_desk["summary"].is_null()), (Some(true), true));
        assert!(off_desk["error"].as_str().is_some_and(|e| e.contains("isn't on this Desk")));
        assert_eq!(r.host.desk_summed.lock().unwrap().len(), 2);
    }

    /// What came back from a chat is summed up by Claude or Codex: hidden with the chat's endpoints' words first, before it is cut to
    /// the length the summary takes (a key at the cut would be left in halves), and the words the user typed are hidden too. While a
    /// key can't be read nothing is sent, and the phone is told why.
    #[tokio::test]
    async fn what_a_chat_said_is_summed_up_with_its_endpoints_address_and_key_hidden() {
        let r = rig();
        for slot in ["a", "b"] {
            r.hub.opened(slot, "/Users/me/app");
        }
        r.hub.desk.set(desk_said(&["a", "b"]));
        let mut words = crate::endpoints::address_words("https://secret.test:8443", "Secret");
        words.extend(crate::endpoints::Private::key("sk-made-up-0123456789abcdef"));
        r.host.private_words.lock().unwrap().insert("a".into(), Ok(words));
        r.host.private_words.lock().unwrap().insert("b".into(), Err("(withheld: the key of \"Secret\" can't be read right now)".into()));
        let (_, mut p) = paired(&r).await;
        let user = |t: &str| UiEvent::UserText { text: t.into(), at: None, sent_by: None, images: 0, record: None };
        let claude = |t: &str| UiEvent::AssistantText { parent: None, block_id: "b".into(), text: t.into(), at: None };
        let done = UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None };
        let reply = |slot: &str| Request::DeskReply { desk: "home".into(), slot: slot.into(), text: "use sk-made-up-0123456789abcdef".into(), after: 0 };
        // The key sits across the cut the summary is made at.
        let said = format!("{}sk-made-up-0123456789abcdef and https://secret.test:8443", "x".repeat(DESK_FULL_MAX - 10));
        for slot in ["a", "b"] {
            for (seq, e) in [user("use sk-made-up-0123456789abcdef"), claude(&said), done.clone()].into_iter().enumerate() {
                r.hub.record(&BusEvent { slot: slot.into(), seq: seq as u64 + 1, event: e });
            }
        }
        let answer = p.ask(reply("a")).await.0.unwrap();
        let sent = r.host.desk_summed.lock().unwrap().clone();
        assert_eq!(sent.len(), 1);
        for text in [sent[0].as_str(), answer["full"].as_str().unwrap(), answer["summary"].as_str().unwrap()] {
            assert!(!text.contains("sk-made") && !text.contains("secret.test"), "{text}");
        }
        assert_eq!(answer["error"], serde_json::Value::Null);
        let asked = r.host.desk_asked.lock().unwrap().clone();
        assert_eq!(asked, vec!["use (its key)".to_string()], "what the user typed is hidden too");
        // While the key can't be read nothing of the chat is sent anywhere.
        let answer = p.ask(reply("b")).await.0.unwrap();
        assert_eq!((answer["done"].as_bool(), answer["summary"].is_null(), answer["full"].as_str()), (Some(true), true, Some("")));
        assert!(answer["error"].as_str().is_some_and(|e| e.contains("withheld")), "{answer}");
        assert_eq!(r.host.desk_summed.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_desks_new_chat_is_in_one_of_its_projects_by_folder_and_a_search_finds_only_its_projects_chats() {
        use crate::history_search::{ChatHit, Piece, Snippet};
        let r = rig();
        r.hub.opened("a", "/Users/me/app");
        r.hub.session("a", "0f5e7f4e-1c55-4f8e-9a3c-6b1f8d2a9e10");
        r.hub.desk.set(desk_said(&["a"]));
        r.host.projects.lock().unwrap().push(("/Users/me/app".into(), "app".into()));
        let (_, mut p) = paired(&r).await;
        let route = || Request::DeskRoute { desk: "home".into(), text: "add a dark mode".into() };
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Start { project: "app".into(), workflow: "steps".into() });
        assert_eq!(p.ask(route()).await.0.unwrap(), json!({"kind": "start", "project": "/Users/me/app", "workflow": "steps"}));
        assert!(r.host.started.lock().unwrap().is_empty(), "the phone starts it");
        // A label the Desk doesn't have, or a folder that isn't one of the user's projects any more: the user picks.
        r.host.projects.lock().unwrap().clear();
        assert_eq!(p.ask(route()).await.0.unwrap()["kind"], "ask");
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Search { terms: "pricing".into() });
        let hit = |id: &str, folder: &str| ChatHit { id: id.into(), title: vec![Piece { text: "Pricing ".into(), hit: true }, Piece { text: "page".into(), hit: false }], folder: folder.into(), project: "app".into(), updated_ms: 9, snippets: vec![Snippet { role: "user", pieces: vec![Piece { text: "the pricing page".into(), hit: true }] }] };
        // A past chat of a project with nothing open is home's too; one of the Work Desk's project isn't.
        *r.host.desk_hits.lock().unwrap() = vec![hit("0f5e7f4e-1c55-4f8e-9a3c-6b1f8d2a9e10", "/Users/me/app"), hit("other", "/Users/me/job"), hit("old", "/Users/me/closed")];
        let found = p.ask(route()).await.0.unwrap();
        assert_eq!(
            found,
            json!({"kind": "search", "terms": "pricing", "failed": false, "hits": [
                {"title": "Pricing page", "project": "app", "updated_ms": 9, "snippet": "the pricing page", "slot": "a"},
                {"title": "Pricing page", "project": "app", "updated_ms": 9, "snippet": "the pricing page", "slot": null}
            ]})
        );
        // A question about how things stand is answered from the same chats, which come with it.
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Answer { terms: "pricing".into() });
        let answered = p.ask(route()).await.0.unwrap();
        assert_eq!(answered["kind"], "answer");
        assert_eq!(answered["text"], "add a dark mode: from 0f5e7f4e-1c55-4f8e-9a3c-6b1f8d2a9e10, old");
        assert_eq!(answered["sources"].as_array().map(Vec::len), Some(2));
        // A past chat that ran on another provider is listed by a search but never read for an answer.
        let mut said = desk_said(&["a"]);
        said.off_claude = vec!["old".into()];
        r.hub.desk.set(said);
        let answered = p.ask(route()).await.0.unwrap();
        assert_eq!(answered["text"], "add a dark mode: from 0f5e7f4e-1c55-4f8e-9a3c-6b1f8d2a9e10, old");
        assert_eq!(answered["sources"].as_array().map(Vec::len), Some(2));
        *r.host.desk_hits.lock().unwrap() = vec![hit("other", "/Users/me/job")];
        assert_eq!(p.ask(route()).await.0.unwrap(), json!({"kind": "answer", "terms": "pricing", "text": "", "sources": [], "error": null}));
        *r.host.desk_answer.lock().unwrap() = Some(crate::desk::Route::Search { terms: "pricing".into() });
        *r.host.desk_hits.lock().unwrap() = vec![hit("0f5e7f4e-1c55-4f8e-9a3c-6b1f8d2a9e10", "/Users/me/app"), hit("other", "/Users/me/job"), hit("old", "/Users/me/closed")];
        // On the Work Desk, only its own.
        let (ok, _, _) = p.ask(Request::DeskRoute { desk: "work".into(), text: "pricing?".into() }).await;
        assert_eq!(ok.unwrap()["hits"].as_array().map(Vec::len), Some(1));
    }
}
