//! "Shape it live": the cards that let the user shape an app with their hands. `show_variations` shows 2 to 4 pictures of the
//! same screen, and the user picks one, mixes, or says none of them, and may tap a spot on a picture. This file is what both
//! of the tool's sides share: what a call may ask (`VariationsArgs`), what an answer may be (`VariationsAnswer`) and what the
//! model reads back. The text is the model's and the user's own words, quoted, so one can't pose as the other.

use crate::tweaks::ViewHit;
use serde::{Deserialize, Serialize};
use crate::permission::helper::hides_text;
use serde_json::{json, Value};

/// The tool (on Lantern's MCP server) that shows variations, and the name the app shows its card by (never a real tool, like
/// `Approval`, so no rule and no Auto can answer it).
pub const VARIATIONS_TOOL: &str = "show_variations";
pub const VARIATIONS: &str = "Variations";
/// The tool that shows knobs for a running app's tweaks, and its card's name.
pub const KNOBS_TOOL: &str = "show_knobs";
pub const KNOBS: &str = "Knobs";
/// The cards only the user can answer, with what they say: these never take a plain Allow.
pub const CARDS: &[&str] = &[VARIATIONS, KNOBS];

pub const VARIATIONS_MIN: usize = 2;
pub const VARIATIONS_MAX: usize = 4;
pub const TITLE_MAX: usize = 120;
pub const LABEL_MAX: usize = 40;
pub const NOTE_MAX: usize = 300;
pub const PATH_MAX: usize = 1024;
/// The longest note the user's answer may carry.
pub const ANSWER_NOTE_MAX: usize = 2000;

/// One version of the screen, as the model describes it.
#[derive(Debug, Clone, PartialEq)]
pub struct VariationArg {
    pub label: String,
    pub image_path: String,
    pub note: Option<String>,
}

/// The running app that shows one of the versions right now (it uses LanternTweaks), so a tap on that version's picture can be
/// named: the view under it, with its file and line.
#[derive(Debug, Clone, PartialEq)]
pub struct Running {
    pub app: String,
    /// Which version the app is showing, as its place in the list.
    pub variation: usize,
    pub host: Option<String>,
    pub port: Option<u16>,
}

/// What a show_variations call asks.
#[derive(Debug, Clone, PartialEq)]
pub struct VariationsArgs {
    pub title: String,
    pub variations: Vec<VariationArg>,
    pub running: Option<Running>,
}

impl VariationsArgs {
    pub fn parse(args: &Value) -> Result<Self, String> {
        let title = args["title"].as_str().map(str::trim).filter(|t| !t.is_empty()).ok_or("`title` is what the pictures show, in a few words: \"Card corners\".")?;
        if !one_line(title, TITLE_MAX) {
            return Err(format!("`title` is one line of at most {TITLE_MAX} characters."));
        }
        let list = args["variations"].as_array().ok_or("`variations` is a list of 2 to 4 versions, each with a `label` and an `image_path`.")?;
        if !(VARIATIONS_MIN..=VARIATIONS_MAX).contains(&list.len()) {
            return Err(format!("`variations` has {VARIATIONS_MIN} to {VARIATIONS_MAX} versions, and this has {}.", list.len()));
        }
        let mut variations: Vec<VariationArg> = Vec::new();
        for (i, v) in list.iter().enumerate() {
            let n = i + 1;
            let label = v["label"].as_str().map(str::trim).filter(|l| !l.is_empty() && one_line(l, LABEL_MAX)).ok_or(format!("Version {n}: `label` is its name on one line of at most {LABEL_MAX} characters: \"B\" or \"No dividers\"."))?;
            if variations.iter().any(|o| o.label.to_lowercase() == label.to_lowercase()) {
                return Err(format!("Version {n}: two versions are called \"{label}\". Give each its own label."));
            }
            let path = v["image_path"].as_str().filter(|p| p.starts_with('/') && p.chars().count() <= PATH_MAX && !p.chars().any(char::is_control)).ok_or(format!("Version {n}: `image_path` is the picture's absolute path."))?;
            let note = match &v["note"] {
                Value::Null => None,
                Value::String(s) if s.trim().is_empty() => None,
                Value::String(s) if s.chars().count() <= NOTE_MAX && !s.chars().any(|c| (c.is_control() && !matches!(c, '\n' | '\t')) || hides_text(c)) => Some(s.trim().to_string()),
                _ => return Err(format!("Version {n}: `note` is plain text of at most {NOTE_MAX} characters.")),
            };
            variations.push(VariationArg { label: label.to_string(), image_path: path.to_string(), note });
        }
        let running = match &args["running"] {
            Value::Null => None,
            Value::Object(r) => {
                // The app (and a device's address) are held to the rules of show_knobs.
                let app = crate::tweaks::KnobsArgs::parse(&json!({"app": r.get("app"), "host": r.get("host"), "port": r.get("port")}))?;
                let which = r.get("variation").and_then(Value::as_str).map(|w| w.trim().to_lowercase()).ok_or("`running.variation` is the label of the version the app shows.")?;
                let variation = variations.iter().position(|v| v.label.to_lowercase() == which).ok_or("`running.variation` has to be one of the labels in `variations`.")?;
                Some(Running { app: app.app, variation, host: app.host, port: app.port })
            }
            _ => return Err("`running` is {\"app\": bundle id, \"variation\": the label the app shows}.".into()),
        };
        Ok(Self { title: title.to_string(), variations, running })
    }

