import type { Chats } from "../sessions";
import type { ChatItem, MergeProposal, State, ToolItem } from "../store";
import { stepLabel } from "./activity";
import { artifactAt, type ArtifactPlace } from "./artifacts";
import { gist } from "./gist";
import { outsideHooks } from "./hookItems";
import { QUESTION_TOOL } from "./questions";
import type { ThreadSpace } from "../types";
import type { AccountLine } from "./threadAccounts";
import { nodeStatus, statusLabel, summaryLine, type NodeStatus } from "./orchestraView";
import { VARIATIONS_TOOL } from "./shape";
import { isPast } from "./tidySetting";
import { isPlainLine, plainStep, plainStepText, toolVerb } from "./threadLine";

/**
 * A chat's threads: the chats it started to work on parts of its job in parallel (the backend's workers, `chats.agents`
 * with this chat as their parent). The line over its message box says how many there are and what they need, and opens
 * them grouped as the Claude app's Threads are: Waiting on you, Ready to merge, Working, Idle, and the ones the user marked
 * resolved, folded at the bottom.
 */
export type ThreadGroupKey = "waiting" | "ready" | "working" | "idle" | "resolved";

/** The dot on a thread's pill: working, parked (waiting on a background job), needs you, or ready/done. */
export type ThreadDot = "working" | "parked" | "needs" | "done";

/** How far a thread's own checklist has got, and the step it is on (null when none is). */
export interface ThreadProgress {
  done: number;
  total: number;
  current: string | null;
}

export interface ThreadRow {
  slot: string;
  name: string;
  status: NodeStatus;
  /** The pill's dot. */
  dot: ThreadDot;
  /** The pill's step text: "2 of 5 · Build the card…", "Needs you · Asks to use Bash", "Ready to merge", "Done". */
  pill: string;
  /** Its checklist's progress, for the pill's thin bar; null with no checklist (the bar is left out). */
  progress: ThreadProgress | null;
  /** What it is doing, in a word or two: "Working", "Needs you", "Ready to merge", "Done", "Asleep"… */
  label: string;
  /** At work: its checklist's step. Else its latest words, else its step said in words (never a command or a path), else its task. */
  line: string;
  /** Its latest message as one plain line (no Markdown, command or path), for the Threads list; "" when it has none. */
  said?: string;
  branch: string | null;
  /** The user marked it resolved (done): it sits under Resolved until they reopen it. */
  resolved: boolean;
  /** When it was last asked something (its current turn began), for its age on a card ("6m"); null when not known. */
  since: number | null;
  /** When it last did something (its newest step, else when it was asked), which puts the newest finished thread first; null when not known. */
  active?: number | null;
  /** Waiting: what it asks ("Should the form remember the email?", "Asks to run npm test"); null otherwise. */
  asks: string | null;
  /** Waiting: whether the ask is a question for the user or a tool's approval; null when it asks nothing. */
  askKind: "question" | "approval" | null;
  /** Working: what it is doing now ("Editing src/store.ts") and how many steps its turn has taken. */
  step: { text: string; count: number } | null;
  /** Ready to merge: the lead's open proposal for its branch. */
  proposal: MergeProposal | null;
  /** It isn't on its coordinator's Claude account (yet): which it is on, and when it moves or why it couldn't. */
  account?: AccountLine;
  /** It sleeps, and its build files were cleared or its worktree can go. */
  space?: ThreadSpace;
  /** The artifact it wrote or changed last, for the preview under its row; absent when it made none. */
  artifact?: ArtifactPlace;
  /** Which edit wrote it, and how that went: when it changes, the file may have. */
  artifactEdit?: string;
  /** Waiting on a pick between pictures (show_variations): the card's id, whose first picture is the preview under its row. */
  picture?: string;
}

export interface ThreadGroup {
  key: ThreadGroupKey;
  title: string;
  rows: ThreadRow[];
}

export interface ThreadCounts {
  /** The threads not resolved. */
  total: number;
  waiting: number;
  /** Their branch waits on the user's merge. */
  ready: number;
  working: number;
  resolved: number;
}

export interface ThreadsView {
  lead: string;
  groups: ThreadGroup[];
  counts: ThreadCounts;
}

