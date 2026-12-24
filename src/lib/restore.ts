import { disown } from "./images";
import { draftOf, prependDraft } from "./paste";
import { chatTitle, type AgentMeta } from "../sessions";
import type { ReviewSetting } from "./reviewChain";
import type { State } from "../store";
import type { RelocationEntry } from "../types";
import { lastWords, type LastWords } from "./threads";
import { savedModeOf, STEPS_AUTO } from "./workflow";

/**
 * What a saved chat was in an orchestra. A worker names its main agent by that chat's session, which is still the same
 * after a restart (slots are not), so the team can be put back together.
 */
export type SavedTeamRole =
  | { role: "main"; review?: ReviewSetting; coordinator?: boolean }
  | { role: "worker"; name: string; parentSession: string; branch: string | null; base: string | null; isolation: "worktree" | "shared"; readOnly?: boolean; agentRole?: LegacyRole; hidden?: boolean; model?: string; adopted?: boolean; resolved?: number };

/** What is read of the role a thread was saved with before roles were gone: only whether it read only. */
export interface LegacyRole {
  read_only?: boolean;
}

/** Whether a saved thread comes back read-only in a worktree of its own: saved that way, or saved in a read-only role. */
export const savedReadOnly = (o: { readOnly?: boolean; agentRole?: LegacyRole }): boolean => !!o.readOnly || !!o.agentRole?.read_only;

/** An open chat as saved for the next launch: its conversation (if it has one), where, and what was typed in its box. */
export interface SavedChat {
  sessionId: string | null;
  folder: string;
  title: string;
  draft: string;
  /** For a chat with no conversation and pictures in its text: what tells its pictures from another's (see draftKey). */
  draftId?: string;
  /** The one on screen. */
  active: boolean;
  /** Absent for a chat that was not part of an orchestra. */
  orchestra?: SavedTeamRole;
  /** A thread's latest words, for its row in the Threads list while it sleeps with no messages loaded. */
  last?: LastWords;
}

const KEY = "session.openChats";

/** A thread's place in its Lead's team, as saved: the Lead is named by its session, which a restart keeps (slots it doesn't). */
/** `model` only when one was asked for: otherwise it comes back on its project's preset, as any chat there. */
function workerRole(meta: AgentMeta, parentSession: string): SavedTeamRole {
  return { role: "worker", name: meta.name, parentSession, branch: meta.branch, base: meta.base, isolation: meta.isolation, ...(meta.readOnly ? { readOnly: true } : {}), ...(meta.hidden ? { hidden: true } : {}), ...(meta.model ? { model: meta.model } : {}), ...(meta.adopted ? { adopted: true } : {}), ...(meta.resolved ? { resolved: meta.resolved } : {}) };
}

function withoutTeam(saved: SavedChat): SavedChat {
  const { orchestra: _, ...own } = saved;
  return own;
}

/**
 * The box's text with the user's own messages Claude never read put in front of it: queued ones, and ones sent mid-turn
 * that are still unread. Quitting loses the claude that had them and the queue with the window, so they come back as text.
 */
function withUnread(s: State, draft: string): string {
  // (A phone's pictures were never here: its words name none of the ones that are.)
  const unread = s.items.flatMap((it) => (it.type === "user" && s.unheard.includes(it.id) && !it.auto && !it.click && !it.web ? [it.images && !it.pictured ? disown(it.draft ?? draftOf(it.text), {}) : (it.draft ?? draftOf(it.text))] : []));
  const queued = s.queued.filter((q) => !s.clicks.includes(q)).map(draftOf);
  return [...unread, ...queued].reduceRight((box, text) => prependDraft(box, text), draft);
}

/**
 * One open chat as it is saved for the next launch, or null when it isn't worth bringing back: it has no conversation and
 * nothing typed, or it is an agent that can't come back inside its team.
 */
