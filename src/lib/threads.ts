import type { Chats } from "../sessions";
import type { ChatItem, MergeProposal } from "../store";
import { QUESTION_TOOL } from "./questions";
import { nodeStatus, statusLabel, summaryLine, type NodeStatus } from "./orchestraView";

/**
 * A chat's threads: the chats it started to work on parts of its job in parallel (the backend's workers, `chats.agents`
 * with this chat as their parent). The line over its message box says how many there are and what they need, and opens
 * them grouped as the Claude app's Threads are: Waiting on you, Ready to merge, Working, Idle, and the ones the user marked
 * resolved, folded at the bottom.
 */
export type ThreadGroupKey = "waiting" | "ready" | "working" | "idle" | "resolved";

export interface ThreadRow {
  slot: string;
  name: string;
  /** The role it was started in ("Reviewer"), when it has one. */
  role: string | null;
  status: NodeStatus;
  /** What it is doing, in a word or two: "Working", "Needs you", "Ready to merge", "Done", "Asleep"… */
  label: string;
  /** Its latest words, else its step, else its task. */
  line: string;
  branch: string | null;
  /** The user marked it resolved (done): it sits under Resolved until they reopen it. */
  resolved: boolean;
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

/** A question or a prompt beats a merge to approve, which beats the rest; a resolved thread that still needs you isn't folded away. */
const groupOf = (status: NodeStatus, readyToMerge: boolean, resolved: boolean): ThreadGroupKey => {
  if (status === "waiting" || status === "held") return "waiting";
  if (resolved) return "resolved";
  if (readyToMerge) return "ready";
  return status === "working" || status === "starting" ? "working" : "idle";
};

/** Whether chat `slot` has threads open: a chat that can start them (any chat on Claude Code) but hasn't is a plain chat. */
export const hasThreads = (chats: Chats, slot: string): boolean => Object.entries(chats.agents).some(([thread, a]) => a.parent === slot && !!chats.slots[thread]);

/** The threads of chat `lead`, grouped; null when it has none open (or is a thread itself, which has none). */
export function threadsOf(chats: Chats, lead: string): ThreadsView | null {
  const owner = chats.slots[lead];
  if (!owner || chats.agents[lead]) return null;
  const merging = new Set((owner.proposals ?? []).filter((p) => p.status === "open").map((p) => p.worker));
  const rows = new Map<ThreadGroupKey, ThreadRow[]>(ORDER.map((k) => [k, []]));
  for (const [slot, meta] of Object.entries(chats.agents)) {
    const s = chats.slots[slot];
    if (meta.parent !== lead || !s) continue;
    const status = nodeStatus(s);
    const ready = merging.has(slot);
    // A merge to approve is the user's to answer before anything else the thread says.
    const label = ready && status !== "waiting" ? "Ready to merge" : statusLabel(status, "worker", ready, s.agentAsleep);
    const resolved = !!meta.resolved;
    rows.get(groupOf(status, ready, resolved))!.push({ slot, name: meta.name, role: meta.role?.label ?? null, status, label, line: summaryLine(s), branch: meta.branch, resolved });
  }
  const groups = [...rows].filter(([, list]) => list.length > 0).map(([key, list]) => ({ key, title: TITLES[key], rows: list }));
  if (!groups.length) return null;
  const count = (key: ThreadGroupKey) => rows.get(key)!.length;
  const counts = { waiting: count("waiting"), ready: count("ready"), working: count("working"), resolved: count("resolved") };
  return { lead, groups, counts: { total: counts.waiting + counts.ready + counts.working + count("idle"), ...counts } };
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

/** A thread's question, waiting on the user: which thread, its name, and the card. */
export interface ThreadQuestion {
  slot: string;
  name: string;
  item: PermissionItem;
}

/**
 * The first question one of chat `lead`'s threads is waiting on the user to answer, to dock in the lead's chat where its
 * message box is (the user is looking there, not at the thread). Only questions: a thread's ask to use a tool stays in its
 * own chat. Null when none waits, or `lead` is a thread itself.
 */
export function threadQuestion(chats: Chats, lead: string): ThreadQuestion | null {
  if (!chats.slots[lead] || chats.agents[lead]) return null;
  for (const [slot, meta] of Object.entries(chats.agents)) {
    if (meta.parent !== lead) continue;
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
 * dropped because the branch changed leaves nothing. A chat shows every one of its threads'; a thread shows its own.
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
      return !mine.some((q) => q.worker === p.worker && q.status === "open");
    })
    .reverse();
}
