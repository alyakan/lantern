//! What a phone is shown of a project's release (see ship/service.rs `Card` for the Mac's own card), and the few things it may ask.
//!
//! A phone gets less than the Mac's window does, on purpose: no commit ids, no output beyond one line, no install and no roll back
//! (those quit or replace this app, so they stay at the Mac), and it can never trust a recipe. What it may start is a ship or a
//! publish, by the token of the offer it was shown. Every text here came from the repository or a script, so it is cleaned before
//! it is sent and the phone shows it as plain words.

use super::protocol::{RemoteShip, RemoteShipChange, RemoteShipOffer, RemoteShipRun, RemoteShipRunStep, RemoteShipStep};
use crate::ship::rules::clean_text;
use crate::ship::run::{RunState, StepState};
use crate::ship::service::{Card, Proposal, RunCard};
use crate::ship::status::DraftState;

/// How many changes, problems and steps a phone is sent.
const CHANGES_MAX: usize = 30;
const PROBLEMS_MAX: usize = 5;
const TITLE_MAX: usize = 120;
const LINE_MAX: usize = 160;
const COMMAND_MAX: usize = 2000;

/// The actions a phone may start. An install or a roll back is not among them.
pub fn phone_may(action: &str) -> bool {
    matches!(action, "ship" | "publish")
}

/// Whether `token` is shaped like the Mac's (a SHA-256 in hex): anything else is refused before it reaches the Mac.
pub fn token_ok(token: &str) -> bool {
    token.len() == 64 && token.chars().all(|c| c.is_ascii_hexdigit())
}

/// How long a confirm's code is good for.
pub const NONCE_TTL_MS: u64 = 2 * 60 * 1000;

struct Entry {
    nonce: String,
    folder: String,
    token: String,
    at: u64,
}

/// The one-time codes behind a phone's start. The phone asks for one right after its Face ID (Request::ShipPrepare), for one offer of
/// one project; the start must carry it. A code is for one phone, one project and one offer token, lasts two minutes, and is used up
/// by the first start that names it (right or wrong), so a start can't be replayed and a token read from the card (which anyone who
/// can read the card sees) is not enough to start anything.
///
/// What it is not: proof of Face ID. The Mac can't see the phone's Face ID, so a paired phone that asks for the code itself gets one.
/// It stops replay, a stale start and a start with no confirm in front of it; it does not stop a paired phone that has been taken over.
#[derive(Default)]
pub struct Nonces {
    by_device: std::sync::Mutex<std::collections::HashMap<String, Entry>>,
}

impl Nonces {
    /// A new code for `device`'s next start of the offer `token` of `folder`, replacing any it had.
    pub fn issue(&self, device: &str, folder: &str, token: &str, now_ms: u64) -> Result<String, String> {
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|e| format!("The Mac couldn't make a confirm code: {e}"))?;
        let nonce: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let mut all = self.by_device.lock().unwrap();
        all.retain(|_, e| now_ms.saturating_sub(e.at) <= NONCE_TTL_MS);
        all.insert(device.to_string(), Entry { nonce: nonce.clone(), folder: folder.to_string(), token: token.to_string(), at: now_ms });
        Ok(nonce)
    }

    /// Uses `device`'s code up. True only when it is the one issued, for this folder and this token, and not older than two minutes.
    pub fn take(&self, device: &str, folder: &str, token: &str, nonce: &str, now_ms: u64) -> bool {
        let Some(e) = self.by_device.lock().unwrap().remove(device) else { return false };
        now_ms >= e.at && now_ms - e.at <= NONCE_TTL_MS && e.nonce.len() == nonce.len() && e.nonce == nonce && e.folder == folder && e.token == token
    }
}

fn offer(p: &Proposal) -> RemoteShipOffer {
    RemoteShipOffer {
        action: p.action.to_string(),
        which: p.which.map(str::to_string),
        token: p.token.clone(),
        version: p.version.as_deref().map(|v| clean_text(v, 40)),
        build: p.build,
        // The command as it would run, so what is confirmed is what runs: only control characters are taken out of it.
        steps: p.steps.iter().map(|s| RemoteShipStep { label: clean_text(&s.label, TITLE_MAX), command: s.command.chars().filter(|c| !c.is_control()).take(COMMAND_MAX).collect() }).collect(),
    }
}

