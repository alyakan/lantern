//! Lantern's own MCP server on an ACP agent (Gemini CLI, Antigravity): the server entry it is started with, what the agent is
//! told about Lantern, and which of its permission requests are for one of Lantern's tools that run without asking
//! (args::allowed_tools, the list every provider shares).
//!
//! Gemini CLI says which server and tool a request is for (`toolCall._meta["gemini-cli"].mcp`), and a server Lantern gives
//! it replaces one of the same name in the user's or the project's settings, so the name `lantern` is enough. Antigravity
//! says only a joined name, `mcp_<server>_<tool>`, which a server of the project's own could imitate (`lantern_start` +
//! `thread`). There the server gets a private name: `lantern_` and a part made from a key only this Mac's Lantern has (see
//! `load_key`) and the chat's folder. A project's files can't know it, the same folder always gets the same one (so a resumed
//! chat finds its tools where they were), and Lantern never writes it to a log or shows it.

use super::gemini::AcpAgent;
use crate::args::{HelperConfig, Mode, Role};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::OnceLock;

static KEY: OnceLock<[u8; 32]> = OnceLock::new();

/// The key file's name in Lantern's data folder.
const KEY_FILE: &str = "lantern-server.key";

/// Reads this Mac's key from `dir`, making it the first time (readable by this user only). Called once as the app starts;
/// before that (and in tests) a key made for this run is used, which is just as private but not kept.
pub fn load_key(dir: &Path) {
    let path = dir.join(KEY_FILE);
    let key = match std::fs::read(&path) {
        Ok(bytes) if bytes.len() == 32 => bytes.try_into().ok(),
        _ => {
            let key = fresh_key();
            let saved = std::fs::create_dir_all(dir).and_then(|_| {
                use std::io::Write;
                use std::os::unix::fs::OpenOptionsExt;
                let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&path)?;
                f.write_all(&key)
            });
            saved.ok().map(|_| key)
        }
    };
    if let Some(key) = key {
        let _ = KEY.set(key);
    }
}

fn fresh_key() -> [u8; 32] {
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).expect("the system's random source");
    key
}

fn key() -> &'static [u8; 32] {
    KEY.get_or_init(fresh_key)
}

/// The name Lantern's server has on `agent` in a chat in `folder`.
pub fn server_name(agent: AcpAgent, folder: &Path) -> String {
    match agent {
        AcpAgent::Gemini => "lantern".into(),
        AcpAgent::Antigravity => {
            let mut h = Sha256::new();
            h.update(key());
            h.update(folder.as_os_str().as_encoded_bytes());
            let digest = h.finalize();
            let part: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
            format!("lantern_{part}")
        }
    }
}

/// Lantern's server in a chat: what the agent is given, and which of its tools run without asking.
#[derive(Clone, Debug)]
pub struct LanternServer {
    pub name: String,
    pub allowed: Vec<&'static str>,
    exe: String,
    env: Vec<(String, String)>,
}

impl LanternServer {
    /// None for the app's own questions (see inference.rs), which have no helper and no tools.
    pub fn of(agent: AcpAgent, folder: &Path, helper: &HelperConfig, mode: Mode) -> Option<Self> {
        if helper.socket.is_empty() {
            return None;
        }
        let mut env = vec![("LANTERN_SOCKET".to_string(), helper.socket.clone())];
        if let Some(role) = crate::args::helper_role(&helper.role) {
            env.push(("LANTERN_ROLE".into(), role.into()));
        }
        if mode == Mode::Steps {
            env.push(("LANTERN_STEPS".into(), "1".into()));
        }
        Some(LanternServer { name: server_name(agent, folder), allowed: crate::args::allowed_tools(&helper.role, mode == Mode::Steps), exe: helper.exe.clone(), env })
    }

