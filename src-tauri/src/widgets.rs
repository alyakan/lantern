//! Widgets: a small view Claude writes into a reply as a fenced block of HTML, drawn in a sealed web view. The block is
//! taken out of the reply here and nowhere else: the reply's text carries it as plain words, for copying, search and anything
//! that draws no widgets, and its title and source go beside it.

use crate::highlights::{one_line, Fence, Told};
use serde::{Deserialize, Serialize};

/// The most widgets one text block of a reply draws; any more are words.
pub const MOST: usize = 2;
/// The longest a widget's source may be, in bytes.
pub const SOURCE: usize = 14 * 1024;
/// The longest its title may be, in characters.
const TITLE: usize = 60;
/// How much more source there is before it is sent again while being written.
const STEP: usize = 600;
/// A widget fence's language.
const LANGUAGE: &str = "widget";

/// How the notes about widgets start, for history to leave them out of a replayed chat.
pub const NOTE_ON_START: &str = "[Lantern: This chat draws widgets where the user reads it.";
/// As it started while only a phone drew them: chats told then still have it.
pub const NOTE_ON_START_BEFORE: &str = "[Lantern: The user reads this chat on a phone that draws widgets.";
pub const NOTE_OFF_START: &str = "[Lantern: Widgets are off";

/// Whether a chat's replies may draw widgets at all. Who reads them is the other half (see `note`): Claude's own chats only,
/// not one on an endpoint, not a deck's (it has its own shape), not a lean chat's short prompt. A coordinator's stand under
/// its update card.
pub fn can(cfg: &crate::session::SessionConfig) -> bool {
    cfg.provider == crate::provider::ProviderId::Claude && cfg.mode != crate::args::Mode::Steps && !cfg.helper.lean
}

/// What a chat is told of widgets before anyone has written in it, and by a message nobody typed: this Mac's window shows
/// every chat, and draws them wherever it can.
pub fn at_first() -> Told {
    let mut told = Told::default();
    read_by(&mut told, false, false);
    told
}

/// A message came from a phone that `draws` them, and `runs` their scripts; both false for one typed at the Mac. The window
/// here draws them too, scripts and all, so only a phone that draws them without running them makes them still ones.
pub fn read_by(told: &mut Told, draws: bool, runs: bool) {
    let window = crate::live_view::WINDOW_DRAWS;
    told.switch(draws || window);
    told.which(if draws { runs } else { window });
}

/// What goes in front of a message: that widgets are drawn now, with how to write one, or that they no longer are. It goes
/// with the message, never in the system prompt, because who reads the chat changes from one message to the next. `touch`:
/// whether a widget's script runs where it is read.
pub fn note(on: bool, touch: bool) -> String {
    let end = crate::args::NOTE_END;
    if on {
        let can = if touch { TOUCH } else { STILL };
        format!("{NOTE_ON_START}\n\n{HEAD}{can}{TAIL}\n\n{end}")
    } else {
        format!("{NOTE_OFF_START}: the user now reads this chat where they aren't drawn, so write no more widget blocks.\n\n{end}")
    }
}

/// What a Claude chat is told about widgets, around what one can do (STILL or TOUCH). Tried on Sonnet as it is here: change
/// it and try it again.
const HEAD: &str = r#"Widgets: you can draw a small live view inside your reply, for the few replies where seeing beats reading by far: numbers over time, options with several things to weigh side by side, the steps of a process, a shape. Most replies need none. Why or how something works, advice, a yes or no, a short fact, a status report and code are plain words. A widget takes the place of words, so never draw what you have also written out. Write it as a fenced block, unindented, language widget, first line title="...", then HTML:

```widget
title="Two sizes"
<div class="grid"><div class="card"><span class="big">4</span> <span class="quiet">small boxes</span></div><div class="card"><span class="big">2</span> <span class="quiet">large boxes</span></div></div>
```

