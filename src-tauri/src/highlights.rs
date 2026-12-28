//! Highlights: the few lines Claude writes at the top of a long reply for the phone's card, and taking them out of the text.
//! A block counts only as the very first thing in a text block of Claude's. Only its own mark and close are ever taken out:
//! a mark anywhere else is being written about, and stays. No words are lost: a block that is broken, unfinished, too long
//! or all the reply says is shown as its words. The note that asks for them goes with a message (see Told).

const OPEN: &str = "<highlights>";
const CLOSE: &str = "</highlights>";
const KEYS: [&str; 7] = ["headline", "ask", "todo", "problem", "done", "point", "more"];
/// What a front has room for beyond its headline; what is over is counted with `more`.
const SHOWN: usize = 3;
/// And the most lines of what is done (a coordinator's update has one for each thread), after those.
const DONE: usize = 5;
/// The longest a line of a card may be, and the whole block: a model that runs on gets no card.
const LINE: usize = 240;
const BLOCK: usize = 1600;

/// How the two notes about Highlights start, for history to leave them out of a replayed chat.
pub const NOTE_ON_START: &str = "[Lantern: The user reads your replies on a phone, with Highlights on.";
pub const NOTE_OFF_START: &str = "[Lantern: Highlights is off";
/// What Claude is asked to write. Tried on Sonnet as it is here: change it and try it again.
const NOTE: &str = include_str!("highlights_note.txt");

/// A chat's Highlights, as the phone switched it, and what Claude has last heard of it: it is told with a message, so never
/// by restarting it.
#[derive(Debug, Default)]
pub struct Told {
    on: bool,
    /// Claude may still think it is on.
    believes: bool,
    /// And the note saying so is still in what it has in front of it.
    fresh: bool,
    /// It was told "on" somewhere in this conversation: what a compaction keeps of it may still say so.
    ever: bool,
    /// Which of two ways of being on, for what has two (widgets, with touch or without).
    other: bool,
}

impl Told {
    pub fn switch(&mut self, on: bool) {
        self.on = on;
    }

    pub fn on(&self) -> bool {
        self.on
    }

    /// Which way of being on it is now: a change is told again with the next message.
    pub fn which(&mut self, other: bool) {
        if self.other != other {
            (self.other, self.fresh) = (other, false);
        }
    }

    pub fn other(&self) -> bool {
        self.other
    }

    /// What there is to tell with the next message: that it is on (`Some(true)`), that it is off, or nothing. `can`: whether
    /// the chat may have it at all as it is now, so one that no longer may is told it's off.
    pub fn due(&self, can: bool) -> Option<bool> {
        match (self.on && can, self.believes, self.fresh) {
            (true, _, false) => Some(true),
            (false, true, _) => Some(false),
            _ => None,
        }
    }

    /// A note saying `on` went out. The switch may have moved while it was on its way.
    pub fn heard_that(&mut self, on: bool) {
        (self.believes, self.fresh) = (on, on);
        self.ever |= on;
    }

    /// It had been told "on" when the chat was put to sleep or closed, and goes on with that conversation. The note may have
    /// been compacted out since, so it isn't counted as still there: it is told once more.
    pub fn told_before(&mut self) {
        (self.on, self.believes, self.fresh, self.ever) = (true, true, false, true);
    }

    /// Whether Claude may think it is on.
    pub fn believes(&self) -> bool {
        self.believes
    }

    /// What goes in front of the next message, until `heard` says it went.
    pub fn note(&self) -> Option<String> {
        let end = crate::args::NOTE_END;
        self.due(true).map(|on| match on {
            true => format!("[Lantern: {}\n\n{end}", NOTE.trim()),
            false => format!("{NOTE_OFF_START}: write no more highlights blocks.\n\n{end}"),
        })
    }

    /// `note` went out.
    pub fn heard(&mut self, note: &str) {
        self.heard_that(note.starts_with(NOTE_ON_START));
    }

    /// The conversation was compacted: a note may be gone, and the summary may keep "on" and not the "off" after it.
    pub fn forgot(&mut self) {
        self.fresh = false;
        self.believes |= self.ever;
    }

    /// Cleared, or another conversation: it never heard of them.
    pub fn new_conversation(&mut self) {
        (self.believes, self.fresh, self.ever) = (false, false, false);
    }
}

/// The most chats a wish is kept for (the newest): a paired phone can't grow it without end.
pub const WANTED_KEPT: usize = 100;

/// The chats a phone wants cards for, kept apart from Told: a chat asleep, or restored and not opened, has no Slot to hold it,
/// and is given it when it gets one. A wish is good for one chat id with one conversation, exactly: the window numbers its
/// chats afresh after a reload, so an id alone may come to be another chat.
#[derive(Debug, Default)]
pub struct Wanted(Vec<(String, Option<String>)>);

impl Wanted {
    pub fn set(&mut self, slot: &str, conversation: Option<&str>, on: bool) {
        self.0.retain(|(s, _)| s != slot);
        if on {
            self.0.push((slot.to_string(), conversation.map(str::to_string)));
            if self.0.len() > WANTED_KEPT {
                self.0.remove(0);
            }
        }
    }

