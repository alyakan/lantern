/**
 * The phone's picture of its Mac, built from what the Mac sends: the chat list, what waits on you, and each followed
 * chat's items. Pure, so it is tested without React Native.
 *
 * Applying anything twice changes nothing: a catch-up (Reset) can overlap with live events, so every item has an id
 * (a block's, a step's, a prompt's) and events at or below a chat's last number are skipped. A Reset's first page
 * starts the chat over. A message the phone sent shows at once and is replaced by the Mac's copy when it comes back
 * (matched by the id the phone gave it).
 */
import type { RemoteAccountPlan } from "../protocol/generated/RemoteAccountPlan";
import type { RemoteChat } from "../protocol/generated/RemoteChat";
import type { RemoteCommand } from "../protocol/generated/RemoteCommand";
import type { RemoteDesk } from "../protocol/generated/RemoteDesk";
import type { RemoteWork } from "../protocol/generated/RemoteWork";
import type { RemoteWebCard } from "../protocol/generated/RemoteWebCard";
import type { RemoteSingle } from "../protocol/generated/RemoteSingle";
import type { RemoteTodo } from "../protocol/generated/RemoteTodo";
import type { RemoteEvent } from "../protocol/generated/RemoteEvent";
import type { Waiting } from "../protocol/generated/Waiting";
import type { Pushed } from "../net/session";
import { keepEnd } from "../view/shell";

export interface FileEdit {
  path: string;
  created: boolean;
  added: number;
  removed: number;
}

export type Item =
  | { kind: "user"; id: string; text: string; at: number | null; sentBy: string | null; sending?: boolean; failed?: string; /** Written while the Mac couldn't be reached: it goes once the Mac is back. */ held?: boolean; /** It waited, and the Mac came back as another run: not sent, and not to be sent again from here. */ stale?: boolean; /** How many photos went with it. */ images?: number; /** Where this phone has them, when it sent them in this run (they are not sent back: another time it is only the count). */ thumbs?: string[]; /** The first message of a chat this phone started: the Mac's copy carries no client id, and takes its place all the same. */ opening?: boolean }
  | { kind: "assistant"; id: string; text: string; streaming: boolean }
  | { kind: "step"; id: string; name: string; summary: string; done: boolean; isError: boolean; edits: FileEdit[]; tests: { passed: number; failed: number; skipped: number } | null }
  | { kind: "prompt"; id: string; toolName: string; input: unknown; state: "open" | "allowed" | "denied" | "withdrawn"; by: string | null; /** What this phone answered a question with. */ answer?: string }
  | { kind: "desktop"; id: string; what: string }
  /** `stopped`: the person ended the turn (here, on the Mac, or wherever); it is not a failure, whatever errors it left behind. */
  | { kind: "turn"; id: string; isError: boolean; stopped?: boolean; result: string | null; durationMs: number | null }
  /** The user's post-hook was sent after Claude's answer: what Claude says and does after this, to the turn's end, is the hook's. */
  | { kind: "hook"; id: string; text: string }
  /** Where the conversation was compacted: `running` while it is (a minute or so), `done` once it was, `ended` when the turn ended without it. */
  | { kind: "compact"; id: string; state: "running" | "done" | "ended" }
  /** A command started from this phone's terminal: what it printed (raw, cleaned when shown), and how it stands. */
  | { kind: "shell"; id: string; command: string; output: string; status: "running" | "done" | "failed" | "stopped"; code: number | null; /** It is reading a secret (a password): what is typed in reply is hidden. */ secret: boolean };

/** The subscription's five-hour window, as the Mac last said it (the account's, the same in every chat). */
export interface PlanUsage {
  updatedAt?: number;
  /** 0 to 1. */
  used: number;
  /** Unix seconds. */
  resetsAt: number | null;
  status: string;
  /** The weekly window, when the Mac says it (an older Mac doesn't). */
  week?: { used: number; resetsAt: number | null };
  /** The other Claude accounts' limits, each named (a Mac that keeps them apart says them; the fields above are the default login's). */
  accounts?: RemoteAccountPlan[];
  /** The default login hasn't said its limits (every chat so far ran on another account): only `accounts` is read. */
  defaultUnseen?: boolean;
}

