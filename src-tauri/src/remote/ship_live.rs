//! The Ship Live Activity: a release's progress on a phone's lock screen, which ends on a Publish button.
//!
//! The phone starts the card itself (it is the only one that can, with the app in front) and hands the Mac its push token with
//! Request::ShipLive; from then on the Mac pushes to it straight to Apple as the run moves, the way live_activity.rs does for chats.
//! It has its own attributes type on the phone (`ShipActivityAttributes`) and its own book here, so it never mixes with a chat's card.
//!
//! What a card says is words the Mac made (the title, the label of the step in progress, a count), never a command or what one
//! printed. Publish on the lock screen is only a link into the app, which asks for a confirm there: a push can't publish.

use super::live_activity::{valid_token, Apns, Push};
use crate::ship::rules::clean_text;
use crate::ship::run::{RunState, StepState};
use crate::ship::service::RunCard;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;

/// How long a card the phone registered is kept (ms): a release is a matter of minutes.
const KEPT_MS: u64 = 4 * 60 * 60 * 1000;
/// How long Apple keeps a card that is not pushed to before it shows it as out of date.
const STALE_AFTER_SECS: u64 = 25 * 60;
/// How long an ended card stays on the lock screen.
const DISMISS_AFTER_SECS: u64 = 10 * 60;
/// How often the cards are looked at when nothing says the release moved.
const LOOK_EVERY: Duration = Duration::from_secs(60);
/// The longest a label is on a card, in characters.
const LABEL_MAX: usize = 80;
/// How many cards a phone may have registered (one for each project it is shipping).
const PER_DEVICE_MAX: usize = 4;

struct Entry {
    token: String,
    registered_at: u64,
    /// What was last pushed (the content state, as text): nothing is pushed twice.
    last: Option<String>,
    ended: bool,
}

/// The phones' Ship cards, in memory only: a phone says its token again each time it connects.
#[derive(Default)]
pub struct ShipBook {
    entries: Mutex<HashMap<(String, String), Entry>>,
    /// Wakes the service when a phone registered a card or a release moved.
    pub changed: Notify,
}

impl ShipBook {
    /// A phone's card for the project `folder`: replaces what it said before; no token forgets it. False for a token Apple could not
    /// have made, or when the phone has too many.
    pub fn register(&self, device: &str, folder: &str, token: Option<&str>, now_ms: u64) -> bool {
        let key = (device.to_string(), folder.to_string());
        let mut entries = self.entries.lock().unwrap();
        let Some(token) = token else {
            entries.remove(&key);
            return true;
        };
        if !valid_token(token) {
            return false;
        }
        // The same card said again (a phone does, each time it connects) is the card the Mac already follows: what it knows of where
        // it stands is kept, rather than pushed all over again.
        if entries.get(&key).is_some_and(|e| e.token == token && !e.ended) {
            return true;
        }
        if !entries.contains_key(&key) && entries.keys().filter(|(d, _)| d == device).count() >= PER_DEVICE_MAX {
            return false;
        }
        entries.insert(key, Entry { token: token.to_string(), registered_at: now_ms, last: None, ended: false });
        true
    }

    pub fn forget_device(&self, device: &str) {
        self.entries.lock().unwrap().retain(|(d, _), _| d != device);
    }

    /// The token a phone registered for a project, if it is live.
    pub fn token_of(&self, device: &str, folder: &str) -> Option<String> {
        self.entries.lock().unwrap().get(&(device.to_string(), folder.to_string())).filter(|e| !e.ended).map(|e| e.token.clone())
    }
}

/// What a card shows for a run (or for none), and whether that ends it.
#[derive(Debug, Clone, PartialEq)]
pub struct Shown {
    pub state: Value,
    pub end: bool,
    /// A change of phase wakes the phone at once; the ticking along of a step does not.
    pub urgent: bool,
}

