//! A chat's running agent, whichever provider it is: the config it is started from, and the handle the rest of the app
//! drives it with. What a session does on the wire is its provider's own (see provider/).

use crate::args::{HelperConfig, Mode, Role};
use crate::endpoints::GatewayLaunch;
use crate::provider::claude_session::ClaudeSession;
use crate::provider::codex_session::CodexSession;
use crate::provider::gemini_session::GeminiSession;
use crate::provider::ProviderId;
use crate::ui_event::Sink;
use std::path::PathBuf;
use std::sync::Arc;

/// Called for every successful edit with (path, content before the edit).
pub type EditHook = Arc<dyn Fn(&str, Option<String>) + Send + Sync>;

/// A preset's subagent model that turns subagents off: only the main model and its advisor work (preset.ts SUBAGENTS_OFF).
pub const SUBAGENTS_OFF: &str = "off";

#[derive(Debug, Clone)]
pub struct SessionConfig {
    /// Whose CLI `binary` is, and so which provider starts it.
    pub provider: ProviderId,
    /// The provider's CLI executable.
    pub binary: PathBuf,
    pub folder: PathBuf,
    pub mode: Mode,
    /// In Step by step: Claude Code's auto mode instead of the in-app prompts (see build_args).
    pub auto_approve: bool,
    pub resume: Option<String>,
    /// `--model`; None uses Claude Code's default.
    pub model: Option<String>,
    /// `--effort`; None uses Claude Code's default.
    pub effort: Option<String>,
    /// `--advisor`: the model Claude consults at decision points; None leaves Claude Code's own setting.
    pub advisor: Option<String>,
    /// The model subagents run on (CLAUDE_CODE_SUBAGENT_MODEL); None leaves it to each subagent, SUBAGENTS_OFF starts claude
    /// without the tool that starts them.
    pub subagent_model: Option<String>,
    /// A preset's Plugins off: claude starts with none of the user's plugins, as a worker does (see launch_args).
    pub plugins_off: bool,
    pub helper: HelperConfig,
    /// PATH for the child (the user's login-shell PATH); None inherits ours.
    pub path_env: Option<String>,
    /// A gateway chat's endpoint and key (see endpoints.rs); None for every other chat.
    pub endpoint: Option<GatewayLaunch>,
    /// A Claude chat's account: the Claude folder it runs on (`CLAUDE_CONFIG_DIR`, see accounts.rs); None is the default login.
    pub config_dir: Option<PathBuf>,
}

impl SessionConfig {
    /// Its helper config as its agent is started (and told) with: on lean when its endpoint is. A lean chat that only may start
    /// threads isn't given their tools and rules (about 2,500 tokens); one the user made the project's coordinator is.
    pub fn launch_helper(&self) -> HelperConfig {
        let mut helper = self.helper.clone();
        helper.lean = self.endpoint.as_ref().is_some_and(|e| e.lean);
        if helper.lean && helper.role == Role::Main && !helper.coordinator {
            helper.role = Role::Normal;
        }
        helper
    }
}

/// Image input shared by all clients. Wire encodings belong to each provider adapter.
#[derive(Debug, Clone)]
pub struct InputImage { pub media_type: String, pub data: String }
impl InputImage {
    fn claude(self) -> serde_json::Value { serde_json::json!({"type":"image","source":{"type":"base64","media_type":self.media_type,"data":self.data}}) }
    fn codex(self) -> serde_json::Value { serde_json::json!({"type":"image","url":format!("data:{};base64,{}",self.media_type,self.data)}) }
    fn acp(self) -> serde_json::Value { serde_json::json!({"type":"image","mimeType":self.media_type,"data":self.data}) }
}

/// One running agent process. An enum rather than a trait object: a session's calls are async, and each provider's has
/// its own state.
pub enum Session {
    Claude(ClaudeSession),
    Codex(CodexSession),
    Gemini(GeminiSession),
}

impl Session {
    /// Starts the agent `cfg.provider` names.
    pub fn spawn(cfg: &SessionConfig, sink: Sink, on_edit: EditHook) -> Result<Session, String> {
        cfg.provider.provider().spawn(cfg, sink, on_edit)
    }

    pub fn session_id(&self) -> Option<String> {
        match self {
            Session::Claude(s) => s.session_id(),
            Session::Codex(s) => s.session_id(),
            Session::Gemini(s) => s.session_id(),
        }
    }

    /// The process id of the agent.
    pub fn pid(&self) -> u32 {
        match self {
            Session::Claude(s) => s.pid(),
            Session::Codex(s) => s.pid(),
            Session::Gemini(s) => s.pid(),
        }
    }

    pub fn is_running(&self) -> bool {
        match self {
            Session::Claude(s) => s.is_running(),
            Session::Codex(s) => s.is_running(),
            Session::Gemini(s) => s.is_running(),
        }
    }

    pub async fn send(&mut self, text: &str) -> Result<(), String> {
        match self {
            Session::Claude(s) => s.send(text).await,
            Session::Codex(s) => s.send(text).await,
            Session::Gemini(s) => s.send(text).await,
        }
    }

    /// `send_with`, under a message id of the caller's choosing where the provider keeps one (Claude Code does).
    pub async fn send_as(&mut self, text: &str, images: Vec<InputImage>, id: Option<&str>) -> Result<(), String> {
        match self {
            Session::Claude(s) => s.send_as(text, images.into_iter().map(InputImage::claude).collect(), id).await,
            _ => self.send_with(text, images).await,
        }
    }

