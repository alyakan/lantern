//! What Lantern and a paired phone say to each other, once their channel is open (see secure.rs). The phone is never
//! sent Lantern's own events (`UiEvent`): it gets `RemoteEvent`, chosen and trimmed here, so the desktop's internals can
//! change without breaking an app already on someone's phone. The TypeScript side is generated from these types
//! (`cargo test export_bindings`, into shared/protocol/generated).

use crate::ui_event::UiEvent;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Bumped when a message changes in a way an older phone can't read. The phone refuses a Mac with another version and
/// asks for the newer app (or the newer Lantern) instead of breaking.
pub const PROTOCOL_VERSION: u32 = 1;

/// What this Mac says it can do beyond protocol 1 (Welcome's `features`): a phone sends a request only if its name is here,
/// since a Mac that doesn't know a request ends the connection.
/// The phone may find a file of a chat's folder by name and read it, to add lines of it to a message (FileFind, FileRead).
pub const FILES: &str = "files";
pub const FEATURES: &[&str] = &["conversation", "controls", "close", "workflow", SWITCH_BUSY, "output", "shell", "images", NEW_CHAT_IMAGES, NEW_CHAT_MODEL, NEW_CHAT_START, ACCOUNTS, THREAD_ACCOUNTS, AUTO_TURNS, INSIGHTS, "pair", "liveactivity", "storage", "pushkey", "reviewdiff", "todos", "artifacts", FILES, "rename", "livesummary", "cruise", CHANGE_SCOPES, PHONE_DESK, DESK_TALK, PHONE_SINGLE, PHONE_WORK, PHONE_WEB, TEAM_CLOSE, PHONE_PULLS, PHONE_DASHBOARDS, SEND_LINE, COORDINATOR, ANSWER_APPROVALS, THREAD_EXPERIENCE, MERGE_CONFIRM, SHAPE_IT_LIVE, PHONE_SHIP, MESSAGE_PICTURES, HIGHLIGHTS, ARTIFACT_PIECES, ARTIFACT_PICTURES];
/// A phone's copy of a page shows the pictures lying beside it, each fetched with Request::ArtifactPicture.
pub const ARTIFACT_PICTURES: &str = "artifactpictures";

/// An artifact's text comes to a phone a piece at a time (Request::ArtifactPiece), so a page of any size opens and nothing else the
/// two say waits behind it. A phone sends it only to a Mac that lists this; with an older Mac it asks as before (ArtifactRead).
pub const ARTIFACT_PIECES: &str = "artifactpieces";

/// A phone may ask for the pictures of a sent message (Request::MessagePicture), by the `record` its UserText carries.
pub const MESSAGE_PICTURES: &str = "messagepictures";

/// A phone's messages go in a line of their own on the Mac (gateway::send_line): one sent while the link drops still goes, and
/// sent again it waits for the first and is told how that went. A phone may send again what was lost with the link.
pub const SEND_LINE: &str = "sendline";
/// The Mac has project coordinators: RemoteChat's `coordinator`, `resolved` and `suggestions`, and the requests StartCoordinator,
/// StartSuggestedThread, DismissSuggestedThread and ResolveThread.
pub const COORDINATOR: &str = "coordinator";
/// A coordinator may answer its threads' harmless permission requests itself, when the user lets it: RemoteChat's `answers_approvals`
/// and the request SetAnswerApprovals. (It does so only while the chat's Permissions are Auto; the Mac keeps the switch either way.)
pub const ANSWER_APPROVALS: &str = "answerapprovals";
/// The Mac shows version and knob cards (the tools show_variations and show_knobs): a prompt named "Variations" or "Knobs", answered
/// with the card's own choice (a JSON message, see shape.rs) and its pictures fetched one by one (Request::PermissionImage). A phone
/// that doesn't say it can read them is told "needs the desktop" instead, and never shown the card as an Allow or Deny.
pub const SHAPE_IT_LIVE: &str = "shapeitlive";
/// A phone that says this (in its Hello) can play a Knobs card's replay as a video (`RemoteTweakPreview.video`); one that
/// doesn't is sent pictures.
pub const TWEAK_VIDEO: &str = "tweakvideo";

/// Calmer threads: RemoteChat's `progress` (a thread's checklist progress for its pill), and the requests ThreadStory (its goal, steps,
/// facts, pictures and merge proposal, which the story header and the Ready to merge sheet both show), ThreadPicture (one of those
/// pictures) and ApproveThreadMerge. Sending a thread a note back and tidying up after a merge use Send, CloseCheck and Close.
pub const THREAD_EXPERIENCE: &str = "threadexperience";

/// The Mac checks a phone's merge (ApproveThreadMerge's `token` and `confirmed`, RemoteThreadMerge's `token` and `tests`): it merges only the
/// proposal the phone showed, and asks "merge anyway?" where its own button does. A phone shows the Merge button only to a Mac that lists this.
pub const MERGE_CONFIRM: &str = "mergeconfirm";

/// A chat's project's pull requests, as the Mac's Pull requests tab shows them (Request::Pulls, Request::PullStep).
pub const PHONE_PULLS: &str = "pulls";

/// A chat's project's dashboards, to read what they run and trust them (Request::Dashboards, Request::DashboardTrust).
pub const PHONE_DASHBOARDS: &str = "dashboards";

/// A project's release as one card (Request::Ship, ShipStart, ShipStop, ShipLive): the Mac lists it when it has the Ship card, and
/// a phone says it in its Hello when it can show one. A request for it from a phone that didn't say so is refused, and so is
/// what a phone can't do: it can start a ship or a publish (each with the token of the offer it was shown), never an install or a
/// rollback, and it can't trust a recipe. Every command a run executes is the project's checked-in recipe's, never a phone's.
pub const PHONE_SHIP: &str = "ship";

/// A team's Lead or agent may be closed from a phone, as the Mac's sidebar closes one (Request::CloseCheck, and Close's `agreed`):
/// an agent's worktree and branch are removed and its Lead is told; a Lead closes with all its agents. To an older Mac a phone
/// says a team is closed on the Mac.
pub const TEAM_CLOSE: &str = "teamclose";

/// A chat's settings may be changed while it works (a switch's `when`): the Mac stops it and carries on, or waits for its turn
/// to end. A phone offers the choice only to a Mac that lists this; to an older one, a busy chat's settings stay shut.
pub const SWITCH_BUSY: &str = "switchbusy";

/// The Changes pane's three views (Request::Changes, and Diff's `scope`): the feature that says a Mac answers them.
pub const CHANGE_SCOPES: &str = "changescopes";

/// A picture a phone attaches to a message, as it travels: the phone has already made it small (a JPEG at most 1568 px
/// on its long side), and `data` is its bytes in base64 (standard alphabet, no line breaks).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteImage {
    /// "image/jpeg", "image/png", "image/webp" or "image/gif".
    pub media_type: String,
    pub data: String,
}

/// A phone that says this (in its Hello) draws a reply's widgets. Only such a phone is sent them (RemoteEvent::Widgets),
/// and only a message from one tells Claude to write them. Any other reads the words the widget was said in.
pub const PHONE_WIDGETS: &str = "widgets";
/// A phone that says this as well runs a widget's script, so the widget answers a finger. Only a message from one asks
/// Claude for touch (see widgets::note): an older phone draws a widget still.
pub const PHONE_WIDGET_TOUCH: &str = "widgettouch";

/// What a knob has in the running app after a `TweakSet` (the app clamps to its own range, so it may differ from what was asked).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteKnobValue {
    pub value: f64,
}

/// One picture of a running app's screen, for a Knobs card: a JPEG in base64, and how many milliseconds into the film it was taken.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteFrame {
    pub data: String,
    pub at_ms: u32,
}

/// A replay of a running app recorded as a video: an H.264 mp4 in base64 (no sound), how long it plays and its size in pixels.
/// The Mac has checked it (see crate::clip) before it goes anywhere.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteClip {
    pub data: String,
    pub duration_ms: u32,
    pub width: u32,
    pub height: u32,
}

/// What `TweakPreview` answers: one picture of the app (the screen as it is), or a replay. A replay is pictures taken along
/// the way, in order, or (to a phone that said "tweakvideo", of an app that records) a `video`, with the picture it ends on as
/// the one frame. No frames at all: a newer request from the same phone took this one's place.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteTweakPreview {
    pub frames: Vec<RemoteFrame>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub video: Option<RemoteClip>,
}

impl From<crate::tweaks::Look> for RemoteTweakPreview {
    fn from(look: crate::tweaks::Look) -> Self {
        Self {
            frames: look.frames.into_iter().map(|f| RemoteFrame { data: f.data, at_ms: f.at_ms }).collect(),
            video: look.video.map(|v| RemoteClip { data: v.data, duration_ms: v.duration_ms, width: v.width, height: v.height }),
        }
    }
}

/// How many pictures one message may carry.
pub const IMAGES_MAX: usize = 4;
/// The largest one picture may be, and all of a message's together, in bytes once decoded. Claude takes 5 MB a picture; the
/// total keeps a message inside what the channel carries (secure::MAX_MESSAGE) with its base64 and JSON around it.
pub const IMAGE_BYTES_MAX: usize = 3 << 20;
pub const IMAGES_TOTAL_MAX: usize = 5 << 20;

/// What the first bytes of each kind of picture say it is (WebP is "RIFF", four bytes of size, then "WEBP").
pub(crate) fn kind_of(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// Whether a phone's pictures are fit to hand to Claude: few, not huge, real base64, and each what it says it is (the bytes
/// are looked at, not the phone's word). Claude is given exactly what was sent, so nothing else about a picture is trusted
/// or kept: nothing is written to disk.
pub fn check_images(images: &[RemoteImage]) -> Result<(), String> {
    use base64::Engine;
    if images.len() > IMAGES_MAX {
        return Err(format!("A message can carry {IMAGES_MAX} pictures at most."));
    }
    let mut total = 0usize;
    for image in images {
        // Looked at before it is decoded: a huge string is refused without the work of reading it.
        if image.data.len() > IMAGE_BYTES_MAX / 3 * 4 + 4 {
            return Err("A picture is too big to send. It is shrunk before it goes: try another.".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD.decode(&image.data).map_err(|_| "A picture didn't arrive whole.".to_string())?;
        if bytes.is_empty() || bytes.len() > IMAGE_BYTES_MAX {
            return Err("A picture is empty or too big to send.".into());
        }
        total += bytes.len();
        if total > IMAGES_TOTAL_MAX {
            return Err("Those pictures are too big together. Send fewer of them.".into());
        }
        match kind_of(&bytes) {
            Some(kind) if kind == image.media_type => {}
            Some(_) | None => return Err("A picture isn't the kind of file it says it is: only JPEG, PNG, WebP and GIF are sent.".into()),
        }
    }
    Ok(())
}

/// What the id of a command started from a phone begins with: the window's own commands are "sh…" and "run-…", so the two
/// never meet, and only these commands' output is ever sent to a phone (a command typed on the Mac may print anything).
pub const PHONE_SHELL_PREFIX: &str = "ph-";

/// Whether `id` is a well-formed id for a command started from a phone: the prefix and 4 to 28 letters or digits (the
/// longest id a command may have is 32 characters, see shell::valid_id).
pub fn phone_shell_id(id: &str) -> bool {
    id.strip_prefix(PHONE_SHELL_PREFIX).is_some_and(|rest| (4..=28).contains(&rest.len()) && rest.chars().all(|c| c.is_ascii_alphanumeric()))
}

/// The longest command a phone may run, in bytes.
pub const SHELL_COMMAND_MAX: usize = 4096;
/// The longest reply a phone may type into a running command, in bytes.
pub const SHELL_INPUT_MAX: usize = 1024;

/// The longest output of a step a phone is sent, in characters (the parser already keeps only the start of a huge one).
pub const STEP_OUTPUT_MAX: usize = 20_000;

/// What a phone says it can read beyond protocol 1 (Hello's `features`): the Mac sends it only what its name allows, since a
/// phone that doesn't know an event can't show the chat. "extras": the commands, plan and context events, and the plan usage.
pub const PHONE_EXTRAS: &str = "extras";
/// A phone that shows the Desk: it is pushed ServerMessage::Desk.
pub const PHONE_DESK: &str = "desk";
/// A Mac whose Desk talks back (Request::DeskTalk) and sums up what came back (Request::DeskReply).
pub const DESK_TALK: &str = "desktalk";
/// A phone may ask for Insights (Request::Insights): the Mac works them out from Claude Code's logs and git.
pub const INSIGHTS: &str = "insights";

/// A phone may send pictures with the first message of a chat it starts (Request::NewChat's `images`).
pub const NEW_CHAT_IMAGES: &str = "newchatimages";
/// A phone may choose the model and effort of a chat it starts (Request::NewChat's `model` and `effort`, from Controls' `models`).
pub const NEW_CHAT_MODEL: &str = "newchatmodel";
/// A phone names each chat it starts (Request::NewChat's `start_id`) and may start it with no message: the Mac answers as soon as
/// the chat is made and listed, the same chat again when the phone asks again, and a send to it waits for its agent to be up. The
/// phone then sends the first message as it sends any other.
pub const NEW_CHAT_START: &str = "newchatstart";
/// A phone may choose which Claude account a chat runs on (Request::NewChat's `account`, Request::SetAccount, from Controls'
/// `accounts`), and sees the one each chat is on (RemoteChat's `account`).
pub const ACCOUNTS: &str = "accounts";
/// A phone may move a chat that has threads to another account: its threads go with it. An older Mac refuses such a chat, so a
/// phone says it is done on the Mac.
pub const THREAD_ACCOUNTS: &str = "threadaccounts";
/// The Mac caps a chat's automatic turns, says so in RemoteChat::auto_paused, and takes ContinueAutoTurns.
pub const AUTO_TURNS: &str = "autoturns";

/// A phone that shows Your work (the Work tab): it is pushed ServerMessage::Work, may ask for it (Request::Work), run one of its steps
/// (Request::WorkStep) and ask the Mac to look again (Request::WorkRefresh).
pub const PHONE_WORK: &str = "work";
/// A phone that follows the Mac's One project: it is pushed ServerMessage::Single, and may pick one (Request::SetSingle).
pub const PHONE_SINGLE: &str = "single";
/// A phone that shows the work web Claude sent (claude.ai's connector, see webclaude/): it is pushed ServerMessage::WebCards, may ask
/// for them (Request::WebCards), and Run or Decline one (Request::WebRun).
pub const PHONE_WEB: &str = "webclaude";

/// A Mac that has Claude write the highlights a phone's page lists a long reply by (Request::SetHighlights, RemoteEvent::Highlights).
pub const HIGHLIGHTS: &str = "highlights";

/// A slash command or skill the chat's claude offers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteCommand {
    pub name: String,
    pub description: String,
    pub argument_hint: String,
}

/// One line of the plan Claude keeps. `status`: "pending", "in_progress" or "completed".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteTodo {
    pub content: String,
    pub status: String,
    pub active_form: String,
}

/// Where the generated TypeScript goes, from ts-rs's export folder (src-tauri/bindings): each type below says it again.
#[cfg(test)]
const BINDINGS: &str = "../../shared/protocol/generated/";

/// An event of a chat, as the phone sees it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum RemoteEvent {
    /// What the user said, without the notes Lantern put before it; `sent_by`: "desktop", a phone's id, or none (history).
    UserText {
        text: String,
        #[ts(type = "number | null")]
        at: Option<u64>,
        sent_by: Option<String>,
        /// How many pictures went with it, when any did: only the count goes with the message.
        #[serde(default)]
        #[ts(optional)]
        images: Option<u32>,
        /// The Mac's name for a message with pictures, to ask for them by (Request::MessagePicture).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        record: Option<String>,
    },
    /// Claude is thinking (the main thread; a subagent's thinking isn't sent).
    Thinking,
    TextDelta { block_id: String, text: String },
    AssistantText {
        block_id: String,
        text: String,
        /// When the whole reply was said, left out when the Mac doesn't know.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number | null")]
        at: Option<u64>,
    },
    /// The card of the highlights block Claude wrote at the top of the reply `block_id`. A reply's text comes without the
    /// block; AssistantText leaves a reply with no card until this follows it.
    Highlights { block_id: String, card: crate::highlights::Highlights },
    /// The reply `block_id` up to its last widget, in parts: words, and widgets drawn in place of their plain words. The
    /// reply's text says it all as words, so a phone that doesn't know this event loses nothing. Each one stands for all
    /// those before it.
    Widgets { block_id: String, parts: Vec<crate::widgets::ReplyPart> },
    ToolStarted { tool_use_id: String, name: String, summary: String },
    /// The step ended; its output isn't sent with it (the phone shows steps as a line each): only a few kinds of step's output
    /// is sent, and only when asked for (Request::StepOutput).
    ToolFinished {
        tool_use_id: String,
        is_error: bool,
        /// The step was turned away (declined, blocked by a permission or a hook, or refused by the tool's own guard) and not a
        /// failure of the work: shown calmly, never red. Left out when it wasn't, and from a Mac that doesn't say.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[ts(optional, as = "Option<bool>")]
        blocked: bool,
    },
    /// A file the step changed, as counts: its diff is a request of its own.
    FileEdited { tool_use_id: String, path: String, created: bool, added: u32, removed: u32 },
    TestsRan { tool_use_id: String, command: String, passed: u32, failed: u32, skipped: u32 },
    /// The person stopped this chat's turn (here, on the Mac, or wherever it was asked for): the step that ends after it and
    /// the turn's own end are the stop's, not failures.
    TurnStopping,
    TurnDone {
        /// When the turn ended, in ms: the Mac's, as it went out. None for one read back.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number | null")]
        at: Option<u64>,
        is_error: bool,
        result: Option<String>,
        #[ts(type = "number | null")]
        duration_ms: Option<u64>,
        /// The model's context size in tokens, when this turn's result said (what "context used" is a share of).
        #[serde(default)]
        #[ts(type = "number | null")]
        context_window: Option<u64>,
    },
    /// Something waits for the user's answer: Allow or Deny, an approval, or a question (AskUserQuestion's input).
    PermissionRequested {
        request_id: String,
        tool_name: String,
        #[ts(type = "unknown")]
        input: serde_json::Value,
    },
    PermissionWithdrawn { request_id: String },
    PermissionResolved { request_id: String, allow: bool, by: String },
    /// Something only the desktop can answer: a merge proposal, a failed setup.
    NeedsDesktop { what: String },
    /// The user's post-hook (Settings > Hooks) was sent as a turn after Claude's answer, with what it asks: what Claude says and does
    /// after this, to the end of the turn, is the hook's, not the answer. A phone that doesn't know this event shows it all as before.
    HookTurn { text: String },
    SessionStarted { session_id: String },
    SessionEnded { code: Option<i32> },
    Asleep { asleep: bool },
    ConversationReset,
    /// The conversation is being compacted (a minute or so): the chat says so until `Compacted` or the turn's end. A phone that
    /// doesn't know these two events shows nothing of a compaction, as before.
    Compacting,
    /// The conversation was compacted: what came before it is a summary now, and the chat marks the place with a line.
    Compacted,
    /// What the chat's claude offers after a "/" (extras: sent only to a phone that can read it).
    Commands { commands: Vec<RemoteCommand> },
    /// The plan Claude keeps, whole each time it changes (extras).
    Todos { items: Vec<RemoteTodo> },
    /// How much of the model's context the chat holds, in tokens (extras). `window`: its size, when the Mac knows it (else the
    /// phone keeps the last it was told).
    Context {
        #[ts(type = "number")]
        tokens: u64,
        #[ts(type = "number | null")]
        window: Option<u64>,
    },
    /// What the chat still runs in the background (a dev server, a subagent), whole each time it changes: each one's description (extras).
    Background { tasks: Vec<String> },
    /// A command started from a phone (Request::Shell) is running. Only such commands are sent, never the Mac's own (extras).
    ShellStarted { id: String, command: String },
    /// What that command printed, stdout and stderr together, as it comes (extras).
    ShellOutput { id: String, text: String },
    /// The command turned echo off to read a secret (a password), or back on: the phone hides what is typed in reply (extras).
    ShellSecret { id: String, secret: bool },
    /// The command ended: its exit code (none when a signal ended it), and whether it was stopped (extras).
    ShellDone { id: String, code: Option<i32>, stopped: bool },
}