export function savedChatOf(slot: string, slots: Record<string, State>, active: string, drafts: Record<string, string>, titles: Record<string, string>, agents: Record<string, AgentMeta> = {}, draftIds: Record<string, string> = {}): SavedChat | null {
  const s = slots[slot];
  if (!s) return null;
  const draft = withUnread(s, drafts[slot]?.trim() ? drafts[slot] : "");
  // A chat with no messages in memory that went to sleep is saved as it was then (a team member keeps its part in the team):
  // asleep, waking (its history is on its way), or one that failed to wake.
  if (s.asleepSaved && s.items.length === 0 && s.sessionId) {
    const saved: SavedChat = { ...s.asleepSaved, draft, active: slot === active };
    // Its place in a team is where it is now, not where it was when it went to sleep: a chat moved under a coordinator while it
    // slept (or a thread that came along with its chat) comes back under that coordinator.
    const meta = agents[slot];
    const parentSession = meta ? (slots[meta.parent]?.sessionId ?? null) : null;
    if (!meta || !parentSession) return meta?.adopted ? withoutTeam(saved) : saved;
    return { ...saved, orchestra: workerRole(meta, parentSession) };
  }
  // An asleep chat has no messages in memory, but it has its conversation.
  const sessionId = s.items.length > 0 || s.status === "asleep" ? s.sessionId : null;
  if (!s.folder || (!sessionId && !draft)) return null;
  const meta = agents[slot];
  const parentSession = meta ? (slots[meta.parent]?.sessionId ?? null) : null;
  // An agent only comes back inside its team: one the Lead stopped, or whose Lead has no conversation to come back to,
  // is left out (saved as it was, it would return as an ordinary chat).
  // A chat the user moved under a coordinator is theirs: without the coordinator it comes back as a chat of its own.
  if (meta && !meta.adopted && (!parentSession || s.leadStopped)) return null;
  const orchestra: SavedTeamRole | undefined = s.orchestrator
    ? { role: "main", ...(s.review.on || s.review.answers ? { review: s.review } : {}), ...(s.coordinator ? { coordinator: true } : {}) }
    : meta && parentSession
      ? workerRole(meta, parentSession)
      : undefined;
  const last = meta && sessionId ? lastWords(s.items) : null;
  // With no conversation to name it by, a chat with pictures gets an id of its own, the same at every save.
  const own = !sessionId && /\[Image #\d+\]/.test(draft) ? { draftId: (draftIds[slot] ??= crypto.randomUUID()) } : {};
  return { sessionId, folder: s.folder, title: meta?.name ?? chatTitle(s, titles), draft, ...own, active: slot === active, ...(orchestra ? { orchestra } : {}), ...(last ? { last } : {}) };
}

/** The open chats worth bringing back: those with a conversation or with text typed in their box. */
export function chatsToSave(slots: Record<string, State>, active: string, drafts: Record<string, string>, titles: Record<string, string>, agents: Record<string, AgentMeta> = {}, draftIds: Record<string, string> = {}): SavedChat[] {
  return Object.keys(slots).flatMap((slot) => savedChatOf(slot, slots, active, drafts, titles, agents, draftIds) ?? []);
}

/**
 * `saved` (each session's mode, Step by step's Permissions included: see `savedModeOf`) with the mode every open chat that has a session is in now, or null when that changes
 * nothing. Every chat, not just the one on screen: a worker takes its mode from its main agent in the background, and
 * one the user never opens would otherwise come back on Ask.
 */
export function sessionModesToSave(slots: Record<string, State>, saved: Record<string, string>): Record<string, string> | null {
  // Not an asleep chat's: its state is only a name, with the mode of whichever chat was open when it was made, and it wakes on what was saved.
  const awake = Object.values(slots).flatMap((s) => (s.sessionId && s.status !== "asleep" ? [[s.sessionId, savedModeOf(s)] as const] : []));
  // Unless its coordinator now allows no more than Ask: a free mode saved for it (Auto, or Step by step that approves itself)
  // is lowered to Ask, as the backend lowers a thread that runs.
  const capped = Object.values(slots).flatMap((s) => (s.sessionId && s.status === "asleep" && s.asleepCapped && (saved[s.sessionId] === "auto" || saved[s.sessionId] === STEPS_AUTO) ? [[s.sessionId, "ask"] as const] : []));
  const now = [...awake, ...capped];
  if (now.every(([id, mode]) => saved[id] === mode)) return null;
  return { ...saved, ...Object.fromEntries(now) };
}

/**
 * What to save while chats from the last launch are still offered: the open chats, then the offered ones, so quitting
 * before choosing doesn't lose them. With nothing open yet, the offered ones are saved as they were.
 */
export function withOffered(open: SavedChat[], offered: SavedChat[]): SavedChat[] {
  if (open.length === 0) return offered;
  const ids = new Set(open.map((c) => c.sessionId).filter(Boolean));
  return [...open, ...offered.filter((c) => !c.sessionId || !ids.has(c.sessionId)).map((c) => ({ ...c, active: false }))];
}

/** Whether a folder is one an agent worked in (its worktree), not one the user opened: see `is_agent_folder` in history.rs. */
export function isAgentFolder(path: string): boolean {
  const parts = path.split("/");
  return parts.some((p, i) => p === "worktrees" && (parts[i - 1] === "io.github.alyakan.lantern" || parts[i - 1] === ".claude"));
}

/** The conversations of the agents in `saved`: what the past chats leave out, so an agent's is never listed as the user's. */
export function agentSessionsOf(saved: SavedChat[]): string[] {
  return saved.flatMap((c) => (c.sessionId && ((c.orchestra?.role === "worker" && !c.orchestra.adopted) || (!c.orchestra && isAgentFolder(c.folder))) ? [c.sessionId] : []));
}

/**
 * The saved chats that are worth offering: an agent only with its team (a worker whose main agent isn't saved is dropped,
 * and one an older version saved as an ordinary chat, which sits in an agent's worktree or is a known agent's
 * conversation, too). Agents are only ever part of their team, never a chat of their own.
 */
export function restorable(chats: SavedChat[], agentSessions: ReadonlySet<string> = new Set()): SavedChat[] {
  const mains = new Set(chats.filter((c) => c.orchestra?.role === "main" && c.sessionId).map((c) => c.sessionId));
  // A chat the user moved under a coordinator that isn't coming back is their own chat again.
  const orphan = (c: SavedChat) => c.orchestra?.role === "worker" && !!c.orchestra.adopted && !mains.has(c.orchestra.parentSession);
  return chats
    .map((c): SavedChat => (orphan(c) ? (({ orchestra: _, ...own }) => own)(c) : c))
    .filter((c) => {
      if (c.orchestra?.role === "worker") return mains.has(c.orchestra.parentSession);
      if (c.orchestra?.role === "main") return true;
      return !isAgentFolder(c.folder) && !(c.sessionId && agentSessions.has(c.sessionId));
    });
}

/** `chats` without the workers whose folders (a worktree removed after its merge) are gone. */
export function withoutGone(chats: SavedChat[], gone: ReadonlySet<string>): SavedChat[] {
  return chats.filter((c) => c.orchestra?.role !== "worker" || !gone.has(c.folder));
}

/** The session a saved chat is in a team by: a Lead's own, or its Lead's for an agent (null: not in a team). */
export function teamOf(c: SavedChat): string | null {
  return c.orchestra?.role === "main" ? c.sessionId : c.orchestra?.role === "worker" ? c.orchestra.parentSession : null;
}

/**
 * Whether Restore all starts `c` now, rather than leaving it asleep in the sidebar until it is opened: the chat that was on
 * screen, and the Lead of the team it was in. A Lead's agents (threads) come back asleep under it, listed for it and woken when
 * they are opened or messaged: with every chat of a project under a coordinator, starting them all at once could be a dozen
 * claude processes. A chat with no conversation yet (typed in, never sent) has nothing to put to sleep.
 */
export function startsNow(c: SavedChat, first: SavedChat): boolean {
  if (c === first || !c.sessionId) return true;
  if (c.orchestra?.role === "worker") return false;
  const team = teamOf(c);
  return team !== null && team === teamOf(first);
}

/** The one that was on screen first, then the rest as they were. */
export function screenFirst(chats: SavedChat[]): SavedChat[] {
  const i = Math.max(chats.findIndex((c) => c.active), 0);
  return chats.length ? [chats[i], ...chats.slice(0, i), ...chats.slice(i + 1)] : [];
}

/** Where `folder` is now: the folder it was recorded as moving to, else itself. */
export function currentFolder(folder: string, moves: RelocationEntry[]): string {
  const trimmed = folder.replace(/\/+$/, "");
  return moves.find((m) => m.aliases.some((a) => a.replace(/\/+$/, "") === trimmed))?.folder ?? folder;
}

/**
 * The saved chats with each folder that has moved named as it is now (a chat open in the old place when it moved is
 * saved with that place). One saved in both places is the same chat, so it's kept once, under the new one.
 */
export function toCurrentFolders(chats: SavedChat[], moves: RelocationEntry[]): SavedChat[] {
  if (moves.length === 0) return chats;
  const moved = chats.map((c) => ({ c, folder: currentFolder(c.folder, moves) }));
  const here = new Set(moved.filter(({ c, folder }) => c.folder === folder && c.sessionId).map(({ c }) => `${c.folder}\n${c.sessionId}`));
  return moved
    .filter(({ c, folder }) => c.folder === folder || !c.sessionId || !here.has(`${folder}\n${c.sessionId}`))
    .map(({ c, folder }) => (c.folder === folder ? c : { ...c, folder }));
}

export function loadSaved(): SavedChat[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((c) => typeof c?.folder === "string") : [];
  } catch {
    return [];
  }
}

