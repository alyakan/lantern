import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { CloseAgreed, CloseCheck, MovedFolder, RecentFolder } from "../types";
import { usePersistentState } from "../lib/layout";
import { ACTIONS, shortcutLabel } from "../lib/actions";
import { PROJECT_COLORS, assignColors } from "../lib/projectColors";
import { rowOf, projectGroups, coordinatorOf, projectFolders, rowMark, rowStatus, type ChatDot, type RowMark, type SidebarRow, type ProjectGroup, type ProjectOpen, type SidebarChat, type SidebarItem } from "../lib/sidebar";
import { lostText } from "../lib/orchestraView";
import { BoxIcon, ChartIcon, ChatsIcon, ChevronIcon, CrossIcon, DiskIcon, GearIcon, HubIcon, MoreIcon, NoteIcon, PhoneIcon, PinIcon, PlusIcon, PullIcon, SearchIcon, StackIcon, TimelineIcon } from "./icons";
import { CLAUDE, providerName } from "../lib/provider";
import { Inbox, type InboxProps } from "./Inbox";
import { MovedNotice } from "./MovedFolders";
import { Timeline } from "./Timeline";
import type { TimelineEvent } from "../lib/timeline";
import { moveFocus } from "./useMenuKeys";
import { moveProject, orderProjects } from "../lib/projectOrder";
import { useReorder } from "../lib/useReorder";
import { useTodoCounts, type TodoCount } from "../lib/todos";
import { useAnchored, type Anchor } from "../lib/useAnchored";

/** The sidebar card's width in pixels: what the drag edge keeps between these. */
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 288;
/** What a Claude chat's provider is called: a row names its provider only when it is another. */
const CLAUDE_NAME = providerName(CLAUDE);
const clampWidth = (w: number) => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(w)));

/** How long "Closed 3 finished chats" stays under a project's header. */
const NOTICE_MS = 4000;

const shortcut = (id: string) => {
  const def = ACTIONS.find((a) => a.id === id);
  return def ? shortcutLabel(def) : null;
};

export interface SidebarHandlers {
  /** Goes to an open chat: a chat, or one of its threads. */
  onChat: (slot: string) => void;
  /** Names a chat, as the History menu's Rename does (the app finds its conversation; a chat with none yet is left alone). Absent: the menu has no Rename. */
  onRename?: (slot: string, title: string) => void;
  /** Closes chats (any, the one on screen too: the app shows another, or the start screen). Asking first is the sidebar's job. */
  onCloseChats: (slots: string[]) => void;
  /** What closing a thread would throw away, and closing it (its worktree and branch go with it). */
  closeCheck: (worker: string) => Promise<CloseCheck>;
  closeWorker: (worker: string, agreed?: CloseAgreed) => Promise<void>;
  /** Search: History, the past chats of every project under its search box. */
  onHistory: () => void;
  onNewChatIn: (folder: string) => void;
  onBringOld: (folder: string) => void;
  /** Opens the project's notes: the text every new chat in it starts with. */
  onProjectNotes: (folder: string) => void;
  /** Starts the project's coordinator, moving its open chats under it (or opens the one it has). Absent: the menu doesn't offer it. */
  onStartCoordinator?: (folder: string) => void;
  /** Opens the project's setup: what runs in each new agent's worktree, and its Run command. */
  onSetup: (folder: string) => void;
  onReveal: (folder: string) => void;
  onRemove: (folder: string) => void;
  /** Opens the project's "Pull request checks" choice (Off, Tell me, Fix it myself). */
  onPrChecks: (folder: string) => void;
  onOpenFolder: () => void;
  /** New ▾, for the project on screen. */
  onNewChat: () => void;
  /** "Thread": a thread of the chat on screen; absent when it can't start one (Step by step, another provider, a thread). */
  onNewThread?: () => void;
  onReviewPr: () => void;
}

/**
 * What the sidebar last showed, kept by the app across the sidebar being shown again (each peek is a new one): it starts
 * from this instead of an empty list, and reads it all again behind it, so the projects don't change order as it fills in.
 */
export interface SidebarMemory {
  recent: RecentFolder[];
}

export const sidebarMemory = (): SidebarMemory => ({ recent: [] });

/**
 * pinned: the card beside the chat, at the saved width. peek: the same card over the chat, from the window's edge, while the
 * sidebar is hidden (the app slides it in).
 */
export type SidebarMode = "pinned" | "peek";

interface Props extends SidebarHandlers {
  mode: SidebarMode;
  /** Out of sight past the window's edge, still mounted: what floats from it closes. */
  away?: boolean;
  /** How wide the card is. */
  width: number;
  onWidth: (width: number) => void;
  /** What is open, by project (see openProjects), and the project on screen with its branch. */
  open: Record<string, ProjectOpen>;
  currentFolder: string | null;
  branch: string | null;
  /** New ▾ can start something (a project is open, and its chat isn't starting). */
  canNew: boolean;
  loadRecent: () => Promise<RecentFolder[]>;
  /** Projects removed from the recents (they still show while a chat is open in them). */
  hidden: string[];
  /** Folders that seem to have moved, with what to do about them. */
  moved: MovedFolder[];
  onRelocate: (from: MovedFolder) => void;
  onDismissMoved: (old: string) => void;
  /** What it showed last time (see SidebarMemory); without it, it starts empty. */
  memory?: SidebarMemory;
  /** The user's order of the projects (folder paths, see orderProjects), and saving a new one. */
  order?: string[];
  onOrder?: (order: string[]) => void;
  /** Each project's colour, an index into PROJECT_COLORS by folder (saved by the app, see assignColors). */
  colors: Record<string, number>;
  /** The colours with a project new to them given one, to save. */
  onColors: (colors: Record<string, number>) => void;
  /** One project: the folder the sidebar shows on its own (null: every project), kept by the app (a phone can pick it too). */
  single: string | null;
  onSingle: (folder: string | null) => void;
  /** The projects that have notes: each is marked on its header. */
  noted?: string[];
  /** The timeline's events (see timelineEvents), asked for only while it is shown: without it there is no Chats | Timeline switch. */
  timeline?: () => TimelineEvent[];
  /** The phones connected now (Remote control), named at the sidebar's foot; pressing it opens Remote control. */
  phones?: string[];
  onPhones?: () => void;
  /** What needs you, as a row whose list opens beside it. */
  inbox?: InboxProps;
  /** The Insights panel. */
  insights?: { onOpen: () => void; open?: boolean };
  /** The Storage panel; `suggested` is how many deletions Claude has marked there. */
  storage?: { onOpen: () => void; suggested: number; open?: boolean };
  /** Whose login the chat on screen runs on, named at the foot; pressing it opens Settings' accounts. */
  account?: { name: string; onOpen: () => void };
  /** Settings, at the foot; `issues` are the MCP servers that are down or need a login ("sentry needs you to log in"). */
  settings?: { onOpen: () => void; issues: string[] };
}