impl RemoteEvent {
    /// Whether only a phone that said "extras" can read it.
    pub fn is_extra(&self) -> bool {
        matches!(
            self,
            RemoteEvent::Commands { .. } | RemoteEvent::Todos { .. } | RemoteEvent::Context { .. } | RemoteEvent::Background { .. } | RemoteEvent::ShellStarted { .. } | RemoteEvent::ShellOutput { .. } | RemoteEvent::ShellSecret { .. } | RemoteEvent::ShellDone { .. }
        )
    }
}

/// `to_remote`, without what a phone that can't read extras would choke on.
pub fn to_remote_for(event: &UiEvent, extras: bool) -> Option<RemoteEvent> {
    to_remote(event).filter(|e| extras || !e.is_extra())
}

/// `to_remote_for`, with widgets only for a phone that draws them (`widgets`), and for a phone that can't read version and knob cards (`shape`: it said SHAPE_IT_LIVE) such a card is a
/// note that it waits on the Mac, never a prompt the phone could Allow.
pub fn to_remote_caps(event: &UiEvent, extras: bool, shape: bool, widgets: bool) -> Option<RemoteEvent> {
    match to_remote_for(event, extras)? {
        RemoteEvent::Widgets { .. } if !widgets => None,
        RemoteEvent::PermissionRequested { tool_name, .. } if !shape && crate::shape::is_card(&tool_name) => Some(RemoteEvent::NeedsDesktop { what: "Claude shows you something to choose from on your Mac.".into() }),
        e => Some(e),
    }
}

/// The most background tasks a phone is told of (each one's description cut short too).
pub const BACKGROUND_MAX: usize = 20;

/// The most slash commands a phone is sent, each with its text cut short: a long list of skills is still a short message.
pub const COMMANDS_MAX: usize = 300;

/// The phone's events for one of Lantern's, or none: subagents' insides, Lantern's bookkeeping and anything a phone
/// doesn't show stay on the Mac. Every event is named here, so a new one is a compile error until it is decided.
pub fn to_remote(event: &UiEvent) -> Option<RemoteEvent> {
    use RemoteEvent as R;
    use UiEvent as U;
    Some(match event {
        // A post-hook is Lantern's own message (see hooks.rs): the phone is not shown it as the user's, only told that what follows is the hook's.
        U::UserText { text, .. } if crate::hooks::post_text(text).is_some() => R::HookTurn { text: crate::hooks::post_text(text).unwrap_or_default().to_string() },
        U::UserText { text, at, sent_by, images, record } => R::UserText { text: super::hub::without_notes(text).to_string(), at: *at, sent_by: sent_by.clone(), images: (*images > 0).then_some(*images), record: record.clone().filter(|_| *images > 0) },
        U::Thinking { parent: None } => R::Thinking,
        U::TextDelta { parent: None, block_id, text } => R::TextDelta { block_id: block_id.clone(), text: text.clone() },
        U::AssistantText { parent: None, block_id, text, at } => R::AssistantText { block_id: block_id.clone(), text: text.clone(), at: *at },
        U::Highlights { block_id, card } => R::Highlights { block_id: block_id.clone(), card: card.clone() },
        U::Widgets { block_id, parts } => R::Widgets { block_id: block_id.clone(), parts: parts.clone() },
        U::ToolStarted { parent: None, tool_use_id, name, summary } => R::ToolStarted { tool_use_id: tool_use_id.clone(), name: name.clone(), summary: summary.clone() },
        U::ToolFinished { parent: None, tool_use_id, is_error, output } => R::ToolFinished { tool_use_id: tool_use_id.clone(), is_error: *is_error, blocked: *is_error && crate::ui_event::is_refusal(output) },
        U::EditApplied { parent: None, tool_use_id, path, created, hunks, .. } => {
            let count = |mark: char| hunks.iter().flat_map(|h| &h.lines).filter(|l| l.starts_with(mark)).count() as u32;
            R::FileEdited { tool_use_id: tool_use_id.clone(), path: path.clone(), created: *created, added: count('+'), removed: count('-') }
        }
        U::TestRun { parent: None, tool_use_id, command, run } => R::TestsRan { tool_use_id: tool_use_id.clone(), command: command.clone(), passed: run.passed, failed: run.failed, skipped: run.skipped },
        U::TurnDone { at, is_error, result, duration_ms, context_window, .. } => R::TurnDone { at: *at, is_error: *is_error, result: result.clone(), duration_ms: *duration_ms, context_window: *context_window },
        U::TurnStopping => R::TurnStopping,
        U::PermissionRequested { request_id, tool_name, input } => R::PermissionRequested { request_id: request_id.clone(), tool_name: tool_name.clone(), input: trimmed(input) },
        U::PermissionWithdrawn { request_id } => R::PermissionWithdrawn { request_id: request_id.clone() },
        U::PermissionResolved { request_id, allow, by } => R::PermissionResolved { request_id: request_id.clone(), allow: *allow, by: by.clone() },
        U::MergeProposed { name, .. } => R::NeedsDesktop { what: format!("{name} wants to merge its branch.") },
        U::AgentSetup { phase, .. } if phase == "failed" => R::NeedsDesktop { what: "An agent's setup failed.".into() },
        U::SessionStarted { session_id, .. } => R::SessionStarted { session_id: session_id.clone() },
        U::SessionEnded { code, .. } => R::SessionEnded { code: *code },
        U::AgentAsleep { asleep } => R::Asleep { asleep: *asleep },
        U::ConversationReset => R::ConversationReset,
        U::Compacting => R::Compacting,
        U::Compacted => R::Compacted,
        U::Commands { commands } => {
            let cut = |s: &str, n: usize| s.chars().take(n).collect::<String>();
            R::Commands { commands: commands.iter().take(COMMANDS_MAX).map(|c| RemoteCommand { name: cut(&c.name, 80), description: cut(&c.description, 200), argument_hint: cut(&c.argument_hint, 80) }).collect() }
        }
        U::ProviderChanged { .. } => R::Commands { commands: vec![] },
        U::Todos { parent: None, items } => R::Todos { items: items.iter().map(|t| RemoteTodo { content: t.content.clone(), status: t.status.clone(), active_form: t.active_form.clone() }).collect() },
        U::ContextUsed { tokens } => R::Context { tokens: *tokens, window: None },
        U::BackgroundTasks { tasks } => R::Background { tasks: tasks.iter().take(BACKGROUND_MAX).map(|t| t.description.chars().take(200).collect()).collect() },
        // Only the commands a phone started: what a command typed on the Mac prints stays there.
        U::ShellStarted { id, command } if phone_shell_id(id) => R::ShellStarted { id: id.clone(), command: command.clone() },
        U::ShellOutput { id, text } if phone_shell_id(id) => R::ShellOutput { id: id.clone(), text: text.clone() },
        U::ShellSecret { id, secret } if phone_shell_id(id) => R::ShellSecret { id: id.clone(), secret: *secret },
        U::ShellDone { id, code, stopped } if phone_shell_id(id) => R::ShellDone { id: id.clone(), code: *code, stopped: *stopped },
        // A subagent's insides: the phone shows the step that started it, not what it does.
        U::Thinking { parent: Some(_) } | U::TextDelta { parent: Some(_), .. } | U::AssistantText { parent: Some(_), .. } | U::ToolStarted { parent: Some(_), .. } | U::ToolFinished { parent: Some(_), .. } | U::EditApplied { parent: Some(_), .. } | U::TestRun { parent: Some(_), .. } => return None,
        // Lantern's own bookkeeping, and what only the desktop's panes show.
        U::AgentSetup { .. }
        | U::Retrying { .. }
        | U::TaskStarted { .. }
        | U::TaskEnded { .. }
        | U::AgentModel { .. }
        | U::AgentStarted { .. }
        | U::AgentProgress { .. }
        | U::AdvisorStarted { .. }
        | U::AdvisorDone { .. }
        | U::Offstream { .. }
        | U::ModelUsage { .. }
        | U::McpTools { .. }
        | U::Models { .. }
        | U::PermissionAutoAllowed { .. }
        | U::PermissionJudged { .. }
        | U::ShellStarted { .. }
        | U::ShellOutput { .. }
        | U::ShellDone { .. }
        | U::ShellSecret { .. }
        | U::AgentSpawned { .. }
        | U::AgentWake { .. }
        // Said of the chat in its listing instead (RemoteChat::auto_paused).
        | U::AutoPaused { .. }
        | U::ThreadParked { .. }
        | U::AgentMessage { .. }
        | U::AgentStopped { .. }
        | U::AgentMode { .. }
        | U::MergeResolved { .. }
        | U::ThreadClosed { .. }
        | U::ThreadSuggestions { .. }
        | U::ReviewTarget { .. }
        | U::Todos { parent: Some(_), .. }
        // The account's usage goes to the phone as a message of its own (ServerMessage::Plan), not as a chat's event.
        | U::ProviderUsage { .. }
        | U::PlanUsage { .. }
        | U::WeekUsage { .. }
        | U::Unknown { .. }
        | U::ParseError { .. } => return None,
    })
}

/// The longest text a prompt's input carries to the phone, per field: a Write's whole file would be megabytes.
pub const INPUT_TEXT_MAX: usize = 4000;
/// What ends a text cut to INPUT_TEXT_MAX.
pub const CUT: &str = "\n… (cut short: the rest is on your Mac)";

/// A prompt's input as the phone is shown it: every long text cut short. (Answering never sends this back: a question's
/// answers are checked against the input Claude sent, see answers.rs.)
pub fn trimmed(input: &serde_json::Value) -> serde_json::Value {
    use serde_json::Value;
    match input {
        Value::String(s) if s.len() > INPUT_TEXT_MAX => {
            let mut end = INPUT_TEXT_MAX;
            while !s.is_char_boundary(end) {
                end -= 1;
            }
            Value::String(format!("{}{CUT}", &s[..end]))
        }
        Value::Array(items) => Value::Array(items.iter().map(trimmed).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), trimmed(v))).collect()),
        other => other.clone(),
    }
}

/// Where a chat stands, as the phone lists it (the hub's ChatStatus).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum ChatStatus {
    NeedsYou,
    Working,
    Idle,
    Asleep,
    Ended,
}

impl From<super::hub::ChatStatus> for ChatStatus {
    fn from(s: super::hub::ChatStatus) -> Self {
        use super::hub::ChatStatus as H;
        match s {
            H::NeedsYou => Self::NeedsYou,
            H::Working => Self::Working,
            H::Idle => Self::Idle,
            H::Asleep => Self::Asleep,
            H::Ended => Self::Ended,
        }
    }
}

/// Earlier turns of a chat (the answer to Request::Earlier): `hidden` is how many still come before them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct EarlierPage {
    pub events: Vec<RemoteEvent>,
    pub hidden: u32,
}

/// What closing an agent would throw away, for the question a phone asks before it closes a team's chat (Request::CloseCheck).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteAgentLoss {
    /// The agent's slot (what Close's `agreed` is keyed by).
    pub slot: String,
    /// Files changed in its worktree and not committed.
    pub uncommitted: u32,
    /// Commits on its branch that aren't merged where it started from.
    pub unmerged_commits: u32,
    /// It has a worktree of its own to remove (an agent in the Lead's folder is only stopped).
    pub worktree: bool,
}

/// What closing a team's Lead or agent would throw away: each agent it closes (one for an agent, all of a Lead's for a Lead).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteCloseCheck {
    pub agents: Vec<RemoteAgentLoss>,
}