export interface ChatView {
  items: Item[];
  /** What claude offers after a "/" in this chat (empty until the Mac says, and for a Mac that can't). */
  commands: RemoteCommand[];
  /** The plan Claude keeps, as it last wrote it. */
  todos: RemoteTodo[];
  /** The tokens the chat holds, and its model's context size when the Mac has said it. */
  context: { tokens: number; window: number | null } | null;
  /** What the chat still runs in the background (a dev server, a subagent): each one's description (empty for a Mac that can't say). */
  background: string[];
  /** The number of the last event applied (in `epoch`). */
  seq: number;
  /** Earlier turns not loaded yet (Request::Earlier brings them). */
  hidden: number;
  thinking: boolean;
  /** A Reset in progress: pages after the first add to it. */
  resetting: boolean;
  /** How many events a catch-up covered when this phone had followed the chat before (0: none, or the first time). */
  caughtUp: number;
  /** Whether the Mac has sent the chat's history yet (what tells an empty chat from one still loading). */
  loaded: boolean;
  /** Why asking for the chat's history failed, while it has not come (null: nothing wrong, or not asked). */
  loadError: string | null;
  /** The person stopped this turn: what the interrupt leaves behind (an error result on a step, and on the turn) is the stop's. */
  stopping: boolean;
}

/**
 * A chat this phone asked the Mac to start, kept here (not on its page) so it is never lost: going back to the chats shows it
 * as a row, starting or not sent, until its chat is in the Mac's list. The first message goes into the chat once the Mac has
 * made it, as any message does, and what was sent from its page meanwhile goes after it.
 */
export interface ChatStart {
  /** The phone's name for it: asked again by it, the Mac answers with the chat it made, never a second one. */
  id: string;
  /** The project's folder, and its name as the sheet showed it. */
  project: string;
  projectName: string;
  /** The first message. */
  text: string;
  /** Where this phone has the photos that go with it. */
  thumbs: string[];
  at: number;
  /** The chat the Mac made for it, once it has (it stays here until the Mac lists it). */
  slot: string | null;
  /** Why the Mac didn't make it (null: it is being made). */
  problem: string | null;
  /** Sent from its page before the chat was there, in order: they go after the first message. */
  queued: string[];
}

export interface State {
  chats: RemoteChat[];
  /** The chats this phone asked for that the Mac hasn't listed yet, oldest first. */
  starts: ChatStart[];
  /**
   * When each chat that is working started, as the Mac's `active_at` stood when this phone first saw it working. A working chat's
   * `active_at` moves with every event, so Home orders the working chats by this instead, which holds still while they work.
   */
  workingSince: Record<string, number>;
  waiting: Waiting[];
  /** Whether the Mac has sent the chat list, and what waits on this phone, at least once (what tells "none" from "not yet"). */
  chatsLoaded: boolean;
  waitingLoaded: boolean;
  views: Record<string, ChatView>;
  /** The subscription's usage, once a Mac that can say has said it. */
  plan: PlanUsage | null;
  providerUsage: Record<string, import("../protocol/generated/ProviderUsage").ProviderUsage>;
  /** The Mac's run the numbers in `views` belong to (its Welcome's). */
  epoch: number | null;
  /** The Desk as the Mac's window has it, once a Mac that has one has said (null: not yet, or a Mac without). */
  desk: RemoteDesk | null;
  /** Your work as the Mac's window has it, once a Mac that has it has said (null: not yet, or a Mac without). */
  work: RemoteWork | null;
  /** The work web Claude sent that waits for the user's Run, oldest first (empty from a Mac without web Claude). */
  webCards: RemoteWebCard[];
  /** The Mac's One project: Home lists only its chats (null: every project, or a Mac that doesn't say). */
  single: RemoteSingle | null;
}

/** Keeps when each working chat was first seen working, and forgets the ones that are not working (their next time is a new start). */
function workingSince(before: Record<string, number>, chats: RemoteChat[]): Record<string, number> {
  const next: Record<string, number> = {};
  for (const c of chats) if (c.status === "working") next[c.slot] = before[c.slot] ?? c.active_at;
  const same = Object.keys(next).length === Object.keys(before).length && Object.keys(next).every((k) => before[k] === next[k]);
  return same ? before : next;
}

export const initialState: State = { chats: [], starts: [], workingSince: {}, waiting: [], chatsLoaded: false, waitingLoaded: false, views: {}, plan: null, providerUsage: {}, epoch: null, desk: null, work: null, webCards: [], single: null };

