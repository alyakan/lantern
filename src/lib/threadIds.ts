import type { ChatItem } from "../store";
import { FIRST_SLOT, type Chats } from "../sessions";

/**
 * Agents call their threads by the short ids their tools use ("w1", "s56"), which mean nothing to the person reading. Where
 * a message is drawn, an id of one of the chat's threads shows as that thread's title; the message itself is kept as written.
 * The phone's is ThreadIds.swift.
 */
export interface ThreadRef {
  slot: string;
  name: string;
}
/** What each id in this chat's messages means. */
export type ThreadIds = ReadonlyMap<string, ThreadRef>;

const ID = "[ws]\\d+";
/** Ids on their own, or a few with slashes between ("w1/w2"): never part of a word, a path, a branch or a file name. */
const RUN = new RegExp(`(?<![\\w/.@#~=\\\\-])${ID}(?:/${ID})*(?![\\w/\\\\=@-]|\\.\\w)`, "g");

export type Piece = string | (ThreadRef & { id: string });

/** A text cut at the ids it names; just the text when it names none. */
export function splitThreadIds(text: string, ids: ThreadIds): Piece[] {
  if (!ids.size) return [text];
  const out: Piece[] = [];
  let from = 0;
  for (const m of text.matchAll(RUN)) {
    const run = m[0].split("/");
    // "w1/notes" is a path; so may be "s1/w1" when one of them is no thread.
    if (!run.every((id) => ids.has(id))) continue;
    if (m.index > from) out.push(text.slice(from, m.index));
    run.forEach((id, i) => {
      if (i) out.push("/");
      out.push({ id, ...ids.get(id)! });
    });
    from = m.index + m[0].length;
  }
  if (from < text.length || !out.length) out.push(text.slice(from));
  return out;
}

const OPEN = `["“'‘]?`;
const CLOSE = `["”'’]?`;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `before` ends by naming the thread whose id comes next in brackets (`"Login form" (`): how many characters say it. */
export function namedBefore(before: string, name: string): number {
  return new RegExp(`(?<![\\p{L}\\p{N}])${OPEN}${escaped(name)}${CLOSE}\\s*\\($`, "u").exec(before)?.[0].length ?? 0;
}
/** The same for a title after the id (`w1 (Login form)`, `w1 "Login form"`). */
export function namedAfter(after: string, name: string): number {
  return new RegExp(`^\\s*(?:\\(${OPEN}${escaped(name)}${CLOSE}\\)|["“]${escaped(name)}["”])`, "u").exec(after)?.[0].length ?? 0;
}

/** The pieces with a title said beside its id said once: `"Login form" (w1)` is the thread, not its title twice. */
export function onceEach(pieces: Piece[]): Piece[] {
  const out = [...pieces];
  for (let i = 0; i < out.length; i++) {
    const p = out[i];
    if (typeof p === "string" || !("id" in p)) continue;
    const before = out[i - 1];
    const after = out[i + 1];
    const said = typeof before === "string" && typeof after === "string" && after.startsWith(")") ? namedBefore(before, p.name) : 0;
    if (said) {
      out[i - 1] = (before as string).slice(0, -said);
      out[i + 1] = (after as string).slice(1);
    } else if (typeof after === "string") {
      const again = namedAfter(after, p.name);
      if (again) out[i + 1] = after.slice(again);
    }
  }
  return out.filter((p) => p !== "");
}

/** The text with titles for ids, where nothing in it can be pressed (a button's own words, a question's). */
export const withThreadTitles = (text: string, ids: ThreadIds): string =>
  onceEach(splitThreadIds(text, ids))
    .map((p) => (typeof p === "string" ? p : p.name))
    .join("");

const NOTE = new RegExp(`^\\[Lantern: [^"]*"(.+?)" \\((${ID})\\)(?: as thread (${ID}))?`);
const STARTED = new RegExp(`^Started thread (${ID}) \\("(.+?)"\\)`);
const LISTED = new RegExp(`^(?:- )?(${ID}) "(.+?)"(?: —|:)`, "gm");

const said = new WeakMap<ChatItem, [id: string, name: string][]>();
/** The ids one item gives with their names: Lantern's own words only (its notes, its thread tools' answers), never an agent's. */
function saidIn(it: ChatItem): [string, string][] {
  const known = said.get(it);
  if (known) return known;
  const out: [string, string][] = [];
  if (it.type === "user" && it.text.includes("[Lantern: ")) {
    for (const part of it.text.split(/\n\n+/)) {
      const m = NOTE.exec(part);
      // A suggested thread's own id isn't a thread's; the one it was started as is.
      if (m) {
        if (m[3]) out.push([m[3], m[1]]);
        else if (!/^\[Lantern: [^"]*suggested thread "/.test(part)) out.push([m[2], m[1]]);
      }
    }
  } else if (it.type === "tool" && it.output) {
    const started = it.name.endsWith("start_thread") ? STARTED.exec(it.output) : null;
    if (started) out.push([started[1], started[2]]);
    if (it.name.endsWith("list_threads")) for (const m of it.output.matchAll(LISTED)) out.push([m[1], m[2]]);
  }
  said.set(it, out);
  return out;
}

/**
 * The ids chat `slot`'s messages can name: its threads (for a thread, those of the chat that started it). A thread that came
 * back after a restart has a new id, and older messages still have the one it had: that is known by the name Lantern gave
 * with it, when it gave the id only one name and one thread has that name now. Null for a chat with no threads.
 */
export function threadIdsOf(chats: Chats, slot: string): ThreadIds | null {
  const lead = chats.agents[slot]?.parent ?? slot;
  const threads = Object.entries(chats.agents).flatMap(([s, a]) => (a.parent === lead && chats.slots[s] ? [{ slot: s, name: a.name }] : []));
  if (!threads.length) return null;
  const names = new Map<string, Set<string>>();
  for (const from of new Set([lead, slot])) {
    for (const it of chats.slots[from]?.items ?? []) for (const [id, name] of saidIn(it)) names.set(id, (names.get(id) ?? new Set()).add(name));
  }
  const ids = new Map<string, ThreadRef>();
  for (const [id, given] of names) {
    const now = given.size === 1 ? threads.filter((t) => given.has(t.name)) : [];
    if (now.length === 1) ids.set(id, now[0]);
  }
  // An id in use now means that thread. Only the window's first chat has the same id at every launch: what Lantern said decides.
  for (const t of threads) if (t.slot !== FIRST_SLOT || !names.has(t.slot)) ids.set(t.slot, t);
  return ids;
}

/** Where the last chat's number is kept, so no id is ever another chat's: an old message's "s56" can't come to mean a new thread. */
const LAST = "lantern.lastSlot";
/** Above any number handed out before they were kept. */
const FRESH = 1000;

/** The number to count chats on from. */
export function lastSlot(store: Pick<Storage, "getItem"> = localStorage): number {
  const n = Number(store.getItem(LAST));
  return Number.isSafeInteger(n) && n >= FRESH ? n : FRESH;
}
export function keepSlot(n: number, store: Pick<Storage, "setItem"> = localStorage): void {
  try {
    store.setItem(LAST, String(n));
  } catch {
    // Not kept: the next launch counts from the last one that was.
  }
}
