//! The words of workers, and of the user to them, as the main agent gets them: clipped to a line, and kept from passing
//! for Lantern's own notes (see `untrusted` and `defang`). Moved out of orchestra.rs as it was.

use crate::ui_event::UiEvent;
use serde_json::Value;

pub(super) fn clip(s: &str, max: usize) -> String {
    clip_flagged(s, max).0
}

/// `clip`, and whether it cut anything.
pub(super) fn clip_flagged(s: &str, max: usize) -> (String, bool) {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        (flat, false)
    } else {
        (format!("{}…", flat.chars().take(max).collect::<String>().trim_end()), true)
    }
}

/// What a note and `list_threads` add after a closing message that was cut: fixed words, none of the agent's.
pub(super) fn clipped_hint(id: &str) -> String {
    format!(" (clipped: read_thread with id=\"{id}\" shows the whole message)")
}

/// Brackets, braces, angle brackets and quote marks of every script, which could stand in for the ones a note is made of.
pub(super) const OPENING: &str = "[{<（［｛〈《「『【〔〖〘〚⟦⟨⟪⟬⦃⦅❨❪❬❮❰❲❴﹙﹛﹝‹«";
pub(super) const CLOSING: &str = "]}>）］｝〉》」』】〕〗〙〛⟧⟩⟫⟭⦄⦆❩❫❭❯❱❳❵﹚﹜﹞›»";
pub(super) const QUOTES: &str = "\"“”„‟‘’‚‛＂＇`´";
/// Characters that show nothing but change how text reads: they can split a word a filter looks for, or reverse the order
/// of what follows.
pub(super) fn invisible(c: char) -> bool {
    c.is_control() || matches!(c, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}')
}

/// Words a worker wrote (or the user wrote to one, or a file name a worker made) as they go into a note for the main
/// agent, which receives the note as a message from the user. One short line; every kind of bracket, brace and quote
/// turned into a plain one of the harmless kind, so the words can't pass for part of the note, or for a note of their
/// own, or end the quoting around them; invisible characters gone; and "Lantern:" however it is spelled, cased or
/// split. A prompt-injected worker still chooses its words: the note says they are quoted data, and the main agent's
/// prompt says to treat them so.
pub(super) fn untrusted(s: &str, max: usize) -> String {
    untrusted_flagged(s, max).0
}

/// `untrusted`, and whether it cut anything.
pub(super) fn untrusted_flagged(s: &str, max: usize) -> (String, bool) {
    static LANTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let lantern = LANTERN.get_or_init(|| regex::Regex::new(r"(?i)lantern\s*[:：﹕꞉∶։]").expect("a valid pattern"));
    let cleaned: String = s
        .chars()
        // A line break or a tab is a space, not nothing: the words either side of it stay apart.
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| !invisible(*c))
        .map(|c| {
            if OPENING.contains(c) {
                '('
            } else if CLOSING.contains(c) {
                ')'
            } else if QUOTES.contains(c) {
                '\''
            } else {
                c
            }
        })
        .collect();
    clip_flagged(&lantern.replace_all(&cleaned, "Lantern -"), max)
}

/// What `read_thread` returns keeps a worker's words as they were (code has brackets and line breaks in it), but not a line
/// that opens like one of Lantern's own notes, which would pass for one in what the main agent reads.
pub(super) fn defang(s: &str) -> String {
    static NOTE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let note = NOTE.get_or_init(|| regex::Regex::new(r"(?i)[\[［【]\s*lantern\s*[:：﹕꞉∶։]").expect("a valid pattern"));
    // Invisible characters could split the word to get past the pattern, so they go first.
    let visible: String = s.chars().filter(|c| !invisible(*c) || c.is_whitespace()).collect();
    note.replace_all(&visible, "(Lantern -").into_owned()
}

/// One entry as `read_thread` shows it: what was said cut to `max` characters, and when it was cut, a fixed line (numbers
/// only, never the agent's words) saying so and how to read the rest: `index` is the entry to ask for, None when there is
/// no more to ask for.
pub(super) fn show_entry(entry: &str, max: usize, index: Option<usize>) -> String {
    let (head, body) = entry.split_once(": ").map_or(("", entry), |(h, b)| (h, b));
    let n = body.chars().count();
    if n <= max {
        return entry.to_string();
    }
    let prefix = if head.is_empty() { String::new() } else { format!("{head}: ") };
    let kept: String = body.chars().take(max).collect();
    let how = match index {
        Some(i) => format!("read_thread with entry={i}"),
        None => "ask the agent to put the rest in a file or send it in pieces".to_string(),
    };
    format!("{prefix}{}… (clipped, {} more characters: {how})", kept.trim_end(), n - max)
}

