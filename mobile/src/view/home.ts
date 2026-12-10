/** What the Home screen says: its headline, its stack of cards, and each chat's row. */
import type { RemoteChat } from "../protocol/generated/RemoteChat";
import type { Waiting } from "../protocol/generated/Waiting";
import { promptView, type PromptView } from "./prompts";
import { teamKindOf, type TeamKind } from "./teamClose";

/** A relative time in a few words: "now", "4 min", "2 h", "3 days". */
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "now";
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "1 day" : `${d} days`;
}

/** A time in the fewest letters, as a row's right side says how long a chat has worked: "4 min" is "4m", "2 h" "2h", "3 days" "3d". */
export function short(time: string): string {
  return time.replace(/^(\d+) min$/, "$1m").replace(/^(\d+) h$/, "$1h").replace(/^(\d+) days?$/, "$1d");
}

/** When a chat finished, as its row says it: "done 15:21" today, "done Tue" this week, "done 3 Dec" before that. */
export function doneWhen(at: number, now: number): string {
  const d = new Date(at);
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return `done ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (now - at < 6 * 86_400_000) return `done ${d.toLocaleDateString("en-GB", { weekday: "short" })}`;
  return `done ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}`;
}

export interface Card {
  waiting: Waiting;
  view: PromptView;
  /** "Release 0.1.53, in lantern" */
  from: string;
  chat: RemoteChat | undefined;
}

/** The stack, oldest first: each waiting prompt with what it says and the chat it is in. */
export function cards(waiting: Waiting[], chats: RemoteChat[]): Card[] {
  return [...waiting]
    .sort((a, b) => a.at - b.at)
    .map((w) => {
      const chat = chats.find((c) => c.slot === w.slot);
      const title = w.chat_title ?? chat?.title ?? "A chat";
      const project = chat?.project;
      return { waiting: w, view: promptView(w.tool_name, w.input), from: project ? `${title}, in ${project}` : title, chat };
    });
}

/**
 * What waits, in a line of counts by kind and project, as the Needs you card says it: "1 approval in lantern · 1 question in
 * fuelfox". A plan and a question are named; everything else asks to be allowed, so it is an approval. The oldest's comes first.
 */
export function needsSummary(list: Card[]): string {
  const parts = new Map<string, { kind: string; project: string; n: number }>();
  for (const c of list) {
    const kind = c.view.tag === "A question" ? "question" : c.view.tag === "A plan" ? "plan" : "approval";
    const project = c.chat?.project || c.waiting.chat_title || "a chat";
    const key = `${kind}\n${project}`;
    const had = parts.get(key);
    parts.set(key, { kind, project, n: (had?.n ?? 0) + 1 });
  }
  return [...parts.values()].map((p) => `${p.n} ${p.kind}${p.n === 1 ? "" : "s"} in ${p.project}`).join(" · ");
}

/** A colour the Mac sent for a project, if it is a plain "#rrggbb": what the phone shows is only ever that or nothing. */
export function projectColorOf(color: unknown): string | null {
  return typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? color : null;
}

/** A project's colour as a quiet fill behind its name (the colour at about 15%), and the colour itself for the words; plain ones for a project the Mac gave no colour. */
export function projectTint(color: string | null, plain: { bg: string; fg: string } = { bg: "#dce2e8", fg: "#566272" }): { bg: string; fg: string } {
  if (!color) return plain;
  // The words are in the project's colour, kept readable: a light one (a yellow, a mint) is darkened on the light page, and a very
  // dark one lightened on the night one. Which page it is shows in the plain tint's words, light on the night.
  const night = luminance(plain.fg) > 0.3;
  const l = luminance(color);
  const fg = !night && l > 0.45 ? mix(color, "#000000", 0.45) : night && l < 0.08 ? mix(color, "#ffffff", 0.45) : color;
  return { bg: `${color}26`, fg };
}

/** How light a colour looks (0 black to 1 white), as WCAG reckons it; a colour that isn't "#rrggbb" counts as middling. */
export function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0.2;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** `hex` moved `by` (0 to 1) of the way to `to`. */
function mix(hex: string, to: string, by: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(1 + i, 3 + i), 16);
  return `#${[0, 2, 4].map((i) => Math.round(ch(hex, i) + (ch(to, i) - ch(hex, i)) * by).toString(16).padStart(2, "0")).join("")}`;
}

