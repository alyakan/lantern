use crate::ui_event::{Hunk, ModelCost, UiEvent};
use serde_json::Value;
use std::collections::HashMap;

pub const OUTPUT_LIMIT: usize = 4000;
const EDIT_TOOLS: &[&str] = &["Edit", "Write", "MultiEdit"];

/// Turns claude's stream-json output, one line at a time, into UI events. Claude Code's alone: it also reads Claude's
/// transcripts (history, offstream, test_runs), which are in the same shape. Another provider's session turns its own
/// protocol into UiEvents itself (see provider/).
#[derive(Default)]
pub struct StreamParser {
    /// parent_tool_use_id → (current message id, index of the latest content block)
    current_message: HashMap<Option<String>, (String, u64)>,
    /// parent_tool_use_id → (message id, blocks of it seen so far), across lines: a transcript has no stream
    /// events, and writes each block of a message on a line of its own.
    block_positions: HashMap<Option<String>, (String, u64)>,
    /// block id → whose it is, and what is taking the highlights block and the widgets out of its text as it streams.
    live: HashMap<String, Live>,
    /// tool_use_id → tool name
    tools: HashMap<String, String>,
    /// tool_use_id → a Bash step's whole command (the summary is cut short)
    commands: HashMap<String, String>,
    /// Agent calls made with run_in_background: their steps aren't in the stream (see offstream.rs).
    background_agents: std::collections::HashSet<String>,
    /// Each agent's model as last reported ("" = the main thread), to say only when it changes.
    models: HashMap<String, String>,
    /// Advisor calls and results already reported (they arrive while streaming and again in the message).
    advisor_seen: std::collections::HashSet<String>,
    /// The claude process's totals as its last result reported them; None until one has, since its start.
    totals: Option<Totals>,
    /// Its widgets are shown as their words: this chat isn't told it can draw them (see widgets::can).
    words_only: bool,
}

#[derive(Default)]
struct Live {
    parent: Option<String>,
    highlights: crate::highlights::Filter,
    widgets: crate::widgets::Filter,
}

/// A widgets layout for the main thread, which alone draws them, in a chat that was told it can.
fn layout(words_only: bool, parent: &Option<String>, block_id: &str, parts: Option<Vec<crate::widgets::ReplyPart>>) -> Option<UiEvent> {
    parts.filter(|_| parent.is_none() && !words_only).map(|parts| UiEvent::Widgets { block_id: block_id.to_string(), parts })
}

/// Cost and tokens as a result reports them: running totals for the whole claude process, not for the turn.
#[derive(Clone)]
struct Totals {
    cost: Option<f64>,
    models: Vec<ModelCost>,
}

/// What one turn added to the totals.
struct Turn {
    cost: Option<f64>,
    tokens: u64,
    models: Vec<ModelCost>,
}

impl Totals {
    fn of(v: &Value) -> Totals {
        let models = v["modelUsage"]
            .as_object()
            .map(|m| {
                m.iter()
                    .map(|(model, u)| ModelCost {
                        model: model.clone(),
                        cost_usd: u["costUSD"].as_f64().unwrap_or(0.0),
                        input_tokens: u["inputTokens"].as_u64().unwrap_or(0) + u["cacheReadInputTokens"].as_u64().unwrap_or(0) + u["cacheCreationInputTokens"].as_u64().unwrap_or(0),
                        output_tokens: u["outputTokens"].as_u64().unwrap_or(0),
                        cache_read_tokens: u["cacheReadInputTokens"].as_u64().unwrap_or(0),
                        cache_write_tokens: u["cacheCreationInputTokens"].as_u64().unwrap_or(0),
                    })
                    .collect()
            })
            .unwrap_or_default();
        Totals { cost: v["total_cost_usd"].as_f64(), models }
    }

    fn tokens(models: &[ModelCost]) -> u64 {
        models.iter().map(|m| m.input_tokens + m.output_tokens).sum()
    }

    /// What a turn added to these totals (`self` is the later). None if a total went down, or a model dropped out:
    /// the claude process didn't keep counting from where it was, so no share can be given. A made-up figure is worse.
    fn turn_since(&self, before: &Totals) -> Option<Turn> {
        if before.models.iter().any(|p| !self.models.iter().any(|m| m.model == p.model)) {
            return None;
        }
        let cost = match (self.cost, before.cost) {
            (Some(now), Some(was)) if now >= was => Some(now - was),
            (Some(_), Some(_)) => return None,
            _ => None,
        };
        let mut models = Vec::with_capacity(self.models.len());
        for m in &self.models {
            let was = before.models.iter().find(|p| p.model == m.model);
            let (was_cost, was_in, was_out) = was.map_or((0.0, 0, 0), |p| (p.cost_usd, p.input_tokens, p.output_tokens));
            let (was_read, was_write) = was.map_or((0, 0), |p| (p.cache_read_tokens, p.cache_write_tokens));
            let (input_tokens, output_tokens) = (m.input_tokens.checked_sub(was_in)?, m.output_tokens.checked_sub(was_out)?);
            let (cache_read_tokens, cache_write_tokens) = (m.cache_read_tokens.checked_sub(was_read)?, m.cache_write_tokens.checked_sub(was_write)?);
            if m.cost_usd < was_cost {
                return None;
            }
            models.push(ModelCost { model: m.model.clone(), cost_usd: m.cost_usd - was_cost, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens });
        }
        Some(Turn { cost, tokens: Totals::tokens(&models), models })
    }
}

impl StreamParser {
    /// Whether the replies from here on may hold widgets (true until it is said).
    pub fn draws_widgets(&mut self, draws: bool) {
        self.words_only = !draws;
    }