fn step_word(s: StepState) -> &'static str {
    match s {
        StepState::Waiting => "waiting",
        StepState::Running => "running",
        StepState::Done => "done",
        StepState::Failed => "failed",
        StepState::Skipped => "skipped",
    }
}

fn run_word(s: &RunState) -> &'static str {
    match s {
        RunState::Running => "running",
        RunState::Done => "done",
        RunState::Failed => "failed",
        RunState::Stopped => "stopped",
    }
}

fn run(r: &RunCard) -> RemoteShipRun {
    // The last line of the step in progress, or of the one that failed: one line, already cleaned of anything secret-looking on the
    // way in (see ship/run.rs), and cut again here.
    let line = r
        .view
        .steps
        .iter()
        .find(|s| s.state == StepState::Running)
        .or_else(|| r.view.steps.iter().find(|s| s.state == StepState::Failed))
        .and_then(|s| s.tail.last())
        .map(|l| clean_text(l, LINE_MAX))
        .filter(|l| !l.is_empty());
    RemoteShipRun {
        action: r.action.to_string(),
        which: r.which.map(str::to_string),
        version: r.version.as_deref().map(|v| clean_text(v, 40)),
        build: r.build,
        started: r.started,
        state: run_word(&r.view.state).to_string(),
        error: r.view.error.as_deref().map(|e| clean_text(e, LINE_MAX)),
        steps: r.view.steps.iter().map(|s| RemoteShipRunStep { label: clean_text(&s.label, TITLE_MAX), state: step_word(s.state).to_string(), secs: s.secs, error: s.error.as_deref().map(|e| clean_text(e, LINE_MAX)) }).collect(),
        line,
    }
}

fn needs_word(mac: bool, phone: bool) -> &'static str {
    match (mac, phone) {
        (true, true) => "both",
        (true, false) => "mac",
        (false, true) => "phone",
        (false, false) => "none",
    }
}

fn draft_word(s: DraftState) -> &'static str {
    match s {
        DraftState::None => "none",
        DraftState::Building => "building",
        DraftState::Ready => "ready",
        DraftState::Failed => "failed",
    }
}