export interface Row {
  slot: string;
  title: string;
  provider?: string;
  project: string;
  /** The colour the Mac's window gives the project ("#rrggbb"), when it said. */
  projectColor: string | null;
  /** The tile's letter: the project's first (a team's agent: its role's), else the title's. */
  initial: string;
  status: RemoteChat["status"];
  /** When the chat was last active, for ordering groups. */
  activeAt: number;
  /** What is said at the right: "Asleep", "4 min", "Needs you", "Stopped"; null while working (a moving bar shows). */
  note: string | null;
  /** Claude has gone on in it since it was last shown on this phone, and it is waiting (not working, asleep or asking: those say so already). */
  unread: boolean;
  /** Where the chat stands in the list: 0 needs you, 1 working, 2 the rest (idle, asleep, stopped). */
  rank: number;
  /** What the chat is ordered by within its rank, newest first: when it started (working), else when it was last active. */
  sortAt: number;
  /** Pinned to the top of the list on this phone. */
  pinned?: boolean;
  /** One short line of what it is doing or last said, when the Mac sent one (an older Mac sends none). */
  preview: string | null;
  /** How long it has been working ("4 min"), once it has been for a while; null when it isn't working or has only just begun. */
  elapsed: string | null;
  /** A team's agent: its role as the Mac names it ("Reviewer"), when it has one. */
  role?: string;
  /** A team's Lead: its agents, folded under it in the list's order, and what they add up to. */
  team?: Team;
  /** A team's chat: an agent, or its Lead (closed the Mac's way, with what it would lose said first). */
  teamKind?: TeamKind;
}

/** A team's agents as its Lead's row holds them. */
export interface Team {
  agents: Row[];
  working: number;
  needsYou: number;
}

/** What a team's folded agents add up to, in a few words: "6 agents · 2 working · 1 needs you". */
export function teamSummary(team: Team): string {
  const n = team.agents.length;
  return [n === 1 ? "1 agent" : `${n} agents`, ...(team.working ? [`${team.working} working`] : []), ...(team.needsYou ? [team.needsYou === 1 ? "1 needs you" : `${team.needsYou} need you`] : [])].join(" · ");
}

const STATUS_NOTE: Record<RemoteChat["status"], (c: RemoteChat, now: number) => string | null> = {
  needs_you: () => "Needs you",
  working: () => null,
  idle: (c, now) => ago(c.active_at, now),
  asleep: () => "Asleep",
  ended: () => "Stopped",
};

/** Whether a chat has something new: it is waiting, and has moved on since `seen` (where this phone last showed it; null while that isn't known). */
export function isUnread(c: RemoteChat, seen: Record<string, number> | null): boolean {
  return seen !== null && c.status === "idle" && c.active_at > (seen[c.slot] ?? 0);
}

const RANK: Record<RemoteChat["status"], number> = { needs_you: 0, working: 1, idle: 2, asleep: 2, ended: 2 };

/**
 * The list's order: what needs you first, then what is working, then the rest, each the newest first. A working chat is
 * ordered by when it started (`workingSince`), not by its last event, which moves all the time and would shuffle the list
 * under the finger while several work. Ties fall to the slot, so the order is always the same one.
 */
export function byOrder(a: Row, b: Row): number {
  // A pinned chat is at the top, whatever it is doing; the pinned ones are in the list's usual order among themselves.
  return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || a.rank - b.rank || b.sortAt - a.sortAt || (a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0);
}

/**
 * An agent's name without its role at the front ("qa-tester-number-gate", a QA tester's, is "number-gate"): its row says the role
 * under it, and the rest is what tells two agents of a role apart, which a long name would cut off. A name that is only its role
 * stays as it is.
 */
export function withoutRole(name: string, role: string | undefined): string {
  if (!role) return name;
  const slug = role.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const rest = slug && name.toLowerCase().startsWith(`${slug}-`) ? name.slice(slug.length + 1).replace(/^[-_\s]+/, "") : "";
  return rest || name;
}

/**
 * Every chat as a row, in the list's order (see `byOrder`). `workingSince` is when each working chat was first seen working.
 * A team's agents are not rows of their own: each is folded under its Lead's row (as the Mac's sidebar has them), and the Lead
 * stands where its most pressing one would (an agent that needs you takes the team up to what needs you). An agent whose Lead
 * isn't listed is a row of its own.
 */