export const emptyView: ChatView = { items: [], commands: [], todos: [], context: null, background: [], seq: 0, hidden: 0, thinking: false, resetting: false, caughtUp: 0, loaded: false, loadError: null, stopping: false };

export type Action =
  | { type: "welcome"; epoch: number }
  | { type: "pushed"; msg: Pushed }
  | { type: "waiting"; list: Waiting[]; /** Prompts visible before this pending-list request began; newer prompts are untouched. */ observedPrompts?: Record<string, string[]> }
  /** The Desk, as the Mac answered when asked (it pushes it too, as it changes). */
  | { type: "desk"; desk: RemoteDesk }
  /** Your work, as the Mac answered when asked (it pushes it too, as it changes). */
  | { type: "work"; work: RemoteWork }
  /** Web Claude's cards, as the Mac answered when asked (it pushes them too, as they change). */
  | { type: "webCards"; cards: RemoteWebCard[] }
  | { type: "sending"; slot: string; clientId: string; text: string; at: number; /** Where the pictures it carries are (to show them while it goes). */ thumbs?: string[]; /** A new chat's first message (see the item's `opening`). */ opening?: boolean }
  | { type: "held"; slot: string; clientId: string; text: string; at: number }
  | { type: "send_failed"; slot: string; clientId: string; error: string; /** See the item's `stale`. */ stale?: boolean }
  /** The chat's history was asked for (again), or the asking failed. */
  | { type: "load_started"; slot: string }
  | { type: "load_failed"; slot: string; why: string }
  /** What this phone answered a question with, to show beside it afterwards (the Mac's events don't carry it). */
  | { type: "answered_with"; slot: string; requestId: string; text: string }
  | { type: "earlier"; slot: string; events: RemoteEvent[]; hidden: number }
  /** A chat closed a while ago: its messages are let go (opening it again asks the Mac for them). */
  | { type: "forget"; slot: string }
  /** A chat asked of the Mac (see ChatStart), made, not made (with why), asked again, sent to meanwhile, or let go. */
  | { type: "start_added"; start: ChatStart }
  | { type: "start_made"; id: string; slot: string }
  | { type: "start_failed"; id: string; problem: string }
  | { type: "start_again"; id: string }
  | { type: "start_queued"; id: string; text: string }
  | { type: "start_gone"; id: string };

/** The starts with `id` changed by `f` (the state as it was when there is none). */
function onStart(state: State, id: string, f: (s: ChatStart) => ChatStart): State {
  if (!state.starts.some((s) => s.id === id)) return state;
  return { ...state, starts: state.starts.map((s) => (s.id === id ? f(s) : s)) };
}

/** The starts still to show once the Mac lists `chats`: one whose chat is listed is that chat now. */
const unlisted = (starts: ChatStart[], chats: RemoteChat[]) => (starts.some((s) => s.slot !== null && chats.some((c) => c.slot === s.slot)) ? starts.filter((s) => s.slot === null || !chats.some((c) => c.slot === s.slot)) : starts);

/** The client id a message's `sent_by` ends with ("phone-…:<client id>"). */
const clientIdOf = (sentBy: string | null) => (sentBy?.includes(":") ? sentBy.slice(sentBy.lastIndexOf(":") + 1) : null);

function upsert(items: Item[], item: Item, merge?: (old: Item) => Item): Item[] {
  const i = items.findIndex((it) => it.kind === item.kind && it.id === item.id);
  if (i < 0) return [...items, item];
  const next = items.slice();
  next[i] = merge ? merge(items[i]) : item;
  return next;
}

function updateById<K extends Item["kind"]>(items: Item[], kind: K, id: string, f: (it: Extract<Item, { kind: K }>) => Item): Item[] {
  return items.map((it) => (it.kind === kind && it.id === id ? f(it as Extract<Item, { kind: K }>) : it));
}

/** The step a file edit or test run belongs to (one that started it, or a new one when catching up mid-turn). */
function onStep(items: Item[], id: string, f: (s: Extract<Item, { kind: "step" }>) => Item): Item[] {
  const has = items.some((it) => it.kind === "step" && it.id === id);
  const base: Item[] = has ? items : [...items, { kind: "step", id, name: "", summary: "", done: false, isError: false, edits: [], tests: null }];
  return updateById(base, "step", id, f);
}