/// What a person agreed to lose when they closed an agent from a phone: CloseCheck's numbers, as they were shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteAgreed {
    pub uncommitted: u32,
    pub unmerged_commits: u32,
}

/// One chat in the phone's list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteChat {
    pub slot: String,
    pub title: Option<String>,
    /// The project's folder name (not its whole path).
    pub project: Option<String>,
    pub status: ChatStatus,
    #[ts(type = "number")]
    pub last_seq: u64,
    #[ts(type = "number")]
    pub active_at: u64,
    /// Ask or Auto, as the Mac's window says it is (None until it has said).
    #[serde(default)]
    pub permissions: Option<RemotePermissions>,
    /// The id of the preset (which models do what) the chat runs on, one of Controls' presets (None until the window has said).
    #[serde(default)]
    pub preset: Option<String>,
    /// The colour the Mac's window gives the chat's project, "#rrggbb": the phone shows the same (None from a Mac that doesn't say).
    #[serde(default)]
    pub project_color: Option<String>,
    /// Chat, Step by step or Team, as the Mac's window says (None until it has, or from a Mac that doesn't).
    #[serde(default)]
    pub workflow: Option<RemoteWorkflow>,
    /// What the chat runs on when that isn't Claude Code ("Codex", an endpoint's name), as the Mac's window says. None for a Claude chat,
    /// and from a Mac that doesn't say.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub provider: Option<String>,
    /// The id of the Claude account the chat runs on, one of Controls' `accounts`. None for the default login, for a chat on another
    /// provider, and from a Mac that doesn't say.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub account: Option<String>,
    /// One short line for the chat's row: the tool it is in while it works, else the last thing it said (None until it has done
    /// either, and from a Mac that doesn't say).
    #[serde(default)]
    #[ts(optional = nullable)]
    pub preview: Option<String>,
    /// What `preview` is: the name of the tool when it is that tool's step ("Bash", "mcp__x__y"), never its arguments (the phone then
    /// says what the tool does in words and shows none of the step); "" when it is the chat's own words or the hub's ("Thinking"). None
    /// when there is no preview, and from a Mac that doesn't say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub preview_tool: Option<String>,
    /// A change to its settings that waits for it (made while it worked): None when there is none, and from a Mac that doesn't say.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub pending: Option<RemotePending>,
    /// For a team's agent: the slot of the Lead it reports to, which the phone lists it under. None for any other chat, and from a
    /// Mac that doesn't say.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub lead: Option<String>,
    /// For a team's agent: its role as the Mac names it ("Reviewer"). None when it has none.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub role: Option<String>,
    /// This chat is its project's coordinator. Left out when it isn't, and from a Mac that doesn't say.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub coordinator: bool,
    /// On a coordinator (a Lead): its "Let it answer its threads' approvals" switch is on. Left out when it is off, and from a Mac that
    /// doesn't say (one whose Welcome lacks "answerapprovals").
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub answers_approvals: bool,
    /// A thread the user marked done on the Mac. Left out when it isn't.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub resolved: bool,
    /// On a coordinator (a Lead): the threads it suggested that wait for the user to start or dismiss. Left out when there are none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<RemoteThreadSuggestion>>")]
    pub suggestions: Vec<RemoteThreadSuggestion>,
    /// A thread whose merge proposal waits for the user (the merge itself is approved on the Mac). Left out when it doesn't.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub ready_to_merge: bool,
    /// Its session ended on its own, not because the user stopped it (the Mac shows an error banner). Left out when it didn't.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub failed: bool,
    /// It has had its cap of automatic turns in a row: its threads' notes wait until the user says Continue
    /// (`ContinueAutoTurns`) or writes to it. Only from a Mac whose Welcome lists "autoturns".
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub auto_paused: bool,
    /// The chat's conversation (Claude's session id), which stays the same when Lantern restarts and the chat comes back, while
    /// its slot is named afresh: a message a phone held for the chat finds it again by this. Left out when it isn't known yet
    /// (a chat that hasn't answered anything), and from a Mac that doesn't say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub session: Option<String>,
    /// For a thread, from a Mac whose Welcome lists "threadexperience": how far its own checklist has got and what it waits on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub progress: Option<RemoteThreadProgress>,
}

/// How far a thread's own checklist (its checklist_set plan) has got, for the pill on the threads line: counts and the step it is
/// on, never anything else the thread wrote. `parked`: its turn ended with a background job still running, so it waits on that
/// (`waiting_on` names the job).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteThreadProgress {
    pub done: u32,
    pub total: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub step: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub parked: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub waiting_on: Option<String>,
}

/// A thread's story, for the header over its conversation and for its Ready to merge sheet (Request::ThreadStory): what it is for,
/// when it started and on what, how far its checklist has got, what it reported of its tests, what its branch changes against its
/// base, the newest pictures it made, and, once its branch is proposed for merging, the proposal. Everything a thread wrote
/// (the goal, the steps, a verdict) is cut to a line or two and has no control characters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteThreadStory {
    pub slot: String,
    /// The thread's lasting id: `slot` is given to another thread once this one is closed and Lantern restarted. Sent back with
    /// CloseCheck and Close, so what is closed is the thread that was shown. None from an older Mac.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub thread: Option<String>,
    pub name: String,
    /// The first line of its brief.
    pub goal: String,
    /// When it started (ms since the epoch), when that is known.
    #[ts(type = "number | null")]
    pub started_ms: Option<u64>,
    pub model: Option<String>,
    pub branch: Option<String>,
    /// What its branch is compared with.
    pub base: Option<String>,
    pub steps: Vec<RemoteTodo>,
    /// The latest run of each test framework it reported, oldest framework first.
    pub tests: Vec<RemoteThreadTests>,
    /// Its branch against its base, and its loose work: None when git couldn't say.
    pub files_changed: Option<u32>,
    pub added: Option<u32>,
    pub removed: Option<u32>,
    /// The newest pictures it made and mentioned, inside its worktree or its scratchpad: newest first, at most six.
    pub images: Vec<RemoteThreadImage>,
    pub merge: Option<RemoteThreadMerge>,
    /// Once its branch is merged: how many bytes removing its worktree (with its build folders) and branch frees.
    #[ts(type = "number | null")]
    pub tidy_bytes: Option<u64>,
}

/// The counts of a test run a thread reported.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteThreadTests {
    pub framework: String,
    pub passed: u32,
    pub failed: u32,
}

/// A picture a thread made: `id` is what Request::ThreadPicture asks for it by.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteThreadImage {
    pub id: String,
    pub name: String,
}

/// A thread's branch as the coordinator proposed it for merging. `state`: "open" (waiting on the user), "merged" or "declined".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteThreadMerge {
    pub state: String,
    pub into: String,
    pub summary: String,
    pub commits: u32,
    pub files: Vec<RemoteThreadFile>,
    pub uncommitted: u32,
    /// What the coordinator's reviewer found, when it said (a line or two).
    pub verdict: Option<String>,
    /// Names this very proposal (the branch it goes into and what it showed): ApproveThreadMerge sends it back, and the Mac says no
    /// to a proposal that was made again since.
    pub token: String,
    /// What Lantern's own run of the project's tests says of the branch, as the Mac's merge card knows it.
    pub tests: Option<RemoteMergeTests>,
}

/// Lantern's own test run for a thread's merge (not the counts the thread reported: those are RemoteThreadTests).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteMergeTests {
    /// A run is going now.
    pub running: bool,
    /// How the last finished run went: "passed", "failed" or "timed_out"; none if it never ran.
    pub last: Option<String>,
    /// The branch (or its loose work) isn't what it was when that run ended.
    pub stale: bool,
    pub passed: Option<u32>,
    pub failed: Option<u32>,
    /// What the Mac's Merge button asks "merge anyway?" over: "running" or "failed" (a run on this very branch that did not pass); none
    /// when it merges with no question. ApproveThreadMerge's `confirmed` must say yes to merge over either.
    pub confirm: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteThreadFile {
    pub path: String,
    pub added: u32,
    pub removed: u32,
}

/// A thread a coordinator suggested, for the phone to start or dismiss (the brief it would start with stays on the Mac).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteThreadSuggestion {
    pub id: String,
    pub name: String,
    pub why: String,
}

/// When a change to a working chat's settings is made: `now` stops its turn first (and tells it to carry on), `finished` waits
/// for the turn to end by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum RemoteWhen {
    Now,
    Finished,
}

impl RemoteWhen {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Now => "now",
            Self::Finished => "finished",
        }
    }
}

/// A change waiting for a chat, as the Mac's window holds it: when it is made, what it is in words ("Auto, Step by step"), and
/// what it puts the chat on, so a phone shows the new value with the setting it changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemotePending {
    pub when: RemoteWhen,
    pub text: String,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub permissions: Option<RemotePermissions>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub workflow: Option<RemoteWorkflow>,
    #[serde(default)]
    #[ts(optional = nullable)]
    pub preset: Option<String>,
}

/// How a chat goes about its work: a plain conversation, one page at a time in a flavour (Build, Review, Debug or Design), or a
/// Lead running a team of agents. A phone can put a chat on Chat or Step by step; a team is started on the Mac.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum RemoteWorkflow {
    Chat,
    Steps,
    Team,
}

impl RemoteWorkflow {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "chat" => Some(Self::Chat),
            "steps" => Some(Self::Steps),
            "team" => Some(Self::Team),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Chat => "chat",
            Self::Steps => "steps",
            Self::Team => "team",
        }
    }
}

/// Ask or Auto: what a chat does about asking before it acts. A phone may ask for Auto only when the Mac's setting allows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum RemotePermissions {
    Ask,
    Auto,
}

impl RemotePermissions {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "ask" => Some(Self::Ask),
            "auto" => Some(Self::Auto),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ask => "ask",
            Self::Auto => "auto",
        }
    }
}

/// A preset of the Mac's Settings › Models, as a phone lists it: which model does what, in a chat.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemotePreset {
    /// What a phone sends back to choose it. The Mac only takes one it listed.
    pub id: String,
    pub name: String,
    /// One line about what it does: "Sonnet · Opus advisor · Haiku subagents".
    pub summary: String,
}

/// A place a chat can run besides Claude Code's own default, as a phone lists it: Claude Code, Codex when a phone can answer its
/// questions, or an endpoint the user set up. What a chat started here does is the Mac's; this is only what the phone shows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteProvider {
    /// What a phone sends back to choose it. The Mac only takes one it listed.
    pub id: String,
    pub name: String,
    /// It has an Auto mode. Without one a chat on it asks before it acts, whatever the phone asks for.
    pub auto: bool,
    /// The Mac's presets (which model does what, in Claude Code) apply to it. Without them the chat runs on the provider's own model.
    pub presets: bool,
}

/// A Claude account a chat may run on besides the user's own login, as a phone lists it (the default login is "no account" and is
/// always there). Only the id and the name: where its folder is and who it is signed in as stay on the Mac.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteAccount {
    /// What a phone sends back to choose it. The Mac only takes one it listed.
    pub id: String,
    pub name: String,
}

/// A Claude account's limits besides the default login's (a chat on it reported them): its name, its five-hour window and its
/// week, for a phone's Usage sheet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteAccountPlan {
    pub id: String,
    pub name: String,
    #[ts(type = "number | null")]
    pub used: Option<f64>,
    #[ts(type = "number | null")]
    pub resets_at: Option<u64>,
    #[ts(type = "number | null")]
    pub week_used: Option<f64>,
    #[ts(type = "number | null")]
    pub week_resets_at: Option<u64>,
}

/// A model a phone may start a chat on, as the window lists it: what to send back, its name, and the effort levels it takes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteModel {
    /// What a phone sends back to choose it. The Mac only takes one it listed.
    pub value: String,
    pub name: String,
    /// Empty: it has no effort setting.
    pub effort_levels: Vec<String>,
}

/// One provider's models: `provider` is its id as Controls' `providers` name it, or "claude" for Claude Code.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteModels {
    pub provider: String,
    pub models: Vec<RemoteModel>,
}

/// What a project's new chats run on when a phone chooses nothing, named as a phone shows it in place of "the project's own".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteProjectRun {
    /// The project's folder; None for every project without a choice of its own.
    #[ts(type = "string | null")]
    pub folder: Option<String>,
    /// Where it runs: a provider's id as Controls' `providers` name it, or "claude" for Claude Code.
    pub provider: String,
    /// What it runs on, in a word or two: the preset's name, else the model's ("Opus 5.5"). None when the Mac doesn't know yet.
    #[ts(type = "string | null")]
    pub model: Option<String>,
    /// The effort it runs at ("high"), when one is set. None: the provider's own.
    #[ts(type = "string | null")]
    pub effort: Option<String>,
}

/// What a phone may choose for a chat (the answer to Request::Controls).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct Controls {
    /// The Mac lets phones use Auto (Settings › Remote control). Off: Ask is the only choice, and the Mac refuses Auto.
    pub allow_auto: bool,
    pub presets: Vec<RemotePreset>,
    /// Where a chat may run, when the Mac has more than Claude Code to offer (empty: only Claude Code, as before). A Mac that
    /// doesn't say leaves it out, which reads as empty.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub providers: Option<Vec<RemoteProvider>>,
    /// Each provider's models, for a chat a phone starts (only from a Mac whose Welcome lists "newchatmodel"). A Mac that doesn't say
    /// leaves it out: the phone then offers no model.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub models: Option<Vec<RemoteModels>>,
    /// The Claude accounts a chat may run on besides the default login (only from a Mac whose Welcome lists "accounts"). Empty or
    /// left out: there is only the default login, and a phone shows no choice.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub accounts: Option<Vec<RemoteAccount>>,
    /// What each project's new chats run on when a phone chooses nothing (the one with no folder: every other project), so a
    /// phone names it instead of saying "the project's own". A Mac that doesn't say leaves it out.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub runs: Option<Vec<RemoteProjectRun>>,
}

/// A pairing code made for a phone to show another device (the answer to Request::PairOffer). Secret until it is used or has
/// expired: it is never logged, and the phone shows it only behind Face ID.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct PairOffer {
    /// The link the QR code holds (lantern://pair?…), for pasting where a camera can't scan it.
    pub link: String,
    /// When it stops working, in milliseconds since 1970.
    #[ts(type = "number")]
    pub expires_at: u64,
    /// The QR code's squares, one string per row: "1" a dark square, "0" a light one. No margin around it.
    pub modules: Vec<String>,
}

/// A piece of a picture (Request::ArtifactPicture).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteArtifactPicture {
    /// The piece's bytes in base64 (standard alphabet, no line breaks).
    pub data: String,
    /// Where in the whole picture this piece ends, in bytes: the next is asked from here, and at `total` there is no next.
    #[ts(type = "number")]
    pub next: u64,
    /// The whole picture's size in bytes, as it is sent.
    #[ts(type = "number")]
    pub total: u64,
    /// The mark of the picture this piece is of.
    pub version: String,
    /// "image/png", "image/jpeg", "image/gif", "image/webp" or "image/svg+xml".
    pub media_type: String,
}

/// A piece of an artifact's text (Request::ArtifactPiece), cut between characters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteArtifactPiece {
    pub text: String,
    /// Where in the whole text this piece ends, in bytes: the next is asked from here, and at `total` there is no next.
    #[ts(type = "number")]
    pub next: u64,
    /// The whole text's size in bytes.
    #[ts(type = "number")]
    pub total: u64,
    /// The mark of the text the piece is cut from: the same for the same words, another once they change.
    pub version: String,
}

/// One of a chat's folder's artifacts (`.lantern/artifacts/`), as the phone lists it: no path, only the name it asks for it by.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteArtifact {
    /// From the artifacts folder, with `/` between folders: `maps/auth.html`.
    pub name: String,
    /// "html", "svg", "markdown" or "mermaid".
    pub kind: String,
    /// Last changed, in milliseconds since 1970.
    #[ts(type = "number")]
    pub modified: u64,
    #[ts(type = "number")]
    pub size: u64,
}