Say the answer in one sentence above it; the words inside must make sense alone, as some screens show only those. At most 2 in a reply, each under 14 KB. Lantern already styles plain HTML, so don't set fonts, colours or page widths. Classes: card, row, grid, big, quiet, good, bad, pick, chips. Colours: var(--accent), var(--muted), var(--line). "#;
const STILL: &str = "Inline SVG is fine; scripts don't run, so draw nothing that needs a press to make sense. It is sealed: no network, no links, no remote pictures or fonts, nothing stored.";
const TOUCH: &str = "Inline SVG and script work. Add touch rarely, only when changing something teaches more than a picture; it must make sense untouched. Use button, range, checkbox, select, or class segmented (a row of choices, aria-pressed on one), each labelled. Nothing leaves the box: no network, links, remote files, storage, alerts or sound.";
const TAIL: &str = " Make it fit 320px even at large text (let rows wrap), not lean on colour alone, and hold still under prefers-reduced-motion. Never mention this note.";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct Widget {
    /// One line of plain words; empty when it has none.
    pub title: String,
    /// The HTML fragment, as written. While it is being written, only as far as a whole element goes, and no part of a
    /// script or a style that hasn't ended.
    pub source: String,
    /// The block has closed: this is all of it.
    pub done: bool,
}

/// A stretch of a reply: words, or a widget drawn in their place.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct ReplyPart {
    /// The words, or the widget's plain version (empty while it is being written).
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub widget: Option<Widget>,
}

/// Takes the widgets out of a reply as it streams in: one for each text block. A widget is a fenced block tagged `widget`
/// that starts its line with no indent and is not inside other code.
#[derive(Default)]
pub struct Filter {
    /// The line being read, and how much of it has gone on.
    line: String,
    sent: usize,
    /// Other code the reply is in.
    fence: Fence,
    block: Option<Block>,
    parts: Vec<ReplyPart>,
    /// What has gone on since the last widget.
    since: String,
    /// The line breaks the words so far end in, up to two; None before the first word.
    breaks: Option<usize>,
    /// A widget being written is in the last layout handed out.
    coming: bool,
}

struct Block {
    mark: char,
    run: usize,
    title: String,
    source: String,
    /// The first line under the fence may still give the title.
    first: bool,
    /// How much of the source the last layout had.
    shown: usize,
}

#[derive(Default)]
struct Out {
    said: String,
    layout: Option<Vec<ReplyPart>>,
}

impl Filter {
    /// What of the text so far may be shown, and the reply's layout when it changed: hand that on first.
    pub fn push(&mut self, chunk: &str) -> (String, Option<Vec<ReplyPart>>) {
        let mut out = Out::default();
        for piece in chunk.split_inclusive('\n') {
            self.line.push_str(piece);
            let ended = self.line.ends_with('\n');
            if self.block.is_some() {
                if ended {
                    self.in_block(&mut out);
                }
                continue;
            }
            if self.sent == 0 && !self.fence.open() {
                if ended {
                    if let Some(block) = opening(&self.line) {
                        self.line.clear();
                        self.block = Some(block);
                        self.show(&mut out);
                        continue;
                    }
                } else if could_open(&self.line) {
                    continue;
                }
            }
            let new = self.line[self.sent..].to_string();
            self.say(&new, &mut out);
            self.sent = self.line.len();
            if ended {
                self.fence.read(&self.line);
                self.line.clear();
                self.sent = 0;
            }
        }
        (out.said, out.layout)
    }

    /// What is still held when the text block ends.
    pub fn finish(&mut self) -> (String, Option<Vec<ReplyPart>>) {
        let mut out = Out::default();
        let (line, sent) = (std::mem::take(&mut self.line), std::mem::take(&mut self.sent));
        if let Some(block) = &mut self.block {
            let whole = block.closes(&line);
            if !whole {
                block.read(&line);
            }
            self.close(whole, &mut out);
        } else if opening(&line).is_some() && sent == 0 && !self.fence.open() {
            // Cut off right after the fence: there is nothing of it to show.
        } else if sent > 0 || self.fence.open() || !cut_off(&line) {
            self.say(&line[sent..], &mut out);
        }
        (out.said, out.layout)
    }

    /// Whether the last layout handed out has a widget still being written.
    pub fn coming(&self) -> bool {
        self.coming
    }