/** A compaction still running (see the "compact" item). */
const compacting = (it: Item): it is Extract<Item, { kind: "compact" }> => it.kind === "compact" && it.state === "running";

/**
 * A new compaction's id: named for the message that began its turn, like the turn's end, so an earlier page (built on its own)
 * never names one the same as a later page's. A second one in the same turn is numbered.
 */
function compactId(items: Item[]): string {
  const began = [...items].reverse().find((it) => it.kind === "user");
  const base = `compact-${began?.id ?? "start"}`;
  const taken = items.filter((it) => it.kind === "compact" && (it.id === base || it.id.startsWith(`${base}-`))).length;
  return taken ? `${base}-${taken}` : base;
}

/** One event, applied to a chat's view. */
export function applyEvent(view: ChatView, event: RemoteEvent): ChatView {
  const items = view.items;
  switch (event.kind) {
    case "user_text": {
      const clientId = clientIdOf(event.sent_by);
      // The Mac's copy of a message this phone sent takes its place.
      // The first message of a chat this phone started is sent with the chat, and its copy names no client id: the first one waiting
      // takes it (it is shown from the moment the Mac answers, so the chat is never empty while its copy is on the way).
      let mine = clientId ? items.findIndex((it) => it.kind === "user" && it.id === `local-${clientId}`) : -1;
      if (mine < 0) mine = items.findIndex((it) => it.kind === "user" && !!it.opening && !!it.sending);
      // `images` is null from a Mac that has none to say, and missing from an older one.
      const images = event.images ?? 0;
      const item: Item = { kind: "user", id: clientId ? `local-${clientId}` : `u-${event.at ?? ""}-${event.text.slice(0, 40)}`, text: event.text, at: event.at, sentBy: event.sent_by, ...(images > 0 ? { images } : {}) };
      if (mine >= 0) {
        const next = items.slice();
        // The pictures this phone sent are still where it kept them.
        const kept = items[mine];
        // (An opening message keeps its id too, so its row doesn't come in again.)
        const placed = kept.kind === "user" && kept.opening ? { ...item, id: kept.id } : item;
        next[mine] = kept.kind === "user" && kept.thumbs?.length ? { ...placed, thumbs: kept.thumbs } : placed;
        return { ...view, items: next, thinking: true, stopping: false };
      }
      // A new message is a new turn, whoever sent it: a stop asked for earlier no longer ends this one.
      return { ...view, items: upsert(items, item), thinking: !!event.sent_by, stopping: false };
    }
    case "thinking":
      return { ...view, thinking: true };
    case "text_delta": {
      const existing = items.find((it) => it.kind === "assistant" && it.id === event.block_id);
      // A block already finished (a catch-up had its whole text): a late piece adds nothing.
      if (existing && existing.kind === "assistant" && !existing.streaming) return view;
      return { ...view, thinking: false, items: upsert(items, { kind: "assistant", id: event.block_id, text: event.text, streaming: true }, (old) => ({ ...(old as Extract<Item, { kind: "assistant" }>), text: (old as Extract<Item, { kind: "assistant" }>).text + event.text })) };
    }
    case "assistant_text":
      return { ...view, thinking: false, items: upsert(items, { kind: "assistant", id: event.block_id, text: event.text, streaming: false }) };
    case "tool_started":
      return { ...view, items: upsert(items, { kind: "step", id: event.tool_use_id, name: event.name, summary: event.summary, done: false, isError: false, edits: [], tests: null }, (old) => ({ ...(old as Extract<Item, { kind: "step" }>), name: event.name, summary: event.summary })) };
    // A step the person's Stop cut short ends with an error result: that is the stop's doing, not the work failing.
    case "tool_finished":
      return { ...view, items: onStep(items, event.tool_use_id, (s) => ({ ...s, done: true, isError: event.is_error && !view.stopping })) };
    case "file_edited":
      return {
        ...view,
        items: onStep(items, event.tool_use_id, (s) => ({ ...s, edits: [...s.edits.filter((e) => e.path !== event.path), { path: event.path, created: event.created, added: event.added, removed: event.removed }] })),
      };
    case "tests_ran":
      return { ...view, items: onStep(items, event.tool_use_id, (s) => ({ ...s, tests: { passed: event.passed, failed: event.failed, skipped: event.skipped } })) };
    // The person stopped this turn (on this phone, the Mac, or wherever it was asked for), before the interrupt landed.
    case "turn_stopping":
      return { ...view, stopping: true };
    case "compacting":
      // Claude Code says it started as well as the Mac: one line all the same.
      if (items.some(compacting)) return { ...view, thinking: false };
      return { ...view, thinking: false, items: [...items, { kind: "compact", id: compactId(items), state: "running" }] };
    case "compacted":
      if (items.some(compacting)) return { ...view, items: items.map((it) => (compacting(it) ? { ...it, state: "done" as const } : it)) };
      // A chat caught up from its history (no start was told), or one this phone heard only the end of.
      return { ...view, items: [...items, { kind: "compact", id: compactId(items), state: "done" }] };
    case "turn_done": {
      // A turn is named for the message that began it, so the same end applied twice is one end. A post-hook's turn began with the
      // hook, not a message of the user's: named for that, its end comes after the hook's words (it used to take the answer's end
      // over, and the hook looked as if it ran for ever).
      const began = [...items].reverse().find((it) => it.kind === "user" || it.kind === "hook");
      const done: Item = { kind: "turn", id: `turn-${began?.id ?? "start"}`, isError: event.is_error && !view.stopping, ...(view.stopping ? { stopped: true } : {}), result: event.result, durationMs: event.duration_ms };
      return {
        ...view,
        thinking: false,
        stopping: false,
        context: view.context && event.context_window ? { ...view.context, window: event.context_window } : view.context,
        // A compaction the turn ended without (it failed, or was stopped) no longer says it is compacting.
        items: upsert(items.map((it) => (it.kind === "assistant" && it.streaming ? { ...it, streaming: false } : compacting(it) ? { ...it, state: "ended" as const } : it)), done),
      };
    }
    case "permission_requested":
      return { ...view, items: upsert(items, { kind: "prompt", id: event.request_id, toolName: event.tool_name, input: event.input, state: "open", by: null }, (old) => old) };
    case "permission_withdrawn":
      return { ...view, items: updateById(items, "prompt", event.request_id, (p) => (p.state === "open" ? { ...p, state: "withdrawn" } : p)) };
    case "permission_resolved":
      return { ...view, items: updateById(items, "prompt", event.request_id, (p) => (p.state === "open" || p.state === "withdrawn" ? { ...p, state: event.allow ? "allowed" : "denied", by: event.by } : p)) };
    case "hook_turn": {
      // Named for the message that began the turn, like its end, so the same hook told twice is one.
      const began = [...items].reverse().find((it) => it.kind === "user");
      return { ...view, items: upsert(items, { kind: "hook", id: `hook-${began?.id ?? "start"}`, text: event.text }) };
    }
    case "needs_desktop":
      return { ...view, items: upsert(items, { kind: "desktop", id: `desktop-${event.what}`, what: event.what }) };
    case "session_started":
    case "session_ended":
      // A new claude, or none: nothing it was asking can be answered any more, and nothing it ran goes on.
      return { ...view, thinking: false, background: [], items: items.map((it) => (it.kind === "prompt" && it.state === "open" ? { ...it, state: "withdrawn" } : it)) };
    case "asleep":
      return event.asleep ? { ...view, background: [] } : view;
    case "conversation_reset":
      return { ...view, items: [], todos: [], context: null, hidden: 0, thinking: false };
    case "commands":
      return { ...view, commands: event.commands };
    case "todos":
      return { ...view, todos: event.items };
    case "context":
      return { ...view, context: { tokens: event.tokens, window: event.window ?? view.context?.window ?? null } };
    case "background":
      return { ...view, background: event.tasks };
    case "shell_started":
      return { ...view, items: upsert(items, { kind: "shell", id: event.id, command: event.command, output: "", status: "running", code: null, secret: false }, (old) => old) };
    case "shell_output":
      return { ...view, items: updateById(items, "shell", event.id, (s) => ({ ...s, output: keepEnd(s.output + event.text) })) };
    case "shell_secret":
      return { ...view, items: updateById(items, "shell", event.id, (s) => ({ ...s, secret: event.secret })) };
    case "shell_done":
      return { ...view, items: updateById(items, "shell", event.id, (s) => ({ ...s, status: event.stopped ? "stopped" : event.code === 0 ? "done" : "failed", code: event.code, secret: false })) };
    // An event of a kind this app doesn't know (a newer Mac's): left alone, never a blank chat.
    default:
      return view;
  }
}