/// The card for `run`: its title and step, how far along, and (when a Mac release is built and waits) that Publish is ready.
pub fn shown(run: Option<&RunCard>, now_secs: u64) -> Shown {
    let card = |phase: &str, title: &str, step: &str, done: usize, total: usize, since: u64, publish: bool| json!({"phase": phase, "title": title, "step": step, "done": done, "total": total, "since": since, "publish": publish});
    let Some(r) = run else {
        return Shown { state: card("ended", "Release", "", 0, 0, now_secs, false), end: true, urgent: true };
    };
    let version = r.version.as_deref().map(|v| clean_text(v, 40));
    let mac = || format!("Mac {}", version.as_deref().unwrap_or("release"));
    let phone = || r.build.map_or("TestFlight".to_string(), |b| format!("TestFlight {b}"));
    let of = match (r.action, r.which) {
        ("ship", Some("both")) => format!("{} + {}", mac(), phone()),
        ("ship", Some("mac")) => mac(),
        ("ship", Some("phone")) => phone(),
        ("publish", _) => mac(),
        _ => "Release".to_string(),
    };
    let steps = &r.view.steps;
    let step = steps
        .iter()
        .find(|s| s.state == StepState::Running)
        .or_else(|| steps.iter().find(|s| s.state == StepState::Failed))
        .or_else(|| steps.iter().rev().find(|s| s.state == StepState::Done))
        .map(|s| clean_text(&s.label, LABEL_MAX))
        .unwrap_or_default();
    let done = steps.iter().filter(|s| s.state == StepState::Done).count();
    let total = steps.len();
    let doing = match r.action {
        "ship" => "Shipping",
        "publish" => "Publishing",
        "install" => "Installing",
        "rollback" => "Rolling back",
        _ => "Releasing",
    };
    let title = format!("{doing} {of}");
    let make = |phase: &str, title: &str, publish: bool, end: bool, urgent: bool| Shown { state: card(phase, title, &step, done, total, r.started, publish), end, urgent };
    match r.view.state {
        RunState::Running => make("running", &title, false, false, false),
        RunState::Failed => make("failed", &title, false, true, true),
        RunState::Stopped => make("stopped", &title, false, true, true),
        RunState::Done => match (r.action, r.which) {
            // A Mac release that is built and shipped waits for its publish: the card stays, with the link into the app that asks.
            ("ship", Some("both" | "mac")) => make("ready", &format!("{} is ready to publish", mac()), true, false, true),
            ("publish", _) => make("published", &format!("Published {}", mac()), false, true, true),
            _ => make("done", &title, false, true, true),
        },
    }
}

pub type RunOf = Arc<dyn Fn(&str) -> Option<RunCard> + Send + Sync>;

/// Keeps the phones' Ship cards right with the releases.
pub struct ShipLive {
    book: Arc<ShipBook>,
    apns: Arc<dyn Apns>,
    run_of: RunOf,
    now_ms: fn() -> u64,
}

impl ShipLive {
    pub fn new(book: Arc<ShipBook>, apns: Arc<dyn Apns>, run_of: RunOf) -> Arc<Self> {
        Self::with_clock(book, apns, run_of, super::now_ms)
    }

    fn with_clock(book: Arc<ShipBook>, apns: Arc<dyn Apns>, run_of: RunOf, now_ms: fn() -> u64) -> Arc<Self> {
        Arc::new(Self { book, apns, run_of, now_ms })
    }

    /// Follows the book until the task is stopped (Remote control turned off).
    pub async fn run(self: Arc<Self>) {
        let mut look = tokio::time::interval(LOOK_EVERY);
        loop {
            tokio::select! {
                _ = look.tick() => {}
                _ = self.book.changed.notified() => {}
            }
            self.push_all().await;
        }
    }

