//! A gateway chat: Claude Code, sent to an endpoint of the user's (see endpoints.rs) so it runs on a model that isn't Anthropic's.
//! It is the same `claude` process and the same stream-json, so everything downstream is Claude's; what differs is where it
//! goes (set in `ClaudeSession`'s command from `cfg.endpoint`) and what it can do, which is less.

use super::claude_session::ClaudeSession;
use super::gateway_auto::EndpointJudge;
use super::{Capabilities, Provider, ProviderId};
use crate::endpoints::{host_of, on_local_network};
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
        Capabilities { supports_auto_mode: false, supports_advisor: false, reports_cost_usd: false, supports_skills: true, supports_effort: false, model_switchable: true, supports_lantern_tools: true, can_lead_team: true, phone_approvals: true, supports_images: true, supports_compact: true, supports_clear: true, publishes_artifacts: false, supports_recap: false, auto_bypasses_permissions: false }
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
        let failure = Mutex::new(Failure::new(cfg.endpoint.as_ref().map(|e| e.url.as_str()).unwrap_or_default()));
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

/// The connection errors that say there is no way to a computer, or that this Mac wouldn't let the connection out: what macOS gives
/// an app it keeps off the local network, and also what a computer that is off gives.
const NO_ROUTE: [&str; 4] = ["EHOSTUNREACH", "EHOSTDOWN", "EPERM", "EACCES"];

/// Says what is wrong with an endpoint that can't be reached or refuses its key, in place of Claude Code's words, which are
/// about Anthropic's service ("run /login") or its own settings ("set API_TIMEOUT_MS").
struct Failure {
    /// The endpoint's host and port.
    host: String,
    /// It is another computer on this Mac's network, which macOS lets an app reach only with the user's permission.
    local_network: bool,
    /// What the last retry failed on, until the model says something.
    why: Option<String>,
}

impl Failure {
    fn new(url: &str) -> Failure {
        Failure { host: host_of(url), local_network: on_local_network(url), why: None }
    }

    /// Why there was no answer, from the words Claude Code gave up with: they end in the connection's error code, which its
    /// retries don't have. A computer that is off and a Mac that keeps Lantern off the local network are both "no route", so
    /// the user is told of both.
    fn no_answer(&self, last_words: &str) -> String {
        let host = &self.host;
        if !NO_ROUTE.iter().any(|code| last_words.contains(&format!("({code})"))) {
            return format!("No answer from {host}. Is that computer on and awake, and its server running?");
        }
        if !self.local_network {
            return last_words.to_string();
        }
        format!("This Mac found no way to {host}. If that computer is on and on this network, macOS may be blocking Lantern from the local network: check that Lantern is on in System Settings > Privacy & Security > Local Network, then quit and reopen Lantern. Reopening can be needed even when it is already on.")
    }

    /// What to say in place of `last_words`, after a server that didn't answer or refused its key: None to leave them.
    fn instead_of(&self, last_words: &str) -> Option<String> {
        match self.why.as_deref()? {
            NO_ANSWER => Some(self.no_answer(last_words)),
            why => Some(why.to_string()),
        }
    }

    fn key_refused(&self) -> String {
        format!("{} refused the key. Check this endpoint's key in Settings > Endpoints, then open the chat again.", self.host)
    }