/// A chat's project's pull requests, as the Mac's Pull requests tab lays them out (the window builds it, from the same code): yours,
/// those quiet for over a month, and the reviews asked of you. `empty` says why there is nothing (gh missing or logged out, not on
/// GitHub), and is None when there is a list, even an empty one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemotePulls {
    /// "owner/name" on GitHub.
    pub github: Option<String>,
    pub empty: Option<String>,
    pub sections: Vec<RemotePullSection>,
}

/// "Yours", "Quiet for over a month" (shown folded) or "Review requested".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemotePullSection {
    pub title: String,
    pub folded: bool,
    pub rows: Vec<RemotePullRow>,
}

/// One row: a pull request, or a stack of them (`rungs` set) that opens to its pull requests.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemotePullRow {
    pub key: String,
    /// The pull request's title, or a stack's ticket.
    pub title: String,
    /// A stack's ticket's own title (from Linear), when known.
    pub name: Option<String>,
    /// GitHub's page for a pull request (https://github.com/… only); None for a stack.
    pub url: Option<String>,
    /// The meta line's parts: "#138", "by @grace", "updated 1h ago".
    pub meta: Vec<String>,
    /// Where it stands ("Checks failing", "3 threads waiting on you"), and its tone: "bad", "you", "wait", "ready" or "quiet".
    pub word: String,
    pub tone: String,
    pub comments: u32,
    /// The step the row's button does, when there is one.
    pub step: Option<RemotePullStep>,
    /// A stack's: whether it can merge as one, and what stops it.
    pub headline: Option<RemotePullHeadline>,
    /// A stack's steps, shown when it is opened.
    pub steps: Vec<RemotePullStep>,
    /// A stack's pull requests, top first, down to the branch it merges into (`base`).
    pub rungs: Vec<RemotePullRung>,
    pub base: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemotePullHeadline {
    pub ready: bool,
    pub text: String,
}

/// A button: Request::PullStep sends its `key` back, and the Mac does the step it names, written there.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemotePullStep {
    pub key: String,
    pub label: String,
}

/// One pull request in an opened stack.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemotePullRung {
    pub number: u32,
    pub title: String,
    pub url: Option<String>,
    pub branch: String,
    pub word: String,
    pub tone: String,
    /// "2 threads waiting on you", when that isn't already its word.
    pub waiting: Option<String>,
}

/// One of a chat's project's dashboards (`.lantern/dashboards/`), as the phone shows it to be trusted: what each form runs, whole.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDashboard {
    /// The file's name in `.lantern/dashboards/`.
    pub file: String,
    pub title: Option<String>,
    /// SHA-256 of the bytes read: Request::DashboardTrust sends it back, and the Mac trusts only those bytes.
    pub hash: String,
    pub trusted: bool,
    /// What is wrong with a file that can't be used (then it can't be trusted either).
    pub problems: Vec<String>,
    pub commands: Vec<RemoteDashboardCommand>,
}

/// A command a dashboard runs: a form's button ("action") or what loads a select's options ("options", for `field`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDashboardCommand {
    /// The form's title, or its id.
    pub form: String,
    pub kind: String,
    pub field: Option<String>,
    /// The program and its arguments, as written (`~` expanded); `{field}` is that field's value.
    pub command: Vec<String>,
    /// Where the program is on the Mac, or why it wasn't found.
    pub program: Option<String>,
    pub error: Option<String>,
}

/// The answer to Request::ShipPrepare: the code the phone's next ShipStart for that offer must carry (good once, for two minutes).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteShipConfirm {
    pub nonce: String,
}

/// A project's release, as the phone's Ship card shows it (the Mac's own card is ship/service.rs `Card`; a phone gets less of it: no
/// commit ids, no commands' output, no install or roll back). Every text in it comes from the repository or a script, so the phone
/// shows it as plain words.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteShip {
    /// The project, as Request::Projects names it.
    pub folder: String,
    /// "none" (no recipe here), "untrusted" (the recipe has not been trusted: only the Mac does that), "ready", "running" or
    /// "finished" (a run is over and its card is not dismissed).
    pub state: String,
    pub title: String,
    pub next_version: Option<String>,
    pub next_build: Option<u32>,
    /// The version people get from the updater now.
    pub published: Option<String>,
    /// The version this Mac is running, and whether it is a build made from source (which says nothing about what is shipped).
    pub installed: String,
    pub installed_dev: bool,
    /// What the changes need: "none", "mac", "phone" or "both".
    pub needs: String,
    /// The Mac draft's state: "none", "building", "ready" or "failed", and a line for it.
    pub draft: String,
    pub draft_note: String,
    pub changes: Vec<RemoteShipChange>,
    pub more_changes: bool,
    pub problems: Vec<String>,
    /// Another release holds the lock, in words: why nothing can be started now.
    pub busy: Option<String>,
    /// A line for the person when there is nothing to start: the recipe's problem, or that it has to be trusted on the Mac.
    pub note: Option<String>,
    /// Which release the Mac would pick ("both", "mac" or "phone").
    pub recommended: Option<String>,
    /// What the phone may start now: the ships and the publish. Never an install or a roll back.
    pub offers: Vec<RemoteShipOffer>,
    pub run: Option<RemoteShipRun>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteShipChange {
    /// "feat" or "fix".
    pub kind: String,
    pub title: String,
    pub mac: bool,
    pub phone: bool,
}

/// Something the phone may start, and the token a start must carry: the Mac starts it only if it is still exactly what it showed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteShipOffer {
    /// "ship" or "publish".
    pub action: String,
    /// For a ship: "both", "mac" or "phone".
    pub which: Option<String>,
    pub token: String,
    pub version: Option<String>,
    pub build: Option<u32>,
    /// What it will run, in order, to be read before it is confirmed.
    pub steps: Vec<RemoteShipStep>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteShipStep {
    pub label: String,
    /// The exact command, with its values filled in.
    pub command: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteShipRun {
    pub action: String,
    pub which: Option<String>,
    pub version: Option<String>,
    pub build: Option<u32>,
    /// Seconds since 1970.
    pub started: u64,
    /// "running", "done", "failed" or "stopped".
    pub state: String,
    pub error: Option<String>,
    pub steps: Vec<RemoteShipRunStep>,
    /// What the step in progress printed last.
    pub line: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteShipRunStep {
    pub label: String,
    /// "waiting", "running", "done", "failed" or "skipped".
    pub state: String,
    pub secs: u64,
    pub error: Option<String>,
}

/// Which changes the phone's Changes pane shows, as the Mac's Changes tab names them: "This chat", "Uncommitted", "This branch".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum RemoteChangeScope {
    Chat,
    Uncommitted,
    Branch,
}

/// One changed file in a Changes view.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteChangedFile {
    /// Absolute, on the Mac.
    pub path: String,
    pub created: bool,
    pub deleted: bool,
    pub added: u32,
    pub removed: u32,
}

/// The answer to Request::Changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteChanges {
    pub files: Vec<RemoteChangedFile>,
    /// With the branch: what it is compared with ("main", "origin/main").
    pub base: Option<String>,
}

/// One item of the Mac's storage a phone may clear, as it is shown: no path, only what the user needs to decide. The phone sends
/// the ids back to clear them, and the Mac clears only those it still finds safe (see storage/phone.rs).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteStorageItem {
    pub id: String,
    /// "worktree", "build_output", "cache" or "simulator".
    pub kind: String,
    pub name: String,
    #[ts(type = "number")]
    pub bytes: u64,
    /// It goes to the Trash, so it takes no space back until the Trash is emptied.
    pub to_trash: bool,
    /// What it is, and how it comes back if it is cleared.
    pub note: String,
}

/// How the last clear a phone started went.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteStorageReport {
    pub ok: u32,
    pub failed: u32,
    #[ts(type = "number")]
    pub freed: u64,
    /// When it finished, in milliseconds since 1970.
    #[ts(type = "number")]
    pub at: u64,
}

/// The Mac's disk, and what a phone may clear from it (the answer to Request::Storage).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteStorage {
    #[ts(type = "number | null")]
    pub free_bytes: Option<u64>,
    #[ts(type = "number | null")]
    pub total_bytes: Option<u64>,
    /// When the last scan finished (ms since 1970); None before the first.
    #[ts(type = "number | null")]
    pub scanned_at: Option<u64>,
    pub scanning: bool,
    /// Where a scan has got to, while one runs.
    pub progress: String,
    /// A clear is running (the Storage tab's or a phone's).
    pub deleting: bool,
    /// The biggest items that are safe to clear.
    pub items: Vec<RemoteStorageItem>,
    /// How many more safe items there are than are listed (the Storage tab on the Mac has them).
    pub more: u32,
    pub report: Option<RemoteStorageReport>,
}

impl From<crate::storage::phone::PhoneView> for RemoteStorage {
    fn from(v: crate::storage::phone::PhoneView) -> Self {
        Self {
            free_bytes: v.free_bytes,
            total_bytes: v.total_bytes,
            scanned_at: v.scanned_at,
            scanning: v.scanning,
            progress: v.progress,
            deleting: v.deleting,
            items: v
                .items
                .iter()
                .map(|i| RemoteStorageItem { id: i.id.clone(), kind: crate::storage::phone::kind_name(i.kind).to_string(), name: i.name.clone(), bytes: i.bytes, to_trash: crate::storage::phone::to_trash(i), note: i.note.clone() })
                .collect(),
            more: v.more as u32,
            report: v.report.map(|r| RemoteStorageReport { ok: r.ok as u32, failed: r.failed as u32, freed: r.freed, at: r.at }),
        }
    }
}

impl From<super::hub::ChatInfo> for RemoteChat {
    fn from(c: super::hub::ChatInfo) -> Self {
        // An agent's own folder is its worktree: it is shown in its Lead's project.
        let folder = c.team.as_ref().and_then(|t| t.project.as_deref()).or(c.folder.as_deref());
        let project = folder.and_then(|f| std::path::Path::new(f).file_name()).map(|n| n.to_string_lossy().into_owned());
        let (lead, role) = c.team.map_or((None, None), |t| (Some(t.lead), t.role));
        Self { slot: c.slot, title: c.title, project, status: c.status.into(), last_seq: c.last_seq, active_at: c.active_at, permissions: c.permissions.as_deref().and_then(RemotePermissions::parse), preset: c.preset, project_color: c.color, workflow: c.workflow.as_deref().and_then(RemoteWorkflow::parse), provider: c.provider, account: c.account, preview: c.preview, preview_tool: c.preview_tool, pending: c.pending, lead, role, coordinator: c.coordinator, answers_approvals: c.answers_approvals, resolved: c.resolved, suggestions: c.suggestions, ready_to_merge: c.ready_to_merge, failed: c.failed, auto_paused: c.auto_paused, session: c.session_id, progress: c.progress }
    }
}

/// The one project the Mac's sidebar shows on its own (its One project): the phone shows only its chats, under a banner in `color`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteSingle {
    /// The project's folder, as RemoteProject's `id` (what Request::SetSingle names).
    pub project: String,
    /// The folder's name: the chats whose `project` is this are the project's.
    pub name: String,
    /// The colour the Mac gives it, "#rrggbb" (None from a window that didn't say).
    pub color: Option<String>,
}

/// A project a phone may start a chat in: one the user already works in on this Mac (a chat open there, or a recent one).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteProject {
    /// What the phone sends back to start a chat there: the project's folder. The Mac decides whether it is one.
    pub id: String,
    /// The folder's name, for showing.
    pub name: String,
}

/// What a suggestion would do if the user chose it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum SuggestionTarget {
    /// Send `message` to an open chat.
    Continue { slot: String },
    /// Start a chat in a project (a Projects id) with `message`.
    NewChat { project: String, project_name: String },
}

/// One thing Claude suggests doing next. It only ever fills in a draft the user can change: nothing is sent by itself.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct Suggestion {
    pub id: String,
    pub title: String,
    /// One short sentence: why this.
    pub why: String,
    /// The draft message, in the user's voice.
    pub message: String,
    pub target: SuggestionTarget,
}

/// The answer to Request::Suggest.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct Suggestions {
    pub items: Vec<Suggestion>,
    /// When they were made (ms since the epoch).
    #[ts(type = "number")]
    pub generated_at: u64,
}

/// The chat a phone started, once it is open on the Mac.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct StartedChat {
    pub slot: String,
}

/// A prompt waiting on the user, in any chat (the home screen's stack, oldest first).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct Waiting {
    pub slot: String,
    pub chat_title: Option<String>,
    pub request_id: String,
    pub tool_name: String,
    #[ts(type = "unknown")]
    pub input: serde_json::Value,
    #[ts(type = "number")]
    pub at: u64,
}

/// Your work as the Mac's window has it (see remote/work.rs): every piece of the user's work, from an issue or branch to its release, and
/// the step each waits on. The window works it out (git, GitHub and Linear are asked on the Mac); the phone only shows it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteWork {
    /// Linear is connected: paths start at the issue.
    pub issues: bool,
    /// The window has read the repositories it shows: before that (its first answer isn't in, or no project is open) "nothing open" would
    /// only be a guess.
    pub looked: bool,
    /// Repositories GitHub answered for without saying whose account is the user's: their pull requests can't be told apart, so none is listed.
    pub blind: Vec<String>,
    /// Blocked first, then what is yours, then the rest, as the Desk lists them.
    pub items: Vec<RemoteWorkItem>,
}

/// One piece of work. Every word is what git, GitHub or Linear said, cut short; the phone shows it and never sends it anywhere.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteWorkItem {
    /// What Request::WorkStep names.
    pub key: String,
    /// The repository's short name.
    pub repo: String,
    pub title: String,
    /// issue, local, pr, checks, review, merge or release: where its path is.
    pub stage: String,
    /// bad, wait, you, move, local, todo, ready or done: its colour.
    pub tone: String,
    /// Where it is, in a few words ("Checks failing").
    pub word: String,
    /// One quiet line. A time in it is `{ago}`, which the phone fills from `at` (so a line doesn't change every minute).
    pub meta: String,
    #[ts(type = "number | null")]
    pub at: Option<u64>,
    #[ts(type = "number | null")]
    pub number: Option<u64>,
    /// The Linear project it is the work of (the feature), and its issue's identifier.
    pub feature: Option<String>,
    pub issue: Option<String>,
    /// The pull request's or issue's page: an https link on github.com or linear.app, nothing else.
    pub url: Option<String>,
    /// Changes when it moves on: a step is asked for with the sig it was shown with, and refused if it moved.
    pub sig: String,
    /// Only a next step, not listed under where things stand.
    pub step_only: bool,
    /// ready (merged, waiting for a release) or done: several of a kind in one list fold into one line.
    #[serde(default)]
    pub fold: Option<String>,
    pub next: Option<RemoteWorkNext>,
    /// Its Linear issue's page, beside `url` (which is the pull request's when it has one): both are offered on its details.
    #[serde(default)]
    pub issue_url: Option<String>,
    /// Its branch, as git or GitHub has it.
    #[serde(default)]
    pub branch: Option<String>,
    /// Where it sits in a stack of pull requests.
    #[serde(default)]
    pub stack: Option<RemoteWorkStack>,
    /// The chat open on the Mac in a folder on its branch: the one working on it, which the phone can open.
    #[serde(default)]
    pub chat: Option<RemoteWorkChat>,
}

/// A chat open on the Mac, by its slot and title.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteWorkChat {
    pub slot: String,
    pub title: String,
}

/// A pull request's place in a stack: each is based on the branch of the one below.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteWorkStack {
    /// The bottom one's number: what the stack is known by.
    #[ts(type = "number")]
    pub id: u64,
    /// 1 at the bottom.
    pub pos: u32,
    /// How tall the stack is.
    pub of: u32,
    /// The number of the one it is based on (none at the bottom).
    #[ts(type = "number | null")]
    pub on: Option<u64>,
}