    pub fn parse_line(&mut self, line: &str) -> Vec<UiEvent> {
        let line = line.trim();
        if line.is_empty() {
            return vec![];
        }
        let v: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => return vec![UiEvent::ParseError { line: truncate(line, 500) }],
        };
        let parent = v.get("parent_tool_use_id").and_then(Value::as_str).map(String::from);
        let kind = str_of(&v, "type");
        match kind.as_str() {
            "system" => self.system(&v),
            "stream_event" => self.stream_event(&v, parent),
            "assistant" => self.assistant(&v, parent),
            "user" => self.user(&v, parent),
            "result" => self.result(&v),
            // Replies to our control requests; only `initialize`'s (the slash commands) carries anything to show.
            "control_response" => initialize_events(&v),
            // `/clear` started a fresh conversation in the same process.
            "conversation_reset" => vec![UiEvent::ConversationReset],
            "rate_limit_event" => plan_usage(&v),
            _ => vec![UiEvent::Unknown { raw: v }],
        }
    }

    fn system(&mut self, v: &Value) -> Vec<UiEvent> {
        let sub = str_of(v, "subtype");
        match sub.as_str() {
            "init" => {
                // A new claude process: its totals start again (see Totals::turn_since).
                self.totals = None;
                let started = UiEvent::SessionStarted {
                    session_id: str_of(v, "session_id"),
                    model: str_of(v, "model"),
                    cwd: str_of(v, "cwd"),
                    permission_mode: str_of(v, "permissionMode"),
                    claude_version: str_of(v, "claude_code_version"),
                };
                // The MCP servers' tools it can use, for Settings ("mcp__server__tool").
                let tools: Vec<String> = v["tools"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|t| t.starts_with("mcp__")).map(String::from).collect();
                // Its MCP servers by name, whatever their state: a claude.ai connector is still "pending" here.
                let servers: Vec<String> = v["mcp_servers"].as_array().into_iter().flatten().filter_map(|s| s["name"].as_str()).map(String::from).collect();
                if v["tools"].is_array() { vec![started, UiEvent::McpTools { tools, servers }] } else { vec![started] }
            }
            "api_retry" => vec![UiEvent::Retrying {
                attempt: v["attempt"].as_u64().unwrap_or(0),
                max_retries: v["max_retries"].as_u64().unwrap_or(0),
                // "unknown" with no status is a server that never answered.
                error: if v["error"] == "unknown" && v["error_status"].is_null() { NO_ANSWER.into() } else { str_of(v, "error") },
            }],
            "background_tasks_changed" => vec![UiEvent::BackgroundTasks {
                tasks: v["tasks"]
                    .as_array()
                    .map(|ts| {
                        ts.iter()
                            .map(|t| crate::ui_event::BackgroundTask { id: str_of(t, "task_id"), task_type: str_of(t, "task_type"), description: str_of(t, "description") })
                            .collect()
                    })
                    .unwrap_or_default(),
            }],
            "task_progress" => vec![UiEvent::AgentProgress {
                tool_use_id: str_of(v, "tool_use_id"),
                description: str_of(v, "description"),
                tokens: v["usage"]["total_tokens"].as_u64().unwrap_or(0),
                tool_uses: v["usage"]["tool_uses"].as_u64().unwrap_or(0),
                duration_ms: v["usage"]["duration_ms"].as_u64().unwrap_or(0),
            }],
            "task_started" => vec![UiEvent::TaskStarted { task_id: str_of(v, "task_id"), tool_use_id: str_of(v, "tool_use_id") }],
            "task_notification" => vec![UiEvent::TaskEnded { task_id: str_of(v, "task_id"), tool_use_id: str_of(v, "tool_use_id"), status: str_of(v, "status"), summary: str_of(v, "summary") }],
            // Claude Code started compacting on its own (the context was full) or for /compact: the chat says so while it runs.
            "status" if v["status"] == "compacting" => vec![UiEvent::Compacting],
            // The conversation was compacted (not microcompact, which only trims old tool output): the chat marks the place.
            "compact_boundary" => vec![UiEvent::Compacted],
            // hooks, task updates, status, …: session bookkeeping, never conversation content
            _ => vec![],
        }
    }

    fn stream_event(&mut self, v: &Value, parent: Option<String>) -> Vec<UiEvent> {
        let ev = &v["event"];
        match ev["type"].as_str().unwrap_or("") {
            "message_start" => {
                let id = ev["message"]["id"].as_str().unwrap_or("").to_string();
                self.current_message.insert(parent, (id, 0));
                vec![]
            }
            "content_block_start" => {
                let idx = ev["index"].as_u64().unwrap_or(0);
                if let Some(entry) = self.current_message.get_mut(&parent) {
                    entry.1 = idx;
                }
                match ev["content_block"]["type"].as_str() {
                    Some("thinking") => vec![UiEvent::Thinking { parent }],
                    // The advisor shows while it's consulted, before the message is complete.
                    Some("server_tool_use" | "advisor_tool_result") => self.advisor_block(&ev["content_block"], parent),
                    _ => vec![],
                }
            }
            "content_block_delta" if ev["delta"]["type"] == "text_delta" => {
                let idx = ev["index"].as_u64().unwrap_or(0);
                let msg = self.current_message.get(&parent).map(|m| m.0.clone()).unwrap_or_default();
                let block_id = format!("{msg}:{idx}");
                let text = ev["delta"]["text"].as_str().unwrap_or("");
                // Only the main thread was asked for highlights, but a forked helper has read the note too: no one's block is shown.
                let live = self.live.entry(block_id.clone()).or_insert_with(|| Live { parent: parent.clone(), ..Default::default() });
                let (said, card) = live.highlights.push(text);
                let (said, parts) = live.widgets.push(&said);
                let card = card.filter(|_| parent.is_none());
                let mut out: Vec<UiEvent> = card.map(|card| UiEvent::Highlights { block_id: block_id.clone(), card }).into_iter().collect();
                // Ahead of its words, so they are never drawn twice over.
                out.extend(layout(self.words_only, &parent, &block_id, parts));
                if !said.is_empty() {
                    out.push(UiEvent::TextDelta { parent, block_id, text: said });
                }
                out
            }
            _ => vec![],
        }
    }

    /// An advisor call or its result, once each (they come while streaming and again in the complete message).
    fn advisor_block(&mut self, block: &Value, parent: Option<String>) -> Vec<UiEvent> {
        match block["type"].as_str().unwrap_or("") {
            "server_tool_use" if block["name"] == "advisor" => {
                let id = str_of(block, "id");
                if !self.advisor_seen.insert(format!("start:{id}")) {
                    return vec![];
                }
                vec![UiEvent::AdvisorStarted { parent, id }]
            }
            "advisor_tool_result" => {
                let id = str_of(block, "tool_use_id");
                if !self.advisor_seen.insert(format!("done:{id}")) {
                    return vec![];
                }
                let content = &block["content"];
                let kind = content["type"].as_str().unwrap_or("");
                let (outcome, error_code) = if kind.contains("error") {
                    ("unavailable", content["error_code"].as_str().map(String::from))
                } else if kind.contains("declin") || content["stop_reason"] == "refusal" {
                    ("declined", None)
                } else {
                    ("reviewed", None)
                };
                vec![UiEvent::AdvisorDone { parent, id, outcome: outcome.into(), error_code }]
            }
            _ => vec![],
        }
    }

    fn assistant(&mut self, v: &Value, parent: Option<String>) -> Vec<UiEvent> {
        let msg_id = v["message"]["id"].as_str().unwrap_or("").to_string();
        let mut out = vec![];
        // Which model this agent (the main thread or a subagent) runs on, when it's new or changed.
        if let Some(model) = v["message"]["model"].as_str().filter(|m| !m.is_empty() && !m.starts_with('<')) {
            let key = parent.clone().unwrap_or_default();
            if self.models.get(&key).map(String::as_str) != Some(model) {
                self.models.insert(key, model.to_string());
                out.push(UiEvent::AgentModel { parent: parent.clone(), model: model.to_string() });
            }
        }
        // Subagents have their own context; only the main thread's usage says how full the conversation is.
        if parent.is_none() {
            if let Some(tokens) = context_tokens(&v["message"]["usage"]) {
                out.push(UiEvent::ContextUsed { tokens });
            }
        }
        for block in v["message"]["content"].as_array().into_iter().flatten() {
            let position = self.next_position(&parent, &msg_id);
            match block["type"].as_str().unwrap_or("") {
                "text" => {
                    let idx = self.text_block_index(&parent, &msg_id, position);
                    let block_id = format!("{msg_id}:{idx}");
                    let text = block["text"].as_str().unwrap_or("");
                    // A placeholder that went out as it streamed is taken away even when the whole text has no widget.
                    let coming = self.live.remove(&block_id).is_some_and(|live| live.widgets.coming());
                    let (card, text) = crate::highlights::split(text);
                    let (text, parts) = crate::widgets::split(&text);
                    // The card goes first: a log that drops its oldest events never keeps a card without its reply.
                    let card = card.filter(|_| parent.is_none());
                    out.extend(card.map(|card| UiEvent::Highlights { block_id: block_id.clone(), card }));
                    out.extend(layout(self.words_only, &parent, &block_id, (coming || !parts.is_empty()).then_some(parts)));
                    out.push(UiEvent::AssistantText { parent: parent.clone(), block_id, text, at: None });
                }
                "tool_use" => {
                    let id = block["id"].as_str().unwrap_or("").to_string();
                    let name = block["name"].as_str().unwrap_or("").to_string();
                    self.tools.insert(id.clone(), name.clone());
                    if (name == "Agent" || name == "Task") && block["input"]["run_in_background"] == true {
                        self.background_agents.insert(id.clone());
                    }
                    if let Some(cmd) = block["input"]["command"].as_str().filter(|_| name == "Bash") {
                        self.commands.insert(id.clone(), cmd.to_string());
                    }
                    let input = &block["input"];
                    let agent = (name == "Agent" || name == "Task").then(|| UiEvent::AgentStarted {
                        tool_use_id: id.clone(),
                        subagent_type: input["subagent_type"].as_str().unwrap_or("general-purpose").to_string(),
                        description: str_of(input, "description"),
                        model: input["model"].as_str().map(String::from),
                    });
                    // The plan comes from Claude's own TodoWrite, or from Lantern's checklist_set: claude -p has no TodoWrite
                    // (see permission::helper::CHECKLIST_TOOL). Read here, from the call's input, so a reopened chat has it too.
                    // A checklist_set call the helper refused ("Nothing changed") draws nothing, so the sheet never says more than
                    // Claude was told; TodoWrite's own list is taken as it comes.
                    let plan = match name.as_str() {
                        "TodoWrite" => true,
                        "mcp__lantern__checklist_set" => crate::permission::helper::checklist_says(input).is_ok(),
                        _ => false,
                    };
                    let todos = plan.then(|| todos_of(input)).flatten().map(|items| UiEvent::Todos { parent: parent.clone(), items });
                    out.push(UiEvent::ToolStarted {
                        parent: parent.clone(),
                        tool_use_id: id,
                        summary: summarize(&name, input),
                        name,
                    });
                    out.extend(agent);
                    out.extend(todos);
                }
                "server_tool_use" | "advisor_tool_result" => out.extend(self.advisor_block(block, parent.clone())),
                _ => {}
            }
        }
        out
    }

    fn user(&mut self, v: &Value, parent: Option<String>) -> Vec<UiEvent> {
        // A Stop hook of the user's kept Claude going: what follows is for the hook, not more of the answer.
        if parent.is_none() {
            if let Some(text) = crate::hooks::stop_feedback(&v["message"]) {
                let at = v["timestamp"].as_str().and_then(crate::history::iso_ms);
                return vec![UiEvent::UserText { text, at, sent_by: None, images: 0, record: None }];
            }
        }
        let mut out = vec![];
        for block in v["message"]["content"].as_array().into_iter().flatten() {
            if block["type"] != "tool_result" {
                continue;
            }
            let id = block["tool_use_id"].as_str().unwrap_or("").to_string();
            let is_error = block["is_error"].as_bool().unwrap_or(false);
            let name = self.tools.get(&id).cloned().unwrap_or_default();
            if !is_error && EDIT_TOOLS.contains(&name.as_str()) {
                if let Some(ev) = edit_applied(&v["tool_use_result"], parent.clone(), &id) {
                    out.push(ev);
                }
            }
            // Work that runs off the stream: a workflow's agents, a background subagent. Its transcripts are on disk.
            if !is_error && name == "Workflow" {
                let text = result_text(&block["content"]);
                if let Some(dir) = text.lines().find_map(|l| l.strip_prefix("Transcript dir: ")) {
                    out.push(UiEvent::Offstream { tool_use_id: id.clone(), dir: Some(dir.trim().to_string()) });
                }
            } else if !is_error && self.background_agents.remove(&id) {
                out.push(UiEvent::Offstream { tool_use_id: id.clone(), dir: None });
            }
            let test_run = self.commands.remove(&id).and_then(|command| {
                let mut run = crate::test_runs::detect(&command, &full_output(&v["tool_use_result"], &block["content"]))?;
                // The command exited non-zero: the run failed even if its output didn't say so.
                if is_error {
                    run.outcome = crate::test_runs::Outcome::Failed;
                }
                Some(UiEvent::TestRun { parent: parent.clone(), tool_use_id: id.clone(), command, run })
            });
            out.push(UiEvent::ToolFinished {
                parent: parent.clone(),
                tool_use_id: id,
                is_error,
                output: truncate(&result_text(&block["content"]), OUTPUT_LIMIT),
            });
            out.extend(test_run);
        }
        out
    }

    /// What is still held of text whose whole message never came: the turn ended, or claude did.
    pub fn flush(&mut self) -> Vec<UiEvent> {
        let words_only = self.words_only;
        let mut live: Vec<_> = self.live.drain().collect();
        live.sort_by(|a, b| a.0.cmp(&b.0));
        live.into_iter()
            .flat_map(|(block_id, mut live)| {
                let held = live.highlights.finish();
                let (mut text, parts) = live.widgets.push(&held);
                let (rest, last) = live.widgets.finish();
                text.push_str(&rest);
                let parts = layout(words_only, &live.parent, &block_id, last.or(parts));
                let delta = (!text.is_empty()).then_some(UiEvent::TextDelta { parent: live.parent, block_id, text });
                parts.into_iter().chain(delta)
            })
            .collect()
    }

    /// A turn's end: what it cost per model (the share since the last result of this process), then the turn itself.
    fn result(&mut self, v: &Value) -> Vec<UiEvent> {
        let now = Totals::of(v);
        let turn = self.totals.as_ref().and_then(|before| now.turn_since(before));
        let models = turn.as_ref().map(|t| t.models.clone()).unwrap_or_default();
        let done = result_event(v, turn.as_ref(), &now, self.models.get("").map(String::as_str));
        self.totals = Some(now);
        let mut out = self.flush();
        out.extend([UiEvent::ModelUsage { models }, done]);
        out
    }

    /// The position of the next block of `message_id` under `parent`, counting the blocks of earlier lines too.
    fn next_position(&mut self, parent: &Option<String>, message_id: &str) -> u64 {
        let entry = self.block_positions.entry(parent.clone()).or_insert_with(|| (message_id.to_string(), 0));
        if entry.0 != message_id {
            *entry = (message_id.to_string(), 0);
        }
        entry.1 += 1;
        entry.1 - 1
    }

    /// A text block's index in its message, as its deltas were keyed when the message was streamed. Without
    /// stream events, its position among the message's blocks: every block of a message needs its own id.
    fn text_block_index(&self, parent: &Option<String>, message_id: &str, position: u64) -> u64 {
        match self.current_message.get(parent) {
            Some((id, idx)) if id == message_id => *idx,
            _ => position,
        }
    }
}