/** The sidebar is away, or on its way: nothing of its own stays open over the chat. */
const AwayContext = createContext(false);

/** A menu's arrow keys, over the items inside it. */
const menuKeys = (e: ReactKeyboardEvent<HTMLElement>) => void moveFocus(e, [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')]);

/** The point a press was at, as something a menu opens from. */
const pointAt = (e: { clientX: number; clientY: number }): Anchor => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY });

/**
 * One of the sidebar's menus: drawn at the end of the page beside `at`, so the scrolled list never clips it. The first item has
 * the focus; a press elsewhere closes it, and so does Escape, which puts the focus back on `opener`, the button it came from.
 */
function RowMenu({ label, at, opener, onClose, className = "", children }: { label: string; at: () => Anchor | null | undefined; opener?: () => HTMLElement | null | undefined; onClose: () => void; className?: string; children: ReactNode }) {
  const root = useAnchored(true, at);
  const latest = useRef({ opener, onClose });
  latest.current = { opener, onClose };
  const away = useContext(AwayContext);
  useEffect(() => {
    if (away) latest.current.onClose();
  }, [away]);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus();
    const onDown = (e: MouseEvent) => {
      // A press on the button it came from is that button's: it closes the menu itself.
      const inside = root.current?.contains(e.target as Node) || latest.current.opener?.()?.contains(e.target as Node);
      if (!inside) latest.current.onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      latest.current.onClose();
      latest.current.opener?.()?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return createPortal(
    <div className={`menu sb-menu ${className}`.trim()} role="menu" aria-label={label} ref={root} onKeyDown={menuKeys}>
      {children}
    </div>,
    document.body,
  );
}

/** One of the sidebar's places: a thin icon and its name in one line, and at most one quiet thing at the end. */
function NavRow({ icon, label, end, className = "", ref, ...button }: { icon: ReactNode; label: string; end?: ReactNode; ref?: RefObject<HTMLButtonElement | null> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button ref={ref} className={`sb-nav ${className}`.trim()} {...button}>
      <span className="sb-icon">{icon}</span>
      <span className="sb-label">{label}</span>
      {end}
    </button>
  );
}

/** New: a chat in the project on screen, a thread of the chat on screen, or a review of one of its pull requests. */
function NewMenu({ canNew, onNewChat, onNewThread, onReviewPr }: Pick<Props, "canNew" | "onNewChat" | "onNewThread" | "onReviewPr">) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const item = (label: string, id: string | null, run: () => void) => (
    <button
      role="menuitem"
      className="menu-row"
      onClick={() => {
        setOpen(false);
        run();
      }}
    >
      <span className="menu-row-title">{label}</span>
      {id && shortcut(id) && <span className="menu-row-meta">{shortcut(id)}</span>}
    </button>
  );
  return (
    <>
      <NavRow ref={button} icon={<PlusIcon />} label="New" className={open ? "pressed" : ""} aria-haspopup="menu" aria-expanded={open} title="Start something new" disabled={!canNew} onClick={() => setOpen(!open)} />
      {open && (
        <RowMenu label="New" at={() => button.current?.getBoundingClientRect()} opener={() => button.current} onClose={() => setOpen(false)}>
          {item("Chat", "new-session", onNewChat)}
          {onNewThread && item("Thread", "new-thread", onNewThread)}
          {item("Review a PR…", null, onReviewPr)}
        </RowMenu>
      )}
    </>
  );
}

/** A project the sidebar can show on its own: its folder, its name, and its colour. */
interface SingleChoice {
  folder: string;
  label: string;
  color: string;
}

/**
 * The Projects row: its menu shows every project in the sidebar or only one of them, and opens another folder. While only one
 * shows, the row is that project's (its name, and its icon in the project's colour) with a + for a chat there and a × that
 * brings every project back.
 */
