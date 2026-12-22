//! "Shape it live": the cards that let the user shape an app with their hands. `show_variations` shows 2 to 4 pictures of the
//! same screen, and the user picks one, mixes, or says none of them, and may tap a spot on a picture. This file is what both
//! of the tool's sides share: what a call may ask (`VariationsArgs`), what an answer may be (`VariationsAnswer`) and what the
//! model reads back. The text is the model's and the user's own words, quoted, so one can't pose as the other.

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

/// What a show_variations call asks.
#[derive(Debug, Clone, PartialEq)]
pub struct VariationsArgs {
    pub title: String,
    pub variations: Vec<VariationArg>,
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
        Ok(Self { title: title.to_string(), variations })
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
        json!({"title": self.title, "variations": variations})
    }

    pub fn labels(&self) -> Vec<String> {
        self.variations.iter().map(|v| v.label.clone()).collect()
    }
}

/// Plain one-line text of at most `max` characters, with nothing that hides or reorders it.
fn one_line(text: &str, max: usize) -> bool {
    text.chars().count() <= max && !text.chars().any(|c| c.is_control() || hides_text(c))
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
        VARIATIONS => VariationsAnswer::parse(message, input["variations"].as_array().map_or(0, Vec::len)).map(|_| ()),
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
        return Ok(Some(crate::tweaks::keep_message(&values)));
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> Value {
        json!({"title": "Ring", "variations": [{"label": "A"}, {"label": "B"}]})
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

    #[test]
    fn the_cards_are_named() {
        assert!(is_card(VARIATIONS) && is_card(KNOBS));
        assert!(!is_card("Approval") && !is_card("AskUserQuestion"));
    }
}