    /// What the app is asked to show: the fields this reads, whatever else the call carried.
    pub fn input(&self) -> Value {
        let variations: Vec<Value> = self
            .variations
            .iter()
            .map(|v| match &v.note {
                Some(note) => json!({"label": v.label, "image_path": v.image_path, "note": note}),
                None => json!({"label": v.label, "image_path": v.image_path}),
            })
            .collect();
        let mut input = json!({"title": self.title, "variations": variations});
        if let Some(r) = &self.running {
            input["running"] = json!({"app": r.app, "variation": r.variation});
            if let (Some(h), Some(p)) = (&r.host, r.port) {
                input["running"]["host"] = json!(h);
                input["running"]["port"] = json!(p);
            }
        }
        input
    }

    pub fn labels(&self) -> Vec<String> {
        self.variations.iter().map(|v| v.label.clone()).collect()
    }
}

/// Plain one-line text of at most `max` characters, with nothing that hides or reorders it.
fn one_line(text: &str, max: usize) -> bool {
    text.chars().count() <= max && !text.chars().any(|c| c.is_control() || hides_text(c))
}

/// The `running` a card is made with, checked again where the card is made (the helper has parsed the call, but this is where the
/// card's input is built, and what a card keeps is what is acted on later): the app and, for a device, its address, held to the
/// rules of show_knobs, and the version as a place in the list of `count`. None: the call named no running app.
pub fn running_of(input: &Value, count: usize) -> Result<Option<Value>, String> {
    let r = match &input["running"] {
        Value::Null => return Ok(None),
        Value::Object(r) => r,
        _ => return Err("`running` is {\"app\": bundle id, \"variation\": the label the app shows}.".into()),
    };
    let app = crate::tweaks::KnobsArgs::parse(&json!({"app": r.get("app"), "host": r.get("host"), "port": r.get("port")}))?;
    let variation = r.get("variation").and_then(Value::as_u64).filter(|v| (*v as usize) < count).ok_or("`running.variation` has to be one of the versions.")?;
    let mut out = json!({"app": app.app, "variation": variation});
    if let (Some(h), Some(p)) = (app.host, app.port) {
        out["host"] = json!(h);
        out["port"] = json!(p);
    }
    Ok(Some(out))
}

/// What the user chose.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Choice {
    /// One version, `index`.
    Use,
    /// A mix of them, described in the note.
    Mix,
    /// None of them.
    None,
}

/// A spot the user tapped: which picture, and where on it (0 to 1 from the top left).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TapPoint {
    pub variation: usize,
    pub x: f64,
    pub y: f64,
}

/// The user's answer to a Variations card, as the app hands it to the helper.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VariationsAnswer {
    pub choice: Choice,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub point: Option<TapPoint>,
    /// The view under the spot, asked of the running app by Lantern. Never from whoever answered (see `check_answer`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<ViewHit>,
}

impl VariationsAnswer {
    /// Reads an answer and checks it against the `count` versions that were shown: a pick of one that wasn't there, a mix
    /// with nothing said, a point off the picture or a note that doesn't fit is no answer.
    pub fn parse(message: &str, count: usize) -> Result<Self, String> {
        let mut a: Self = serde_json::from_str(message).map_err(|_| "The answer isn't one of the card's choices.".to_string())?;
        a.note = match a.note.take() {
            None => None,
            Some(n) if n.trim().is_empty() => None,
            Some(n) if n.chars().count() <= ANSWER_NOTE_MAX && !n.chars().any(|c| (c.is_control() && !matches!(c, '\n' | '\t')) || hides_text(c)) => Some(n.trim().to_string()),
            Some(_) => return Err("The note doesn't fit.".into()),
        };
        match a.choice {
            Choice::Use if a.index.is_some_and(|i| i < count) => {}
            Choice::Use => return Err("That version wasn't shown.".into()),
            Choice::Mix if a.note.is_some() => a.index = None,
            Choice::Mix => return Err("A mix needs a note saying what to mix.".into()),
            Choice::None => a.index = None,
        }
        if let Some(p) = &a.point {
            if p.variation >= count || !(0.0..=1.0).contains(&p.x) || !(0.0..=1.0).contains(&p.y) {
                return Err("That spot isn't on a picture shown.".into());
            }
        }
        Ok(a)
    }

