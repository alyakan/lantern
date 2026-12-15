import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { api } from "../api";
import { isBusy, type Chats } from "../sessions";
import { CLAUDE, providerIdOf } from "./provider";

/**
 * A chat that has threads moves to another Claude account with all of them. The chat itself goes first; then each thread's
 * claude is started again on the same conversation, one at a time, and only when the thread is at rest: one in the middle of a
 * turn, waiting on the user or with background tasks stays on its old account until that is over. A thread that isn't running
 * has nothing to move: it starts on its coordinator's account when it wakes.
 */

/** A thread that isn't on its coordinator's account (yet). */
export interface Behind {
  /** The account its claude is on: an id, or "" for the default login. */
  on: string;
  why: "moving" | "busy" | "failed";
  error?: string;
}
export type BehindBy = Record<string, Behind>;

/** What a thread's row says about its account, and whether the user can have it tried again. */
export interface AccountLine {
  text: string;
  failed: boolean;
}

export const lineOf = (b: Behind, to: string, name: (id: string) => string): AccountLine =>
  b.why === "failed"
    ? { text: `Still on ${name(b.on)}. It couldn't move to ${name(to)}: ${sentence(b.error)}`, failed: true }
    : { text: b.why === "moving" ? `Moving to ${name(to)}…` : `Still on ${name(b.on)}. It moves to ${name(to)} as soon as it's done.`, failed: false };

const sentence = (text = "it didn't start") => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const quoted = (names: string[]) => {
  const all = names.map((n) => `“${n}”`);
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
};

/**
 * What the coordinator's chat says about the move: that it moved (`moved`), with how many threads, and by name the ones that
 * move later or couldn't.
 */
export function moveWords({ to, threads, behind, moved, name }: { to: string; threads: { slot: string; name: string }[]; behind: BehindBy; moved: boolean; name: (id: string) => string }): { text: string; failed: boolean } | null {
  const busy = threads.filter((t) => behind[t.slot]?.why === "busy");
  const failed = threads.filter((t) => behind[t.slot]?.why === "failed");
  const parts: string[] = [];
  if (moved) parts.push(busy.length || failed.length ? `Moved to ${name(to)}.` : `Moved to ${name(to)}, with ${threads.length === 1 ? "its thread" : `all ${threads.length} of its threads`}.`);
  if (busy.length) parts.push(`${quoted(busy.map((t) => t.name))} ${busy.length === 1 ? "is busy and moves" : "are busy and move"} to ${name(to)} as soon as ${busy.length === 1 ? "it's" : "they're"} done.`);
  for (const t of failed) parts.push(`“${t.name}” couldn't move to ${name(to)} and is still on ${name(behind[t.slot].on)}: ${sentence(behind[t.slot].error)} Try it again in Threads.`);
  return parts.length ? { text: parts.join(" "), failed: failed.length > 0 } : null;
}

/**
 * Whether chat `slot` is a thread that goes where its coordinator goes: one whose coordinator runs on Claude Code, or isn't open
 * (nobody knows, and the Mac thinks the same). Under a coordinator on another provider a thread has no account to follow, and is
 * moved like any chat (lib::set_account and the phone's gateway agree).
 */
export function followsLead(chats: Chats, slot: string): boolean {
  const lead = chats.agents[slot]?.parent;
  if (!lead) return false;
  const s = chats.slots[lead];
  return !s || providerIdOf(s.provider) === CLAUDE;
}

/** A chat's threads that run on Claude Code (an account is Claude Code's login). */
const threadsOn = (chats: Chats, lead: string) =>
  Object.entries(chats.agents).flatMap(([slot, a]) => (a.parent === lead && chats.slots[slot] && providerIdOf(chats.slots[slot].provider) === CLAUDE ? [{ slot, name: a.name }] : []));

interface Options {
  chats: Chats;
  latestChats: MutableRefObject<Chats>;
  /** The account a thread's coordinator is on now. */
  leadAccount: (thread: string) => string;
  name: (id: string) => string;
  /** A thread's claude was started again: the new one counts its cost from nothing. */
  onMoved: (slot: string) => void;
  say: (lead: string, words: { text: string; failed: boolean }) => void;
}

/** How long until a thread that looks at rest, but that the backend found busy, is asked again. */
const AGAIN_MS = 5000;

