//! A gateway chat: Claude Code, sent to an endpoint of the user's (see endpoints.rs) so it runs on a model that isn't Anthropic's.
//! It is the same `claude` process and the same stream-json, so everything downstream is Claude's; what differs is where it
//! goes (set in `ClaudeSession`'s command from `cfg.endpoint`) and what it can do, which is less.

use super::claude_session::ClaudeSession;
use super::gateway_auto::EndpointJudge;
use super::{Capabilities, Provider, ProviderId};
use crate::endpoints::host_of;
use crate::permission::judge::Judge;
use crate::session::{EditHook, Session, SessionConfig};
use crate::stream_parser::{KEY_REFUSED, NO_ANSWER};
use crate::ui_event::{Sink, UiEvent};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

pub struct GatewayProvider;

impl Provider for GatewayProvider {
    fn id(&self) -> ProviderId {
        ProviderId::Gateway
    }

    /// What it keeps of Claude Code (skills, Lantern's tools: they are Claude Code's own) and what it loses: the advisor and
    /// effort are Anthropic's models, and the dollars Claude Code reports are priced for Claude's. Auto is off here because it
    /// is judged on the endpoint's own model (see `auto_judge`): an endpoint the user allows it on has it (lib.rs
    /// `endpoint_capabilities`).
    /// It can coordinate threads as Claude Code does (the same tools and prompt): they start on its endpoint and model.
    fn capabilities(&self) -> Capabilities {
        Capabilities { supports_auto_mode: false, supports_advisor: false, reports_cost_usd: false, supports_skills: true, supports_effort: false, model_switchable: true, supports_lantern_tools: true, can_lead_team: true, phone_approvals: true, supports_images: true, supports_compact: true, supports_clear: true, publishes_artifacts: false, supports_recap: false }
    }

    /// An endpoint's models are the user's, on the endpoint (see endpoints.rs), not this provider's.
    fn models(&self) -> &'static [&'static str] {
        &[]
    }

    fn locate(&self, override_path: Option<&str>) -> Result<PathBuf, String> {
        crate::cli_locator::locate(override_path)
    }

    fn version(&self, binary: &str, path_env: Option<&str>) -> Option<String> {
        crate::diagnostics::claude_version(binary, path_env)
    }

    /// Never without an endpoint: started bare it would be Claude Code on the user's own Anthropic login, which is what a
    /// chat that chose another model must never silently be.
    fn spawn(&self, cfg: &SessionConfig, sink: Sink, on_edit: EditHook) -> Result<Session, String> {
        if cfg.endpoint.is_none() || cfg.model.is_none() {
            return Err("This chat runs on an endpoint that isn't set up any more, so it won't start on Claude instead.".into());
        }
        let failure = Mutex::new(Failure::new(cfg.endpoint.as_ref().map(|e| host_of(&e.url)).unwrap_or_default()));
        let forward: Sink = std::sync::Arc::new(move |event| {
            if !matches!(event, UiEvent::PlanUsage { .. } | UiEvent::WeekUsage { .. }) {
                let event = failure.lock().unwrap().told(event);
                sink(event);
            }
        });
        ClaudeSession::spawn(cfg, forward, on_edit).map(Session::Claude)
    }

    /// Its own Auto (see gateway_auto.rs): Claude Code's classifier won't run on an endpoint's model, so a chat on Auto, on an
    /// endpoint the user allows it on, runs Claude Code on Ask's permissions (claude_session.rs) and has each request judged
    /// on the endpoint's model.
    fn auto_judge(&self, cfg: &SessionConfig) -> Option<Judge> {
        judged_here(cfg).then(|| cfg.endpoint.as_ref().zip(cfg.model.as_deref()).map(|(e, model)| Arc::new(EndpointJudge::new(e, model)) as Judge)).flatten()
    }
}

/// Says what is wrong with an endpoint that can't be reached or refuses its key, in place of Claude Code's words, which are
/// about Anthropic's service ("run /login") or its own settings ("set API_TIMEOUT_MS").
struct Failure {
    /// The endpoint's host and port.
    host: String,
    /// What the last retry failed on, until the model says something.
    why: Option<String>,
}

impl Failure {
    fn new(host: String) -> Failure {
        Failure { host, why: None }
    }

    fn key_refused(&self) -> String {
        format!("{} refused the key. Check this endpoint's key in Settings > Endpoints, then open the chat again.", self.host)
    }