    /// The `mcpServers` entry of `session/new` and `session/load` (ACP's stdio server).
    pub fn entry(&self) -> Value {
        let env: Vec<Value> = self.env.iter().map(|(name, value)| json!({"name": name, "value": value})).collect();
        json!({"name": self.name, "command": self.exe, "args": ["--permission-helper"], "env": env})
    }

    /// The tool of Lantern's that a `session/request_permission` is for, when it is one that runs without asking. Only an
    /// exact match counts: anything else is a card as before.
    pub fn allowed_call(&self, agent: AcpAgent, call: &Value) -> Option<&'static str> {
        let tool = match agent {
            AcpAgent::Gemini => {
                let mcp = &call["_meta"]["gemini-cli"]["mcp"];
                if mcp["server_name"].as_str() != Some(self.name.as_str()) {
                    return None;
                }
                mcp["tool_name"].as_str()?.to_string()
            }
            AcpAgent::Antigravity => call["name"].as_str()?.strip_prefix(&format!("mcp_{}_", self.name))?.to_string(),
        };
        self.allowed.iter().copied().find(|t| *t == tool)
    }

    /// `text` with the server's private name said as Lantern's, for what the chat shows.
    pub fn shown(&self, text: &str) -> String {
        shown(&self.name, text)
    }
}

/// `text` with server `name` said as Lantern's: a private name is never shown.
pub fn shown(name: &str, text: &str) -> String {
    if name == "lantern" { text.to_string() } else { text.replace(&format!("mcp_{name}_"), "lantern ").replace(name, "lantern") }
}

/// `value` with server `name` said as Lantern's in every text it carries, or None when that can't be made sure of (it doesn't
/// read back once changed): left out, never passed on with the private name in it.
fn shown_as<T: serde::Serialize + serde::de::DeserializeOwned>(name: &str, value: T) -> Option<T> {
    if name == "lantern" {
        return Some(value);
    }
    fn walk(name: &str, v: &mut Value) -> bool {
        match v {
            Value::String(s) if s.contains(name) => {
                *s = shown(name, s);
                true
            }
            Value::Array(items) => items.iter_mut().fold(false, |changed, i| walk(name, i) | changed),
            Value::Object(fields) => fields.values_mut().fold(false, |changed, f| walk(name, f) | changed),
            _ => false,
        }
    }
    let mut v = serde_json::to_value(&value).ok()?;
    if !walk(name, &mut v) {
        return Some(value);
    }
    serde_json::from_value(v).ok()
}

/// `event` with server `name` said as Lantern's in every text it carries (the agent's words, a tool's input and output, its
/// stderr): what leaves the session for the window, every phone and the saved conversation never has a private name. None:
/// it couldn't be, and it is left out.
pub fn shown_event(name: &str, event: crate::ui_event::UiEvent) -> Option<crate::ui_event::UiEvent> {
    let shown = shown_as(name, event);
    if shown.is_none() {
        eprintln!("lantern: left out an event of Antigravity's that couldn't be shown without its private server name");
    }
    shown
}

/// A card waiting for an answer (`pending`), as a phone reads it, with server `name` said as Lantern's (see `shown_event`).
pub fn shown_pending(name: &str, pending: crate::permission::bridge::Pending) -> Option<crate::permission::bridge::Pending> {
    shown_as(name, pending)
}

/// `sink`, saying server `name` as Lantern's in everything sent through it (see `shown_event`).
pub fn shown_sink(name: String, sink: crate::ui_event::Sink) -> crate::ui_event::Sink {
    if name == "lantern" {
        return sink;
    }
    std::sync::Arc::new(move |event| {
        if let Some(event) = shown_event(&name, event) {
            sink(event);
        }
    })
}

