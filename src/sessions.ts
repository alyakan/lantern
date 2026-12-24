import { endpointChoice } from "./lib/provider";
import { hasPendingPrompt, initialState, reducer, type Action, type State, type Status } from "./store";
import type { UiEvent } from "./types";
import { postText } from "./lib/chatHooks";
import { waitsForTurnEnd } from "./lib/midTurn";
import { batchOf } from "./lib/images";
import { wordsOf } from "./lib/images";

/** A worker agent: whose it is and where it works (told by the main agent's `agent_spawned`). */
export interface AgentMeta {
  /** The main agent's slot. */
  parent: string;
  name: string;
  brief: string;
  folder: string;
  /** The worker's own branch, when it has a worktree. */
  branch: string | null;
  base: string | null;
  isolation: "worktree" | "shared";
  /** It reads only, in a worktree of its own: a thread saved that way before roles were gone (a Reviewer's). A shared one reads only anyway. */
  readOnly?: boolean;
  /** The model it was started on, when one was asked for; absent, it runs on its project's preset like any chat there. */
  model?: string;
  /** Taken off the canvas by the user: it keeps working, and comes back by itself when it needs them. Absent: on the canvas. */
  hidden?: boolean;
  /** The user's own chat, moved under a coordinator: it runs as the chat it was started as (never told it is a thread). */
  adopted?: boolean;
  /** When the user marked it resolved (ms): it folds away under Resolved until they reopen it. */
  resolved?: number;
}

/**
 * Every open chat, by slot id, and which one is on screen. Each chat is a full `State` driven by the same reducer;
 * events and async results are routed to the chat they belong to, so a background chat keeps streaming.
 */
export interface Chats {
  active: string;
  slots: Record<string, State>;
  /** The chats that are workers of an orchestra, by slot, in the order they were started. */
  agents: Record<string, AgentMeta>;
}

export type ChatsAction =
  /** Applies `action` to one chat. */
  | { type: "in"; slot: string; action: Action }
  /** A new, empty chat that inherits the app-wide bits (claude's path, the permission mode) from the active one. */
  | { type: "add"; slot: string }
  | { type: "activate"; slot: string }
  | { type: "remove"; slot: string }
  /** A restored chat is a worker of an open main agent again (the backend adopted it): its tether and notes come back. */
  | { type: "adopt"; slot: string; meta: AgentMeta }
  /** A chat with threads was moved under a coordinator: threads are one level deep, so its threads report to the coordinator now. */
  | { type: "reparent"; from: string; to: string }
  /** A worker is taken off the canvas, or put back on it. */
  | { type: "set_hidden"; slot: string; hidden: boolean }
  /** Chats the user had moved under a coordinator that is closing: they are chats of their own again. */
  | { type: "release"; slots: string[] }
  /** A thread is marked resolved (done: it folds away), or reopened. */
  | { type: "set_resolved"; slot: string; resolved: boolean; at?: number }
  /** A worker was closed from its card: its chat goes, and if it was on screen the main agent is. */
  | { type: "close_agent"; slot: string }
  /**
   * Chats closed from the sidebar, the one on screen too: the project's other chat (else any other) takes its place, or
   * `fresh`, a new empty chat (the start screen), when none is left.
   */
  | { type: "close"; slots: string[]; fresh: string };

export const FIRST_SLOT = "s1";

export function initialChats(first: State = initialState): Chats {
  return { active: FIRST_SLOT, slots: { [FIRST_SLOT]: first }, agents: {} };
}

/**
 * The main agent started a worker: its chat opens now, already working on its brief, because the worker's own events
 * (tagged with its slot) start arriving before anything else could create it.
 */
function spawnWorker(chats: Chats, main: string, ev: Extract<UiEvent, { kind: "agent_spawned" }>): Chats {
  if (chats.slots[ev.worker]) return chats;
  const parent = chats.slots[main] ?? initialState;
  const worker: State = {
    ...initialState,
    claudePath: parent.claudePath,
    mode: ev.mode,
    // An endpoint is a provider of its own here, as it is for a chat started on one: it names the thread, and it wakes there.
    provider: ev.provider ? (ev.endpoint ? { ...ev.provider, id: endpointChoice(ev.endpoint) } : ev.provider) : null,
    folder: ev.folder,
    status: "running",
    thinking: true,
    seq: 1,
    items: [{ type: "user", id: "u1", text: ev.brief, at: Date.now(), from: "main agent" }],
  };
  const meta: AgentMeta = { parent: main, name: ev.name, brief: ev.brief, folder: ev.folder, branch: ev.branch, base: ev.base, isolation: ev.isolation, ...(ev.model ? { model: ev.model } : {}) };
  return { ...chats, slots: { ...chats.slots, [ev.worker]: worker }, agents: { ...chats.agents, [ev.worker]: meta } };
}

/** A message to the chat from the user or from its lead: a turn begins, as opposed to Claude carrying on by itself. */
function startsTurn(action: Action): boolean {
  if (action.type === "user_sent") return true;
  if (action.type !== "ui_event") return false;
  const ev = action.event;
  return ev.kind === "agent_message" || (ev.kind === "user_text" && postText(ev.text) === null);
}

