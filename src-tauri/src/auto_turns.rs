//! The cap on a chat's automatic turns: turns that nothing from the user started (its threads' notes, Lantern's carry-on note
//! after a change, a resume after a plan-limit pause, CI's failures). A coordinator answering its threads could otherwise run on
//! unwatched for as long as they keep reporting. After `LIMIT` in a row the chat pauses: what Lantern would send waits, in order,
//! until the user says Continue (at the Mac or on a phone) or writes to it.
//!
//! The count and the notes that wait are the conversation's own (`Conversation::auto`), saved beside it in a small file of their
//! own (never by rewriting its events): a window reload, a restart of Lantern or a chat put to sleep finds them again when the
//! chat reopens (lib::open_session gives them back to the window). A new conversation starts at none. Every send goes through lib::send_message or lib::send_user_message, which
//! count here: the window can't send an automatic turn past the cap, whatever it believes.

use serde::{Deserialize, Serialize};

/// Automatic turns in a row before a chat pauses.
pub const LIMIT: u32 = 30;

/// What the window is told when it sends Lantern's own message to a chat that has had its `LIMIT` (the message waits).
pub const PAUSED: &str = "Paused after 30 turns on its own. Continue?";

/// The most notes kept waiting: more are counted, not kept, and the chat is told how many didn't fit (see `shown`).
pub const WAITING_MAX: usize = 50;

/// Whether an automatic message may start a turn now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Take {
    /// Yes.
    Go,
    /// Yes, and it is the last one before the chat pauses.
    Last,
    /// No: it has had its `LIMIT` in a row.
    Paused,
}

/// A conversation's run of automatic turns, and what Lantern has for it that wasn't sent yet.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutoState {
    /// Automatic turns since the user last wrote or said Continue.
    #[serde(default)]
    pub turns: u32,
    /// Its threads' notes (and any message of Lantern's the cap kept back) not sent yet, oldest first: the window holds the
    /// same ones and sends them when the chat is idle and not paused.
    #[serde(default)]
    pub waiting: Vec<String>,
    /// Notes that came once `WAITING_MAX` waited already: not kept, but said (see `shown`).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub skipped: u32,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

/// What a chat is told in place of the notes that didn't fit while it waited.
pub fn skipped_note(skipped: u32) -> String {
    let (notes, were) = if skipped == 1 { ("note", "was") } else { ("notes", "were") };
    format!("[Lantern: {skipped} more {notes} from your threads came while this chat waited and {were} not kept, so as not to grow without end. list_threads shows where each thread is now.]")
}

impl AutoState {
    pub fn is_empty(&self) -> bool {
        *self == AutoState::default()
    }

    pub fn paused(&self) -> bool {
        self.turns >= LIMIT
    }

    /// One more automatic turn, if it may have one.
    pub fn take(&mut self) -> Take {
        if self.paused() {
            return Take::Paused;
        }
        self.turns += 1;
        if self.turns == LIMIT { Take::Last } else { Take::Go }
    }

    /// A taken turn that never started (the message couldn't be sent): it doesn't count.
    pub fn give_back(&mut self) {
        self.turns = self.turns.saturating_sub(1);
    }

    /// A person wrote to the chat (at the Mac, on a phone, or ran web Claude's work), or said Continue: it counts afresh.
    /// Whether it was paused. What waits still waits: it goes after the user's own message.
    pub fn by_user(&mut self) -> bool {
        let was = self.paused();
        self.turns = 0;
        was
    }

    /// A note came for the chat: it waits until it is sent (once `WAITING_MAX` wait, it is only counted).
    pub fn wait(&mut self, note: &str) {
        if self.waiting.len() < WAITING_MAX {
            self.waiting.push(note.to_string());
        } else {
            self.skipped += 1;
        }
    }

    /// A message of Lantern's the cap kept back (`text`): it waits in front of the notes, as the window keeps it (the newest
    /// note is counted instead when that makes too many).
    pub fn wait_first(&mut self, text: &str) {
        if !self.waiting.iter().any(|w| w == text) {
            self.waiting.insert(0, text.to_string());
            if self.waiting.len() > WAITING_MAX {
                self.waiting.pop();
                self.skipped += 1;
            }
        }
    }