/// A question card's questions (AskUserQuestion's input), as the main agent reads them: each one's words, in one line.
pub(super) fn question_summary(input: &Value) -> String {
    let asked: Vec<&str> = input["questions"].as_array().into_iter().flatten().filter_map(|q| q["question"].as_str()).collect();
    untrusted(&asked.join(" / "), 240)
}

/// What the user picked on a question card (AskUserQuestion's input with `answers`, keyed by the question): "question →
/// answer" for each, in one line. None when it carries no answers.
pub(super) fn answers_summary(input: &Value) -> Option<String> {
    let answers = input["answers"].as_object().filter(|a| !a.is_empty())?;
    let line: Vec<String> = answers.iter().map(|(q, a)| format!("{} → {}", q, a.as_str().unwrap_or_default())).collect();
    Some(untrusted(&line.join(" / "), 400))
}

/// `untrusted`, and whether what it shows is not all of `s` as it is: cut, or changed (quotes and brackets turned into plain ones,
/// a line break or tab made a space, runs of spaces made one, invisible characters dropped). A line break is a second command in a
/// shell, a backtick or "$(" runs what is inside, "{a,b}" expands: a command shown with any of them rewritten is not the command
/// that would run, so it is not shown whole.
pub(super) fn untrusted_faithful(s: &str, max: usize) -> (String, bool) {
    let (shown, cut) = untrusted_flagged(s, max);
    let altered = cut || shown != s;
    (shown, altered)
}

/// Whether `input` holds nothing but the settings a coordinator is shown and can judge for `tool`: Claude Code's own Bash, Read, Grep,
/// Glob, LS and editing requests, with the keys those tools take. Anything else, such as a Bash that turns its sandbox off, or the card of
/// another provider that carries more than the tool's name, is the user's.
pub(super) fn known_input(tool: &str, input: &Value) -> bool {
    let known: &[&str] = match tool {
        "Bash" => &["command", "description", "timeout"],
        "Read" => &["file_path", "offset", "limit"],
        "Grep" => &["pattern", "path", "glob", "type", "output_mode", "-i", "-n", "-A", "-B", "-C", "context", "head_limit", "offset", "multiline"],
        "Glob" => &["pattern", "path"],
        "LS" => &["path", "ignore"],
        "Write" => &["file_path", "content"],
        "Edit" => &["file_path", "old_string", "new_string", "replace_all"],
        "MultiEdit" => &["file_path", "edits"],
        "NotebookEdit" => &["notebook_path", "cell_id", "cell_type", "edit_mode", "new_source"],
        _ => return false,
    };
    input.as_object().is_some_and(|o| o.keys().all(|k| known.contains(&k.as_str())))
}

/// How much of a request a coordinator is shown when the one line of it (`permission_summary_flagged`) isn't all of it, in
/// characters: the whole of it, a command and a description. Longer is the user's.
const EXACT_MAX: usize = 8_000;
const COMMAND_MAX: usize = 4_000;
const DESCRIPTION_MAX: usize = 400;