    fn told(&mut self, event: UiEvent) -> UiEvent {
        match event {
            UiEvent::Retrying { attempt, max_retries, error } => {
                self.why = match error.as_str() {
                    NO_ANSWER => Some(error.clone()),
                    KEY_REFUSED => Some(self.key_refused()),
                    _ => None,
                };
                // A retry doesn't say why there was no answer, so neither does this: the turn's end does (see `no_answer`).
                let error = if error == NO_ANSWER { format!("No answer from {} yet", self.host) } else { self.why.clone().unwrap_or(error) };
                UiEvent::Retrying { attempt, max_retries, error }
            }
            UiEvent::TextDelta { .. } | UiEvent::Thinking { .. } | UiEvent::ToolStarted { .. } => {
                self.why = None;
                event
            }
            // Claude Code gives up with a message of its own, which it doesn't stream, then ends the turn with the same words.
            UiEvent::AssistantText { parent: None, block_id, text, at } => UiEvent::AssistantText { parent: None, block_id, text: self.instead_of(&text).unwrap_or(text), at },
            UiEvent::TurnDone { at, is_error: true, result, cost_usd, tokens, session_cost_usd, session_tokens, duration_ms, auth_hint, denied, context_window } => {
                let why = self.instead_of(result.as_deref().unwrap_or_default()).or_else(|| auth_hint.then(|| self.key_refused()));
                self.why = None;
                // Never the "isn't logged in" hint: an endpoint has a key, not a login.
                UiEvent::TurnDone { at, is_error: true, result: why.or(result), cost_usd, tokens, session_cost_usd, session_tokens, duration_ms, auth_hint: false, denied, context_window }
            }
            UiEvent::TurnDone { .. } => {
                self.why = None;
                event
            }
            event => event,
        }
    }
}

/// A gateway chat on Auto whose endpoint explicitly opted into skipping permission checks:
/// only when on Gateway, on Auto (including Cards with `auto_approve`), not a read-only thread,
/// and the endpoint has both `auto_mode` and `bypass_permissions` enabled.
pub fn bypasses_permissions(cfg: &SessionConfig) -> bool {
    cfg.provider == ProviderId::Gateway
        && !cfg.helper.role.reads_only()
        && crate::args::is_auto(cfg.mode, cfg.auto_approve)
        && cfg.endpoint.as_ref().is_some_and(|e| e.auto_mode && e.bypass_permissions)
}