export function chatsReducer(chats: Chats, action: ChatsAction): Chats {
  switch (action.type) {
    case "in": {
      const current = chats.slots[action.slot];
      if (!current) return chats; // closed while a request was in flight
      const inner = action.action;
      if (inner.type === "ui_event" && inner.event.kind === "agent_spawned") return spawnWorker(chats, action.slot, inner.event);
      const next = reducer(current, inner);
      const slots = { ...chats.slots, [action.slot]: next };
      // A resolved thread that gets a new message (its lead wrote to it, or the user did, in its own chat or from the phone) is
      // active work, not done: it leaves Resolved. Claude running on its own (a hook's note, compaction, a background task's
      // report) is not a new message. Mac and phone both read this flag, so the one place clears it for both.
      const meta = chats.agents[action.slot];
      if (meta?.resolved && next.status === "running" && current.status !== "running" && startsTurn(inner)) {
        const { resolved: _, ...rest } = meta;
        return { ...chats, slots, agents: { ...chats.agents, [action.slot]: rest } };
      }
      return { ...chats, slots };
    }
    case "add": {
      const from = chats.slots[chats.active] ?? initialState;
      const fresh: State = { ...initialState, claudePath: from.claudePath, mode: from.mode, status: "no_folder" };
      return { ...chats, slots: { ...chats.slots, [action.slot]: fresh } };
    }
    case "activate":
      return chats.slots[action.slot] ? { ...chats, active: action.slot } : chats;
    case "adopt":
      return chats.slots[action.slot] && chats.slots[action.meta.parent] ? { ...chats, agents: { ...chats.agents, [action.slot]: action.meta } } : chats;
    case "reparent": {
      if (!chats.slots[action.to] || action.from === action.to) return chats;
      const moving = Object.entries(chats.agents).filter(([, meta]) => meta.parent === action.from);
      if (moving.length === 0) return chats;
      return { ...chats, agents: { ...chats.agents, ...Object.fromEntries(moving.map(([slot, meta]) => [slot, { ...meta, parent: action.to }])) } };
    }
    case "set_hidden": {
      const meta = chats.agents[action.slot];
      if (!meta || !!meta.hidden === action.hidden) return chats;
      const { hidden: _, ...rest } = meta;
      return { ...chats, agents: { ...chats.agents, [action.slot]: action.hidden ? { ...rest, hidden: true } : rest } };
    }
    case "release": {
      const agents = Object.fromEntries(Object.entries(chats.agents).filter(([slot]) => !action.slots.includes(slot)));
      return Object.keys(agents).length === Object.keys(chats.agents).length ? chats : { ...chats, agents };
    }
    case "set_resolved": {
      const meta = chats.agents[action.slot];
      if (!meta || !!meta.resolved === action.resolved) return chats;
      const { resolved: _, ...rest } = meta;
      return { ...chats, agents: { ...chats.agents, [action.slot]: action.resolved ? { ...rest, resolved: action.at ?? Date.now() } : rest } };
    }
    case "close_agent": {
      const parent = chats.agents[action.slot]?.parent;
      const moved = chats.active === action.slot && parent && chats.slots[parent] ? { ...chats, active: parent } : chats;
      // A merged branch whose agent goes is tidied: its merge card says so instead of offering to.
      const owner = parent ? moved.slots[parent] : undefined;
      const merged = (p: { worker: string; status: string }) => p.worker === action.slot && p.status === "merged";
      const left = parent && owner?.proposals.some(merged) ? { ...moved, slots: { ...moved.slots, [parent]: { ...owner, proposals: owner.proposals.map((p) => (merged(p) ? { ...p, tidied: true } : p)) } } } : moved;
      return chatsReducer(left, { type: "remove", slot: action.slot });
    }
    case "close": {
      const gone = action.slots.filter((slot) => chats.slots[slot]);
      if (gone.length === 0) return chats;
      let left = chats;
      if (gone.includes(chats.active)) {
        const rest = Object.keys(chats.slots).filter((slot) => !gone.includes(slot));
        const folder = chats.slots[chats.active].folder;
        const next = rest.find((slot) => !chats.agents[slot] && chats.slots[slot].folder === folder) ?? rest.find((slot) => !chats.agents[slot]) ?? rest[0];
        left = next ? { ...chats, active: next } : chatsReducer(chatsReducer(chats, { type: "add", slot: action.fresh }), { type: "activate", slot: action.fresh });
      }
      return gone.reduce((all, slot) => chatsReducer(all, { type: "remove", slot }), left);
    }
    case "remove": {
      if (action.slot === chats.active || !chats.slots[action.slot]) return chats;
      const { [action.slot]: _, ...rest } = chats.slots;
      const { [action.slot]: __, ...agents } = chats.agents;
      return { ...chats, slots: rest, agents };
    }
  }
}

