//! What Lantern keeps of each chat for a client that joins late (a paired phone): where the chat stands, its recent
//! events with their numbers, its title and its session. Fed by the event bus (see bus.rs), so it holds what every
//! client was sent; anything older than it keeps is read from the chat's transcript.

use super::bus::BusEvent;
use super::protocol::{RemoteModel, RemoteModels, RemotePreset, RemoteProvider};
use crate::ui_event::UiEvent;
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Mutex;

/// How much of a chat's recent events is kept, in bytes of their JSON. Streamed text is folded into its block's final
/// text as soon as that comes, so this holds whole turns of an ordinary chat.
pub const CHAT_CAP: usize = 2 << 20;

/// Where a chat stands, as a list of chats shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatStatus {
    /// Something is waiting for the user's answer: a permission, an approval, a question.
    NeedsYou,
    Working,
    Idle,
    /// Its claude was stopped to save memory; it wakes when it is opened.
    Asleep,
    /// Its claude stopped on its own (it crashed, or was closed).
    Ended,
}

/// One chat as a list shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChatInfo {
    pub slot: String,
    pub title: Option<String>,
    pub folder: Option<String>,
    pub session_id: Option<String>,
    pub status: ChatStatus,
    /// The number of its latest event (0: none yet).
    pub last_seq: u64,
    /// When something last happened in it (ms since the epoch).
    pub active_at: u64,
    /// "ask" or "auto", as the window says (None until it has).
    pub permissions: Option<String>,
    /// The id of the preset it runs on, as the window says (None until it has).
    pub preset: Option<String>,
    /// The colour the window gives the chat's project, "#rrggbb" (None until it has).
    pub color: Option<String>,
    /// "chat", "steps" or "team", as the window says (None until it has).
    pub workflow: Option<String>,
    /// What it runs on when that isn't Claude Code (a name to show), as the window says (None for a Claude chat).
    pub provider: Option<String>,
    /// The id of the Claude account it runs on, as the window says (None for the default login and for a chat not on Claude Code).
    pub account: Option<String>,
    /// One short line of what the chat is doing (the tool it is in) or last said, for a list row (None until it has done either).
    pub preview: Option<String>,
    /// What `preview` is: the name of the tool when it is that tool's step ("Bash", "mcp__x__y"), never its arguments; "" when it is
    /// the chat's words or the hub's own ("Thinking"); None when there is no preview.
    pub preview_tool: Option<String>,
    /// A change to its settings that waits for it, as the window holds it (None when there is none).
    pub pending: Option<super::protocol::RemotePending>,
    /// For a team's agent, as the window says: the Lead's slot, its role, and the project folder the Lead is in (None otherwise).
    pub team: Option<TeamOf>,
    /// The chat is its project's coordinator, a thread the user marked done, and on a Lead the threads it suggested that wait.
    pub coordinator: bool,
    /// On a chat that starts threads: it may answer its threads' approvals (the window's switch).
    pub answers_approvals: bool,
    pub resolved: bool,
    pub suggestions: Vec<super::protocol::RemoteThreadSuggestion>,
    /// A merge proposal for this thread waits for the user (said by its Lead's MergeProposed, not by the window).
    pub ready_to_merge: bool,
    /// It has had its cap of automatic turns in a row (said by its AutoPaused).
    pub auto_paused: bool,
    /// Its session ended on its own with an error code (not stopped by the user, not a clean end); a new session clears it.
    pub failed: bool,
    /// For a thread: how far its own checklist has got, the step it is on, and whether it is parked on a background job.
    pub progress: Option<super::protocol::RemoteThreadProgress>,
}

/// Whose team an agent is in, as the window says.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TeamOf {
    pub lead: String,
    pub role: Option<String>,
    pub project: Option<String>,
}

/// What the window says of one of its chats besides whether it is asleep: its title and session, its controls, its project's
/// colour, its workflow, what it runs on and on which account, the change waiting for it, and the team it is an agent in.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Told {
    pub title: Option<String>,
    /// Only a valid session id: it fills a gap, and claude's own word (the session's start) stands once it has come.
    pub session_id: Option<String>,
    pub permissions: Option<String>,
    pub preset: Option<String>,
    pub color: Option<String>,
    pub workflow: Option<String>,
    pub provider: Option<String>,
    pub account: Option<String>,
    pub pending: Option<super::protocol::RemotePending>,
    pub lead: Option<String>,
    pub role: Option<String>,
    pub project: Option<String>,
    pub coordinator: bool,
    pub answers_approvals: bool,
    pub resolved: bool,
    pub suggestions: Vec<super::protocol::RemoteThreadSuggestion>,
}

/// What came after a number a client had.
#[derive(Debug, Clone, PartialEq)]
pub enum Since {
    /// Every event after it that is still kept, oldest first (streamed text already folded may be missing: its block's
    /// final text comes instead, after the block's first piece, which says where it began).
    Events(Vec<BusEvent>),
    /// The events right after it are no longer kept: the client starts again from the transcript and `kept`.
    TooOld { kept: Vec<BusEvent> },
}

/// What a chat is reviewing: a pull request (`pr`), or the checked-out branch against `base` (None: Lantern finds it).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewTarget {
    pub pr: Option<u64>,
    pub base: Option<String>,
}

#[derive(Default)]
struct Log {
    entries: VecDeque<(BusEvent, usize)>,
    bytes: usize,
    /// Events numbered up to this one are no longer kept.
    floor: u64,
    last_seq: u64,
    working: bool,
    ended: bool,
    asleep: bool,
    pending: HashSet<String>,
    title: Option<String>,
    /// The first thing the user said, as the title until the chat has one.
    first_prompt: Option<String>,
    folder: Option<String>,
    session_id: Option<String>,
    active_at: u64,
    permissions: Option<String>,
    preset: Option<String>,
    color: Option<String>,
    workflow: Option<String>,
    /// The name of what it runs on, when that isn't Claude Code.
    provider: Option<String>,
    /// The id of the Claude account it runs on (None: the default login, or not on Claude Code).
    account: Option<String>,
    /// The last thing the chat itself said (not a helper), as one line, and the tool it is in while a turn goes (a list row shows
    /// the second, else the first).
    said: Option<String>,
    doing: Option<String>,
    /// The tool `doing` is the step of (its name only); meaningful only while `doing` is set.
    doing_tool: Option<String>,
    /// The turn going now is the user's post-hook (Lantern's own message after an answer): what it says is not the chat's answer, so
    /// it never becomes the preview.
    hook_turn: bool,
    /// What the chat's claude last said it offers after a "/", and the plan it last kept: a phone that opens the chat is
    /// told them whatever the kept events no longer reach.
    commands: Option<Vec<crate::ui_event::SlashCommand>>,
    todos: Option<Vec<crate::ui_event::Todo>>,
    /// What the chat is reviewing, as its last review_target call said (a phone asks for a reviewed file's diff from it).
    review: Option<ReviewTarget>,
    /// The tokens the chat holds, and its model's context size once a turn's result said it.
    context: Option<u64>,
    window: Option<u64>,
    /// What the chat still runs in the background (a dev server, a subagent): the transcript a phone's history comes from doesn't say.
    background: Vec<crate::ui_event::BackgroundTask>,
    /// Whether the thread's coordinator hasn't been told of its last turn because jobs still run, as the orchestra last said
    /// (UiEvent::ThreadParked): that rule, the cap and a stop are its own, so the pill takes it from there.
    parked: bool,
    /// The chat runs on another provider than Claude Code (a gateway's model, Codex): what is said in it is never put to Claude
    /// for the phone's suggestions, which are made on the user's own Claude login.
    off_claude: bool,
    /// The change to its settings that waits for it (made while it worked), as the window last said.
    switch_pending: Option<super::protocol::RemotePending>,
    /// The team it is an agent in, as the window last said.
    team: Option<TeamOf>,
    /// Whether it is its project's coordinator, whether the user marked it done, and the threads it suggested that wait.
    coordinator: bool,
    answers_approvals: bool,
    resolved: bool,
    suggestions: Vec<super::protocol::RemoteThreadSuggestion>,
    /// A merge proposal for it is open: its Lead said so (MergeProposed) and nothing has ended it (MergeResolved).
    merge_open: bool,
    auto_paused: bool,
    /// Its last session ended without the user stopping it: the window shows that as a red error banner, whatever the exit code.
    failed: bool,
    /// The user pressed Stop on the turn in flight (the window's `stopRequested`): the session ending next is that, not a failure.
    stopping: bool,
    /// A message sent mid-turn that claude hasn't been seen to read (no step of its own ended since, one a Stop cut off
    /// aside: as the window counts it): if it wasn't, claude runs it
    /// as a turn of its own after this one, and says so only by starting it.
    unread: bool,
}

impl Log {
    /// Only "ask" or "auto" is taken as its permissions.
    fn set_controls(&mut self, permissions: &str, preset: Option<&str>) {
        if matches!(permissions, "ask" | "auto") {
            self.permissions = Some(permissions.to_string());
        }
        self.preset = preset.map(String::from);
    }

