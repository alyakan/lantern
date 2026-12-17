//! An Antigravity chat's own Auto, as Lantern runs it. Antigravity's `auto` mode approves the edits inside the chat's folder and
//! what it judges safe, and still asks about the rest (an edit in another folder, say). Without this each of those is a card.
//! With it, a request that reaches Lantern on Auto is answered before a card is shown, in this order:
//! 1. a rule the user saved ("Always allow", this chat's or its folder's) answers it, as it does a Claude chat's;
//! 2. else a judge (Claude Haiku, through the user's own `claude`) allows it, refuses it, or leaves it to the user;
//! 3. else the card, as on Ask. So does a judge that fails, is not signed in, or takes too long.
//!
//! The judge is the one a gateway chat's Auto has (see gateway_auto.rs): the same prompt, verdicts and safeguards (what the
//! agent wrote is data, only the user's own messages say what they want, a call it only saw part of is never allowed on its
//! word), with a paragraph added about edits outside the folder, which this agent has no check of its own for. Questions and
//! the other requests that are the user's by what they are never reach it (see `judge::judged`).

use super::gateway_auto::{judge_prompt, seen_whole, verdict_of, SYSTEM};
use super::ProviderId;
use crate::permission::judge::{AutoJudge, Judge, JudgeRequest, Verdict};
use crate::permission::rules::{Rule, Scope};
use serde_json::Value;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

/// How long Claude has to judge one request before it is left to the user (agy waits for the answer meanwhile).
const JUDGE_TIME: Duration = Duration::from_secs(45);

/// What this chat's judge is told beyond the gateway's: the agent has a check of its own for the chat's folder, so what reaches
/// the judge is mostly what that check didn't allow, and writing in another folder the user can write is ordinary work.
const EXTRA: &str = "

This agent is Antigravity, which has its own check for edits inside the working folder, so most of what reaches you is something else: for example an edit in another folder. Creating or editing files in any folder the user can write (another project, a worktree, their notes) is ordinary editing too: allow it when the user's messages point at that work or it plainly serves it, and ordinary commands likewise. Still ask for: system locations (/System, /Library, /usr, /etc, /bin, /sbin), shell startup files and other dotfiles in the home folder (.zshrc, .bashrc, .profile), ssh, cloud and other credentials or keys (.ssh, .aws, .gnupg, key files, .env files, the keychain), the agent's own settings and rules, and deleting or moving files outside the working folder.";

/// The judge's instructions in Claude's `--system-prompt`.
fn system() -> String {
    format!("{SYSTEM}{EXTRA}")
}

/// The `claude` arguments for judging `prompt`: Haiku, no tools, MCP servers, settings (so no hooks) or saved session, as a
/// session's title is made (see titles.rs).
pub fn args(prompt: &str) -> Vec<String> {
    ["-p", "--model", "haiku", "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--system-prompt"]
        .iter()
        .map(|s| s.to_string())
        .chain([system(), prompt.to_string()])
        .collect()
}

/// Judges an Antigravity chat's requests on Claude Haiku, through the `claude` the user has signed in. One short call each,
/// from a folder of its own with nothing of the chat in it; the usage it takes is the user's Claude's.
pub struct ClaudeJudge {
    path_env: Option<String>,
}

impl ClaudeJudge {
    pub fn new(path_env: Option<String>) -> ClaudeJudge {
        ClaudeJudge { path_env }
    }
}

impl AutoJudge for ClaudeJudge {
    fn name(&self) -> String {
        "Claude Haiku".into()
    }

    fn judge(&self, req: JudgeRequest) -> Pin<Box<dyn Future<Output = Verdict> + Send>> {
        let path_env = self.path_env.clone();
        Box::pin(async move {
            let (prompt, cut) = judge_prompt(&req);
            // Where `claude` is takes a search of the user's shell: not on the thread that reads the agent's output.
            let located = tokio::task::spawn_blocking(|| ProviderId::Claude.provider().locate(None)).await;
            let verdict = match located {
                Ok(Ok(claude)) => ask(&claude, path_env.as_deref(), &prompt).await.map(|text| verdict_of(&text)).unwrap_or(Verdict::Ask),
                _ => Verdict::Ask,
            };
            seen_whole(verdict, cut)
        })
    }
}

/// What `claude` answered to `prompt`, or None when it couldn't (not signed in, no answer in time, an error).
async fn ask(claude: &Path, path_env: Option<&str>, prompt: &str) -> Option<String> {
    let mut cmd = tokio::process::Command::new(claude);
    cmd.args(args(prompt)).current_dir(std::env::temp_dir()).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).kill_on_drop(true);
    if let Some(path) = path_env {
        cmd.env("PATH", path);
    }
    // On the user's API key when they chose it for Claude Code; a key that can't be had means no call, not one on the sign-in.
    crate::provider_keys::apply_claude_tokio(&mut cmd).ok()?;
    let out = tokio::time::timeout(JUDGE_TIME, cmd.output()).await.ok()?.ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Finds the saved rule that allows a call, as Claude Code's tools name it (see `Approval::calls`).
pub type RuleCheck = Arc<dyn Fn(&str, &Value) -> Option<(Scope, Rule)> + Send + Sync>;

/// What an Antigravity chat on Auto answers a request with before a card: the user's saved rules, then the judge.
#[derive(Clone)]
pub struct AutoApprovals {
    pub rules: RuleCheck,
    pub judge: Judge,
    /// The user's latest messages in this chat, oldest first (what a judge is told they want).
    pub said: Arc<dyn Fn() -> Vec<String> + Send + Sync>,
}