const TITLES: Record<ThreadGroupKey, string> = { waiting: "Waiting on you", ready: "Ready to merge", working: "Working", idle: "Idle", resolved: "Resolved" };
const ORDER: ThreadGroupKey[] = ["waiting", "ready", "working", "idle", "resolved"];

/** A thread's dot, the same in the panel and the popover: green is only a branch waiting to be merged, and idle is quiet. */
export const threadDot = (row: Pick<ThreadRow, "status">, group: ThreadGroupKey) =>
  `node-dot thread-dot ${group === "resolved" ? "ended" : group === "ready" && row.status !== "failed" ? "ready" : row.status}`;

/** A question or a prompt beats a merge to approve, which beats the rest; a resolved thread that still needs you isn't folded away. */
const groupOf = (status: NodeStatus, readyToMerge: boolean, resolved: boolean): ThreadGroupKey => {
  if (status === "waiting") return "waiting";
  if (resolved) return "resolved";
  if (readyToMerge) return "ready";
  return status === "working" || status === "starting" ? "working" : "idle";
};

/** A thread's state in a word, for its line in the chat that started it. */
export type LineState = "working" | "starting" | "asks" | "needs" | "ready" | "failed" | "parked" | "stopped" | "done";
export const LINE_WORDS: Record<LineState, string> = { working: "Working", starting: "Starting", asks: "Asks you something", needs: "Needs you", ready: "Ready to merge", failed: "Stopped on an error", parked: "Waiting on a background job", stopped: "Stopped", done: "Done" };

/** `ready`: its chat's proposal to merge its branch is open. In the order the list sorts by: what needs you first. */
export function lineState(s: State, ready: boolean): LineState {
  const status = nodeStatus(s);
  if (status === "waiting") return asksOf(s.items)?.kind === "question" ? "asks" : "needs";
  if (ready) return "ready";
  if (status === "working" || status === "starting") return status;
  if (status === "failed") return "failed";
  if (status === "ended") return "stopped";
  return s.threadParked && s.backgroundTasks.length > 0 ? "parked" : "done";
}

/** Whether chat `slot` has threads open: a chat that can start them (any chat on Claude Code) but hasn't is a plain chat. */
export const hasThreads = (chats: Chats, slot: string): boolean => Object.entries(chats.agents).some(([thread, a]) => a.parent === slot && !!chats.slots[thread]);

/**
 * The threads of chat `lead`, grouped; null when it has none open (or is a thread itself, which has none). `accounts`: what to
 * say of each one that isn't on its coordinator's Claude account. `space`: what of each one's worktree.
 */
