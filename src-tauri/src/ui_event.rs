use crate::permission::rules::{Rule, Scope};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;

/// A provider-reported limit; durations are supplied by the provider, never assumed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct UsageWindow {
    pub label: String,
    pub used: f64,
    #[ts(type = "number | null")]
    pub resets_at: Option<u64>,
    pub minutes: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct ProviderUsage {
    pub provider: String,
    pub windows: Vec<UsageWindow>,
    #[ts(type = "number")]
    pub updated_at: u64,
}

/// Receives every event destined for the UI.
pub type Sink = Arc<dyn Fn(UiEvent) + Send + Sync>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SlashCommand {
    pub name: String,
    pub description: String,
    pub argument_hint: String,
}

/// One line of the plan Claude keeps with TodoWrite. `status`: "pending", "in_progress" or "completed".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Todo {
    pub content: String,
    pub status: String,
    pub active_form: String,
}

/// A model claude offers. `value` is what `--model` takes ("default" means no flag).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelOption {
    pub value: String,
    pub display_name: String,
    pub description: String,
    pub resolved_model: String,
    /// The thinking-effort levels it takes; empty when it has no effort setting (e.g. Haiku).
    pub effort_levels: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Hunk {
    pub old_start: u64,
    pub old_lines: u64,
    pub new_start: u64,
    pub new_lines: u64,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelCost {
    pub model: String,
    pub cost_usd: f64,
    /// Every input token: fresh, read from the cache and written to it.
    pub input_tokens: u64,
    pub output_tokens: u64,
    /// The part of `input_tokens` read from the prompt cache (cheap), and the part written to it (dearer than fresh input).
    #[serde(default)]
    pub cache_read_tokens: u64,
    #[serde(default)]
    pub cache_write_tokens: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BackgroundTask {
    pub id: String,
    /// claude's task type: "local_bash", "local_agent", …
    pub task_type: String,
    pub description: String,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum UiEvent {
    ProviderChanged { provider: crate::provider::ProviderInfo, key: String },
    SessionStarted { session_id: String, model: String, cwd: String, permission_mode: String, claude_version: String },
    /// Something the user typed, and when (ms since the epoch). History replay emits these; so does every message sent
    /// live, with `sent_by`: who sent it ("desktop", or a paired phone's id). The window adds its own messages itself, so
    /// it isn't sent the ones that say "desktop" (see remote::SENT_BY_DESKTOP).
    UserText {
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        at: Option<u64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        sent_by: Option<String>,
        /// How many pictures went with it (from a phone). The pictures themselves are never part of an event: they go to
        /// Claude and nowhere else, so the window and the phones are only told how many.
        #[serde(default, skip_serializing_if = "is_zero")]
        images: u32,
        /// The message's id in the chat's transcript: its pictures are asked for by it (see pictures.rs).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        record: Option<String>,
    },
    Thinking { parent: Option<String> },
    TextDelta { parent: Option<String>, block_id: String, text: String },
    AssistantText {
        parent: Option<String>,
        block_id: String,
        text: String,
        /// When the whole reply was said (ms since the epoch): stamped as it goes out live, the transcript record's own when
        /// replayed. None where neither says.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<u64>,
    },
    /// The card of a reply's highlights block (see highlights.rs), of the main thread's text `block_id`: after its block
    /// closes, and again after the whole text.
    Highlights { block_id: String, card: crate::highlights::Highlights },
    /// How the main thread's text `block_id` is laid out around its widgets (see widgets.rs): sent as one starts to be
    /// written, as it grows, when it closes and again ahead of the whole text.
    Widgets { block_id: String, parts: Vec<crate::widgets::ReplyPart> },
    ToolStarted { parent: Option<String>, tool_use_id: String, name: String, summary: String },
    EditApplied {
        parent: Option<String>,
        tool_use_id: String,
        path: String,
        created: bool,
        hunks: Vec<Hunk>,
        /// Content before this edit (None = file was created). Kept in Rust only.
        #[serde(skip_serializing)]
        original: Option<String>,
    },
    ToolFinished { parent: Option<String>, tool_use_id: String, is_error: bool, output: String },
    /// A Bash step that ran tests, read from its full output (sent right after its ToolFinished).
    TestRun { parent: Option<String>, tool_use_id: String, command: String, run: crate::test_runs::TestRun },
    /// The person stopped this chat's turn (Stop here, on a phone, or wherever it was asked for), before the interrupt has
    /// landed. What follows is what a stop leaves behind: a step claude was in the middle of, which ends with an error result,
    /// and the turn's own end. Neither is a failure of the work: it is the person's own doing, and everyone is told so they
    /// can say "Stopped" rather than "Failed".
    TurnStopping,
    Retrying { attempt: u64, max_retries: u64, error: String },
    /// `context_window`: the model's context size in tokens, from the result's per-model usage.
    /// `cost_usd` and `tokens` are this turn's (None when they can't be told apart from the session's totals, see
    /// stream_parser.rs); `session_cost_usd` and `session_tokens` are the claude process's running totals.
    TurnDone {
        /// When the turn ended, in ms: the Mac's, as it went out. None for one read back.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<u64>,
        is_error: bool,
        result: Option<String>,
        cost_usd: Option<f64>,
        tokens: Option<u64>,
        session_cost_usd: Option<f64>,
        session_tokens: u64,
        duration_ms: Option<u64>,
        auth_hint: bool,
        denied: usize,
        context_window: Option<u64>,
    },
    /// How many tokens the conversation takes up as of the latest main-thread API call.
    ContextUsed { tokens: u64 },
    /// What claude is running in the background now (a Bash command with run_in_background, a background agent…):
    /// the whole list each time it changes. They can outlive the turn; when one ends claude may reply on its own.
    BackgroundTasks { tasks: Vec<BackgroundTask> },
    /// A background task began, and the tool call that started it (a Bash step with run_in_background).
    TaskStarted { task_id: String, tool_use_id: String },
    /// A background task ended: "completed", "failed", "killed"…, and claude's one-line summary of it.
    TaskEnded { task_id: String, tool_use_id: String, status: String, summary: String },
    /// The slash commands this claude offers (reply to `initialize`).
    Commands { commands: Vec<SlashCommand> },
    /// The model an agent's messages come from (`parent`: the subagent's Agent call; None: the main thread), when it
    /// changes.
    AgentModel { parent: Option<String>, model: String },
    /// A subagent started: the Agent (or Task) call, its type ("Explore", a custom agent) and description, and the
    /// model it asked for, if any.
    AgentStarted { tool_use_id: String, subagent_type: String, description: String, model: Option<String> },
    /// What a running subagent is doing, as claude reports it.
    AgentProgress { tool_use_id: String, description: String, tokens: u64, tool_uses: u64, duration_ms: u64 },
    /// Claude consulted the advisor (Claude Code's advisor tool, a server tool).
    AdvisorStarted { parent: Option<String>, id: String },
    /// The advisor answered: "reviewed", "declined" or "unavailable" (with its error code).
    AdvisorDone { parent: Option<String>, id: String, outcome: String, error_code: Option<String> },
    /// Work that runs off the stream, whose transcripts are on disk: a Workflow's agents (`dir`: its transcript
    /// folder) or a background subagent (`dir` None: found by its Agent call). The session follows it (offstream.rs)
    /// and doesn't pass this on.
    Offstream { tool_use_id: String, dir: Option<String> },
    /// What the turn cost per model (the main model, subagents', the advisor's): empty when the turn's share isn't known.
    ModelUsage { models: Vec<ModelCost> },
    /// The MCP tools claude can use this session ("mcp__server__tool"), from its init message, and the names of its MCP
    /// servers then (a claude.ai connector is listed before its tools have loaded): what a Lead may give its agents.
    McpTools {
        tools: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        servers: Vec<String>,
    },
    /// The models it offers, in its own order: the recommended picks first, then older versions.
    Models { models: Vec<ModelOption> },
    /// `/clear` ran: the conversation starts over in the same process.
    ConversationReset,
    /// The conversation is being compacted: Lantern sent `/compact` (or asked Codex to), or Claude Code started on its own
    /// because the context was full. It can take a minute; the chat says so until `Compacted` (or the turn's end).
    Compacting,
    /// The conversation was compacted (by `/compact`, or by Claude Code itself when the context was full): what came before
    /// is a summary now. The chat marks the place with a line; the backend also uses it to bring the pre-hook back (see hooks.rs).
    Compacted,
    PermissionRequested { request_id: String, tool_name: String, input: Value },
    /// A prompt that can no longer be answered: the helper asking for it went away.
    PermissionWithdrawn { request_id: String },
    /// A prompt was answered, and by whom ("desktop", or a paired phone's id): every other client's card for it closes.
    /// The first answer is the one that counts; a later one is refused.
    PermissionResolved { request_id: String, allow: bool, by: String },
    /// A request a rule allowed, with no card: the chat notes it in place of one. `scope` and `rule` say which rule.
    PermissionAutoAllowed { request_id: String, tool_name: String, input: Value, scope: Scope, rule: Rule },
    /// A request the chat's provider's own Auto decided, with no card (see permission/judge.rs): `by` is who decided
    /// ("DeepSeek"), and `reason` what it said. Denied ones were never run, and the agent was told why.
    PermissionJudged { request_id: String, tool_name: String, input: Value, by: String, allow: bool, reason: String },
    SessionEnded { code: Option<i32>, stderr_tail: String },
    /// A command the user started from a paired phone (the window's own are started by the window, which adds its block
    /// itself): the chat's window adds the block its output lands in, as for a command typed after "!" there.
    ShellStarted { id: String, command: String },
    /// Output from a command the user ran from the chat box (see shell.rs).
    ShellOutput { id: String, text: String },
    /// That command ended: its exit code (None when a signal ended it), and whether the user stopped it.
    ShellDone { id: String, code: Option<i32>, stopped: bool },
    /// That command turned echo off to read a secret (a password), or back on.
    ShellSecret { id: String, secret: bool },
    /// On the main agent's slot: it started a worker, whose chat is the slot `worker`. Sent before the worker's claude
    /// starts, so the UI has the chat open when its first event arrives.
    /// `provider`: the CLI it runs on and what that can do, for hiding what it can't (see provider::Capabilities).
    AgentSpawned {
        worker: String,
        name: String,
        brief: String,
        folder: String,
        branch: Option<String>,
        base: Option<String>,
        isolation: String,
        mode: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        provider: Option<crate::provider::ProviderInfo>,
        /// On an endpoint of the user's: its id, which says which one `provider` (a gateway) is.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        endpoint: Option<String>,
        /// The model it was started on when one was asked for (start_thread's `model`, or the user's pick in New thread); None
        /// runs it on its project's preset, as any new chat there. Kept with it, so it comes back on the same model.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
    },
    /// On the main agent's slot: a note from Lantern for it (a worker finished, crashed or waits on the user), to be sent
    /// as a message when the main agent is idle. Several are joined into one.
    AgentWake { text: String },
    /// The chat has had its cap of automatic turns in a row (`paused`): its threads' notes wait until the user says Continue or
    /// writes to it; or it counts again (not). Never kept with the conversation: the count starts afresh with the app.
    AutoPaused { paused: bool },
    /// On a worker's slot: the main agent sent it this. `record`: the id it went under (as UserText's), when it was a
    /// message and its agent keeps a transcript.
    AgentMessage {
        from: String,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        record: Option<String>,
    },
    /// On a worker's slot: its claude was stopped on purpose (or never started: `reason` says why).
    AgentStopped { reason: Option<String> },
    /// On a worker's slot: its claude was stopped to save memory (`asleep`), or started again (not): the conversation is kept,
    /// and a message from its Lead or the user wakes it.
    AgentAsleep { asleep: bool },
    /// On a worker's slot: its turn ended while a background job runs and its coordinator is not told yet (`parked`), or that no
    /// longer holds (its work went on, the jobs ended, the cap ran out or the user stopped it). Said by the orchestra, which alone
    /// knows: the pills show it. Never kept with the conversation.
    ThreadParked { parked: bool },
    /// On a worker's slot: its worktree is being set up before it starts (see setup.rs). `phase`: "running" (command number
    /// `index` of `total` is running; `line` is what it printed last), "failed" (it stopped at `command`, for `reason`, with the
    /// end of what it printed in `tail`) or "done" (the worker starts now, or was told to start without the rest).
    AgentSetup { phase: String, index: usize, total: usize, command: String, line: String, reason: String, tail: String },
    /// On a worker's slot: it now runs on this mode ("ask"), because its main agent's mode was lowered.
    AgentMode { mode: String },
    /// On the main agent's slot: it asks the user to merge a worker's branch into `into`. `loose`: the names of the files
    /// in its worktree that aren't committed, which approving commits first (`uncommitted` is how many). `worker` is the
    /// thread's short id, given out again once Lantern has restarted; `thread` is its lasting one (None: saved before there was one).
    /// `tip`: the commit its branch was at, so a proposal nobody answered can be put back after a restart as exactly what the user
    /// was shown (None: saved before it was kept). `restored`: that is what this is, so it isn't news.
    MergeProposed { #[serde(default, skip_serializing_if = "Option::is_none")] thread: Option<String>, worker: String, name: String, branch: String, into: String, summary: String, commits: u32, files: Vec<crate::git::FileStat>, uncommitted: usize, loose: Vec<String>, #[serde(default, skip_serializing_if = "Option::is_none")] verdict: Option<String>, #[serde(default, skip_serializing_if = "Option::is_none")] tip: Option<String>, #[serde(default, skip_serializing_if = "std::ops::Not::not")] restored: bool },
    /// On the main agent's slot: the threads it suggested that the user hasn't started or dismissed yet, all of them each time.
    ThreadSuggestions { suggestions: Vec<crate::orchestra::Suggested> },
    /// On the main agent's slot: how the proposal ended: "merged", "conflicts", "declined", "failed" or "changed" (the
    /// branch or its loose files are no longer what the user was shown, so the proposal is gone), with the detail (the
    /// branch merged into, the conflicting files, or why it failed or what changed).
    MergeResolved { worker: String, outcome: String, detail: String },
    /// On the main agent's slot: the thread with this lasting id (see `MergeProposed`) was closed for good, so there is nothing of
    /// it left to tidy up. Kept with the conversation, so its merge card says so after a restart too.
    ThreadClosed { thread: String },
    /// The chat's review_target call: the Changes pane now compares this pull request (`pr`), or the checked-out branch
    /// with `base` (None: Lantern finds what it is stacked on).
    ReviewTarget { pr: Option<u64>, base: Option<String> },
    /// The subscription's five-hour window: `used` from 0 to 1, when it resets (unix seconds), and the CLI's status for it
    /// ("allowed", "allowed_warning", "rejected"). For the whole account, so every chat reports the same.
    PlanUsage { used: f64, resets_at: Option<u64>, status: String },
    /// The subscription's weekly (seven-day) window: `used` from 0 to 1 and when it resets (unix seconds). Said by the same
    /// `rate_limit_event` as the five-hour one, and for the whole account too.
    WeekUsage { used: f64, resets_at: Option<u64> },
    ProviderUsage { usage: ProviderUsage },
    /// The agent's progress checklist, whole each time it changes. Shown by the window and phone for its chat.
    Todos { parent: Option<String>, items: Vec<Todo> },
    Unknown { raw: Value },
    ParseError { line: String },
}

/// Whether a step's error output is a routine refusal and not the work failing: the person declined it, a permission or a hook
/// blocked it, or the tool's own guard turned it away (a file edited before it was read). Claude reads these and carries on, so
/// they are told apart from a step that really failed: calm words, never red.
///
/// Only the Claude CLI's own shapes count, and only at the very start of the result, where the CLI writes them: a failing command
/// that prints "Permission denied by server" or "tool use was rejected" somewhere in its output is the command failing. (The file
/// tools' guards come wrapped in a `<tool_use_error>` tag, which a command's output doesn't start with; the event has no tool name.)
pub fn is_refusal(output: &str) -> bool {
    let text = output.trim_start();
    let lower = text.to_lowercase();
    let line = lower.lines().next().unwrap_or("");
    if lower.starts_with("the user doesn't want to proceed") || lower.starts_with("the user doesn't want to take this action") {
        return true;
    }
    if lower.starts_with("claude requested permissions to use ") && line.contains("haven't granted it yet") {
        return true;
    }
    if (lower.starts_with("permission to use ") && line.contains(" has been denied")) || lower.starts_with("permission for this action has been denied") {
        return true;
    }
    if lower.starts_with("denied by the user") {
        return true;
    }
    // "PreToolUse:Bash hook error: …": a hook's name (a colon, no spaces), then " hook error".
    let first = text.lines().next().unwrap_or("");
    if let Some(at) = first.find(" hook error") {
        let head = &first[..at];
        if at > 0 && head.contains(':') && !head.chars().any(char::is_whitespace) {
            return true;
        }
    }
    if let Some(body) = lower.strip_prefix("<tool_use_error>") {
        let body_line = body.lines().next().unwrap_or("");
        return body_line.starts_with("file has not been read yet") || body_line.contains("has been modified since read");
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_declined_blocked_or_guarded_step_is_a_refusal_and_a_failing_one_is_not() {
        for refused in [
            "The user doesn't want to proceed with this tool use. The tool use was rejected",
            "Claude requested permissions to use Bash, but you haven't granted it yet.",
            "Permission to use Edit has been denied.",
            "PreToolUse:Bash hook error: Blocked: command contains chaining operator ';'.",
            "  \nThe user doesn't want to take this action right now.",
            "Permission for this action has been denied. Reason: nope",
            "<tool_use_error>File has been modified since read, either by the user or by a linter.</tool_use_error>",
            "<tool_use_error>File has not been read yet. Read it first before writing to it.</tool_use_error>",
        ] {
            assert!(is_refusal(refused), "{refused}");
        }
        for failed in [
            "error[E0308]: mismatched types",
            "Exit code 101\nthread 'main' panicked",
            "No such file or directory",
            "remote: error: push was blocked by a branch rule",
            "curl: (7) request blocked by firewall",
            "git: permission denied (publickey)",
            "Your session has been denied access",
            "",
            // A failing command that happens to use the harness's words somewhere in its output is still a failure.
            "ssh: connect to host prod port 22: Permission denied by server",
            "Permission denied by server (publickey)",
            "Exit code 255\nPermission denied by server",
            "Exit code 1\nthe build hook error was ignored, then: tool use was rejected by the proxy",
            "curl: (22) The requested URL returned error: 403 denied by the user agent policy",
            "git push: remote: Blocked: this branch is protected",
            "Blocked: the port is in use",
            "grep: File has not been read yet: no such file",
            "Wrote notes: the user doesn't want to proceed warnings were printed",
        ] {
            assert!(!is_refusal(failed), "{failed}");
        }
    }

    #[test]
    fn a_spawned_worker_carries_its_provider_when_it_is_known_and_the_field_is_absent_otherwise() {
        let ev = |provider| UiEvent::AgentSpawned { worker: "w1".into(), name: "n".into(), brief: "b".into(), folder: "/f".into(), branch: None, base: None, isolation: "shared".into(), mode: "ask".into(), provider, endpoint: None, model: None };
        let with = serde_json::to_value(ev(Some(crate::provider::ProviderId::Claude.info()))).unwrap();
        assert_eq!(with["provider"]["id"], "claude");
        assert_eq!(with["provider"]["capabilities"]["supports_auto_mode"], true);
        assert!(serde_json::to_value(ev(None)).unwrap().get("provider").is_none());
    }

    #[test]
    fn serializes_with_kind_tag_and_without_original() {
        let ev = UiEvent::EditApplied {
            parent: None,
            tool_use_id: "t".into(),
            path: "/a".into(),
            created: false,
            hunks: vec![],
            original: Some("secret".into()),
        };
        let v = serde_json::to_value(&ev).unwrap();
        assert_eq!(v["kind"], "edit_applied");
        assert!(v.get("original").is_none());
    }
}

impl UiEvent {
    /// Dates a reply of the chat's own, and a turn's end, that has no time yet. Called once, as a live one goes out, so the
    /// window, the phones and the saved chat have the same time for it.
    pub fn date(&mut self, now: u64) {
        if let UiEvent::AssistantText { parent: None, at, .. } | UiEvent::TurnDone { at, .. } = self {
            at.get_or_insert(now);
        }
    }
}

#[cfg(test)]
mod dating_tests {
    use super::UiEvent;

    #[test]
    fn a_reply_is_dated_as_it_goes_out_and_a_time_it_has_stays() {
        let at = |mut e: UiEvent| {
            e.date(7_000);
            match e {
                UiEvent::AssistantText { at, .. } | UiEvent::UserText { at, .. } => at,
                _ => None,
            }
        };
        let said = |parent: Option<&str>, at: Option<u64>| UiEvent::AssistantText { parent: parent.map(String::from), block_id: "b".into(), text: "Done.".into(), at };
        assert_eq!(at(said(None, None)), Some(7_000));
        assert_eq!(at(said(None, Some(5))), Some(5));
        // A helper's words are no reply of the chat's.
        assert_eq!(at(said(Some("t1"), None)), None);
        // A message's time is its sender's to set: one without stays without.
        assert_eq!(at(UiEvent::UserText { text: "go".into(), at: None, sent_by: None, images: 0, record: None }), None);
    }

    #[test]
    fn a_turns_end_is_dated_as_it_goes_out_and_goes_to_the_phone_with_it() {
        let mut end = UiEvent::TurnDone { at: None, is_error: false, result: None, cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None };
        end.date(9_000);
        assert!(matches!(end, UiEvent::TurnDone { at: Some(9_000), .. }), "{end:?}");
        assert!(matches!(crate::remote::protocol::to_remote(&end), Some(crate::remote::protocol::RemoteEvent::TurnDone { at: Some(9_000), .. })));
    }
}