/// What an item waits on. The words of the message a chat is sent stay on the Mac.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteWorkNext {
    /// What to do, before the item's name ("Fix failing checks on").
    pub what: String,
    /// Yours to decide (a merge, a publish, a release): the chat prepares it and asks on an approval card.
    pub yours: bool,
    /// The button's word.
    pub button: String,
    /// Goes around a rule (merging a pull request nobody approved): the button is drawn in a warning colour.
    #[serde(default)]
    pub warn: bool,
}

/// Work web Claude sent from claude.ai, waiting for the user's Run (the Mac's Run card, see webclaude/store.rs).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteWebCard {
    /// What Request::WebRun names it by.
    pub id: String,
    /// The design canvas's title, or "Work for <project>" for work with no design.
    pub title: String,
    /// The canvas's claude.ai link or title; empty for work with no design.
    pub canvas: String,
    /// What web Claude asks the chat to do.
    pub message: String,
    /// The project it runs in (one of Request::Projects' ids), when web Claude or the canvas named one; none: the user picks.
    pub project: Option<String>,
    /// That project's name, for showing.
    pub project_name: Option<String>,
    /// An answer to a question a chat left web Claude: it goes back to that chat (`chat`).
    pub answer: bool,
    /// The chat it goes to, when it is known.
    pub chat: Option<String>,
    /// When web Claude sent it (ms since the epoch).
    #[ts(type = "number")]
    pub at: u64,
}

/// The answer to Request::WorkStep: what the Mac did with the step.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteWorkStep {
    /// "sent" (to a chat already open) or "started" (a new chat).
    pub kind: String,
    /// The chat's title, or the project's name for a new chat.
    pub to: String,
}

/// The Desk as the Mac's window has it (see remote/desk.rs): its Desks, and a card for each answer that finished in their chats.
/// What each chat is doing now is the chat list's (`RemoteChat`), and what waits on the user is ListWaiting's.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDesk {
    /// The first is home: it has every project no other Desk has.
    pub desks: Vec<RemoteDeskInfo>,
    /// Oldest first, the newest only.
    pub cards: Vec<RemoteDeskCard>,
}

/// One Desk: a named set of projects, with their open chats.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDeskInfo {
    pub id: String,
    pub name: String,
    /// The open chats on it.
    pub slots: Vec<String>,
    /// The projects a message on it may start a chat in (`id` is the folder, as Projects gives it).
    pub projects: Vec<RemoteProject>,
}

/// An answer that finished, in one of a Desk's chats.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDeskCard {
    pub key: String,
    pub desk: String,
    pub slot: String,
    pub title: String,
    /// The project (and the team, for a team's Lead).
    pub project: String,
    /// When what started it was sent (ms), when known.
    #[ts(type = "number | null")]
    pub at: Option<u64>,
    /// What was said to start it, on one line; `auto`: by Claude going on by itself, not by the user.
    pub asked: String,
    pub auto: bool,
    /// The start of Claude's last words in it.
    pub said: String,
    /// "done", "failed" or "stopped".
    pub outcome: String,
}

/// Where a message typed on a phone's Desk goes (the answer to Request::DeskRoute). The phone sends it there itself, as it would
/// from the chat or the New chat sheet: the Mac only decides.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum RemoteDeskRoute {
    /// One of the Desk's open chats.
    Chat { slot: String },
    /// A new chat in one of the Desk's projects (a Projects id), in Chat or Step by step.
    Start { project: String, workflow: RemoteWorkflow },
    /// The user picks: the likeliest of the Desk's chats (`unsure`: the router couldn't tell or couldn't be asked, so a new chat is
    /// offered too).
    Ask { slots: Vec<String>, unsure: bool },
    /// The message asked which chat has something: past chats of the Desk's projects that say it, newest first (`failed`: the
    /// search couldn't be done).
    Search { terms: String, hits: Vec<RemoteDeskHit>, failed: bool },
    /// The message asked how something stands: the Desk's own answer (Markdown, with [1], [2] for its `sources`, in order), made
    /// from the Desk's chats about `terms`. No sources: no chat talks about it. `error`: why there is no answer.
    Answer { terms: String, text: String, sources: Vec<RemoteDeskHit>, error: Option<String> },
}

/// An earlier exchange on a phone's Desk, as the phone tells it: what the user said, and what came of it in a few words.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDeskExchange {
    pub you: String,
    pub desk: String,
}

/// What the Desk says back to a message typed on a phone's Desk (the answer to Request::DeskTalk), and what it does with it, as
/// RemoteDeskRoute (None: it only replied). `say` is plain text, only ever shown to the user.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDeskTalk {
    pub say: String,
    pub route: Option<RemoteDeskRoute>,
}

/// What came back from the chat a phone's Desk message went to (the answer to Request::DeskReply). `done` false: its turn hasn't
/// finished yet. `off`: the chat runs on another provider than Claude, so nothing said there is summed up. `summary`: a sentence
/// or two (None with `error` when it couldn't be made); `full`: Claude's last words in the turn, for "Show full answer".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDeskReply {
    pub done: bool,
    pub failed: bool,
    pub off: bool,
    pub summary: Option<String>,
    pub full: String,
    pub error: Option<String>,
}

/// A past chat a Desk's search found.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteDeskHit {
    pub title: String,
    pub project: String,
    #[ts(type = "number")]
    pub updated_ms: u64,
    /// Where it says it, a line.
    pub snippet: String,
    /// The open chat it is, when it is open (a phone opens only those).
    pub slot: Option<String>,
}