    /// Pushes to each card whose state moved since it was last pushed.
    pub async fn push_all(&self) {
        let now = (self.now_ms)();
        let live: Vec<((String, String), String, Option<String>)> = {
            let mut entries = self.book.entries.lock().unwrap();
            entries.retain(|_, e| now.saturating_sub(e.registered_at) <= KEPT_MS);
            entries.iter().filter(|(_, e)| !e.ended).map(|(k, e)| (k.clone(), e.token.clone(), e.last.clone())).collect()
        };
        for (key, token, last) in live {
            let shown = shown((self.run_of)(&key.1).as_ref(), now / 1000);
            let text = shown.state.to_string();
            if last.as_deref() == Some(text.as_str()) {
                continue;
            }
            let moved = last.as_deref().and_then(|l| serde_json::from_str::<Value>(l).ok()).is_none_or(|l| l["phase"] != shown.state["phase"]);
            let (event, priority) = if shown.end { ("end", 10) } else { ("update", if shown.urgent || moved { 10 } else { 5 }) };
            let mut aps = json!({"timestamp": now / 1000, "event": event, "content-state": shown.state});
            if shown.end {
                aps["dismissal-date"] = json!(now / 1000 + DISMISS_AFTER_SECS);
            } else {
                aps["stale-date"] = json!(now / 1000 + STALE_AFTER_SECS);
            }
            let reply = self.apns.send(&token, &Push { event, priority, body: json!({"aps": aps}) }).await;
            let mut entries = self.book.entries.lock().unwrap();
            match reply {
                Ok(r) if r.ok() => {
                    if let Some(e) = entries.get_mut(&key) {
                        e.last = Some(text);
                        e.ended = shown.end;
                    }
                }
                // The card is gone (the person swiped it away): nothing more is sent to it.
                Ok(r) if r.gone() => {
                    entries.remove(&key);
                }
                // Not reached, or Apple was busy: looked at again next time.
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote::live_activity::tests::{Outbox, TOKEN};
    use crate::remote::live_activity::Reply;
    use crate::ship::run::{RunView, StepView};

    const NOW: u64 = 2_000_000_000_000;

    fn clock() -> u64 {
        NOW
    }

    fn step(label: &str, state: StepState) -> StepView {
        StepView { id: label.into(), label: label.into(), state, tail: vec!["rm -rf / (a line a script printed)".into()], secs: 3, error: None }
    }

    fn run(action: &'static str, which: Option<&'static str>, state: RunState, steps: Vec<StepView>) -> RunCard {
        RunCard { action, which, version: Some("0.1.191".into()), build: Some(143), started: 1_999_999_000, view: RunView { state, steps, error: None } }
    }

    fn going() -> RunCard {
        run("ship", Some("both"), RunState::Running, vec![step("Mac 0.1.191 drafted", StepState::Done), step("Build 143 uploaded", StepState::Running), step("Build 143 tagged", StepState::Waiting)])
    }

    struct Rig {
        live: Arc<ShipLive>,
        book: Arc<ShipBook>,
        outbox: Arc<Outbox>,
        now: Arc<Mutex<Option<RunCard>>>,
    }

    fn rig() -> Rig {
        let book = Arc::new(ShipBook::default());
        let outbox = Arc::new(Outbox::default());
        let now: Arc<Mutex<Option<RunCard>>> = Arc::default();
        let seen = now.clone();
        let live = ShipLive::with_clock(book.clone(), outbox.clone(), Arc::new(move |folder| if folder == "/p" { seen.lock().unwrap().clone() } else { None }), clock);
        assert!(book.register("phone", "/p", Some(TOKEN), NOW));
        Rig { live, book, outbox, now }
    }

    fn pushes(r: &Rig) -> Vec<Push> {
        r.outbox.sent.lock().unwrap().iter().map(|(_, p)| p.clone()).collect()
    }

    #[test]
    fn a_card_is_registered_only_with_a_token_apple_could_have_made_and_forgotten_with_none() {
        let book = ShipBook::default();
        for bad in ["", "abc", "not hex not hex not hex not hex not hex!!", &"a".repeat(201)] {
            assert!(!book.register("d", "/p", Some(bad), NOW), "{bad:?}");
        }
        assert!(book.token_of("d", "/p").is_none());
        assert!(book.register("d", "/p", Some(TOKEN), NOW));
        assert_eq!(book.token_of("d", "/p").as_deref(), Some(TOKEN));
        assert!(book.register("d", "/p", None, NOW));
        assert!(book.token_of("d", "/p").is_none());
        // One phone can't fill the book.
        for i in 0..PER_DEVICE_MAX {
            assert!(book.register("d", &format!("/p{i}"), Some(TOKEN), NOW));
        }
        assert!(!book.register("d", "/one-more", Some(TOKEN), NOW));
        // Saying the same project again is not one more.
        assert!(book.register("d", "/p0", Some(TOKEN), NOW));
    }

    #[test]
    fn a_running_release_shows_its_title_the_step_in_progress_and_how_far_along_it_is() {
        let s = shown(Some(&going()), NOW / 1000);
        assert!(!s.end);
        assert_eq!(s.state["phase"], "running");
        assert_eq!(s.state["title"], "Shipping Mac 0.1.191 + TestFlight 143");
        assert_eq!(s.state["step"], "Build 143 uploaded");
        assert_eq!((s.state["done"].as_u64(), s.state["total"].as_u64()), (Some(1), Some(3)));
        assert_eq!(s.state["publish"], false);
        assert_eq!(s.state["since"], 1_999_999_000u64);
    }

    #[test]
    fn a_card_never_carries_what_a_step_printed_or_a_command() {
        let s = shown(Some(&going()), NOW / 1000).state.to_string();
        assert!(!s.contains("rm -rf"), "{s}");
        assert!(!s.contains("scripts/release"), "{s}");
    }

    #[test]
    fn a_mac_release_that_is_shipped_waits_for_publish_and_a_phone_only_one_is_simply_done() {
        let done = run("ship", Some("both"), RunState::Done, vec![step("a", StepState::Done), step("b", StepState::Done)]);
        let s = shown(Some(&done), NOW / 1000);
        assert!(!s.end, "the card stays, with its Publish");
        assert_eq!((s.state["phase"].as_str(), s.state["publish"].as_bool()), (Some("ready"), Some(true)));
        assert!(s.urgent);
        let mac = run("ship", Some("mac"), RunState::Done, vec![step("a", StepState::Done)]);
        assert_eq!(shown(Some(&mac), NOW / 1000).state["phase"], "ready");
        let phone = run("ship", Some("phone"), RunState::Done, vec![step("a", StepState::Done)]);
        let s = shown(Some(&phone), NOW / 1000);
        assert!((s.end, s.state["phase"].as_str(), s.state["publish"].as_bool()) == (true, Some("done"), Some(false)));
    }

    #[test]
    fn a_publish_that_is_done_ends_the_card_as_published() {
        let done = run("publish", None, RunState::Done, vec![step("Publish 0.1.191", StepState::Done)]);
        let s = shown(Some(&done), NOW / 1000);
        assert_eq!((s.end, s.state["phase"].as_str(), s.state["publish"].as_bool()), (true, Some("published"), Some(false)));
        assert_eq!(s.state["title"], "Published Mac 0.1.191");
    }

    #[test]
    fn a_failed_or_stopped_release_ends_the_card_and_says_which_step() {
        let mut failed = going();
        failed.view.state = RunState::Failed;
        failed.view.steps[1].state = StepState::Failed;
        let s = shown(Some(&failed), NOW / 1000);
        assert_eq!((s.end, s.state["phase"].as_str(), s.state["step"].as_str()), (true, Some("failed"), Some("Build 143 uploaded")));
        let mut stopped = going();
        stopped.view.state = RunState::Stopped;
        let s = shown(Some(&stopped), NOW / 1000);
        assert_eq!((s.end, s.state["phase"].as_str()), (true, Some("stopped")));
    }

    #[test]
    fn a_release_that_is_gone_ends_the_card() {
        let s = shown(None, NOW / 1000);
        assert!(s.end);
        assert_eq!(s.state["phase"], "ended");
    }

    #[test]
    fn a_label_a_script_could_write_is_cut_to_one_short_clean_line() {
        let mut c = going();
        c.view.steps[1].label = format!("Up\u{1b}[31mload\nx {}", "y".repeat(300));
        let step = shown(Some(&c), NOW / 1000).state["step"].as_str().unwrap().to_string();
        assert!(step.chars().count() <= LABEL_MAX && !step.contains(['\u{1b}', '\n']), "{step:?}");
    }

    #[tokio::test]
    async fn the_phone_is_pushed_to_when_the_release_moves_and_not_when_it_has_not() {
        let r = rig();
        *r.now.lock().unwrap() = Some(going());
        r.live.push_all().await;
        r.live.push_all().await;
        assert_eq!(pushes(&r).len(), 1, "the same state is not pushed twice");
        let sent = r.outbox.sent.lock().unwrap().clone();
        assert_eq!(sent[0].0, TOKEN);
        assert_eq!(sent[0].1.event, "update");
        assert_eq!(sent[0].1.body["aps"]["content-state"]["phase"], "running");
        drop(sent);
        let mut next = going();
        next.view.steps[1].state = StepState::Done;
        next.view.steps[2].state = StepState::Running;
        *r.now.lock().unwrap() = Some(next);
        r.live.push_all().await;
        let all = pushes(&r);
        assert_eq!(all.len(), 2);
        assert_eq!(all[1].priority, 5, "a step moving along does not wake the phone");
    }

    #[tokio::test]
    async fn the_end_of_a_run_wakes_the_phone_and_a_card_that_ended_is_pushed_to_no_more() {
        let r = rig();
        let mut done = going();
        done.view.state = RunState::Failed;
        *r.now.lock().unwrap() = Some(done);
        r.live.push_all().await;
        let all = pushes(&r);
        assert_eq!((all[0].event, all[0].priority), ("end", 10));
        assert!(all[0].body["aps"]["dismissal-date"].as_u64().unwrap() > NOW / 1000);
        r.live.push_all().await;
        assert_eq!(pushes(&r).len(), 1);
        assert!(r.book.token_of("phone", "/p").is_none(), "an ended card is let go of");
    }

    #[tokio::test]
    async fn a_ship_that_is_ready_to_publish_is_an_update_that_wakes_the_phone_and_stays() {
        let r = rig();
        *r.now.lock().unwrap() = Some(run("ship", Some("both"), RunState::Done, vec![step("a", StepState::Done)]));
        r.live.push_all().await;
        let all = pushes(&r);
        assert_eq!((all[0].event, all[0].priority), ("update", 10));
        assert_eq!(all[0].body["aps"]["content-state"]["publish"], true);
        assert!(r.book.token_of("phone", "/p").is_some());
        // Publishing then ends it.
        *r.now.lock().unwrap() = Some(run("publish", None, RunState::Done, vec![step("Publish", StepState::Done)]));
        r.live.push_all().await;
        assert_eq!(pushes(&r)[1].event, "end");
    }

    #[tokio::test]
    async fn apple_saying_the_card_is_gone_lets_it_go_and_another_project_is_not_touched() {
        let r = rig();
        assert!(r.book.register("phone", "/other", Some(TOKEN), NOW));
        *r.outbox.answer.lock().unwrap() = Some(Ok(Reply { status: 410, reason: None }));
        *r.now.lock().unwrap() = Some(going());
        r.live.push_all().await;
        assert!(r.book.token_of("phone", "/p").is_none());
        // "/other" has no release: its card ends, it isn't shown /p's run.
        let sent = r.outbox.sent.lock().unwrap().clone();
        assert!(sent.iter().all(|(_, p)| p.body["aps"]["content-state"]["phase"] != "running" || sent.len() == 2));
    }

    #[tokio::test]
    async fn a_card_older_than_a_release_could_be_is_dropped_without_a_push() {
        let r = rig();
        let book = Arc::new(ShipBook::default());
        assert!(book.register("phone", "/p", Some(TOKEN), NOW - KEPT_MS - 1));
        let live = ShipLive::with_clock(book.clone(), r.outbox.clone(), Arc::new(|_| Some(going())), clock);
        live.push_all().await;
        assert!(pushes(&r).is_empty());
        assert!(book.token_of("phone", "/p").is_none());
    }
}
