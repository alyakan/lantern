import { chatState, chatTitle, type Chats } from "../sessions";
import type { State } from "../store";
import type { RecentFolder } from "../types";
import { basename } from "./diff";
import { needingYou, orchestraNodes, teamNodes } from "./orchestraView";
import { orderProjects } from "./projectOrder";
import { agentName } from "./provider";

/** How a chat reads in the sidebar. `draft`: text typed in its box but not sent. */
export type ChatDot = "running" | "waiting" | "draft" | "done";

export interface SidebarChat {
  slot: string;
  title: string;
  provider?: string;
  state: ChatDot;
  /** It finished while you were elsewhere and you haven't opened it since. */
  unread: boolean;
  /** How many tasks it still runs in the background. */
  background: number;
  sessionId: string | null;
  /** The chat on screen (an agent, when it's the one focused on the canvas). */
  active: boolean;
  pinned: boolean;
  /** An agent started in a role: the role's name ("Reviewer"). */
  role?: string;
  /** When it last did something (working: when its turn began), for the time its row shows; absent when it never has. */
  at?: number;
  /** Its project's coordinator: listed first in the project, with the coordinator's mark. */
  coordinator?: boolean;
  /** A thread the user marked resolved: folded under Resolved. */
  resolved?: boolean;
}

/** A chat, or a team: its Lead's chat with the agents it runs nested under it. */
export type SidebarItem = ({ kind: "chat" } & SidebarChat) | ({ kind: "team"; agents: SidebarChat[] } & SidebarChat);

/** What is open in one project: its chats and teams (the ones that need you first), and how many things need you. */
export interface ProjectOpen {
  items: SidebarItem[];
  /** Claude's session ids of everything open here, so a past chat that is open isn't listed twice. */
  sessionIds: string[];
  /** Chats, agents and merges waiting on you. */
  needs: number;
  /** Where to go to answer the first of them: the chat, or the team's canvas and the agent in it. */
  target: { slot: string; team: string | null } | null;
}

/** A project the sidebar's list of projects (History's filter, the saved order) has, with what is open in it. */
export interface SidebarProject {
  folder: string;
  /** The folder's name, with its parent's when another project has the same one. */
  label: string;
  /** Open chats and teams; empty when none is open. */
  items: SidebarItem[];
  needs: number;
  target: ProjectOpen["target"];
  /** There is something open in it. */
  hasOpen: boolean;
}

/** How a state reads, as words. */
export const DOT_LABEL: Record<ChatDot, string> = { running: "Working", waiting: "Needs you", draft: "Draft", done: "Done" };

/** What a chat shows: needing you beats an unread finish, which beats the plain state. */
export function markOf(chat: Pick<SidebarChat, "state" | "unread">): ChatDot | "unread" {
  return chat.unread && chat.state !== "waiting" ? "unread" : chat.state;
}

/** One open chat, team or agent as the sidebar's square (a team is its Lead, with the team's combined state). */
export interface CompactChip {
  slot: string;
  team: boolean;
  title: string;
  provider?: string;
  state: ChatDot;
  unread: boolean;
  /** On screen: the chat, or for a team its canvas or an agent focused on it. */
  active: boolean;
  /** "Working", "Needs you", "Unread"… */
  status: string;
  /** One or two capitals from the title, for the square. */
  initials: string;
  pinned: boolean;
  /** How many tasks it still runs in the background. */
  background: number;
  /** An agent started in a role: the role's name ("Reviewer"). */
  role?: string;
  /** When it last did something (working: when its turn began). */
  at?: number;
  /** Its project's coordinator. */
  coordinator?: boolean;
}

export interface CompactGroup {
  folder: string;
  /** The project's name (with its parent's when another open project has the same one). */
  label: string;
  /** Two capitals of the project's name, for the label above its squares. */
  initials: string;
  chips: CompactChip[];
  /** The same chats and teams with their agents nested (the open pane's rows), and what needs you here. */
  items: SidebarItem[];
  needs: number;
}

const FILLER = new Set(["a", "an", "the", "of", "to", "for", "and", "in", "on"]);