/// What a phone may ask. Nothing else is accepted: no commands, no files (not what Claude read from them either), no settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(tag = "op", rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum Request {
    ListChats,
    ListWaiting,
    /// Events of the chat after number `after` from now on (0: from what is kept).
    /// `epoch`: the one Welcome gave when the phone got event `after`. Numbers start again each time Lantern starts, so
    /// from another epoch (or a number Lantern hasn't reached) the phone gets a Reset instead.
    Subscribe {
        slot: String,
        #[ts(type = "number")]
        after: u64,
        #[ts(type = "number")]
        epoch: u64,
    },
    /// The turns before the `hidden` ones a Reset left out (counted from the first), a page at a time.
    Earlier { slot: String, hidden: u32 },
    Unsubscribe { slot: String },
    /// `client_id`: the phone's own id for the message, so it can match the hub's copy to the one it shows.
    /// `images`: pictures to go with it (the text may then be empty). Only sent to a Mac whose Welcome lists "images" in
    /// `features`: an older Mac would send the words without them and say nothing.
    Send {
        slot: String,
        text: String,
        client_id: String,
        #[serde(default)]
        #[ts(optional)]
        images: Option<Vec<RemoteImage>>,
    },
    Interrupt { slot: String },
    /// `answers`: a question's answers (AskUserQuestion), by question. A phone never sends a tool's input: Lantern adds
    /// the answers to the input Claude sent (see answers.rs).
    Answer {
        slot: String,
        request_id: String,
        allow: bool,
        message: Option<String>,
        answers: Option<std::collections::BTreeMap<String, String>>,
    },
    Wake { slot: String },
    /// One picture of a waiting Variations card (`index`, from 0), as a RemoteImage (a JPEG at most 1568 px). Only with "shapeitlive".
    PermissionImage { slot: String, request_id: String, index: u32 },
    /// One picture of a sent message (`record`: its UserText's; `count`: how many pictures that message had; `index`, from 0),
    /// as a RemoteImage (a JPEG at most 1568 px). A record two messages were joined into holds more than `count`: the
    /// message's own are its last, and an earlier one (which has no record of its own) is given its own from there when the
    /// counts show which they are. `null`: the Mac never will have that picture (the record lacks it, or it can't be sent, or
    /// the message was never written down and nothing runs or waits to run in the chat). An error may pass (not written down
    /// yet, busy, the chat not open). Only the pictures in the chat's own transcript;
    /// never a path. Only with "messagepictures".
    MessagePicture { slot: String, record: String, index: u32, count: u32 },
    /// Turns one knob of a waiting Knobs card in the running app, and answers with a `RemoteKnobValue` (what the app has now: it
    /// clamps to its own range). Only with "shapeitlive".
    TweakSet { slot: String, request_id: String, id: String, value: f64 },
    /// Plays the waiting Knobs card's animation again in the running app. Only with "shapeitlive".
    TweakReplay { slot: String, request_id: String },
    /// What the running app looks like, for a Knobs card whose input says `preview`: one picture of its screen, or with `replay`
    /// the animation played again and filmed. Answers with a `RemoteTweakPreview`. Only with "shapeitlive".
    TweakPreview { slot: String, request_id: String, replay: bool },
    /// Closes a chat on the Mac, as closing it in the window's sidebar does (its conversation stays in History). Refused while
    /// the chat is working or waiting on someone (stop it first), and for a team's Lead or agent (the window decides that).
    /// Only sent to a Mac whose Welcome lists "close" in `features`: an older Mac ends the connection at a request it doesn't know.
    ///
    /// A team's Lead or agent is closed only with `agreed`: what CloseCheck said each of its agents would throw away, which the
    /// person was shown and accepted (none: nothing may be lost). An agent is stopped, its worktree and branch removed and its Lead
    /// told; a Lead closes with every agent, the agents first. Measured again on the Mac: more than was agreed is refused. A team's
    /// chat may be closed while it works (it is stopped). Only with "teamclose" in `features`.
    ///
    /// `thread`: the lasting id of the thread that was shown (RemoteThreadStory). Refused when `slot` is another one by now.
    Close {
        slot: String,
        #[serde(default)]
        #[ts(optional)]
        thread: Option<String>,
        #[serde(default)]
        #[ts(optional)]
        agreed: Option<std::collections::BTreeMap<String, RemoteAgreed>>,
    },
    /// What closing a team's Lead or agent would throw away: for an agent, its own work; for a Lead, each of its agents'. Answered
    /// with a RemoteCloseCheck (no agents for a chat that isn't a team's). Only sent to a Mac whose Welcome lists "teamclose".
    /// `thread`: as for Close.
    CloseCheck {
        slot: String,
        #[serde(default)]
        #[ts(optional)]
        thread: Option<String>,
    },
    /// Names a chat, as the History menu's Rename does on the Mac (the name beats every other title, and the window's chat takes it
    /// too). Refused for a chat that has no conversation yet, and for a name with nothing in it.
    /// Only sent to a Mac whose Welcome lists "rename" in `features`: an older Mac ends the connection at a request it doesn't know.
    Rename { slot: String, title: String },
    /// Makes a chat of the project in `folder` (one of Request::Projects' ids) its coordinator: the Mac's window picks (or starts) the
    /// Lead and takes the project's open chats under it as threads. Only sent to a Mac whose Welcome lists "coordinator" in `features`.
    StartCoordinator { folder: String },
    /// The user starts the thread suggestion `id` of the coordinator `slot` (RemoteChat's `suggestions`): it runs in a worktree with
    /// the coordinator's brief. Answered with the new thread's slot. Only sent to a Mac whose Welcome lists "coordinator".
    StartSuggestedThread { slot: String, id: String },
    /// The user dismisses the thread suggestion `id` of the coordinator `slot`. Only sent to a Mac whose Welcome lists "coordinator".
    DismissSuggestedThread { slot: String, id: String },
    /// Marks the thread `slot` (a chat that has a Lead) done, or open again: a resolved thread folds away. The Mac's window keeps it.
    /// Only sent to a Mac whose Welcome lists "coordinator".
    ResolveThread { slot: String, resolved: bool },
    /// The story of the thread `slot` (a RemoteThreadStory): its goal, steps, facts, pictures and merge proposal. Answered with it. Only
    /// sent to a Mac whose Welcome lists "threadexperience".
    ThreadStory { slot: String },
    /// One of the pictures of that story, by the id the story gave it: answered with a RemoteImage (at most `IMAGE_BYTES_MAX`). Only
    /// sent to a Mac whose Welcome lists "threadexperience".
    ThreadPicture { slot: String, id: String },
    /// The user approves the merge their coordinator proposed for the thread `slot`, as Merge on the Mac's card does (the Mac
    /// merges exactly what the proposal showed, and says no if the branch changed). Only sent to a Mac whose Welcome lists
    /// "threadexperience" and "mergeconfirm" (an older phone, which sends no `token`, is told to update). `token` is the open proposal's (RemoteThreadMerge's): a different or missing one is refused. `confirmed` says
    /// yes to "merge anyway?" over tests that are running or failed on this branch (RemoteMergeTests' `confirm`); without it the Mac
    /// refuses then.
    ApproveThreadMerge {
        slot: String,
        #[serde(default)]
        token: String,
        #[serde(default)]
        confirmed: bool,
    },
    /// Turns the coordinator `slot`'s "Let it answer its threads' approvals" on or off (RemoteChat's `answers_approvals`). It works only while
    /// the chat's Permissions are Auto, and the Mac says nothing different when they aren't. Only sent to a Mac whose Welcome lists
    /// "answerapprovals".
    SetAnswerApprovals { slot: String, on: bool },
    /// The projects a chat may be started in from the phone.
    Projects,
    /// Starts a chat in `project` (one of Projects' ids) with `text` as its first message, without switching what the Mac's
    /// window shows. It starts on Ask unless `permissions` says Auto and the Mac lets phones use Auto, whatever the project's
    /// Permissions were; `preset` (one of Controls' ids) is the models it runs on, else the project's own.
    NewChat {
        project: String,
        text: String,
        #[serde(default)]
        permissions: Option<RemotePermissions>,
        #[serde(default)]
        preset: Option<String>,
        /// Step by step, or else a plain Chat. A team is started on the Mac.
        #[serde(default)]
        workflow: Option<RemoteWorkflow>,
        /// One of Controls' `providers` ids: where it runs, else the project's own. Never sent unless Controls listed it (and left out,
        /// not null, when nothing was chosen, so a Mac that doesn't know the field is never sent it).
        #[serde(default)]
        #[ts(optional)]
        provider: Option<String>,
        /// Pictures to go with the first message: only sent to a Mac whose Welcome lists "newchatimages" (left out, not null, when
        /// there are none, as `provider` is).
        #[serde(default)]
        #[ts(optional)]
        images: Option<Vec<RemoteImage>>,
        /// One of Controls' `models` for where it runs, else the project's own; never with a `preset`, which is a model of its own
        /// for each role. Only sent to a Mac whose Welcome lists "newchatmodel" (left out, not null, when nothing was chosen).
        #[serde(default)]
        #[ts(optional)]
        model: Option<String>,
        /// One of the effort levels its model (or, with none chosen, its provider) takes; never with a `preset`. As `model` is sent.
        #[serde(default)]
        #[ts(optional)]
        effort: Option<String>,
        /// One of Controls' `accounts` ids: the Claude account it runs on, else the default login. Only sent to a Mac whose Welcome
        /// lists "accounts" (left out, not null, when nothing was chosen). Refused with a provider other than Claude Code.
        #[serde(default)]
        #[ts(optional)]
        account: Option<String>,
        /// The phone's own id for this start (letters, digits and "-"; only to a Mac whose Welcome lists "newchatstart"). Asked again
        /// with the same id, the Mac answers with the chat it made for it, never a second one. With it, `text` may be empty: the chat
        /// starts with no message and the phone sends the first one itself.
        #[serde(default)]
        #[ts(optional)]
        start_id: Option<String>,
    },
    /// What a phone may choose: whether Auto is allowed, and the presets. Only sent to a Mac that said it has them
    /// (Welcome's `features`): an older Mac ends the connection at a request it doesn't know.
    Controls,
    /// Provider-neutral settings and operations, only sent when Welcome lists "conversation".
    ///
    /// `when`, for a change to a chat that is working (only to a Mac whose Welcome lists "switchbusy"): `now` stops it, changes it
    /// and tells it to carry on; `finished` changes it once its turn ends. Left out, a busy chat's change is refused, as before.
    /// The same goes for SetPermissions, SetPreset and SetWorkflow.
    ConversationSettings {
        slot: String,
        #[ts(type = "{ provider?: string; model?: string | null; effort?: string | null } | null")]
        change: Option<serde_json::Value>,
        #[serde(default)]
        #[ts(optional)]
        when: Option<RemoteWhen>,
    },
    ConversationAction { slot: String, action: String },
    /// Puts a chat on Ask or Auto (its claude restarts on the same session). Refused for Auto unless the Mac lets phones use
    /// it, and while the chat is working or waiting on someone: the restart would drop what it is doing.
    SetPermissions {
        slot: String,
        permissions: RemotePermissions,
        #[serde(default)]
        #[ts(optional)]
        when: Option<RemoteWhen>,
    },
    /// Puts a chat on one of Controls' presets (its claude restarts on the same session), under the same conditions.
    SetPreset {
        slot: String,
        preset: String,
        #[serde(default)]
        #[ts(optional)]
        when: Option<RemoteWhen>,
    },
    /// Moves a chat to one of Controls' `accounts` (`account` null: the default login). Its claude restarts on the same conversation,
    /// which the other account reads again from the start. Only while the chat is idle (never held for later), and never
    /// a thread (it runs on its coordinator's account) or a chat on another provider than Claude Code. A chat with threads takes
    /// them along: one that is busy follows once it rests. Only sent to a Mac whose Welcome lists "accounts", and for a chat with
    /// threads "threadaccounts".
    SetAccount { slot: String, account: Option<String> },
    /// Continue for a chat paused after its cap of automatic turns (RemoteChat::auto_paused): it counts again, and the notes
    /// that waited go to it, once and in order. Only sent to a Mac whose Welcome lists "autoturns".
    ContinueAutoTurns { slot: String },
    /// A phone wants highlights for this chat, or no longer does (no phone asks for that yet). Claude is told with the next
    /// message, so nothing restarts; only a Claude chat is. Only sent to a Mac whose Welcome lists "highlights".
    SetHighlights { slot: String, on: bool },
    /// Puts a chat on Chat or Step by step (its claude restarts on the same session), under the same conditions. Not a team's
    /// Lead, and not onto Team: a team is started and left on the Mac. Only sent to a Mac whose Welcome lists "workflow".
    SetWorkflow {
        slot: String,
        workflow: RemoteWorkflow,
        #[serde(default)]
        #[ts(optional)]
        when: Option<RemoteWhen>,
    },
    /// What Claude would do next, from the recent chats: up to three drafts. Made by a short call to a small model, so
    /// they are kept for a while and shared by every phone; `refresh` asks again (not within a minute of the last time).
    Suggest { refresh: bool },
    /// What Claude would do next in this one chat, from its last few turns: up to three drafts, made by a Sonnet call and
    /// kept per chat for a while (see suggest.rs); `refresh` asks again. Only sent to a Mac whose Welcome lists "cruise".
    Cruise { slot: String, refresh: bool },
    /// One file's diff, as unified-diff text: from the chat's start, or (`scope`, only to a Mac whose Welcome lists
    /// "changescopes") against the last commit or where the branch left the default one. Without a scope: the chat's.
    Diff {
        slot: String,
        path: String,
        #[serde(default)]
        #[ts(optional)]
        scope: Option<RemoteChangeScope>,
    },
    /// The files changed in one of the Changes pane's views, as RemoteChanges: what the chat changed (its edits and what
    /// changed beside them, as the Mac's Changes tab lists it), everything uncommitted, or the branch's commits. Only sent to a
    /// Mac whose Welcome lists "changescopes".
    Changes { slot: String, scope: RemoteChangeScope },
    /// A reviewed file's diff, as unified-diff text: in the pull request or branch the chat is reviewing (its last review_target
    /// call), or, when it isn't reviewing anything, the chat's own change to it (as Diff). `path` is as the review's page names
    /// it, relative to the repository or absolute in it. Only sent to a Mac whose Welcome lists "reviewdiff".
    ReviewDiff { slot: String, path: String },
    /// The artifacts in the chat's folder (`.lantern/artifacts/`), newest first, as a list of RemoteArtifact. Only sent to a Mac
    /// whose Welcome lists "artifacts" in `features`: an older Mac ends the connection at a request it doesn't know.
    Artifacts { slot: String },
    /// One artifact's text, by the `name` Artifacts listed: Markdown and Mermaid as written; HTML and SVG with what makes a page
    /// reach a server on its own taken out (artifacts.rs `defuse`), for the phone to draw with scripts off. At most 1 MB: a page
    /// of any size comes by ArtifactPiece.
    ArtifactRead { slot: String, name: String },
    /// One piece of what ArtifactRead gives, of a page of any size, answered with a RemoteArtifactPiece: the text from byte
    /// `from` of it on. `version` is the mark of the text the earlier pieces came from (none for the first): when the Mac's is
    /// another, the answer starts that one over from the beginning, under its own mark. The phone asks for the next piece once
    /// the last has arrived. Only sent to a Mac whose Welcome lists "artifactpieces".
    ArtifactPiece {
        slot: String,
        name: String,
        #[ts(type = "number")]
        from: u64,
        #[serde(default)]
        #[ts(optional)]
        version: Option<String>,
        /// The phone shows the pictures lying beside a page: its `<img>`s that name one link `lantern-picture:` instead of being
        /// switched off, and it asks for each with ArtifactPicture. Only sent to a Mac whose Welcome lists "artifactpictures".
        #[serde(default)]
        #[ts(optional)]
        pictures: Option<bool>,
    },
    /// One piece of a picture lying beside a page, answered with a RemoteArtifactPicture: `name` is its path from
    /// `.lantern/artifacts/`, `from` and `version` are as for ArtifactPiece, and `width` is the most pixels the phone shows a
    /// picture across (a wider one is narrowed first). Only sent to a Mac whose Welcome lists "artifactpictures".
    ArtifactPicture {
        slot: String,
        name: String,
        #[ts(type = "number")]
        from: u64,
        #[serde(default)]
        #[ts(optional)]
        version: Option<String>,
        width: u32,
    },
    /// The files of the chat's folder whose path best matches `query` (by name first), as a list of paths from the folder:
    /// at most files.rs PHONE_FIND_MAX, never one where keys or passwords are kept (files.rs `phone_secret`). Only sent to a
    /// Mac whose Welcome lists "files".
    FileFind { slot: String, query: String },
    /// One file's text, by a path FileFind gave: only inside the chat's folder (not through a link out of it), never a secret,
    /// at most files.rs PHONE_READ_MAX, and text. The phone shows it to pick lines from for a message ("Add code").
    FileRead { slot: String, path: String },
    /// What a finished step of the chat printed (a command's output, a skill's, a helper's report, an MCP tool's), as text,
    /// cut to STEP_OUTPUT_MAX. Never what Claude read from a file or the web (hub.rs `output_may_be_read`). Only what the Mac
    /// still keeps of the chat: an older step may be gone, which is an error. Only sent to a Mac whose Welcome lists "output".
    StepOutput { slot: String, tool_use_id: String },
    /// Runs `command` (what was typed after "!") in the chat's folder, as the window's own "!" mode does: in a terminal of its
    /// own, outside claude. `id` is the phone's id for it (see `phone_shell_id`); its output comes back as the chat's
    /// ShellStarted, ShellOutput, ShellSecret and ShellDone events. The phone asks the user first, with the exact command
    /// shown: each command is one deliberate swipe. Refused for a chat that is asleep. Only sent to a Mac whose Welcome lists
    /// "shell" in `features`: an older Mac ends the connection at a request it doesn't know.
    Shell { slot: String, id: String, command: String },
    /// Types `text` and Enter into the running command `id`: the reply to what it asked (a password, a code, y/n).
    ShellInput { slot: String, id: String, text: String },
    /// Stops the running command `id` and what it started.
    ShellStop { slot: String, id: String },
    /// A new one-time pairing code for another device (the QR code the Mac's own Show a pairing code makes), so a phone that is
    /// already paired can show it to a second device when the Mac is out of reach. Any code the Mac's window is showing stops
    /// working. Only sent to a Mac whose Welcome lists "pair" in `features`: an older Mac ends the connection at a request it
    /// doesn't know.
    PairOffer,
    /// The Mac's disk and the items of it that are safe to clear (see RemoteStorage). Only sent to a Mac whose Welcome lists
    /// "storage" in `features`: an older Mac ends the connection at a request it doesn't know.
    Storage,
    /// Starts a scan of the Mac's storage, in the background (the answer is at once; ask Storage to see how it goes).
    StorageScan,
    /// Clears the items with these ids (ones Storage listed) that are still safe to clear on the Mac now, in the background:
    /// the answer is how many were started and about how many bytes. The Mac decides what is safe, never the phone, and
    /// ignores any id that isn't (a Review or Blocked item, a project, the Trash). Refused for a scan older than an hour. The
    /// phone asks Face ID and a swipe first, with the list shown.
    StorageClear { ids: Vec<String> },
    /// The user's own to-do list for a project (a folder Projects lists, or the token a reminder's push named it by), as RemoteUserTodos.
    /// Not Claude's plan (RemoteEvent::Todos). Only sent to a Mac whose Welcome lists "todos" in `features`.
    Todos { project: String },
    /// One change to that list, by the user on the phone; the answer is the list after it.
    TodoEdit { project: String, edit: RemoteTodoEdit },
    /// The token Expo's push service delivers this phone's notifications with.
    PushToken { token: String },
    /// The key the phone made for the words of its notifications (32 bytes, standard base64): the Mac encrypts what a prompt
    /// asks with it, the phone's notification extension decrypts it, and Apple carries only what it can't read. Sent again each
    /// time the phone connects, since it replaces the one before. Only sent to a Mac whose Welcome lists "pushkey" in `features`.
    PushKey { key: String },
    /// What the phone shows on its lock screen: the card for the chat it last messaged (`card`, None when there is none now)
    /// and the token for starting one by push (`start_token`). The whole state each time: it replaces what was said before.
    /// Only sent to a Mac whose Welcome lists "liveactivity" in `features`.
    LiveActivity {
        #[serde(default)]
        #[ts(optional)]
        start_token: Option<String>,
        #[serde(default)]
        #[ts(optional)]
        card: Option<RemoteLiveCard>,
    },
    /// The Desk as the Mac's window has it, as RemoteDesk (also pushed as ServerMessage::Desk when it changes, to a phone that said
    /// "desk"). Only sent to a Mac whose Welcome lists "desk" in `features`.
    Desk,
    /// Where `text`, typed on the phone's Desk `desk`, goes (RemoteDeskRoute): one quick call to a small model on the Mac, shown the
    /// Desk's chats as data. Nothing is sent: the phone sends the user's words there itself. A "which chat had…" answer brings
    /// the title and a line of past chats of the Desk's projects, closed ones too (History's search, as on the Mac's Desk).
    DeskRoute { desk: String, text: String },
    /// The Desk talks (RemoteDeskTalk): what it says back to `text`, typed on the phone's Desk `desk`, given the last few
    /// `history` exchanges there, and what it does with it (as DeskRoute does). Only sent to a Mac whose Welcome lists "desktalk".
    DeskTalk { desk: String, text: String, history: Vec<RemoteDeskExchange> },
    /// What came back from chat `slot` of Desk `desk` to the Desk message `text` sent there after the chat's event `after`
    /// (RemoteDeskReply): the turn it started, once finished, summed up. Only sent to a Mac whose Welcome lists "desktalk".
    DeskReply {
        desk: String,
        slot: String,
        text: String,
        #[ts(type = "number")]
        after: u64,
    },
    /// Shows only `project` (one of Request::Projects' ids) on the Mac's sidebar and on every phone that follows it, or every project
    /// again (None). The window does it, and says so back as ServerMessage::Single. Only sent to a Mac whose Welcome lists "single".
    SetSingle { project: Option<String> },
    /// Your work as the Mac's window has it, as RemoteWork (also pushed as ServerMessage::Work when it changes, to a phone that said
    /// "work"). Only sent to a Mac whose Welcome lists "work" in `features`.
    Work,
    /// Does the step of the item `key` as the Desk's button does (RemoteWorkStep): the Mac sends a message it wrote to the chat on the
    /// item's branch, or starts a chat on Ask. The phone sends no words, only the `sig` it was shown the item with: a step that
    /// moved on since, or was sent already, is refused.
    WorkStep { key: String, sig: String },
    /// Asks the Mac to look at git, GitHub and Linear again (it won't more than every 15 seconds).
    WorkRefresh,
    /// The work web Claude sent that waits for the user's Run, oldest first, as RemoteWebCard (also pushed as ServerMessage::WebCards
    /// when it changes, to a phone that said "webclaude"). Only sent to a Mac whose Welcome lists "webclaude".
    WebCards,
    /// Runs (`run`) or declines the web card `id`, as its Run card on the Mac does: in `project` (one of Projects' ids) when the user
    /// picked one, else the card's own. A card that was answered already, on the Mac or another phone, is refused. Only sent to a Mac
    /// whose Welcome lists "webclaude".
    WebRun {
        id: String,
        run: bool,
        #[serde(default)]
        project: Option<String>,
    },
    /// The chat's project's pull requests, as RemotePulls; `fresh` asks GitHub again rather than what the Mac kept (it won't more
    /// than every 15 seconds). Only sent to a Mac whose Welcome lists "pulls".
    Pulls {
        slot: String,
        #[serde(default)]
        fresh: bool,
    },
    /// Does the step behind a Pull requests button: the phone sends only the `key` it was shown; the Mac looks again and writes the
    /// message itself (to the chat on that branch, or a new one). A step that is gone since is refused. The answer is what the Mac
    /// did, as a sentence. Only sent to a Mac whose Welcome lists "pulls".
    PullStep { slot: String, key: String },
    /// The chat's project's dashboards, as a list of RemoteDashboard. Only sent to a Mac whose Welcome lists "dashboards".
    Dashboards { slot: String },
    /// Trusts the dashboard `file` as the phone showed it: `hash` must be what the file holds now. The phone asks Face ID first.
    /// Only sent to a Mac whose Welcome lists "dashboards".
    DashboardTrust { slot: String, file: String, hash: String },
    /// A project's release card (a RemoteShip), for a project of Request::Projects. Only sent to a Mac whose Welcome lists "ship", by a
    /// phone that said "ship" in its Hello.
    Ship { folder: String },
    /// Starts a ship or a publish of the project, as the offer the phone showed: `action` is "ship" or "publish" (anything else is
    /// refused), `which` is for a ship, and `token` is the offer's. The phone asks Face ID first. Only sent to a Mac that lists "ship".
    ShipStart {
        folder: String,
        action: String,
        #[serde(default)]
        #[ts(optional)]
        which: Option<String>,
        token: String,
        /// The one-time code Request::ShipPrepare gave for exactly this folder and token, for this phone, in the last two minutes.
        /// Used once: a start without a fresh one is refused, so an offer's token alone (which only describes the offer) starts nothing.
        nonce: String,
    },
    /// Asks the Mac for the one-time code a ShipStart must carry: the phone asks it right after its Face ID, for the offer `token` of
    /// `folder`. The answer is a RemoteShipConfirm. A new ask replaces the phone's earlier code. Only sent to a Mac that lists "ship".
    ShipPrepare { folder: String, token: String },
    /// Stops the project's release that is running. Only sent to a Mac that lists "ship".
    ShipStop { folder: String },
    /// Registers (or with no token, forgets) the push token of the phone's Ship Live Activity for the project: the Mac pushes the run's
    /// progress to it, and its end says whether Publish is waiting. Only sent to a Mac that lists "ship".
    ShipLive {
        folder: String,
        #[serde(default)]
        #[ts(optional)]
        token: Option<String>,
    },
    /// Insights for a stretch of time (crate::insights::Insights): where the usage goes, what got done, how the user works, whether
    /// the savings work. Only sent to a Mac whose Welcome lists "insights".
    Insights { range: crate::insights::InsightsRange },
}