/**
 * The notes to send now: each main agent's pending ones, joined into one message, once it is idle, unless it has had its cap
 * of automatic turns in a row (`autoPaused`, lib/autoTurns.ts): then they wait, in order, for the user's Continue or message.
 * `justSent`: chats that were sent something in this same pass (their queue), which `slots` still shows idle: a second
 * message would start a second turn on top of it.
 */
export function wakesToSend(slots: Record<string, State>, justSent: ReadonlySet<string> = new Set()): { slot: string; text: string }[] {
  return Object.entries(slots)
    .filter(([slot, s]) => !justSent.has(slot) && s.wakes.length > 0 && s.status === "idle" && !s.autoPaused)
    .map(([slot, s]) => ({ slot, text: s.wakes.join("\n\n") }));
}

/** A chat that must not be closed when the user leaves it: it's working, waiting on them, or has messages queued. */
export function isBusy(s: State): boolean {
  return s.status === "running" || s.queued.length > 0 || hasPendingPrompt(s.items);
}

/** How a background chat reads in the menu. `draft`: text typed in its box but not sent. */
export function chatState(s: State, draft = ""): "running" | "waiting" | "draft" | "done" {
  if (hasPendingPrompt(s.items)) return "waiting";
  if (s.status === "running" || s.status === "starting" || s.queued.length > 0) return "running";
  return draft.trim() ? "draft" : "done";
}

/** The prompt a chat's title is made from: its first message. */
export function firstPrompt(s: State): string | null {
  const first = s.items.find((it) => it.type === "user" && !it.auto);
  if (first?.type !== "user") return null;
  // Its pictures are never named as `[Image #n]`.
  return first.images ? wordsOf(first.text) || "Picture" : first.text;
}

/**
 * The names chats go by, from the two kinds the app keeps apart: `generated` (a summary made from a chat's first prompt, or a
 * routine's name) and `renamed` (what the user typed in Rename, which beats every other name). A project's coordinator is
 * called "Coordinator" however its first turn was summed up, so it takes a generated title from neither; only a name the user
 * gave it. Pass the result as `titles` to `chatTitle` and everything that takes it.
 */
export function displayTitles(slots: Record<string, State>, generated: Record<string, string>, renamed: Record<string, string>): Record<string, string> {
  // (One that is asleep has lost the flag, but its saved place says what it was.)
  const isCoordinator = (s: State) => s.coordinator || (s.asleepSaved?.orchestra?.role === "main" && !!s.asleepSaved.orchestra.coordinator);
  const coordinators = new Set(Object.values(slots).flatMap((s) => (isCoordinator(s) && s.sessionId ? [s.sessionId] : [])));
  const kept = Object.fromEntries(Object.entries(generated).filter(([id]) => !coordinators.has(id)));
  return { ...kept, ...renamed };
}

/** What a chat is called in menus: its title once one is made (`titles`, by session id: see `displayTitles`), until then its first prompt. */
export function chatTitle(s: State, titles: Record<string, string> = {}): string {
  // The first message in memory is the chat's own first only once no earlier turns are left unloaded: until then, the name it had.
  const remembered = s.earlierTurns > 0 ? s.asleepTitle : null;
  return (s.sessionId && titles[s.sessionId]) || (s.coordinator ? "Coordinator" : null) || remembered || firstPrompt(s)?.split("\n")[0] || s.asleepTitle || "New chat";
}

/**
 * The queued messages to send now: for each chat whose turn just ended normally (running → idle since `prev`), its queue joined
 * into one; for one that can take again what its claude never read (`resend`), only those, and the rest goes on waiting. What
 * Lantern wrote for a click (`click`) is never joined to what the user typed, and a command goes alone: joined, /clear would
 * take the words behind it with it. The first run of one kind goes, and `rest` waits for the end of the turn that one starts
 * (or, after a /clear, goes back to the box). A command also waits while a message sent mid-turn is still unread: claude takes
 * that one up as a turn of its own, and the command is for after it, not ahead of it (nor refused, that turn having begun).
 */
export function queuesToSend(prev: Record<string, Status>, slots: Record<string, State>): { slot: string; text: string; click: boolean; rest: string[] }[] {
  return Object.entries(slots).flatMap(([slot, s]) => {
    const due = s.status !== "idle" ? [] : prev[slot] === "running" ? s.queued : s.queued.filter((q) => s.resend.includes(q));
    if (!due.length || (s.unheard.length && waitsForTurnEnd(due[0]))) return [];
    const click = s.clicks.includes(due[0]);
    const other = waitsForTurnEnd(due[0]) ? 1 : due.findIndex((q) => s.clicks.includes(q) !== click || waitsForTurnEnd(q));
    // One message carries only so many pictures: the rest of the queue goes when that turn ends.
    const alike = other < 0 ? due : due.slice(0, other);
    const sent = alike.slice(0, batchOf(alike, s.pictures));
    const rest = [...s.queued];
    for (const q of sent) rest.splice(rest.indexOf(q), 1);
    return [{ slot, text: sent.join("\n\n"), click, rest }];
  });
}
