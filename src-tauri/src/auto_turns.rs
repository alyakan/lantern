//! The cap on a chat's automatic turns: turns its threads' notes start, with nothing from the user between. A coordinator
//! answering its threads could otherwise run on unwatched for as long as they keep reporting. After `LIMIT` in a row its
//! notes wait (the window keeps them, in order) until the user says Continue, at the Mac or on a phone, or writes to it.
//!
//! Counted here, in the one place every message goes through (`send_user_message`): the window sends a note only through
//! `take`, and anything a person sends, wherever from, resets it.

use std::collections::HashMap;
use std::sync::Mutex;

/// Automatic turns in a row before a chat's notes wait for the user.
pub const LIMIT: u32 = 30;

/// What the window is told when it sends a note to a chat that has had its `LIMIT` (it keeps the note, which waits).
pub const PAUSED: &str = "Paused after 30 turns on its own. Continue?";

/// Whether a note may start a turn now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Take {
    /// Yes.
    Go,
    /// Yes, and it is the last one before the chat pauses.
    Last,
    /// No: it has had its `LIMIT` in a row.
    Paused,
}

#[derive(Default)]
pub struct AutoTurns {
    turns: Mutex<HashMap<String, u32>>,
}

impl AutoTurns {
    /// One more automatic turn for chat `slot`, if it may have one.
    pub fn take(&self, slot: &str) -> Take {
        let mut turns = self.turns.lock().unwrap();
        let n = turns.entry(slot.to_string()).or_default();
        if *n >= LIMIT {
            return Take::Paused;
        }
        *n += 1;
        if *n == LIMIT { Take::Last } else { Take::Go }
    }

    /// A taken turn that never started (the note couldn't be sent): it doesn't count.
    pub fn give_back(&self, slot: &str) {
        if let Some(n) = self.turns.lock().unwrap().get_mut(slot) {
            *n = n.saturating_sub(1);
        }
    }

    /// The user wrote to chat `slot`, or said Continue: it starts counting again. Whether it was paused.
    pub fn reset(&self, slot: &str) -> bool {
        self.turns.lock().unwrap().remove(slot).is_some_and(|n| n >= LIMIT)
    }

    /// A message reached chat `slot` (see lib::send_user_message): one a person sent (`hooks`: typed at the Mac or on a phone,
    /// or web Claude's work the user ran) starts the count again; Lantern's own (its threads' notes, a carry-on note) doesn't.
    /// Whether it was paused, and so is not any more.
    pub fn sent(&self, slot: &str, hooks: bool) -> bool {
        hooks && self.reset(slot)
    }

    pub fn paused(&self, slot: &str) -> bool {
        self.turns.lock().unwrap().get(slot).is_some_and(|n| *n >= LIMIT)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_takes_thirty_automatic_turns_in_a_row_then_pauses() {
        let t = AutoTurns::default();
        for _ in 1..LIMIT {
            assert_eq!(t.take("s1"), Take::Go);
        }
        assert!(!t.paused("s1"));
        assert_eq!(t.take("s1"), Take::Last);
        assert!(t.paused("s1"));
        assert_eq!(t.take("s1"), Take::Paused);
        assert_eq!(t.take("s1"), Take::Paused, "and stays paused");
        // Another chat counts on its own.
        assert_eq!(t.take("s2"), Take::Go);
    }

    #[test]
    fn a_message_from_the_user_or_continue_starts_the_count_again() {
        let t = AutoTurns::default();
        for _ in 0..LIMIT - 1 {
            t.take("s1");
        }
        assert!(!t.reset("s1"), "not paused yet");
        for _ in 1..LIMIT {
            assert_eq!(t.take("s1"), Take::Go, "29 more after the user's message");
        }
        assert_eq!(t.take("s1"), Take::Last);
        assert!(t.reset("s1"), "it was paused");
        assert_eq!(t.take("s1"), Take::Go);
    }

    #[test]
    fn a_message_from_a_phone_counts_as_the_users_and_lanterns_own_do_not() {
        let t = AutoTurns::default();
        for _ in 0..LIMIT {
            t.take("s1");
        }
        // What lib::send_user_message passes: a phone's message (and the Mac's typed one) has the user's hooks; notes don't.
        assert!(!t.sent("s1", false), "Lantern's own message leaves it paused");
        assert!(t.paused("s1"));
        assert!(t.sent("s1", true), "the phone's message ends the pause");
        assert!(!t.paused("s1"));
        assert_eq!(t.take("s1"), Take::Go);
    }

    #[test]
    fn a_note_that_was_never_sent_does_not_count() {
        let t = AutoTurns::default();
        for _ in 0..LIMIT - 1 {
            t.take("s1");
        }
        assert_eq!(t.take("s1"), Take::Last);
        t.give_back("s1");
        assert!(!t.paused("s1"));
        assert_eq!(t.take("s1"), Take::Last);
    }
}