/// The user's own to-dos for one project, kept on the Mac (see todos.rs). `project` is the key a reminder names and the phone
/// sends back; `name` is the project's folder name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteUserTodos {
    pub project: String,
    pub name: String,
    pub items: Vec<RemoteUserTodo>,
}

/// One of the user's to-dos. `due_date` is "YYYY-MM-DD" and `due_time` "HH:MM", the Mac's local time; `overdue` is the Mac's
/// word for it now.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteUserTodo {
    pub id: String,
    pub title: String,
    pub note: Option<String>,
    pub done: bool,
    pub due_date: Option<String>,
    pub due_time: Option<String>,
    pub overdue: bool,
    /// Claude added it (open) or ticked it (done).
    pub by_claude: bool,
    #[ts(type = "number | null")]
    pub snoozed_until: Option<u64>,
}

/// What a phone may change on a to-do list. `until` is ms since 1970.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(tag = "op", rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum RemoteTodoEdit {
    Add {
        title: String,
        #[serde(default)]
        due_date: Option<String>,
        #[serde(default)]
        due_time: Option<String>,
    },
    Done { id: String, done: bool },
    Snooze {
        id: String,
        #[ts(type = "number")]
        until: u64,
    },
    Delete { id: String },
}

/// A phone's card on its lock screen, which the Mac keeps right with pushes to Apple.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct RemoteLiveCard {
    /// The chat the card is for; empty for a summary card.
    pub slot: String,
    /// The card's own push token, as Apple gave it to the phone (hex).
    pub token: String,
    /// The project's name, as the card shows it.
    pub project: String,
    /// When the turn it shows began (ms since the epoch).
    #[ts(type = "number")]
    pub since: u64,
    /// The card is about every chat (what is working, what needs you, what finished), not one (a Mac that lists
    /// "livesummary"); `slot` and `project` mean nothing then.
    #[serde(default)]
    #[ts(optional)]
    pub summary: Option<bool>,
}

/// A phone's message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum ClientMessage {
    /// `device_name`: the name the phone goes by on the Mac's device list (its first pairing sets it).
    /// `features`: what the phone can read beyond protocol 1 (see PHONE_EXTRAS); an older phone says nothing.
    Hello {
        protocol: u32,
        app_version: String,
        device_name: String,
        #[serde(default)]
        features: Vec<String>,
    },
    Request {
        #[ts(type = "number")]
        id: u64,
        request: Request,
    },
}