    /// Only "#rrggbb" is taken; anything else leaves the chat with none.
    fn set_color(&mut self, color: Option<&str>) {
        let ok = |c: &str| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|h| h.is_ascii_hexdigit());
        self.color = color.filter(|c| ok(c)).map(str::to_string);
    }

    /// Only "chat", "steps" and "team" are taken.
    fn set_flow(&mut self, workflow: &str) {
        if matches!(workflow, "chat" | "steps" | "team") {
            self.workflow = Some(workflow.to_string());
        }
    }

    /// Never a chat as its own Lead; no Lead is no team.
    fn set_team(&mut self, slot: &str, lead: Option<&str>, role: Option<&str>, project: Option<&str>) {
        let short = |s: &str, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();
        self.team = lead.filter(|l| !l.is_empty() && *l != slot).map(|lead| TeamOf { lead: lead.to_string(), role: role.map(|r| short(r, 40)).filter(|r| !r.is_empty()), project: project.map(str::to_string) });
    }

    /// A suggestion's words come from a model: control characters are stripped and the lengths capped, and a suggestion with no id
    /// or no name is dropped.
    fn set_coordination(&mut self, coordinator: bool, answers_approvals: bool, resolved: bool, suggestions: &[super::protocol::RemoteThreadSuggestion]) {
        let short = |s: &str, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();
        self.coordinator = coordinator;
        // The window says it only for a chat that starts threads (any chat may, not only a project's coordinator).
        self.answers_approvals = answers_approvals;
        self.resolved = resolved;
        self.suggestions = suggestions
            .iter()
            .map(|s| super::protocol::RemoteThreadSuggestion { id: short(&s.id, 80), name: short(&s.name, 60), why: short(&s.why, 300) })
            .filter(|s| !s.id.is_empty() && !s.name.is_empty())
            .collect();
    }

    fn set_account(&mut self, account: Option<&str>) {
        self.account = account.map(|a| a.chars().take(40).collect());
    }

    fn set_provider(&mut self, name: Option<&str>) {
        self.provider = name.map(|n| n.chars().take(60).collect());
    }

    /// Everything the window said of the chat (see `Told`). A provider other than Claude Code also marks it off Claude; only a
    /// chat's start clears that.
    fn take(&mut self, slot: &str, t: &Told) {
        // The window's title beats the first prompt.
        if let Some(title) = &t.title {
            self.title = Some(title.clone());
        }
        if let Some(id) = &t.session_id {
            self.session_id.get_or_insert_with(|| id.clone());
        }
        if let Some(p) = t.permissions.as_deref() {
            self.set_controls(p, t.preset.as_deref());
        }
        self.set_color(t.color.as_deref());
        self.set_team(slot, t.lead.as_deref(), t.role.as_deref(), t.project.as_deref());
        self.set_coordination(t.coordinator, t.answers_approvals, t.resolved, &t.suggestions);
        self.switch_pending = t.pending.clone();
        if let Some(w) = t.workflow.as_deref() {
            self.set_flow(w);
        }
        self.set_provider(t.provider.as_deref());
        self.set_account(t.account.as_deref());
        if t.provider.is_some() {
            self.off_claude = true;
        }
    }

    fn status(&self) -> ChatStatus {
        if self.asleep {
            ChatStatus::Asleep
        } else if !self.pending.is_empty() {
            ChatStatus::NeedsYou
        } else if self.working {
            ChatStatus::Working
        } else if self.ended {
            ChatStatus::Ended
        } else {
            ChatStatus::Idle
        }
    }

    fn info(&self, slot: &str) -> ChatInfo {
        ChatInfo {
            slot: slot.to_string(),
            title: self.title.clone().or_else(|| self.first_prompt.clone()),
            folder: self.folder.clone(),
            session_id: self.session_id.clone(),
            status: self.status(),
            last_seq: self.last_seq,
            active_at: self.active_at,
            permissions: self.permissions.clone(),
            preset: self.preset.clone(),
            color: self.color.clone(),
            workflow: self.workflow.clone(),
            provider: self.provider.clone(),
            account: self.account.clone(),
            preview: self.doing.clone().or_else(|| self.said.clone()),
            preview_tool: self.doing.as_ref().map(|_| self.doing_tool.clone().unwrap_or_default()).or_else(|| self.said.as_ref().map(|_| String::new())),
            pending: self.switch_pending.clone(),
            team: self.team.clone(),
            coordinator: self.coordinator,
            answers_approvals: self.answers_approvals,
            resolved: self.resolved,
            suggestions: self.suggestions.clone(),
            ready_to_merge: self.merge_open,
            auto_paused: self.auto_paused,
            failed: self.failed,
            progress: self.team.as_ref().and_then(|_| self.thread_progress()),
        }
    }

    /// A thread's checklist progress for its pill: steps done and in all, the step it is on, and whether it ended its turn with a
    /// background job still running and its coordinator not told (it waits on that, and isn't done). None when it has neither a checklist nor that.
    fn thread_progress(&self) -> Option<super::protocol::RemoteThreadProgress> {
        let todos = self.todos.as_deref().unwrap_or_default();
        let parked = self.status() == ChatStatus::Idle && self.parked && !self.background.is_empty();
        if todos.is_empty() && !parked {
            return None;
        }
        let clip = |s: String| -> String { s.chars().take(120).collect() };
        let step = todos.iter().find(|t| t.status == "in_progress").map(|t| if t.active_form.is_empty() { t.content.clone() } else { t.active_form.clone() });
        let wait = if parked { self.background.iter().map(|b| b.description.clone()).find(|d| !d.is_empty()) } else { None };
        Some(super::protocol::RemoteThreadProgress { done: todos.iter().filter(|t| t.status == "completed").count() as u32, total: todos.len() as u32, step: step.map(clip), parked, waiting_on: wait.map(clip) })
    }

    /// What a list row says of the chat. Only what the chat itself does counts: a helper's steps would flicker the line, and what
    /// the user typed, a shell printed or a prompt asked is never taken.
    fn note_preview(&mut self, event: &UiEvent) {
        match event {
            UiEvent::UserText { text, .. } => {
                self.doing = None;
                self.hook_turn = crate::hooks::post_text(text.trim_start()).is_some();
            }
            UiEvent::ConversationReset => (self.said, self.doing, self.hook_turn) = (None, None, false),
            UiEvent::TurnDone { .. } | UiEvent::SessionEnded { .. } => (self.doing, self.hook_turn) = (None, false),
            // The hook's own steps and words: the row goes on showing the answer the user is waiting to read.
            _ if self.hook_turn => {}
            UiEvent::Thinking { parent: None } => (self.doing, self.doing_tool) = (Some("Thinking".into()), None),
            UiEvent::Compacting => (self.doing, self.doing_tool) = (Some("Compacting the chat".into()), None),
            UiEvent::ToolStarted { parent: None, name, summary, .. } => {
                self.doing = preview_line(&format!("{name} {summary}"));
                self.doing_tool = Some(tool_name(name));
            }
            UiEvent::AssistantText { parent: None, text, .. } => {
                self.doing = None;
                if let Some(line) = said_line(text) {
                    self.said = Some(line);
                }
            }
            _ => {}
        }
    }

    fn note(&mut self, event: &UiEvent) {
        self.note_preview(event);
        match event {
            UiEvent::UserText { text, .. } => {
                // A message sent mid-turn leaves a stop of that turn standing.
                self.stopping &= self.working;
                self.unread = self.working;
                self.working = true;
                if self.first_prompt.is_none() {
                    self.first_prompt = title_from(text);
                }
            }
            // The agent itself (following up on its own too). A helper still at work after the turn ended isn't: no turn would
            // end to say it stopped, and the chat would look busy for good, with nothing for Stop to stop and Clear refused.
            UiEvent::Thinking { parent: None } | UiEvent::TextDelta { parent: None, .. } | UiEvent::ToolStarted { parent: None, .. } => self.working = true,
            // Both Claude's /compact and Codex's compaction end with a turn's end, which makes the chat free again.
            UiEvent::Compacting => self.working = true,
            UiEvent::ToolFinished { parent: None, .. } => self.unread &= self.stopping,
            // Only ever set, as the window does: a Stop with no turn running is nothing, and one before it isn't undone by it.
            UiEvent::TurnStopping => self.stopping |= self.working,
            UiEvent::TurnDone { context_window, .. } => {
                // `stopping` stays: the Stop's session end comes after the turn's end, and the window only forgets it on the next message.
                self.working = false;
                self.window = context_window.or(self.window);
            }
            UiEvent::PermissionRequested { request_id, .. } => {
                self.pending.insert(request_id.clone());
            }
            UiEvent::PermissionWithdrawn { request_id } | UiEvent::PermissionResolved { request_id, .. } => {
                self.pending.remove(request_id);
            }
            UiEvent::SessionStarted { session_id, cwd, .. } => {
                (self.ended, self.asleep, self.failed, self.stopping) = (false, false, false, false);
                self.pending.clear();
                if self.unread && !self.working {
                    (self.unread, self.working) = (false, true);
                }
                self.session_id = Some(session_id.clone());
                self.folder.get_or_insert_with(|| cwd.clone());
            }
            UiEvent::SessionEnded { .. } => {
                (self.working, self.ended, self.unread) = (false, true, false);
                self.failed = !self.stopping;
                self.pending.clear();
                self.background.clear();
                self.parked = false;
            }
            UiEvent::AgentAsleep { asleep } => {
                self.asleep = *asleep;
                if *asleep {
                    self.background.clear();
                    (self.working, self.stopping, self.unread) = (false, false, false);
                }
            }
            // Lantern stopped its claude: no turn's end or session's end says so.
            UiEvent::AgentStopped { .. } => {
                (self.working, self.stopping, self.unread) = (false, false, false);
                self.pending.clear();
            }
            UiEvent::BackgroundTasks { tasks } => self.background = tasks.clone(),
            UiEvent::ThreadParked { parked } => self.parked = *parked,
            // Said when a claude starts (see launch_held): the one before it took its turn, a stop of it and what it hadn't read. The
            // chat isn't stopped any more either: this one names its session only once it has a message to answer.
            UiEvent::ProviderChanged { .. } => {
                (self.ended, self.failed) = (false, false);
                (self.commands, self.context, self.window) = (None, None, None);
                (self.working, self.stopping, self.unread) = (false, false, false);
            }
            UiEvent::ConversationReset => {
                self.session_id = None;
                self.first_prompt = None;
                (self.todos, self.context, self.review) = (None, None, None);
            }
            UiEvent::ReviewTarget { pr, base } => self.review = Some(ReviewTarget { pr: *pr, base: base.clone() }),
            UiEvent::ContextUsed { tokens } => self.context = Some(*tokens),
            UiEvent::Commands { commands } => self.commands = Some(commands.clone()),
            UiEvent::Todos { parent: None, items } => self.todos = Some(items.clone()),
            _ => {}
        }
    }

    fn keep(&mut self, ev: &BusEvent, cap: usize) {
        // A block's final text stands for the pieces it streamed in: they go, all but the first, which holds the block's place
        // for a client that catches up from before it (what was sent while it streamed comes after it, and the final text takes
        // the piece's words over). Not emptied: an empty piece would draw an empty row until the text came. Only the pieces
        // since the turn's start, or since the last block of this id, are this block's: an id may be used again. A helper's
        // pieces all go: no client draws them.
        if let UiEvent::AssistantText { block_id, parent, .. } = &ev.event {
            let from = self.entries.iter().rposition(|(e, _)| match &e.event {
                UiEvent::AssistantText { block_id: b, parent: p, .. } => b == block_id && p == parent,
                other => matches!(other, UiEvent::TurnDone { .. } | UiEvent::SessionEnded { .. } | UiEvent::ConversationReset),
            });
            let from = from.map_or(0, |i| i + 1);
            let (mut at, mut first, mut freed) = (0, parent.is_none(), 0);
            self.entries.retain(|(e, size)| {
                let piece = at >= from && matches!(&e.event, UiEvent::TextDelta { block_id: b, parent: p, .. } if b == block_id && p == parent);
                at += 1;
                if !piece || std::mem::take(&mut first) {
                    return true;
                }
                freed += size;
                false
            });
            self.bytes -= freed;
        }
        // A widgets layout says all the one before it did for that block: only the last is kept, or a view being written
        // would fill the log with its own earlier halves.
        if let UiEvent::Widgets { block_id, .. } = &ev.event {
            let from = self.entries.iter().rposition(|(e, _)| matches!(e.event, UiEvent::TurnDone { .. } | UiEvent::SessionEnded { .. } | UiEvent::ConversationReset));
            let (mut at, from, mut freed) = (0, from.map_or(0, |i| i + 1), 0);
            self.entries.retain(|(e, size)| {
                let earlier = at >= from && matches!(&e.event, UiEvent::Widgets { block_id: b, .. } if b == block_id);
                at += 1;
                freed += if earlier { *size } else { 0 };
                !earlier
            });
            self.bytes -= freed;
        }
        let size = serde_json::to_vec(&ev.event).map_or(0, |v| v.len());
        self.entries.push_back((ev.clone(), size));
        self.bytes += size;
        // The newest event is always kept, however big.
        while self.bytes > cap && self.entries.len() > 1 {
            if let Some((old, size)) = self.entries.pop_front() {
                self.bytes -= size;
                self.floor = old.seq;
            }
        }
    }
}

/// Whether a phone may be sent what a step printed: a command's output, a skill's, a helper's report, the advisor's, an MCP
/// tool's. Not what Claude read from a file or the web (Read, Grep, Glob, WebFetch, WebSearch), nor what it wrote: a phone is
/// shown those as a line, and the diff of an edit, and no more. Anything else (a tool this list doesn't know) is refused too.
pub fn output_may_be_read(tool: &str) -> bool {
    matches!(tool, "Bash" | "BashOutput" | "Skill" | "Agent" | "Task" | "advisor") || tool.strip_prefix("mcp__").and_then(|rest| rest.split_once("__")).is_some_and(|(server, name)| !server.is_empty() && !name.is_empty())
}

/// The first line of what the user typed, without the notes Lantern puts before it, cut to a title's length.
pub fn title_from(text: &str) -> Option<String> {
    let typed = without_notes(text);
    let line = typed.lines().map(str::trim).find(|l| !l.is_empty())?;
    let mut title: String = line.chars().take(80).collect();
    if line.chars().count() > 80 {
        title.push('…');
    }
    Some(title)
}

/// A tool's name as the phone may be told it on its own: identifier characters only, so nothing a tool's arguments hold gets in.
fn tool_name(name: &str) -> String {
    let clean: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | ':')).take(80).collect();
    if clean.is_empty() { "tool".into() } else { clean }
}

/// How long a list row's preview line is, in characters.
const PREVIEW_LEN: usize = 80;

