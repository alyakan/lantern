//! Web Claude: a connector claude.ai adds (Settings › Connectors), so web Claude, where the user designs on canvases, can
//! hand work to Lantern's chats and read what they did, and Lantern's chats can leave web Claude questions and notes.
//!
//! - server.rs: HTTP on 127.0.0.1 (sign-in and MCP); funnel.rs puts it on the internet with Tailscale Funnel.
//! - keeper.rs: keeps both up while the setting is on, and knows how they are.
//! - store.rs: connections (token hashes), canvas → project links, requests waiting for the user's Run, the outbox.
//! - mcp.rs: the six tools web Claude gets. Two more, web_ask and web_note, are Lantern's MCP tools in a chat (see
//!   `chat_call`).
//!
//! Nothing web Claude sends runs until the user taps Run on its card; a claude.ai sign-in waits for their Allow.

pub mod funnel;
pub mod keeper;
pub mod mcp;
pub mod server;
pub mod store;
pub mod transcript;

use serde::Serialize;
use serde_json::Value;
use std::sync::{Arc, Mutex};
use store::{OutKind, Store};

/// The tools a chat is offered on Lantern's MCP server.
pub const CHAT_TOOLS: &[&str] = &["web_ask", "web_note"];

/// Their line in the server's instructions.
pub const CHAT_INSTRUCTIONS: &str = "- web_ask, web_note: only in a chat working on a web Claude design canvas (its message starts \"[Web Claude sent this about the design canvas\"). web_ask leaves web Claude a question; its answer comes later as a message. web_note leaves it a note, with a preview link (an artifact you published) when you have one. Web Claude sees this whole chat: your last message of every turn (also the user's own turns here) goes back to it on its own, and it can read the rest.";

pub fn chat_tool_list() -> Vec<Value> {
    vec![
        serde_json::json!({
            "name": "web_ask",
            "description": "In a chat working on a web Claude design canvas: leave web Claude a question about the design (a size, a state the canvas doesn't show). It returns at once; the answer arrives later as a message, after the user taps Run. Carry on meanwhile with what you can.",
            "inputSchema": {"type": "object", "properties": {"text": {"type": "string", "maxLength": store::MESSAGE_MAX, "description": "The question, complete on its own: web Claude sees this, not this chat."}}, "required": ["text"], "additionalProperties": false}
        }),
        serde_json::json!({
            "name": "web_note",
            "description": "In a chat working on a web Claude design canvas: leave web Claude a note, such as what you built and a link to a preview artifact you published, or where the code differs from the design and why.",
            "inputSchema": {"type": "object", "properties": {
                "text": {"type": "string", "maxLength": store::MESSAGE_MAX, "description": "The note, complete on its own."},
                "preview_url": {"type": "string", "maxLength": store::CANVAS_MAX, "description": "An https link to a preview: a claude.ai artifact you published."}
            }, "required": ["text"], "additionalProperties": false}
        }),
    ]
}

/// The connector's local port; LANTERN_WEBCLAUDE_PORT moves it (a dev run beside the real app).
pub const PORT: u16 = 47124;

pub fn port() -> u16 {
    std::env::var("LANTERN_WEBCLAUDE_PORT").ok().and_then(|v| v.trim().parse::<u16>().ok()).filter(|p| *p > 1023).unwrap_or(PORT)
}

pub struct WebClaude {
    pub store: Arc<Store>,
    port: u16,
    outside: Arc<dyn keeper::Outside>,
    pace: keeper::Pace,
    server: Mutex<Option<keeper::Server>>,
    health: Mutex<keeper::Health>,
    /// Held while it starts or stops, so two can't race.
    lifecycle: tokio::sync::Mutex<()>,
    /// Counts the turn-offs: one ends a try under way.
    offs: tokio::sync::watch::Sender<u64>,
    /// Has the keeper look now.
    nudge: tokio::sync::Notify,
}