/// Every string of `input` as the thread sent it, byte for byte, for a coordinator that is asked to allow it: under its name,
/// each of its lines behind "│ ", so no line of it can pass for one of Lantern's (and none is blank, which would end a note
/// early). None when it can't be shown so: too long, holding something that can't be seen (a character that shows as nothing, or
/// a control character other than a tab or a line break), or shaped like a note of Lantern's. Such a request is the user's.
pub(super) fn exact_block(input: &Value) -> Option<String> {
    static NOTE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let note = NOTE.get_or_init(|| regex::Regex::new(r"(?i)[\[［【]\s*lantern\s*[:：﹕꞉∶։]").expect("a valid pattern"));
    fn add(out: &mut String, note: &regex::Regex, name: &str, value: &Value) -> Option<()> {
        match value {
            // A MultiEdit's edits: each one's own strings under its number.
            Value::Array(all) if name == "edits" => {
                for (n, edit) in all.iter().enumerate() {
                    for (key, value) in edit.as_object()? {
                        if !["old_string", "new_string", "replace_all"].contains(&key.as_str()) {
                            return None;
                        }
                        add(out, note, &format!("edits {} {key}", n + 1), value)?;
                    }
                }
            }
            other => {
                let text = match other {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                let unshowable = text.chars().any(|c| crate::provider::codex_events::unseen(c) || (c.is_control() && !matches!(c, '\n' | '\t')));
                if unshowable || note.is_match(&text) {
                    return None;
                }
                out.push_str(&format!("  {name}:\n"));
                for line in text.split('\n') {
                    out.push_str("  │ ");
                    out.push_str(line);
                    out.push('\n');
                }
            }
        }
        (out.len() <= EXACT_MAX * 4 && out.chars().count() <= EXACT_MAX).then_some(())
    }
    let object = input.as_object()?;
    let long = |key: &str, max: usize| object.get(key).and_then(Value::as_str).is_some_and(|s| s.chars().count() > max);
    if long("command", COMMAND_MAX) || long("description", DESCRIPTION_MAX) {
        return None;
    }
    const FIRST: [&str; 4] = ["command", "file_path", "notebook_path", "path"];
    let mut out = String::new();
    let first = FIRST.iter().filter_map(|k| object.get_key_value(*k));
    for (name, value) in first.chain(object.iter().filter(|(k, _)| !FIRST.contains(&k.as_str()))) {
        add(&mut out, note, name, value)?;
    }
    Some(out.trim_end_matches('\n').to_string())
}

/// What a permission prompt is about, in a few words.
/// Also whether it is not all there is of it (the tool's name or what it acts on cut short, or rewritten to be quoted safely).
///
/// Everything the request carries is in it: the first of the command, file, path or url as the main words, then every other key
/// with its value ("also: key = value"), so a flag like `dangerouslyDisableSandbox` or a file's `content` is seen, or the
/// summary says it was cut. Nothing the main agent isn't shown can be allowed for it.
pub(super) fn permission_summary_flagged(tool: &str, input: &Value) -> (String, bool) {
    const MAIN: [&str; 5] = ["command", "file_path", "notebook_path", "path", "url"];
    const MAX_KEYS: usize = 8;
    let main = MAIN.iter().find(|k| input[**k].as_str().is_some());
    let (name, mut cut) = untrusted_faithful(tool, 60);
    let mut out = match main {
        Some(k) => {
            let (d, c) = untrusted_faithful(input[*k].as_str().unwrap_or_default(), 120);
            cut |= c;
            format!("{name}: {d}")
        }
        None => name,
    };
    let rest: Vec<(&String, &Value)> = input.as_object().into_iter().flatten().filter(|(k, _)| Some(&k.as_str()) != main).collect();
    if !rest.is_empty() {
        let shown: Vec<String> = rest
            .iter()
            .take(MAX_KEYS)
            .map(|(k, v)| {
                let (k, ck) = untrusted_faithful(k, 40);
                let (v, cv) = match v {
                    Value::String(s) => untrusted_faithful(s, 120),
                    other => untrusted_faithful(&other.to_string(), 120),
                };
                cut |= ck || cv;
                format!("{k} = {v}")
            })
            .collect();
        cut |= rest.len() > MAX_KEYS;
        out.push_str(&format!(" (also: {})", shown.join(", ")));
    }
    (out, cut)
}

/// A worker's entries for `read_thread`: what was said and done on its own thread, one line or paragraph each. What was
/// said is whole; `read_thread` clips it to what it shows.
pub fn condense(events: &[UiEvent]) -> Vec<String> {
    let mut out = Vec::new();
    for ev in events {
        match ev {
            UiEvent::UserText { text, .. } => {
                let text = text.trim();
                if let Some(rest) = text.strip_prefix("[From the lead]").or_else(|| text.strip_prefix("[From the main agent]")) {
                    out.push(format!("lead: {}", rest.trim()));
                } else {
                    out.push(format!("user: {text}"));
                }
            }
            UiEvent::AssistantText { parent: None, text, .. } if !text.trim().is_empty() => out.push(format!("agent: {}", text.trim())),
            UiEvent::ToolStarted { parent: None, name, summary, .. } => out.push(format!("tool {name}: {}", clip(summary, 200))),
            UiEvent::EditApplied { parent: None, path, created, .. } => out.push(format!("{} {path}", if *created { "created" } else { "edited" })),
            UiEvent::ToolFinished { parent: None, is_error: true, output, .. } => out.push(format!("tool error: {}", clip(output, 300))),
            UiEvent::TurnDone { is_error, .. } => out.push(if *is_error { "— turn ended with an error —".into() } else { "— turn ended —".into() }),
            _ => {}
        }
    }
    out
}