const applyAll = (view: ChatView, events: RemoteEvent[]) => events.reduce(applyEvent, view);

/** Prompts that aren't waiting any more leave the home screen's stack. */
function settleWaiting(waiting: Waiting[], slot: string, event: RemoteEvent): Waiting[] {
  if (event.kind === "permission_resolved" || event.kind === "permission_withdrawn") return waiting.filter((w) => !(w.slot === slot && w.request_id === event.request_id));
  if (event.kind === "session_started" || event.kind === "session_ended") return waiting.filter((w) => w.slot !== slot);
  return waiting;
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "start_added":
      return { ...state, starts: [...state.starts.filter((s) => s.id !== action.start.id), action.start] };
    case "start_made":
      return onStart(state, action.id, (s) => ({ ...s, slot: action.slot, problem: null, queued: [] }));
    case "start_failed":
      return onStart(state, action.id, (s) => ({ ...s, problem: action.problem }));
    case "start_again":
      return onStart(state, action.id, (s) => ({ ...s, problem: null }));
    case "start_queued":
      return onStart(state, action.id, (s) => ({ ...s, queued: [...s.queued, action.text] }));
    case "start_gone":
      return state.starts.some((s) => s.id === action.id) ? { ...state, starts: state.starts.filter((s) => s.id !== action.id) } : state;
    case "welcome":
      // Each connection is told the One project afresh (when the Mac has one): until it is, every project shows.
      if (state.epoch === action.epoch) return state.single === null ? state : { ...state, single: null };
      // Another run of Lantern: its numbers start again, so what was followed starts over when subscribed again. A chat made
      // for a start was the last run's: the start is done with (its first message, if it didn't go, says so in that chat).
      return { ...state, epoch: action.epoch, single: null, plan: null, providerUsage: {}, starts: state.starts.filter((s) => s.slot === null), views: Object.fromEntries(Object.entries(state.views).map(([slot, v]) => [slot, { ...v, seq: 0 }])) };
    case "waiting": {
      const views = { ...state.views };
      for (const [slot, ids] of Object.entries(action.observedPrompts ?? {})) {
        const view = views[slot];
        if (!view) continue;
        const observed = new Set(ids);
        const pending = new Set(action.list.filter((w) => w.slot === slot).map((w) => w.request_id));
        views[slot] = { ...view, items: view.items.map((it) => it.kind === "prompt" && it.state === "open" && observed.has(it.id) && !pending.has(it.id) ? { ...it, state: "withdrawn" } : it) };
      }
      return { ...state, views, waitingLoaded: true, waiting: [...action.list].sort((a, b) => a.at - b.at) };
    }
    case "desk":
      return { ...state, desk: action.desk };
    case "work":
      return { ...state, work: action.work };
    case "webCards":
      return { ...state, webCards: action.cards };
    case "sending": {
      const view = state.views[action.slot] ?? emptyView;
      // A new chat whose first message the Mac has already told of: it is there, and isn't shown twice.
      if (action.opening && view.items.some((it) => it.kind === "user" && !it.id.startsWith("local-"))) return state;
      const item: Item = { kind: "user", id: `local-${action.clientId}`, text: action.text, at: action.at, sentBy: null, sending: true, ...(action.thumbs?.length ? { images: action.thumbs.length, thumbs: action.thumbs } : {}), ...(action.opening ? { opening: true } : {}) };
      return { ...state, views: { ...state.views, [action.slot]: { ...view, items: upsert(view.items, item) } } };
    }
    case "held": {
      const view = state.views[action.slot] ?? emptyView;
      const item: Item = { kind: "user", id: `local-${action.clientId}`, text: action.text, at: action.at, sentBy: null, held: true };
      return { ...state, views: { ...state.views, [action.slot]: { ...view, items: upsert(view.items, item) } } };
    }
    case "load_started": {
      const view = state.views[action.slot];
      if (!view || view.loadError === null) return state;
      return { ...state, views: { ...state.views, [action.slot]: { ...view, loadError: null } } };
    }
    case "load_failed": {
      const view = state.views[action.slot] ?? emptyView;
      return { ...state, views: { ...state.views, [action.slot]: { ...view, loadError: action.why } } };
    }
    case "send_failed": {
      const view = state.views[action.slot];
      if (!view) return state;
      return { ...state, views: { ...state.views, [action.slot]: { ...view, items: updateById(view.items, "user", `local-${action.clientId}`, (u) => ({ ...u, sending: false, held: false, failed: action.error, ...(action.stale ? { stale: true } : {}) })) } } };
    }
    case "forget": {
      const view = state.views[action.slot];
      // A message that is still going, or didn't go, is kept: it is what was typed, and the Mac has no copy of it.
      if (!view || view.items.some((it) => it.kind === "user" && (it.sending || it.held || !!it.failed))) return state;
      const { [action.slot]: _, ...views } = state.views;
      return { ...state, views };
    }
    case "answered_with": {
      const view = state.views[action.slot];
      if (!view) return state;
      return { ...state, views: { ...state.views, [action.slot]: { ...view, items: updateById(view.items, "prompt", action.requestId, (p) => ({ ...p, answer: action.text })) } } };
    }
    case "earlier": {
      const view = state.views[action.slot] ?? emptyView;
      const earlier = applyAll({ ...emptyView }, action.events).items.map((it) => {
        if (it.kind !== "prompt") return it;
        const current = view.items.find((item) => item.kind === "prompt" && item.id === it.id);
        return current?.kind === "prompt" && current.state !== "open" ? current : it;
      });
      return { ...state, views: { ...state.views, [action.slot]: { ...view, hidden: action.hidden, items: [...earlier, ...view.items.filter((it) => !earlier.some((e) => e.kind === it.kind && e.id === it.id))] } } };
    }
    case "pushed": {
      const msg = action.msg;
      switch (msg.type) {
        case "chats":
          return { ...state, chatsLoaded: true, chats: msg.chats, workingSince: workingSince(state.workingSince, msg.chats), starts: unlisted(state.starts, msg.chats) };
        case "desk":
          return { ...state, desk: msg.desk };
        case "work":
          return { ...state, work: msg.work };
        case "web_cards":
          return { ...state, webCards: msg.cards };
        case "single":
          return { ...state, single: msg.single };
        case "provider_usage":
          return { ...state, providerUsage: Object.fromEntries(msg.usage.map(p => [p.provider, p])) };
        case "plan":
          return { ...state, plan: { ...(msg.updated_at ? { updatedAt: msg.updated_at } : {}), used: msg.used, resetsAt: msg.resets_at, status: msg.status, ...(typeof msg.week_used === "number" ? { week: { used: msg.week_used, resetsAt: msg.week_resets_at ?? null } } : {}), ...(msg.accounts?.length ? { accounts: msg.accounts } : {}), ...(msg.default_unseen ? { defaultUnseen: true } : {}) } };
        // A message of a kind this app doesn't know (a newer Mac's): left alone.
        default:
          return state;
        case "event": {
          const view = state.views[msg.slot] ?? emptyView;
          const waiting = settleWaiting(state.waiting, msg.slot, msg.event);
          if (msg.seq <= view.seq) return waiting === state.waiting ? state : { ...state, waiting };
          return { ...state, waiting, views: { ...state.views, [msg.slot]: { ...applyEvent(view, msg.event), seq: msg.seq } } };
        }
        case "reset": {
          const view = state.views[msg.slot] ?? emptyView;
          // Page 0 starts the chat over, keeping only messages this phone sent that the Mac hasn't echoed yet, or that didn't go
          // (what was typed stays, with why, to be sent again).
          const base: ChatView = msg.page === 0 ? { ...emptyView, commands: view.commands, items: view.items.filter((it) => it.kind === "user" && (it.sending || !!it.failed)) } : view;
          const next = applyAll(base, msg.events);
          // A chat this phone already followed, started over because it was away too long: say how much it missed.
          const caughtUp = msg.page === 0 ? (view.seq > 0 && msg.seq > view.seq ? msg.seq - view.seq : 0) : view.caughtUp;
          return { ...state, views: { ...state.views, [msg.slot]: { ...next, seq: msg.seq, hidden: msg.hidden, resetting: !msg.done, caughtUp, loaded: true, loadError: null } } };
        }
      }
    }
  }
}

/** The prompts still open in a chat, oldest first (the full-screen decision shows the first). */
export const openPrompts = (view: ChatView | undefined) => (view?.items ?? []).filter((it): it is Extract<Item, { kind: "prompt" }> => it.kind === "prompt" && it.state === "open");