/// `text` as one line for a list row: whitespace folded, control and direction-changing characters dropped (a line is never
/// allowed to read differently from what it is), cut to `PREVIEW_LEN`. None when nothing is left.
pub fn preview_line(text: &str) -> Option<String> {
    let clean: String = text.chars().filter(|c| !c.is_control() || c.is_whitespace()).filter(|c| !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')).collect();
    let line = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.is_empty() {
        return None;
    }
    let mut out: String = line.chars().take(PREVIEW_LEN).collect();
    if line.chars().count() > PREVIEW_LEN {
        out.push('…');
    }
    Some(out)
}

/// The last line of what the chat said that is words (not an empty line, a code fence or a line of code inside one), without its
/// markdown marks.
fn said_line(text: &str) -> Option<String> {
    let mut fenced = false;
    let mut last = None;
    for line in text.lines().map(str::trim) {
        if line.starts_with("```") {
            fenced = !fenced;
        } else if !fenced && !line.is_empty() {
            last = Some(line);
        }
    }
    let last = last?;
    let bare = last.trim_start_matches(['#', '>', '-', '*', ' ']).replace(['*', '`'], "");
    preview_line(&bare)
}

/// A message without the notes Lantern puts before it: each is a `[Lantern…]` block, the long ones running to their end
/// mark (they have blank lines of their own).
pub fn without_notes(text: &str) -> &str {
    let mut rest = text.trim_start();
    while rest.starts_with("[Lantern") {
        let short = rest.split_once("\n\n").filter(|(block, _)| block.trim_end().ends_with(']')).map(|(_, after)| after);
        let long = rest.split_once(crate::args::NOTE_END).map(|(_, after)| after);
        // The nearer end: a short note's, unless a long note's end mark comes before the first blank line after it.
        let next = match (short, long) {
            (Some(s), Some(l)) => Some(if l.len() > s.len() { l } else { s }),
            (s, l) => s.or(l),
        };
        match next {
            Some(after) => rest = after.trim_start(),
            // A note with nothing after it: the message is only a note (Lantern's own, like a wake-up).
            None if rest.trim_end().ends_with(']') => return "",
            None => break,
        }
    }
    rest
}

/// What the account's two usage windows were last said to be.
#[derive(Default)]
struct PlanSeen {
    five: Option<UiEvent>,
    updated_at: Option<u64>,
    providers: std::collections::BTreeMap<String, crate::ui_event::ProviderUsage>,
    /// How much of the weekly window, and when it resets.
    week: Option<(f64, Option<u64>)>,
    /// The other Claude accounts' windows, by account id: what a chat on each last said (the fields above are the default
    /// login's, so a chat on a second account no longer overwrites them).
    accounts: std::collections::BTreeMap<String, (Window, Window)>,
}

/// A usage window: how much of it is used, and when it resets.
type Window = Option<(f64, Option<u64>)>;

/// The effort levels a model may take (Claude Code's and Codex's words): anything else the window says is left out.
pub const EFFORT_WORDS: &[&str] = &["minimal", "low", "medium", "high", "xhigh", "max"];

/// Asks the orchestra whether a thread is parked now (see `SessionHub::seed_parked`).
type ParkedNow = std::sync::Arc<dyn Fn(&str) -> bool + Send + Sync>;

pub struct SessionHub {
    chats: Mutex<HashMap<String, Log>>,
    /// Whether the orchestra has a thread parked now: a log made after its thread parked (the window listed it again, or the phone
    /// came after) is told so by this, as ThreadParked says it only when it changes.
    parked_now: Mutex<Option<ParkedNow>>,
    /// What the window last said of each chat it lists (see `window_said`): kept, because the window says it again only when
    /// something in its list changes, and a chat it lists may not be listed here yet (its claude not started, or asleep and
    /// not said so yet). The hub gives a chat all of it the moment it lists it.
    told: Mutex<HashMap<String, Told>>,
    /// The presets the window offers (Settings › Models), as it last said.
    presets: Mutex<Vec<RemotePreset>>,
    /// Where the window lets a phone start a chat (Claude Code, and an endpoint or two), as it last said; empty when there is only Claude Code.
    providers: Mutex<Vec<RemoteProvider>>,
    /// Each provider's models, as the window last said (a phone's New chat offers them; the gateway takes only one listed here).
    models: Mutex<Vec<RemoteModels>>,
    /// The Claude accounts a chat may run on besides the default login, as the window last said (empty: only the default login).
    accounts: Mutex<Vec<super::protocol::RemoteAccount>>,
    runs: Mutex<Vec<super::protocol::RemoteProjectRun>>,
    /// The subscription's usage as the last chat to report it said (it is the account's, the same in every chat).
    plan: Mutex<PlanSeen>,
    /// The Desk as the window last said it (see desk.rs).
    pub desk: super::desk::Board,
    /// Your work, as the window last said it (see work.rs).
    pub work: super::work::WorkBoard,
    /// The work web Claude sent that waits for the user's Run, as the app last said it (see webcards.rs).
    pub web: super::webcards::WebBoard,
    /// The window's One project, for the phones that follow it.
    pub single: super::single::Board,
    cap: usize,
    now: fn() -> u64,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// The agent itself at work (not a helper's steps): what makes a chat "working" in `Log::note`.
fn is_agent_work(event: &UiEvent) -> bool {
    matches!(event, UiEvent::Thinking { parent: None } | UiEvent::TextDelta { parent: None, .. } | UiEvent::ToolStarted { parent: None, .. } | UiEvent::Compacting)
}

fn event_name(event: &UiEvent) -> &'static str {
    match event {
        UiEvent::Thinking { .. } => "thinking",
        UiEvent::TextDelta { .. } => "text",
        UiEvent::ToolStarted { .. } => "tool",
        _ => "other",
    }
}

impl Default for SessionHub {
    fn default() -> Self {
        Self::with_cap(CHAT_CAP)
    }
}

impl SessionHub {
    pub fn with_cap(cap: usize) -> Self {
        Self { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap, now: now_ms }
    }

    /// Keeps an event the bus numbered, and what it says about where its chat stands.
    pub fn record(&self, ev: &BusEvent) {
        match &ev.event {
            UiEvent::ProviderUsage { usage } => { self.plan.lock().unwrap().providers.insert(usage.provider.clone(), usage.clone()); },
            UiEvent::PlanUsage { used, resets_at, .. } | UiEvent::WeekUsage { used, resets_at } => {
                let account = self.chats.lock().unwrap().get(&ev.slot).and_then(|l| l.account.clone());
                let mut plan = self.plan.lock().unwrap();
                plan.updated_at = Some((self.now)() / 1000);
                let five = matches!(ev.event, UiEvent::PlanUsage { .. });
                match account {
                    // A chat on a second account: its own windows, kept apart from the default login's.
                    Some(id) => {
                        let kept = plan.accounts.entry(id).or_default();
                        if five { kept.0 = Some((*used, *resets_at)) } else { kept.1 = Some((*used, *resets_at)) }
                    }
                    None if five => plan.five = Some(ev.event.clone()),
                    None => plan.week = Some((*used, *resets_at)),
                }
            }
            _ => {}
        }
        let mut chats = self.chats.lock().unwrap();
        let log = self.listed(&mut chats, &ev.slot);
        // Claude working in a chat the hub lists as asleep: a phone shows "Asleep" over its work (asleep outranks working). One line a turn.
        if log.asleep && !log.working && is_agent_work(&ev.event) {
            super::push_log::SLEEP.note(&format!("hub slot={} agent works while the hub has the chat asleep (first event: {})", ev.slot, event_name(&ev.event)));
        }
        log.note(&ev.event);
        // A log made afresh for a chat the bus has numbered before (it slept: closing it let the old log go, and the window listed it
        // again) holds nothing from before its first event.
        if log.last_seq == 0 && log.entries.is_empty() {
            log.floor = ev.seq.saturating_sub(1);
        }
        log.keep(ev, self.cap);
        log.last_seq = ev.seq;
        log.active_at = (self.now)();
        // A Lead says which of its threads waits on a merge, and when that ends. Only a thread the hub lists: this must never make one appear.
        match &ev.event {
            UiEvent::MergeProposed { worker, .. } => chats.get_mut(worker).iter_mut().for_each(|w| w.merge_open = true),
            UiEvent::MergeResolved { worker, .. } => chats.get_mut(worker).iter_mut().for_each(|w| w.merge_open = false),
            UiEvent::AutoPaused { paused } => chats.get_mut(&ev.slot).iter_mut().for_each(|c| c.auto_paused = *paused),
            _ => {}
        }
    }

    /// A chat's claude starts in `folder` (it is listed from now on, before its first event).
    pub fn opened(&self, slot: &str, folder: &str) {
        let mut chats = self.chats.lock().unwrap();
        let log = self.listed(&mut chats, slot);
        log.folder = Some(folder.to_string());
        log.active_at = log.active_at.max((self.now)());
    }

    /// Marks whether the chat runs on a provider other than Claude Code (set each time it starts), so what is said in it stays
    /// out of anything made on Claude.
    pub fn set_off_claude(&self, slot: &str, off: bool) {
        // Only a chat that is listed: this must never make one appear.
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.off_claude = off;
        }
    }

    pub fn is_off_claude(&self, slot: &str) -> bool {
        self.chats.lock().unwrap().get(slot).is_some_and(|log| log.off_claude)
    }

    /// The chat was closed: it is no longer listed, and what was kept of it goes.
    pub fn closed(&self, slot: &str) {
        self.chats.lock().unwrap().remove(slot);
    }

    /// The chat is asleep (its claude stopped to save memory, or it was restored and not opened yet), with what the window
    /// knows of it. It stays listed, and can be woken.
    pub fn asleep(&self, slot: &str, folder: &str, title: Option<String>, session_id: Option<String>) {
        let mut chats = self.chats.lock().unwrap();
        let log = self.listed(&mut chats, slot);
        // The window put it to sleep while the hub still had it at work or waiting on the user: the case a phone can't tell from idle.
        if !log.asleep && (log.working || !log.pending.is_empty()) {
            super::push_log::SLEEP.note(&format!("hub slot={slot} asleep while working={} pending={} last_seq={}", log.working, log.pending.len(), log.last_seq));
        }
        (log.asleep, log.working) = (true, false);
        log.pending.clear();
        log.folder = Some(folder.to_string());
        log.title = title.or(log.title.take());
        log.session_id = session_id.or(log.session_id.take());
    }

    /// The window says the chat is awake (its claude was started again). Claude names its session only once it has a message to
    /// answer, so a woken chat sends no start until then and would stay asleep here: this is what ends it.
    pub fn awake(&self, slot: &str) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.asleep = false;
        }
    }

    /// The window knows which session a chat is. Claude only names its session once it has a message to answer, so a chat
    /// resumed from History has none here until then, and without it its transcript can't be found for a phone. Claude's own
    /// word (the session's start) stands once it has come: this only fills a gap.
    pub fn session(&self, slot: &str, session_id: &str) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.session_id.get_or_insert_with(|| session_id.to_string());
        }
    }

    /// What the window says a chat runs on: Ask or Auto, and a preset. Only a chat the hub lists is given them, and only
    /// "ask" or "auto" is taken as the first.
    pub fn controls(&self, slot: &str, permissions: &str, preset: Option<&str>) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.set_controls(permissions, preset);
        }
    }

    /// The colour the window gives a chat's project (the one its sidebar shows), so a phone shows the same. Only "#rrggbb" is
    /// taken; anything else leaves the chat with none.
    pub fn colored(&self, slot: &str, color: Option<&str>) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.set_color(color);
        }
    }

    /// The workflow the window says a chat is on. Only "chat", "steps" and "team" are taken, and only for a chat the hub lists.
    pub fn flow(&self, slot: &str, workflow: &str) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.set_flow(workflow);
        }
    }

    /// The change waiting for a chat, as the window says (None: none waits). Only for a chat the hub lists.
    pub fn set_pending(&self, slot: &str, pending: Option<super::protocol::RemotePending>) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.switch_pending = pending;
        }
    }

    /// The presets the window offers, as it says them (at most a few dozen, with their texts cut short).
    pub fn set_presets(&self, presets: Vec<RemotePreset>) {
        let cut = |s: String, n: usize| s.chars().take(n).collect::<String>();
        *self.presets.lock().unwrap() = presets.into_iter().take(40).map(|p| RemotePreset { id: cut(p.id, 64), name: cut(p.name, 60), summary: cut(p.summary, 160) }).collect();
    }

    pub fn presets(&self) -> Vec<RemotePreset> {
        self.presets.lock().unwrap().clone()
    }

    /// Where the window lets a phone start a chat, as it says it: at most a few dozen, with their names cut short, and none that
    /// repeats an id. Fewer than two is "only Claude Code", which a phone is told by an empty list.
    pub fn set_providers(&self, providers: Vec<RemoteProvider>) {
        let cut = |s: String, n: usize| s.chars().take(n).collect::<String>();
        let mut kept: Vec<RemoteProvider> = Vec::new();
        for p in providers.into_iter().take(40) {
            let p = RemoteProvider { id: cut(p.id, 80), name: cut(p.name, 60), ..p };
            if !p.id.is_empty() && !kept.iter().any(|k| k.id == p.id) {
                kept.push(p);
            }
        }
        *self.providers.lock().unwrap() = if kept.len() < 2 { Vec::new() } else { kept };
    }

    pub fn has_background(&self, slot: &str) -> bool { self.chats.lock().unwrap().get(slot).is_some_and(|c|!c.background.is_empty()) }

    pub fn providers(&self) -> Vec<RemoteProvider> {
        self.providers.lock().unwrap().clone()
    }

    /// Each provider's models as the window says them: a few dozen providers, a few dozen models each, names cut short, effort
    /// levels only of the few words there are, and no provider or model twice. A model with an empty or over-long value is left
    /// out (it could never be a model's name, and the gateway takes only what is kept here).
    pub fn set_models(&self, models: Vec<RemoteModels>) {
        let cut = |s: String, n: usize| s.chars().take(n).collect::<String>();
        let mut kept: Vec<RemoteModels> = Vec::new();
        for m in models.into_iter().take(40) {
            if m.provider.is_empty() || m.provider.chars().count() > 80 || kept.iter().any(|k| k.provider == m.provider) {
                continue;
            }
            let mut list: Vec<RemoteModel> = Vec::new();
            for model in m.models.into_iter().take(60) {
                if model.value.is_empty() || model.value.chars().count() > 120 || model.value.chars().any(char::is_control) || list.iter().any(|l| l.value == model.value) {
                    continue;
                }
                let mut levels: Vec<String> = Vec::new();
                for l in model.effort_levels.into_iter().take(8) {
                    if EFFORT_WORDS.contains(&l.as_str()) && !levels.contains(&l) {
                        levels.push(l);
                    }
                }
                list.push(RemoteModel { value: model.value, name: cut(model.name, 60), effort_levels: levels });
            }
            kept.push(RemoteModels { provider: m.provider, models: list });
        }
        *self.models.lock().unwrap() = kept;
    }

    pub fn models(&self) -> Vec<RemoteModels> {
        self.models.lock().unwrap().clone()
    }

    /// The Claude accounts a phone may choose, as the window says them: a few, with names cut short, and none with an empty or
    /// repeated id (the gateway takes only an id kept here).
    pub fn set_accounts(&self, accounts: Vec<super::protocol::RemoteAccount>) {
        let cut = |s: String, n: usize| s.chars().take(n).collect::<String>();
        let mut kept: Vec<super::protocol::RemoteAccount> = Vec::new();
        for a in accounts.into_iter().take(20) {
            let a = super::protocol::RemoteAccount { id: cut(a.id, 40), name: cut(a.name, 40) };
            if !a.id.is_empty() && !a.id.chars().any(char::is_control) && !kept.iter().any(|k| k.id == a.id) {
                kept.push(a);
            }
        }
        *self.accounts.lock().unwrap() = kept;
    }

    pub fn accounts(&self) -> Vec<super::protocol::RemoteAccount> {
        self.accounts.lock().unwrap().clone()
    }

    /// What each project's new chats run on, as the window says it: a few hundred projects, names cut short, no folder twice, and
    /// an effort only of the few words there are.
    pub fn set_runs(&self, runs: Vec<super::protocol::RemoteProjectRun>) {
        let cut = |s: String, n: usize| s.chars().take(n).collect::<String>();
        let mut kept: Vec<super::protocol::RemoteProjectRun> = Vec::new();
        for r in runs.into_iter().take(300) {
            if r.provider.is_empty() || r.provider.chars().count() > 80 || kept.iter().any(|k| k.folder == r.folder) {
                continue;
            }
            let model = r.model.map(|m| cut(m, 60)).filter(|m| !m.is_empty() && !m.chars().any(char::is_control));
            let effort = r.effort.filter(|e| EFFORT_WORDS.contains(&e.as_str()));
            kept.push(super::protocol::RemoteProjectRun { folder: r.folder.map(|f| cut(f, 1024)), provider: r.provider, model, effort });
        }
        *self.runs.lock().unwrap() = kept;
    }

    pub fn runs(&self) -> Vec<super::protocol::RemoteProjectRun> {
        self.runs.lock().unwrap().clone()
    }

    /// The id of the Claude account a chat runs on, as the window says it; None for the default login. Only a chat that is listed.
    pub fn set_account_of(&self, slot: &str, account: Option<&str>) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.set_account(account);
        }
    }

    /// What a chat runs on when that isn't Claude Code, as the window names it ("Codex", an endpoint's name); None clears it.
    pub fn set_provider(&self, slot: &str, name: Option<&str>) {
        // Only a chat that is listed: this must never make one appear.
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.set_provider(name);
        }
    }

    /// The team the window says a chat is an agent in: its Lead's slot, its role and the Lead's project folder (no Lead: none).
    /// Only for a chat the hub lists, and never a chat as its own Lead.
    pub fn teamed(&self, slot: &str, lead: Option<&str>, role: Option<&str>, project: Option<&str>) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.set_team(slot, lead, role, project);
        }
    }

    /// What the window says of every chat it lists (see `Told`): given now to each the hub lists, and kept for the rest, which
    /// are given it the moment they are listed. Replaces what it said before: a chat it no longer lists keeps what it had.
    pub fn window_said(&self, told: HashMap<String, Told>) {
        let mut chats = self.chats.lock().unwrap();
        for (slot, t) in &told {
            if let Some(log) = chats.get_mut(slot) {
                log.take(slot, t);
            }
        }
        *self.told.lock().unwrap() = told;
    }

    /// The chat's log, listing it if it isn't yet, with what the window said of it (`chats` is the locked `self.chats`).
    fn listed<'a>(&self, chats: &'a mut HashMap<String, Log>, slot: &str) -> &'a mut Log {
        if !chats.contains_key(slot) {
            let mut log = Log { parked: self.parked_now.lock().unwrap().as_ref().is_some_and(|f| f(slot)), ..Default::default() };
            if let Some(t) = self.told.lock().unwrap().get(slot) {
                log.take(slot, t);
            }
            chats.insert(slot.to_string(), log);
        }
        chats.get_mut(slot).expect("just listed")
    }

    /// Where a new log learns whether its thread is parked now.
    pub fn seed_parked(&self, f: ParkedNow) {
        *self.parked_now.lock().unwrap() = Some(f);
    }

    /// The window's title for the chat (it beats the first prompt).
    pub fn titled(&self, slot: &str, title: &str) {
        if let Some(log) = self.chats.lock().unwrap().get_mut(slot) {
            log.title = Some(title.to_string());
        }
    }

    /// Every chat, the most recently active first.
    pub fn chats(&self) -> Vec<ChatInfo> {
        let chats = self.chats.lock().unwrap();
        let mut all: Vec<ChatInfo> = chats.iter().map(|(slot, log)| log.info(slot)).collect();
        all.sort_by(|a, b| b.active_at.cmp(&a.active_at).then_with(|| a.slot.cmp(&b.slot)));
        all
    }

    /// Nothing runs or waits to run in `slot`: every message sent there has been read by now, or never will be.
    pub fn settled(&self, slot: &str) -> bool {
        self.chats.lock().unwrap().get(slot).is_some_and(|c| !c.working && !c.unread && c.pending.is_empty())
    }

    pub fn chat(&self, slot: &str) -> Option<ChatInfo> {
        self.chats.lock().unwrap().get(slot).map(|log| log.info(slot))
    }

    /// What a phone that opens the chat is told besides its events: the commands claude offers there, its plan, the context
    /// it holds (each only if it has been said) and what it runs in the background, since the kept events may no longer reach them.
    pub fn extras(&self, slot: &str) -> Vec<super::protocol::RemoteEvent> {
        let chats = self.chats.lock().unwrap();
        let Some(log) = chats.get(slot) else { return Vec::new() };
        let mut out = Vec::new();
        out.extend(log.commands.clone().and_then(|commands| super::protocol::to_remote(&UiEvent::Commands { commands })));
        out.extend(log.todos.clone().and_then(|items| super::protocol::to_remote(&UiEvent::Todos { parent: None, items })));
        out.extend(log.context.map(|tokens| super::protocol::RemoteEvent::Context { tokens, window: log.window }));
        out.extend(super::protocol::to_remote(&UiEvent::BackgroundTasks { tasks: log.background.clone() }));
        out
    }

    /// What the chat is reviewing (its last review_target call), if it said.
    pub fn review_target(&self, slot: &str) -> Option<ReviewTarget> {
        self.chats.lock().unwrap().get(slot)?.review.clone()
    }

    /// The chat's own title, when it has one: never the stand-in made from the first thing the user said, which would put their
    /// words on a lock screen.
    pub fn real_title(&self, slot: &str) -> Option<String> {
        self.chats.lock().unwrap().get(slot)?.title.clone()
    }

    /// How far the chat's own plan has got, as steps done and steps in all (None when it keeps none): counts only, never what the
    /// steps say.
    pub fn steps(&self, slot: &str) -> Option<(u32, u32)> {
        let chats = self.chats.lock().unwrap();
        let todos = chats.get(slot)?.todos.as_ref().filter(|t| !t.is_empty())?;
        Some((todos.iter().filter(|t| t.status == "completed").count() as u32, todos.len() as u32))
    }

    /// The subscription's usage as the last chat to report it said: how much of the window, when it resets, and the status.
    pub fn plan_updated_at(&self) -> Option<u64> { self.plan.lock().unwrap().updated_at }

    pub fn provider_usage(&self) -> Vec<crate::ui_event::ProviderUsage> { self.plan.lock().unwrap().providers.values().cloned().collect() }

    pub fn plan(&self) -> Option<(f64, Option<u64>, String)> {
        match self.plan.lock().unwrap().five.as_ref()? {
            UiEvent::PlanUsage { used, resets_at, status } => Some((*used, *resets_at, status.clone())),
            _ => None,
        }
    }

    /// The other Claude accounts' limits, named as the window lists them (an account it no longer lists is left out).
    pub fn account_plans(&self) -> Vec<super::protocol::RemoteAccountPlan> {
        let names = self.accounts.lock().unwrap().clone();
        let plan = self.plan.lock().unwrap();
        plan.accounts
            .iter()
            .filter_map(|(id, (five, week))| {
                let name = names.iter().find(|a| &a.id == id)?.name.clone();
                Some(super::protocol::RemoteAccountPlan { id: id.clone(), name, used: five.map(|f| f.0), resets_at: five.and_then(|f| f.1), week_used: week.map(|w| w.0), week_resets_at: week.and_then(|w| w.1) })
            })
            .collect()
    }

    /// The weekly window as the last chat to report it said: how much of it, and when it resets.
    pub fn week(&self) -> Option<(f64, Option<u64>)> {
        self.plan.lock().unwrap().week
    }

    /// What the chat's step printed when it finished, if the hub still keeps it, cut to what a phone is sent. Only for the
    /// steps whose output a phone is meant to read (see `output_may_be_read`): never what Claude read from a file.
    pub fn step_output(&self, slot: &str, tool_use_id: &str) -> Option<String> {
        let chats = self.chats.lock().unwrap();
        let log = chats.get(slot)?;
        let allowed = log.entries.iter().any(|(e, _)| matches!(&e.event, UiEvent::ToolStarted { parent: None, tool_use_id: id, name, .. } if id == tool_use_id && output_may_be_read(name)));
        if !allowed {
            return None;
        }
        let output = log.entries.iter().rev().find_map(|(e, _)| match &e.event {
            UiEvent::ToolFinished { parent: None, tool_use_id: id, output, .. } if id == tool_use_id => Some(output.as_str()),
            _ => None,
        })?;
        let mut cut: String = output.chars().take(super::protocol::STEP_OUTPUT_MAX).collect();
        if output.chars().count() > super::protocol::STEP_OUTPUT_MAX {
            cut.push_str(super::protocol::CUT);
        }
        Some(cut)
    }

    /// What came after event `after` of the chat (None: no such chat).
    pub fn since(&self, slot: &str, after: u64) -> Option<Since> {
        let chats = self.chats.lock().unwrap();
        let log = chats.get(slot)?;
        let kept = |from: u64| log.entries.iter().filter(|(e, _)| e.seq > from).map(|(e, _)| e.clone()).collect();
        // A log can only vouch for what came after an event it saw. One made afresh after the chat slept never saw `after` (its
        // numbers went on from the bus's): it would answer "nothing since", and a phone back from a while away kept the chat as it
        // left it, missing its end, until the app was killed and the chat loaded whole.
        Some(if after < log.floor || after > log.last_seq { Since::TooOld { kept: kept(0) } } else { Since::Events(kept(after)) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hub() -> SessionHub {
        SessionHub { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap: CHAT_CAP, now: || 1000 }
    }

    fn feed(hub: &SessionHub, slot: &str, events: Vec<UiEvent>) {
        let start = hub.chat(slot).map_or(0, |c| c.last_seq);
        for (i, event) in events.into_iter().enumerate() {
            hub.record(&BusEvent { slot: slot.into(), seq: start + i as u64 + 1, event });
        }
    }

    fn delta(block: &str, t: &str) -> UiEvent {
        UiEvent::TextDelta { parent: None, block_id: block.into(), text: t.into() }
    }

    fn user(t: &str) -> UiEvent {
        UiEvent::UserText { text: t.into(), at: None, sent_by: None, images: 0, record: None }
    }

    fn done() -> UiEvent {
        UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None }
    }

    fn events(s: Since) -> Vec<UiEvent> {
        match s {
            Since::Events(e) => e.into_iter().map(|e| e.event).collect(),
            Since::TooOld { .. } => panic!("expected events"),
        }
    }

    #[test]
    fn a_chat_is_paused_after_its_cap_of_automatic_turns_until_it_counts_again() {
        let hub = hub();
        hub.opened("lead", "/p");
        assert!(!hub.chat("lead").unwrap().auto_paused);
        feed(&hub, "lead", vec![UiEvent::AutoPaused { paused: true }]);
        assert!(hub.chat("lead").unwrap().auto_paused);
        let listed = crate::remote::protocol::RemoteChat::from(hub.chat("lead").unwrap());
        assert!(listed.auto_paused, "the phone's list says so");
        feed(&hub, "lead", vec![UiEvent::AutoPaused { paused: false }]);
        assert!(!hub.chat("lead").unwrap().auto_paused);
    }

    #[test]
    fn a_thread_is_ready_to_merge_from_its_leads_proposal_until_the_lead_says_it_ended() {
        let hub = hub();
        hub.opened("lead", "/p");
        hub.opened("w1", "/p-wt/w1");
        let proposed = |worker: &str| UiEvent::MergeProposed { thread: None, worker: worker.into(), name: "Login".into(), branch: "b".into(), into: "main".into(), summary: "s".into(), commits: 1, files: vec![], uncommitted: 0, loose: vec![], verdict: None, tip: None, restored: false };
        feed(&hub, "lead", vec![proposed("w1")]);
        assert!(hub.chat("w1").unwrap().ready_to_merge);
        assert!(!hub.chat("lead").unwrap().ready_to_merge, "the Lead itself waits on nothing");
        feed(&hub, "lead", vec![UiEvent::MergeResolved { worker: "w1".into(), outcome: "merged".into(), detail: "main".into() }]);
        assert!(!hub.chat("w1").unwrap().ready_to_merge);
        // A thread the hub doesn't list is not made to appear by it.
        feed(&hub, "lead", vec![proposed("gone")]);
        assert!(hub.chat("gone").is_none());
    }

    #[test]
    fn clearing_forgets_the_old_native_session_and_switching_drops_cached_commands() {
        let hub = SessionHub::default();
        feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "aaaa".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "ask".into(), claude_version: "".into() }, UiEvent::Commands { commands: vec![crate::ui_event::SlashCommand { name: "compact".into(), description: "".into(), argument_hint: "".into() }] }]);
        feed(&hub, "a", vec![UiEvent::ProviderChanged { provider: crate::provider::ProviderId::Codex.info(), key: "codex".into() }]);
        assert!(!hub.extras("a").iter().any(|e| matches!(e, super::super::protocol::RemoteEvent::Commands { commands } if !commands.is_empty())));
        feed(&hub, "a", vec![UiEvent::ConversationReset]);
        assert_eq!(hub.chat("a").unwrap().session_id, None);
    }

    #[test]
    fn a_chat_being_compacted_is_working_until_its_turn_ends() {
        let hub = hub();
        feed(&hub, "a", vec![user("fix it"), done()]);
        feed(&hub, "a", vec![UiEvent::Compacting]);
        let chat = hub.chat("a").unwrap();
        assert_eq!((chat.status, chat.preview.as_deref()), (ChatStatus::Working, Some("Compacting the chat")));
        // Compacted mid-turn (Claude Code ran out of room) the turn goes on: only its end makes the chat free.
        feed(&hub, "a", vec![UiEvent::Compacted]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Working);
        feed(&hub, "a", vec![done()]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Idle);
    }

    #[test]
    fn a_helper_still_at_work_after_the_turn_ended_leaves_the_chat_idle_so_it_can_be_cleared() {
        let hub = hub();
        feed(&hub, "a", vec![user("run the tests in the background"), done()]);
        let helper = Some("agent-1".to_string());
        feed(&hub, "a", vec![
            UiEvent::Thinking { parent: helper.clone() },
            UiEvent::ToolStarted { parent: helper.clone(), tool_use_id: "t9".into(), name: "Bash".into(), summary: "npm test".into() },
            UiEvent::TextDelta { parent: helper, block_id: "b9".into(), text: "still going".into() },
        ]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Idle);
        // The agent following up on its own is working.
        feed(&hub, "a", vec![UiEvent::Thinking { parent: None }]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Working);
    }

    #[test]
    fn a_chat_remembers_what_it_reviews_until_its_conversation_starts_again() {
        let hub = hub();
        assert_eq!(hub.review_target("a"), None);
        feed(&hub, "a", vec![UiEvent::ReviewTarget { pr: Some(7), base: None }]);
        assert_eq!(hub.review_target("a"), Some(ReviewTarget { pr: Some(7), base: None }));
        feed(&hub, "a", vec![UiEvent::ReviewTarget { pr: None, base: Some("main".into()) }]);
        assert_eq!(hub.review_target("a"), Some(ReviewTarget { pr: None, base: Some("main".into()) }));
        feed(&hub, "a", vec![UiEvent::ConversationReset]);
        assert_eq!(hub.review_target("a"), None);
    }

    #[test]
    fn a_finished_block_stands_for_the_pieces_it_streamed_in() {
        let hub = hub();
        let whole = |block: &str, t: &str| UiEvent::AssistantText { parent: None, block_id: block.into(), text: t.into(), at: None };
        feed(&hub, "a", vec![user("hi"), delta("b1", "Hel"), user("and"), delta("b1", "lo"), delta("b2", "other")]);
        feed(&hub, "a", vec![whole("b1", "Hello")]);
        // The first piece stays where it was, so a client that catches up draws the block above what was sent meanwhile.
        let kept = events(hub.since("a", 0).unwrap());
        assert_eq!(kept, vec![user("hi"), delta("b1", "Hel"), user("and"), delta("b2", "other"), whole("b1", "Hello")]);
        // What is counted is what is kept, and folding lets nothing fall off the front.
        {
            let chats = hub.chats.lock().unwrap();
            let log = &chats["a"];
            assert_eq!(log.bytes, log.entries.iter().map(|(e, _)| serde_json::to_vec(&e.event).unwrap().len()).sum::<usize>());
            assert_eq!(log.floor, 0);
        }
        // An id used again in a later turn keeps its own first piece, not the earlier turn's.
        feed(&hub, "a", vec![done(), user("again"), delta("b1", "Ye"), user("more"), delta("b1", "s"), whole("b1", "Yes")]);
        let kept = events(hub.since("a", 7).unwrap());
        assert_eq!(kept, vec![user("again"), delta("b1", "Ye"), user("more"), whole("b1", "Yes")]);
        // A subagent's block with the same id is its own, and keeps no piece.
        let sub = UiEvent::TextDelta { parent: Some("t1".into()), block_id: "b2".into(), text: "sub".into() };
        feed(&hub, "a", vec![sub.clone(), whole("b2", "other")]);
        assert!(events(hub.since("a", 0).unwrap()).contains(&sub));
        feed(&hub, "a", vec![UiEvent::AssistantText { parent: Some("t1".into()), block_id: "b2".into(), text: "sub".into(), at: None }]);
        assert!(!events(hub.since("a", 0).unwrap()).contains(&sub));
    }

    #[test]
    fn a_finished_reply_keeps_its_highlights_card() {
        let hub = hub();
        let card = || UiEvent::Highlights { block_id: "b1".into(), card: crate::highlights::Highlights { headline: "Built.".into(), lines: vec![], more: 0 } };
        let whole = UiEvent::AssistantText { parent: None, block_id: "b1".into(), text: "Hello".into(), at: None };
        // As it streams (the card with the first words), then as it ends (the card ahead of the whole text).
        feed(&hub, "a", vec![card(), delta("b1", "Hel"), delta("b1", "lo"), card(), whole.clone()]);
        assert_eq!(events(hub.since("a", 0).unwrap()), vec![card(), delta("b1", "Hel"), card(), whole]);
    }

    #[test]
    fn a_finished_reply_keeps_its_widgets_and_only_the_last_layout() {
        let hub = hub();
        let layout = || UiEvent::Widgets { block_id: "b1".into(), parts: vec![crate::widgets::ReplyPart { text: "Hello".into(), widget: None }] };
        let whole = UiEvent::AssistantText { parent: None, block_id: "b1".into(), text: "Hello".into(), at: None };
        feed(&hub, "a", vec![layout(), delta("b1", "Hel"), delta("b1", "lo"), layout(), whole.clone()]);
        // Each layout says all the one before it did: only the last is kept.
        assert_eq!(events(hub.since("a", 0).unwrap()), vec![delta("b1", "Hel"), layout(), whole]);
    }

    #[test]
    fn a_chat_keeps_no_more_than_its_cap_and_a_client_too_far_behind_starts_again() {
        let hub = SessionHub { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap: 400, now: || 1 };
        let long = "x".repeat(150);
        feed(&hub, "a", (0..6).map(|_| UiEvent::AssistantText { parent: None, block_id: "b".into(), text: long.clone(), at: None }).collect());
        let Some(Since::TooOld { kept }) = hub.since("a", 0) else { panic!("events 1.. are gone") };
        assert!(!kept.is_empty() && kept.len() < 6);
        let first_kept = kept[0].seq;
        assert!(matches!(hub.since("a", first_kept - 1), Some(Since::Events(_))), "from right before what's kept, nothing is missing");
        assert_eq!(events(hub.since("a", 6).unwrap()), vec![]);
        assert!(hub.since("nope", 0).is_none());
    }

    #[test]
    fn a_chat_listed_again_after_it_slept_cant_vouch_for_what_came_before() {
        let hub = hub();
        feed(&hub, "a", vec![delta("b", "one"), delta("b", "two"), delta("b", "three")]);
        assert_eq!(events(hub.since("a", 2).unwrap()).len(), 1);
        // It slept: closing it let its log go, and the window listed it again as asleep, with nothing kept.
        hub.closed("a");
        hub.asleep("a", "/p", Some("T".into()), Some("s1".into()));
        assert!(matches!(hub.since("a", 2), Some(Since::TooOld { .. })), "a phone that saw up to 2 must start again, not be told nothing came");
        assert!(matches!(hub.since("a", 3), Some(Since::TooOld { .. })), "nor can it vouch for 3: it never saw it");
        // Woken, it goes on numbering from the bus's 4: it holds 4 on, and nothing before.
        hub.record(&BusEvent { slot: "a".into(), seq: 4, event: delta("c", "four") });
        assert!(matches!(hub.since("a", 2), Some(Since::TooOld { .. })));
        assert_eq!(events(hub.since("a", 3).unwrap()).len(), 1, "from right before what it holds, nothing is missing");
        assert_eq!(events(hub.since("a", 4).unwrap()), vec![]);
    }

    #[test]
    fn the_newest_event_is_kept_even_when_it_is_bigger_than_the_cap() {
        let hub = SessionHub { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap: 10, now: || 1 };
        feed(&hub, "a", vec![user("a long message, longer than the cap")]);
        assert_eq!(events(hub.since("a", 0).unwrap()).len(), 1);
    }

    #[test]
    fn a_chats_steps_are_counted_and_its_real_title_is_never_the_stand_in() {
        let hub = SessionHub { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap: 10, now: || 1 };
        let todo = |s: &str| crate::ui_event::Todo { content: "secret step".into(), status: s.into(), active_form: "a".into() };
        feed(&hub, "a", vec![UiEvent::UserText { text: "my first message".into(), at: None, sent_by: None, images: 0, record: None }]);
        assert_eq!(hub.steps("a"), None, "no plan yet");
        assert_eq!(hub.chat("a").unwrap().title.as_deref(), Some("my first message"), "the list may stand in the first message");
        assert_eq!(hub.real_title("a"), None, "but the lock screen never does");
        feed(&hub, "a", vec![UiEvent::Todos { parent: None, items: vec![todo("completed"), todo("in_progress"), todo("pending")] }]);
        assert_eq!(hub.steps("a"), Some((1, 3)));
        feed(&hub, "a", vec![UiEvent::Todos { parent: None, items: vec![] }]);
        assert_eq!(hub.steps("a"), None, "an empty plan is no plan");
        hub.titled("a", "Release 0.1.63");
        assert_eq!(hub.real_title("a").as_deref(), Some("Release 0.1.63"));
        assert_eq!((hub.steps("nope"), hub.real_title("nope")), (None, None));
    }

    #[test]
    fn a_threads_progress_comes_from_its_own_checklist_and_says_when_it_is_parked_on_a_job() {
        let hub = hub();
        hub.opened("lead", "/p");
        hub.opened("w1", "/p-wt/w1");
        hub.teamed("w1", Some("lead"), None, Some("/p"));
        let todo = |s: &str, c: &str| crate::ui_event::Todo { content: c.into(), status: s.into(), active_form: format!("{c}…") };
        assert_eq!(hub.chat("w1").unwrap().progress, None, "no checklist, nothing running: no bar");
        feed(&hub, "w1", vec![UiEvent::Todos { parent: None, items: vec![todo("completed", "Tests"), todo("in_progress", "Card"), todo("pending", "Phone")] }]);
        let p = hub.chat("w1").unwrap().progress.unwrap();
        assert_eq!((p.done, p.total, p.step.as_deref(), p.parked), (1, 3, Some("Card…"), false));
        // A job runs, but the orchestra hasn't parked the thread (a dev server it already told its coordinator of): not parked.
        let job = crate::ui_event::BackgroundTask { id: "b".into(), task_type: "local_bash".into(), description: "cargo build".into() };
        feed(&hub, "w1", vec![UiEvent::BackgroundTasks { tasks: vec![job] }]);
        assert!(!hub.chat("w1").unwrap().progress.unwrap().parked);
        // Its turn ended with that command running and its coordinator not told: parked, and it says on what.
        feed(&hub, "w1", vec![UiEvent::ThreadParked { parked: true }]);
        let p = hub.chat("w1").unwrap().progress.unwrap();
        assert!(p.parked && p.waiting_on.as_deref() == Some("cargo build"), "{p:?}");
        // The cap ran out, though the job still runs: parked no longer.
        feed(&hub, "w1", vec![UiEvent::ThreadParked { parked: false }]);
        let p = hub.chat("w1").unwrap().progress.unwrap();
        assert!(!p.parked && p.waiting_on.is_none(), "{p:?}");
        // Not a thread: never has it, so a plain chat's row stays as it was.
        hub.opened("plain", "/p");
        feed(&hub, "plain", vec![UiEvent::Todos { parent: None, items: vec![todo("pending", "x")] }]);
        assert_eq!(hub.chat("plain").unwrap().progress, None);
    }

    #[test]
    fn a_log_made_after_its_thread_parked_starts_parked_from_the_orchestras_own_state() {
        let hub = hub();
        hub.seed_parked(std::sync::Arc::new(|slot| slot == "w1"));
        hub.opened("w1", "/p-wt/w1");
        hub.teamed("w1", Some("lead"), None, Some("/p"));
        let job = crate::ui_event::BackgroundTask { id: "b".into(), task_type: "local_bash".into(), description: "npm run dev".into() };
        feed(&hub, "w1", vec![UiEvent::BackgroundTasks { tasks: vec![job] }]);
        let p = hub.chat("w1").unwrap().progress.unwrap();
        assert!(p.parked && p.waiting_on.as_deref() == Some("npm run dev"), "{p:?}");
        // Another thread, not parked: not.
        hub.opened("w2", "/p-wt/w2");
        hub.teamed("w2", Some("lead"), None, Some("/p"));
        let job = crate::ui_event::BackgroundTask { id: "c".into(), task_type: "local_bash".into(), description: "x".into() };
        feed(&hub, "w2", vec![UiEvent::BackgroundTasks { tasks: vec![job] }]);
        assert!(hub.chat("w2").unwrap().progress.is_none_or(|p| !p.parked));
    }

    #[test]
    fn keeps_what_each_project_runs_on_with_no_folder_twice_and_only_known_efforts() {
        let hub = hub();
        let run = |folder: Option<&str>, provider: &str, model: Option<&str>, effort: Option<&str>| super::super::protocol::RemoteProjectRun { folder: folder.map(Into::into), provider: provider.into(), model: model.map(Into::into), effort: effort.map(Into::into) };
        hub.set_runs(vec![run(None, "claude", Some("Opus 5.5"), Some("high")), run(Some("/p/a"), "codex", Some("Max"), Some("loud")), run(Some("/p/a"), "claude", None, None), run(Some("/p/b"), "", None, None), run(Some("/p/c"), "claude", Some("bad\nname"), None)]);
        assert_eq!(hub.runs(), vec![run(None, "claude", Some("Opus 5.5"), Some("high")), run(Some("/p/a"), "codex", Some("Max"), None), run(Some("/p/c"), "claude", None, None)]);
    }

    #[test]
    fn provider_usage_does_not_replace_claudes_subscription() {
        let hub = hub();
        feed(&hub, "a", vec![UiEvent::PlanUsage { used: 1.0, resets_at: None, status: "rejected".into() }]);
        let usage = crate::ui_event::ProviderUsage { provider: "codex".into(), updated_at: 10, windows: vec![crate::ui_event::UsageWindow { label: "5 hours".into(), used: 0.2, resets_at: None, minutes: Some(300) }] };
        feed(&hub, "b", vec![UiEvent::ProviderUsage { usage: usage.clone() }]);
        assert_eq!(hub.plan().unwrap().0, 1.0);
        assert_eq!(hub.provider_usage(), vec![usage]);
    }

    #[test]
    fn a_chat_on_a_second_account_keeps_its_limits_apart_from_the_default_logins() {
        let hub = SessionHub { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap: 10, now: || 1 };
        hub.set_accounts(vec![super::super::protocol::RemoteAccount { id: "work".into(), name: "Work".into() }]);
        feed(&hub, "a", vec![UiEvent::PlanUsage { used: 0.2, resets_at: Some(5), status: "allowed".into() }]);
        feed(&hub, "b", vec![UiEvent::AssistantText { parent: None, block_id: "x".into(), text: "y".into(), at: None }]);
        hub.set_account_of("b", Some("work"));
        feed(&hub, "b", vec![UiEvent::PlanUsage { used: 0.6, resets_at: Some(7), status: "allowed".into() }, UiEvent::WeekUsage { used: 0.86, resets_at: Some(900) }]);
        assert_eq!(hub.plan(), Some((0.2, Some(5), "allowed".to_string())), "the default login's is not overwritten");
        assert_eq!(hub.week(), None);
        let plans = hub.account_plans();
        assert_eq!(plans.len(), 1);
        assert_eq!((plans[0].name.as_str(), plans[0].used, plans[0].week_used), ("Work", Some(0.6), Some(0.86)));
        // An account the window no longer lists is left out.
        hub.set_accounts(vec![]);
        assert!(hub.account_plans().is_empty());
    }

    #[test]
    fn the_latest_commands_plan_and_context_are_kept_past_the_events_cap() {
        let hub = SessionHub { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap: 10, now: || 1 };
        let todo = |s: &str| crate::ui_event::Todo { content: "a".into(), status: s.into(), active_form: "a".into() };
        feed(&hub, "a", vec![UiEvent::Todos { parent: None, items: vec![todo("pending")] }, UiEvent::Todos { parent: None, items: vec![todo("completed")] }, UiEvent::ContextUsed { tokens: 50_000 }, UiEvent::PlanUsage { used: 0.2, resets_at: None, status: "allowed".into() }]);
        feed(&hub, "b", vec![UiEvent::PlanUsage { used: 0.3, resets_at: Some(5), status: "allowed".into() }]);
        // Pushed out of the few events kept, they are still told.
        feed(&hub, "a", (0..4).map(|_| UiEvent::AssistantText { parent: None, block_id: "x".into(), text: "y".repeat(200), at: None }).collect());
        use super::super::protocol::RemoteEvent as R;
        let told = hub.extras("a");
        assert!(matches!(&told[0], R::Todos { items } if items[0].status == "completed"));
        assert_eq!(told[1], R::Context { tokens: 50_000, window: None });
        assert_eq!(told[2], R::Background { tasks: vec![] });
        assert_eq!(told.len(), 3);
        assert_eq!(hub.plan(), Some((0.3, Some(5), "allowed".to_string())), "the account's usage is the last one said, by any chat");
        assert_eq!(hub.week(), None, "nothing has said the week yet");
        feed(&hub, "a", vec![UiEvent::WeekUsage { used: 0.12, resets_at: Some(900) }]);
        feed(&hub, "b", vec![UiEvent::PlanUsage { used: 0.5, resets_at: Some(6), status: "allowed".into() }]);
        assert_eq!(hub.week(), Some((0.12, Some(900))), "the week is kept apart from the five-hour window, whichever is said after");
        // A turn's result says the model's context size, and it is told from then on.
        let mut finished = done();
        if let UiEvent::TurnDone { context_window, .. } = &mut finished {
            *context_window = Some(200_000);
        }
        feed(&hub, "a", vec![finished]);
        assert_eq!(hub.extras("a")[1], R::Context { tokens: 50_000, window: Some(200_000) });
        feed(&hub, "a", vec![UiEvent::ConversationReset]);
        assert_eq!(hub.extras("a"), vec![R::Background { tasks: vec![] }], "a new conversation has no plan and holds nothing");
    }

    #[test]
    fn what_runs_in_the_background_is_told_until_it_ends_or_the_chat_sleeps() {
        let hub = SessionHub { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap: 10, now: || 1 };
        let task = |d: &str| crate::ui_event::BackgroundTask { id: d.into(), task_type: "local_bash".into(), description: d.into() };
        use super::super::protocol::RemoteEvent as R;
        let background = |hub: &SessionHub| hub.extras("a").into_iter().find(|e| matches!(e, R::Background { .. }));
        feed(&hub, "a", vec![UiEvent::BackgroundTasks { tasks: vec![task("npm run dev"), task("cargo watch")] }]);
        assert_eq!(background(&hub), Some(R::Background { tasks: vec!["npm run dev".into(), "cargo watch".into()] }));
        feed(&hub, "a", vec![UiEvent::BackgroundTasks { tasks: vec![task("cargo watch")] }]);
        assert_eq!(background(&hub), Some(R::Background { tasks: vec!["cargo watch".into()] }));
        feed(&hub, "a", vec![UiEvent::AgentAsleep { asleep: true }]);
        assert_eq!(background(&hub), Some(R::Background { tasks: vec![] }), "a sleeping chat's claude runs nothing");
        feed(&hub, "a", vec![UiEvent::AgentAsleep { asleep: false }, UiEvent::BackgroundTasks { tasks: vec![task("x")] }, UiEvent::SessionEnded { code: Some(0), stderr_tail: String::new() }]);
        assert_eq!(background(&hub), Some(R::Background { tasks: vec![] }), "nor does one that ended");
    }

    /// Woken with no message sent yet, a chat whose agent had died is idle: only an idle chat can be moved to another provider.
    #[test]
    fn a_chat_that_died_is_idle_once_its_agent_starts_again() {
        let hub = hub();
        let starts = || UiEvent::ProviderChanged { provider: crate::provider::ProviderId::Claude.info(), key: "claude".into() };
        feed(&hub, "a", vec![starts(), UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }]);
        let now = |hub: &SessionHub| hub.chat("a").map(|c| (c.status, c.failed)).unwrap();
        assert_eq!(now(&hub), (ChatStatus::Ended, true));
        hub.asleep("a", "/p", None, Some("s1".into()));
        feed(&hub, "a", vec![starts()]);
        hub.awake("a");
        assert_eq!(now(&hub), (ChatStatus::Idle, false));
        // It dies again: said again.
        feed(&hub, "a", vec![UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }]);
        assert_eq!(now(&hub), (ChatStatus::Ended, true));
    }

    #[test]
    fn a_finished_steps_output_is_told_while_it_is_kept_and_cut_when_long() {
        let hub = hub();
        let finished = |id: &str, output: String| UiEvent::ToolFinished { parent: None, tool_use_id: id.into(), is_error: false, output };
        let started = |id: &str, name: &str| UiEvent::ToolStarted { parent: None, tool_use_id: id.into(), name: name.into(), summary: String::new() };
        feed(
            &hub,
            "a",
            vec![
                started("t1", "Bash"),
                finished("t1", "ok\n3 passed".into()),
                started("t2", "mcp__claude_ai_Linear__list_issues"),
                finished("t2", "x".repeat(super::super::protocol::STEP_OUTPUT_MAX + 50)),
                UiEvent::ToolStarted { parent: Some("sub".into()), tool_use_id: "t3".into(), name: "Bash".into(), summary: String::new() },
                UiEvent::ToolFinished { parent: Some("sub".into()), tool_use_id: "t3".into(), is_error: false, output: "a subagent's".into() },
                started("t4", "Read"),
                finished("t4", "API_KEY=hunter2".into()),
                finished("t5", "no start was kept".into()),
            ],
        );
        assert_eq!(hub.step_output("a", "t1").as_deref(), Some("ok\n3 passed"));
        let long = hub.step_output("a", "t2").unwrap();
        assert!(long.ends_with(super::super::protocol::CUT) && long.chars().count() < super::super::protocol::STEP_OUTPUT_MAX + 100);
        assert_eq!((hub.step_output("a", "t3"), hub.step_output("a", "nope"), hub.step_output("b", "t1")), (None, None, None), "a subagent's step, one never seen, a chat not kept");
        // What Claude read from a file stays on the Mac, as does the output of a step whose start isn't kept.
        assert_eq!((hub.step_output("a", "t4"), hub.step_output("a", "t5")), (None, None));
        for tool in ["Read", "Grep", "Glob", "WebFetch", "WebSearch", "Edit", "Write", "MultiEdit", "NotebookEdit", "TodoWrite", "mcp__x", "mcp____y", "Bashx", ""] {
            assert!(!output_may_be_read(tool), "{tool}");
        }
        for tool in ["Bash", "BashOutput", "Skill", "Agent", "Task", "advisor", "mcp__github__get_file"] {
            assert!(output_may_be_read(tool), "{tool}");
        }
    }

    #[test]
    fn a_session_that_ends_on_its_own_is_failed_until_a_new_one_starts_but_a_stop_by_the_user_is_not() {
        let hub = hub();
        hub.opened("a", "/p");
        assert!(!hub.chat("a").unwrap().failed);
        // As the window shows it: any end the user didn't ask for is the red banner, whatever the exit code says.
        for code in [Some(1), Some(0), None] {
            feed(&hub, "a", vec![UiEvent::SessionEnded { code, stderr_tail: String::new() }]);
            assert!(hub.chat("a").unwrap().failed, "{code:?}");
            feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "s".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() }]);
            assert!(!hub.chat("a").unwrap().failed, "a new session clears it");
        }
        // Stop on a turn in flight, then the session ends: quiet.
        feed(&hub, "a", vec![user("go"), UiEvent::TurnStopping, UiEvent::SessionEnded { code: Some(137), stderr_tail: String::new() }]);
        assert!(!hub.chat("a").unwrap().failed);
        // The turn ends first, then the session (what the window sees on a real Stop): still the user's stop.
        feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "s".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() }, user("go"), UiEvent::TurnStopping, done(), UiEvent::SessionEnded { code: Some(137), stderr_tail: String::new() }]);
        let c = hub.chat("a").unwrap();
        assert!(!c.failed, "a Stop that ends the turn before the session isn't a failure");
        assert_ne!(c.status, ChatStatus::Working);
        // A second Stop with nothing running doesn't undo the first.
        feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "s".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() }, user("go"), UiEvent::TurnStopping, done(), UiEvent::TurnStopping, UiEvent::SessionEnded { code: Some(137), stderr_tail: String::new() }]);
        assert!(!hub.chat("a").unwrap().failed);
        // The stop is forgotten once the next message goes in.
        feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "s".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() }, user("again"), UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }]);
        assert!(hub.chat("a").unwrap().failed);
        // A stop with no turn running is nothing to remember.
        feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "s".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() }, UiEvent::TurnStopping, UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }]);
        assert!(hub.chat("a").unwrap().failed);
    }

    // A message can go in after Stop, before the stopped turn has ended: the stop is still the user's.
    #[test]
    fn a_message_sent_while_a_stopped_turn_ends_leaves_the_stop_the_users_own() {
        let hub = hub();
        hub.opened("a", "/p");
        feed(&hub, "a", vec![user("go"), UiEvent::TurnStopping, user("and this"), done(), UiEvent::SessionEnded { code: Some(137), stderr_tail: String::new() }]);
        assert!(!hub.chat("a").unwrap().failed);
    }

    // A claude taken away mid-turn (a restart, a Lead's stop, a sleep) takes its work and any stop of it along: the chat
    // isn't left working, and what fails after isn't passed off as the user's stop.
    #[test]
    fn a_stop_and_the_work_go_with_the_claude_they_were_for() {
        for taken in [UiEvent::ProviderChanged { provider: crate::provider::ProviderId::Claude.info(), key: "claude".into() }, UiEvent::AgentStopped { reason: None }, UiEvent::AgentAsleep { asleep: true }] {
            let hub = hub();
            hub.opened("a", "/p");
            feed(&hub, "a", vec![user("go"), UiEvent::TurnStopping, taken.clone()]);
            assert_ne!(hub.chat("a").unwrap().status, ChatStatus::Working, "{taken:?}");
            feed(&hub, "a", vec![UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }]);
            assert!(hub.chat("a").unwrap().failed, "{taken:?}");
        }
    }

    // A message sent mid-turn that claude didn't read runs as a turn of its own, which it only says by starting one.
    #[test]
    fn a_message_taken_up_as_a_turn_of_its_own_shows_the_chat_working() {
        let start = || UiEvent::SessionStarted { session_id: "s".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() };
        let read = || UiEvent::ToolFinished { parent: None, tool_use_id: "t".into(), is_error: false, output: String::new() };
        let working = |events: Vec<UiEvent>| {
            let hub = hub();
            hub.opened("a", "/p");
            feed(&hub, "a", events);
            hub.chat("a").unwrap().status == ChatStatus::Working
        };
        assert!(working(vec![user("go"), delta("b", "Looking"), user("and this"), done(), start()]));
        // Read during its turn, or with nothing sent mid-turn, no turn follows: a start says nothing of work.
        assert!(!working(vec![user("go"), user("and this"), read(), done(), start()]));
        // As the window counts it: a step that failed was read along with too, one a stop cut off wasn't.
        let failed = || UiEvent::ToolFinished { parent: None, tool_use_id: "t".into(), is_error: true, output: String::new() };
        assert!(!working(vec![user("go"), user("and this"), failed(), done(), start()]));
        assert!(working(vec![user("go"), user("and this"), UiEvent::TurnStopping, failed(), done(), start()]));
        assert!(!working(vec![user("go"), done(), start()]));
        // Its claude gone, the message went with it: the next claude's start is no turn of it.
        for taken in [UiEvent::ProviderChanged { provider: crate::provider::ProviderId::Claude.info(), key: "claude".into() }, UiEvent::AgentStopped { reason: None }, UiEvent::AgentAsleep { asleep: true }, UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }] {
            assert!(!working(vec![user("go"), user("and this"), taken.clone(), start()]), "{taken:?}");
        }
    }

    #[test]
    fn a_chat_is_settled_once_no_turn_runs_or_waits_to() {
        let hub = hub();
        assert!(!hub.settled("a"), "a chat it doesn't know");
        feed(&hub, "a", vec![user("one")]);
        assert!(!hub.settled("a"));
        // Sent while the turn ran and not read in it: claude runs it next, though no turn runs for a moment.
        feed(&hub, "a", vec![user("two"), done()]);
        assert!(!hub.settled("a"));
        feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "s".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() }, done()]);
        assert!(hub.settled("a"));
    }

    #[test]
    fn status_follows_turns_prompts_and_sleep() {
        let hub = hub();
        hub.opened("a", "/p");
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Idle);
        feed(&hub, "a", vec![user("go")]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Working);
        feed(&hub, "a", vec![UiEvent::PermissionRequested { request_id: "p1".into(), tool_name: "Bash".into(), input: serde_json::json!({}) }]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::NeedsYou);
        feed(&hub, "a", vec![UiEvent::PermissionResolved { request_id: "p1".into(), allow: true, by: "desktop".into() }]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Working);
        feed(&hub, "a", vec![UiEvent::PermissionRequested { request_id: "p2".into(), tool_name: "Bash".into(), input: serde_json::json!({}) }, UiEvent::PermissionWithdrawn { request_id: "p2".into() }, done()]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Idle);
        feed(&hub, "a", vec![UiEvent::SessionEnded { code: Some(1), stderr_tail: String::new() }]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Ended);
        hub.asleep("a", "/p", Some("Release".into()), Some("s1".into()));
        let c = hub.chat("a").unwrap();
        assert_eq!((c.status, c.title.as_deref(), c.session_id.as_deref()), (ChatStatus::Asleep, Some("Release"), Some("s1")));
        feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "s1".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() }]);
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Idle);
        hub.closed("a");
        assert!(hub.chat("a").is_none());
    }

    #[test]
    fn the_window_fills_a_chats_missing_session_but_never_replaces_claudes_own_or_lists_a_chat() {
        let hub = hub();
        hub.session("ghost", "aaaa-1111");
        assert!(hub.chat("ghost").is_none(), "a session for a chat the hub doesn't list doesn't list it");
        hub.opened("a", "/p");
        assert_eq!(hub.chat("a").unwrap().session_id, None);
        hub.session("a", "aaaa-1111");
        assert_eq!(hub.chat("a").unwrap().session_id.as_deref(), Some("aaaa-1111"));
        hub.session("a", "bbbb-2222");
        assert_eq!(hub.chat("a").unwrap().session_id.as_deref(), Some("aaaa-1111"), "the first one stands");
        // Claude's own start replaces it: that is the session now.
        feed(&hub, "a", vec![UiEvent::SessionStarted { session_id: "cccc-3333".into(), model: "m".into(), cwd: "/p".into(), permission_mode: "auto".into(), claude_version: "1".into() }]);
        assert_eq!(hub.chat("a").unwrap().session_id.as_deref(), Some("cccc-3333"));
    }

    #[test]
    fn a_chat_the_window_woke_is_awake_here_without_waiting_for_claudes_first_message() {
        let hub = hub();
        hub.asleep("a", "/p", Some("Old".into()), Some("aaaa-1111".into()));
        assert_eq!(hub.chat("a").unwrap().status, ChatStatus::Asleep);
        hub.awake("a");
        let a = hub.chat("a").unwrap();
        assert_eq!((a.status, a.session_id.as_deref(), a.title.as_deref()), (ChatStatus::Idle, Some("aaaa-1111"), Some("Old")), "awake, and nothing it knew is lost");
        // A chat the hub doesn't list isn't listed by it.
        hub.awake("ghost");
        assert!(hub.chat("ghost").is_none());
    }

    #[test]
    fn a_chat_has_the_mode_and_preset_the_window_says_and_only_for_a_chat_it_lists() {
        let hub = hub();
        hub.controls("ghost", "auto", Some("max"));
        assert!(hub.chat("ghost").is_none());
        hub.opened("a", "/p");
        hub.controls("a", "auto", Some("max"));
        let a = hub.chat("a").unwrap();
        assert_eq!((a.permissions.as_deref(), a.preset.as_deref()), (Some("auto"), Some("max")));
        // Something that isn't a mode leaves the mode as it was; the preset is whatever the window says.
        hub.controls("a", "bypassPermissions", None);
        let a = hub.chat("a").unwrap();
        assert_eq!((a.permissions.as_deref(), a.preset.as_deref()), (Some("auto"), None));
    }

    #[test]
    fn a_chat_has_its_projects_colour_only_as_a_hex_colour_and_only_if_it_is_listed() {
        let hub = hub();
        hub.colored("ghost", Some("#5b5bd6"));
        assert!(hub.chat("ghost").is_none());
        hub.opened("a", "/p");
        hub.colored("a", Some("#5b5bd6"));
        assert_eq!(hub.chat("a").unwrap().color.as_deref(), Some("#5b5bd6"));
        for bad in ["red", "#12345", "#12345g", "5b5bd6", "#5b5bd6;x", ""] {
            hub.colored("a", Some(bad));
            assert_eq!(hub.chat("a").unwrap().color, None, "{bad:?}");
        }
        hub.colored("a", Some("#0F8A7E"));
        hub.colored("a", None);
        assert_eq!(hub.chat("a").unwrap().color, None, "what the window says now replaces what it said");
    }

    #[test]
    fn a_chat_has_the_workflow_the_window_says_only_if_it_is_one_and_the_chat_is_listed() {
        let hub = hub();
        hub.flow("ghost", "steps");
        assert!(hub.chat("ghost").is_none());
        hub.opened("a", "/p");
        assert_eq!(hub.chat("a").unwrap().workflow, None);
        hub.flow("a", "steps");
        assert_eq!(hub.chat("a").unwrap().workflow.as_deref(), Some("steps"));
        hub.flow("a", "workflow");
        hub.flow("a", "");
        assert_eq!(hub.chat("a").unwrap().workflow.as_deref(), Some("steps"), "what isn't one leaves it as it was");
    }

    #[test]
    fn the_presets_the_window_offers_are_kept_with_their_texts_cut_short() {
        let hub = hub();
        let p = |id: &str, n: usize| RemotePreset { id: id.into(), name: "n".repeat(n), summary: "s".repeat(n) };
        hub.set_presets((0..50).map(|i| p(&format!("p{i}"), 500)).collect());
        let kept = hub.presets();
        assert_eq!(kept.len(), 40);
        assert_eq!((kept[0].name.len(), kept[0].summary.len()), (60, 160));
        hub.set_presets(vec![]);
        assert!(hub.presets().is_empty(), "what the window says now replaces what it said");
    }

    #[test]
    fn a_chat_is_titled_by_the_window_or_else_by_its_first_prompt_without_lanterns_notes() {
        let hub = hub();
        feed(&hub, "a", vec![user("[Lantern: this chat switched to Debug. The user picked it.]\n\nit crashes on save\nmore detail"), user("second")]);
        assert_eq!(hub.chat("a").unwrap().title.as_deref(), Some("it crashes on save"));
        hub.titled("a", "Save crash");
        assert_eq!(hub.chat("a").unwrap().title.as_deref(), Some("Save crash"));
    }

    #[test]
    fn notes_of_every_shape_are_left_out_of_a_title() {
        let settings = format!("{} … long:\n\nwith blank lines\n\n{}", crate::args::SETTINGS_NOTE_START, crate::args::NOTE_END);
        let guide = "[Lantern: this chat switched to Build. How Build works:\n\nBuild: …\n\n(end of Lantern's note)]";
        assert_eq!(title_from(&format!("{settings}\n\n{guide}\n\n[Lantern note: moved]\n\nship it")).as_deref(), Some("ship it"));
        assert_eq!(title_from(&"y".repeat(100)).unwrap().chars().count(), 81);
        assert_eq!(title_from("[Lantern: only a note]"), None);
    }

    fn said(text: &str) -> UiEvent {
        UiEvent::AssistantText { parent: None, block_id: "b".into(), text: text.into(), at: None }
    }

    fn started(parent: Option<&str>, name: &str, summary: &str) -> UiEvent {
        UiEvent::ToolStarted { parent: parent.map(String::from), tool_use_id: "t".into(), name: name.into(), summary: summary.into() }
    }

    #[test]
    fn a_preview_that_is_a_tools_step_carries_the_tools_name_alone() {
        let hub = hub();
        feed(&hub, "a", vec![user("go"), started(None, "Bash", "echo hunter2 && git push origin main")]);
        let c = hub.chat("a").unwrap();
        assert_eq!((c.preview.as_deref(), c.preview_tool.as_deref()), (Some("Bash echo hunter2 && git push origin main"), Some("Bash")));
        feed(&hub, "a", vec![started(None, "Odd tool; rm -rf /", "x")]);
        assert_eq!(hub.chat("a").unwrap().preview_tool.as_deref(), Some("Oddtoolrm-rf"), "only identifier characters survive");
        feed(&hub, "a", vec![UiEvent::Thinking { parent: None }]);
        assert_eq!(hub.chat("a").unwrap().preview_tool.as_deref(), Some(""), "the hub's own words are no tool");
        feed(&hub, "a", vec![started(None, "Read", "src/a.rs"), said("All done here."), done()]);
        let c = hub.chat("a").unwrap();
        assert_eq!((c.preview.as_deref(), c.preview_tool.as_deref()), (Some("All done here."), Some("")), "the chat's own words are no tool");
        feed(&hub, "b", vec![user("hi")]);
        assert_eq!(hub.chat("b").unwrap().preview_tool, None, "no preview, nothing to say of it");
    }

    #[test]
    fn a_chats_preview_is_the_tool_it_is_in_and_then_what_it_last_said() {
        let hub = hub();
        assert_eq!(hub.chat("a").map(|c| c.preview), None);
        feed(&hub, "a", vec![user("fix it")]);
        assert_eq!(hub.chat("a").unwrap().preview, None, "what the user typed is never the preview");
        feed(&hub, "a", vec![UiEvent::Thinking { parent: None }]);
        assert_eq!(hub.chat("a").unwrap().preview.as_deref(), Some("Thinking"));
        feed(&hub, "a", vec![started(None, "Bash", "npm test")]);
        assert_eq!(hub.chat("a").unwrap().preview.as_deref(), Some("Bash npm test"));
        feed(&hub, "a", vec![said("Looking at it.\n\nThe tests pass now. Want me to open a PR?"), done()]);
        assert_eq!(hub.chat("a").unwrap().preview.as_deref(), Some("The tests pass now. Want me to open a PR?"));
        // A new turn shows its tool again, and a reset clears everything.
        feed(&hub, "a", vec![user("go"), started(None, "Edit", "src/a.rs")]);
        assert_eq!(hub.chat("a").unwrap().preview.as_deref(), Some("Edit src/a.rs"));
        feed(&hub, "a", vec![UiEvent::ConversationReset]);
        assert_eq!(hub.chat("a").unwrap().preview, None);
    }

    #[test]
    fn the_post_hooks_turn_never_replaces_the_answer_in_the_preview() {
        let hub = hub();
        feed(&hub, "a", vec![user("fix it"), said("All fixed.")]);
        feed(&hub, "a", vec![UiEvent::UserText { text: crate::hooks::post_message("Update the brain if needed"), at: None, sent_by: Some("lantern".into()), images: 0, record: None }, UiEvent::Thinking { parent: None }, started(None, "Bash", "brain log"), said("The brain is updated."), done()]);
        assert_eq!(hub.chat("a").unwrap().preview.as_deref(), Some("All fixed."));
        // The user's next turn is its own again.
        feed(&hub, "a", vec![user("more"), said("Sure.")]);
        assert_eq!(hub.chat("a").unwrap().preview.as_deref(), Some("Sure."));
    }

    #[test]
    fn a_helpers_steps_and_words_never_move_a_chats_preview() {
        let hub = hub();
        feed(&hub, "a", vec![said("Done."), UiEvent::Thinking { parent: Some("t1".into()) }, started(Some("t1"), "Bash", "rm -rf x"), UiEvent::AssistantText { parent: Some("t1".into()), block_id: "s".into(), text: "helper".into(), at: None }]);
        assert_eq!(hub.chat("a").unwrap().preview.as_deref(), Some("Done."));
    }

    #[test]
    fn a_preview_line_is_one_short_line_that_reads_as_it_is() {
        assert_eq!(said_line("## **Done**\n```\ncode\n```").as_deref(), Some("Done"));
        assert_eq!(said_line("- one\n- `two` items\n\n").as_deref(), Some("two items"));
        assert_eq!(preview_line("a\n\tb   c").as_deref(), Some("a b c"));
        assert_eq!(preview_line("ls \u{202e}evil\u{0007}").as_deref(), Some("ls evil"));
        assert_eq!(preview_line(" \n "), None);
        let long = preview_line(&"y".repeat(100)).unwrap();
        assert_eq!(long.chars().count(), PREVIEW_LEN + 1);
        assert!(long.ends_with('…'));
    }

    #[test]
    fn chats_are_listed_most_recently_active_first() {
        static TICK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let hub = SessionHub { chats: Mutex::default(), parked_now: Mutex::default(), told: Mutex::default(), presets: Mutex::default(), providers: Mutex::default(), models: Mutex::default(), accounts: Mutex::default(), runs: Mutex::default(), plan: Mutex::default(), desk: Default::default(), single: Default::default(), work: Default::default(), web: Default::default(), cap: CHAT_CAP, now: || TICK.fetch_add(1, std::sync::atomic::Ordering::SeqCst) };
        hub.opened("old", "/p");
        hub.opened("new", "/p");
        feed(&hub, "old", vec![user("again")]);
        let order: Vec<String> = hub.chats().into_iter().map(|c| c.slot).collect();
        assert_eq!(order, vec!["old", "new"]);
    }
}