    fn say(&mut self, text: &str, out: &mut Out) {
        if text.is_empty() {
            return;
        }
        out.said.push_str(text);
        self.since.push_str(text);
        let ends = text.len() - text.trim_end_matches('\n').len();
        let before = if ends == text.len() { self.breaks.unwrap_or(0) } else { 0 };
        self.breaks = Some((before + ends).min(2));
    }

    fn room(&self) -> bool {
        self.parts.iter().filter(|p| p.widget.is_some()).count() < MOST
    }

    /// A line of the widget's block has ended.
    fn in_block(&mut self, out: &mut Out) {
        let line = std::mem::take(&mut self.line);
        let Some(block) = &mut self.block else { return };
        if block.closes(&line) {
            return self.close(true, out);
        }
        let titled = block.title.is_empty();
        block.read(&line);
        let more = block.source.len() >= block.shown + STEP || block.source.len() > SOURCE;
        if more || (titled && !block.title.is_empty()) {
            self.show(out);
        }
    }

    /// The layout with the widget being written as far as it goes, or without it once it is more than one may be.
    fn show(&mut self, out: &mut Out) {
        let room = self.room();
        let Some(block) = &mut self.block else { return };
        block.shown = block.source.len();
        let fits = room && block.source.len() <= SOURCE;
        if !fits && !self.coming {
            return;
        }
        let mut layout = self.parts.clone();
        if fits {
            if !self.since.is_empty() {
                layout.push(ReplyPart { text: self.since.clone(), widget: None });
            }
            let source = block.source[..whole_to(&block.source)].to_string();
            layout.push(ReplyPart { text: String::new(), widget: Some(Widget { title: block.title.clone(), source, done: false }) });
        }
        self.coming = fits;
        out.layout = Some(layout);
    }

    /// The block is over: `whole` when its fence closed it.
    fn close(&mut self, whole: bool, out: &mut Out) {
        let Some(block) = self.block.take() else { return };
        let fits = whole && block.source.len() <= SOURCE && !block.source.trim().is_empty() && self.room();
        // Never closed, so what follows the widget may be in it: the reply's own words keep their lines.
        let words = words_of(&block.title, &block.source, !whole);
        let was_coming = std::mem::take(&mut self.coming);
        if !words.is_empty() {
            // Its own paragraph, whatever stands before it.
            if let Some(breaks) = self.breaks {
                self.say(&"\n\n"[breaks..], out);
            }
        }
        let text = if words.is_empty() { words } else { format!("{words}\n\n") };
        if fits {
            if !self.since.is_empty() {
                let before = std::mem::take(&mut self.since);
                self.parts.push(ReplyPart { text: before, widget: None });
            }
            self.say(&text, out);
            self.since.clear();
            self.parts.push(ReplyPart { text, widget: Some(Widget { title: block.title, source: block.source, done: true }) });
            out.layout = Some(self.parts.clone());
        } else {
            self.say(&text, out);
            if was_coming {
                out.layout = Some(self.parts.clone());
            }
        }
    }
}

impl Block {
    fn closes(&self, line: &str) -> bool {
        let text = line.trim_start_matches(' ');
        let after = text.trim_start_matches(self.mark);
        line.len() - text.len() <= 3 && text.len() - after.len() >= self.run && after.trim().is_empty()
    }

    fn read(&mut self, line: &str) {
        if std::mem::take(&mut self.first) {
            if let Some(title) = self.title.is_empty().then(|| title_of(line)).flatten() {
                self.title = title;
                return;
            }
        }
        self.source.push_str(line);
    }
}

/// A line's fence, when it starts the line: its mark, how many of them, and what follows.
fn fence_of(line: &str) -> Option<(char, usize, &str)> {
    let mark = line.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let after = line.trim_start_matches(mark);
    Some((mark, line.len() - after.len(), after))
}