/// A gateway chat whose Auto is the provider's own judge (`EndpointJudge`):
/// on Auto, on an endpoint that allows Auto, not read-only, and not bypassing permission checks.
pub fn judged_here(cfg: &SessionConfig) -> bool {
    cfg.provider == ProviderId::Gateway
        && !cfg.helper.role.reads_only()
        && crate::args::is_auto(cfg.mode, cfg.auto_approve)
        && cfg.endpoint.as_ref().is_some_and(|e| e.auto_mode && !e.bypass_permissions)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Claude Code's own words for a server that is off or a wrong key are about Anthropic's service: the user is told which
    /// computer, and where the key is, in the retry line, in the reply and at the turn's end. A turn that goes on clears it.
    #[test]
    fn an_endpoint_that_is_off_or_refuses_the_key_is_told_in_plain_words() {
        let done = |result: &str, auth_hint| UiEvent::TurnDone { at: None, is_error: true, result: Some(result.into()), cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint, denied: 0, context_window: None };
        let retry = |error: &str| UiEvent::Retrying { attempt: 1, max_retries: 5, error: error.into() };
        let said = |text: &str| UiEvent::AssistantText { parent: None, block_id: "b".into(), text: text.into(), at: None };
        let mut f = Failure::new("http://192.168.1.20:8080");

        assert!(matches!(f.told(retry(NO_ANSWER)), UiEvent::Retrying { error, .. } if error == "No answer from 192.168.1.20:8080 yet"));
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

    /// The words are Claude Code's own (2.x, run against an address with no route and a closed port).
    #[test]
    fn no_route_to_a_computer_on_the_network_names_macos_local_network_permission_and_nothing_else_does() {
        let end = |url: &str, words: &str| {
            let mut f = Failure::new(url);
            f.told(UiEvent::Retrying { attempt: 1, max_retries: 5, error: NO_ANSWER.into() });
            let UiEvent::AssistantText { text, .. } = f.told(UiEvent::AssistantText { parent: None, block_id: "b".into(), text: words.into(), at: None }) else { panic!() };
            let UiEvent::TurnDone { result, .. } = f.told(UiEvent::TurnDone { at: None, is_error: true, result: Some(words.into()), cost_usd: None, tokens: None, session_cost_usd: None, session_tokens: 0, duration_ms: None, auth_hint: false, denied: 0, context_window: None }) else { panic!() };
            assert_eq!(result.as_deref(), Some(text.as_str()));
            text
        };
        let no_route = "API Error: No internet route — check your connection or VPN (EHOSTUNREACH)";
        let told = end("http://192.168.1.20:8080", no_route);
        assert!(told.contains("192.168.1.20:8080") && told.contains("System Settings > Privacy & Security > Local Network") && told.contains("quit and reopen Lantern") && told.contains("If that computer is on"), "{told}");
        for words in ["API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)", "Request timed out."] {
            assert_eq!(end("http://192.168.1.20:8080", words), "No answer from 192.168.1.20:8080. Is that computer on and awake, and its server running?");
        }
        // A service on the internet isn't behind that permission: Claude Code's own words are right there.
        assert_eq!(end("https://api.deepseek.test/anthropic", no_route), no_route);
    }

    #[test]
    fn a_gateway_keeps_skills_and_lanterns_tools_and_loses_what_is_anthropics() {
        let c = GatewayProvider.capabilities();
        assert!(c.supports_skills && c.supports_lantern_tools && c.model_switchable && c.phone_approvals);
        assert!(!c.supports_auto_mode && !c.supports_advisor && !c.reports_cost_usd && !c.supports_effort && !c.publishes_artifacts && !c.supports_recap && !c.auto_bypasses_permissions);
        // Threads are Claude Code's own tools and prompt, which it runs as Claude does.
        assert!(c.can_lead_team);
        assert!(GatewayProvider.models().is_empty());
    }

    #[test]
    fn gateway_bypass_and_judge_follow_auto_opt_in_and_read_only_rules() {
        use crate::args::{HelperConfig, Mode, Role};
        use crate::endpoints::GatewayLaunch;
        let base = |provider: ProviderId, mode: Mode, auto_approve: bool, auto_mode: bool, bypass_permissions: bool, role: Role| SessionConfig {
            provider,
            binary: "/bin/claude".into(),
            folder: "/tmp".into(),
            mode,
            auto_approve,
            resume: None,
            model: Some("glimmer".into()),
            effort: None,
            advisor: None,
            subagent_model: None,
            plugins_off: false,
            helper: HelperConfig { exe: "/usr/bin/true".into(), socket: "/tmp/none.sock".into(), role, endpoints: vec![], providers: vec![], project_notes: None, publish_artifacts: false, coordinator: false, review_threads: false, answer_approvals: false, lean: false, simulator_mark: None },
            path_env: None,
            endpoint: (provider == ProviderId::Gateway).then(|| GatewayLaunch { id: "local".into(), url: "http://127.0.0.1:8080".into(), key: None, auto_mode, bypass_permissions, context_tokens: None, lean: false }),
            config_dir: None,
        };
        // Opted-in bypass on Auto (and Cards + auto_approve): bypasses permissions, no EndpointJudge.
        for (mode, auto_approve) in [(Mode::Auto, false), (Mode::Steps, true)] {
            let cfg = base(ProviderId::Gateway, mode, auto_approve, true, true, Role::Normal);
            assert!(bypasses_permissions(&cfg) && !judged_here(&cfg) && GatewayProvider.auto_judge(&cfg).is_none());
        }
        // Auto without bypass: EndpointJudge runs, no bypass.
        let judged = base(ProviderId::Gateway, Mode::Auto, false, true, false, Role::Normal);
        assert!(!bypasses_permissions(&judged) && judged_here(&judged) && GatewayProvider.auto_judge(&judged).is_some());
        // Ask, Cards without auto_approve, auto_mode off, read-only thread, or non-gateway: neither bypass nor judge.
        for cfg in [
            base(ProviderId::Gateway, Mode::Ask, false, true, true, Role::Normal),
            base(ProviderId::Gateway, Mode::Steps, false, true, true, Role::Normal),
            base(ProviderId::Gateway, Mode::Auto, false, false, true, Role::Normal),
            base(ProviderId::Gateway, Mode::Auto, false, true, true, Role::Worker { name: "r".into(), read_only: true }),
            base(ProviderId::Claude, Mode::Auto, false, true, true, Role::Normal),
        ] {
            assert!(!bypasses_permissions(&cfg) && !judged_here(&cfg) && GatewayProvider.auto_judge(&cfg).is_none());
        }
    }
}