function ProjectsRow({ single, choices, onPick, onNewChatIn, onOpenFolder }: { single: SingleChoice | null; choices: SingleChoice[]; onPick: (folder: string | null) => void; onNewChatIn: (folder: string) => void; onOpenFolder: () => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  const openKey = shortcut("open-folder");
  return (
    <div className={`sb-only${single ? " on" : ""}`} {...(single ? { role: "status", "aria-label": `Only ${single.label}` } : {})} style={single ? ({ "--pc": single.color } as CSSProperties) : undefined}>
      <NavRow ref={button} icon={<BoxIcon />} label={single?.label ?? "Projects"} className={open ? "pressed" : ""} aria-label="Projects" aria-haspopup="menu" aria-expanded={open} title={single ? `Only ${single.folder} is shown` : "Show every project, or only one"} onClick={() => setOpen(!open)} />
      {single && (
        <span className="sb-only-actions">
          <button className="icon" aria-label={`New chat in ${single.label}`} title="New chat here" onClick={() => onNewChatIn(single.folder)}>
            <PlusIcon />
          </button>
          <button className="icon" aria-label="Show all projects" title="Show every project again" onClick={() => onPick(null)}>
            <CrossIcon />
          </button>
        </span>
      )}
      {open && (
        <RowMenu label="Projects" at={() => button.current?.getBoundingClientRect()} opener={() => button.current} onClose={() => setOpen(false)}>
          <button role="menuitemradio" aria-checked={!single} className={`menu-row${single ? "" : " current"}`} onClick={pick(() => onPick(null))}>
            <span className="menu-row-title">All projects</span>
          </button>
          {choices.map((c) => (
            <button key={c.folder} role="menuitemradio" aria-checked={single?.folder === c.folder} className={`menu-row${single?.folder === c.folder ? " current" : ""}`} title={c.folder} onClick={pick(() => onPick(c.folder))}>
              <span className="sb-swatch" style={{ "--pc": c.color } as CSSProperties} aria-hidden />
              <span className="menu-row-title">{c.label}</span>
            </button>
          ))}
          <div className="menu-sep" role="separator" />
          <button role="menuitem" className="menu-row" title="Open another folder for Claude to work in" onClick={pick(onOpenFolder)}>
            <span className="menu-row-title">Open folder…</span>
            {openKey && <span className="menu-row-meta">{openKey}</span>}
          </button>
        </RowMenu>
      )}
    </div>
  );
}

/** What a chat, a team or an agent is, for closing it: they are asked about and closed differently. */
interface CloseTarget {
  slot: string;
  kind: "chat" | "team" | "agent";
  title: string;
  state: ChatDot;
  /** A team's agents. */
  agents: string[];
}

/** A row's menu, open: the chat it is for, where it opens from, and the button to give the focus back to (none for a right click). */
interface RowMenuState {
  target: CloseTarget;
  at: Anchor;
  opener: HTMLElement | null;
  /** On a chat with threads: showing or folding them. */
  threads?: { open: boolean; toggle: () => void };
}

/** A question about closing, waiting for the user: nothing is stopped or removed until they say yes. */
interface Closing {
  target: CloseTarget;
  question: string;
  yes: string;
  /** What each agent to be closed was told it would lose, so closing it agrees to exactly that. */
  agreed: Record<string, CloseAgreed>;
  error: string | null;
  busy: boolean;
}

/** The close flow, as one project's rows use it. */
interface Closer {
  closing: Closing | null;
  /** Closes it, asking first when it works, or has a team, or work that would be lost. */
  ask: (target: CloseTarget) => void;
  /** Opens the row's menu (Rename, Close), or closes it when it is this row's already. */
  menu: (menu: RowMenuState) => void;
  /** The row whose menu is open. */
  menuFor: string | null;
  confirm: () => void;
  cancel: () => void;
}

const targetOf = (item: Pick<SidebarChat, "slot" | "title" | "state">, kind: CloseTarget["kind"], agents: string[] = []): CloseTarget => ({ slot: item.slot, kind, title: item.title, state: item.state, agents });
const itemTarget = (item: SidebarItem): CloseTarget => (item.kind === "team" ? targetOf(item, "team", item.agents.map((a) => a.slot)) : targetOf(item, "chat"));

/** The rename box's height with a little room: it never opens below the window. */
const RENAME_ROOM = 56;

/** Naming a chat, where the user pressed: its words are there to change, Enter keeps them, Escape or a press elsewhere doesn't. */
function RenameBox({ target, at, onSave, onCancel }: { target: CloseTarget; at: Anchor; onSave: (title: string) => void; onCancel: () => void }) {
  const root = useRef<HTMLFormElement>(null);
  const [title, setTitle] = useState(target.title);
  useEffect(() => {
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && onCancel();
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);
  return createPortal(
    <form
      className="sb-rename"
      role="group"
      aria-label={`Rename ${target.title}`}
      ref={root}
      style={{ left: at.left, top: Math.min(at.top, Math.max(0, window.innerHeight - RENAME_ROOM)) }}
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) onSave(title);
      }}
    >
      <input
        autoFocus
        aria-label="Chat name"
        value={title}
        maxLength={200}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      <button type="submit" className="sb-rename-save" disabled={!title.trim()}>
        Rename
      </button>
    </form>,
    document.body,
  );
}

/** Closing's question, inline under the row. */
function CloseConfirm({ closing, closer }: { closing: Closing; closer: Closer }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closer.cancel();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="sb-confirm" role="group" aria-label={`Close ${closing.target.title}`}>
      <span className="sb-confirm-text">{closing.error ? `Couldn't close it: ${closing.error}` : closing.question}</span>
      <span className="sb-confirm-actions">
        <button className="sb-confirm-yes" autoFocus disabled={closing.busy} onClick={closer.confirm}>
          {closing.busy ? "Closing…" : closing.yes}
        </button>
        <button className="sb-confirm-no" onClick={closer.cancel}>
          Cancel
        </button>
      </span>
    </div>
  );
}

/** What a row says to VoiceOver: the title, the project, the status, and what its threads do. */
const describe = (chip: SidebarRow, project: string, threads?: string) => {
  const extra = `${chip.ready ? ", ready to merge" : ""}${chip.pinned ? ", pinned" : ""}${chip.background > 0 ? `, ${chip.background} running in the background` : ""}${threads ? `, ${threads}` : ""}`;
  return `${chip.title}, ${chip.provider ?? "Claude"}, ${project}, ${chip.status}${extra}`;
};

/** The row's tooltip: the whole title, then all that the row itself leaves out. */
const tipOf = (chip: SidebarRow, now: number, threads?: string) =>
  [chip.title, [rowStatus(chip, now), chip.ready ? "Ready to merge" : null, chip.provider && chip.provider !== CLAUDE_NAME ? chip.provider : null, chip.pinned ? "Pinned" : null].filter(Boolean).join(" · "), threads, chip.background > 0 ? `${chip.background} running in the background` : null].filter(Boolean).join("\n");

/** The clock the rows' times are read against: the sidebar moves it on while it shows, so "Working · 2m" keeps counting. */
const NowContext = createContext(0);

/** Whether each project's coordinator has its threads unfolded (by the project's folder: a project has one coordinator), kept across restarts. Folded unless opened. */
const CoordFold = createContext<{ open: Record<string, boolean>; set: (folder: string, open: boolean) => void }>({ open: {}, set: () => {} });

/** The one small thing at a row's end: a dot for what wants the user, else a ring for work, else a muted icon for what the row is. */
function Mark({ mark }: { mark: RowMark | null }) {
  if (mark === null) return null;
  const icon = mark === "ready" ? <PullIcon /> : mark === "coordinator" ? <HubIcon /> : mark === "pinned" ? <PinIcon /> : mark === "threads" ? <StackIcon /> : null;
  return (
    <span className={`sb-sign ${mark}`} aria-hidden>
      {icon}
    </span>
  );
}

/** A chat's threads, for its row: how many, what they do, and showing or folding them. */
interface RowThreads {
  count: number;
  /** "3 threads, 1 needs you". */
  text: string;
  open: boolean;
  toggle: () => void;
  /** The list they show in, when shown. */
  listId: string;
}

/**
 * A chat's row: its title in one line, and at its end at most one small mark (see Mark). The rest of what there is to know is in
 * its tooltip. Under the pointer, or the keyboard's focus, the mark gives way to a ⋯ whose menu names and closes the chat (a
 * right click opens it too), after the count and chevron that show its threads.
 */