fn edit_applied(r: &Value, parent: Option<String>, id: &str) -> Option<UiEvent> {
    let patch = r.get("structuredPatch")?.as_array()?;
    let path = r.get("filePath")?.as_str()?.to_string();
    let original = r.get("originalFile").and_then(Value::as_str).map(String::from);
    let created = original.is_none();
    let mut hunks: Vec<Hunk> = patch
        .iter()
        .map(|h| Hunk {
            old_start: h["oldStart"].as_u64().unwrap_or(0),
            old_lines: h["oldLines"].as_u64().unwrap_or(0),
            new_start: h["newStart"].as_u64().unwrap_or(0),
            new_lines: h["newLines"].as_u64().unwrap_or(0),
            lines: h["lines"].as_array().into_iter().flatten().filter_map(|l| l.as_str().map(String::from)).collect(),
        })
        .collect();
    if created && hunks.is_empty() {
        let lines: Vec<String> = r.get("content").and_then(Value::as_str).unwrap_or("").lines().map(|l| format!("+{l}")).collect();
        hunks.push(Hunk { old_start: 0, old_lines: 0, new_start: 1, new_lines: lines.len() as u64, lines });
    }
    Some(UiEvent::EditApplied { parent, tool_use_id: id.to_string(), path, created, hunks, original })
}

/// The main conversation's context window, from a result's `modelUsage`: the one of the model the main thread runs on
/// (its name may carry a suffix such as `[1m]` in one place and not the other), or, when that isn't known, the only model
/// the turn used. None when it can't tell: a subagent on a bigger model must not stand in for it.
fn main_window(usage: &Value, main_model: Option<&str>) -> Option<u64> {
    let map = usage.as_object()?;
    let window = |u: &Value| u["contextWindow"].as_u64();
    let base = |m: &str| m.split('[').next().unwrap_or(m).to_string();
    if let Some(main) = main_model {
        let wanted = base(main);
        if let Some(found) = map.iter().filter(|(k, _)| base(k) == wanted).filter_map(|(_, u)| window(u)).max() {
            return Some(found);
        }
    }
    if map.len() == 1 {
        return map.values().next().and_then(window);
    }
    None
}

/// `UiEvent::Retrying`'s error when the server didn't answer at all.
pub const NO_ANSWER: &str = "no answer from the server";
/// And when it refused the key.
pub const KEY_REFUSED: &str = "authentication_failed";

fn result_event(v: &Value, turn: Option<&Turn>, session: &Totals, main_model: Option<&str>) -> UiEvent {
    let is_error = v["is_error"].as_bool().unwrap_or(false);
    // The reply's words again, so without its highlights block here too, and its widgets as words.
    let result = v["result"].as_str().map(|r| crate::widgets::plain(&crate::highlights::split(r).1));
    let lower = result.as_deref().unwrap_or("").to_lowercase();
    let auth_status = matches!(v["api_error_status"].as_u64(), Some(401) | Some(403));
    UiEvent::TurnDone {
        at: None,
        is_error,
        auth_hint: is_error && (auth_status || lower.contains("/login") || lower.contains("authentication")),
        result,
        cost_usd: turn.and_then(|t| t.cost),
        tokens: turn.map(|t| t.tokens),
        session_cost_usd: session.cost,
        session_tokens: Totals::tokens(&session.models),
        duration_ms: v["duration_ms"].as_u64(),
        denied: v["permission_denials"].as_array().map(|a| a.len()).unwrap_or(0),
        // Subagents may run on other models: only the main thread's own model says what its window is.
        context_window: main_window(&v["modelUsage"], main_model),
    }
}

/// How much of the plan's five-hour window and of its weekly window is used, as a `rate_limit_event` says (the subscription's
/// limits, shared by every chat and team). Each only when it says.
fn plan_usage(v: &Value) -> Vec<UiEvent> {
    let info = &v["rate_limit_info"];
    let windows = &info["unifiedWindows"];
    let mut out = Vec::new();
    let five = &windows["five_hour"];
    if let Some(used) = five["utilization"].as_f64() {
        out.push(UiEvent::PlanUsage { used, resets_at: five["resetsAt"].as_u64().or(info["resetsAt"].as_u64()), status: info["status"].as_str().unwrap_or("").to_string() });
    }
    let week = &windows["seven_day"];
    if let Some(used) = week["utilization"].as_f64() {
        out.push(UiEvent::WeekUsage { used, resets_at: week["resetsAt"].as_u64() });
    }
    out
}

/// What an `initialize` reply offers: the slash commands (built-ins, custom commands, skills) and the models.
/// Other control replies carry nothing to show.
fn initialize_events(v: &Value) -> Vec<UiEvent> {
    let reply = &v["response"]["response"];
    let s = |x: &Value, k: &str| x[k].as_str().unwrap_or("").to_string();
    let mut out = vec![];
    if let Some(list) = reply["commands"].as_array() {
        let commands = list
            .iter()
            .filter_map(|c| {
                Some(crate::ui_event::SlashCommand { name: c["name"].as_str()?.to_string(), description: s(c, "description"), argument_hint: s(c, "argumentHint") })
            })
            .collect();
        out.push(UiEvent::Commands { commands });
    }
    if let Some(list) = reply["models"].as_array() {
        let models = list
            .iter()
            .filter_map(|m| {
                Some(crate::ui_event::ModelOption {
                    value: m["value"].as_str()?.to_string(),
                    display_name: s(m, "displayName"),
                    description: s(m, "description"),
                    resolved_model: s(m, "resolvedModel"),
                    effort_levels: if m["supportsEffort"].as_bool() == Some(true) {
                        m["supportedEffortLevels"].as_array().into_iter().flatten().filter_map(|l| l.as_str().map(String::from)).collect()
                    } else {
                        vec![]
                    },
                })
            })
            .collect();
        out.push(UiEvent::Models { models });
    }
    out
}

/// Everything the API call read or wrote counts toward the context: fresh input, cached input, and the reply.
fn context_tokens(usage: &Value) -> Option<u64> {
    let fields = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"];
    let total: u64 = fields.iter().filter_map(|f| usage[f].as_u64()).sum();
    (total > 0).then_some(total)
}

/// One-line description of a tool call for its card header.
pub fn summarize(name: &str, input: &Value) -> String {
    let s = |k: &str| input.get(k).and_then(Value::as_str).map(String::from);
    let text = match name {
        "Bash" => s("command"),
        "Read" | "Edit" | "Write" | "MultiEdit" => s("file_path"),
        "NotebookEdit" => s("notebook_path"),
        "Grep" | "Glob" => s("pattern"),
        "WebFetch" => s("url"),
        "WebSearch" => s("query"),
        "Task" | "Agent" => s("description"),
        // Read by the window as what the Changes pane compares (see review.ts reviewTargetOf), on reopening a chat too.
        "mcp__lantern__review_target" => Some(format!(
            "pr={} base={}",
            input.get("pr").and_then(Value::as_u64).map_or("none".to_string(), |n| n.to_string()),
            input.get("base").and_then(Value::as_str).filter(|b| !b.trim().is_empty()).unwrap_or("auto")
        )),
        "mcp__lantern__steps_guide" => s("flavour"),
        // How far the plan is, as the step's header says it.
        "mcp__lantern__checklist_set" => todos_of(input).map(|items| format!("{}/{} done", items.iter().filter(|t| t.status == "completed").count(), items.len())),
        // The worktree it put the chat in (empty: it left it), which a reopened chat goes back to (see worktree.ts worktreeOf).
        "mcp__lantern__enter_worktree" => s("path"),
        // The thread's name: the phone draws a Started card with it (the window reads the tool's answer).
        "mcp__lantern__start_thread" => s("name"),
        // A workflow's name, from its script's meta (or the saved one it runs).
        "Workflow" => s("name").or_else(|| {
            let script = s("script")?;
            let at = script.find("name:")? + 5;
            let rest = script[at..].trim_start();
            let quote = rest.chars().next().filter(|c| "'\"`".contains(*c))?;
            rest[1..].split(quote).next().map(String::from)
        }),
        _ => None,
    };
    truncate(&text.unwrap_or_default(), 200)
}

