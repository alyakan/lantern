//! A provider's own Auto, where its agent has none Lantern can turn on. Claude, Codex and Antigravity decide in their own CLI
//! (Claude Code's classifier, Codex's auto-review, Antigravity's auto mode), and only what they still ask reaches the bridge.
//! Claude Code on an endpoint can't: its classifier won't run on a model that isn't Claude's, and Auto then denies nearly
//! everything. So that provider runs Claude Code on Ask's permissions and hands the bridge a judge of its own (see
//! provider/gateway.rs), which answers each request before a card is shown: allowed, the user's to decide, or denied.
//!
//! The bridge only asks; what judges, and on what model, is the provider's. A judge is set (or cleared) at every start of a
//! chat's agent, as the chat's provider and Permissions are then.

use serde_json::Value;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

/// What a judge decides about one request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// It runs, with no card. The reason is shown in the chat.
    Allow(String),
    /// The user decides, on the usual card, which says why (one short sentence: the judge's own reason, or why it couldn't judge).
    Ask(String),
    /// It doesn't run, and the agent is told why. The reason is shown in the chat too.
    Deny(String),
}

/// One request as a judge sees it: the call, where the chat works, and what the user said (their own messages only, never a
/// tool's output or a file, which could be written to talk a judge into a yes).
#[derive(Debug, Clone)]
pub struct JudgeRequest {
    pub tool_name: String,
    pub input: Value,
    pub folder: Option<String>,
    /// The user's latest messages in this chat, the oldest first.
    pub user_messages: Vec<String>,
}

pub trait AutoJudge: Send + Sync {
    /// The name the chat shows for whoever decided ("DeepSeek").
    fn name(&self) -> String;

    /// Decides `req`. Anything that goes wrong (no answer, an answer it can't read) is `Verdict::Ask` (with what went wrong): a judge that can't
    /// judge leaves it to the user, never to itself.
    fn judge(&self, req: JudgeRequest) -> Pin<Box<dyn Future<Output = Verdict> + Send>>;
}

pub type Judge = Arc<dyn AutoJudge>;

/// Requests that are the user's by what they are, never a judge's: Lantern's approval and reproduce cards, a question put to
/// the user, and a plan put to them.
pub const USER_ONLY: &[&str] = &[super::helper::APPROVAL, super::helper::REPRODUCE, "AskUserQuestion", "ExitPlanMode", crate::shape::VARIATIONS, crate::shape::KNOBS];

/// Whether a judge may answer a request for `tool`.
pub fn judged(tool: &str) -> bool {
    !USER_ONLY.contains(&tool)
}

/// Whether a judge may answer this call: the tool is one it may, and a file tool's file is not in a place that matters
/// (see rules::sensitive_file), where a write would turn into access or code later. That one is the user's, on a card.
pub fn judged_call(tool: &str, input: &Value) -> bool {
    judged(tool) && !super::rules::sensitive_call(tool, input)
}

/// `input` as its card shows it when `by` left the request to the user: the reason added to the card's warnings. The reason
/// is the judge's words (or Lantern's about why it couldn't judge), never a fact the card vouches for, so it is said as
/// theirs.
pub fn with_judge_note(mut input: Value, by: &str, why: &str) -> Value {
    let note = format!("{by} left this to you: {why}");
    if let Some(shown) = input.as_object_mut() {
        match shown.get_mut("warnings").and_then(Value::as_array_mut) {
            Some(list) => list.push(note.into()),
            None => {
                shown.insert("warnings".into(), serde_json::json!([note]));
            }
        }
    }
    input
}

/// How many of the user's messages a judge is shown, and how much of each.
pub const USER_MESSAGES_KEPT: usize = 6;
pub const USER_MESSAGE_MAX_CHARS: usize = 2000;

/// `text` as a judge is shown it: cut to USER_MESSAGE_MAX_CHARS.
pub fn kept_message(text: &str) -> String {
    text.chars().take(USER_MESSAGE_MAX_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_the_users_by_its_nature_is_never_judged() {
        for tool in ["Approval", "Reproduce", "AskUserQuestion", "ExitPlanMode", "Variations", "Knobs"] {
            assert!(!judged(tool), "{tool}");
        }
        for tool in ["Bash", "Write", "Edit", "WebFetch", "mcp__lantern__enter_worktree", "Skill"] {
            assert!(judged(tool), "{tool}");
        }
    }

    #[test]
    fn a_card_says_why_the_judge_left_it_to_the_user() {
        let plain = with_judge_note(serde_json::json!({"command": "git push"}), "Claude Haiku", "it publishes");
        assert_eq!(plain, serde_json::json!({"command": "git push", "warnings": ["Claude Haiku left this to you: it publishes"]}));
        // After the warnings the card already has, not instead of them.
        let had = with_judge_note(serde_json::json!({"file_path": "Edit /a", "warnings": ["Outside this chat's folder: /a"]}), "Claude Haiku", "it took too long");
        assert_eq!(had["warnings"], serde_json::json!(["Outside this chat's folder: /a", "Claude Haiku left this to you: it took too long"]));
        // An input that isn't an object has nowhere to put it, and is left as it was.
        assert_eq!(with_judge_note(serde_json::json!("x"), "J", "w"), serde_json::json!("x"));
    }

    #[test]
    fn a_long_message_is_cut() {
        assert_eq!(kept_message(&"é".repeat(5000)).chars().count(), USER_MESSAGE_MAX_CHARS);
        assert_eq!(kept_message("short"), "short");
    }
}