export function threadsOf(chats: Chats, lead: string, accounts: Record<string, AccountLine> = {}, space: Record<string, ThreadSpace> = {}): ThreadsView | null {
  const owner = chats.slots[lead];
  if (!owner || chats.agents[lead]) return null;
  const open = new Map((owner.proposals ?? []).filter((p) => p.status === "open").map((p) => [p.worker, p]));
  const rows = new Map<ThreadGroupKey, ThreadRow[]>(ORDER.map((k) => [k, []]));
  for (const [slot, meta] of Object.entries(chats.agents)) {
    const s = chats.slots[slot];
    if (meta.parent !== lead || !s) continue;
    const status = nodeStatus(s);
    const proposal = open.get(slot) ?? null;
    const ready = proposal !== null;
    // A merge to approve is the user's to answer before anything else the thread says.
    const label = ready && status !== "waiting" ? "Ready to merge" : statusLabel(status, "worker", ready, s.agentAsleep);
    const resolved = !!meta.resolved;
    const ask = status === "waiting" ? asksOf(s.items) : null;
    const asks = ask?.text ?? null;
    const progress = progressOf(s.todos);
    const parked = status === "idle" && s.threadParked && s.backgroundTasks.length > 0 && !ready;
    const dot: ThreadDot = status === "waiting" ? "needs" : parked ? "parked" : status === "working" || status === "starting" ? "working" : "done";
    const wrote = latestArtifact(s.items);
    const made = artifactAt(wrote?.path ?? s.asleepSaved?.last?.artifact);
    const picture = status === "waiting" ? openAsk(s.items)?.toolName === VARIATIONS_TOOL && openAsk(s.items)!.id : null;
    rows.get(groupOf(status, ready, resolved))!.push({
      slot,
      name: meta.name,
      status,
      dot,
      progress,
      pill: pillText({ status, ready, parked, label, asks, progress }),
      label,
      line: ((status === "working" || status === "starting") && plainStep(progress?.current)) || summaryLine(s, 160, { toolLine: toolVerb, wordsOk: isPlainLine }),
      said: latestWords(s.items) || (s.asleepSaved?.last?.said ?? ""),
      branch: meta.branch,
      resolved,
      since: lastAsked(s.items),
      active: lastActive(s.items) ?? s.asleepSaved?.last?.at ?? null,
      asks,
      askKind: ask?.kind ?? null,
      step: status === "working" || status === "starting" ? stepOf(s.items, progress?.current ?? null) : null,
      proposal,
      ...(accounts[slot] ? { account: accounts[slot] } : {}),
      ...(status === "idle" && isAsleep(s) && space[slot] ? { space: space[slot] } : {}),
      ...(made ? { artifact: made } : {}),
      ...(wrote ? { artifactEdit: wrote.edit } : {}),
      ...(picture ? { picture } : {}),
    });
  }
  const groups = [...rows].filter(([, list]) => list.length > 0).map(([key, list]) => ({ key, title: TITLES[key], rows: list }));
  if (!groups.length) return null;
  const count = (key: ThreadGroupKey) => rows.get(key)!.length;
  const counts = { waiting: count("waiting"), ready: count("ready"), working: count("working"), resolved: count("resolved") };
  return { lead, groups, counts: { total: counts.waiting + counts.ready + counts.working + count("idle"), ...counts } };
}

const isAsleep = (s: State) => s.agentAsleep || s.status === "asleep";

/** Which threads chat `lead` has and which of them sleep: when it changes, what is known of their worktrees is asked again. */
export const restKey = (chats: Chats, lead: string): string =>
  Object.entries(chats.agents)
    .flatMap(([slot, a]) => (a.parent === lead && chats.slots[slot] ? [`${slot}:${isAsleep(chats.slots[slot]) ? "asleep" : "awake"}`] : []))
    .join(" ");

/** Each message is read once, however often the list is made again. */
const gists = new WeakMap<ChatItem, string>();

/** What a thread last said and when it last did something, kept with its saved chat: after a restart it sleeps with no messages loaded. */
export interface LastWords {
  said: string;
  at: number | null;
  /** The path of the artifact it wrote or changed last; absent when it made none. */
  artifact?: string;
}

export function lastWords(items: ChatItem[]): LastWords | null {
  const said = latestWords(items);
  const at = lastActive(items);
  const artifact = latestArtifact(items)?.path;
  return said || at !== null || artifact ? { said, at, ...(artifact ? { artifact } : {}) } : null;
}

/** Looked for once in each list of messages: every thread's is looked through each time any chat changes. */
const artifacts = new WeakMap<ChatItem[], ArtifactEdit | null>();

interface ArtifactEdit {
  path: string;
  /** The step that made the edit, and its state. */
  edit: string;
}

/** The newest artifact these messages wrote or changed (an edit of a file under some folder's `.lantern/artifacts/`). */
function latestArtifact(items: ChatItem[]): ArtifactEdit | null {
  const known = artifacts.get(items);
  if (known !== undefined) return known;
  let found: ArtifactEdit | null = null;
  for (let i = items.length - 1; i >= 0 && !found; i--) {
    const it = items[i];
    if (it.type === "tool") found = it.edit && artifactAt(it.edit.path) ? { path: it.edit.path, edit: `${it.id}:${it.status}` } : latestArtifact(it.children);
  }
  artifacts.set(items, found);
  return found;
}

function latestWords(items: ChatItem[]): string {
  const top = outsideHooks(items);
  for (let i = top.length - 1; i >= 0; i--) {
    const it = top[i];
    if (it.type !== "assistant" || !it.text.trim()) continue;
    let said = gists.get(it);
    if (said === undefined) gists.set(it, (said = gist(it.text)));
    return said;
  }
  return "";
}