/// Settings › Web Claude.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct View {
    pub enabled: bool,
    /// How it really is (see keeper.rs), whatever the setting says.
    pub link: keeper::Link,
    /// What to paste in claude.ai: the public address of /mcp, while it is up.
    pub address: Option<String>,
    /// Why it isn't on, in words for the user.
    pub error: Option<String>,
    /// When the trouble began (ms): the same trouble keeps its time.
    pub since: Option<u64>,
    /// A new chat web Claude's work starts runs on Auto (else Ask).
    pub new_chats_auto: bool,
    /// Web Claude's work runs as soon as it arrives (no Run card).
    pub auto_run: bool,
    pub connections: Vec<store::Connection>,
    pub links: Vec<LinkView>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LinkView {
    pub canvas: String,
    pub title: String,
    pub folder: String,
}

impl WebClaude {
    /// `public`: on the internet through Tailscale Funnel, else on this Mac only (a dev run).
    pub fn new(store: Store, public: bool) -> Self {
        Self::with(store, port(), Arc::new(keeper::World { public }), keeper::Pace::default())
    }

    pub(crate) fn with(store: Store, port: u16, outside: Arc<dyn keeper::Outside>, pace: keeper::Pace) -> Self {
        store.after_restart();
        Self { store: Arc::new(store), port, outside, pace, server: Mutex::default(), health: Mutex::default(), lifecycle: tokio::sync::Mutex::new(()), offs: tokio::sync::watch::Sender::new(0), nudge: tokio::sync::Notify::new() }
    }

    pub fn view(&self) -> View {
        let shown = self.shown();
        View {
            enabled: self.store.enabled(),
            link: shown.link,
            address: shown.base.map(|b| format!("{b}/mcp")),
            error: shown.error,
            since: shown.since,
            new_chats_auto: self.store.new_chats_auto(),
            auto_run: self.store.auto_run(),
            connections: self.store.connections(server::now_ms()),
            links: self.store.links().into_iter().map(|l| LinkView { canvas: l.canvas, title: l.title, folder: l.folder }).collect(),
        }
    }

    /// web_ask and web_note, from chat `slot`.
    pub fn chat_call(&self, slot: &str, chat_title: Option<String>, tool: &str, input: &Value) -> Result<String, String> {
        let text = input["text"].as_str().or_else(|| input["question"].as_str()).unwrap_or("");
        let now = server::now_ms();
        match tool {
            "web_ask" => {
                let item = self.store.chat_post(slot, chat_title, OutKind::Question, text, None, now)?;
                Ok(format!("Your question is in web Claude's outbox (id {}). Web Claude sees it the next time it checks; its answer comes to this chat as a message, after the user taps Run. Don't wait for it: carry on with what you can.", item.id))
            }
            "web_note" => {
                let item = self.store.chat_post(slot, chat_title, OutKind::Note, text, input["preview_url"].as_str(), now)?;
                Ok(format!("Left for web Claude (id {}). It sees it the next time it checks the outbox.", item.id))
            }
            _ => Err(format!("Lantern has no tool \"{tool}\".")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_chat_not_on_a_canvas_cant_post_and_one_on_a_canvas_can() {
        let w = WebClaude::new(Store::load(None), false);
        assert!(w.chat_call("s1", None, "web_note", &json!({"text": "hi"})).is_err());
        let r = w.store.propose(store::Kind::Send, "c", "c", "m", Some("/p".into()), "g", 1).unwrap();
        w.store.decide_run(&r.id, true, None).unwrap();
        w.store.started(&r.id, "s1", None);
        assert!(w.chat_call("s1", None, "web_ask", &json!({"text": "16 or 20?"})).unwrap().contains("outbox"));
        assert!(w.chat_call("s1", None, "web_note", &json!({"text": "preview", "preview_url": "https://claude.ai/artifact/x"})).is_ok());
        assert_eq!(w.store.outbox(None, None, 10).len(), 2);
        assert!(w.chat_call("s1", None, "nope", &json!({})).is_err());
    }
}