/**
 * Capitals from a name: the first letters of its first two words (my-app: MA), skipping filler words (a, the, of, to,
 * for…). A single word gives its first `single` letters (a project's name: two, so lantern is LA; a chat's title: one).
 */
export function initials(name: string, single = 1): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w.toLowerCase()));
  const use = kept.length > 0 ? kept : words;
  const letters = use.length > 1 ? use.slice(0, 2).map((w) => [...w][0]) : [...(use[0] ?? "?")].slice(0, single);
  return letters.join("").toUpperCase();
}

/** A chat's initials from its title: a chat or team with no title yet ("New chat", "New team") is N. */
export const chatInitials = (title: string): string => (/^new (chat|team)$/i.test(title.trim()) ? "N" : initials(title));

/** An open chat, a team (its Lead, with its agents' state) or an agent, as a square with its status. */
export function chipOf(item: SidebarChat | SidebarItem): CompactChip {
  const mark = markOf(item);
  const team = "kind" in item && item.kind === "team";
  return {
    slot: item.slot,
    team,
    title: item.title,
    provider: item.provider,
    state: item.state,
    unread: item.unread,
    active: item.active || (team && "agents" in item && item.agents.some((a) => a.active)),
    status: mark === "unread" ? "Unread" : DOT_LABEL[mark],
    initials: chatInitials(item.title),
    pinned: item.pinned,
    background: item.background,
    ...(item.role ? { role: item.role } : {}),
    ...(item.at ? { at: item.at } : {}),
    ...(item.coordinator ? { coordinator: true } : {}),
  };
}

/**
 * A project's coordinator, when it has one. The project is that chat: the sidebar lists it as the project's one row (its threads
 * are in the chat's own list), and choosing the project opens it. Any chat beside it (a routine's) is listed after it.
 */
export function coordinatorOf(items: SidebarItem[]): SidebarItem | undefined {
  return items.find((i) => i.coordinator);
}

/** Each folder's name for a list of projects: the folder's name, with its parent's when another one in the list has the same. */
export function projectLabels(folders: string[]): string[] {
  const names = folders.map(basename);
  return folders.map((folder, i) => {
    const parent = basename(folder.slice(0, Math.max(folder.lastIndexOf("/"), 0)) || "/");
    return names.filter((n) => n === names[i]).length > 1 ? `${names[i]} · ${parent}` : names[i];
  });
}

/**
 * What is open, as the collapsed sidebar lists it: the projects with something open, in the order the sidebar lists
 * them (the recent list's), each with its chats and teams. An agent is never listed on its own, only inside its team.
 */
export function compactGroups(open: Record<string, ProjectOpen>, recent: RecentFolder[], order: string[] = []): CompactGroup[] {
  const rank = (folder: string) => recent.findIndex((r) => r.path === folder);
  const newest = Object.keys(open)
    .filter((f) => open[f].items.length > 0)
    .sort((a, b) => rank(a) - rank(b));
  const folders = orderProjects(newest, order).listed;
  const names = folders.map(basename);
  const labels = projectLabels(folders);
  return folders.map((folder, i) => {
    const label = labels[i];
    const chips = open[folder].items.map(chipOf);
    return { folder, label, initials: initials(names[i], 2), chips, items: open[folder].items, needs: open[folder].needs };
  });
}

/** Everything that waits on you, in every project: what the title bar's button counts while the sidebar is hidden. */
export function needsYou(open: Record<string, ProjectOpen>): number {
  return Object.values(open).reduce((n, p) => n + p.needs, 0);
}

/**
 * When a chat last did something, for ordering its row. A chat that is working now ranks by when its turn began, so two
 * chats working at once don't trade places with every line they write; one that isn't, by when it last did anything.
 * A chat that never has (nothing sent, nothing read back) has no time, and ties keep the order they were opened in.
 */