export function useThreadAccounts({ chats, latestChats, leadAccount, name, onMoved, say }: Options) {
  const [behind, setBehind] = useState<BehindBy>({});
  // Read by the usage listener, which is made once, and by what runs after an await.
  const behindRef = useRef(behind);
  const write = (change: (all: BehindBy) => BehindBy) => {
    behindRef.current = change(behindRef.current);
    setBehind(behindRef.current);
  };
  const put = (slot: string, b: Behind) => write((all) => ({ ...all, [slot]: b }));
  const drop = (slot: string) => write(({ [slot]: _, ...rest }) => rest);
  // Each one starts a claude beside the old one until it is up: one thread at a time, whoever asked.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const asking = useRef(new Set<string>());
  /** What each coordinator's chat was last told, to bring up to date while it still shows it. */
  const said = useRef<Record<string, string>>({});

  const ask = (slot: string): Promise<void> => {
    asking.current.add(slot);
    const turn = line.current.then(async () => {
      const was = behindRef.current[slot];
      const s = latestChats.current.slots[slot];
      if (!was) return;
      // Gone, or asleep in the window: nothing of it runs, and it wakes on its coordinator's account.
      if (!s || s.status === "asleep") return drop(slot);
      try {
        const how = await api.followAccount(slot);
        if (how === "busy") return put(slot, { on: was.on, why: "busy" });
        drop(slot);
        if (how === "moved") onMoved(slot);
      } catch (e) {
        const now = latestChats.current.slots[slot];
        if (!now || now.status === "asleep" || now.status === "ended" || now.agentAsleep) return drop(slot);
        put(slot, { on: was.on, why: "failed", error: typeof e === "string" ? e : e instanceof Error ? e.message : "it didn't start" });
      }
    });
    line.current = turn;
    return turn.finally(() => asking.current.delete(slot));
  };

  const tell = (lead: string, moved: boolean) => {
    const threads = threadsOn(latestChats.current, lead);
    if (!threads.length) return;
    const words = moveWords({ to: leadAccount(threads[0].slot), threads, behind: behindRef.current, moved, name });
    if (!words) return;
    said.current[lead] = words.text;
    say(lead, words);
  };
  /** A thread was asked again on its own: its coordinator's chat is told when that failed, and else only updates what it shows. */
  const askAgain = (slot: string) => {
    const lead = latestChats.current.agents[slot]?.parent;
    void ask(slot).then(() => {
      if (!lead || !latestChats.current.slots[lead]) return;
      const showing = said.current[lead] !== undefined && latestChats.current.slots[lead].banner?.text === said.current[lead];
      const now = behindRef.current[slot]?.why;
      if (now === "failed" || (showing && now !== "busy")) tell(lead, showing);
    });
  };

  /** `slots`' claudes are on account `on` (or each on its own), and their coordinator `lead` is on another now: they follow it. */
  const follow = (lead: string, slots: string[], on: string | ((slot: string) => string), moved: boolean) => {
    const going = slots.filter((slot) => {
      const s = latestChats.current.slots[slot];
      return s && s.status !== "asleep" && providerIdOf(s.provider) === CLAUDE;
    });
    // One that hadn't caught up with the last move is still where it was then.
    for (const slot of going) put(slot, { on: behindRef.current[slot]?.on ?? (typeof on === "string" ? on : on(slot)), why: "moving" });
    void Promise.all(going.map(ask)).then(() => tell(lead, moved));
  };
  const retry = (slot: string) => {
    const b = behindRef.current[slot];
    if (!b || asking.current.has(slot)) return;
    put(slot, { on: b.on, why: "moving" });
    askAgain(slot);
  };

  const sweep = useRef(() => {});
  sweep.current = () => {
    for (const [slot, b] of Object.entries(behindRef.current)) {
      if (asking.current.has(slot)) continue;
      const s = chats.slots[slot];
      if (!s || !chats.agents[slot] || s.status === "asleep") drop(slot);
      else if (b.why === "busy" && s.status !== "starting" && !isBusy(s) && s.backgroundTasks.length === 0) askAgain(slot);
      // Started again some other way (its Permissions, a restart): that put it on its coordinator's account. Looked at again.
      else if (b.why === "failed" && (s.status === "starting" || s.status === "ended" || s.agentAsleep)) put(slot, { on: b.on, why: "busy" });
    }
  };
  const waiting = Object.values(behind).some((b) => b.why !== "moving");
  useEffect(() => {
    if (waiting) sweep.current();
  }, [chats, waiting]);
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => sweep.current(), AGAIN_MS);
    return () => clearInterval(id);
  }, [waiting]);

  /** `slots` no longer follow a coordinator (it left Claude Code): what was still to move them is dropped, and they stay where they are. */
  const forget = (slots: string[]) => {
    for (const slot of slots) if (behindRef.current[slot]) drop(slot);
  };

  return { behind, behindRef, follow, forget, retry, threadsOn: (lead: string) => threadsOn(chats, lead) };
}