/// The widget's block a line opens.
fn opening(line: &str) -> Option<Block> {
    let (mark, run, after) = fence_of(line).filter(|(_, run, _)| *run >= 3)?;
    let rest = after.trim().strip_prefix(LANGUAGE)?;
    if !rest.is_empty() && !rest.starts_with(char::is_whitespace) {
        return None;
    }
    let title = title_of(rest).unwrap_or_default();
    Some(Block { mark, run, title, source: String::new(), first: true, shown: 0 })
}

/// `title="…"` as one line of plain words, cut to what a title may be.
fn title_of(line: &str) -> Option<String> {
    let said = line.trim().strip_prefix("title=\"")?;
    let said = one_line(said.rfind('"').map_or(said, |end| &said[..end]));
    if said.chars().count() <= TITLE {
        return Some(said);
    }
    Some(said.chars().take(TITLE - 1).chain(['…']).collect())
}

/// Whether a line not yet ended may still turn out to open a widget's block.
fn could_open(partial: &str) -> bool {
    match fence_of(partial) {
        None => partial.is_empty(),
        Some((_, run, after)) if run < 3 => after.is_empty(),
        Some((_, _, after)) => {
            let info = after.trim_start();
            LANGUAGE.starts_with(info) || info.starts_with(LANGUAGE)
        }
    }
}

/// The start of a widget's opening line, cut off before it said so.
fn cut_off(line: &str) -> bool {
    fence_of(line).is_some_and(|(_, run, after)| run >= 3 && !after.trim().is_empty() && LANGUAGE.starts_with(after.trim()))
}

enum Piece<'a> {
    Words(&'a str),
    /// A tag's name, in lower case, and whether it closes.
    Tag(String, bool),
    /// A comment, or a script or style with all it holds.
    Hidden,
}

/// The next piece of some HTML, how long it is, and whether it has ended.
fn piece(html: &str) -> (Piece<'_>, usize, bool) {
    let tag = html.strip_prefix('<').is_some_and(|after| after.starts_with(|c: char| c.is_ascii_alphabetic() || matches!(c, '/' | '!' | '?')));
    if !tag {
        let end = html.char_indices().skip(1).find(|(_, c)| *c == '<').map_or(html.len(), |(at, _)| at);
        return (Piece::Words(&html[..end]), end, true);
    }
    if let Some(comment) = html.strip_prefix("<!--") {
        return match comment.find("-->") {
            Some(at) => (Piece::Hidden, at + 7, true),
            None => (Piece::Hidden, html.len(), false),
        };
    }
    // To the tag's end, past any ">" inside a quoted value.
    let (mut quote, mut end, mut valued) = (None, None, false);
    for (at, c) in html.char_indices().skip(1) {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if c == '>' => {
                end = Some(at + 1);
                break;
            }
            None if valued && matches!(c, '"' | '\'') => quote = Some(c),
            None => {}
        }
        valued = c == '=' || valued && c.is_whitespace();
    }
    let closing = html[1..].starts_with('/');
    let name: String = html[1..].trim_start_matches('/').chars().take_while(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_lowercase()).collect();
    let Some(end) = end else { return (Piece::Tag(name, closing), html.len(), false) };
    if !closing && matches!(name.as_str(), "script" | "style") {
        let body = html[end..].to_ascii_lowercase();
        let done = body.find(&format!("</{name}")).and_then(|at| body[at..].find('>').map(|to| end + at + to + 1));
        return match done {
            Some(done) => (Piece::Hidden, done, true),
            None => (Piece::Hidden, html.len(), false),
        };
    }
    (Piece::Tag(name, closing), end, true)
}

/// How far into a half-written source it is safe to draw: up to the first tag, comment, script or style not yet ended.
fn whole_to(html: &str) -> usize {
    let mut at = 0;
    while at < html.len() {
        let (_, len, ended) = piece(&html[at..]);
        if !ended {
            break;
        }
        at += len;
    }
    at
}