function recencyOf(s: State, state: ChatDot): { live: boolean; at: number } {
  const sent = [...s.items].reverse().find((it) => it.type === "user" && it.at !== undefined);
  const sentAt = sent?.type === "user" ? sent.at : undefined;
  const live = state === "running";
  return { live, at: (live ? (sentAt ?? s.activityAt) : (s.activityAt ?? sentAt)) ?? 0 };
}

/** What a team ranks by: working if any of its chats is (by the latest of those), else the latest of them all. */
function teamRecency(members: { live: boolean; at: number }[]): { live: boolean; at: number } {
  const live = members.some((m) => m.live);
  return { live, at: Math.max(0, ...members.filter((m) => m.live === live).map((m) => m.at)) };
}

/**
 * Every open chat grouped by the project it is in. A team's Lead is one row with its agents under it (an agent is never
 * listed on its own, whatever its worktree's folder is); a chat with no folder yet isn't listed. Within a project the
 * chats keep the order they were opened in, or with `byActivity` are ordered by recent activity: the ones working now
 * first, then the rest newest first. Needing you changes the dot and the count, not the place.
 */
export function openProjects(chats: Chats, opts: { titles: Record<string, string>; drafts: Record<string, string>; unread: Record<string, number>; pinned: Record<string, string[]>; byActivity?: boolean }): Record<string, ProjectOpen> {
  const out: Record<string, ProjectOpen> = {};
  const recency = new Map<string, { live: boolean; at: number }>();
  const pinnedIn = (folder: string | null, id: string | null) => !!folder && !!id && (opts.pinned[folder] ?? []).includes(id);
  const nodes = orchestraNodes(chats, () => "Lead");
  const row = (slot: string, waiting = false): SidebarChat => {
    const s = chats.slots[slot];
    const state = waiting ? "waiting" : chatState(s, opts.drafts[slot]);
    const agent = chats.agents[slot];
    const { at } = recencyOf(s, state);
    return {
      slot,
      title: agent?.name ?? chatTitle(s, opts.titles),
      provider: agentName(s.provider),
      state,
      unread: !!opts.unread[slot] && state === "done",
      background: s.backgroundTasks.length,
      sessionId: s.sessionId,
      active: slot === chats.active,
      pinned: pinnedIn(s.folder, s.sessionId),
      ...(agent?.role ? { role: agent.role.label } : {}),
      ...(at ? { at } : {}),
      ...(s.coordinator && !agent ? { coordinator: true } : {}),
      ...(agent?.resolved ? { resolved: true } : {}),
    };
  };
  for (const [slot, s] of Object.entries(chats.slots)) {
    if (!s.folder || chats.agents[slot]) continue;
    const project = (out[s.folder] ??= { items: [], sessionIds: [], needs: 0, target: null });
    if (s.sessionId) project.sessionIds.push(s.sessionId);
    // A chat with threads is listed with them folded under it; any other chat is a row of its own.
    if (!Object.values(chats.agents).some((a) => a.parent === slot)) {
      const chat = row(slot);
      recency.set(slot, recencyOf(s, chat.state));
      project.items.push({ kind: "chat", ...chat });
      if (chat.state === "waiting") {
        project.needs += 1;
        project.target ??= { slot, team: null };
      }
      continue;
    }
    // A chat with threads: the chat, and every thread it started.
    const members = teamNodes(nodes, slot);
    const needing = new Set(needingYou(members, chats.slots));
    const agents = members.filter((n) => n.role === "worker").map((n) => row(n.slot, needing.has(n.slot)));
    for (const a of agents) if (a.sessionId) project.sessionIds.push(a.sessionId);
    const lead = row(slot, needing.has(slot));
    const all = [lead, ...agents];
    const team = teamRecency(all.map((c) => recencyOf(chats.slots[c.slot], c.state)));
    recency.set(slot, team);
    const state: ChatDot = needing.size > 0 ? "waiting" : all.some((c) => c.state === "running") ? "running" : "done";
    // A coordinator's row stands for its threads too (they aren't listed in the sidebar): it is the current one while a thread is on screen.
    const active = lead.coordinator ? all.some((c) => c.active) : lead.active;
    project.items.push({ kind: "team", ...lead, state, unread: state !== "waiting" && all.some((c) => c.unread), background: all.reduce((n, c) => n + c.background, 0), active, ...(team.at ? { at: team.at } : {}), agents });
    if (needing.size > 0) {
      project.needs += needing.size;
      const first = [...needing][0];
      project.target ??= { slot: first, team: slot };
    }
  }
  // Only when asked to: otherwise a chat keeps its place, so opening one never moves it. Working now first, then newest
  // first; a stable sort keeps chats with the same time in the order they were opened.
  const rank = (slot: string) => recency.get(slot) ?? { live: false, at: 0 };
  if (opts.byActivity) for (const project of Object.values(out)) project.items.sort((a, b) => Number(rank(b.slot).live) - Number(rank(a.slot).live) || rank(b.slot).at - rank(a.slot).at);
  // A project's coordinator is always its first row, whatever the order.
  for (const project of Object.values(out)) project.items.sort((a, b) => Number(!!b.coordinator) - Number(!!a.coordinator));
  return out;
}