    /// What waits, as the window is given it back: the notes kept, then what is said of those that didn't fit.
    pub fn shown(&self) -> Vec<String> {
        let mut out = self.waiting.clone();
        if self.skipped > 0 {
            out.push(skipped_note(self.skipped));
        }
        out
    }

    /// `text` went to the agent: the notes in it don't wait any more (the window joins what waits into one message, with
    /// Lantern's own notes around it). Once none waits, neither does what was said of those that didn't fit.
    pub fn sent(&mut self, text: &str) {
        self.waiting.retain(|w| !text.contains(w.as_str()));
        if self.waiting.is_empty() {
            self.skipped = 0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_takes_thirty_automatic_turns_in_a_row_then_pauses() {
        let mut t = AutoState::default();
        for _ in 1..LIMIT {
            assert_eq!(t.take(), Take::Go);
        }
        assert!(!t.paused());
        assert_eq!(t.take(), Take::Last);
        assert!(t.paused());
        assert_eq!(t.take(), Take::Paused);
        assert_eq!(t.take(), Take::Paused, "and stays paused");
    }

    #[test]
    fn a_message_from_the_user_or_continue_starts_the_count_again_and_what_waits_still_waits() {
        let mut t = AutoState::default();
        for _ in 0..LIMIT - 1 {
            t.take();
        }
        assert!(!t.by_user(), "not paused yet");
        for _ in 1..LIMIT {
            assert_eq!(t.take(), Take::Go, "29 more after the user's message");
        }
        assert_eq!(t.take(), Take::Last);
        t.wait("[thread w1 finished]");
        assert!(t.by_user(), "it was paused");
        assert_eq!(t.waiting, ["[thread w1 finished]"], "the note goes after the user's message, not instead of it");
        assert_eq!(t.take(), Take::Go);
    }

    #[test]
    fn a_message_that_was_never_sent_does_not_count() {
        let mut t = AutoState::default();
        for _ in 0..LIMIT - 1 {
            t.take();
        }
        assert_eq!(t.take(), Take::Last);
        t.give_back();
        assert!(!t.paused());
        assert_eq!(t.take(), Take::Last);
    }

    #[test]
    fn notes_wait_in_order_until_a_message_carries_them() {
        let mut t = AutoState::default();
        t.wait("[w1 done]");
        t.wait("[w2 asks]");
        t.wait_first("Continue where you left off.");
        t.wait_first("Continue where you left off.");
        assert_eq!(t.waiting, ["Continue where you left off.", "[w1 done]", "[w2 asks]"]);
        t.sent("[Lantern: a page note]\n\nContinue where you left off.\n\n[w1 done]");
        assert_eq!(t.waiting, ["[w2 asks]"], "a note that came after the message was made still waits");
        // Saved with its conversation, and an empty one isn't written at all.
        let saved = serde_json::to_value(&t).unwrap();
        assert_eq!(serde_json::from_value::<AutoState>(saved).unwrap(), t);
        assert!(AutoState::default().is_empty());
    }

    #[test]
    fn notes_past_the_most_kept_are_counted_and_said_never_dropped_unsaid() {
        let mut t = AutoState::default();
        for n in 0..WAITING_MAX + 3 {
            t.wait(&format!("[w{n} done]"));
        }
        assert_eq!(t.waiting.len(), WAITING_MAX, "kept to a bound");
        assert_eq!(t.waiting.last().unwrap(), &format!("[w{} done]", WAITING_MAX - 1), "the oldest are kept, in order");
        let shown = t.shown();
        assert_eq!(shown.len(), WAITING_MAX + 1);
        assert!(shown.last().unwrap().contains("3 more notes") && shown.last().unwrap().contains("list_threads"), "{shown:?}");
        // Lantern's own message kept back goes first, and the newest note makes room for it, counted.
        t.wait_first("Continue where you left off.");
        assert_eq!(t.waiting.len(), WAITING_MAX);
        assert_eq!(t.waiting[0], "Continue where you left off.");
        assert_eq!(t.skipped, 4);
        assert_eq!(skipped_note(1), "[Lantern: 1 more note from your threads came while this chat waited and was not kept, so as not to grow without end. list_threads shows where each thread is now.]");
        // All of it sent: nothing waits, and nothing more is said.
        t.sent(&t.shown().join("\n\n"));
        assert!(t.waiting.is_empty() && t.skipped == 0 && t.shown().is_empty());
    }
}