    fn told(&mut self, event: UiEvent) -> UiEvent {
        match event {
            UiEvent::Retrying { attempt, max_retries, error } => {
                self.why = match error.as_str() {
                    NO_ANSWER => Some(format!("No answer from {}. Is that computer on and awake, and its server running?", self.host)),
                    KEY_REFUSED => Some(self.key_refused()),
                    _ => None,
                };
                UiEvent::Retrying { attempt, max_retries, error: self.why.clone().unwrap_or(error) }
            }
            UiEvent::TextDelta { .. } | UiEvent::Thinking { .. } | UiEvent::ToolStarted { .. } => {
                self.why = None;
                event
            }
            // Claude Code gives up with a message of its own, which it doesn't stream, then ends the turn with the same words.
            UiEvent::AssistantText { parent: None, block_id, text } => UiEvent::AssistantText { parent: None, block_id, text: self.why.clone().unwrap_or(text) },
            UiEvent::TurnDone { is_error: true, result, cost_usd, tokens, session_cost_usd, session_tokens, duration_ms, auth_hint, denied, context_window } => {
                let why = self.why.take().or_else(|| auth_hint.then(|| self.key_refused()));
                // Never the "isn't logged in" hint: an endpoint has a key, not a login.
                UiEvent::TurnDone { is_error: true, result: why.or(result), cost_usd, tokens, session_cost_usd, session_tokens, duration_ms, auth_hint: false, denied, context_window }
            }
            UiEvent::TurnDone { .. } => {
                self.why = None;
                event
            }
            event => event,
        }
    }
}

/// A gateway chat whose Auto is the provider's own: on Auto, on an endpoint that allows it.
pub fn judged_here(cfg: &SessionConfig) -> bool {
    cfg.endpoint.as_ref().is_some_and(|e| e.auto_mode) && crate::args::is_auto(cfg.mode, cfg.auto_approve)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Claude Code's own words for a server that is off or a wrong key are about Anthropic's service: the user is told which
    /// computer, and where the key is, in the retry line, in the reply and at the turn's end. A turn that goes on clears it.
    #[test]
    fn an_endpoint_that_is_off_or_refuses_the_key_is_told_in_plain_words() {
        let done = |result: &str, auth_hint| UiEvent::TurnDone { is_error: true, result: Some(result.into()), cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint, denied: 0, context_window: None };
        let retry = |error: &str| UiEvent::Retrying { attempt: 1, max_retries: 5, error: error.into() };
        let said = |text: &str| UiEvent::AssistantText { parent: None, block_id: "b".into(), text: text.into() };
        let mut f = Failure::new(host_of("http://192.168.1.20:8080"));

        assert!(matches!(f.told(retry(NO_ANSWER)), UiEvent::Retrying { error, .. } if error.contains("No answer from 192.168.1.20:8080")));
        assert!(matches!(f.told(said("Request timed out. Set API_TIMEOUT_MS above 900000.")), UiEvent::AssistantText { text, .. } if text.starts_with("No answer from")));
        assert!(matches!(f.told(done("Request timed out.", false)), UiEvent::TurnDone { result: Some(r), .. } if r.starts_with("No answer from")));

        f.told(retry(KEY_REFUSED));
        assert!(matches!(f.told(done("Failed to authenticate", true)), UiEvent::TurnDone { result: Some(r), auth_hint: false, .. } if r.contains("refused the key") && r.contains("Settings > Endpoints")));
        assert!(matches!(f.told(done("Please run /login", true)), UiEvent::TurnDone { result: Some(r), auth_hint: false, .. } if r.contains("refused the key")), "with no retry before it");

        // Anything else is left as it was, and a server that came back isn't blamed for what comes later.
        assert!(matches!(f.told(retry("overloaded")), UiEvent::Retrying { error, .. } if error == "overloaded"));
        f.told(retry(NO_ANSWER));
        f.told(UiEvent::TextDelta { parent: None, block_id: "b".into(), text: "Hi".into() });
        assert_eq!(f.told(said("Hi")), said("Hi"));
        assert_eq!(f.told(done("boom", false)), done("boom", false));
    }

    #[test]
    fn a_gateway_keeps_skills_and_lanterns_tools_and_loses_what_is_anthropics() {
        let c = GatewayProvider.capabilities();
        assert!(c.supports_skills && c.supports_lantern_tools && c.model_switchable && c.phone_approvals);
        assert!(!c.supports_auto_mode && !c.supports_advisor && !c.reports_cost_usd && !c.supports_effort && !c.publishes_artifacts && !c.supports_recap);
        // Threads are Claude Code's own tools and prompt, which it runs as Claude does.
        assert!(c.can_lead_team);
        assert!(GatewayProvider.models().is_empty());
    }
}