/**
 * The projects the sidebar lists, newest first, for orderProjects: those with a chat open (in the order of the recent
 * list, a project that isn't on it yet ahead of the rest), then the other recent folders. `hidden` folders (removed from
 * recents) only show while a chat is open in them. Before there is a saved order, this is the order shown.
 */
export function projectFolders(recent: RecentFolder[], hidden: string[], open: Record<string, unknown>): string[] {
  const rank = (folder: string) => recent.findIndex((r) => r.path === folder);
  const opened = Object.keys(open).sort((a, b) => rank(a) - rank(b));
  const others = recent.map((r) => r.path).filter((f) => !open[f] && !hidden.includes(f));
  return [...opened, ...others];
}

/**
 * The projects the sidebar knows, in the user's order (`order`, see orderProjects: a project not in it yet goes on top):
 * the ones History lists past chats of.
 */
export function sidebarProjects(input: { recent: RecentFolder[]; hidden: string[]; open: Record<string, ProjectOpen>; order?: string[] }): SidebarProject[] {
  const { recent, hidden, open } = input;
  const folders = orderProjects(projectFolders(recent, hidden, open), input.order ?? []).listed;
  const labels = projectLabels(folders);
  return folders.map((folder, i) => {
    const o = open[folder];
    return {
      folder,
      label: labels[i],
      items: o?.items ?? [],
      needs: o?.needs ?? 0,
      target: o?.target ?? null,
      hasOpen: !!o,
    };
  });
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long ago, in its largest unit: "12s", "2m", "1h". */
const shortSince = (ms: number) => (ms < MINUTE ? `${Math.floor(ms / SECOND)}s` : ms < HOUR ? `${Math.floor(ms / MINUTE)}m` : `${Math.floor(ms / HOUR)}h`);

/** A day before today: "Yesterday", a weekday this past week ("Mon"), then a date ("Dec 3"). */
function dayWord(at: number, now: number): string {
  const day = (ms: number) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const days = Math.round((day(now) - day(at)) / DAY);
  if (days <= 1) return "Yesterday";
  if (days < 7) return new Date(at).toLocaleDateString("en-US", { weekday: "short" });
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * The second line of a row in the open sidebar: how it is, and since when. Working counts from when its turn began
 * ("Working · 2m"); a finished chat says how long ago ("Done · 1h"), or only the day once that is more than a day back
 * ("Yesterday"); needing you and a draft say just that.
 */
export function rowStatus(chip: Pick<CompactChip, "state" | "unread" | "at">, now: number): string {
  const since = chip.at ? Math.max(0, now - chip.at) : null;
  switch (chip.state) {
    case "waiting":
      return DOT_LABEL.waiting;
    case "draft":
      return DOT_LABEL.draft;
    case "running":
      return since === null ? DOT_LABEL.running : `${DOT_LABEL.running} · ${shortSince(since)}`;
    case "done":
      if (since === null) return DOT_LABEL.done;
      return since < DAY ? `${DOT_LABEL.done} · ${shortSince(since)}` : dayWord(chip.at!, now);
  }
}