/// The card of the project `folder`, for a phone.
pub fn project(folder: &str, card: &Card) -> RemoteShip {
    let going = card.run.as_ref().is_some_and(|r| r.view.state == RunState::Running);
    let trusted = card.recipe.as_ref().is_some_and(|r| r.trusted);
    let state = match (&card.recipe, trusted, &card.run) {
        (None, _, _) => "none",
        (Some(_), false, _) => "untrusted",
        (Some(_), true, Some(_)) if going => "running",
        (Some(_), true, Some(_)) => "finished",
        (Some(_), true, None) => "ready",
    };
    let note = match state {
        "none" => Some(clean_text(card.recipe_error.as_deref().unwrap_or("This project has no release recipe."), LINE_MAX)),
        "untrusted" => Some("Trust this project's release recipe on your Mac first.".to_string()),
        _ => None,
    };
    let status = card.status.as_ref();
    let (mac, phone) = status.map_or((false, false), |s| (s.needs.mac, s.needs.phone));
    // Nothing is offered while a run goes or another release holds the lock, or for a recipe that is not trusted: the Mac's own card
    // offers none then either, and a phone's tap would only be refused. An install and a roll back are never offered.
    let may_offer = trusted && !going && card.busy.is_none();
    let offers: Vec<RemoteShipOffer> = if may_offer { card.ship.iter().map(offer).chain(card.publish.iter().map(offer)).collect() } else { vec![] };
    RemoteShip {
        folder: folder.to_string(),
        state: state.to_string(),
        title: clean_text(card.recipe.as_ref().map(|r| r.title.as_str()).or(status.map(|s| s.title.as_str())).unwrap_or("Release"), TITLE_MAX),
        next_version: status.and_then(|s| s.next_version.as_deref()).map(|v| clean_text(v, 40)),
        next_build: status.and_then(|s| s.next_build),
        published: status.and_then(|s| s.published.as_deref()).map(|v| clean_text(v, 40)),
        installed: clean_text(&card.installed.version, 40),
        installed_dev: card.installed.dev,
        needs: needs_word(mac, phone).to_string(),
        draft: status.map_or("none", |s| draft_word(s.draft.state)).to_string(),
        draft_note: status.map(|s| clean_text(&s.draft.note, 200)).unwrap_or_default(),
        changes: status.map_or_else(Vec::new, |s| s.changes.iter().take(CHANGES_MAX).map(|c| RemoteShipChange { kind: if matches!(c.kind.as_str(), "fix" | "perf" | "revert" | "change") { c.kind.clone() } else { "feat".into() }, title: clean_text(&c.title, TITLE_MAX), mac: c.needs.mac, phone: c.needs.phone }).collect()),
        more_changes: status.is_some_and(|s| s.more_changes || s.changes.len() > CHANGES_MAX),
        problems: status.map_or_else(Vec::new, |s| s.problems.iter().take(PROBLEMS_MAX).map(|p| clean_text(p, LINE_MAX)).collect()),
        busy: card.busy.as_deref().map(|b| clean_text(b, LINE_MAX)),
        note,
        recommended: card.recommended.map(str::to_string),
        offers,
        run: card.run.as_ref().map(run),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_code_is_for_one_phone_one_offer_and_two_minutes_and_is_used_up_by_the_first_try() {
        let n = Nonces::default();
        let t0 = 5_000_000u64;
        let fresh = || n.issue("a", "/app", "tok", t0).unwrap();
        // Another phone, folder or token can't use it.
        for (device, folder, token) in [("b", "/app", "tok"), ("a", "/other", "tok"), ("a", "/app", "other")] {
            let c = fresh();
            assert!(!n.take(device, folder, token, &c, t0 + 1), "{device} {folder} {token}");
            if device != "b" {
                assert!(!n.take("a", "/app", "tok", &c, t0 + 2), "a wrong try uses the code up");
            } else {
                assert!(n.take("a", "/app", "tok", &c, t0 + 2), "another phone's try doesn't touch it");
            }
        }
        // Once.
        let c = fresh();
        assert!(n.take("a", "/app", "tok", &c, t0 + 1_000));
        assert!(!n.take("a", "/app", "tok", &c, t0 + 1_001));
        // Two minutes, and not from the future.
        let c = fresh();
        assert!(!n.take("a", "/app", "tok", &c, t0 + NONCE_TTL_MS + 1), "late");
        let c = fresh();
        assert!(n.take("a", "/app", "tok", &c, t0 + NONCE_TTL_MS), "just in time");
        let c = fresh();
        assert!(!n.take("a", "/app", "tok", &c, t0 - 1), "a clock that went back is not trusted");
        // Never twice the same, and an old one of another phone is swept away when a new one is made.
        assert_ne!(fresh(), fresh());
        n.issue("old", "/app", "tok", t0).unwrap();
        n.issue("new", "/app", "tok", t0 + NONCE_TTL_MS + 10).unwrap();
        assert_eq!(n.by_device.lock().unwrap().len(), 1);
    }

    use super::*;
    use crate::ship::rules::{Change, Needs};
    use crate::ship::run::{RunView, StepView};
    use crate::ship::service::{Installed, RecipeCard};
    use crate::ship::status::{Draft, Status};

    fn proposal(action: &'static str, which: Option<&'static str>) -> Proposal {
        Proposal {
            action,
            which,
            token: "a".repeat(64),
            version: Some("0.1.191".into()),
            build: Some(143),
            steps: vec![crate::ship::service::ProposedStep { label: "Upload".into(), command: "bash scripts/release/testflight.sh 143".into() }],
        }
    }

    fn status() -> Status {
        Status {
            title: "Lantern".into(),
            head: Some("deadbeefdeadbeefdeadbeefdeadbeefdeadbeef".into()),
            last_version: Some("0.1.190".into()),
            published: Some("0.1.190".into()),
            previous: Some("0.1.189".into()),
            next_version: Some("0.1.191".into()),
            next_build: Some(143),
            build_from_tags: false,
            changes: vec![Change { sha: "cafebabecafebabecafebabecafebabecafebabe".into(), kind: "feat".into(), title: "A thing".into(), needs: Needs { mac: true, phone: true } }],
            more_changes: false,
            needs: Needs { mac: true, phone: true },
            draft: Draft { state: DraftState::Ready, version: Some("0.1.191".into()), url: Some("https://github.com/o/r/actions/runs/1".into()), note: "Draft 0.1.191 is built".into() },
            problems: vec![],
        }
    }

    fn card() -> Card {
        Card {
            recipe: Some(RecipeCard { title: "Lantern".into(), hash: "h".into(), trusted: true, commands: vec![] }),
            recipe_error: None,
            status: Some(status()),
            installed: Installed { version: "0.1.189".into(), dev: false },
            busy: None,
            run: None,
            ship: vec![proposal("ship", Some("both")), proposal("ship", Some("mac")), proposal("ship", Some("phone"))],
            recommended: Some("both"),
            publish: Some(proposal("publish", None)),
            install: Some(Proposal { token: "b".repeat(64), ..proposal("install", None) }),
            rollback: Some(Proposal { token: "c".repeat(64), ..proposal("rollback", None) }),
        }
    }

    fn running() -> RunCard {
        RunCard {
            action: "ship",
            which: Some("both"),
            version: Some("0.1.191".into()),
            build: Some(143),
            started: 1_000,
            view: RunView {
                state: RunState::Running,
                steps: vec![
                    StepView { id: "draft".into(), label: "Mac 0.1.191 drafted".into(), state: StepState::Done, tail: vec!["ok".into()], secs: 11, error: None },
                    StepView { id: "upload".into(), label: "Build 143 uploaded".into(), state: StepState::Running, tail: vec!["Uploading…".into(), "53%".into()], secs: 6, error: None },
                    StepView { id: "process".into(), label: "Apple has processed it".into(), state: StepState::Waiting, tail: vec![], secs: 0, error: None },
                ],
                error: None,
            },
        }
    }

    #[test]
    fn a_phone_may_start_a_ship_or_a_publish_and_nothing_else() {
        assert!(phone_may("ship") && phone_may("publish"));
        for no in ["install", "rollback", "", "Ship", "ship ", "trust", "stop"] {
            assert!(!phone_may(no), "{no:?}");
        }
    }

    #[test]
    fn a_token_is_a_whole_sha_256_in_hex() {
        assert!(token_ok(&"a".repeat(64)) && token_ok(&"0123456789abcdefABCDEF".repeat(3)[..64]));
        for no in ["", "abc", &"a".repeat(63), &"a".repeat(65), &"g".repeat(64), &format!("{}\n", "a".repeat(63))] {
            assert!(!token_ok(no), "{no:?}");
        }
    }

    #[test]
    fn a_phone_is_offered_the_ships_and_the_publish_but_never_the_install_or_the_roll_back() {
        let shown = project("/p", &card());
        let offered: Vec<(&str, Option<&str>)> = shown.offers.iter().map(|o| (o.action.as_str(), o.which.as_deref())).collect();
        assert_eq!(offered, vec![("ship", Some("both")), ("ship", Some("mac")), ("ship", Some("phone")), ("publish", None)]);
        assert_eq!(shown.offers[0].token, "a".repeat(64));
        assert_eq!(shown.offers[0].steps[0].command, "bash scripts/release/testflight.sh 143", "the whole command, as it would run");
        let json = serde_json::to_string(&shown).unwrap();
        assert!(!json.contains(&"b".repeat(64)) && !json.contains(&"c".repeat(64)), "an install's or a roll back's token reached the phone");
    }

    #[test]
    fn nothing_can_be_started_while_a_run_goes_or_another_release_holds_the_lock() {
        let mut going = card();
        going.run = Some(running());
        let shown = project("/p", &going);
        assert_eq!((shown.state.as_str(), shown.offers.len()), ("running", 0));
        let mut locked = card();
        locked.busy = Some("A release is already running in this project".into());
        let shown = project("/p", &locked);
        assert_eq!(shown.offers.len(), 0);
        assert_eq!(shown.busy.as_deref(), Some("A release is already running in this project"));
        assert_eq!(shown.state, "ready");
    }

    #[test]
    fn a_recipe_that_is_not_trusted_or_missing_or_broken_says_so_and_offers_nothing() {
        let mut untrusted = card();
        untrusted.recipe.as_mut().unwrap().trusted = false;
        untrusted.ship.clear();
        untrusted.publish = None;
        let shown = project("/p", &untrusted);
        assert_eq!(shown.state, "untrusted");
        assert!(shown.note.as_deref().unwrap().contains("on your Mac"), "{:?}", shown.note);
        assert!(shown.offers.is_empty());
        let mut none = card();
        none.recipe = None;
        none.status = None;
        none.ship.clear();
        assert_eq!(project("/p", &none).state, "none");
        let mut broken = card();
        broken.recipe = None;
        broken.status = None;
        broken.recipe_error = Some("ship.json: a step has no program".into());
        let shown = project("/p", &broken);
        assert_eq!((shown.state.as_str(), shown.note.as_deref()), ("none", Some("ship.json: a step has no program")));
    }

    #[test]
    fn what_the_phone_reads_has_no_commit_ids_and_its_texts_are_clean_and_short() {
        let mut c = card();
        {
            let s = c.status.as_mut().unwrap();
            s.changes = (0..40).map(|i| Change { sha: "cafebabecafebabecafebabecafebabecafebabe".into(), kind: "fix".into(), title: format!("T{i}\u{1b}[31m \u{202e}evil {}", "x".repeat(400)), needs: Needs { mac: true, phone: false } }).collect();
            s.problems = (0..9).map(|i| format!("problem {i}\nsecond line")).collect();
            s.draft.note = "y".repeat(900);
        }
        let shown = project("/p", &c);
        assert_eq!(shown.changes.len(), CHANGES_MAX);
        assert!(shown.changes.iter().all(|c| c.title.chars().count() <= TITLE_MAX && !c.title.contains(['\u{1b}', '\u{202e}'])));
        assert_eq!(shown.problems.len(), PROBLEMS_MAX);
        assert!(shown.problems.iter().all(|p| !p.contains('\n')));
        assert!(shown.draft_note.chars().count() <= 200);
        let json = serde_json::to_string(&shown).unwrap();
        assert!(!json.contains("cafebabe") && !json.contains("deadbeef"), "a commit id reached the phone");
        assert!(!json.contains("https://"), "a link did not need to");
    }

    #[test]
    fn a_run_is_its_steps_and_the_last_line_of_the_one_in_progress() {
        let mut c = card();
        c.run = Some(running());
        let shown = project("/p", &c);
        let run = shown.run.unwrap();
        assert_eq!((run.action.as_str(), run.which.as_deref(), run.state.as_str(), run.started), ("ship", Some("both"), "running", 1_000));
        assert_eq!(run.steps.iter().map(|s| s.state.as_str()).collect::<Vec<_>>(), vec!["done", "running", "waiting"]);
        assert_eq!(run.line.as_deref(), Some("53%"));
        assert_eq!((run.version.as_deref(), run.build), (Some("0.1.191"), Some(143)));
    }

    #[test]
    fn a_failed_step_says_why_and_a_finished_run_is_finished() {
        let mut c = card();
        let mut r = running();
        r.view.state = RunState::Failed;
        r.view.steps[1].state = StepState::Failed;
        r.view.steps[1].error = Some("fastlane exited with 1".into());
        r.view.steps[2].state = StepState::Skipped;
        c.run = Some(r);
        let shown = project("/p", &c);
        assert_eq!(shown.state, "finished");
        let run = shown.run.unwrap();
        assert_eq!(run.state, "failed");
        assert_eq!(run.steps[1].error.as_deref(), Some("fastlane exited with 1"));
        assert_eq!(run.steps[2].state, "skipped");
    }

    #[test]
    fn the_numbers_the_draft_and_what_it_needs_are_words() {
        let shown = project("/p", &card());
        assert_eq!((shown.needs.as_str(), shown.draft.as_str(), shown.next_version.as_deref(), shown.next_build), ("both", "ready", Some("0.1.191"), Some(143)));
        assert_eq!((shown.installed.as_str(), shown.installed_dev, shown.published.as_deref(), shown.recommended.as_deref()), ("0.1.189", false, Some("0.1.190"), Some("both")));
        assert_eq!(shown.changes, vec![RemoteShipChange { kind: "feat".into(), title: "A thing".into(), mac: true, phone: true }]);
        let mut mac = card();
        mac.status.as_mut().unwrap().needs = Needs { mac: true, phone: false };
        mac.status.as_mut().unwrap().draft.state = DraftState::Failed;
        let shown = project("/p", &mac);
        assert_eq!((shown.needs.as_str(), shown.draft.as_str()), ("mac", "failed"));
        mac.status.as_mut().unwrap().needs = Needs { mac: false, phone: true };
        assert_eq!(project("/p", &mac).needs, "phone");
        mac.status.as_mut().unwrap().needs = Needs::default();
        assert_eq!(project("/p", &mac).needs, "none");
    }
}
