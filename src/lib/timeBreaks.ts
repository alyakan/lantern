import type { ChatItem } from "../store";

/**
 * How long a chat rests before the next message says the time over it. A quarter of an hour: most messages follow the last
 * words within a few minutes (they are one burst, whose time is known), so about one in seven gets a time.
 */
export const BREAK_MS = 15 * 60_000;

/**
 * Which messages have the time over them, and what it is: the chat's first, one that comes after a rest, and the first of a
 * new day (the phone's rule, see Timeline.swift). The rest is counted from the last thing said, yours or Claude's, so a long
 * turn is no rest. Another agent's words to a thread have no time the window knows.
 */
export function timeBreaks(items: ChatItem[]): Map<string, number> {
  const breaks = new Map<string, number>();
  let last: number | null = null;
  for (const it of items) {
    if ((it.type !== "user" && it.type !== "assistant") || it.at === undefined) continue;
    if (it.type === "user") {
      if (it.from !== undefined) continue;
      if (last === null || it.at - last >= BREAK_MS || (it.at > last && new Date(it.at).toDateString() !== new Date(last).toDateString())) breaks.set(it.id, it.at);
    }
    last = Math.max(last ?? it.at, it.at);
  }
  return breaks;
}