    /// Whether the chat now opening in `slot` is one a wish was made for. A wish for another conversation there is forgotten.
    pub fn opening(&mut self, slot: &str, conversation: Option<&str>) -> bool {
        let Some(i) = self.0.iter().position(|(s, _)| s == slot) else { return false };
        let same = self.0[i].1.as_deref() == conversation;
        if !same {
            self.0.remove(i);
        }
        same
    }

    /// The window's chats now, each with its conversation: a wish for one that is gone, or is now another, is forgotten. (One
    /// whose chat went on under a new id is written again when its Slot goes: see keep_highlights.)
    pub fn listed(&mut self, chats: &[(&str, Option<&str>)]) {
        self.0.retain(|(slot, conversation)| chats.contains(&(slot.as_str(), conversation.as_deref())));
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub enum HighlightKind {
    Ask,
    Todo,
    Problem,
    Point,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct HighlightLine {
    pub kind: HighlightKind,
    pub text: String,
}

/// What a card shows: words only, drawn as plain text wherever they are drawn.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[cfg_attr(test, derive(schemars::JsonSchema))]
#[ts(export, export_to = "../../shared/protocol/generated/")]
pub struct Highlights {
    pub headline: String,
    pub lines: Vec<HighlightLine>,
    /// How many questions, to-dos and problems did not fit.
    pub more: u32,
}

/// A finished text block: its card if it opens with a good one, and what it says without that block.
pub fn split(text: &str) -> (Option<Highlights>, String) {
    let mut filter = Filter::default();
    let (mut said, card) = filter.push(text);
    said.push_str(&filter.finish());
    (card, said)
}

#[derive(Default)]
enum State {
    /// Nothing but what the opening mark could still begin with.
    #[default]
    Start,
    Inside,
    /// The block has closed: the blank lines under it are not part of the reply.
    Closed { newline: bool },
    /// The block was given up on before it closed: its close is still to be taken out.
    Watching(Watch),
    Body,
}

/// The same for a reply as it streams in: one for each text block.
#[derive(Default)]
pub struct Filter {
    state: State,
    /// Held back: the start of the reply, the block so far, or the blank space under it.
    held: String,
    /// A block's card and its words, until there are words under it: the card is no stand-in for them.
    card: Option<(Highlights, String)>,
}

impl Filter {
    /// What of the text so far may be shown, and the card with the first words under its block.
    pub fn push(&mut self, chunk: &str) -> (String, Option<Highlights>) {
        let said = self.take(chunk);
        let card = if said.trim().is_empty() { None } else { self.card.take().map(|(card, _)| card) };
        (said, card)
    }

    fn take(&mut self, chunk: &str) -> String {
        match &mut self.state {
            State::Body => chunk.to_string(),
            State::Watching(watch) => {
                let (mut said, rest) = watch.push(chunk);
                if let Some(rest) = rest {
                    said.push_str(&rest);
                    self.state = State::Body;
                }
                said
            }
            State::Closed { .. } => self.after(chunk),
            State::Start | State::Inside => {
                self.held.push_str(chunk);
                self.read()
            }
        }
    }

    /// What is still held when the text block ends, as words.
    pub fn finish(&mut self) -> String {
        match std::mem::replace(&mut self.state, State::Body) {
            State::Start if !self.held.trim_start().starts_with(OPEN) => {
                let held = std::mem::take(&mut self.held);
                // Cut off while writing the mark that opens a block: that much of it is not shown.
                if held.trim().len() > 2 && OPEN.starts_with(held.trim()) { String::new() } else { held }
            }
            State::Start | State::Inside => {
                let mut said = self.give_up();
                if let State::Watching(mut watch) = std::mem::replace(&mut self.state, State::Body) {
                    said.push_str(&watch.finish());
                }
                said
            }
            State::Watching(mut watch) => watch.finish(),
            // Nothing came under the block: its words are the reply.
            State::Closed { .. } => self.card.take().map(|(_, words)| words).unwrap_or_default(),
            State::Body => String::new(),
        }
    }

    /// What follows a good block's close: the rest of its line and the blank lines under it go, a line's indent stays.
    fn after(&mut self, chunk: &str) -> String {
        let State::Closed { newline } = &mut self.state else { return chunk.to_string() };
        self.held.push_str(chunk);
        let start = self.held.len() - self.held.trim_start().len();
        let line = self.held[..start].rfind('\n').map(|n| n + 1);
        if start == self.held.len() {
            if let Some(line) = line {
                self.held.drain(..line);
                *newline = true;
            }
            return String::new();
        }
        let from = line.unwrap_or(if *newline { 0 } else { start });
        let said = self.held.split_off(from);
        self.held.clear();
        self.state = State::Body;
        said
    }

    fn read(&mut self) -> String {
        if matches!(self.state, State::Start) {
            let text = self.held.trim_start();
            // Four columns in, it is code.
            let indent = self.held[..self.held.len() - text.len()].rsplit('\n').next().unwrap_or_default();
            let code = !text.is_empty() && (indent.len() > 3 || indent.contains('\t'));
            // The mark, then nothing or something of a block's. Some of that may still be to come.
            let (rest, ended) = match text.split_once('\n') {
                Some((first, _)) => (first.strip_prefix(OPEN), true),
                None => (text.strip_prefix(OPEN), false),
            };
            let opens = match rest.map(str::trim).filter(|_| !code) {
                Some(rest) if key_of(rest).is_some() || rest.starts_with(CLOSE) || ended && rest.is_empty() => true,
                Some(rest) if !ended && (could_begin(rest) || CLOSE.starts_with(rest)) => return self.wait(),
                Some(_) => false,
                None if !ended && !code && OPEN.starts_with(text) => return self.wait(),
                None => false,
            };
            if !opens {
                self.state = State::Body;
                return std::mem::take(&mut self.held);
            }
            self.state = State::Inside;
        }
        let from = self.held.len() - self.held.trim_start().len() + OPEN.len();
        let Some(close) = find_close(&self.held[from..]).map(|at| from + at) else {
            return if self.held.len() <= BLOCK { String::new() } else { self.give_up() };
        };
        let end = close + CLOSE.len();
        let Some(card) = card(&self.held[from..close]).filter(|_| end <= BLOCK) else { return self.give_up() };
        let tail = self.held.split_off(end);
        self.card = Some((card, words(&self.held[from..close])));
        self.held.clear();
        self.state = State::Closed { newline: false };
        self.after(&tail)
    }

    /// What is held turns out to be no good block: it goes on as written, but for its mark, the key lines under that and
    /// its close, now or when it comes.
    fn give_up(&mut self) -> String {
        let held = std::mem::take(&mut self.held);
        let mut watch = Watch::default();
        let (block, rest) = watch.push(&held.trim_start()[OPEN.len()..]);
        // Only what is before the close is the block's.
        let mut said = words(&block);
        match rest {
            // Closed with nothing said: what is blank under it goes, as under a good block.
            Some(rest) if said.trim().is_empty() => {
                self.state = State::Closed { newline: block.contains('\n') };
                return self.after(&rest);
            }
            Some(rest) => {
                said.push_str(&rest);
                self.state = State::Body;
            }
            None => self.state = State::Watching(watch),
        }
        said
    }

    /// Hold on for more, unless this is only blank space that goes on and on.
    fn wait(&mut self) -> String {
        if self.held.len() <= BLOCK {
            return String::new();
        }
        if self.held.trim_start().starts_with(OPEN) {
            return self.give_up();
        }
        self.state = State::Body;
        std::mem::take(&mut self.held)
    }
}

/// The fence a line is in, if any, as it was opened.
#[derive(Default)]
pub(crate) struct Fence(Option<(char, usize)>);

impl Fence {
    pub(crate) fn open(&self) -> bool {
        self.0.is_some()
    }

    pub(crate) fn read(&mut self, line: &str) {
        let text = line.trim_start();
        let Some(mark) = text.chars().next().filter(|c| matches!(c, '`' | '~') && line.len() - text.len() <= 3) else { return };
        let run = text.len() - text.trim_start_matches(mark).len();
        let rest = &text[run..];
        match self.0 {
            // Backticks further on make it inline code, not a fence.
            None if run >= 3 && !(mark == '`' && rest.contains('`')) => self.0 = Some((mark, run)),
            Some((open, least)) if open == mark && run >= least && rest.trim().is_empty() => self.0 = None,
            _ => {}
        }
    }
}

/// Where `line` closes a block: a close that starts it, or one that ends a line of the block's once the line has ended.
/// Named further into a line, or in a fence, it closes nothing.
fn close_in(line: &str, fence: &Fence, ended: bool) -> Option<usize> {
    if fence.0.is_some() {
        return None;
    }
    let text = line.trim_start();
    if text.starts_with(CLOSE) && line.len() - text.len() <= 3 {
        return Some(line.len() - text.len());
    }
    let before = line.trim_end().strip_suffix(CLOSE)?;
    (ended && key_of(before).is_some()).then_some(before.len())
}

/// Where a block's close is in what follows its opening mark.
fn find_close(body: &str) -> Option<usize> {
    let (mut fence, mut at) = (Fence::default(), 0);
    for line in body.split_inclusive('\n') {
        if let Some(found) = close_in(line, &fence, line.ends_with('\n')) {
            return Some(at + found);
        }
        fence.read(line);
        at += line.len();
    }
    None
}

/// Looks for the close of a block that was given up on, as the reply goes on: all else passes as it is.
#[derive(Default)]
struct Watch {
    fence: Fence,
    /// The line being read, and how much of it has been passed on.
    line: String,
    sent: usize,
}

impl Watch {
    /// What may be shown before the close, and what follows it once it has been found and taken out.
    fn push(&mut self, chunk: &str) -> (String, Option<String>) {
        let mut out = String::new();
        let mut pieces = chunk.split_inclusive('\n');
        for piece in pieces.by_ref() {
            self.line.push_str(piece);
            let ended = self.line.ends_with('\n');
            if let Some(at) = close_in(&self.line, &self.fence, ended) {
                out.push_str(&self.line[self.sent.min(at)..at]);
                let mut rest = self.line[at + CLOSE.len()..].to_string();
                rest.extend(pieces);
                return (out, Some(rest));
            }
            let upto = if ended { self.line.len() } else { self.safe() };
            out.push_str(&self.line[self.sent..upto]);
            self.sent = upto;
            if ended {
                self.fence.read(&self.line);
                self.line.clear();
                self.sent = 0;
            }
        }
        (out, None)
    }

    /// How much of a line not yet ended can go: not what may yet turn out to be the close.
    fn safe(&self) -> usize {
        let safe = match self.line.rfind('<') {
            _ if self.fence.0.is_some() => self.line.len(),
            // Nothing yet, or the start of a close that starts the line.
            _ if CLOSE.starts_with(self.line.trim_start()) => self.sent,
            Some(at) if key_of(&self.line[..at]).is_some() && (CLOSE.starts_with(&self.line[at..]) || self.line[at..].trim_end() == CLOSE) => at,
            _ => self.line.len(),
        };
        safe.max(self.sent)
    }

    /// The reply is over: a close on its last line counts, and one it was cut off in is not shown.
    fn finish(&mut self) -> String {
        let (line, sent) = (std::mem::take(&mut self.line), std::mem::take(&mut self.sent));
        if let Some(at) = close_in(&line, &self.fence, true) {
            return format!("{}{}", &line[sent.min(at)..at], &line[at + CLOSE.len()..]);
        }
        let held = &line[sent..];
        if held.trim().len() > 2 && CLOSE.starts_with(held.trim()) { String::new() } else { held.to_string() }
    }
}

/// One of the block's lines: its key and what it says.
fn key_of(line: &str) -> Option<(&'static str, &str)> {
    let (key, value) = line.trim().split_once(':')?;
    let key = KEYS.iter().find(|k| k.eq_ignore_ascii_case(key.trim()))?;
    Some((key, value.trim()))
}

/// Whether a line not yet ended may still turn out to be one of the block's.
fn could_begin(partial: &str) -> bool {
    let lower = partial.to_ascii_lowercase();
    KEYS.iter().any(|k| format!("{k}:").starts_with(&lower))
}

/// A block that is none, without what was only the block's: the blank end of its mark's line, and the key in front of each
/// line of the unbroken run under it. From the first line that is no such line, all is as written.
fn words(body: &str) -> String {
    let start = body.len() - body.trim_start().len();
    let body = &body[body[..start].rfind('\n').map_or(start, |n| n + 1)..];
    let (mut out, mut read) = (String::new(), 0);
    for line in body.split_inclusive('\n') {
        if read > BLOCK {
            break;
        }
        match key_of(line) {
            // A count, not words.
            Some(("more", n)) if n.parse::<u32>().is_ok() => {}
            Some((key, value)) if key != "more" && !value.is_empty() => {
                out.push_str(value);
                if line.ends_with('\n') {
                    out.push_str("\n\n");
                }
            }
            _ => break,
        }
        read += line.len();
    }
    out.push_str(&body[read..]);
    out
}

/// Words of Claude's as one line that is safe to draw: no control characters, none that turn the direction of the text around
/// them, and none that would break it in two.
pub(crate) fn one_line(value: &str) -> String {
    let turns = |c: &char| matches!(c, '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
    let breaks = |c: char| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}');
    let text: String = value.chars().filter(|c| !turns(c)).map(|c| if breaks(c) { ' ' } else { c }).collect();
    text.trim().to_string()
}

/// The card a closed block says: a headline first, then what fits; None when it is no good.
fn card(inner: &str) -> Option<Highlights> {
    let (mut headline, mut lines, mut more) = (None, Vec::new(), 0u32);
    for line in inner.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let (key, value) = key_of(line)?;
        let text = one_line(value);
        if text.chars().count() > LINE {
            return None;
        }
        if key == "more" {
            more = more.saturating_add(text.parse().unwrap_or(0).min(99));
            continue;
        }
        if headline.is_none() {
            if key != "headline" || text.is_empty() {
                return None;
            }
            headline = Some(text);
            continue;
        }
        let kind = match key {
            "ask" => HighlightKind::Ask,
            "todo" => HighlightKind::Todo,
            "problem" => HighlightKind::Problem,
            // What is done is a point to a phone that knows no better.
            "done" | "point" => HighlightKind::Point,
            _ => return None,
        };
        if !text.is_empty() {
            lines.push(HighlightLine { kind, text });
        }
    }
    let (lines, over) = fit(lines);
    Some(Highlights { headline: headline?, lines, more: more.saturating_add(over) })
}

/// The lines a front has room for, and how many questions, to-dos and problems it has not. One of each of those first, so none
/// of them is crowded out by more of another, then more failures before more of the rest. Shown in the order of the kinds,
/// whatever order they were written in.
fn fit(mut lines: Vec<HighlightLine>) -> (Vec<HighlightLine>, u32) {
    lines.sort_by_key(|l| l.kind);
    let mut ranked: Vec<(u8, HighlightLine)> = Vec::with_capacity(lines.len());
    for line in lines {
        let first = !ranked.iter().any(|(_, other)| other.kind == line.kind);
        let rank = match line.kind {
            HighlightKind::Point => 4,
            _ if first => 0,
            HighlightKind::Problem => 1,
            HighlightKind::Ask => 2,
            HighlightKind::Todo => 3,
        };
        ranked.push((rank, line));
    }
    ranked.sort_by_key(|(rank, _)| *rank);
    let (points, asks): (Vec<_>, Vec<_>) = ranked.into_iter().map(|(_, line)| line).partition(|l| l.kind == HighlightKind::Point);
    let over = asks.len().saturating_sub(SHOWN) as u32;
    let mut lines: Vec<HighlightLine> = asks.into_iter().take(SHOWN).chain(points.into_iter().take(DONE)).collect();
    lines.sort_by_key(|l| l.kind);
    (lines, over)
}

#[cfg(test)]
mod tests {
    /// Widgets have two ways of being on (with touch or without), and a chat is told again when which one changes.
    #[test]
    fn a_change_of_which_note_is_on_tells_the_chat_again() {
        let mut told = Told::default();
        told.switch(true);
        told.which(false);
        assert_eq!(told.due(true), Some(true));
        told.heard_that(true);
        told.which(false);
        assert_eq!(told.due(true), None);
        told.which(true);
        assert!(told.other());
        assert_eq!(told.due(true), Some(true));
        told.heard_that(true);
        assert_eq!(told.due(true), None);
        // Off says nothing of which.
        told.switch(false);
        told.which(false);
        assert_eq!(told.due(true), Some(false));
        told.heard_that(false);
        told.which(true);
        assert_eq!(told.due(true), None);
    }

    use super::*;

    #[test]
    fn a_wish_goes_to_the_conversation_it_was_asked_for_and_no_other() {
        let mut w = Wanted::default();
        w.set("s1", Some("abc"), true);
        assert!(w.opening("s1", Some("abc")));
        assert!(w.opening("s1", Some("abc")), "and again, each time it wakes");
        // The window numbers its chats afresh after a reload: the same id may be another chat.
        assert!(!w.opening("s1", Some("other")));
        assert!(!w.opening("s1", Some("abc")), "forgotten, not kept for later");
        w.set("s2", Some("abc"), true);
        assert!(!w.opening("s2", None), "a new conversation is not the one asked for");
        w.set("s3", None, true);
        assert!(w.opening("s3", None), "a new chat, asked before it started");
        assert!(!w.opening("s3", Some("other")), "a wish with no conversation is for no saved one");
        w.set("s4", Some("abc"), true);
        w.set("s4", None, false);
        assert!(!w.opening("s4", Some("abc")), "switched off");
    }

    #[test]
    fn a_chat_the_window_no_longer_has_is_forgotten() {
        let mut w = Wanted::default();
        for slot in ["closed", "asleep", "reused"] {
            w.set(slot, Some("abc"), true);
        }
        w.set("new", None, true);
        w.listed(&[("asleep", Some("abc")), ("reused", Some("zzz")), ("new", None)]);
        assert!(!w.opening("closed", Some("abc")));
        assert!(w.opening("asleep", Some("abc")));
        assert!(!w.opening("reused", Some("zzz")) && !w.opening("reused", Some("abc")), "never rewritten to the new chat");
        assert!(w.opening("new", None));
    }

    #[test]
    fn only_the_newest_wishes_are_kept() {
        let mut w = Wanted::default();
        for i in 0..=WANTED_KEPT {
            w.set(&format!("s{i}"), None, true);
        }
        assert!(!w.opening("s0", None));
        assert!(w.opening("s1", None) && w.opening(&format!("s{WANTED_KEPT}"), None));
        // Asked again, a chat counts as new, and takes no second place.
        w.set("s1", None, true);
        w.set("more", None, true);
        assert!(w.opening("s1", None) && !w.opening("s2", None));
    }

    const GOOD: &str = "<highlights>\nheadline: The export is built.\nask: Push it now\ntodo: Set EXPORT_BUCKET on the server.\nmore: 1\n</highlights>\n\nThe export is built and **two tests fail**.\n";

    /// Fed in pieces cut anywhere, a text block says what it says whole.
    fn streamed(text: &str, cuts: &[usize]) -> (Option<Highlights>, String) {
        let mut filter = Filter::default();
        let (mut said, mut card, mut from) = (String::new(), None, 0);
        for &to in cuts.iter().chain([text.len()].iter()) {
            let (more, found) = filter.push(&text[from..to]);
            said.push_str(&more);
            card = card.or(found);
            from = to;
        }
        said.push_str(&filter.finish());
        (card, said)
    }

    fn everywhere(text: &str) {
        let (card, said) = split(text);
        let bounds: Vec<usize> = (0..=text.len()).filter(|i| text.is_char_boundary(*i)).collect();
        for &a in &bounds {
            assert_eq!(streamed(text, &[a]), (card.clone(), said.clone()), "cut at {a} of {text:?}");
        }
        assert_eq!(streamed(text, &bounds[1..]), (card, said), "a character at a time: {text:?}");
    }

    #[test]
    fn a_card_comes_with_the_first_words_under_its_block() {
        let mut filter = Filter::default();
        assert_eq!(filter.push("<highlights>\nheadline: Built.\n</highlights>\n\n"), (String::new(), None));
        let (said, card) = filter.push("The export is built.");
        assert_eq!((said.as_str(), card.map(|c| c.headline)), ("The export is built.", Some("Built.".to_string())));
    }

    #[test]
    fn claude_is_told_once_again_after_it_forgets_and_when_switched_off() {
        let mut told = Told::default();
        // Never on: nothing to say, also when switched off.
        assert_eq!(told.note(), None);
        told.switch(false);
        assert_eq!(told.note(), None);
        told.switch(true);
        let note = told.note().unwrap();
        assert!(note.starts_with(NOTE_ON_START) && note.ends_with(crate::args::NOTE_END) && note.contains("<highlights>"), "{note}");
        // Not heard until it is sent.
        assert_eq!(told.note(), Some(note.clone()));
        told.heard(&note);
        assert_eq!(told.note(), None);
        // A phone says "on" again every time it opens the chat: still once.
        told.switch(true);
        assert_eq!(told.note(), None);
        // Compacted or cleared: Claude may no longer know it.
        told.forgot();
        assert_eq!(told.note(), Some(note.clone()));
        told.heard(&note);
        told.switch(false);
        let off = told.note().unwrap();
        assert!(off.starts_with(NOTE_OFF_START) && off.ends_with(crate::args::NOTE_END), "{off}");
        // Switched back on while that one was on its way: Claude heard "off", so it hears "on" next.
        told.switch(true);
        told.heard(&off);
        assert_eq!(told.note(), Some(note));
        told.switch(false);
        assert_eq!(told.note(), None);
        // "Off" has been heard: after a compaction it is said once more, for the summary may keep the "on" before it.
        told.forgot();
        let again = told.note().unwrap();
        assert!(again.starts_with(NOTE_OFF_START));
        told.heard(&again);
        assert_eq!(told.note(), None);
        // On and off again before a message went: Claude never heard of it.
        told.switch(true);
        told.switch(false);
        assert_eq!(told.note(), None);
    }

    #[test]
    fn off_is_still_said_after_a_compaction_but_not_to_another_conversation() {
        let mut told = Told::default();
        told.switch(true);
        let on = told.note().unwrap();
        told.heard(&on);
        // Switched off, and compacted before a message went: the summary may still carry the note.
        told.switch(false);
        told.forgot();
        assert!(told.note().is_some_and(|n| n.starts_with(NOTE_OFF_START)));
        // The same when the compaction comes first.
        told.switch(true);
        told.heard(&on);
        told.forgot();
        told.switch(false);
        assert!(told.note().is_some_and(|n| n.starts_with(NOTE_OFF_START)));
        // And when Claude had already heard it was off: the summary may keep "on" and drop "off".
        let off = told.note().unwrap();
        told.heard(&off);
        assert_eq!(told.note(), None);
        told.forgot();
        let again = told.note().unwrap();
        assert!(again.starts_with(NOTE_OFF_START));
        told.heard(&again);
        assert_eq!(told.note(), None);
        // Cleared, or another conversation: it never heard of them.
        told.new_conversation();
        assert_eq!(told.note(), None);
        told.switch(true);
        assert!(told.note().is_some_and(|n| n.starts_with(NOTE_ON_START)));
    }

    #[test]
    fn a_good_block_becomes_a_card_and_leaves_the_reply() {
        let (card, said) = split(GOOD);
        assert_eq!(said, "The export is built and **two tests fail**.\n");
        let card = card.unwrap();
        assert_eq!(card.headline, "The export is built.");
        assert_eq!(card.lines.iter().map(|l| (l.kind, l.text.as_str())).collect::<Vec<_>>(), [(HighlightKind::Ask, "Push it now"), (HighlightKind::Todo, "Set EXPORT_BUCKET on the server.")]);
        assert_eq!(card.more, 1);
        everywhere(GOOD);
        everywhere(&format!("\n\n{}", GOOD.replace('\n', "\r\n")));
    }

    fn shown(lines: &str) -> (Vec<String>, u32) {
        let card = split(&format!("<highlights>\nheadline: Done.\n{lines}\n</highlights>\nBody.")).0.unwrap();
        (card.lines.into_iter().map(|l| l.text).collect(), card.more)
    }

    #[test]
    fn three_lines_at_most_one_of_each_kind_first_and_a_failure_never_the_one_left_out() {
        assert_eq!(shown("point: faster\nproblem: tests fail\ntodo: restart\nask: ship?"), (vec!["ship?".into(), "restart".into(), "tests fail".into(), "faster".into()], 0));
        assert_eq!(shown("ask: ship?\nask: rename?\ntodo: restart\nproblem: tests fail"), (vec!["ship?".into(), "restart".into(), "tests fail".into()], 1));
        // With a line to spare, a second failure has it before a second question.
        assert_eq!(shown("ask: ship?\nask: rename?\nproblem: tests fail\nproblem: not checked"), (vec!["ship?".into(), "tests fail".into(), "not checked".into()], 1));
        // What is done comes after those, and is never counted as left out.
        assert_eq!(shown("todo: a\ntodo: b\ntodo: c\ntodo: d\ndone: e"), (vec!["a".into(), "b".into(), "c".into(), "e".into()], 1));
        assert_eq!(shown("ask: a\nask: b\ndone: c\ntodo: d"), (vec!["a".into(), "b".into(), "d".into(), "c".into()], 0), "all shown, none counted");
        assert_eq!(shown("done: 1\ndone: 2\ndone: 3\ndone: 4\ndone: 5\ndone: 6\nask: ship?"), (vec!["ship?".into(), "1".into(), "2".into(), "3".into(), "4".into(), "5".into()], 0));
    }

    #[test]
    fn only_the_mark_that_opens_a_reply_is_taken_out() {
        for text in [
            // Prose and code, wherever they are and however they are fenced.
            "Done, Built.\n\n<highlights>\nheadline: Built.\nask: Push?\n</highlights>\nBody.",
            "Built: <highlights>\nheadline: x </highlights> Body.",
            "Built.\n<highli",
            "<highlights> are the lines at the top, and </highlights> ends them.",
            "Use ``<highlights>`` to open it and ``</highlights>`` to close it.",
            "The `<highlights>` mark opens it and `</highlights>` closes it.",
            "    <highlights>\n    headline: x\n    </highlights>\n",
            "\n\n\t<highlights>\n\t</highlights>\n",
            "> ```\n> <highlights>\n> </highlights>\n> ```\n",
            "````md\n```\n<highlights>\n</highlights>\n```\n````\n",
            "```\n<highlights>\nheadline: x\n</highlights>\n```\n",
            "~~~text\n<highlights>\n~~~\n",
            "Write it like this:\n\n```\n<highlights>\nheadline: x\n</highlights>\n```\nThen reply.",
            "<highlight>\nheadline: x\n</highlight>\n",
            "<p>Hello</p>",
            "<",
            "",
            "Done.",
        ] {
            assert_eq!(split(text), (None, text.to_string()), "{text:?}");
            everywhere(text);
        }
    }

    #[test]
    fn a_close_counts_when_it_starts_its_line_or_ends_a_key_line_and_is_not_in_code() {
        // Named in the middle of a line, it is one of the block's words.
        let text = "<highlights>\nheadline: The </highlights> mark is handled.\n</highlights>\nBody.";
        let (card, said) = split(text);
        assert_eq!((card.map(|c| c.headline), said.as_str()), (Some("The </highlights> mark is handled.".to_string()), "Body."));
        everywhere(text);
        for text in ["<highlights>\nheadline: Built.</highlights>\nBody.", "<highlights>\nheadline: Built.\n</highlights> Body.", "<highlights> </highlights> Body."] {
            assert_eq!(split(text).1, "Body.", "{text:?}");
            everywhere(text);
        }
        // Inside a fence it closes nothing, so it stays.
        let code = "<highlights>\nSee:\n```\n</highlights>\n```\n";
        assert_eq!(split(code), (None, "See:\n```\n</highlights>\n```\n".to_string()));
        everywhere(code);
        let four = "<highlights>\n````\n```\n</highlights>\n````\n";
        assert_eq!(split(four).1, "````\n```\n</highlights>\n````\n");
    }

    #[test]
    fn a_block_given_up_on_changes_nothing_but_its_mark_and_key_lines() {
        for (text, said) in [
            ("<highlights>\nThat tag opens it.\n\n```yaml\npoint:\n  x: 1\n```\nMore: see the docs.", "That tag opens it.\n\n```yaml\npoint:\n  x: 1\n```\nMore: see the docs."),
            ("<highlights>\nheadline: Built.\nMore: see the docs.\n", "Built.\n\nMore: see the docs.\n"),
            ("<highlights>\nask:\ntodo: kept as written\n", "ask:\ntodo: kept as written\n"),
            // What follows the close is not the block's, key or not.
            ("<highlights>\n</highlights>ask: b", "ask: b"),
            ("<highlights>\n\n    indented = code\nask: kept\n</highlights>\nBody.", "    indented = code\nask: kept\n\nBody."),
        ] {
            assert_eq!(split(text), (None, said.to_string()), "{text:?}");
            everywhere(text);
        }
        // Too long to be one: never closed, and closed far down. Every word of it stays as written.
        let long = "point: kept\nMore: kept\n```\nheadline: kept\n```\n".repeat(60);
        for (tail, end) in [("", ""), ("</highlights>\ntail", "\ntail"), ("the </highlights> mark, ``</highlights>``", "the </highlights> mark, ``</highlights>``")] {
            let text = format!("<highlights>\nProse.\n{long}{tail}");
            let said = format!("Prose.\n{long}{end}");
            for cuts in [vec![], (1..text.len()).collect(), vec![BLOCK], vec![BLOCK + 40, text.len() - 5]] {
                let cuts: Vec<usize> = cuts.into_iter().filter(|c| *c < text.len()).collect();
                assert_eq!(streamed(&text, &cuts), (None, said.clone()), "cuts {:?} of …{tail:?}", cuts.first());
            }
        }
    }

    #[test]
    fn a_broken_block_loses_its_marks_and_none_of_its_words() {
        for (text, said) in [
            // Never closed: what follows is the reply.
            ("<highlights>\nheadline: Built.\nask: Push it\n\nThe export is built.\nNote: two tests fail.", "Built.\n\nPush it\n\n\nThe export is built.\nNote: two tests fail."),
            // Cut off in the middle.
            ("<highlights>\nheadline: Built.\nto", "Built.\n\nto"),
            ("<highlights>\n", ""),
            // No headline first.
            ("<highlights>\nask: Push it\n</highlights>\nBody.", "Push it\n\n\nBody."),
            // A line that runs on.
            (&format!("<highlights>\nheadline: {}\n</highlights>\nBody.", "long ".repeat(60)), &format!("{}\n\n\nBody.", "long ".repeat(60).trim_end())),
        ] {
            assert_eq!(split(text), (None, said.to_string()), "{text:?}");
            everywhere(text);
        }
    }

    /// Whatever goes wrong inside a block, neither mark is shown.
    #[test]
    fn a_block_with_an_odd_line_shows_neither_mark() {
        for text in [
            "<highlights>\nheadline: Built.\nquestion: Push it?\n</highlights>\nBody.",
            "<highlights>\nheadline: Built and\nstill going.\n</highlights>\nBody.",
            "<highlights>\nheadline: Built.\n\nThe export is built.\n</highlights>\nBody.",
            "<highlights> headline: Built.\nnote: x\n</highlights>\nBody.",
            // Longer than a block may be, and closed only after that.
            &format!("<highlights>\nheadline: Built.\n\n{}\n</highlights>\nBody.", "A line of the reply.\n".repeat(100)),
        ] {
            for cuts in [vec![], (1..text.len()).collect(), vec![BLOCK.min(text.len() - 1)]] {
                let (card, said) = streamed(text, &cuts);
                assert!(card.is_none() && !said.contains("highlights") && said.contains("Built") && said.contains("Body."), "{text:.60?}: {said:.200?}");
            }
        }
    }

    #[test]
    fn a_card_line_cannot_turn_the_words_around_it_and_blank_space_is_not_held_for_ever() {
        let text = "<highlights>\nheadline: Safe\u{202e} to run\u{7}.\n</highlights>\nBody.";
        assert_eq!(split(text).0.unwrap().headline, "Safe to run .");
        let mut filter = Filter::default();
        assert_eq!(filter.push(&" ".repeat(BLOCK + 1)).0.len(), BLOCK + 1);
    }

    #[test]
    fn a_block_given_up_on_inside_its_closing_mark_still_loses_it() {
        let head = "<highlights>\nheadline: Built.\n";
        let text = format!("{head}{}\n</highlights>\nBody.", "x".repeat(BLOCK - head.len() - 6));
        for at in text.len() - 20..text.len() {
            let (card, said) = streamed(&text, &[at]);
            assert!(card.is_none() && !said.contains("highlights") && said.ends_with("Body."), "{at}: {:?}", &said[said.len() - 30..]);
        }
        let one_by_one: Vec<usize> = (1..text.len()).collect();
        assert!(!streamed(&text, &one_by_one).1.contains("highlights"));
    }

    /// The opening mark's own line can hold anything of the block's: still neither mark is shown.
    #[test]
    fn a_block_on_the_opening_marks_line_shows_neither_mark() {
        let one_line = "<highlights> headline: Built.</highlights>\nBody.";
        let (card, said) = split(one_line);
        assert_eq!((card.map(|c| c.headline), said.as_str()), (Some("Built.".to_string()), "Body."));
        everywhere(one_line);
        assert_eq!(split("<highlights></highlights>\nBody."), (None, "Body.".to_string()));
        everywhere("<highlights></highlights>\nBody.");
        for text in [format!("<highlights> headline: {}", "x".repeat(BLOCK)), format!("<highlights>{}", " ".repeat(BLOCK))] {
            let (said, _) = Filter::default().push(&text);
            assert!(!said.contains("highlights"), "{said:.40?}");
        }
        assert_eq!(split("<highlights>\nheadline: Built.\n</highli").1, "Built.\n\n");
        let card = split("<highlights>\nheadline: One\u{2028}two\u{61c}\u{2029}three\n</highlights>\nBody.").0.unwrap();
        assert_eq!(card.headline, "One two three");
    }

    #[test]
    fn a_block_with_nothing_under_it_is_the_reply() {
        let text = "<highlights>\nheadline: All done.\ntodo: Restart it.\n</highlights>\n";
        assert_eq!(split(text), (None, "All done.\n\nRestart it.\n\n".to_string()));
    }

    #[test]
    fn a_reply_cut_off_in_our_own_marks_shows_none_of_them() {
        let long = "A line of the reply.\n".repeat(100);
        for text in [
            format!("<highlights>\nheadline: Built.\n{long}</highligh"),
            format!("<highlights>\nheadline: Built.\n{long}headline: The end. </highligh"),
            "<highlights>\nheadline: Built. </highli".to_string(),
            "<highlights>\nheadline: Built.\n</highli".to_string(),
            "<highli".to_string(),
            "<highlights>".to_string(),
        ] {
            for cuts in [vec![], (1..text.len()).collect(), vec![text.len().min(BLOCK)], vec![text.len() - 5]] {
                let cuts: Vec<usize> = cuts.into_iter().filter(|c| *c < text.len()).collect();
                let (card, said) = streamed(&text, &cuts);
                assert!(card.is_none() && !said.contains("<high") && !said.contains("</high"), "{:.60?} cut {:?}: …{:?}", text, cuts.first(), &said[said.len().saturating_sub(60)..]);
            }
        }
    }

    #[test]
    fn a_block_too_long_to_be_one_is_shown_as_words_while_it_still_streams() {
        let mut filter = Filter::default();
        let (said, card) = filter.push(&format!("<highlights>\nheadline: {}", "x".repeat(BLOCK)));
        assert!(card.is_none() && said.starts_with("xxx"), "{said:.40}");
        assert_eq!(filter.push(" more").0, " more");
    }
}