    /// What the model reads: the user's words, quoted, on one line.
    pub fn says(&self, labels: &[String]) -> String {
        let name = |i: usize| format!("version {}, {}", i + 1, json!(labels.get(i).map_or("", String::as_str)));
        let note = self.note.as_ref().map(|n| json!(n));
        let mut text = match (self.choice, &note) {
            (Choice::Use, _) => format!("The user picked {}.", name(self.index.unwrap_or(0))),
            (Choice::Mix, n) => format!("The user wants a mix, not one of them as it is: {}. Build it and show it again.", n.clone().unwrap_or_default()),
            (Choice::None, _) => "The user picked none of these.".to_string(),
        };
        if self.choice != Choice::Mix {
            if let Some(n) = &note {
                text.push_str(&format!(" Their note: {n}"));
            }
        }
        if let Some(p) = &self.point {
            text.push_str(&format!(" They tapped a spot on {}, {:.0}% from its left and {:.0}% from its top.", name(p.variation), p.x * 100.0, p.y * 100.0));
            if let Some(v) = &self.view {
                let at = match (&v.file, v.line) {
                    (Some(f), Some(l)) => format!(" (in {}, line {l})", json!(f)),
                    (Some(f), None) => format!(" (in {})", json!(f)),
                    _ => String::new(),
                };
                text.push_str(&format!(" In the running app that spot is the view {}{at}.", json!(v.name)));
            }
        }
        text
    }
}


/// Whether `tool_name` is one of the cards here (a prompt the user answers with a choice, never with Allow or Deny).
pub fn is_card(tool_name: &str) -> bool {
    CARDS.contains(&tool_name)
}

/// Checks an answer to a card before anyone is told it was given: an Allow that isn't one of the card's own choices
/// (an older client, a stray tap, a made-up message) is refused here, so it can never be read as a pick. A closed card
/// (`allow` false) is always fine. Other prompts are not this function's.
pub fn check_answer(tool_name: &str, input: &Value, allow: bool, message: Option<&str>) -> Result<(), String> {
    if !allow || !is_card(tool_name) {
        return Ok(());
    }
    let message = message.ok_or("That card needs a choice, not Allow.")?;
    match tool_name {
        VARIATIONS => {
            let a = VariationsAnswer::parse(message, input["variations"].as_array().map_or(0, Vec::len))?;
            // What view a spot is, is Lantern's to say (see `with_view`): an answer that brings its own is no answer.
            if a.view.is_some() {
                return Err("The answer isn't one of the card's choices.".into());
            }
            Ok(())
        }
        KNOBS => crate::tweaks::check_keep(message),
        _ => Err("That card can't be answered this way.".into()),
    }
}

/// What a card's answer becomes before the chat reads it: checked, and for Knobs, a Keep takes the values the app has now (asked
/// of the app through the card's connection, so what a client claims is never what comes back). None: nothing to change.
pub async fn card_answer(bridge: &crate::permission::bridge::PermissionBridge, card: &crate::permission::bridge::Pending, allow: bool, message: Option<&str>) -> Result<Option<String>, String> {
    check_answer(&card.tool_name, &card.input, allow, message)?;
    if allow && card.tool_name == KNOBS {
        let link = bridge.knobs(&card.request_id).ok_or("That card is closed already.")?;
        let values = link.keep().await.map_err(|e| format!("{e} The app isn't answering, so its values couldn't be kept: close the card and ask Claude to show it again."))?;
        return Ok(Some(crate::tweaks::keep_message(&values, link.choppy)));
    }
    if allow && card.tool_name == VARIATIONS {
        if let (Some(message), Some(folder)) = (message, bridge.tweaks_dir()) {
            // The app is asked after the user has answered, so it may not hold the answer up for long.
            return Ok(tokio::time::timeout(std::time::Duration::from_secs(8), with_view(&card.input, message, &folder)).await.unwrap_or(None));
        }
    }
    Ok(None)
}

