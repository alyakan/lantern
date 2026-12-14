import { isBusy, type Chats } from "../sessions";
import { hasThreads } from "./threads";

/** One chat that goes under a project's coordinator as a thread, and what it is called there. */
export interface CoordinatorMove {
  slot: string;
  name: string;
}

/**
 * What "Start a coordinator" does with the chats of a project: every one of them goes under the coordinator. Only a routine's chat
 * (a scheduled run) stays out, and a chat that is already a thread keeps its own lead (a chat with threads brings them along: the
 * backend and `reparent` flatten them, since threads are one level deep).
 *  - `awake`: moved now, by the backend (its claude is running, with or without a conversation yet).
 *  - `asleep`: moved without waking: it joins as a thread when it next wakes (see `wakeChat`), so a project whose chats have all
 *    gone to sleep doesn't wake them all at once.
 *  - `empty`: nothing said, nothing typed, nothing running: there is nothing to keep, so it is closed rather than left beside
 *    the coordinator as a chat of its own.
 */
export interface CoordinatorMoves {
  awake: CoordinatorMove[];
  asleep: CoordinatorMove[];
  empty: string[];
}

export function coordinatorMoves(chats: Chats, folder: string, own: { routine: (slot: string) => boolean; draft: (slot: string) => boolean; title: (slot: string) => string }): CoordinatorMoves {
  const moves: CoordinatorMoves = { awake: [], asleep: [], empty: [] };
  for (const [slot, s] of Object.entries(chats.slots)) {
    if (s.folder !== folder || chats.agents[slot] || own.routine(slot)) continue;
    const move = { slot, name: own.title(slot) };
    if (s.status === "asleep") {
      // (Asleep chats always have their conversation: that is what wakes.)
      if (s.sessionId) moves.asleep.push(move);
    } else if (!s.sessionId && s.items.length === 0 && !own.draft(slot) && !isBusy(s) && !hasThreads(chats, slot)) moves.empty.push(slot);
    else moves.awake.push(move);
  }
  return moves;
}