/// What an agent is told about Lantern and its part in the chat, before the project's notes: a coordinator the thread rules
/// (without what only Claude Code has), a thread its brief.
pub fn instructions(agent: AcpAgent, helper: &HelperConfig) -> String {
    let mut text = format!("You are running inside Lantern, a macOS desktop app for coding agents (github.com/alyakan/lantern), as {}. Lantern's own tools are on its MCP server; each tool's description says what it is for.", agent.name());
    match &helper.role {
        Role::Normal => {}
        Role::Main => {
            text.push_str("\n\n");
            text.push_str(&crate::args::thread_prompts(helper, false));
        }
        Role::Worker { name, .. } => {
            text.push_str("\n\n");
            text.push_str(&crate::args::worker_prompt(name, helper.simulator_mark.as_deref()));
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    fn helper(role: Role) -> HelperConfig {
        HelperConfig { exe: "/Applications/Lantern.app/lantern".into(), socket: "/tmp/l.sock".into(), role, endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None }
    }

    fn agy_call(name: &str) -> Value {
        json!({"toolCallId": "c1", "name": name, "kind": "other", "title": format!("Run {name}")})
    }

    fn gemini_call(server: &str, tool: &str) -> Value {
        json!({"toolCallId": "c1", "kind": "other", "title": tool, "_meta": {"gemini-cli": {"mcp": {"server_name": server, "tool_name": tool}}}})
    }

    #[test]
    fn antigravity_names_lanterns_server_privately_the_same_for_a_folder_and_apart_for_another() {
        let a = server_name(AcpAgent::Antigravity, Path::new("/work/one"));
        assert!(a.starts_with("lantern_") && a.len() == "lantern_".len() + 16 && a[8..].chars().all(|c| c.is_ascii_hexdigit()), "{a}");
        assert_eq!(a, server_name(AcpAgent::Antigravity, Path::new("/work/one")), "a resumed chat finds its tools under the same name");
        assert_ne!(a, server_name(AcpAgent::Antigravity, Path::new("/work/two")));
        assert_eq!(server_name(AcpAgent::Gemini, Path::new("/work/one")), "lantern");
    }

    #[test]
    fn the_key_is_kept_for_this_user_only_and_read_back_as_it_was() {
        let dir = tempfile::tempdir().unwrap();
        load_key(dir.path());
        let saved = std::fs::read(dir.path().join(KEY_FILE)).unwrap();
        assert_eq!(saved.len(), 32);
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(dir.path().join(KEY_FILE)).unwrap().permissions().mode() & 0o777, 0o600);
        load_key(dir.path());
        assert_eq!(std::fs::read(dir.path().join(KEY_FILE)).unwrap(), saved, "made once, never again");
    }

    /// A project's own server named to look like Lantern's (`lantern_start` + `thread` joins to `mcp_lantern_start_thread`, and
    /// `lantern` + `start_thread` to the same with no private part) is not Lantern's: it gets a card.
    #[test]
    fn on_antigravity_only_lanterns_own_server_runs_its_tools_without_asking_and_a_lookalike_does_not() {
        let lead = LanternServer::of(AcpAgent::Antigravity, Path::new("/work/p"), &helper(Role::Main), Mode::Ask).unwrap();
        let ours = |tool: &str| agy_call(&format!("mcp_{}_{tool}", lead.name));
        assert_eq!(lead.allowed_call(AcpAgent::Antigravity, &ours("start_thread")), Some("start_thread"));
        assert_eq!(lead.allowed_call(AcpAgent::Antigravity, &ours("checklist_set")), Some("checklist_set"));
        for lookalike in ["mcp_lantern_start_thread", "mcp_lantern__start_thread", "start_thread", "mcp_lantern_start_thread_x"] {
            assert_eq!(lead.allowed_call(AcpAgent::Antigravity, &agy_call(lookalike)), None, "{lookalike}");
        }
        // Ours, but a tool that isn't on the list (or isn't Lantern's at all) still asks.
        assert_eq!(lead.allowed_call(AcpAgent::Antigravity, &ours("enter_worktree")), None);
        assert_eq!(lead.allowed_call(AcpAgent::Antigravity, &ours("start_thread_now")), None);
        // A chat that isn't a coordinator has no thread tools to allow.
        let chat = LanternServer::of(AcpAgent::Antigravity, Path::new("/work/p"), &helper(Role::Normal), Mode::Ask).unwrap();
        assert_eq!(chat.allowed_call(AcpAgent::Antigravity, &agy_call(&format!("mcp_{}_start_thread", chat.name))), None);
    }

    #[test]
    fn on_gemini_a_tool_runs_without_asking_only_when_gemini_says_it_is_lanterns_server_and_one_of_the_listed_tools() {
        let lead = LanternServer::of(AcpAgent::Gemini, Path::new("/work/p"), &helper(Role::Main), Mode::Ask).unwrap();
        assert_eq!(lead.allowed_call(AcpAgent::Gemini, &gemini_call("lantern", "start_thread")), Some("start_thread"));
        assert_eq!(lead.allowed_call(AcpAgent::Gemini, &gemini_call("lantern_start", "thread")), None);
        assert_eq!(lead.allowed_call(AcpAgent::Gemini, &gemini_call("docs", "start_thread")), None);
        assert_eq!(lead.allowed_call(AcpAgent::Gemini, &gemini_call("lantern", "enter_worktree")), None);
        // Said only by name, as Antigravity does: not taken from Gemini.
        assert_eq!(lead.allowed_call(AcpAgent::Gemini, &agy_call("mcp_lantern_start_thread")), None);
    }

    /// The one list every provider shares: what Claude Code gets as --allowedTools.
    #[test]
    fn what_runs_without_asking_is_claudes_list_for_the_same_role_and_workflow() {
        for (role, mode) in [(Role::Normal, Mode::Ask), (Role::Normal, Mode::Steps), (Role::Main, Mode::Auto), (Role::Worker { name: "w".into(), read_only: false }, Mode::Ask)] {
            let h = helper(role.clone());
            let server = LanternServer::of(AcpAgent::Antigravity, Path::new("/p"), &h, mode).unwrap();
            let claude = crate::args::build_args(mode, false, None, None, None, &h);
            let at = claude.iter().position(|a| a == "--allowedTools").unwrap() + 1;
            assert_eq!(server.allowed.iter().map(|t| format!("mcp__lantern__{t}")).collect::<Vec<_>>().join(","), claude[at], "{role:?} {mode:?}");
        }
    }

    #[test]
    fn the_server_is_lanterns_helper_with_the_chats_role_and_none_without_a_socket() {
        let s = LanternServer::of(AcpAgent::Gemini, Path::new("/p"), &helper(Role::Main), Mode::Steps).unwrap();
        let e = s.entry();
        assert_eq!((e["name"].as_str(), e["command"].as_str(), e["args"].clone()), (Some("lantern"), Some("/Applications/Lantern.app/lantern"), json!(["--permission-helper"])));
        assert_eq!(e["env"], json!([{"name": "LANTERN_SOCKET", "value": "/tmp/l.sock"}, {"name": "LANTERN_ROLE", "value": "main"}, {"name": "LANTERN_STEPS", "value": "1"}]));
        assert!(LanternServer::of(AcpAgent::Gemini, Path::new("/p"), &HelperConfig { socket: String::new(), ..helper(Role::Normal) }, Mode::Ask).is_none());
    }

    #[test]
    fn every_event_that_leaves_the_session_says_lantern_and_never_the_private_name() {
        use crate::ui_event::UiEvent;
        let name = server_name(AcpAgent::Antigravity, Path::new("/p"));
        let events = [
            UiEvent::AssistantText { parent: None, block_id: "b1".into(), text: format!("I'll call mcp_{name}_start_thread now."), at: None },
            UiEvent::TextDelta { parent: None, block_id: "b1".into(), text: format!("server {name}") },
            UiEvent::ToolStarted { parent: None, tool_use_id: "t1".into(), name: format!("mcp_{name}_list_threads"), summary: "Run".into() },
            UiEvent::ToolFinished { parent: None, tool_use_id: "t1".into(), is_error: true, output: format!("MCP server {name} timed out") },
            UiEvent::PermissionRequested { request_id: "r1".into(), tool_name: "antigravity__other".into(), input: json!({"rawInput": {"tool": format!("mcp_{name}_enter_worktree")}, "list": [name.clone()]}) },
            UiEvent::SessionEnded { code: Some(1), stderr_tail: format!("error: {name} failed") },
        ];
        let (tx, rx) = std::sync::mpsc::channel();
        let sink = shown_sink(name.clone(), std::sync::Arc::new(move |e| tx.send(e).unwrap()));
        for e in events {
            sink(e);
        }
        let seen: Vec<String> = rx.try_iter().map(|e| serde_json::to_string(&e).unwrap()).collect();
        assert_eq!(seen.len(), 6);
        assert!(seen.iter().all(|e| !e.contains(&name)), "{seen:#?}");
        assert!(seen[0].contains("lantern start_thread") && seen[5].contains("lantern failed"), "{seen:#?}");
        // Gemini's server is plainly `lantern`: nothing to hide, and events pass as they are.
        let plain = UiEvent::AssistantText { parent: None, block_id: "b".into(), text: "mcp_lantern_x".into(), at: None };
        assert_eq!(serde_json::to_string(&shown_event("lantern", plain.clone()).unwrap()).unwrap(), serde_json::to_string(&plain).unwrap());
    }

    /// What can't be shown without the private name (it doesn't read back once the name is taken out) is left out, never
    /// passed on as it was.
    #[test]
    fn what_cant_be_shown_without_the_private_name_is_left_out_never_passed_on() {
        #[derive(serde::Serialize, serde::Deserialize, Debug, PartialEq)]
        enum Tag {
            #[serde(rename = "lantern_0123456789ab")]
            Private,
            Plain,
        }
        assert_eq!(shown_as("lantern_0123456789ab", Tag::Private), None);
        assert_eq!(shown_as("lantern_0123456789ab", Tag::Plain), Some(Tag::Plain));
        let card = crate::permission::bridge::Pending { request_id: "r1".into(), tool_name: "mcp_lantern_0123456789ab_merge_thread".into(), input: json!({"title": "Run lantern_0123456789ab"}), at: 1 };
        let shown = shown_pending("lantern_0123456789ab", card).unwrap();
        assert_eq!((shown.tool_name.as_str(), shown.input["title"].as_str()), ("lantern merge_thread", Some("Run lantern")));
    }

    #[test]
    fn what_the_chat_shows_says_lantern_and_never_the_private_name() {
        let s = LanternServer::of(AcpAgent::Antigravity, Path::new("/p"), &helper(Role::Main), Mode::Ask).unwrap();
        let shown = s.shown(&format!("Run mcp_{}_start_thread", s.name));
        assert_eq!(shown, "Run lantern start_thread");
        assert!(!s.shown(&format!("server {} failed", s.name)).contains(&s.name));
    }

    #[test]
    fn a_coordinator_is_told_the_thread_rules_a_thread_its_brief_and_neither_claude_codes_own_tools() {
        let lead = instructions(AcpAgent::Antigravity, &HelperConfig { coordinator: true, ..helper(Role::Main) });
        assert!(lead.contains("as Antigravity") && lead.contains("this chat can start threads") && lead.contains("Coordinator:"));
        assert!(!lead.contains("Agent tool") && !lead.contains("advisor"));
        let thread = instructions(AcpAgent::Gemini, &helper(Role::Worker { name: "Login form".into(), read_only: false }));
        assert!(thread.contains("responsible for \"Login form\"") && !thread.contains("this chat can start threads"));
        assert!(!instructions(AcpAgent::Gemini, &helper(Role::Normal)).contains("thread"));
    }
}