export function rows(chats: RemoteChat[], now: number, seen: Record<string, number> | null = null, workingSince: Record<string, number> = {}, pins: string[] = []): Row[] {
  const all = chats.map((c): Row => {
    const role = c.role?.trim() || undefined;
    const title = withoutRole(c.title?.trim() ?? "", role) || (role ?? (c.workflow === "team" ? "New team" : "New chat"));
    const sortAt = c.status === "working" ? workingSince[c.slot] ?? c.active_at : c.active_at;
    const spent = c.status === "working" ? ago(sortAt, now) : "now";
    const provider = c.provider || "Claude";
    // The tile is the project's letter (in its colour), so a chat is placed before it is read; an agent's is its role's letter,
    // since the agents of a team are told apart by what they do.
    const initial = ([...(role ?? (c.project?.trim() || title))][0] ?? "?").toUpperCase();
    const teamKind = teamKindOf(c);
    return { provider, preview: c.preview?.trim() || null, elapsed: spent === "now" ? null : spent, rank: RANK[c.status], sortAt, slot: c.slot, title, project: c.project ?? "", projectColor: projectColorOf(c.project_color), initial, status: c.status, activeAt: c.active_at, note: STATUS_NOTE[c.status](c, now), unread: isUnread(c, seen), ...(pins.includes(c.slot) ? { pinned: true } : {}), ...(role ? { role } : {}), ...(teamKind ? { teamKind } : {}) };
  });
  const bySlot = new Map(all.map((r) => [r.slot, r]));
  const leadOf = new Map(chats.filter((c) => c.lead && c.lead !== c.slot && bySlot.has(c.lead)).map((c) => [c.slot, c.lead!]));
  const agentsOf = new Map<string, Row[]>();
  for (const [slot, lead] of leadOf) agentsOf.set(lead, [...(agentsOf.get(lead) ?? []), bySlot.get(slot)!]);
  return all
    .filter((r) => !leadOf.has(r.slot))
    .map((r) => {
      const agents = agentsOf.get(r.slot);
      if (!agents) return r;
      const sorted = [...agents].sort(byOrder);
      const members = [r, ...sorted];
      const rank = Math.min(...members.map((m) => m.rank));
      const sortAt = Math.max(...members.filter((m) => m.rank === rank).map((m) => m.sortAt));
      const team: Team = { agents: sorted, working: sorted.filter((a) => a.status === "working").length, needsYou: sorted.filter((a) => a.status === "needs_you").length };
      return { ...r, rank, sortAt, team, unread: r.unread || sorted.some((a) => a.unread), ...(team.needsYou && r.status !== "working" ? { note: "Needs you" } : {}) };
    })
    .sort(byOrder);
}

/** The labelled stretches of the recent list. */
export type SectionKey = "pinned" | "working" | "earlier";

export interface Section {
  key: SectionKey;
  label: string;
  rows: Row[];
}

const SECTION_LABEL: Record<SectionKey, string> = { pinned: "Pinned", working: "Working", earlier: "Earlier" };
const SECTION_ORDER: SectionKey[] = ["pinned", "working", "earlier"];

/**
 * The rows of the list (already in `byOrder`) cut into the stretches Saffron & Ink's Chats board has: Working (a chat that waits
 * on you is mid-turn too, and comes first in it, as the list's order has it), then Earlier, everything that has finished (idle,
 * asleep, stopped), the most recent first. Pinned chats, when there are any, are a stretch of their own above.
 */
export function sections(list: Row[]): Section[] {
  const by = new Map<SectionKey, Row[]>();
  for (const r of list) {
    const key: SectionKey = r.pinned ? "pinned" : r.rank <= 1 ? "working" : "earlier";
    by.set(key, [...(by.get(key) ?? []), r]);
  }
  return SECTION_ORDER.flatMap((key): Section[] => (by.has(key) ? [{ key, label: SECTION_LABEL[key], rows: by.get(key)! }] : []));
}

/** Whether a chat answers a search: every word typed is somewhere in its title, project, role or preview (case aside); nothing typed matches all. A team answers when its Lead or one of its agents does. */
export function matches(r: Row, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = `${r.title} ${r.project} ${r.role ?? ""} ${r.preview ?? ""}`.toLowerCase();
  return words.every((w) => text.includes(w)) || (r.team?.agents.some((a) => matches(a, query)) ?? false);
}

/** How Home lists the chats: all of them, the most recent first, or under their project. */
export type Grouping = "recent" | "project";

export interface Group {
  /** The project's name; "" for chats with none. */
  project: string;
  rows: Row[];
  /** How many of them need you. */
  needsYou: number;
  /** How many of them are unread. */
  unread: number;
}

/** The projects by name, those with none last. */
const byName = (a: Group, b: Group) => (a.project === "" ? 1 : b.project === "" ? -1 : a.project.localeCompare(b.project, undefined, { sensitivity: "base" }) || (a.project < b.project ? -1 : a.project > b.project ? 1 : 0));

/**
 * The rows under their projects, in the list's order inside each. The projects are by name (chats with no project last) and
 * stay where they are however their chats move: a chat that needs you or starts working does not carry its project up the
 * list (the card says so itself, with its dot). Projects are told apart by name, which is all a phone is told of a folder.
 */
export function groups(list: Row[]): Group[] {
  const byProject = new Map<string, Row[]>();
  for (const r of list) byProject.set(r.project, [...(byProject.get(r.project) ?? []), r]);
  return [...byProject]
    .map(([project, rs]): Group => {
      const sorted = [...rs].sort(byOrder);
      return { project, rows: sorted, needsYou: rs.reduce((n, r) => n + (r.status === "needs_you" ? 1 : 0) + (r.team?.needsYou ?? 0), 0), unread: rs.filter((r) => r.unread).length };
    })
    .sort(byName);
}