/// The words a widget's source would show, a line for each block of it; with `lines_as_written`, a line for each line of it too.
fn text_of(html: &str, lines_as_written: bool) -> Vec<String> {
    const INLINE: &[&str] = &["a", "abbr", "b", "code", "em", "i", "mark", "small", "span", "strong", "sub", "sup", "u", "tspan"];
    let (mut text, mut at) = (String::new(), 0);
    while at < html.len() {
        let (found, len, _) = piece(&html[at..]);
        match found {
            Piece::Words(words) => text.extend(words.chars().map(|c| if c == '\n' && !lines_as_written { ' ' } else { c })),
            Piece::Tag(name, false) if matches!(name.as_str(), "td" | "th") => text.push_str(" · "),
            Piece::Tag(name, _) if matches!(name.as_str(), "td" | "th") => {}
            Piece::Tag(name, _) if !INLINE.contains(&name.as_str()) => text.push('\n'),
            Piece::Tag(..) | Piece::Hidden => {}
        }
        at += len;
    }
    text.lines()
        .map(|line| one_line(&entities(line)).split_whitespace().collect::<Vec<_>>().join(" "))
        .map(|line| line.trim_start_matches("· ").trim_end_matches(" ·").to_string())
        .filter(|line| !line.is_empty() && line != "·")
        .collect()
}