/** A checklist's progress: steps done, in all, and the one in progress. Null when it has no steps. */
export function progressOf(todos: { content: string; status: string; active_form: string }[]): ThreadProgress | null {
  if (!todos.length) return null;
  const now = todos.find((t) => t.status === "in_progress");
  return { done: todos.filter((t) => t.status === "completed").length, total: todos.length, current: now ? now.active_form || now.content : null };
}

/** What a pill says under its name. A thread with no checklist says its status alone. */
function pillText({ status, ready, parked, label, asks, progress }: { status: NodeStatus; ready: boolean; parked: boolean; label: string; asks: string | null; progress: ThreadProgress | null }): string {
  if (status === "waiting") return asks ? `Needs you · ${asks}` : "Needs you";
  if (ready) return "Ready to merge";
  const place = progress && progress.done < progress.total ? `${progress.done + 1} of ${progress.total} · ` : "";
  if (parked) return `${place}waiting on a background job`;
  if (status === "working" || status === "starting") return plainStep(progress?.current) ? `${place}${plainStep(progress?.current)}` : label;
  return label;
}

/** When the chat was last asked something: its newest message's time, which a chat reopened from disk may not know. */
function lastAsked(items: ChatItem[]): number | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type === "user") return it.at ?? null;
  }
  return null;
}

/** When the chat last did something: its newest step's end since it was last asked, else when it was asked. */
function lastActive(items: ChatItem[]): number | null {
  let newest: number | null = null;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    const at = it.type === "user" ? it.at : it.type === "tool" ? it.endedAt : undefined;
    if (at !== undefined) newest = Math.max(newest ?? at, at);
    if (it.type === "user") break;
  }
  return newest;
}

/** The card a waiting thread waits on. */
const openAsk = (items: ChatItem[]) => items.find((it): it is PermissionItem => it.type === "permission" && it.decision === null);

/** What a waiting thread asks: its question's words, or the tool it wants to use. */
function asksOf(items: ChatItem[]): { text: string; kind: "question" | "approval" } | null {
  const item = openAsk(items);
  if (!item) return null;
  if (item.toolName === QUESTION_TOOL) {
    const q = (item.input as { questions?: { question?: unknown }[] } | null)?.questions?.[0]?.question;
    return { text: typeof q === "string" && q.trim() ? q.trim() : "Has a question for you", kind: "question" };
  }
  return { text: `Asks to use ${stepLabel({ type: "tool", id: item.id, name: item.toolName, summary: "", status: "running", output: null, edit: null, children: [] })}`, kind: "approval" };
}

/**
 * What a working thread is doing now, in words (its checklist's step, else the kind of tool it is in: never the command or the
 * path), and how many steps its current turn has taken (subagents' steps not counted).
 */
function stepOf(items: ChatItem[], current: string | null): { text: string; count: number } | null {
  let start = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].type === "user") {
      start = i + 1;
      break;
    }
  }
  const tools = items.slice(start).filter((it): it is ToolItem => it.type === "tool");
  const now = tools.length ? tools[tools.length - 1] : null;
  const text = plainStepText(current, now);
  return text ? { text, count: tools.length } : null;
}

/** Threads that need a look or are at work. The rest are finished. */
export const isLive = (row: ThreadRow, group: ThreadGroupKey) =>
  group !== "resolved" && (group !== "idle" || row.dot === "parked" || hasProblem(row));

/** It stopped, couldn't be moved to its coordinator's account, or its worktree couldn't be put back: it waits for the user to look. */
export const hasProblem = (r: ThreadRow) => r.status === "failed" || !!r.account?.failed || !!r.space?.aside;

/** The threads not resolved that `is` says yes to. */
const countOf = (view: ThreadsView, is: (row: ThreadRow, group: ThreadGroupKey) => boolean) =>
  view.groups.reduce((n, g) => n + (g.key === "resolved" ? 0 : g.rows.filter((r) => is(r, g.key)).length), 0);

/** How many threads wait on the user: a question or a prompt, a merge, a problem. */
export const needsCount = (view: ThreadsView) => countOf(view, (r, group) => group === "waiting" || group === "ready" || hasProblem(r));