function ChatRow({ chip, project, onClick, target, closer, threads }: { chip: SidebarRow; project: string; onClick: () => void; target: CloseTarget; closer: Closer; threads?: RowThreads }) {
  const now = useContext(NowContext);
  const closing = closer.closing?.target.slot === target.slot ? closer.closing : null;
  const menuOpen = closer.menuFor === target.slot;
  const openMenu = (at: Anchor, opener: HTMLElement | null) => closer.menu({ target, at, opener, ...(threads ? { threads: { open: threads.open, toggle: threads.toggle } } : {}) });
  return (
    <>
      <li className={`sb-item${menuOpen ? " menu-open" : ""}${threads ? " has-threads" : ""}`}>
        <button
          className={`sb-row${chip.active ? " current" : ""}`}
          aria-label={describe(chip, project, threads?.text)}
          aria-current={chip.active ? "true" : undefined}
          title={tipOf(chip, now, threads?.text)}
          onClick={onClick}
          onContextMenu={(e) => {
            e.preventDefault();
            openMenu(pointAt(e), null);
          }}
        >
          <span className="sb-title" aria-hidden>
            {chip.title}
          </span>
          <Mark mark={rowMark(chip)} />
        </button>
        <span className="sb-row-actions">
          {threads && (
            <button className="sb-threads" aria-expanded={threads.open} aria-controls={threads.open ? threads.listId : undefined} aria-label={threads.open ? `Fold the threads of ${chip.title}` : `Show the threads of ${chip.title}`} title={threads.open ? "Fold the threads" : `Show the threads (${threads.text})`} onClick={threads.toggle}>
              {threads.count}
              <span className={`sb-fold${threads.open ? " open" : ""}`} aria-hidden>
                <ChevronIcon />
              </span>
            </button>
          )}
          <button className="icon sb-more" aria-label={`More for ${chip.title}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), e.currentTarget)}>
            <MoreIcon />
          </button>
        </span>
      </li>
      {closing && (
        <li className="sb-confirm-wrap">
          <CloseConfirm closing={closing} closer={closer} />
        </li>
      )}
    </>
  );
}

/** What a chat's threads are doing, in a few words: how many, then who needs you, else who works. */
function threadsText(live: SidebarChat[], resolved: number): string {
  if (live.length === 0) return resolved > 0 ? "All threads resolved" : "No threads yet";
  const waiting = live.filter((a) => a.state === "waiting").length;
  const working = live.filter((a) => a.state === "running").length;
  return [`${live.length} ${live.length === 1 ? "thread" : "threads"}`, waiting > 0 ? `${waiting} ${waiting === 1 ? "needs" : "need"} you` : working > 0 ? `${working} working` : null].filter(Boolean).join(", ");
}

/**
 * A chat, and the threads it started under it once they are shown. They are folded until the user shows them: a project's
 * coordinator (first in its project) remembers that for its project, any other chat for as long as the app runs, and shows
 * them by itself while one of them is on screen. A folded coordinator lists the thread on screen alone, so the current row is
 * never hidden. Its row's dot already says that one of them needs the user. Resolved threads fold away at the end of the list.
 */
function Item({ item, folder, project, h, closer, agentsOpen, onAgents }: { item: SidebarItem; folder: string; project: string; h: SidebarHandlers; closer: Closer; agentsOpen: Record<string, boolean>; onAgents: (slot: string, open: boolean) => void }) {
  const fold = useContext(CoordFold);
  const listId = useId();
  const chip = rowOf(item);
  if (item.kind === "chat") return <ChatRow chip={chip} project={project} onClick={() => h.onChat(item.slot)} target={itemTarget(item)} closer={closer} />;
  const open = item.coordinator ? (fold.open[folder] ?? false) : (agentsOpen[item.slot] ?? item.agents.some((a) => a.active));
  // Resolved threads fold away at the bottom, unless one of them is on screen or still needs you.
  const resolved = item.agents.filter((a) => a.resolved && a.state !== "waiting");
  const live = item.agents.filter((a) => !resolved.includes(a));
  const resolvedOpen = agentsOpen[`${item.slot}:resolved`] ?? resolved.some((a) => a.active);
  const alone = item.coordinator && !open ? item.agents.filter((a) => a.active) : [];
  const text = threadsText(live, resolved.length);
  const thread = (a: SidebarChat) => <ChatRow key={a.slot} chip={rowOf(a)} project={project} onClick={() => h.onChat(a.slot)} target={targetOf(a, "agent")} closer={closer} />;
  return (
    <>
      <ChatRow
        chip={chip}
        project={project}
        onClick={() => h.onChat(item.slot)}
        target={itemTarget(item)}
        closer={closer}
        threads={item.agents.length > 0 ? { count: live.length || resolved.length, text, open, toggle: () => (item.coordinator ? fold.set(folder, !open) : onAgents(item.slot, !open)), listId } : undefined}
      />
      {alone.length > 0 && (
        <li className="sb-agents-wrap">
          <ul className="sb-agents" aria-label={`Thread on screen in ${item.title}`}>
            {alone.map(thread)}
          </ul>
        </li>
      )}
      {open && item.agents.length > 0 && (
        <li className="sb-agents-wrap">
          <ul className="sb-agents" id={listId} aria-label={`Threads in ${item.title}`}>
            {live.map(thread)}
            {resolved.length > 0 && (
              <li className="sb-agents-wrap">
                <button className="sb-resolved" aria-expanded={resolvedOpen} onClick={() => onAgents(`${item.slot}:resolved`, !resolvedOpen)}>
                  Resolved · {resolved.length}
                  <span className={`sb-fold${resolvedOpen ? " open" : ""}`} aria-hidden>
                    <ChevronIcon />
                  </span>
                </button>
                {resolvedOpen && (
                  <ul className="sb-agents" aria-label={`Resolved threads in ${item.title}`}>
                    {resolved.map(thread)}
                  </ul>
                )}
              </li>
            )}
          </ul>
        </li>
      )}
    </>
  );
}

/** Moving a project up or down one place (None: it's already at that end). */
interface Moves {
  up: (() => void) | null;
  down: (() => void) | null;
}

function ProjectMenu({ group, h, moves, finished, at, opener, onOnly, onClose, onClosed }: { group: ProjectGroup; at: Anchor; opener: () => HTMLElement | null; h: SidebarHandlers; moves: Moves; finished: string[]; onOnly?: () => void; onClose: () => void; onClosed: (count: number) => void }) {
  const pick = (run: () => void) => () => {
    onClose();
    run();
  };
  return (
    <RowMenu label={`${group.label} actions`} at={() => at} opener={opener} onClose={onClose}>
      {onOnly && (
        <button role="menuitem" className="menu-row" title="Hide the other projects from the sidebar until you show them again" onClick={pick(onOnly)}>
          <span className="menu-row-title">Only this project</span>
        </button>
      )}
      <button
        role="menuitem"
        className="menu-row"
        title="Closes the chats here that are done: not the ones working, or with threads"
        onClick={pick(() => {
          if (finished.length > 0) h.onCloseChats(finished);
          onClosed(finished.length);
        })}
      >
        <span className="menu-row-title">Close finished chats</span>
      </button>
      {h.onStartCoordinator && (
        <button
          role="menuitem"
          className="menu-row"
          title={coordinatorOf(group.items) ? "Go to the chat that hands this project's work to threads" : "A chat that hands this project's work to threads; the chats open here move under it"}
          onClick={pick(() => h.onStartCoordinator?.(group.folder))}
        >
          <span className="menu-row-title">{coordinatorOf(group.items) ? "Open coordinator" : "Start a coordinator"}</span>
        </button>
      )}
      <div className="menu-sep" role="separator" />
      <button role="menuitem" className="menu-row" title="Text every new chat in this project starts knowing" onClick={pick(() => h.onProjectNotes(group.folder))}>
        <span className="menu-row-title">Project notes…</span>
      </button>
      <button role="menuitem" className="menu-row" title="What runs in each new agent's worktree before it starts, and the command its Run button starts" onClick={pick(() => h.onSetup(group.folder))}>
        <span className="menu-row-title">Project setup…</span>
      </button>
      <button role="menuitem" className="menu-row" onClick={pick(() => h.onBringOld(group.folder))}>
        <span className="menu-row-title">Bring old chats here…</span>
      </button>
      <button role="menuitem" className="menu-row" title="What happens after a pull request is open and its checks run" onClick={pick(() => h.onPrChecks(group.folder))}>
        <span className="menu-row-title">Pull request checks…</span>
      </button>
      <button role="menuitem" className="menu-row" onClick={pick(() => h.onReveal(group.folder))}>
        <span className="menu-row-title">Reveal in Finder</span>
      </button>
      <div className="menu-sep" role="separator" />
      <button role="menuitem" className="menu-row" disabled={!moves.up} onClick={pick(() => moves.up?.())}>
        <span className="menu-row-title">Move up</span>
        <kbd className="menu-row-key">⌥⌘↑</kbd>
      </button>
      <button role="menuitem" className="menu-row" disabled={!moves.down} onClick={pick(() => moves.down?.())}>
        <span className="menu-row-title">Move down</span>
        <kbd className="menu-row-key">⌥⌘↓</kbd>
      </button>
      <div className="menu-sep" role="separator" />
      <button role="menuitem" className="menu-row" title="Only hides it from the recents: the chats stay in Claude Code" onClick={pick(() => h.onRemove(group.folder))}>
        <span className="menu-row-title">Remove from recents</span>
      </button>
    </RowMenu>
  );
}

/** ⌥⌘↑ / ⌥⌘↓ on a project's header move it one place (the keyboard's way to reorder). */
function moveByKey(e: ReactKeyboardEvent<HTMLElement>, moves: Moves) {
  if (!e.altKey || !e.metaKey || e.shiftKey || e.ctrlKey) return;
  const move = e.key === "ArrowUp" ? moves.up : e.key === "ArrowDown" ? moves.down : undefined;
  if (move === undefined) return;
  e.preventDefault();
  move?.();
}

/** How a project takes part in reordering: its header is the handle, and where it's drawn while one is dragged. */
interface Reorder {
  handle: Pick<React.DOMAttributes<HTMLElement>, "onPointerDown" | "onPointerMove" | "onPointerUp">;
  style: CSSProperties | undefined;
  lifted: boolean;
  moves: Moves;
}

/**
 * One project: its heading (its name and a chevron; under the pointer also its notes and to-dos, a + and a ⋯; folded, a dot
 * when something in it needs the user), then its open chats. A project with a coordinator has no chevron: its heading opens
 * the coordinator.
 */
function Project({ group, noted, todos, expanded, onToggle, current, branch, moved, onRelocate, onDismissMoved, h, closer, reorder, notice, onNotice, agentsOpen, onAgents, onOnly }: { group: ProjectGroup; noted: boolean; todos?: TodoCount; expanded: boolean; onToggle: () => void; current: boolean; branch: string | null; moved: MovedFolder | null; onRelocate: (from: MovedFolder) => void; onDismissMoved: (old: string) => void; h: SidebarHandlers; closer: Closer; reorder: Reorder; notice: string | null; onNotice: (text: string) => void; agentsOpen: Record<string, boolean>; onAgents: (slot: string, open: boolean) => void; onOnly?: () => void }) {
  const [menu, setMenu] = useState<Anchor | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  // The chats that are done: not a working one, a draft, or one with threads.
  const finished = group.items.flatMap((item) => (item.kind === "chat" && item.state === "done" ? [item.slot] : []));
  const coordinated = !!coordinatorOf(group.items);
  const todoText = todos && todos.open > 0 ? `${todos.open} open to-do${todos.open === 1 ? "" : "s"}${todos.overdue > 0 ? `, ${todos.overdue} overdue` : ""}` : null;
  const needsText = `${group.needs} ${group.needs === 1 ? "needs" : "need"} you`;
  const tip = [coordinated ? `${group.folder}: opens its coordinator` : group.folder, current && branch ? `On ${branch}` : null, noted ? "Has project notes" : null, todoText, group.needs > 0 ? needsText : null].filter(Boolean).join("\n");
  return (
    <section className={`sb-section${current ? " current" : ""}${expanded ? "" : " folded"}${reorder.lifted ? " lifted" : ""}`} aria-label={group.label} data-reorder-id={group.folder} style={reorder.style}>
      <div
        className={`sb-header${menu ? " menu-open" : ""}`}
        {...reorder.handle}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(pointAt(e));
        }}
      >
        <button className="sb-header-toggle" aria-expanded={coordinated ? undefined : expanded} title={tip} onClick={onToggle} onKeyDown={(e) => moveByKey(e, reorder.moves)}>
          <span className="sb-name">{group.label}</span>
          {!coordinated && (
            <span className={`sb-fold${expanded ? " open" : ""}`} aria-hidden>
              <ChevronIcon />
            </span>
          )}
          {noted && (
            <span className="sb-notes" role="img" aria-label="Has project notes">
              <NoteIcon />
            </span>
          )}
          {todoText && (
            <span className="sb-todos" role="img" aria-label={todoText}>
              <span className="sb-todos-ring" aria-hidden />
              {todos!.open}
            </span>
          )}
          {!expanded && group.needs > 0 && <span className="sb-sign waiting" role="img" aria-label={needsText} />}
        </button>
        <span className="sb-actions" data-no-drag>
          <button className="icon" aria-label={`New chat in ${group.label}`} title="New chat here" onClick={() => h.onNewChatIn(group.folder)}>
            <PlusIcon />
          </button>
          <button ref={more} className="icon" aria-label={`More for ${group.label}`} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}>
            <MoreIcon />
          </button>
        </span>
      </div>
      {/* Beside the header, not in it: a press in the menu must not start dragging the project. */}
      {menu && <ProjectMenu group={group} h={h} moves={reorder.moves} finished={finished} at={menu} opener={() => more.current} onOnly={onOnly} onClose={() => setMenu(null)} onClosed={(n) => onNotice(n === 0 ? "No finished chats to close" : `Closed ${n} finished ${n === 1 ? "chat" : "chats"}`)} />}
      {moved && <MovedNotice moved={moved} label={group.label} onRelocate={onRelocate} onDismiss={onDismissMoved} />}
      {notice && (
        <div className="sb-note" role="status">
          {notice}
        </div>
      )}
      {expanded && (
        <ul className="sb-group">
          {group.items.map((item) => (
            <Item key={item.slot} item={item} folder={group.folder} project={group.label} h={h} closer={closer} agentsOpen={agentsOpen} onAgents={onAgents} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The foot's words for the phones connected now: "iPhone connected", "2 phones connected". */
const phoneText = (names: string[]) => (names.length === 1 ? `${names[0]} connected` : `${names.length} phones connected`);

/** What the user agrees to lose by saying yes: the numbers they were shown. */
const agreeing = (c: CloseCheck): CloseAgreed => ({ uncommitted: c.uncommitted, unmerged_commits: c.unmerged_commits });

/** Two checks' worth of what closing would lose, added up: what closing a team asks about. */
const lostIn = (checks: CloseCheck[]) => lostText({ worktree: true, branch: null, uncommitted: checks.reduce((n, c) => n + c.uncommitted, 0), unmerged_commits: checks.reduce((n, c) => n + c.unmerged_commits, 0) });

/**
 * The left sidebar: a rounded card beside the chat, which the app hides entirely (and shows again) with the button at the
 * window's corner. Laid out as the Claude app's: the app's name and the Chats | Timeline switch, the app's places as plain
 * rows, then a quiet heading for each project over its open chats, one line each, and the account and Settings at the foot.
 * Past chats are in Search (History). A chat's ⋯ (or a right click) names and closes it, a project's has the rest.
 */
export function Sidebar(props: Props) {
  const { mode, away = false, width, onWidth, open, currentFolder, branch, canNew, loadRecent, hidden, moved, onRelocate, onDismissMoved, memory, order = [], onOrder, colors: savedColors, onColors, noted = [], single, onSingle: setSingle, timeline, phones = [], onPhones, inbox, insights, storage, account, settings, ...h } = props;
  // The list it shows: the chats by project, or the timeline of what happened in them.
  const [view, setView] = usePersistentState<"chats" | "timeline">("sidebar.view", "chats");
  const [recent, setRecent] = useState<RecentFolder[]>(() => memory?.recent ?? []);
  if (memory) memory.recent = recent;
  // A project the user folded by hand: the others show their chats.
  const [by, setBy] = usePersistentState<Record<string, boolean>>("sidebar.expanded", {});
  // The teams whose agents are listed: folded unless opened here, for as long as the app runs.
  const [agentsOpen, setAgentsOpen] = useState<Record<string, boolean>>({});
  // Each project's coordinator: its threads unfolded by hand (by folder), kept across restarts. Folded unless opened.
  const [coordOpen, setCoordOpen] = usePersistentState<Record<string, boolean>>("sidebar.coordinatorOpen", {});
  const coordFold = useMemo(() => ({ open: coordOpen, set: (folder: string, open: boolean) => setCoordOpen({ ...coordOpen, [folder]: open }) }), [coordOpen]);
  const [dragWidth, setDragWidth] = useState<number | null>(null);

  const openKey = Object.keys(open).sort().join("\n");
  useEffect(() => {
    // An answer that comes once the pane is gone, or a newer read has been asked for, is nobody's.
    let stale = false;
    loadRecent().then(
      (list) => stale || setRecent(list),
      () => stale || setRecent([]),
    );
    return () => {
      stale = true;
    };
  }, [openKey]);

  const groups = useMemo(() => projectGroups(open, recent, order), [open, recent, order]);
  // The rows' times move on: every few seconds while something works (its seconds count), else each half minute.
  const working = groups.some((g) => g.items.some((c) => rowOf(c).state === "running"));
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), working ? 5000 : 30_000);
    return () => clearInterval(timer);
  }, [working]);
  // Each project's open to-dos, and how many are overdue (red).
  const todoCounts = useTodoCounts(groups.map((g) => g.folder));
  // The projects with something open get their colours first, in the order the card lists them, then the others the
  // sidebar knows, so the colours don't depend on which are open.
  const colors = assignColors([...groups.map((g) => g.folder), ...recent.filter((r) => !hidden.includes(r.path)).map((r) => r.path)], assignColors(groups.map((g) => g.folder), savedColors));
  useEffect(() => {
    if (colors !== savedColors) onColors(colors);
  }, [colors, savedColors]);
  // A project new to the order is saved at the top, where it shows (only once the recents are read, so the order isn't
  // started from the open projects alone).
  const ordered = orderProjects(projectFolders(recent, hidden, open), order).order;
  const loaded = recent.length > 0;
  useEffect(() => {
    if (loaded && ordered !== order) onOrder?.(ordered);
  }, [loaded, ordered, order]);
  const listed = groups.map((g) => g.folder);
  const moveTo = (folder: string, index: number) => onOrder?.(moveProject(ordered, listed, folder, index));
  const list = useRef<HTMLElement>(null);
  const reorder = useReorder(listed, list, moveTo);
  const movesOf = (folder: string, i: number): Moves => ({
    up: onOrder && i > 0 ? () => moveTo(folder, i - 1) : null,
    down: onOrder && i < listed.length - 1 ? () => moveTo(folder, i + 1) : null,
  });
  // A project with a coordinator is that one row: there is nothing to fold, and choosing the project opens the coordinator.
  const isExpanded = (g: ProjectGroup) => !!coordinatorOf(g.items) || (by[g.folder] ?? true);

  // One project: the sidebar lists only it, under a banner in its colour, until the user shows every project again. A project
  // that has nothing open stays chosen, with only its banner showing.
  const colorOf = (folder: string) => PROJECT_COLORS[colors[folder] ?? 0];
  const labelOf = (folder: string) => groups.find((g) => g.folder === folder)?.label ?? folder.split("/").filter(Boolean).pop() ?? folder;
  const choiceOf = (folder: string): SingleChoice => ({ folder, label: labelOf(folder), color: colorOf(folder) });
  // Any project the sidebar knows can be picked: the open ones in their order, then the one on screen, then the recents.
  const choices = [...new Set([...listed, ...(currentFolder ? [currentFolder] : []), ...recent.filter((r) => !hidden.includes(r.path)).map((r) => r.path)])].map(choiceOf);
  const shown = single === null ? groups : groups.filter((g) => g.folder === single);

  const movedFor = (folder: string) => moved.find((m) => m.old === folder) ?? null;
  // Starting something in a project shows it there, even in one that was folded up.
  const opening = (run: (folder: string) => void) => (folder: string) => {
    setBy({ ...by, [folder]: true });
    run(folder);
  };
  const toggle = (g: ProjectGroup) => setBy({ ...by, [g.folder]: !isExpanded(g) });

  // Closing a chat: asked about first when it works, or has threads, or has work that would be lost; the question is
  // inline under its row. A menu is "Close chat".
  const [closing, setClosing] = useState<Closing | null>(null);
  const [menu, setMenu] = useState<RowMenuState | null>(null);
  const [renaming, setRenaming] = useState<{ target: CloseTarget; at: Anchor } | null>(null);
  const [notice, setNotice] = useState<{ folder: string; text: string } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = (folder: string, text: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice({ folder, text });
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };
  const ask = (target: CloseTarget) => {
    setMenu(null);
    const question = (text: string, yes: string, agreed: Record<string, CloseAgreed> = {}) => setClosing({ target, question: text, yes, agreed, error: null, busy: false });
    const failed = (e: unknown) => setClosing({ target, question: "", yes: "Try again", agreed: {}, error: e instanceof Error ? e.message : String(e), busy: false });
    if (target.kind === "chat") {
      if (target.state === "running" || target.state === "waiting") question("Stop and close?", "Stop and close");
      else h.onCloseChats([target.slot]);
    } else if (target.kind === "agent") {
      // Nothing to lose closes it; otherwise it says what would be thrown away and waits.
      h.closeCheck(target.slot).then(
        (check) => (lostText(check) ? question(`It has ${lostText(check)}. ${check.gone ? "Its worktree is already gone. Closing it deletes its branch" : "Closing it deletes its worktree"}, so that work is gone for good.`, "Discard work and close", { [target.slot]: agreeing(check) }) : h.closeWorker(target.slot).catch(failed)),
        failed,
      );
    } else {
      const n = target.agents.length;
      Promise.all(target.agents.map((a) => h.closeCheck(a).then((c) => [a, c] as const))).then((checks) => {
        const lost = lostIn(checks.map(([, c]) => c));
        const who = n === 0 ? "Close the chat?" : `Close the chat and its ${n} ${n === 1 ? "thread" : "threads"}?`;
        question(lost ? `${who} ${lost[0].toUpperCase()}${lost.slice(1)} would be lost.` : who, n === 0 ? "Close chat" : "Close chat and threads", Object.fromEntries(checks.map(([a, c]) => [a, agreeing(c)])));
      }, failed);
    }
  };
  const confirm = () => {
    const c = closing;
    if (!c) return;
    setClosing({ ...c, busy: true, error: null });
    const { target } = c;
    const done = () => setClosing(null);
    const failed = (e: unknown) => setClosing({ ...c, busy: false, error: e instanceof Error ? e.message : String(e), yes: "Try again" });
    if (target.kind === "chat") {
      h.onCloseChats([target.slot]);
      done();
    } else if (target.kind === "agent") {
      h.closeWorker(target.slot, c.agreed[target.slot]).then(done, failed);
    } else {
      // The threads first, one at a time (each tells its chat it is gone), then the chat.
      target.agents
        .reduce((p, a) => p.then(() => h.closeWorker(a, c.agreed[a])), Promise.resolve())
        .then(() => {
          h.onCloseChats([target.slot]);
          done();
        }, failed);
    }
  };
  const closer: Closer = { closing, ask, menu: (next) => setMenu((was) => (was?.opener && was.opener === next.opener ? null : next)), menuFor: menu?.target.slot ?? null, confirm, cancel: () => setClosing(null) };
  // Slid away, it asks nothing and shows nothing of its own over the chat.
  useEffect(() => {
    if (!away) return;
    setMenu(null);
    setRenaming(null);
    setClosing(null);
  }, [away]);
  // A chat can be named once it has had a conversation (a draft has nothing to name yet); a thread keeps its own name.
  const canRename = !!h.onRename && !!menu && menu.target.kind !== "agent" && menu.target.state !== "draft";
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  // Dragging the edge moves it here; the app hears the width once, on release (it would re-render the whole window per pixel).
  const dragFrom = useRef<{ x: number; w: number } | null>(null);
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragFrom.current = { x: e.clientX, w: width };
    setDragWidth(width);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragFrom.current) setDragWidth(clampWidth(dragFrom.current.w + e.clientX - dragFrom.current.x));
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragFrom.current) return;
    const w = clampWidth(dragFrom.current.w + e.clientX - dragFrom.current.x);
    dragFrom.current = null;
    setDragWidth(null);
    onWidth(w);
  };
  const onResizeKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === "ArrowLeft") onWidth(clampWidth(width - step));
    else if (e.key === "ArrowRight") onWidth(clampWidth(width + step));
    else return;
    e.preventDefault();
  };

  const shownWidth = dragWidth ?? width;

  return (
    <NowContext.Provider value={Date.now()}>
    <AwayContext.Provider value={away}>
    <CoordFold.Provider value={coordFold}>
    <aside className={`sidebar ${mode}${dragWidth !== null ? " dragging" : ""}${reorder.drag ? " reordering" : ""}`} aria-label="Projects" style={{ width: shownWidth }}>
      <div className="sb-card">
        {/* The window drags by the top of the card: the traffic lights and the sidebar's button sit over its left end. */}
        <div className="sb-head" data-tauri-drag-region>
          <span className="sb-brand" data-tauri-drag-region>
            <span className="sb-brand-name" data-tauri-drag-region>
              Lantern
            </span>
          </span>
          {timeline && (
            <span className="sb-views" role="group" aria-label="Show">
              <button aria-pressed={view === "chats"} aria-label="Chats" title="Chats" onClick={() => setView("chats")}>
                <ChatsIcon />
              </button>
              <button aria-pressed={view === "timeline"} aria-label="Timeline" title="Timeline: what happened in the open chats" onClick={() => setView("timeline")}>
                <TimelineIcon />
              </button>
            </span>
          )}
        </div>
        <div className="sb-places">
          <NewMenu canNew={canNew} onNewChat={h.onNewChat} onNewThread={h.onNewThread} onReviewPr={h.onReviewPr} />
          <NavRow icon={<SearchIcon />} label="Search" data-history-toggle aria-haspopup="dialog" title={`Search your past chats (${shortcut("session-history")})`} onClick={h.onHistory} />
          <ProjectsRow single={single === null ? null : choiceOf(single)} choices={choices} onPick={setSingle} onNewChatIn={opening(h.onNewChatIn)} onOpenFolder={h.onOpenFolder} />
          {inbox && <Inbox {...inbox} row away={away} />}
          {insights && <NavRow icon={<ChartIcon />} label="Insights" aria-haspopup="dialog" aria-expanded={!!insights.open} title="What you used, saved and got done" onClick={insights.onOpen} />}
          {storage && (
            <NavRow
              icon={<DiskIcon />}
              label="Storage"
              aria-label={storage.suggested > 0 ? `Storage, Claude suggested ${storage.suggested} ${storage.suggested === 1 ? "deletion" : "deletions"}` : "Storage"}
              aria-haspopup="dialog"
              aria-expanded={!!storage.open}
              title={storage.suggested > 0 ? `Claude suggested ${storage.suggested} ${storage.suggested === 1 ? "deletion" : "deletions"}` : "What takes up space on this Mac"}
              end={storage.suggested > 0 && <span className="sb-sign waiting" aria-hidden />}
              onClick={storage.onOpen}
            />
          )}
        </div>
        {/* The list fades out at both ends instead of being cut: a row half way out of it is never sliced. */}
        <div className="sb-scroll">
        <nav className="sb-list" aria-label="Projects" ref={list} onClickCapture={reorder.onClickCapture}>
          {timeline && view === "timeline" ? (
            <Timeline events={single === null ? timeline() : timeline().filter((e) => e.folder === single)} onOpen={(e) => h.onChat(e.slot)} />
          ) : (
            <>
              {shown.map((g, i) => (
                <Project
                  key={g.folder}
                  group={g}
                  noted={noted.includes(g.folder)}
                  todos={todoCounts[g.folder]}
                  expanded={isExpanded(g)}
                  onToggle={() => {
                    const coordinator = coordinatorOf(g.items);
                    if (coordinator) h.onChat(coordinator.slot);
                    else toggle(g);
                  }}
                  current={g.folder === currentFolder}
                  branch={branch}
                  moved={movedFor(g.folder)}
                  onRelocate={onRelocate}
                  onDismissMoved={onDismissMoved}
                  h={{ ...h, onNewChatIn: opening(h.onNewChatIn) }}
                  closer={closer}
                  reorder={single === null ? { handle: onOrder ? reorder.handle(g.folder) : {}, style: reorder.styleFor(g.folder), lifted: reorder.lifted === g.folder, moves: movesOf(g.folder, i) } : { handle: {}, style: undefined, lifted: false, moves: { up: null, down: null } }}
                  notice={notice?.folder === g.folder ? notice.text : null}
                  onNotice={(text) => say(g.folder, text)}
                  agentsOpen={agentsOpen}
                  onAgents={(slot, open) => setAgentsOpen((was) => ({ ...was, [slot]: open }))}
                  onOnly={single === null ? () => setSingle(g.folder) : undefined}
                />
              ))}
              {single === null && groups.length === 0 && <div className="sb-note">Nothing open. Start a chat with New, or find an old one with Search.</div>}
              {single !== null && shown.length === 0 && <div className="sb-note">Nothing open in {labelOf(single)}. Start a chat with + above, or find an old one with Search.</div>}
            </>
          )}
        </nav>
        </div>
        <div className="sb-foot">
          {account && (
            <button className="sb-account" aria-label={`Account: ${account.name}. Accounts in Settings`} title={`This chat runs on ${account.name}. Opens Settings: Accounts`} onClick={account.onOpen}>
              <span className="sb-avatar" aria-hidden>
                {account.name.trim().charAt(0).toUpperCase()}
              </span>
              <span className="sb-account-name">{account.name}</span>
            </button>
          )}
          <span className="sb-foot-end">
            {phones.length > 0 && (
              <button className="icon sb-phone" aria-label={`${phoneText(phones)}. Remote control`} title={`${phoneText(phones)} (${phones.join(", ")}). Opens Remote control`} onClick={onPhones}>
                <PhoneIcon />
                <span className="sb-phone-dot" aria-hidden />
              </button>
            )}
            {settings && (
              <button className="icon sb-settings" aria-label={settings.issues.length ? `Settings, ${settings.issues.join(", ")}` : "Settings"} title={settings.issues.length ? `Settings (⌘,): ${settings.issues.join(" · ")}` : "Settings (⌘,)"} onClick={settings.onOpen}>
                <GearIcon />
                {settings.issues.length > 0 && <span className="sb-settings-dot" aria-hidden />}
              </button>
            )}
          </span>
        </div>
      </div>
      {menu && (
        <RowMenu key={menu.target.slot} label="Chat" at={() => menu.at} opener={() => menu.opener} onClose={() => setMenu(null)}>
          {menu.threads && (
            <button
              role="menuitem"
              className="menu-row"
              onClick={() => {
                menu.threads?.toggle();
                setMenu(null);
              }}
            >
              <span className="menu-row-title">{menu.threads.open ? "Fold threads" : "Show threads"}</span>
            </button>
          )}
          {canRename && (
            <button
              role="menuitem"
              className="menu-row"
              onClick={() => {
                setRenaming(menu);
                setMenu(null);
              }}
            >
              <span className="menu-row-title">Rename chat</span>
            </button>
          )}
          <button role="menuitem" className="menu-row" title={menu.target.state === "draft" ? "Discards the unsent text" : undefined} onClick={() => ask(menu.target)}>
            <span className="menu-row-title">{menu.target.kind === "agent" ? "Close thread" : "Close chat"}</span>
          </button>
        </RowMenu>
      )}
      {renaming && (
        <RenameBox
          target={renaming.target}
          at={renaming.at}
          onSave={(title) => {
            h.onRename?.(renaming.target.slot, title);
            setRenaming(null);
          }}
          onCancel={() => setRenaming(null)}
        />
      )}
      {mode === "pinned" && <div className="sb-resize" role="separator" aria-orientation="vertical" aria-label="Resize the sidebar" aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={shownWidth} tabIndex={0} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onResizeKey} />}
    </aside>
    </CoordFold.Provider>
    </AwayContext.Provider>
    </NowContext.Provider>
  );
}