/// The character references a widget is likely to use, as their characters.
fn entities(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let named = rest.find(';').filter(|end| *end <= 9).and_then(|end| {
            let name = &rest[1..end];
            let c = match name {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                "nbsp" => ' ',
                _ => match name.strip_prefix("#x").or_else(|| name.strip_prefix("#X")) {
                    Some(hex) => char::from_u32(u32::from_str_radix(hex, 16).ok()?)?,
                    None => char::from_u32(name.strip_prefix('#')?.parse().ok()?)?,
                },
            };
            Some((c, end + 1))
        });
        match named {
            Some((c, len)) => {
                out.push(c);
                rest = &rest[len..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out + rest
}

/// Words as Markdown that says them as they are: what would pair up or open a tag or a link is kept from doing so.
fn literal(text: &str) -> String {
    let mut out = text.replace("](", "] (");
    for mark in ['*', '`', '~'] {
        if out.matches(mark).count() > 1 {
            out = out.replace(mark, &format!("\\{mark}"));
        }
    }
    let tag = out.split('<').skip(1).any(|after| after.starts_with(|c: char| c.is_ascii_alphabetic() || c == '/' || c == '!'));
    if tag {
        out = out.replace('<', "\\<");
    }
    if out.starts_with(['#', '>']) {
        out.insert(0, '\\');
    }
    out
}

/// What a widget says as words: its title, then what it would show.
fn words_of(title: &str, source: &str, lines_as_written: bool) -> String {
    let title = (!title.is_empty()).then(|| format!("**{}**", literal(title)));
    let lines: Vec<String> = title.into_iter().chain(text_of(source, lines_as_written).iter().map(|line| literal(line))).collect();
    lines.join("\n\n")
}

/// A finished text block: what it says, and its parts up to its last widget (none when it has no widget).
pub fn split(text: &str) -> (String, Vec<ReplyPart>) {
    let mut filter = Filter::default();
    let (mut said, _) = filter.push(text);
    said.push_str(&filter.finish().0);
    (said, filter.parts)
}

/// A whole reply as words.
pub fn plain(text: &str) -> String {
    split(text).0
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What Claude is told of scripts is what the phone does with them: the note that asks for touch goes only to a phone
    /// that says it runs it, which it says by the one switch its box runs scripts by.
    #[test]
    fn the_note_says_what_the_phone_does_with_scripts() {
        let link = include_str!("../../apple/LanternKit/Sources/LanternLink/Session.swift");
        assert!(link.contains("static let widgetTouch = false") || link.contains("static let widgetTouch = true"), "the phone's switch has moved");
        assert!(link.contains(&format!("widgetTouch ? [\"{}\"] : []", crate::remote::protocol::PHONE_WIDGET_TOUCH)), "the phone says it under another name");
        let phone = include_str!("../../apple/Lantern/Chat/WidgetBox.swift");
        assert!(phone.contains("static let shippedScripts = Session.widgetTouch"), "the box has a switch of its own again");
        assert!(note(true, false).contains("scripts don't run"));
        assert!(!note(true, true).contains("scripts don't run"));
        assert!(note(true, true).contains("must make sense untouched") && note(true, true).contains("Nothing leaves the box"));
    }

    /// The prompt's own example is one the parser takes, and the whole of it stays short, with touch or without.
    #[test]
    fn the_prompt_is_short_and_its_example_is_a_widget() {
        for touch in [false, true] {
            let told = note(true, touch);
            assert!(told.starts_with(NOTE_ON_START), "history leaves it out of a replayed chat by how it starts");
            let words = told.split_whitespace().count() - NOTE_ON_START.split_whitespace().count() - crate::args::NOTE_END.split_whitespace().count();
            assert!(words < 250, "{words} words, touch {touch}");
            let start = told.find("\n```widget").unwrap() + 1;
            let end = start + 3 + told[start + 3..].find("\n```\n").unwrap() + 5;
            let (said, parts) = split(&told[start..end]);
            let widget = parts.iter().find_map(|p| p.widget.as_ref()).expect("the example is drawn");
            assert_eq!((widget.title.as_str(), widget.done), ("Two sizes", true));
            assert!(said.contains("small boxes"), "{said}");
        }
    }

    const ONE: &str = "```widget\ntitle=\"Two ways to store notes\"\n<div class=\"row\"><b>SQLite</b> costs nothing</div>\n<p>Postgres: $15 a month</p>\n```\n";

    /// Fed in pieces cut anywhere, a text block says what it says whole and draws the same widgets, and every layout on the
    /// way stands for the start of what has been said by then.
    fn streamed(text: &str, cuts: &[usize]) -> (String, Vec<ReplyPart>) {
        let mut filter = Filter::default();
        let (mut said, mut from) = (String::new(), 0);
        for &to in cuts.iter().chain([text.len()].iter()) {
            let (more, layout) = filter.push(&text[from..to]);
            said.push_str(&more);
            if let Some(layout) = layout {
                lines_up(&said, &layout);
            }
            from = to;
        }
        said.push_str(&filter.finish().0);
        (said, filter.parts)
    }

    fn everywhere(text: &str) {
        let whole = split(text);
        let bounds: Vec<usize> = (0..=text.len()).filter(|i| text.is_char_boundary(*i)).collect();
        for &at in &bounds {
            assert_eq!(streamed(text, &[at]), whole, "cut at {at} of {text:?}");
        }
        assert_eq!(streamed(text, &bounds[1..]), whole, "a character at a time: {text:?}");
    }

    fn widgets(parts: &[ReplyPart]) -> Vec<&Widget> {
        parts.iter().filter_map(|p| p.widget.as_ref()).collect()
    }

    fn lines_up(said: &str, parts: &[ReplyPart]) {
        let joined: String = parts.iter().map(|p| p.text.as_str()).collect();
        assert!(said.starts_with(&joined), "{joined:?} is not the start of {said:?}");
    }

    fn block(title: &str, source: &str) -> String {
        format!("```widget\ntitle=\"{title}\"\n{source}\n```\n")
    }

    #[test]
    fn a_widget_is_taken_out_with_its_title_and_source_and_said_in_words() {
        let text = format!("Here it is.\n\n{ONE}\nSay if you want the other.");
        let (said, parts) = split(&text);
        assert_eq!(said, "Here it is.\n\n**Two ways to store notes**\n\nSQLite costs nothing\n\nPostgres: $15 a month\n\n\nSay if you want the other.");
        assert_eq!(parts[0], ReplyPart { text: "Here it is.\n\n".into(), widget: None });
        let widget = widgets(&parts)[0];
        assert_eq!((widget.title.as_str(), widget.done), ("Two ways to store notes", true));
        assert_eq!(widget.source, "<div class=\"row\"><b>SQLite</b> costs nothing</div>\n<p>Postgres: $15 a month</p>\n");
        lines_up(&said, &parts);
        everywhere(&text);
        // The title may stand on the fence's own line.
        let (_, parts) = split("```widget title=\"Here\"\n<p>x</p>\n```");
        assert_eq!((widgets(&parts)[0].title.as_str(), widgets(&parts)[0].source.as_str()), ("Here", "<p>x</p>\n"));
        everywhere("~~~widget\n<p>no title</p>\n~~~\n");
        assert_eq!(split("~~~widget\n<p>no title</p>\n~~~\n").0, "no title\n\n");
    }

    #[test]
    fn only_a_fence_that_starts_its_line_outside_other_code_is_a_widget() {
        for text in [
            "Plain.",
            "```rust\nlet x = 1;\n```\n",
            "````md\n```widget\n<p>x</p>\n```\n````\n",
            "~~~\n```widget\n<p>x</p>\n```\n~~~\n",
            "> ```widget\n> <p>quoted</p>\n> ```\n",
            " ```widget\n <p>x</p>\n ```\n",
            "- A list:\n\n  ```widget\n  <p>x</p>\n  ```\n",
            "    ```widget\n    <p>x</p>\n    ```\n",
            "Write `widget` after the fence.",
            "```widgets\n<p>x</p>\n```\n",
            "``` widgetry is a word\n```\n",
            "```",
            "",
            "Ends with a fence\n```\ncode",
        ] {
            assert_eq!(split(text), (text.to_string(), vec![]), "{text:?}");
            everywhere(text);
        }
    }

    #[test]
    fn it_is_said_to_be_coming_at_once_and_sent_as_it_grows_only_as_far_as_it_is_whole() {
        let mut filter = Filter::default();
        assert_eq!(filter.push("Here.\n\n``"), ("Here.\n\n".to_string(), None));
        let (said, layout) = filter.push("`widget\n");
        let coming = layout.unwrap();
        assert_eq!((said.as_str(), widgets(&coming)[0]), ("", &Widget { title: String::new(), source: String::new(), done: false }));
        // The title is sent as soon as it is known.
        let (_, layout) = filter.push("title=\"Growing\"\n");
        assert_eq!(widgets(&layout.unwrap())[0].title, "Growing");
        assert_eq!(filter.push("<p>short</p>\n").1, None);
        let line = format!("<p>{}</p>\n", "a".repeat(STEP));
        let (_, layout) = filter.push(&format!("{line}<style>p {{ color: red }}\n"));
        assert_eq!(widgets(&layout.unwrap())[0].source, format!("<p>short</p>\n{line}"));
        // Neither a style, a script nor a tag that has not ended is handed on.
        let (_, layout) = filter.push(&format!("{}\n</style>\n<p>{}</p>\n<div title=\"x>y\"\n{}\n", "p {}".repeat(STEP), "b".repeat(STEP), "c".repeat(STEP)));
        let source = widgets(&layout.unwrap())[0].source.clone();
        assert!(source.contains("</style>\n") && source.ends_with("</p>\n"), "{:?}", &source[source.len() - 40..]);
        let (_, layout) = filter.push(&format!(">\n<script>\n{}\n", "go();".repeat(STEP)));
        assert!(widgets(&layout.unwrap())[0].source.ends_with("c\n>\n"), "stops before the script");
        assert!(filter.coming());
        let (said, layout) = filter.push("</script>\n```\n");
        assert!(said.contains("**Growing**") && !said.contains("go()") && !said.contains("color"), "{said:?}");
        assert!(widgets(&layout.unwrap())[0].done && !filter.coming());
    }

    #[test]
    fn one_that_is_too_long_or_never_closes_is_words() {
        let long = block("Long", &format!("<p>{}</p>", "word ".repeat(SOURCE / 5)));
        let mut filter = Filter::default();
        let (said, layout) = filter.push(&long);
        // No placeholder is left behind.
        assert!(layout.is_none_or(|l| l.is_empty()) && !filter.coming());
        assert!(said.starts_with("**Long**") && !said.contains("<p>"), "{said:.80}");
        for (text, kept) in [
            ("```widget\ntitle=\"Kept\"\n<p>Half a <b>view".to_string(), "Half a view"),
            ("```widget\ntitle=\"Kept\"\n<p>No end</p>\nAnd words after it.".to_string(), "And words after it."),
            (long.clone(), "word word"),
        ] {
            let (said, parts) = split(&text);
            assert!(parts.is_empty() && said.contains(kept) && !said.contains('<') && !said.contains("```"), "{said:.200?}");
        }
        everywhere("```widget\ntitle=\"Kept\"\n<p>Half a <b>view");
        // Nothing in it at all.
        assert_eq!(split("```widget\n```\n"), (String::new(), vec![]));
    }

    /// A closing fence forgotten takes the rest of the reply into the block: it is words then, with its lines still lines.
    #[test]
    fn what_follows_a_fence_never_closed_keeps_its_lines() {
        let text = "Here.\n\n```widget\n<p>One</p>\n\nNext steps:\n- one\n- two\n";
        assert_eq!(plain(text), "Here.\n\nOne\n\nNext steps:\n\n- one\n\n- two\n\n");
        everywhere(text);
        // In one that closed, a line break is only space, as in any page.
        assert_eq!(plain("```widget\n<p>One\ntwo</p>\n```\n"), "One two\n\n");
    }

    #[test]
    fn only_so_many_are_drawn_and_the_rest_are_words() {
        let text = ONE.repeat(MOST + 2);
        let (said, parts) = split(&text);
        assert_eq!(widgets(&parts).len(), MOST);
        assert!(said.matches("SQLite costs nothing").count() == MOST + 2 && !said.contains('<'));
        let mut filter = Filter::default();
        filter.push(&ONE.repeat(MOST));
        // No more are drawn, so none is said to be coming and there is nothing to take away.
        assert_eq!(filter.push(ONE).1, None);
    }

    #[test]
    fn a_reply_cut_off_in_a_fence_shows_none_of_it() {
        for text in ["Here.\n```wid", "Here.\n```widget", "Here.\n```widget\n", "Here.\n```widget title=\"x\""] {
            assert_eq!(split(text), ("Here.\n".to_string(), vec![]), "{text:?}");
            everywhere(text);
        }
    }

    #[test]
    fn its_words_leave_out_tags_scripts_styles_and_comments() {
        let text = |html: &str| text_of(html, false).join("|");
        assert_eq!(text("<style>p{a:b}</style><p>One</p><SCRIPT type=x>let a = '<p>no</p>'</SCRIPT><p>Two</p>"), "One|Two");
        assert_eq!(text("<p>One</p><script>never ends"), "One");
        assert_eq!(text("<p>One</p><style>never ends"), "One");
        assert_eq!(text("<!-- hidden <b>too</b> -->Seen<!-- never ends"), "Seen");
        assert_eq!(text("<p data-x=\"a>b\" title='c>d'>2 < 3 &amp; 4 &gt; 1 &#8594; &#x41; &nbsp;&unknown; & so</p>"), "2 < 3 & 4 > 1 → A &unknown; & so");
        assert_eq!(text("<table><tr><th>Day</th><th>Mins</th></tr><tr><td>Mon</td><td><b>3</b>.4</td></tr></table>"), "Day · Mins|Mon · 3.4");
        assert_eq!(text("<ul><li>Milk</li><li><label><input type=checkbox> Eggs</label></li></ul>"), "Milk|Eggs");
        assert_eq!(text("<span>one </span><span>two</span><br>three"), "one two|three");
        // A view that is all drawing is told by its title.
        assert_eq!(words_of("A moon", "<svg><circle r=\"4\"/></svg><script>spin()</script>", false), "**A moon**");
        assert_eq!(words_of("", "<svg></svg>", false), "");
    }

    #[test]
    fn a_title_is_one_short_line_of_plain_words() {
        let title = |t: &str| widgets(&split(&block(t, "<p>x</p>")).1)[0].title.clone();
        assert_eq!(title("A \"quoted\" word\u{202e} here"), "A \"quoted\" word here");
        assert_eq!(title(&"n".repeat(90)).chars().count(), 60);
        assert!(title(&"n".repeat(90)).ends_with('…'));
        // In the plain words, what would make markup or a link is kept from it.
        let (said, _) = split(&block("**Up** [here](x) <b>", "<p>y</p>"));
        assert!(said.starts_with(r"**\*\*Up\*\* [here] (x) \<b>**"), "{said:?}");
    }
}