    /// Each adapter encodes the same image input in its own protocol.
    pub async fn send_with(&mut self, text: &str, images: Vec<InputImage>) -> Result<(), String> {
        match self {
            Session::Claude(s) => s.send_with(text, images.into_iter().map(InputImage::claude).collect()).await,
            Session::Codex(s) => s.send_with(text, images.into_iter().map(InputImage::codex).collect()).await,
            // ACP image blocks: Antigravity takes them; Gemini CLI isn't wired for them (its capabilities say no pictures).
            Session::Gemini(s) if !images.is_empty() && !s.takes_images() => Err("A Gemini chat can't take pictures yet. Send the message without them.".into()),
            Session::Gemini(s) => s.send_with(text, images.into_iter().map(InputImage::acp).collect()).await,
        }
    }

    pub async fn compact(&mut self) -> Result<(), String> {
        match self { Session::Claude(s) => s.send("/compact").await, Session::Codex(s) => s.compact().await, Session::Gemini(_) => Err("A Gemini chat can't be compacted from Lantern yet.".into()) }
    }

    /// Ends the current turn; the agent keeps running.
    pub async fn interrupt(&mut self) {
        match self {
            Session::Claude(s) => s.interrupt().await,
            Session::Codex(s) => s.interrupt().await,
            Session::Gemini(s) => s.interrupt().await,
        }
    }

    /// Switches the model from the next turn on; None goes back to the provider's default.
    pub async fn set_model(&mut self, model: Option<&str>) -> Result<(), String> {
        match self {
            Session::Claude(s) => s.set_model(model).await,
            Session::Codex(s) => s.set_model(model).await,
            Session::Gemini(s) => s.set_model(model).await,
        }
    }

    /// A new provider must finish its handshake before it replaces a working session.
    pub async fn ready(&mut self) -> Result<(), String> {
        match self {
            Session::Claude(s) => { s.initialize().await; Ok(()) },
            Session::Codex(s) => s.wait_ready().await,
            Session::Gemini(s) => s.wait_ready().await,
        }
    }

    pub fn set_effort(&mut self, effort: Option<&str>) -> bool {
        match self { Session::Codex(s) => { s.set_effort(effort); true }, Session::Gemini(s) => s.set_effort(effort), Session::Claude(_) => false }
    }

    /// What the agent is told right after it starts, which the provider's protocol may need before the first message.
    pub async fn initialize(&mut self) {
        match self {
            Session::Claude(s) => s.initialize().await,
            Session::Codex(s) => s.initialize().await,
            Session::Gemini(s) => s.initialize().await,
        }
    }

    /// Shuts the process down on purpose; no SessionEnded event follows.
    pub async fn stop(self) {
        match self {
            Session::Claude(s) => s.stop().await,
            Session::Codex(s) => s.stop().await,
            Session::Gemini(s) => s.stop().await,
        }
    }

    // Claude Code's own control protocol, which Settings and the Agents tab speak to it. They are on Claude's session
    // only: another provider answers these in its own way, or not at all.

    /// Stops one background task by its id.
    pub async fn stop_task(&mut self, task_id: &str) -> Result<(), String> {
        match self {
            Session::Claude(s) => s.stop_task(task_id).await,
            Session::Codex(_) => Err("Codex has no background tasks to stop from here.".into()),
            Session::Gemini(_) => Err("Gemini has no background tasks to stop from here.".into()),
        }
    }

    /// Sends a control request whose reply the caller wants (MCP status, reloading skills…); see ClaudeSession::request.
    pub async fn request(&mut self, request: serde_json::Value) -> Result<tokio::sync::oneshot::Receiver<Result<serde_json::Value, String>>, String> {
        match self {
            Session::Claude(s) => s.request(request).await,
            Session::Codex(_) => {
                let _ = request;
                Err("This is Claude Code's settings request; a Codex chat is set up in ~/.codex/config.toml.".into())
            }
            Session::Gemini(_) => {
                let _ = request;
                Err("This is Claude Code's settings request; a Gemini chat is set up in ~/.gemini/settings.json.".into())
            }
        }
    }

    /// The conversation so far, for an agent whose transcript isn't a file Lantern can read (Codex's is read from its
    /// app-server, Gemini's from what it replays when it loads the conversation). Claude's is read from its transcript file instead (see history.rs).
    pub async fn transcript(&mut self) -> Result<Vec<crate::ui_event::UiEvent>, String> {
        match self {
            Session::Claude(_) => Err("Claude's conversation is read from its transcript file.".into()),
            Session::Codex(s) => s.transcript().await,
            Session::Gemini(s) => s.transcript().await,
        }
    }

    /// What answers an Antigravity chat's requests before a card, while it is on Auto (see provider/agy_auto.rs). Nothing for
    /// any other chat.
    pub fn set_acp_auto(&self, approvals: Option<crate::provider::agy_auto::AutoApprovals>) {
        if let Session::Gemini(s) = self {
            s.set_auto(approvals);
        }
    }

    pub fn pending_permissions(&self) -> Vec<crate::permission::bridge::Pending> {
        match self {
            Session::Claude(_) => vec![],
            Session::Codex(s) => s.pending_permissions(),
            Session::Gemini(s) => s.pending_permissions(),
        }
    }

    /// The user's answer to a card the agent raised in its own protocol (Codex asks in a JSON-RPC request, not through the
    /// permission helper). False when this session has no such card, as it never does for Claude, whose cards go through the
    /// chat's permission bridge.
    /// `answered`: a question card's answers (AskUserQuestion's input with `answers` in it), for an agent that asked one.
    pub async fn respond_permission(&mut self, request_id: &str, allow: bool, answered: Option<&serde_json::Value>) -> bool {
        match self {
            Session::Claude(_) => false,
            Session::Codex(s) => s.respond_permission(request_id, allow).await,
            Session::Gemini(s) => s.respond(request_id, allow, answered).await,
        }
    }
}