/** The sections of a coordinator's Threads list, top to bottom. */
export type ThreadSection = "waiting" | "working" | "finished" | "resolved";
export const SECTION_TITLES: Record<ThreadSection, string> = { waiting: "Waiting on you", working: "Working", finished: "Finished", resolved: "Resolved" };

/** Which section a thread is under: a question, a branch to merge and a thread with a problem all wait on the user. */
export const sectionOf = (row: ThreadRow, group: ThreadGroupKey): ThreadSection =>
  group === "resolved" ? "resolved" : group === "waiting" || group === "ready" || hasProblem(row) ? "waiting" : isLive(row, group) ? "working" : "finished";

/** Whether a thread is one the user is searching for: every word is in its name, its latest words, what it asks or does, or its branch. */
export function matchesThread(row: ThreadRow, query: string): boolean {
  const text = [row.name, row.said, row.asks, row.step?.text, row.branch].filter(Boolean).join("\n").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

/** "3 threads · 1 needs you · 1 ready to merge · 1 working": the line over a chat's message box. */
export function threadsLine({ total, waiting, ready = 0, working, resolved = 0 }: Pick<ThreadCounts, "total" | "waiting" | "working"> & Partial<ThreadCounts>): string {
  if (total === 0) return resolved === 1 ? "1 thread, resolved" : `${resolved} threads, all resolved`;
  const parts = [total === 1 ? "1 thread" : `${total} threads`];
  if (waiting) parts.push(`${waiting} ${waiting === 1 ? "needs" : "need"} you`);
  if (ready) parts.push(`${ready} ready to merge`);
  if (working) parts.push(total === 1 && !waiting && !ready ? "working" : `${working} working`);
  if (!waiting && !working && !ready) parts.push("all idle");
  return parts.join(" · ");
}

type PermissionItem = Extract<ChatItem, { type: "permission" }>;

/** What a card over the box asks of the user: a question to answer, a tool to allow, a branch to merge, a thread that stopped. */
export type AskKind = "question" | "approval" | "merge" | "failed";

/**
 * One thread that needs the user, as a card over the box says it: who, the words, and the button that does the thing. Only
 * these four things get a card; a thread at work, or done, or stopped on purpose, never does.
 */
export interface AskCard {
  key: string;
  kind: AskKind;
  slot: string;
  name: string;
  text: string;
  /** The card's button: Answer opens the question, Merge… the Ready to merge sheet, Look the thread's chat. */
  action: "Answer" | "Merge…" | "Look";
  /** Merge: the lead's open proposal for the thread's branch. */
  proposal: MergeProposal | null;
}

/** The card for a branch that waits on the user's merge. */
export function mergeAskOf(proposal: MergeProposal, name: string = proposal.name): AskCard {
  return { key: `merge:${proposal.worker}`, kind: "merge", slot: proposal.worker, name, text: proposal.summary || "Its branch is ready to merge.", action: "Merge…", proposal };
}

/**
 * The cards for a chat's threads, in the order they matter: what Claude asked, then merges, then failures. Empty when nothing
 * needs the user. `open`: the lead's open merge proposals (every one asks, a thread folded under Resolved too: the branch still
 * waits on the user); left out, the rows' own. A thread with a merge to answer gets that card alone, not a failure card too.
 */
export function askCardsOf(view: ThreadsView | null, open?: MergeProposal[]): AskCard[] {
  if (!view) return [];
  const rows = view.groups.flatMap((g) => g.rows);
  const proposals = open ?? rows.flatMap((r) => (r.proposal ? [r.proposal] : []));
  const merging = new Set(proposals.map((p) => p.worker));
  const nameOf = (slot: string, fallback: string) => rows.find((r) => r.slot === slot)?.name ?? fallback;
  const card = (r: ThreadRow, kind: AskKind, text: string, action: AskCard["action"]): AskCard => ({ key: `${kind}:${r.slot}`, kind, slot: r.slot, name: r.name, text, action, proposal: r.proposal });
  return [
    ...rows.filter((r) => r.status === "waiting" && r.askKind).map((r) => (r.askKind === "question" ? card(r, "question", r.asks ?? "", "Answer") : card(r, "approval", r.asks ?? "", "Look"))),
    ...proposals.filter((p) => !rows.some((r) => r.slot === p.worker && r.status === "waiting")).map((p) => mergeAskOf(p, nameOf(p.worker, p.name))),
    ...rows.filter((r) => r.status === "failed" && !r.resolved && !merging.has(r.slot)).map((r) => card(r, "failed", "It stopped on an error.", "Look")),
  ];
}

/**
 * Which card of a stack is on show: the one the user is on (`key`) while it is still there, else the place it was at (`was`)
 * kept inside the stack, so a card going away shows its neighbour and not a jump to the first.
 */
export function stackIndex(keys: string[], key: string | null, was: number): number {
  const at = key === null ? -1 : keys.indexOf(key);
  return at >= 0 ? at : Math.max(0, Math.min(was, keys.length - 1));
}

/** A thread's question, waiting on the user: which thread, its name, and the card. */
export interface ThreadQuestion {
  slot: string;
  name: string;
  item: PermissionItem;
}

/**
 * The first question one of chat `lead`'s threads is waiting on the user to answer, to dock in the lead's chat where its
 * message box is (the user is looking there, not at the thread). Only questions: a thread's ask to use a tool stays in its
 * own chat. Null when none waits, or `lead` is a thread itself. `only`: just that thread's (the one the user pressed Answer on).
 */
export function threadQuestion(chats: Chats, lead: string, only?: string | null): ThreadQuestion | null {
  if (!chats.slots[lead] || chats.agents[lead]) return null;
  for (const [slot, meta] of Object.entries(chats.agents)) {
    if (meta.parent !== lead || (only && slot !== only)) continue;
    const item = chats.slots[slot]?.items.find((it): it is PermissionItem => it.type === "permission" && it.toolName === QUESTION_TOOL && it.decision === null);
    if (item) return { slot, name: meta.name, item };
  }
  return null;
}

/** The chat thread `slot` was started from, to go back to; null for a chat that isn't a thread, or one whose chat is closed. */
export function parentOf(chats: Chats, slot: string, title: (slot: string) => string): { slot: string; title: string } | null {
  const parent = chats.agents[slot]?.parent;
  return parent && chats.slots[parent] ? { slot: parent, title: title(parent) } : null;
}

/**
 * The merges to show over a chat's box: open ones, and the latest answered one for each thread as a quiet line (a merged one
 * with its clear-the-worktree button, one the user said "not yet" to until the lead proposes again). A proposal that was
 * dropped because the branch changed leaves nothing, nor does an old merge in a reopened chat that has nothing left to tidy.
 * A chat shows every one of its threads'; a thread shows its own.
 */
export function visibleProposals(all: MergeProposal[], worker: string | null): MergeProposal[] {
  const mine = worker ? all.filter((p) => p.worker === worker) : all;
  const seen = new Set<string>();
  return [...mine]
    .reverse()
    .filter((p) => {
      if (p.status === "open") return true;
      if (seen.has(p.worker)) return false;
      seen.add(p.worker);
      if (p.status === "declined" && p.problem) return false;
      if (p.status === "merged" && isPast(p) && (p.tidied || !p.thread)) return false;
      return !mine.some((q) => q.worker === p.worker && q.status === "open");
    })
    .reverse();
}

/** Which of the threads the Mac says are parked are chats this window has: it can only be told of a chat it has made. */
export function parkedToSeed(parked: string[], slots: string[]): string[] {
  const have = new Set(slots);
  return parked.filter((slot) => have.has(slot));
}

/**
 * The words of the quiet control over the box: "4 working · 2 need you · 7 threads". `busy`: something is at work (it spins).
 * `said`: the same words as one line, for the label a screen reader speaks, so it never says more or less than the screen.
 */
export function threadsWords({ total, working }: Pick<ThreadCounts, "total" | "working">, asks: number): { parts: { text: string; needs?: boolean }[]; busy: boolean; said: string } {
  const parts: { text: string; needs?: boolean }[] = [];
  if (working) parts.push({ text: total === 1 && !asks ? "Working" : `${working} working` });
  if (asks) parts.push({ text: `${asks} ${asks === 1 ? "needs" : "need"} you`, needs: true });
  parts.push({ text: total === 1 ? "1 thread" : `${total} threads` });
  return { parts, busy: working > 0, said: parts.map((p) => p.text).join(" · ") };
}