/// A Bash step's whole output. Claude Code keeps only the first 30,000 characters inline; when there was more it saves
/// all of it to a file under the session's tool-results and records the path. Test summaries come last, so read that.
fn full_output(r: &Value, content: &Value) -> String {
    const MAX_READ: u64 = 32 << 20;
    if let Some(path) = r["persistedOutputPath"].as_str().filter(|p| p.contains("/tool-results/")) {
        if std::fs::metadata(path).is_ok_and(|m| m.len() <= MAX_READ) {
            if let Ok(bytes) = std::fs::read(path) {
                return String::from_utf8_lossy(&bytes).into_owned();
            }
        }
    }
    let streams: Vec<&str> = ["stdout", "stderr"].iter().filter_map(|k| r[*k].as_str()).filter(|s| !s.is_empty()).collect();
    if streams.is_empty() {
        result_text(content)
    } else {
        streams.join("\n")
    }
}

fn result_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().filter_map(|i| i["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

fn str_of(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

/// The plan a TodoWrite call carries (its `todos`), at most 50 lines of 200 characters each; None when it has no list.
/// A line with no words is left out, and a status Claude doesn't use becomes "pending".
fn todos_of(input: &Value) -> Option<Vec<crate::ui_event::Todo>> {
    let list = input.get("todos")?.as_array()?;
    Some(
        list.iter()
            .filter_map(|t| {
                let content = truncate(str_of(t, "content").trim(), 200);
                if content.is_empty() {
                    return None;
                }
                let status = match str_of(t, "status").as_str() {
                    s @ ("in_progress" | "completed") => s.to_string(),
                    _ => "pending".to_string(),
                };
                let form = str_of(t, "activeForm");
                let active_form = if form.trim().is_empty() { content.clone() } else { truncate(form.trim(), 200) };
                Some(crate::ui_event::Todo { content, status, active_form })
            })
            .take(50)
            .collect(),
    )
}

/// Cuts `s` to `max` characters, appending `…` when anything was removed.
pub fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut t: String = s.chars().take(max).collect();
    t.push('…');
    t
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui_event::{Hunk, UiEvent};

    const WRITE_FIXTURE: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../fixtures/stream/write_create_and_error.jsonl"));
    const MISC_FIXTURE: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../fixtures/stream/edit_subagent_misc.jsonl"));

    fn parse_all(text: &str) -> Vec<UiEvent> {
        let mut p = StreamParser::default();
        text.lines().flat_map(|l| p.parse_line(l)).collect()
    }

    #[test]
    fn a_todowrite_call_makes_a_plan_event_with_clean_lines() {
        let line = serde_json::json!({"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","id":"t1","name":"TodoWrite","input":{"todos":[
            {"content":"Write tests","status":"in_progress","activeForm":"Writing tests"},
            {"content":"  ","status":"pending","activeForm":"x"},
            {"content":"Ship it","status":"weird"}
        ]}}]}})
        .to_string();
        let events = parse_all(&line);
        let plan: Vec<_> = events.iter().filter_map(|e| if let UiEvent::Todos { parent, items } = e { Some((parent.clone(), items.clone())) } else { None }).collect();
        assert_eq!(plan.len(), 1);
        let (parent, items) = &plan[0];
        assert_eq!(parent, &None);
        assert_eq!(items.iter().map(|t| (t.content.as_str(), t.status.as_str(), t.active_form.as_str())).collect::<Vec<_>>(), vec![("Write tests", "in_progress", "Writing tests"), ("Ship it", "pending", "Ship it")], "a blank line goes, an unknown status is pending, a missing activeForm is the line");
        assert!(events.iter().any(|e| matches!(e, UiEvent::ToolStarted { name, .. } if name == "TodoWrite")), "the step is still there");
        // Another tool's input with a `todos` field, or a TodoWrite with none, is no plan.
        let other = serde_json::json!({"type":"assistant","message":{"id":"m2","content":[{"type":"tool_use","id":"t2","name":"Other","input":{"todos":[{"content":"a"}]}},{"type":"tool_use","id":"t3","name":"TodoWrite","input":{}}]}}).to_string();
        assert!(!parse_all(&other).iter().any(|e| matches!(e, UiEvent::Todos { .. })));
    }

    #[test]
    fn a_checklist_set_call_makes_the_same_plan_event_and_a_subagents_stays_with_it() {
        let call = |id: &str, parent: Option<&str>| {
            let mut v = serde_json::json!({"type":"assistant","message":{"id":format!("m{id}"),"content":[{"type":"tool_use","id":id,"name":"mcp__lantern__checklist_set","input":{"todos":[
                {"content":"Write tests","status":"completed","activeForm":"Writing tests"},
                {"content":"Ship it","status":"in_progress"}
            ]}}]}});
            if let Some(p) = parent {
                v["parent_tool_use_id"] = p.into();
            }
            v.to_string()
        };
        let plans = |text: &str| -> Vec<(Option<String>, usize)> { parse_all(text).iter().filter_map(|e| if let UiEvent::Todos { parent, items } = e { Some((parent.clone(), items.len())) } else { None }).collect() };
        assert_eq!(plans(&call("t1", None)), vec![(None, 2)]);
        assert_eq!(plans(&call("t2", Some("agent-1"))), vec![(Some("agent-1".to_string()), 2)], "a subagent's plan keeps its parent, so it stays out of the chat's checklist");
        let events = parse_all(&call("t3", None));
        assert!(events.iter().any(|e| matches!(e, UiEvent::ToolStarted { summary, .. } if summary == "1/2 done")), "the step header says how far it is");
    }

    #[test]
    fn a_checklist_set_call_the_helper_refuses_draws_nothing_but_its_step_still_shows() {
        let call = |todos: serde_json::Value| serde_json::json!({"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","id":"t1","name":"mcp__lantern__checklist_set","input":{"todos":todos}}]}}).to_string();
        let plan_events = |text: &str| parse_all(text).iter().filter(|e| matches!(e, UiEvent::Todos { .. })).count();
        let started = |text: &str| parse_all(text).iter().any(|e| matches!(e, UiEvent::ToolStarted { name, .. } if name == "mcp__lantern__checklist_set"));
        for refused in [
            serde_json::json!([{"content": "a", "status": "started"}]),
            serde_json::json!([{"content": "  ", "status": "pending"}]),
            serde_json::json!((0..51).map(|i| serde_json::json!({"content": format!("s{i}"), "status": "pending"})).collect::<Vec<_>>()),
        ] {
            let text = call(refused);
            assert_eq!(plan_events(&text), 0, "Claude was told nothing changed, so nothing is drawn");
            assert!(started(&text), "the step card still appears");
        }
        // Extra fields on a line, as older TodoWrite schemas had, are fine.
        assert_eq!(plan_events(&call(serde_json::json!([{"content": "a", "status": "pending", "id": "1", "priority": "high"}]))), 1);
        // An empty list is a valid way to clear the checklist.
        assert_eq!(plan_events(&call(serde_json::json!([]))), 1);
    }

    /// Shapes from a real CLI 2.1.293 run with --advisor and an Explore subagent (trimmed, paths changed).
    const ADVISOR_FIXTURE: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../fixtures/stream/advisor_subagents.jsonl"));

    /// Every event a fixture parses into, as (how many, FNV-1a of their JSON, one per line): the events the UI gets for
    /// a real claude run are pinned in full, so moving the parser (or whoever owns it) can't change one. A deliberate
    /// change to the parser changes these numbers; the failure message prints the new ones.
    #[test]
    fn what_the_fixtures_parse_into_is_pinned_in_full() {
        fn digest(text: &str) -> (usize, u64) {
            let events = parse_all(text);
            let mut hash: u64 = 0xcbf29ce484222325;
            for e in &events {
                for b in serde_json::to_string(e).unwrap().bytes().chain(std::iter::once(b'\n')) {
                    hash = (hash ^ b as u64).wrapping_mul(0x100000001b3);
                }
            }
            (events.len(), hash)
        }
        assert_eq!(
            (digest(WRITE_FIXTURE), digest(MISC_FIXTURE), digest(ADVISOR_FIXTURE)),
            ((36, 3199770593244069388), (15, 9499260730725383363), (19, 13729193804893342302))
        );
    }

    #[test]
    fn says_who_runs_on_which_model_and_when_the_advisor_is_consulted() {
        let evs = parse_all(ADVISOR_FIXTURE);
        let picked: Vec<&UiEvent> = evs
            .iter()
            .filter(|e| matches!(e, UiEvent::AgentModel { .. } | UiEvent::AgentStarted { .. } | UiEvent::AgentProgress { .. } | UiEvent::AdvisorStarted { .. } | UiEvent::AdvisorDone { .. }))
            .collect();
        assert_eq!(
            picked,
            vec![
                // Streamed first, then again in the message: each once.
                &UiEvent::AdvisorStarted { parent: None, id: "srvtoolu_adv1".into() },
                &UiEvent::AdvisorDone { parent: None, id: "srvtoolu_adv1".into(), outcome: "reviewed".into(), error_code: None },
                &UiEvent::AgentModel { parent: None, model: "claude-haiku-5-5".into() },
                &UiEvent::AgentStarted { tool_use_id: "toolu_agent".into(), subagent_type: "Explore".into(), description: "List .ts files in src/lib".into(), model: None },
                &UiEvent::AgentProgress { tool_use_id: "toolu_agent".into(), description: "Finding **/*.ts".into(), tokens: 27572, tool_uses: 2, duration_ms: 5461 },
                &UiEvent::AgentModel { parent: Some("toolu_agent".into()), model: "claude-sonnet-5-5".into() },
                &UiEvent::AdvisorStarted { parent: None, id: "srvtoolu_adv2".into() },
                &UiEvent::AdvisorDone { parent: None, id: "srvtoolu_adv2".into(), outcome: "unavailable".into(), error_code: Some("overloaded".into()) },
            ]
        );
        // The first result of its process: the per-model shares aren't known yet, but the session's total is.
        let usage = evs.iter().find_map(|e| if let UiEvent::ModelUsage { models } = e { Some(models.clone()) } else { None }).unwrap();
        assert!(usage.is_empty());
        assert!(matches!(evs.last().unwrap(), UiEvent::TurnDone { cost_usd: None, session_cost_usd: Some(c), .. } if (c - 0.186).abs() < 1e-9));
    }

    /// Shapes from a real Claude Code 2.1.293 session that ran a workflow.
    #[test]
    fn a_workflow_is_named_from_its_script_and_its_transcripts_are_flagged_to_follow() {
        let mut p = StreamParser::default();
        let started = p.parse_line(r#"{"type":"assistant","message":{"id":"m","content":[{"type":"tool_use","id":"toolu_wf","name":"Workflow","input":{"script":"export const meta = {\n  name: 'settings-redesign-design',\n  description: 'x'\n}"}}]},"parent_tool_use_id":null}"#);
        assert!(started.iter().any(|e| matches!(e, UiEvent::ToolStarted { name, summary, .. } if name == "Workflow" && summary == "settings-redesign-design")));
        let done = p.parse_line(r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_wf","content":"Workflow launched in background. Task ID: wofbggpeg\nSummary: x\nTranscript dir: /h/.claude/projects/p/s1/subagents/workflows/wf_ba0b\nScript file: /h/s.js"}]},"parent_tool_use_id":null}"#);
        assert!(done.contains(&UiEvent::Offstream { tool_use_id: "toolu_wf".into(), dir: Some("/h/.claude/projects/p/s1/subagents/workflows/wf_ba0b".into()) }));
        // A background subagent: flagged with no folder (the session finds it); a foreground one isn't.
        p.parse_line(r#"{"type":"assistant","message":{"id":"m2","content":[{"type":"tool_use","id":"bg","name":"Agent","input":{"description":"d","subagent_type":"Explore","run_in_background":true}},{"type":"tool_use","id":"fg","name":"Agent","input":{"description":"d","subagent_type":"Explore"}}]},"parent_tool_use_id":null}"#);
        let r = p.parse_line(r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"bg","content":"launched"},{"type":"tool_result","tool_use_id":"fg","content":"done"}]},"parent_tool_use_id":null}"#);
        assert_eq!(r.iter().filter(|e| matches!(e, UiEvent::Offstream { .. })).collect::<Vec<_>>(), vec![&UiEvent::Offstream { tool_use_id: "bg".into(), dir: None }]);
    }

    #[test]
    fn init_lists_the_mcp_tools() {
        let mut p = StreamParser::default();
        let evs = p.parse_line(r#"{"type":"system","subtype":"init","session_id":"s","model":"m","cwd":"/p","tools":["Read","mcp__claude_ai_Linear__create_issue","mcp__lantern__reproduce"]}"#);
        assert_eq!(evs[1], UiEvent::McpTools { tools: vec!["mcp__claude_ai_Linear__create_issue".into(), "mcp__lantern__reproduce".into()], servers: vec![] });
        // Its servers by name too, a claude.ai connector that is still connecting among them.
        let evs = p.parse_line(r#"{"type":"system","subtype":"init","session_id":"s","tools":[],"mcp_servers":[{"name":"lantern","status":"connected"},{"name":"claude.ai Figma","status":"pending"}]}"#);
        assert_eq!(evs[1], UiEvent::McpTools { tools: vec![], servers: vec!["lantern".into(), "claude.ai Figma".into()] });
    }

    #[test]
    fn session_started_comes_first() {
        let evs = parse_all(WRITE_FIXTURE);
        assert_eq!(
            evs[0],
            UiEvent::SessionStarted {
                session_id: "fbc46b98-a81a-4d3c-b78e-f98203416065".into(),
                model: "claude-haiku-4-5-20251001".into(),
                cwd: "/tmp/proj".into(),
                permission_mode: "acceptEdits".into(),
                claude_version: "2.1.284".into(),
            }
        );
    }

    #[test]
    fn tools_start_in_order_with_summaries() {
        let started: Vec<(String, String)> = parse_all(WRITE_FIXTURE)
            .into_iter()
            .filter_map(|e| match e {
                UiEvent::ToolStarted { name, summary, .. } => Some((name, summary)),
                _ => None,
            })
            .collect();
        assert_eq!(
            started,
            vec![
                ("Write".into(), "/tmp/proj/hello.txt".into()),
                ("Write".into(), "/tmp/proj/new.txt".into()),
                ("Bash".into(), "python3 -c \"print(42)\"".into()),
                ("Read".into(), "/tmp/proj/hello.txt".into()),
                ("Write".into(), "/tmp/proj/hello.txt".into()),
            ]
        );
    }

    #[test]
    fn failed_write_has_no_edit_event() {
        let evs = parse_all(WRITE_FIXTURE);
        let id = "toolu_016uYgd8VB5iYX5EFbtPNaiB";
        assert!(!evs.iter().any(|e| matches!(e, UiEvent::EditApplied { tool_use_id, .. } if tool_use_id == id)));
        assert!(evs.iter().any(|e| matches!(e,
            UiEvent::ToolFinished { tool_use_id, is_error: true, output, .. }
                if tool_use_id == id && output.contains("File has not been read yet"))));
    }

    #[test]
    fn write_create_and_update_produce_edit_events() {
        let edits: Vec<UiEvent> = parse_all(WRITE_FIXTURE)
            .into_iter()
            .filter(|e| matches!(e, UiEvent::EditApplied { .. }))
            .collect();
        assert_eq!(
            edits,
            vec![
                UiEvent::EditApplied {
                    parent: None,
                    tool_use_id: "toolu_01Q4LMo7BQFk4xQNogTADq5G".into(),
                    path: "/tmp/proj/new.txt".into(),
                    created: true,
                    hunks: vec![Hunk { old_start: 0, old_lines: 0, new_start: 1, new_lines: 1, lines: vec!["+fresh".into()] }],
                    original: None,
                },
                UiEvent::EditApplied {
                    parent: None,
                    tool_use_id: "toolu_01P7Ho4kGd2iRYcCtpGTDrkm".into(),
                    path: "/tmp/proj/hello.txt".into(),
                    created: false,
                    hunks: vec![Hunk {
                        old_start: 1,
                        old_lines: 1,
                        new_start: 1,
                        new_lines: 1,
                        lines: vec!["-hi".into(), "+written".into(), "\\ No newline at end of file".into()],
                    }],
                    original: Some("hi\n".into()),
                },
            ]
        );
    }

    #[test]
    fn a_replys_highlights_block_is_taken_out_and_sent_as_its_card() {
        use serde_json::json;
        let block = "<highlights>\nheadline: Built.\nask: Push it?\n</highlights>\n\nThe export is built.";
        let delta = |parent: Option<&str>, text: &str| json!({"type": "stream_event", "parent_tool_use_id": parent, "event": {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}}).to_string();
        let whole = |parent: Option<&str>, id: &str, text: &str| json!({"type": "assistant", "parent_tool_use_id": parent, "message": {"id": id, "content": [{"type": "text", "text": text}]}}).to_string();
        let mut p = StreamParser::default();
        p.parse_line(&json!({"type": "stream_event", "event": {"type": "message_start", "message": {"id": "m1"}}}).to_string());
        let texts = |events: &[UiEvent]| events.iter().filter_map(|e| match e {
            UiEvent::TextDelta { text, .. } => Some(format!("delta {text}")),
            UiEvent::AssistantText { text, .. } => Some(format!("whole {text}")),
            UiEvent::Highlights { block_id, card } => Some(format!("card {block_id} {}", card.headline)),
            _ => None,
        }).collect::<Vec<_>>();
        // Nothing to show while the block is still being written.
        assert!(p.parse_line(&delta(None, &block[..30])).is_empty());
        assert_eq!(texts(&p.parse_line(&delta(None, &block[30..]))), ["card m1:0 Built.", "delta The export is built."]);
        // The card comes again with the whole text, ahead of it.
        assert_eq!(texts(&p.parse_line(&whole(None, "m1", block))), ["card m1:0 Built.", "whole The export is built."]);
        // A replayed chat has no deltas, and gets the same.
        assert_eq!(texts(&StreamParser::default().parse_line(&whole(None, "m2", block))), ["card m2:0 Built.", "whole The export is built."]);
        // A helper was never asked for one: it has no card, and a mark it writes all the same is not shown.
        assert_eq!(texts(&p.parse_line(&whole(Some("t1"), "m3", block))), ["whole The export is built."]);
        let mut helper = StreamParser::default();
        helper.parse_line(&json!({"type": "stream_event", "parent_tool_use_id": "t1", "event": {"type": "message_start", "message": {"id": "h1"}}}).to_string());
        assert_eq!(texts(&helper.parse_line(&delta(Some("t1"), block))), ["delta The export is built."]);
        // What is held back when the block ends is not lost.
        let mut q = StreamParser::default();
        q.parse_line(&json!({"type": "stream_event", "event": {"type": "message_start", "message": {"id": "m4"}}}).to_string());
        assert_eq!(texts(&q.parse_line(&delta(None, "<hi"))), Vec::<String>::new());
        assert_eq!(texts(&q.parse_line(&delta(None, "gh five"))), ["delta <high five"]);
        let done = p.parse_line(&json!({"type": "result", "result": block}).to_string());
        assert!(matches!(done.last(), Some(UiEvent::TurnDone { result: Some(r), .. }) if r == "The export is built."), "{done:?}");
    }

    #[test]
    fn a_replys_widgets_are_sent_beside_its_words() {
        use serde_json::json;
        let block = "```widget\ntitle=\"Plan\"\n<p>Sign the app</p>\n```\n";
        let words = "**Plan**\n\nSign the app\n\n";
        let reply = format!("<highlights>\nheadline: Built.\n</highlights>\nHere.\n\n{block}");
        let start = |parent: Option<&str>, id: &str| json!({"type": "stream_event", "parent_tool_use_id": parent, "event": {"type": "message_start", "message": {"id": id}}}).to_string();
        let delta = |parent: Option<&str>, text: &str| json!({"type": "stream_event", "parent_tool_use_id": parent, "event": {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}}).to_string();
        let whole = |parent: Option<&str>, id: &str, text: &str| json!({"type": "assistant", "parent_tool_use_id": parent, "message": {"id": id, "content": [{"type": "text", "text": text}]}}).to_string();
        let seen = |events: &[UiEvent]| events.iter().filter_map(|e| match e {
            UiEvent::TextDelta { text, .. } => Some(format!("delta {text}")),
            UiEvent::AssistantText { text, .. } => Some(format!("whole {text}")),
            UiEvent::Highlights { card, .. } => Some(format!("card {}", card.headline)),
            UiEvent::Widgets { parts, .. } => Some(format!("layout {}", parts.iter().map(|p| match &p.widget { None => "words", Some(w) if w.done => "widget", Some(_) => "coming" }).collect::<Vec<_>>().join(" "))),
            _ => None,
        }).collect::<Vec<_>>();
        let mut p = StreamParser::default();
        p.parse_line(&start(None, "m1"));
        let split = reply.find("<p>").unwrap();
        // The layout comes ahead of the words it is about: as the block opens, then as it closes.
        assert_eq!(seen(&p.parse_line(&delta(None, &reply[..split]))), ["card Built.", "layout words coming", "delta Here.\n\n"]);
        assert_eq!(seen(&p.parse_line(&delta(None, &reply[split..]))), ["layout words widget".to_string(), format!("delta {words}")]);
        assert_eq!(seen(&p.parse_line(&whole(None, "m1", &reply))), ["card Built.".to_string(), "layout words widget".into(), format!("whole Here.\n\n{words}")]);
        // A replayed chat has no deltas, and gets the same.
        assert_eq!(seen(&StreamParser::default().parse_line(&whole(None, "m2", &reply))).len(), 3);
        // A helper's widget is only words.
        assert_eq!(seen(&p.parse_line(&whole(Some("t1"), "m3", block))), [format!("whole {words}")]);
        let mut helper = StreamParser::default();
        helper.parse_line(&start(Some("t1"), "h1"));
        assert_eq!(seen(&helper.parse_line(&delta(Some("t1"), block))), [format!("delta {words}")]);
        // In a chat that isn't told it can draw them, so is any: as it streams, when it is whole, and when it is cut off.
        let mut deck = StreamParser::default();
        deck.draws_widgets(false);
        deck.parse_line(&start(None, "d1"));
        assert_eq!(seen(&deck.parse_line(&delta(None, block))), [format!("delta {words}")]);
        assert_eq!(seen(&deck.parse_line(&whole(None, "d1", block))), [format!("whole {words}")]);
        deck.parse_line(&start(None, "d2"));
        deck.parse_line(&delta(None, &block[..40]));
        assert!(!seen(&deck.flush()).iter().any(|e| e.starts_with("layout")));
        // Stopped mid-block: the placeholder goes, and what was written is words.
        let mut q = StreamParser::default();
        q.parse_line(&start(None, "m4"));
        q.parse_line(&delta(None, &block[..40]));
        let done = q.parse_line(r#"{"type":"result","subtype":"error_during_execution","is_error":true}"#);
        let said = seen(&done);
        assert!(said[0] == "layout " && said[1].starts_with("delta **Plan**"), "{said:?}");
        let done = p.parse_line(&json!({"type": "result", "result": reply}).to_string());
        assert!(matches!(done.last(), Some(UiEvent::TurnDone { result: Some(r), .. }) if *r == format!("Here.\n\n{words}")), "{done:?}");
        // A block that is no widget, closed on the reply's last line: the whole text takes its placeholder away too.
        let empty = "```widget\n```";
        let mut r = StreamParser::default();
        r.parse_line(&start(None, "m5"));
        assert_eq!(seen(&r.parse_line(&delta(None, "```widget\n```"))), ["layout coming"]);
        assert_eq!(seen(&r.parse_line(&whole(None, "m5", empty))), ["layout ".to_string(), "whole ".into()]);
    }

    #[test]
    fn what_is_still_held_when_a_turn_or_claude_ends_is_shown() {
        use serde_json::json;
        let start = |parent: Option<&str>, id: &str| json!({"type": "stream_event", "parent_tool_use_id": parent, "event": {"type": "message_start", "message": {"id": id}}}).to_string();
        let delta = |parent: Option<&str>, text: &str| json!({"type": "stream_event", "parent_tool_use_id": parent, "event": {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}}).to_string();
        let mut p = StreamParser::default();
        p.parse_line(&start(None, "m1"));
        assert!(p.parse_line(&delta(None, "<highlights>\nheadline: Built.\nask: Push")).is_empty());
        // Stopped or failed: the turn ends with no whole message.
        let done = p.parse_line(r#"{"type":"result","subtype":"error_during_execution","is_error":true}"#);
        assert_eq!(done[0], UiEvent::TextDelta { parent: None, block_id: "m1:0".into(), text: "Built.\n\nPush".into() }, "{done:?}");
        assert!(matches!(done.last(), Some(UiEvent::TurnDone { .. })));
        assert!(p.flush().is_empty());
        // Claude went away mid-block, a helper's too; a good block with nothing under it is words.
        p.parse_line(&start(None, "m2"));
        p.parse_line(&delta(None, "<highlights>\nheadline: All done.\n</highlights>\n"));
        p.parse_line(&start(Some("t1"), "h1"));
        p.parse_line(&delta(Some("t1"), "<highlights>\nto"));
        assert_eq!(
            p.flush(),
            [
                UiEvent::TextDelta { parent: Some("t1".into()), block_id: "h1:0".into(), text: "to".into() },
                UiEvent::TextDelta { parent: None, block_id: "m2:0".into(), text: "All done.\n\n".into() },
            ]
        );
    }

    #[test]
    fn text_deltas_and_final_text_share_block_id() {
        let evs = parse_all(WRITE_FIXTURE);
        let block = "msg_011CfWXgJo8axo1rpW3N4dW9:1";
        let streamed: String = evs
            .iter()
            .filter_map(|e| match e {
                UiEvent::TextDelta { block_id, text, .. } if block_id == block => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(streamed, "I need to read hello.txt first before overwriting it.");
        assert!(evs.contains(&UiEvent::AssistantText {
            parent: None,
            block_id: block.into(),
            text: "I need to read hello.txt first before overwriting it.".into(), at: None
        }));
    }

    /// Without stream events (a transcript), each text block of a message gets its own id, whether the blocks share
    /// a line or come on lines of their own.
    #[test]
    fn unstreamed_text_blocks_of_one_message_get_their_own_ids() {
        let mut p = StreamParser::default();
        let text = |id: &str, body: &str| format!(r#"{{"type":"assistant","parent_tool_use_id":null,"message":{{"id":"{id}","content":[{body}]}}}}"#);
        let block = |t: &str| format!(r#"{{"type":"text","text":"{t}"}}"#);
        let one_line = p.parse_line(&text("m1", &format!("{},{}", block("a"), block("b"))));
        assert_eq!(
            one_line,
            vec![
                UiEvent::AssistantText { parent: None, block_id: "m1:0".into(), text: "a".into(), at: None },
                UiEvent::AssistantText { parent: None, block_id: "m1:1".into(), text: "b".into(), at: None },
            ]
        );
        let tool = r#"{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}"#;
        p.parse_line(&text("m2", tool));
        assert_eq!(p.parse_line(&text("m2", &block("c"))), vec![UiEvent::AssistantText { parent: None, block_id: "m2:1".into(), text: "c".into(), at: None }]);
        // The next message starts counting again.
        assert_eq!(p.parse_line(&text("m3", &block("d")))[0], UiEvent::AssistantText { parent: None, block_id: "m3:0".into(), text: "d".into(), at: None });
    }

    /// Shapes from a real CLI 2.1.284 run.
    #[test]
    fn lists_slash_commands_and_models_from_initialize_and_reports_a_reset() {
        let mut p = StreamParser::default();
        let reply = r#"{"type":"control_response","response":{"subtype":"success","request_id":"lantern-1","response":{"commands":[{"name":"compact","description":"Clear conversation history but keep a summary","argumentHint":"<optional custom summarization instructions>"},{"name":"grill-me","description":"Interview the user (user)","argumentHint":""},{"description":"no name"}],"models":[{"value":"default","resolvedModel":"claude-opus-5-5","displayName":"Default (recommended)","description":"Opus 5.5 · Best for everyday, complex tasks"},{"value":"claude-fable-5-1","resolvedModel":"claude-fable-5-1","displayName":"Fable 5.1","description":"For your toughest challenges","supportsEffort":true,"supportedEffortLevels":["low","high","max"]}]}}}"#;
        let evs = p.parse_line(reply);
        let UiEvent::Models { models } = &evs[1] else { panic!("{evs:?}") };
        assert_eq!(models.iter().map(|m| (m.value.as_str(), m.display_name.as_str())).collect::<Vec<_>>(), vec![("default", "Default (recommended)"), ("claude-fable-5-1", "Fable 5.1")]);
        assert_eq!(models[0].resolved_model, "claude-opus-5-5");
        assert_eq!(models[1].effort_levels, vec!["low", "high", "max"]);
        assert!(models[0].effort_levels.is_empty(), "no supportsEffort, no levels");
        let UiEvent::Commands { commands } = &evs[0] else { panic!("{evs:?}") };
        assert_eq!(commands.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), vec!["compact", "grill-me"]);
        assert_eq!(commands[0].argument_hint, "<optional custom summarization instructions>");
        // Other control replies (interrupt, set_model) carry nothing to show.
        assert!(p.parse_line(r#"{"type":"control_response","response":{"subtype":"success","request_id":"lantern-2"}}"#).is_empty());
        assert_eq!(p.parse_line(r#"{"type":"conversation_reset"}"#), vec![UiEvent::ConversationReset]);
    }

    #[test]
    fn a_turn_is_what_the_running_totals_grew_by_within_one_process() {
        let mut p = StreamParser::default();
        p.parse_line(r#"{"type":"system","subtype":"init","session_id":"s"}"#);
        // The first result of a process has no earlier total to take a share from: the session's totals only.
        let first = p.parse_line(r#"{"type":"result","total_cost_usd":0.10,"modelUsage":{"opus":{"costUSD":0.10,"inputTokens":100,"cacheReadInputTokens":900,"cacheCreationInputTokens":0,"outputTokens":50}}}"#);
        assert!(matches!(first.last(), Some(UiEvent::TurnDone { cost_usd: None, tokens: None, session_tokens: 1050, .. })));
        assert_eq!(first[0], UiEvent::ModelUsage { models: vec![] });
        // The second: what the totals grew by. Tokens count input (cached too) and output.
        let second = p.parse_line(r#"{"type":"result","total_cost_usd":0.25,"modelUsage":{"opus":{"costUSD":0.22,"inputTokens":200,"cacheReadInputTokens":1500,"cacheCreationInputTokens":0,"outputTokens":120},"haiku":{"costUSD":0.03,"inputTokens":10,"outputTokens":5}}}"#);
        let UiEvent::TurnDone { cost_usd, tokens, session_cost_usd, session_tokens, .. } = second.last().unwrap() else { panic!("{second:?}") };
        assert!(cost_usd.is_some_and(|c| (c - 0.15).abs() < 1e-9));
        assert_eq!((*tokens, *session_tokens), (Some(785), 1835));
        assert!(session_cost_usd.is_some_and(|c| (c - 0.25).abs() < 1e-9));
        let UiEvent::ModelUsage { models } = &second[0] else { panic!("{second:?}") };
        assert_eq!(models.iter().map(|m| (m.model.as_str(), m.input_tokens, m.output_tokens)).collect::<Vec<_>>(), vec![("haiku", 10, 5), ("opus", 700, 70)]);
        // And of the input, what the turn read from the cache and wrote to it.
        assert_eq!(models.iter().map(|m| (m.cache_read_tokens, m.cache_write_tokens)).collect::<Vec<_>>(), vec![(0, 0), (600, 0)]);
        assert!(models.iter().map(|m| m.cost_usd).zip([0.03, 0.12]).all(|(c, want)| (c - want).abs() < 1e-9));
        // A total that went down (a count this doesn't follow) gives no share, rather than a wrong one.
        let reset = p.parse_line(r#"{"type":"result","total_cost_usd":0.05,"modelUsage":{}}"#);
        assert!(matches!(reset.last(), Some(UiEvent::TurnDone { cost_usd: None, tokens: None, .. })));
        assert_eq!(reset[0], UiEvent::ModelUsage { models: vec![] });
        // A new process starts counting again.
        p.parse_line(r#"{"type":"system","subtype":"init","session_id":"t"}"#);
        let next = p.parse_line(r#"{"type":"result","total_cost_usd":0.08,"modelUsage":{}}"#);
        assert!(matches!(next.last(), Some(UiEvent::TurnDone { cost_usd: None, .. })));
    }

    #[test]
    fn compaction_is_told_from_start_to_end_and_microcompact_is_not() {
        // A compaction says it started (a status line) and ends with a compact_boundary before its result: the chat shows both.
        // A microcompact, which only trims old tool output, is bookkeeping, and so is a status that is no longer compacting.
        let mut p = StreamParser::default();
        assert_eq!(p.parse_line(r#"{"type":"system","subtype":"status","status":"compacting"}"#), vec![UiEvent::Compacting]);
        assert!(p.parse_line(r#"{"type":"system","subtype":"status","status":null}"#).is_empty());
        let boundary = r#"{"type":"system","subtype":"compact_boundary","content":"Conversation compacted","compact_metadata":{"trigger":"manual","pre_tokens":150000}}"#;
        assert_eq!(p.parse_line(boundary), vec![UiEvent::Compacted]);
        assert!(p.parse_line(r#"{"type":"system","subtype":"microcompact_boundary"}"#).is_empty());
        // A compaction with nothing to compact still ends with a result, so the turn ends.
        let done = p.parse_line(r#"{"type":"result","subtype":"success","is_error":false,"result":"","duration_ms":81,"total_cost_usd":0,"modelUsage":{}}"#);
        assert!(matches!(done.last(), Some(UiEvent::TurnDone { is_error: false, .. })));
    }

    #[test]
    fn turn_done_is_last_and_stream_is_clean() {
        let evs = parse_all(WRITE_FIXTURE);
        assert_eq!(
            evs.last().unwrap(),
            &UiEvent::TurnDone {
                at: None,
                is_error: false,
                result: Some("Done: hello.txt overwritten, new.txt created, and Python printed 42.".into()),
                // The first result of its process: its cost is the session's total, with no earlier one to take a share from.
                cost_usd: None,
                tokens: None,
                session_cost_usd: Some(0.0655884),
                session_tokens: 0,
                duration_ms: Some(13908),
                auth_hint: false,
                denied: 0,
                context_window: None,
            }
        );
        assert!(!evs.iter().any(|e| matches!(e, UiEvent::Unknown { .. } | UiEvent::ParseError { .. })));
        assert_eq!(evs.iter().filter(|e| matches!(e, UiEvent::Thinking { .. })).count(), 4);
    }

    /// Shapes from a real CLI 2.1.284 run (trimmed).
    #[test]
    fn reports_context_use_from_main_thread_messages_and_the_window_from_the_result() {
        let usage = r#"{"input_tokens":10,"cache_creation_input_tokens":23120,"cache_read_input_tokens":14053,"output_tokens":4}"#;
        let mut p = StreamParser::default();
        let main = p.parse_line(&format!(r#"{{"type":"assistant","parent_tool_use_id":null,"message":{{"id":"m1","model":"claude-opus-5-5","content":[{{"type":"text","text":"ok"}}],"usage":{usage}}}}}"#));
        assert!(main.contains(&UiEvent::ContextUsed { tokens: 37_187 }));
        let sub = p.parse_line(&format!(r#"{{"type":"assistant","parent_tool_use_id":"task1","message":{{"id":"m2","content":[],"usage":{usage}}}}}"#));
        assert!(sub.is_empty(), "a subagent's usage is its own context");
        let done = p.parse_line(r#"{"type":"result","is_error":false,"duration_ms":2000,"modelUsage":{"claude-opus-5-5[1m]":{"contextWindow":1000000},"claude-haiku-4-5-20251001":{"contextWindow":200000}}}"#);
        assert!(matches!(done.last().unwrap(), UiEvent::TurnDone { context_window: Some(1_000_000), .. }));
    }

    #[test]
    fn the_window_is_the_main_models_and_never_a_guess() {
        let usage = serde_json::json!({ "claude-sonnet-5-5": { "contextWindow": 200000 }, "claude-opus-5-5[1m]": { "contextWindow": 1000000 } });
        // The main thread runs on Sonnet: a subagent on a bigger window doesn't stand in for it.
        assert_eq!(main_window(&usage, Some("claude-sonnet-5-5")), Some(200_000));
        // Its name may carry a suffix in one place and not the other.
        assert_eq!(main_window(&usage, Some("claude-opus-5-5")), Some(1_000_000));
        assert_eq!(main_window(&usage, Some("claude-opus-5-5[1m]")), Some(1_000_000));
        // Not known, with several models: it doesn't say.
        assert_eq!(main_window(&usage, None), None);
        assert_eq!(main_window(&usage, Some("claude-haiku-5-5")), None);
        // One model: that one's.
        let one = serde_json::json!({ "claude-opus-5-5[1m]": { "contextWindow": 1000000 } });
        assert_eq!(main_window(&one, None), Some(1_000_000));
        assert_eq!(main_window(&one, Some("something-else")), Some(1_000_000));
        // No window in it, or no usage at all.
        assert_eq!(main_window(&serde_json::json!({ "m": {} }), Some("m")), None);
        assert_eq!(main_window(&serde_json::Value::Null, Some("m")), None);
    }

    #[test]
    fn noise_is_ignored_and_edit_parsed() {
        let evs = parse_all(MISC_FIXTURE);
        assert!(matches!(evs[0], UiEvent::SessionStarted { .. }));
        assert_eq!(evs[1], UiEvent::Thinking { parent: None });
        assert!(evs.contains(&UiEvent::ToolStarted {
            parent: None,
            tool_use_id: "toolu_edit".into(),
            name: "Edit".into(),
            summary: "/tmp/proj/hello.txt".into(),
        }));
        assert!(evs.contains(&UiEvent::EditApplied {
            parent: None,
            tool_use_id: "toolu_edit".into(),
            path: "/tmp/proj/hello.txt".into(),
            created: false,
            hunks: vec![Hunk { old_start: 1, old_lines: 1, new_start: 1, new_lines: 1, lines: vec!["-hi".into(), "+hello".into()] }],
            original: Some("hi\n".into()),
        }));
    }

    #[test]
    fn subagent_events_carry_parent() {
        let evs = parse_all(MISC_FIXTURE);
        assert!(evs.contains(&UiEvent::ToolStarted {
            parent: None,
            tool_use_id: "toolu_task".into(),
            name: "Task".into(),
            summary: "Look around".into(),
        }));
        assert!(evs.contains(&UiEvent::ToolStarted {
            parent: Some("toolu_task".into()),
            tool_use_id: "toolu_sub_bash".into(),
            name: "Bash".into(),
            summary: "ls".into(),
        }));
        assert!(evs.contains(&UiEvent::ToolFinished {
            parent: Some("toolu_task".into()),
            tool_use_id: "toolu_sub_bash".into(),
            is_error: false,
            output: "hello.txt".into(),
        }));
        assert!(evs.contains(&UiEvent::ToolFinished {
            parent: None,
            tool_use_id: "toolu_task".into(),
            is_error: false,
            output: "Found hello.txt".into(),
        }));
    }

    #[test]
    fn a_retry_with_no_answer_at_all_is_told_from_one_the_server_refused() {
        let retry = |status: &str| parse_all(&format!(r#"{{"type":"system","subtype":"api_retry","attempt":2,"max_retries":5,"retry_delay_ms":1000,"error_status":{status},"error":"unknown","session_id":"s"}}"#));
        assert!(retry("null").contains(&UiEvent::Retrying { attempt: 2, max_retries: 5, error: NO_ANSWER.into() }));
        assert!(retry("502").contains(&UiEvent::Retrying { attempt: 2, max_retries: 5, error: "unknown".into() }));
    }

    #[test]
    fn retry_unknown_malformed_and_auth_error() {
        let evs = parse_all(MISC_FIXTURE);
        assert!(evs.contains(&UiEvent::Retrying { attempt: 1, max_retries: 10, error: "overloaded".into() }));
        assert!(evs.iter().any(|e| matches!(e, UiEvent::Unknown { raw } if raw["type"] == "brand_new_event_type")));
        assert!(evs.contains(&UiEvent::ParseError { line: "this line is not json".into() }));
        assert!(matches!(evs.last().unwrap(), UiEvent::TurnDone { is_error: true, auth_hint: true, denied: 1, .. }));
    }

    #[test]
    fn truncates_huge_tool_output() {
        let mut p = StreamParser::default();
        p.parse_line(r#"{"type":"assistant","message":{"id":"m","content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"cat big"}}]},"parent_tool_use_id":null}"#);
        let line = serde_json::json!({
            "type": "user",
            "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "x".repeat(10_000)}]},
            "parent_tool_use_id": null
        })
        .to_string();
        match &p.parse_line(&line)[0] {
            UiEvent::ToolFinished { output, .. } => {
                assert_eq!(output.chars().count(), OUTPUT_LIMIT + 1);
                assert!(output.ends_with('…'));
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn unused_system_subtypes_are_ignored() {
        let mut p = StreamParser::default();
        for sub in ["task_updated", "some_future_subtype"] {
            let line = serde_json::json!({"type": "system", "subtype": sub, "session_id": "s", "tasks": []}).to_string();
            assert!(p.parse_line(&line).is_empty(), "{sub} should be ignored");
        }
    }

    #[test]
    fn a_stop_hook_keeping_claude_going_is_a_message_of_its_own() {
        let mut p = StreamParser::default();
        // As claude 2.1.308 sends it when an exit-2 Stop hook blocks the end of a turn.
        let line = r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"Stop hook feedback:\n[brain nudge]: Save what you learned.\n"}]},"parent_tool_use_id":null,"timestamp":"2026-10-28T08:31:18.468Z","isSynthetic":true}"#;
        let ev = p.parse_line(line);
        assert!(matches!(&ev[..], [UiEvent::UserText { text, at: Some(_), sent_by: None, images: 0, record: None }] if crate::hooks::post_text(text) == Some("Save what you learned.")), "{ev:?}");
        // A subagent's is its own business.
        let sub = line.replace(r#""parent_tool_use_id":null"#, r#""parent_tool_use_id":"toolu_1""#);
        assert!(p.parse_line(&sub).is_empty());
    }

    #[test]
    fn background_tasks_come_as_the_whole_list() {
        let mut p = StreamParser::default();
        // As claude 2.1.284 sends it when a run_in_background command starts, and when it ends.
        let started = r#"{"type":"system","subtype":"background_tasks_changed","tasks":[{"task_id":"b2qyaawj0","task_type":"local_bash","description":"npm run dev"}],"session_id":"s"}"#;
        assert_eq!(
            p.parse_line(started),
            [UiEvent::BackgroundTasks { tasks: vec![crate::ui_event::BackgroundTask { id: "b2qyaawj0".into(), task_type: "local_bash".into(), description: "npm run dev".into() }] }]
        );
        let ended = r#"{"type":"system","subtype":"background_tasks_changed","tasks":[],"session_id":"s"}"#;
        assert_eq!(p.parse_line(ended), [UiEvent::BackgroundTasks { tasks: vec![] }]);
        // Which tool call started it, and how it ended (as claude 2.1.285 sends them).
        let started = r#"{"type":"system","subtype":"task_started","task_id":"b2qyaawj0","tool_use_id":"toolu_1","description":"npm run dev","is_backgrounded":true,"task_type":"local_bash"}"#;
        assert_eq!(p.parse_line(started), [UiEvent::TaskStarted { task_id: "b2qyaawj0".into(), tool_use_id: "toolu_1".into() }]);
        let note = r#"{"type":"system","subtype":"task_notification","task_id":"b2qyaawj0","tool_use_id":"toolu_1","status":"completed","summary":"Background command \"npm run dev\" completed (exit code 0)"}"#;
        assert_eq!(
            p.parse_line(note),
            [UiEvent::TaskEnded { task_id: "b2qyaawj0".into(), tool_use_id: "toolu_1".into(), status: "completed".into(), summary: "Background command \"npm run dev\" completed (exit code 0)".into() }]
        );
    }

    #[test]
    fn blank_lines_produce_nothing() {
        assert!(StreamParser::default().parse_line("   ").is_empty());
    }

    #[test]
    fn a_bash_step_that_ran_tests_reports_the_run_from_its_full_output() {
        let dir = tempfile::tempdir().unwrap();
        let saved = dir.path().join("tool-results");
        std::fs::create_dir(&saved).unwrap();
        let file = saved.join("b1.txt");
        // Claude Code kept only the start inline; the summary is at the end of the saved file.
        std::fs::write(&file, "test a ... ok\n(lots more)\ntest result: ok. 42 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 1.50s\n").unwrap();
        let mut p = StreamParser::default();
        let started = serde_json::json!({"type": "assistant", "message": {"id": "m", "content": [{"type": "tool_use", "id": "b1", "name": "Bash", "input": {"command": "cargo test"}}]}});
        p.parse_line(&started.to_string());
        let finished = serde_json::json!({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "b1", "content": "test a ... ok"}]}, "tool_use_result": {"stdout": "test a ... ok", "persistedOutputPath": file.to_str().unwrap()}});
        let events = p.parse_line(&finished.to_string());
        assert!(matches!(events[0], UiEvent::ToolFinished { .. }));
        match &events[1] {
            UiEvent::TestRun { tool_use_id, command, run, .. } => {
                assert_eq!((tool_use_id.as_str(), command.as_str()), ("b1", "cargo test"));
                assert_eq!((run.passed, run.skipped), (42, 1));
            }
            other => panic!("expected a test run, got {other:?}"),
        }
        // Not a test command: no run.
        let other = serde_json::json!({"type": "assistant", "message": {"id": "m2", "content": [{"type": "tool_use", "id": "b2", "name": "Bash", "input": {"command": "ls"}}]}});
        p.parse_line(&other.to_string());
        let done = serde_json::json!({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "b2", "content": "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.1s"}]}});
        assert_eq!(p.parse_line(&done.to_string()).len(), 1);
    }

    #[test]
    fn a_review_target_calls_header_is_what_it_set() {
        assert_eq!(summarize("mcp__lantern__review_target", &serde_json::json!({"pr": 512})), "pr=512 base=auto");
        assert_eq!(summarize("mcp__lantern__review_target", &serde_json::json!({"pr": null, "base": "feat/core"})), "pr=none base=feat/core");
        assert_eq!(summarize("mcp__lantern__steps_guide", &serde_json::json!({"flavour": "Review"})), "Review");
        assert_eq!(summarize("mcp__lantern__enter_worktree", &serde_json::json!({"path": "/wt/review-units"})), "/wt/review-units");
        assert_eq!(summarize("mcp__lantern__enter_worktree", &serde_json::json!({"path": null})), "");
        assert_eq!(summarize("mcp__lantern__start_thread", &serde_json::json!({"name": "Login form", "brief": "Build it"})), "Login form");
    }

    #[test]
    fn the_plans_five_hour_window_is_read_from_a_rate_limit_event() {
        let mut p = StreamParser::default();
        let ev = p.parse_line(r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1792066200,"rateLimitType":"five_hour","unifiedWindows":{"five_hour":{"utilization":0.16,"resetsAt":1792066200},"seven_day":{"utilization":0.12,"resetsAt":1792393200}}}}"#);
        assert!(matches!(ev.as_slice(), [UiEvent::PlanUsage { used, resets_at: Some(1792066200), status }, UiEvent::WeekUsage { used: week, resets_at: Some(1792393200) }] if (*used - 0.16).abs() < 1e-9 && status == "allowed" && (*week - 0.12).abs() < 1e-9), "{ev:?}");
        // One that says only the week is only the week, and one that says neither shows nothing.
        let only_week = p.parse_line(r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","unifiedWindows":{"seven_day":{"utilization":0.5,"resetsAt":1792393200}}}}"#);
        assert!(matches!(only_week.as_slice(), [UiEvent::WeekUsage { resets_at: Some(1792393200), .. }]), "{only_week:?}");
        assert!(p.parse_line(r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}"#).is_empty());
    }

    /// An advisor's calls are billed to its own model: claude's per-model usage and total cost count them, so the chat's
    /// cost and tokens do too (the top-level `usage` doesn't, and isn't read for them).
    #[test]
    fn an_advisors_calls_count_in_the_chats_cost_and_tokens() {
        let mut p = StreamParser::default();
        let done = p.parse_line(r#"{"type":"result","total_cost_usd":0.1074,"usage":{"input_tokens":4,"cache_creation_input_tokens":33341,"cache_read_input_tokens":60623,"output_tokens":30,"iterations":[{"type":"message","input_tokens":2},{"type":"advisor_message","model":"claude-sonnet-5-5","input_tokens":48473,"output_tokens":320}]},"modelUsage":{"claude-haiku-5-5":{"costUSD":0.0073,"inputTokens":4,"outputTokens":30,"cacheReadInputTokens":60623,"cacheCreationInputTokens":33341},"claude-sonnet-5-5":{"costUSD":0.1001,"inputTokens":48473,"outputTokens":320,"cacheReadInputTokens":0,"cacheCreationInputTokens":0}}}"#);
        let UiEvent::TurnDone { session_cost_usd, session_tokens, .. } = done.last().unwrap() else { panic!("{done:?}") };
        assert_eq!(*session_cost_usd, Some(0.1074));
        assert_eq!(*session_tokens, 4 + 30 + 60623 + 33341 + 48473 + 320);
    }
}