/// Lantern's message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum ServerMessage {
    /// The answer to Hello. `protocol` differs from the phone's: it stops and says which side to update.
    /// `epoch`: this run of Lantern's (see Request::Subscribe).
    Welcome {
        protocol: u32,
        app_version: String,
        mac_name: String,
        #[ts(type = "number")]
        epoch: u64,
        /// The addresses the Mac can be reached at now, local ones first then Tailscale's: the phone keeps them in place
        /// of what the QR code said, so a Mac whose address changed (or that joined Tailscale) is still found.
        #[serde(default)]
        hosts: Vec<String>,
        /// What this Mac can do beyond protocol 1, by name ("controls": Request::Controls and what goes with it). A Mac that
        /// is older says nothing, and a phone doesn't ask it for what it hasn't got.
        #[serde(default)]
        features: Vec<String>,
        /// The public `name:port` a paired phone can reach this Mac at from anywhere, while the Mac's "Reach this Mac from
        /// anywhere" is on (see anywhere.rs): dialled over TLS, beside `hosts`. A phone keeps what the latest welcome says,
        /// none included.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        anywhere: Option<String>,
    },
    /// The answer to request `id`: `ok` with its result, or `error` with why (for the user).
    Response {
        #[ts(type = "number")]
        id: u64,
        #[ts(type = "unknown")]
        ok: Option<serde_json::Value>,
        error: Option<String>,
    },
    Event {
        slot: String,
        #[ts(type = "number")]
        seq: u64,
        event: RemoteEvent,
    },
    /// The chat `slot` from its start (the transcript, then what is kept), to show in place of what the phone had: when it
    /// first subscribes, or was too far behind. It comes in pages: page 0 starts over, later pages add to it, and `done`
    /// is the last. Live events follow from `seq`.
    /// `hidden`: how many earlier turns it leaves out (the last ones come first; Request::Earlier brings the rest).
    Reset {
        slot: String,
        #[ts(type = "number")]
        seq: u64,
        page: u32,
        done: bool,
        hidden: u32,
        events: Vec<RemoteEvent>,
    },
    /// The chat list changed (a chat opened, closed, or moved on).
    Chats { chats: Vec<RemoteChat> },
    /// Independent provider account snapshots. Only sent to a phone that advertised "provider_usage".
    ProviderUsage { usage: Vec<crate::ui_event::ProviderUsage> },
    /// The subscription's five-hour window (and its weekly one, when known), for the whole account: `used` from 0 to 1, `resets_at` in unix seconds, and the
    /// CLI's status for it ("allowed", "allowed_warning", "rejected"). Sent when it first connects and when it changes, and
    /// only to a phone that said "extras".
    Plan {
        #[serde(default)]
        #[ts(optional, type = "number | null")]
        updated_at: Option<u64>,
        used: f64,
        #[ts(type = "number | null")]
        resets_at: Option<u64>,
        status: String,
        /// The weekly window, when the Mac knows it: how much of it (0 to 1) and when it resets. An older phone ignores both.
        #[serde(default)]
        #[ts(optional)]
        week_used: Option<f64>,
        #[serde(default)]
        #[ts(optional, type = "number | null")]
        week_resets_at: Option<u64>,
        /// The other Claude accounts' limits, each its own (the fields above are the default login's). An older phone ignores it.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[ts(optional, as = "Option<Vec<RemoteAccountPlan>>")]
        accounts: Vec<RemoteAccountPlan>,
        /// The default login hasn't said its limits yet (every chat so far ran on another account): `used`, `resets_at` and
        /// `status` above stand for nothing, and only `accounts` is to be read. An older phone ignores it.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[ts(optional, as = "Option<bool>")]
        default_unseen: bool,
    },
    /// The Desk changed (see Request::Desk). Only sent to a phone that said "desk".
    Desk { desk: RemoteDesk },
    /// The Mac's One project (None: every project), when it first connects once the window has said one, and when it changes.
    /// Only sent to a phone that said "single".
    Single { single: Option<RemoteSingle> },
    /// Your work changed (see Request::Work). Only sent to a phone that said "work".
    Work { work: RemoteWork },
    /// The work web Claude sent that waits for the user's Run changed (see Request::WebCards). Only sent to a phone that said
    /// "webclaude".
    WebCards { cards: Vec<RemoteWebCard> },
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui_event::Hunk;

    #[test]
    fn what_an_older_phone_or_mac_says_still_reads() {
        // An older phone starts a chat with no say in the mode or preset: it is Ask, the project's own models.
        let old: Request = serde_json::from_str(r#"{"op":"new_chat","project":"/p","text":"hi"}"#).unwrap();
        assert_eq!(old, Request::NewChat { project: "/p".into(), text: "hi".into(), permissions: None, preset: None, workflow: None, provider: None, images: None, model: None, effort: None, account: None, start_id: None });
        // An older Mac's chat list and Welcome have neither field.
        let chat: RemoteChat = serde_json::from_str(r#"{"slot":"a","title":null,"project":null,"status":"idle","last_seq":1,"active_at":2}"#).unwrap();
        assert_eq!((chat.permissions, chat.preset, chat.project_color, chat.workflow, chat.provider), (None, None, None, None, None));
        // An older Mac's Controls has no providers: only Claude Code, as before.
        let controls: Controls = serde_json::from_str(r#"{"allow_auto":true,"presets":[]}"#).unwrap();
        assert!(controls.providers.unwrap_or_default().is_empty());
        let welcome: ServerMessage = serde_json::from_str(r#"{"type":"welcome","protocol":1,"app_version":"0.1.53","mac_name":"M","epoch":3}"#).unwrap();
        assert!(matches!(welcome, ServerMessage::Welcome { features, .. } if features.is_empty()));
    }

    fn picture(media_type: &str, bytes: &[u8]) -> RemoteImage {
        use base64::Engine;
        RemoteImage { media_type: media_type.into(), data: base64::engine::general_purpose::STANDARD.encode(bytes) }
    }
    const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0, 16, b'J', b'F', b'I', b'F'];
    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0];
    const WEBP: &[u8] = b"RIFF\x10\0\0\0WEBPVP8 ";

    #[test]
    fn a_phones_pictures_are_taken_only_when_they_are_what_they_say() {
        assert!(check_images(&[]).is_ok());
        assert!(check_images(&[picture("image/jpeg", JPEG), picture("image/png", PNG), picture("image/webp", WEBP), picture("image/gif", b"GIF89a....")]).is_ok());
        // The bytes are looked at, not the phone's word: a script, or one kind of picture called another, is refused.
        assert!(check_images(&[picture("image/png", b"#!/bin/sh\nrm -rf ~")]).unwrap_err().contains("isn't the kind"));
        assert!(check_images(&[picture("image/png", JPEG)]).unwrap_err().contains("isn't the kind"));
        assert!(check_images(&[picture("image/svg+xml", b"<svg onload=x>")]).is_err());
        assert!(check_images(&[picture("image/jpeg", WEBP)]).is_err());
        assert!(check_images(&[picture("image/webp", b"RIFF\x10\0\0\0WAVEfmt ")]).is_err(), "a RIFF that isn't WebP");
        // Not base64, or not whole, or nothing.
        for data in ["not base64!!", "/9j/4AAQ\n", "", "A"] {
            assert!(check_images(&[RemoteImage { media_type: "image/jpeg".into(), data: data.into() }]).is_err(), "{data:?}");
        }
    }

    #[test]
    fn a_phones_pictures_are_few_and_small() {
        let jpeg = picture("image/jpeg", JPEG);
        assert!(check_images(&vec![jpeg.clone(); IMAGES_MAX]).is_ok());
        assert!(check_images(&vec![jpeg.clone(); IMAGES_MAX + 1]).unwrap_err().contains("at most"));
        let sized = |n: usize| {
            let mut bytes = JPEG.to_vec();
            bytes.resize(n, 0);
            picture("image/jpeg", &bytes)
        };
        assert!(check_images(&[sized(IMAGE_BYTES_MAX)]).is_ok());
        assert!(check_images(&[sized(IMAGE_BYTES_MAX + 1)]).is_err());
        // Each is fine, together they are not.
        assert!(check_images(&[sized(IMAGE_BYTES_MAX), sized(IMAGES_TOTAL_MAX - IMAGE_BYTES_MAX)]).is_ok());
        assert!(check_images(&[sized(IMAGE_BYTES_MAX), sized(IMAGES_TOTAL_MAX - IMAGE_BYTES_MAX + 1)]).unwrap_err().contains("together"));
        // A huge string is refused before it is decoded.
        assert!(check_images(&[RemoteImage { media_type: "image/jpeg".into(), data: "A".repeat(IMAGE_BYTES_MAX * 2) }]).unwrap_err().contains("too big"));
        // The most a message may hold fits the channel with room to spare.
        const { assert!(IMAGES_TOTAL_MAX / 3 * 4 + (64 << 10) < crate::remote::secure::MAX_MESSAGE) };
    }

    #[test]
    fn only_the_count_of_a_messages_pictures_reaches_a_phone_and_old_requests_still_read() {
        let sent = UiEvent::UserText { text: "look".into(), at: None, sent_by: Some("p".into()), images: 2, record: None };
        assert!(matches!(to_remote(&sent), Some(RemoteEvent::UserText { images: Some(2), .. })));
        let json = serde_json::to_string(&to_remote(&sent).unwrap()).unwrap();
        assert!(!json.contains("base64") && !json.contains("data"), "{json}");
        assert!(matches!(to_remote(&UiEvent::UserText { text: "x".into(), at: None, sent_by: None, images: 0, record: None }), Some(RemoteEvent::UserText { images: None, .. })));
        // A phone with no pictures says nothing of them.
        let old: Request = serde_json::from_str(r#"{"op":"send","slot":"a","text":"hi","client_id":"c1"}"#).unwrap();
        assert_eq!(old, Request::Send { slot: "a".into(), text: "hi".into(), client_id: "c1".into(), images: None });
        assert!(FEATURES.contains(&"images"));
    }

    #[test]
    fn the_lock_screen_card_request_reads_with_either_part_missing_and_the_feature_is_listed() {
        let bare: Request = serde_json::from_str(r#"{"op":"live_activity"}"#).unwrap();
        assert_eq!(bare, Request::LiveActivity { start_token: None, card: None });
        let card: Request = serde_json::from_str(r#"{"op":"live_activity","card":{"slot":"a","token":"ab","project":"p","since":5}}"#).unwrap();
        assert_eq!(card, Request::LiveActivity { start_token: None, card: Some(RemoteLiveCard { slot: "a".into(), token: "ab".into(), project: "p".into(), since: 5, summary: None }) });
        assert!(FEATURES.contains(&"liveactivity"));
    }

    #[test]
    fn a_messages_picture_is_asked_by_its_id_and_the_id_goes_only_with_pictures() {
        let id = "0b1c2d3e-0000-4000-8000-000000000001";
        let asked = format!(r#"{{"op":"message_picture","slot":"a","record":"{id}","index":1,"count":2}}"#);
        let ask: Request = serde_json::from_str(&asked).unwrap();
        assert_eq!(ask, Request::MessagePicture { slot: "a".into(), record: id.into(), index: 1, count: 2 });
        assert!(FEATURES.contains(&"messagepictures") && FEATURES.contains(&MESSAGE_PICTURES));
        let sent = |images| UiEvent::UserText { text: "x".into(), at: None, sent_by: None, images, record: Some(id.into()) };
        assert!(matches!(to_remote(&sent(2)), Some(RemoteEvent::UserText { record: Some(r), .. }) if r == id));
        assert!(matches!(to_remote(&sent(0)), Some(RemoteEvent::UserText { record: None, .. })));
    }

    #[test]
    fn a_picture_of_a_card_is_a_request_only_a_mac_that_lists_shapeitlive_takes() {
        let ask: Request = serde_json::from_str(r#"{"op":"permission_image","slot":"a","request_id":"v1","index":2}"#).unwrap();
        assert_eq!(ask, Request::PermissionImage { slot: "a".into(), request_id: "v1".into(), index: 2 });
        assert_eq!(serde_json::to_value(&ask).unwrap(), serde_json::json!({"op": "permission_image", "slot": "a", "request_id": "v1", "index": 2}));
        assert!(FEATURES.contains(&"shapeitlive") && FEATURES.contains(&SHAPE_IT_LIVE));
        // A picture's index is a number, never a negative or a word.
        assert!(serde_json::from_str::<Request>(r#"{"op":"permission_image","slot":"a","request_id":"v1","index":-1}"#).is_err());
    }

    #[test]
    fn turning_a_knob_or_replaying_is_a_request_of_a_mac_that_lists_shapeitlive() {
        let set: Request = serde_json::from_str(r#"{"op":"tweak_set","slot":"a","request_id":"k1","id":"radius","value":12.5}"#).unwrap();
        assert_eq!(set, Request::TweakSet { slot: "a".into(), request_id: "k1".into(), id: "radius".into(), value: 12.5 });
        assert_eq!(serde_json::to_value(&set).unwrap(), serde_json::json!({"op": "tweak_set", "slot": "a", "request_id": "k1", "id": "radius", "value": 12.5}));
        let replay: Request = serde_json::from_str(r#"{"op":"tweak_replay","slot":"a","request_id":"k1"}"#).unwrap();
        assert_eq!(replay, Request::TweakReplay { slot: "a".into(), request_id: "k1".into() });
        let look: Request = serde_json::from_str(r#"{"op":"tweak_preview","slot":"a","request_id":"k1","replay":true}"#).unwrap();
        assert_eq!(look, Request::TweakPreview { slot: "a".into(), request_id: "k1".into(), replay: true });
        // A knob takes a number, never a word.
        assert!(serde_json::from_str::<Request>(r#"{"op":"tweak_set","slot":"a","request_id":"k1","id":"radius","value":"big"}"#).is_err());
        let now = RemoteKnobValue { value: 4.0 };
        assert_eq!(serde_json::to_value(now).unwrap(), serde_json::json!({"value": 4.0}));
    }

    #[test]
    fn a_card_of_versions_or_knobs_is_a_note_for_a_phone_that_cannot_read_it_and_any_other_prompt_is_not() {
        let card = |tool: &str| UiEvent::PermissionRequested { request_id: "r".into(), tool_name: tool.into(), input: serde_json::json!({"title": "t"}) };
        for tool in ["Variations", "Knobs"] {
            assert!(matches!(to_remote_caps(&card(tool), true, true, false), Some(RemoteEvent::PermissionRequested { .. })), "{tool} as it is");
            assert!(matches!(to_remote_caps(&card(tool), true, false, false), Some(RemoteEvent::NeedsDesktop { .. })), "{tool} told as a note");
        }
        for tool in ["Bash", "Approval", "AskUserQuestion"] {
            assert!(matches!(to_remote_caps(&card(tool), true, false, false), Some(RemoteEvent::PermissionRequested { .. })), "{tool} is not held back");
        }
    }

    #[test]
    fn a_push_key_is_a_request_only_a_mac_that_lists_pushkey_takes() {
        let key: Request = serde_json::from_str(r#"{"op":"push_key","key":"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="}"#).unwrap();
        assert_eq!(key, Request::PushKey { key: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=".into() });
        assert!(FEATURES.contains(&"pushkey"));
    }

    #[test]
    fn a_chat_says_its_mode_and_preset_and_only_the_two_modes_are_taken() {
        let info = |p: Option<&str>| crate::remote::hub::ChatInfo { slot: "a".into(), title: None, folder: None, session_id: None, status: crate::remote::hub::ChatStatus::Idle, last_seq: 0, active_at: 0, permissions: p.map(String::from), preset: Some("max".into()), color: None, workflow: None, provider: None, account: None, preview: None, preview_tool: None, pending: None, team: None, coordinator: false, answers_approvals: false, resolved: false, suggestions: vec![], ready_to_merge: false, auto_paused: false, failed: false, progress: None };
        let auto = RemoteChat::from(info(Some("auto")));
        assert_eq!((auto.permissions, auto.preset.as_deref()), (Some(RemotePermissions::Auto), Some("max")));
        assert_eq!(RemoteChat::from(info(Some("ask"))).permissions, Some(RemotePermissions::Ask));
        assert_eq!(RemoteChat::from(info(Some("bypass"))).permissions, None);
        assert!(serde_json::from_str::<Request>(r#"{"op":"set_permissions","slot":"a","permissions":"bypass"}"#).is_err());
    }

    #[test]
    fn only_the_commands_a_phone_started_are_sent_to_a_phone_that_can_read_them() {
        let events = |id: &str| {
            [
                UiEvent::ShellStarted { id: id.into(), command: "ls".into() },
                UiEvent::ShellOutput { id: id.into(), text: "a\n".into() },
                UiEvent::ShellSecret { id: id.into(), secret: true },
                UiEvent::ShellDone { id: id.into(), code: Some(0), stopped: false },
            ]
        };
        let sent = |id: &str| events(id).iter().map(|e| to_remote_for(e, true)).collect::<Vec<_>>();
        assert_eq!(
            sent("ph-abcd1234"),
            vec![
                Some(RemoteEvent::ShellStarted { id: "ph-abcd1234".into(), command: "ls".into() }),
                Some(RemoteEvent::ShellOutput { id: "ph-abcd1234".into(), text: "a\n".into() }),
                Some(RemoteEvent::ShellSecret { id: "ph-abcd1234".into(), secret: true }),
                Some(RemoteEvent::ShellDone { id: "ph-abcd1234".into(), code: Some(0), stopped: false }),
            ]
        );
        // What a command typed on the Mac prints (it may be anything) stays there, whoever is looking.
        for id in ["sh1", "run-1", "ph-ab"] {
            assert!(sent(id).iter().all(Option::is_none), "{id}");
        }
        // A phone that can't read extras is sent none of it.
        assert!(events("ph-abcd1234").iter().all(|e| to_remote_for(e, false).is_none()));
        assert!(FEATURES.contains(&"shell"));
        // The phone shows its Desk only to a Mac that lists it: without it the Desk stays hidden on every phone.
        assert!(FEATURES.contains(&PHONE_DESK));
        // Your work: the phone shows its tab only to a Mac that lists it.
        assert!(FEATURES.contains(&PHONE_WORK));
        // The Desk that talks: a phone only asks a Mac that lists it (its own tests mock the list, so it is checked here).
        assert!(FEATURES.contains(&DESK_TALK));
        // One project: a phone follows the Mac's only when the Mac lists it.
        assert!(FEATURES.contains(&PHONE_SINGLE));
        assert!(phone_shell_id("ph-abcd1234") && phone_shell_id(&format!("ph-{}", "a".repeat(28))));
        assert!(!phone_shell_id(&format!("ph-{}", "a".repeat(29))) && !phone_shell_id("ph-abc") && !phone_shell_id("ph-ab-cd12") && !phone_shell_id(""));
    }

    #[test]
    fn the_commands_plan_and_usage_are_sent_to_a_phone_that_can_read_them_and_to_no_other() {
        let todos = UiEvent::Todos { parent: None, items: vec![crate::ui_event::Todo { content: "a".into(), status: "pending".into(), active_form: "doing a".into() }] };
        let sent = RemoteEvent::Todos { items: vec![RemoteTodo { content: "a".into(), status: "pending".into(), active_form: "doing a".into() }] };
        assert_eq!(to_remote_for(&todos, true), Some(sent));
        assert_eq!(to_remote_for(&todos, false), None);
        assert_eq!(to_remote_for(&UiEvent::Todos { parent: Some("t".into()), items: vec![] }, true), None, "a subagent's plan stays with it");
        let context = UiEvent::ContextUsed { tokens: 90_000 };
        assert_eq!(to_remote_for(&context, true), Some(RemoteEvent::Context { tokens: 90_000, window: None }));
        assert_eq!(to_remote_for(&context, false), None);
        // The account's usage is a message of its own, never a chat's event.
        assert_eq!(to_remote_for(&UiEvent::PlanUsage { used: 0.5, resets_at: Some(1), status: "allowed".into() }, true), None);
        // What was already sent is sent whatever the phone says.
        let said = UiEvent::AssistantText { parent: None, block_id: "b".into(), text: "hi".into(), at: None };
        assert!(to_remote_for(&said, false).is_some());
    }

    #[test]
    fn a_long_list_of_commands_is_cut_to_a_short_message() {
        let command = |i: usize| crate::ui_event::SlashCommand { name: format!("c{i}"), description: "d".repeat(500), argument_hint: String::new() };
        let Some(RemoteEvent::Commands { commands }) = to_remote(&UiEvent::Commands { commands: (0..COMMANDS_MAX + 50).map(command).collect() }) else { panic!("commands") };
        assert_eq!((commands.len(), commands[0].description.chars().count()), (COMMANDS_MAX, 200));
    }

    #[test]
    fn a_hello_with_no_features_still_reads() {
        let hello: ClientMessage = serde_json::from_str(r#"{"type":"hello","protocol":1,"app_version":"1","device_name":"P"}"#).unwrap();
        assert!(matches!(hello, ClientMessage::Hello { features, .. } if features.is_empty()));
        // And a newer phone's: a feature or a field this Mac has never heard of is passed over.
        let newer = r#"{"type":"hello","protocol":1,"app_version":"1","device_name":"P","features":["widgets","from_later"],"from_later":{"a":1}}"#;
        let hello: ClientMessage = serde_json::from_str(newer).unwrap();
        assert!(matches!(hello, ClientMessage::Hello { features, .. } if features == ["widgets", "from_later"]));
    }

    #[test]
    fn export_bindings_are_where_the_phone_reads_them() {
        assert!(BINDINGS.ends_with("shared/protocol/generated/"));
    }

    #[test]
    fn the_phone_sees_the_main_thread_and_not_a_subagents_insides() {
        let main = UiEvent::TextDelta { parent: None, block_id: "b".into(), text: "hi".into() };
        assert_eq!(to_remote(&main), Some(RemoteEvent::TextDelta { block_id: "b".into(), text: "hi".into() }));
        let sub = UiEvent::TextDelta { parent: Some("t".into()), block_id: "b".into(), text: "hi".into() };
        assert_eq!(to_remote(&sub), None);
        assert_eq!(to_remote(&UiEvent::Thinking { parent: Some("t".into()) }), None);
    }

    #[test]
    fn an_edit_is_sent_as_counts_and_a_steps_output_not_at_all() {
        let edit = UiEvent::EditApplied {
            parent: None,
            tool_use_id: "t1".into(),
            path: "/p/a.rs".into(),
            created: false,
            hunks: vec![Hunk { old_start: 1, old_lines: 2, new_start: 1, new_lines: 3, lines: vec![" a".into(), "-b".into(), "+c".into(), "+d".into()] }],
            original: Some("secret".into()),
        };
        assert_eq!(to_remote(&edit), Some(RemoteEvent::FileEdited { tool_use_id: "t1".into(), path: "/p/a.rs".into(), created: false, added: 2, removed: 1 }));
        let done = UiEvent::ToolFinished { parent: None, tool_use_id: "t1".into(), is_error: false, output: "a lot of output".into() };
        assert!(!serde_json::to_string(&to_remote(&done).unwrap()).unwrap().contains("output"));
    }

    #[test]
    fn a_stop_reaches_the_phone_before_what_it_leaves_behind() {
        assert_eq!(to_remote(&UiEvent::TurnStopping), Some(RemoteEvent::TurnStopping));
        // A compaction is told to the phone from start to end, to a phone that can't read extras too.
        assert_eq!(to_remote_for(&UiEvent::Compacting, false), Some(RemoteEvent::Compacting));
        assert_eq!(to_remote_for(&UiEvent::Compacted, false), Some(RemoteEvent::Compacted));
        // A phone that can't read extras still reads it: it changes what it does with the error result that follows.
        assert_eq!(to_remote_for(&UiEvent::TurnStopping, false), Some(RemoteEvent::TurnStopping));
    }

    #[test]
    fn what_only_the_desktop_can_answer_is_said_so_and_lanterns_bookkeeping_stays_home() {
        let merge = UiEvent::MergeProposed { thread: None, worker: "w".into(), name: "Builder".into(), branch: "b".into(), into: "main".into(), summary: "s".into(), commits: 1, files: vec![], uncommitted: 0, loose: vec![], verdict: None, tip: None, restored: false };
        assert_eq!(to_remote(&merge), Some(RemoteEvent::NeedsDesktop { what: "Builder wants to merge its branch.".into() }));
        assert_eq!(to_remote_for(&UiEvent::ContextUsed { tokens: 5 }, false), None, "to a phone that can't read it");
        assert_eq!(to_remote(&UiEvent::ShellOutput { id: "s".into(), text: "secret".into() }), None);
        assert_eq!(to_remote(&UiEvent::Unknown { raw: serde_json::json!({}) }), None);
    }

    #[test]
    fn a_post_hook_is_told_to_the_phone_as_the_hooks_turn_not_as_the_users_message() {
        let hook = UiEvent::UserText { text: crate::hooks::post_message("Update the brain if needed"), at: Some(1), sent_by: Some("lantern".into()), images: 0, record: None };
        assert_eq!(to_remote(&hook), Some(RemoteEvent::HookTurn { text: "Update the brain if needed".into() }));
        // A phone that can't read extras is still told: it only marks what follows.
        assert_eq!(to_remote_for(&hook, false), Some(RemoteEvent::HookTurn { text: "Update the brain if needed".into() }));
    }

    #[test]
    fn a_big_prompt_reaches_the_phone_cut_short_and_a_small_one_whole() {
        let content = "é".repeat(30_000);
        let ev = UiEvent::PermissionRequested { request_id: "p".into(), tool_name: "Write".into(), input: serde_json::json!({"file_path": "/p/a.txt", "content": content, "list": ["x"]}) };
        let Some(RemoteEvent::PermissionRequested { input, .. }) = to_remote(&ev) else { panic!() };
        let shown = input["content"].as_str().unwrap();
        assert!(shown.len() <= INPUT_TEXT_MAX + CUT.len() && shown.ends_with(CUT));
        assert_eq!((input["file_path"].as_str(), &input["list"]), (Some("/p/a.txt"), &serde_json::json!(["x"])));
    }

    #[test]
    fn a_message_reaches_the_phone_without_lanterns_notes() {
        let sent = UiEvent::UserText { text: "[Lantern: this chat switched to Debug. The user picked it.]\n\nit crashes".into(), at: Some(3), sent_by: Some("desktop".into()), images: 0, record: None };
        assert_eq!(to_remote(&sent), Some(RemoteEvent::UserText { text: "it crashes".into(), at: Some(3), sent_by: Some("desktop".into()), images: None, record: None }));
    }

    #[test]
    fn messages_read_as_the_generated_typescript_expects() {
        let req: ClientMessage = serde_json::from_str(r#"{"type":"request","id":7,"request":{"op":"subscribe","slot":"a","after":12,"epoch":5}}"#).unwrap();
        assert_eq!(req, ClientMessage::Request { id: 7, request: Request::Subscribe { slot: "a".into(), after: 12, epoch: 5 } });
        let ev = ServerMessage::Event { slot: "a".into(), seq: 3, event: RemoteEvent::Thinking };
        assert_eq!(serde_json::to_value(&ev).unwrap(), serde_json::json!({"type": "event", "slot": "a", "seq": 3, "event": {"kind": "thinking"}}));
        // Anything else a phone sends is refused as it's read.
        assert!(serde_json::from_str::<ClientMessage>(r#"{"type":"request","id":1,"request":{"op":"run_shell","command":"rm -rf /"}}"#).is_err());
    }

    #[test]
    fn a_chat_is_listed_by_its_projects_name_not_its_path() {
        let info = crate::remote::hub::ChatInfo { slot: "a".into(), title: Some("t".into()), folder: Some("/Users/me/dev/lantern".into()), session_id: Some("s".into()), status: crate::remote::hub::ChatStatus::NeedsYou, last_seq: 4, active_at: 9, permissions: Some("auto".into()), preset: Some("balanced".into()), color: Some("#5b5bd6".into()), workflow: Some("steps".into()), provider: None, account: None, preview: Some("Bash npm test".into()), preview_tool: Some("Bash".into()), pending: None, team: None, coordinator: false, answers_approvals: false, resolved: false, suggestions: vec![], ready_to_merge: false, auto_paused: false, failed: false, progress: None };
        let chat = RemoteChat::from(info.clone());
        assert_eq!((chat.project.as_deref(), chat.status), (Some("lantern"), ChatStatus::NeedsYou));
        // Its conversation goes with it, which a phone finds it by once Lantern restarted and named its slot afresh; left out
        // when it isn't known yet.
        assert_eq!(chat.session.as_deref(), Some("s"));
        assert_eq!(serde_json::to_value(&chat).unwrap()["session"], "s");
        let unknown = RemoteChat::from(crate::remote::hub::ChatInfo { session_id: None, ..info });
        assert!(serde_json::to_value(&unknown).unwrap().get("session").is_none());
    }
}
