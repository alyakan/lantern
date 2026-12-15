/**
 * The cap on a chat's automatic turns (src-tauri/src/auto_turns.rs counts them): after 30 in a row, turns its threads' notes
 * start with nothing from the user between, the notes wait until the user says Continue (at the Mac or on a phone) or writes
 * to it. The Mac says so with an `auto_paused` event; the window keeps the notes, in order, and sends them once it counts again.
 */

/** What the Mac answers a note it refuses (auto_turns::PAUSED): the window keeps that note, which waits. */
export const PAUSED_REFUSAL = "Paused after 30 turns on its own. Continue?";

/** The state, in plain words. */
export const AUTO_PAUSED = "Paused after 30 turns on its own.";

/** What waits, for the chat's inbox row. */
export const waitingNotes = (n: number) => (n === 0 ? "" : n === 1 ? " A note from its threads waits." : ` ${n} notes from its threads wait.`);

/** The line over the chat's box, with its Continue button. */
export const autoPausedLine = (waiting: number) => `${AUTO_PAUSED}${waitingNotes(waiting)} Continue?`;