/// The connection a Knobs card holds, taken before its answer so that it outlives the card's removal while the answer is settled.
pub fn knobs_link(bridge: &crate::permission::bridge::PermissionBridge, card: &crate::permission::bridge::Pending) -> Option<std::sync::Arc<crate::tweaks::KnobLink>> {
    if card.tool_name == KNOBS { bridge.knobs(&card.request_id) } else { None }
}

/// After the card's answer was offered to it: a Keep that won leaves the app as set. A Keep that lost (a Close or a stop got there
/// first, `answered` false) leaves the card to be dropped, and its knobs are put back.
pub fn card_done(link: Option<std::sync::Arc<crate::tweaks::KnobLink>>, allow: bool, answered: bool) {
    let (Some(link), true) = (link, allow) else { return };
    if answered {
        link.commit();
    } else {
        // The answer did not land: a card that is still open must not stay frozen by the Keep that read its values.
        link.unkeep();
    }
}

/// When the user tapped a spot on the version the running app shows, asks the app what view is there and returns the answer with
/// it added. None: nothing to add (no spot, no app named, another version, the app didn't answer or has no view there), and the
/// user's own answer stands.
pub async fn with_view(input: &Value, message: &str, folder: &std::path::Path) -> Option<String> {
    let running = &input["running"];
    let app = running["app"].as_str()?;
    let variation = running["variation"].as_u64()? as usize;
    let mut answer: VariationsAnswer = serde_json::from_str(message).ok()?;
    let point = answer.point.clone().filter(|p| p.variation == variation)?;
    let (host, port) = (running["host"].as_str(), running["port"].as_u64().and_then(|p| u16::try_from(p).ok()));
    let target = crate::tweaks::find(folder, app, host, port).ok()?;
    let mut link = crate::tweaks::Link::connect(&target, app).await.ok()?;
    answer.view = Some(link.hit(point.x, point.y).await.ok()??);
    serde_json::to_string(&answer).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> Value {
        json!({"title": "Ring", "variations": [{"label": "A"}, {"label": "B"}]})
    }

    /// By hand only (`cargo test -- --ignored live_example_tap`): a tap on the example app running on the Simulator, answered through
    /// the same `with_view` a Variations card uses. `LANTERN_LIVE_TAP` is "x,y" (0 to 1 across, 0 to 1 down the screen).
    #[tokio::test]
    #[ignore]
    async fn live_example_tap() {
        let want = std::env::var("LANTERN_LIVE_TAP").expect("LANTERN_LIVE_TAP=x,y");
        let (x, y) = want.split_once(',').unwrap();
        let (x, y): (f64, f64) = (x.parse().unwrap(), y.parse().unwrap());
        let input = json!({"title": "Ring", "variations": [{"label": "A"}, {"label": "B"}], "running": {"app": "com.alyakan.lantern.tweaksexample", "variation": 1}});
        let message = json!({"choice": "none", "note": "too thick", "point": {"variation": 1, "x": x, "y": y}}).to_string();
        let folder = crate::tweaks::data_folder().unwrap();
        let said = with_view(&input, &message, &folder).await;
        println!("answer: {}", said.as_deref().unwrap_or("(no view)"));
        if let Some(said) = said {
            println!("says: {}", serde_json::from_str::<VariationsAnswer>(&said).unwrap().says(&["A".to_string(), "B".to_string()]));
        }
    }

    #[test]
    fn a_card_takes_only_its_own_choices_and_a_close() {
        let pick = json!({"choice": "use", "index": 1}).to_string();
        assert_eq!(check_answer(VARIATIONS, &input(), true, Some(&pick)), Ok(()));
        // Closed: nothing to check.
        assert_eq!(check_answer(VARIATIONS, &input(), false, None), Ok(()));
        // A bare Allow, text that isn't a choice, a version that wasn't shown, a mix with no note, a spot off the picture.
        assert!(check_answer(VARIATIONS, &input(), true, None).is_err());
        assert!(check_answer(VARIATIONS, &input(), true, Some("yes")).is_err());
        assert!(check_answer(VARIATIONS, &input(), true, Some(&json!({"choice": "use", "index": 2}).to_string())).is_err());
        assert!(check_answer(VARIATIONS, &input(), true, Some(&json!({"choice": "mix"}).to_string())).is_err());
        assert!(check_answer(VARIATIONS, &input(), true, Some(&json!({"choice": "none", "point": {"variation": 0, "x": 1.5, "y": 0.2}}).to_string())).is_err());
        // Another prompt isn't checked here.
        assert_eq!(check_answer("Bash", &json!({}), true, None), Ok(()));
    }

    fn three() -> Value {
        json!({"title": "Ring", "variations": [{"label": "A", "image_path": "/a.png"}, {"label": "Flat bar", "image_path": "/b.png"}, {"label": "C", "image_path": "/c.png"}]})
    }

    #[test]
    fn a_call_may_say_which_version_the_running_app_shows() {
        let mut call = three();
        assert_eq!(VariationsArgs::parse(&call).unwrap().running, None);
        call["running"] = json!({"app": "com.example.App", "variation": "flat BAR"});
        let a = VariationsArgs::parse(&call).unwrap();
        let running = a.running.clone().unwrap();
        assert_eq!((running.app.as_str(), running.variation), ("com.example.App", 1));
        // The card carries it, so the answer can be matched to it; never a token or a path.
        assert_eq!(a.input()["running"], json!({"app": "com.example.App", "variation": 1}));
        // A device is named with its address, as for knobs.
        call["running"] = json!({"app": "com.example.App", "variation": "A", "host": "192.168.1.5", "port": 5000});
        assert_eq!(VariationsArgs::parse(&call).unwrap().input()["running"]["port"], 5000);
        // Not a version of the card, not an app id, host without port, or not an object.
        for bad in [json!({"app": "com.example.App", "variation": "Z"}), json!({"app": "../x", "variation": "A"}), json!({"app": "a.b", "variation": "A", "host": "10.0.0.1"}), json!({"variation": "A"}), json!("A"), json!({"app": "a.b"})] {
            call["running"] = bad.clone();
            assert!(VariationsArgs::parse(&call).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_view_a_tap_landed_on_is_said_and_only_lantern_may_put_it_in_an_answer() {
        let mine = json!({"choice": "use", "index": 1, "point": {"variation": 1, "x": 0.5, "y": 0.25}, "view": {"name": "Ring", "file": "ReadinessRing.swift", "line": 12}}).to_string();
        let a = VariationsAnswer::parse(&mine, 3).unwrap();
        let says = a.says(&["A".into(), "Flat bar".into(), "C".into()]);
        assert!(says.contains("\"Ring\"") && says.contains("ReadinessRing.swift") && says.contains("line 12"), "{says}");
        // The same words from a client are no answer at all: a card's answer never carries a view from whoever answered.
        assert!(check_answer(VARIATIONS, &three(), true, Some(&mine)).is_err());
        assert!(check_answer(VARIATIONS, &three(), true, Some(&json!({"choice": "none", "point": {"variation": 0, "x": 0.1, "y": 0.1}}).to_string())).is_ok());
    }

    #[tokio::test]
    async fn a_tap_on_the_version_the_app_shows_is_asked_of_the_app_and_any_other_is_not() {
        use crate::tweaks::testing::*;
        let app = fake_app("secret", two_knobs()).await;
        let dir = tempfile::tempdir().unwrap();
        running(dir.path(), app.port, "secret");
        let mut input = three();
        input["running"] = json!({"app": "com.example.App", "variation": 1});
        let tap = |variation: usize, x: f64| json!({"choice": "use", "index": variation, "point": {"variation": variation, "x": x, "y": 0.5}}).to_string();
        // On the version the app shows, left of the middle: a view, and it goes into the answer.
        let said = with_view(&input, &tap(1, 0.2), dir.path()).await.unwrap();
        let a = VariationsAnswer::parse(&said, 3).unwrap();
        assert_eq!(a.view, Some(ViewHit { name: "Ring".into(), file: Some("ReadinessRing.swift".into()), line: Some(12) }));
        // Where the app has no view, the answer is the user's own.
        assert_eq!(with_view(&input, &tap(1, 0.9), dir.path()).await, None);
        // Another version isn't what the app shows: never asked.
        assert_eq!(with_view(&input, &tap(0, 0.2), dir.path()).await, None);
        // No spot, or no app named, or an app that isn't running: the answer stands.
        assert_eq!(with_view(&input, &json!({"choice": "none"}).to_string(), dir.path()).await, None);
        assert_eq!(with_view(&three(), &tap(1, 0.2), dir.path()).await, None);
        let empty = tempfile::tempdir().unwrap();
        assert_eq!(with_view(&input, &tap(1, 0.2), empty.path()).await, None);
    }

    #[test]
    fn the_cards_are_named() {
        assert!(is_card(VARIATIONS) && is_card(KNOBS));
        assert!(!is_card("Approval") && !is_card("AskUserQuestion"));
    }
}