const AFTER_UPDATE_KEY = "session.restoreAfterUpdate";
/** How long a restart to update may take before the mark it left is taken for a stale one. */
const AFTER_UPDATE_MAX_AGE = 10 * 60_000;

/** A restart to update is about to stop every chat: the next launch brings them back by itself, without the card's click. */
export function markRestoreAfterUpdate(now = Date.now()) {
  try {
    localStorage.setItem(AFTER_UPDATE_KEY, String(now));
  } catch {
    // storage unavailable; the chats are offered on the card instead
  }
}

/** Whether this launch follows a restart to update that asked for its chats back. Looking doesn't use it up (see `clearRestoreAfterUpdate`). */
export function restoreAfterUpdatePending(now = Date.now()): boolean {
  try {
    const at = Number(localStorage.getItem(AFTER_UPDATE_KEY));
    return Number.isFinite(at) && at > 0 && now - at <= AFTER_UPDATE_MAX_AGE;
  } catch {
    return false;
  }
}

export function clearRestoreAfterUpdate() {
  try {
    localStorage.removeItem(AFTER_UPDATE_KEY);
  } catch {
    // storage unavailable
  }
}

export function save(chats: SavedChat[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(chats));
  } catch {
    // storage unavailable; there'll just be nothing to restore
  }
}