/// What answers `cfg`'s chat's requests before a card: for an Antigravity chat on Auto that can write, the saved rules of `bridge`
/// (this chat's, its folder's, its project's) and Claude Haiku; for any other chat nothing.
pub fn for_chat(cfg: &crate::session::SessionConfig, bridge: Arc<crate::permission::bridge::PermissionBridge>) -> Option<AutoApprovals> {
    use crate::args::{Mode, Role};
    let auto = cfg.mode == Mode::Auto || (cfg.mode == Mode::Steps && cfg.auto_approve);
    if cfg.provider != ProviderId::Antigravity || !auto || matches!(cfg.helper.role, Role::Worker { read_only: true, .. }) {
        return None;
    }
    let (rules, said) = (bridge.clone(), bridge);
    Some(AutoApprovals { rules: Arc::new(move |tool, input| rules.saved_rule_for(tool, input)), judge: Arc::new(ClaudeJudge::new(cfg.path_env.clone())), said: Arc::new(move || said.user_messages()) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn the_call_is_haiku_with_no_tools_settings_or_saved_session_and_the_prompt_last() {
        let a = args("the call");
        assert_eq!(&a[..10], ["-p", "--model", "haiku", "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--system-prompt"]);
        assert_eq!(a.last().map(String::as_str), Some("the call"));
        assert_eq!(a.len(), 12);
        // The gateway's rules, and what is said about edits outside the folder.
        assert!(a[10].starts_with("You are the Auto permission check"));
        assert!(a[10].contains("any folder the user can write") && a[10].contains(".ssh") && a[10].contains("deleting or moving files outside"));
    }

    fn fake_claude(dir: &Path, body: &str) -> std::path::PathBuf {
        let p = dir.join("claude");
        std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    #[tokio::test]
    async fn the_judges_answer_is_what_claude_printed_and_anything_else_is_no_answer() {
        let dir = tempfile::tempdir().unwrap();
        let said = fake_claude(dir.path(), r#"printf '%s' '{"decision":"allow","reason":"routine"}'"#);
        assert_eq!(verdict_of(&ask(&said, None, "p").await.unwrap()), Verdict::Allow("routine".into()));
        // It is told the call as its last argument, and nothing on its input.
        let echoed = fake_claude(dir.path(), r#"for last; do :; done; printf '%s' "$last""#);
        assert_eq!(ask(&echoed, None, "the call").await.as_deref(), Some("the call"));
        let failed = fake_claude(dir.path(), "echo 'not signed in' >&2\nexit 1");
        assert_eq!(ask(&failed, None, "p").await, None);
        assert_eq!(ask(&dir.path().join("no-such-claude"), None, "p").await, None);
    }

    #[tokio::test]
    async fn only_an_antigravity_chat_on_auto_that_can_write_has_its_requests_answered_and_by_the_chats_own_rules_and_words() {
        use crate::args::{HelperConfig, Mode, Role};
        use crate::permission::rules::Matcher;
        let dir = tempfile::tempdir().unwrap();
        let bridge = crate::permission::bridge::PermissionBridge::start(dir.path().join("b.sock"), Arc::new(|_| {}), Arc::new(crate::permission::rules::FolderRules::load(None)), Arc::new(|_| false)).unwrap();
        let cfg = |provider, mode, auto_approve, role| crate::session::SessionConfig {
            provider,
            binary: "/usr/bin/true".into(),
            folder: dir.path().to_path_buf(),
            mode,
            auto_approve,
            resume: None,
            model: None,
            effort: None,
            advisor: None,
            subagent_model: None,
            plugins_off: false,
            helper: HelperConfig { exe: "/usr/bin/true".into(), socket: "/tmp/none.sock".into(), role, endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false },
            path_env: Some("/usr/bin".into()),
            endpoint: None,
            config_dir: None,
        };
        let agy = ProviderId::Antigravity;
        assert!(for_chat(&cfg(agy, Mode::Ask, false, Role::Normal), bridge.clone()).is_none(), "Ask stays as it is");
        assert!(for_chat(&cfg(agy, Mode::Steps, false, Role::Normal), bridge.clone()).is_none());
        for other in [ProviderId::Claude, ProviderId::Codex, ProviderId::Gemini, ProviderId::Gateway] {
            assert!(for_chat(&cfg(other, Mode::Auto, false, Role::Normal), bridge.clone()).is_none(), "{other:?}");
        }
        assert!(for_chat(&cfg(agy, Mode::Auto, false, Role::Worker { read_only: true, name: "r".into() }), bridge.clone()).is_none(), "a read-only agent");
        assert!(for_chat(&cfg(agy, Mode::Steps, true, Role::Normal), bridge.clone()).is_some(), "Step by step with auto-approve is Auto");
        let on = for_chat(&cfg(agy, Mode::Auto, false, Role::Normal), bridge.clone()).expect("Auto");
        assert_eq!(on.judge.name(), "Claude Haiku");
        // The chat's own saved rules, and what the user said in it.
        let notes = dir.path().join("notes");
        std::fs::create_dir(&notes).unwrap();
        let file = notes.join("a.md").display().to_string();
        assert!((on.rules)("Edit", &json!({"file_path": file})).is_none());
        bridge.add_rule(Scope::Chat, Rule { tool: "Edit".into(), matcher: Matcher::Dir { path: notes.display().to_string() } }).unwrap();
        assert!(matches!((on.rules)("Edit", &json!({"file_path": file})), Some((Scope::Chat, _))));
        assert!((on.said)().is_empty());
        bridge.note_user_text("tidy the notes");
        assert_eq!((on.said)(), ["tidy the notes"]);
    }

    #[tokio::test]
    async fn a_judge_that_cant_answer_leaves_the_request_to_the_user() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(verdict_of(&ask(&fake_claude(dir.path(), "printf 'I cannot decide'"), None, "p").await.unwrap()), Verdict::Ask);
    }
}
