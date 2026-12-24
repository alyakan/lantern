import { Fragment, createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { CloseAgreed, CloseCheck, MovedFolder, RecentFolder } from "../types";
import { usePersistentState } from "../lib/layout";
import { ACTIONS, shortcutLabel } from "../lib/actions";
import { PROJECT_COLORS, assignColors } from "../lib/projectColors";
import { chipOf, compactGroups, coordinatorOf, markOf, projectFolders, rowStatus, type ChatDot, type CompactChip, type CompactGroup, type ProjectOpen, type SidebarChat, type SidebarItem } from "../lib/sidebar";
import { lostText } from "../lib/orchestraView";
import { ClockIcon, DisclosureIcon, FolderIcon, HubIcon, NoteIcon, PinIcon, PlusIcon, ProjectsIcon, SidebarIcon } from "./icons";
import { CLAUDE, providerName } from "../lib/provider";
import { MovedNotice } from "./MovedFolders";
import { Timeline } from "./Timeline";
import type { TimelineEvent } from "../lib/timeline";
import { moveFocus } from "./useMenuKeys";
import { moveProject, orderProjects } from "../lib/projectOrder";
import { useReorder } from "../lib/useReorder";
import { useTodoCounts, type TodoCount } from "../lib/todos";
import { useMenuInside } from "../lib/useMenuInside";

/** The sidebar's width in pixels: what Show/Hide Sidebar and the drag edge keep between these. */
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 248;
/** How wide the collapsed bar is (as styles.css draws it). */
export const SIDEBAR_BAR = 56;
/** What a Claude chat's provider is called: a row names its provider only when it is another. */
const CLAUDE_NAME = providerName(CLAUDE);
const clampWidth = (w: number) => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(w)));

/** How long the pointer rests on the collapsed bar before it opens, so passing over it on the way to the chat doesn't. */
export const OPEN_AFTER_MS = 220;
/** How long the bar may take to close again: its pane stays drawn until the width transition ends (the stylesheet's 0.22s), or until this if that never reports. */
const CLOSE_MS = 300;
/** After the sidebar is collapsed with the pointer on it (the button that collapses it is in it), the pointer resting on the bar it
 * became isn't asking for it to open again: for this long its resting doesn't open it. */
export const AFTER_COLLAPSE_MS = 1200;
/** How long "Closed 3 finished chats" stays under a project's header. */
const NOTICE_MS = 4000;

/** The pane changing between the bar and open: the bar's look is what it moves to when closing and from when opening. */
type Phase = "opening" | "closing" | null;

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
  /** The History button: past chats of every project. */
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
 * pinned: kept open at the saved width, beside the chat. collapsed: a slim column of squares that opens over the chat while
 * the pointer rests on it. peek: opened over the chat from the window's edge while the sidebar is hidden (the app slides it in).
 */
export type SidebarMode = "pinned" | "collapsed" | "peek";

interface Props extends SidebarHandlers {
  mode: SidebarMode;
  /** Its button at the top: pins it open (collapsed, or peeking in over the chat), or collapses it (pinned). */
  onToggle: () => void;
  /** How wide it is pinned, and how wide it opens over the chat. */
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
}

/** Focus that came from the keyboard (a click focuses a button too, and that shouldn't open the column). */
function keyboardFocus(el: Element): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return false;
  }
}

/** Closes a popover on a press outside it or Escape; Escape puts focus back on `opener`, the button that opened it. */
function useDismiss(open: boolean, root: RefObject<HTMLElement | null>, close: () => void, opener?: () => HTMLElement | null | undefined) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      opener?.()?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
}

/** A menu's arrow keys, over the menuitems inside it. */
const menuKeys = (e: ReactKeyboardEvent<HTMLElement>) => void moveFocus(e, [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')]);

/** New ▾: a chat in the project on screen, a thread of the chat on screen, or a review of one of its pull requests. */
function NewMenu({ canNew, onNewChat, onNewThread, onReviewPr, closing }: Pick<Props, "canNew" | "onNewChat" | "onNewThread" | "onReviewPr"> & { closing: boolean }) {
  const [open, setOpen] = useState(false);
  // The pane closing takes the menu away at once: it would otherwise shrink with the pane, clipped as it goes.
  useLayoutEffect(() => {
    if (closing) setOpen(false);
  }, [closing]);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(open, root, () => setOpen(false), () => root.current?.querySelector<HTMLElement>("[aria-haspopup]"));
  // The sidebar clips what sticks out of it, so the menu stays inside it.
  const { ref: menuRef, style: menuStyle } = useMenuInside(open);
  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  const item = (label: string, id: string | null, run: () => void) => (
    <button role="menuitem" className="menu-row" onClick={pick(run)}>
      <span className="menu-row-title">{label}</span>
      {id && shortcut(id) && <span className="menu-row-meta">{shortcut(id)}</span>}
    </button>
  );
  return (
    <div className="sb-new" ref={root}>
      <button className="sb-new-button" aria-haspopup="menu" aria-expanded={open} aria-label="New" title="Start something new" disabled={!canNew} onClick={() => setOpen(!open)}>
        <PlusIcon />
        <span>New</span>
      </button>
      {open && !closing && (
        <div className="menu sb-menu" role="menu" aria-label="New" ref={menuRef} style={menuStyle} onKeyDown={menuKeys}>
          {item("Chat", "new-session", onNewChat)}
          {onNewThread && item("Thread", "new-thread", onNewThread)}
          {item("Review a PR…", null, onReviewPr)}
        </div>
      )}
    </div>
  );
}

/** A project the sidebar can show on its own: its folder, its name, and its colour. */
interface SingleChoice {
  folder: string;
  label: string;
  color: string;
}

/**
 * The Projects button: every project in the sidebar, or only one of them. It opens the list whichever is showing, with
 * "All projects" first, so the filter can always be cleared from the same place it was set.
 */
function SingleButton({ single, choices, closing, onPick }: { single: string | null; choices: SingleChoice[]; closing: boolean; onPick: (folder: string | null) => void }) {
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (closing) setOpen(false);
  }, [closing]);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(open, root, () => setOpen(false), () => root.current?.querySelector<HTMLElement>("button"));
  const { ref: menuRef, style: menuStyle } = useMenuInside(open);
  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus();
  }, [open]);
  const on = single !== null;
  return (
    <div className="sb-new sb-single-wrap" ref={root}>
      <button
        className={`icon sb-button single-button${on ? " on" : ""}`}
        aria-label="Projects"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Show every project, or only one"
        disabled={choices.length === 0}
        onClick={() => setOpen(!open)}
      >
        <ProjectsIcon />
      </button>
      {open && !closing && (
        <div className="menu sb-menu" role="menu" aria-label="Projects" ref={menuRef} style={menuStyle} onKeyDown={menuKeys}>
          <button
            role="menuitemradio"
            aria-checked={!on}
            className={`menu-row${on ? "" : " current"}`}
            onClick={() => {
              setOpen(false);
              onPick(null);
            }}
          >
            <span className="menu-row-title">All projects</span>
          </button>
          <div className="menu-sep" role="separator" />
          {choices.map((c) => (
            <button
              key={c.folder}
              role="menuitemradio"
              aria-checked={single === c.folder}
              className={`menu-row${single === c.folder ? " current" : ""}`}
              title={c.folder}
              onClick={() => {
                setOpen(false);
                onPick(c.folder);
              }}
            >
              <span className="sb-single-swatch" style={{ "--pc": c.color } as CSSProperties} aria-hidden />
              <span className="menu-row-title">{c.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The banner at the top of the list while one project is shown: its name on its colour, a new chat in it, and the way back to every project. */
function SingleBanner({ choice, full, onNewChat, onShowAll }: { choice: SingleChoice; full: boolean; onNewChat: () => void; onShowAll: () => void }) {
  if (!full) return <div className="sb-single-strip" role="img" aria-label={`Only ${choice.label}`} title={`Only ${choice.label}`} style={{ "--pc": choice.color } as CSSProperties} />;
  return (
    <div className="sb-single" role="status" aria-label={`Only ${choice.label}`} title={choice.folder} style={{ "--pc": choice.color } as CSSProperties}>
      <span className="sb-single-name">{choice.label}</span>
      <button className="icon" aria-label={`New chat in ${choice.label}`} title="New chat here" onClick={onNewChat}>
        <PlusIcon />
      </button>
      <button className="icon" aria-label="Show all projects" title="Show every project again" onClick={onShowAll}>
        ×
      </button>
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

/** Where a menu or a question opens, in the window's own coordinates (the bar is too narrow to hold them). */
interface At {
  x: number;
  y: number;
}

/** A question about closing, waiting for the user: nothing is stopped or removed until they say yes. */
interface Closing {
  target: CloseTarget;
  at: At;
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
  ask: (target: CloseTarget, at: At) => void;
  /** Opens "Close chat" where the user pressed. */
  menu: (target: CloseTarget, at: At) => void;
  confirm: () => void;
  cancel: () => void;
}

const targetOf = (item: Pick<SidebarChat, "slot" | "title" | "state">, kind: CloseTarget["kind"], agents: string[] = []): CloseTarget => ({ slot: item.slot, kind, title: item.title, state: item.state, agents });
const itemTarget = (item: SidebarItem): CloseTarget => (item.kind === "team" ? targetOf(item, "team", item.agents.map((a) => a.slot)) : targetOf(item, "chat"));

/** Naming a chat, where the user pressed: its words are there to change, Enter keeps them, Escape or a press elsewhere doesn't. */
function RenameBox({ target, at, onSave, onCancel }: { target: CloseTarget; at: At; onSave: (title: string) => void; onCancel: () => void }) {
  const root = useRef<HTMLFormElement>(null);
  const [title, setTitle] = useState(target.title);
  useEffect(() => {
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && onCancel();
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);
  return (
    <form
      className="sb-rename"
      role="group"
      aria-label={`Rename ${target.title}`}
      ref={root}
      style={{ left: at.x, top: at.y }}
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
    </form>
  );
}

/** Closing's question, inline under the row (open pane) or on its own where the user pressed (the bar). */
function CloseConfirm({ closing, closer, floating }: { closing: Closing; closer: Closer; floating: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closer.cancel();
    const onDown = (e: MouseEvent) => floating && !root.current?.contains(e.target as Node) && closer.cancel();
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);
  return (
    <div className={`sb-confirm${floating ? " floating" : ""}`} role="group" aria-label={`Close ${closing.target.title}`} ref={root} style={floating ? { left: closing.at.x, top: closing.at.y } : undefined}>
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

/** What a row says to VoiceOver (and shows, once the pane is open): the title, the project and the status. */
const describe = (chip: CompactChip, project: string, full: boolean) => {
  const extra = full ? `${chip.pinned ? ", pinned" : ""}${chip.background > 0 ? `, ${chip.background} running in the background` : ""}` : "";
  return `${chip.title}, ${chip.provider ?? "Claude"}, ${project}, ${chip.status}${extra}`;
};

/** The clock the rows' times are read against: the sidebar moves it on while it shows, so "Working · 2m" keeps counting. */
const NowContext = createContext(0);

/** Whether each project's coordinator has its threads unfolded (by the project's folder: a project has one coordinator), kept across restarts. Folded unless opened. */
const CoordFold = createContext<{ open: Record<string, boolean>; set: (folder: string, open: boolean) => void }>({ open: {}, set: () => {} });

/**
 * A chat's row. In the collapsed bar it is a pill with the chat's initials and a mark on its corner for how it is; open, the
 * pill is a small dot in the colour of that state (a cyan ring while it works, saffron when it needs you, green when it
 * finished unread, none when it is quiet), and beside it the title (a team's after its icon; the provider when it isn't
 * Claude) and a line saying how it is and since when. Any row can be closed: with a × at its end (hover or focus) in the
 * open pane, with a small × on the pill's corner in the bar, and with "Close chat" in the menu a right click opens.
 */
function ChatRow({ chip, project, onClick, target, closer, full, says, fold }: { chip: CompactChip; project: string; onClick: () => void; target: CloseTarget; closer: Closer; full: boolean; says?: { text: string; tone?: "waiting" | "ready" }; fold?: ReactNode }) {
  const now = useContext(NowContext);
  const mark = markOf(chip);
  const closing = closer.closing?.target.slot === target.slot ? closer.closing : null;
  const press = (e: ReactMouseEvent<HTMLElement>) => closer.ask(target, { x: e.clientX, y: e.clientY });
  const status = says?.text ?? rowStatus(chip, now);
  return (
    <>
      <li className={full ? `sb-item${fold ? " sb-has-fold" : ""}` : undefined}>
        <button className={`sb-row${chip.active ? " current" : ""}`} aria-label={describe(chip, project, full)} aria-current={chip.active ? "true" : undefined} title={full ? chip.title : undefined} onClick={onClick} onContextMenu={(e) => {
          e.preventDefault();
          closer.menu(target, { x: e.clientX, y: e.clientY });
        }}>
          <span className={`sb-chip ${mark}${chip.active ? " current" : ""}`} aria-hidden>
            <span className="sb-initials">{chip.initials}</span>
            {(mark === "running" || mark === "waiting" || mark === "unread") && <span className={`sb-mark ${mark}`} />}
          </span>
          <span className="sb-text" aria-hidden>
            {full ? (
              <span className="sb-title-line">
                {chip.coordinator && (
                  <span className="sb-hub" title="This project's coordinator">
                    <HubIcon />
                  </span>
                )}
                <span className="sb-title">{chip.title}</span>
                {chip.provider && chip.provider !== CLAUDE_NAME && <span className="sb-provider">{chip.provider}</span>}
                {chip.pinned && (
                  <span className="sb-pin">
                    <PinIcon />
                  </span>
                )}
                {chip.background > 0 && <span className="spinner" />}
              </span>
            ) : (
              <span className="sb-title">{chip.title}</span>
            )}
            <span className={`sb-status ${mark}${says?.tone ? ` ${says.tone}` : ""}`}>{status}</span>
          </span>
        </button>
        {full && fold}
        {full ? (
          <button className="icon sb-close" aria-label={`Close ${chip.title}`} title={chip.state === "draft" ? "Close (discards the unsent text)" : "Close"} onClick={press}>
            <CloseGlyph />
          </button>
        ) : (
          <button className="sb-corner-close" aria-hidden tabIndex={-1} title="Close" onClick={press}>
            ×
          </button>
        )}
      </li>
      {full && closing && (
        <li className="sb-confirm-wrap">
          <CloseConfirm closing={closing} closer={closer} floating={false} />
        </li>
      )}
    </>
  );
}

/** The × on an open row: two strokes, sized to the row, not a glyph of the font. */
const CloseGlyph = () => (
  <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden>
    <path d="m1 1 6 6M7 1 1 7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** What a chat's threads are doing, in a few words for the line that folds them: who needs you, else who works. */
function agentsSummary(agents: SidebarChat[]): { text: string; waiting: boolean } {
  const waiting = agents.filter((a) => a.state === "waiting").length;
  if (waiting > 0) return { text: `${waiting} ${waiting === 1 ? "needs" : "need"} you`, waiting: true };
  const working = agents.filter((a) => a.state === "running").length;
  return { text: working > 0 ? `${working} working` : "", waiting: false };
}

/**
 * A chat, and under a chat with threads a line "3 threads" that opens the list of them. They are folded unless you opened
 * them, or the one on screen is one of them (so the row you are in is never hidden). The chat's own row already carries
 * its threads' combined state, and the line says who needs you.
 */
function Item({ item, folder, project, h, closer, agentsOpen, onAgents }: { item: SidebarItem; folder: string; project: string; h: SidebarHandlers; closer: Closer; agentsOpen: Record<string, boolean>; onAgents: (slot: string, open: boolean) => void }) {
  const chip = chipOf(item);
  if (item.kind === "chat") return <ChatRow full chip={chip} project={project} onClick={() => h.onChat(item.slot)} target={itemTarget(item)} closer={closer} />;
  if (item.coordinator) return <Coordinator item={item} folder={folder} project={project} h={h} closer={closer} agentsOpen={agentsOpen} onAgents={onAgents} />;
  const open = agentsOpen[item.slot] ?? item.agents.some((a) => a.active);
  // Resolved threads fold away at the bottom, unless one of them is on screen or still needs you.
  const resolved = item.agents.filter((a) => a.resolved && a.state !== "waiting");
  const live = item.agents.filter((a) => !resolved.includes(a));
  const resolvedOpen = agentsOpen[`${item.slot}:resolved`] ?? resolved.some((a) => a.active);
  const sum = agentsSummary(live);
  return (
    <>
      <ChatRow full chip={chip} project={project} onClick={() => h.onChat(item.slot)} target={itemTarget(item)} closer={closer} />
      {item.agents.length > 0 && (
        <li className="sb-agents-wrap">
          <div>
            <button className="sb-agents-toggle" aria-expanded={open} aria-label={`${item.agents.length} ${item.agents.length === 1 ? "thread" : "threads"} in ${item.title}${sum.text ? `, ${sum.text}` : ""}`} onClick={() => onAgents(item.slot, !open)}>
              <span className={`sb-fold${open ? " open" : ""}`} aria-hidden>
                <DisclosureIcon />
              </span>
              <span aria-hidden>
                {item.agents.length} {item.agents.length === 1 ? "thread" : "threads"}
                {sum.text && " · "}
              </span>
              {sum.text && (
                <span className={`sb-agents-sum${sum.waiting ? " waiting" : ""}`} aria-hidden>
                  {sum.text}
                </span>
              )}
            </button>
            {open && (
              <ul className="sb-agents" aria-label={`Threads in ${item.title}`}>
                {live.map((a) => (
                  <ChatRow key={a.slot} full chip={chipOf(a)} project={project} onClick={() => h.onChat(a.slot)} target={targetOf(a, "agent")} closer={closer} />
                ))}
                {resolved.length > 0 && (
                  <li className="sb-resolved-wrap">
                    <button className="sb-agents-toggle sb-resolved-toggle" aria-expanded={resolvedOpen} onClick={() => onAgents(`${item.slot}:resolved`, !resolvedOpen)}>
                      <span className={`sb-fold${resolvedOpen ? " open" : ""}`} aria-hidden>
                        <DisclosureIcon />
                      </span>
                      Resolved · {resolved.length}
                    </button>
                    {resolvedOpen && (
                      <ul className="sb-agents" aria-label={`Resolved threads in ${item.title}`}>
                        {resolved.map((a) => (
                          <ChatRow key={a.slot} full chip={chipOf(a)} project={project} onClick={() => h.onChat(a.slot)} target={targetOf(a, "agent")} closer={closer} />
                        ))}
                      </ul>
                    )}
                  </li>
                )}
              </ul>
            )}
          </div>
        </li>
      )}
    </>
  );
}

/** What a thread's row says under its name, as Claude's projects say it: what it needs, else what it does. */
function threadSays(a: SidebarChat, now: number): { text: string; tone?: "waiting" | "ready" } {
  if (a.state === "waiting") return { text: "Waiting on you", tone: "waiting" };
  if (a.ready) return { text: "Ready to merge", tone: "ready" };
  return { text: rowStatus(a, now) };
}

/**
 * A project's coordinator, first in its project: "Coordinator, 3 threads · 1 needs you", with a chevron at its end that unfolds
 * its threads (each saying what it needs; the resolved ones folded at their end). Folded by default and remembered per project.
 * Folded, its line still says who needs you, and the thread on screen (opened from the inbox, the Threads pane or a Started
 * card) shows alone under it, so the current row is never hidden and the rest stay folded.
 */
function Coordinator({ item, folder, project, h, closer, agentsOpen, onAgents }: { item: Extract<SidebarItem, { kind: "team" }>; folder: string; project: string; h: SidebarHandlers; closer: Closer; agentsOpen: Record<string, boolean>; onAgents: (slot: string, open: boolean) => void }) {
  const now = useContext(NowContext);
  const fold = useContext(CoordFold);
  const unfolded = fold.open[folder] ?? false;
  const listId = useId();
  const resolved = item.agents.filter((a) => a.resolved && a.state !== "waiting");
  const live = item.agents.filter((a) => !resolved.includes(a));
  const resolvedOpen = agentsOpen[`${item.slot}:resolved`] ?? resolved.some((a) => a.active);
  const waiting = live.filter((a) => a.state === "waiting").length;
  // Folded: only the thread on screen, if one is.
  const peek = item.agents.filter((a) => a.active);
  const summary = live.length === 0 ? (resolved.length ? "All threads resolved" : "No threads yet") : [`${live.length} ${live.length === 1 ? "thread" : "threads"}`, waiting ? `${waiting} ${waiting === 1 ? "needs" : "need"} you` : null].filter(Boolean).join(" · ");
  return (
    <>
      <ChatRow
        full
        chip={chipOf(item)}
        project={project}
        onClick={() => h.onChat(item.slot)}
        target={itemTarget(item)}
        closer={closer}
        says={{ text: summary, ...(waiting ? { tone: "waiting" as const } : {}) }}
        fold={
          item.agents.length > 0 ? (
            <button className="icon sb-coord-fold" aria-expanded={unfolded} aria-controls={unfolded ? listId : undefined} aria-label={unfolded ? `Fold the threads of ${item.title}` : `Show the threads of ${item.title}`} title={unfolded ? "Fold the threads" : "Show the threads"} onClick={() => fold.set(folder, !unfolded)}>
              <span className={`sb-fold${unfolded ? " open" : ""}`} aria-hidden>
                <DisclosureIcon />
              </span>
            </button>
          ) : undefined
        }
      />
      {!unfolded && peek.length > 0 && (
        <li className="sb-agents-wrap sb-coord-threads">
          <ul className="sb-agents" aria-label={`Thread on screen in ${item.title}`}>
            {peek.map((a) => (
              <ChatRow key={a.slot} full chip={chipOf(a)} project={project} onClick={() => h.onChat(a.slot)} target={targetOf(a, "agent")} closer={closer} says={threadSays(a, now)} />
            ))}
          </ul>
        </li>
      )}
      {unfolded && item.agents.length > 0 && (
        <li className="sb-agents-wrap sb-coord-threads">
          <ul className="sb-agents" id={listId} aria-label={`Threads in ${item.title}`}>
            {live.map((a) => (
              <ChatRow key={a.slot} full chip={chipOf(a)} project={project} onClick={() => h.onChat(a.slot)} target={targetOf(a, "agent")} closer={closer} says={threadSays(a, now)} />
            ))}
            {resolved.length > 0 && (
              <li className="sb-resolved-wrap">
                <button className="sb-agents-toggle sb-resolved-toggle" aria-expanded={resolvedOpen} onClick={() => onAgents(`${item.slot}:resolved`, !resolvedOpen)}>
                  <span className={`sb-fold${resolvedOpen ? " open" : ""}`} aria-hidden>
                    <DisclosureIcon />
                  </span>
                  Resolved · {resolved.length}
                </button>
                {resolvedOpen && (
                  <ul className="sb-agents" aria-label={`Resolved threads in ${item.title}`}>
                    {resolved.map((a) => (
                      <ChatRow key={a.slot} full chip={chipOf(a)} project={project} onClick={() => h.onChat(a.slot)} target={targetOf(a, "agent")} closer={closer} />
                    ))}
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

function ProjectMenu({ group, h, moves, finished, onOnly, onClose, onClosed }: { group: CompactGroup; h: SidebarHandlers; moves: Moves; finished: string[]; onOnly?: () => void; onClose: () => void; onClosed: (count: number) => void }) {
  const { ref: root, style } = useMenuInside(true);
  useDismiss(true, root, onClose, () => root.current?.parentElement?.querySelector<HTMLElement>('[aria-haspopup="menu"]'));
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, []);
  const pick = (run: () => void) => () => {
    onClose();
    run();
  };
  return (
    <div className="menu sb-menu project-menu" role="menu" aria-label={`${group.label} actions`} ref={root} style={style} onKeyDown={menuKeys}>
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
    </div>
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

/** A project's short name in the collapsed bar: its first three letters ("LAN" for lantern). */
export const shortName = (label: string) => [...label.replace(/[^\p{L}\p{N}]/gu, "")].slice(0, 3).join("").toUpperCase() || "·";

/** A project in the collapsed bar: a hairline and its short name, with no colour of its own. */
function BarLabel({ label }: { label: string }) {
  return (
    <span className="sb-bar-label" aria-hidden>
      <span className="sb-hairline" />
      <span className="sb-short">{shortName(label)}</span>
    </span>
  );
}

/**
 * A folded project as the collapsed bar draws it: one square for the project, not one for each chat. It carries the most
 * pressing mark among its chats (needs you, then working, then unread) and is the current one when a chat of it is on
 * screen. Pressing it unfolds the project.
 */
function FoldedBar({ group, color, onUnfold }: { group: CompactGroup; color: string; onUnfold: () => void }) {
  const marks = group.chips.map(markOf);
  const mark = marks.includes("waiting") ? "waiting" : marks.includes("running") ? "running" : marks.includes("unread") ? "unread" : null;
  const current = group.chips.some((c) => c.active);
  const count = `${group.chips.length} open ${group.chips.length === 1 ? "chat" : "chats"}`;
  const label = `${group.label}, folded, ${count}${group.needs > 0 ? `, ${group.needs} ${group.needs === 1 ? "needs" : "need"} you` : ""}`;
  return (
    <ul className="sb-group" aria-label={group.label} style={{ "--pc": color } as CSSProperties}>
      <li>
        <button className={`sb-row${current ? " current" : ""}`} aria-label={label} aria-current={current ? "true" : undefined} onClick={onUnfold}>
          <span className={`sb-chip${current ? " current" : ""}`} aria-hidden>
            <span className="sb-initials">{group.initials}</span>
            {mark && <span className={`sb-mark ${mark}`} />}
          </span>
          <span className="sb-text" aria-hidden>
            <span className="sb-title">{group.label}</span>
            <span className={`sb-status ${mark ?? ""}`}>{count}</span>
          </span>
        </button>
      </li>
    </ul>
  );
}

/** A project's squares as the collapsed bar draws them (no agents, no titles): also what a folded project unfolds into as the open pane closes. */
function BarGroup({ group, color, h, closer }: { group: CompactGroup; color: string; h: SidebarHandlers; closer: Closer }) {
  return (
    <ul className="sb-group" aria-label={group.label} style={{ "--pc": color } as CSSProperties}>
      {group.items.map((item) => (
        <ChatRow key={item.slot} chip={chipOf(item)} project={group.label} full={false} target={itemTarget(item)} closer={closer} onClick={() => h.onChat(item.slot)} />
      ))}
    </ul>
  );
}

/**
 * One project of the open pane: its header (the project's coloured initials, its name, the branch when it is the one on
 * screen, what needs you when it is folded, and + and ⋯ while the pointer is on it), then its open chats and teams.
 */
function Project({ group, color, noted, todos, expanded, phase, onToggle, current, branch, moved, onRelocate, onDismissMoved, h, closer, reorder, notice, onNotice, agentsOpen, onAgents, onOnly }: { group: CompactGroup; color: string; noted: boolean; todos?: TodoCount; expanded: boolean; phase: Phase; onToggle: () => void; current: boolean; branch: string | null; moved: MovedFolder | null; onRelocate: (from: MovedFolder) => void; onDismissMoved: (old: string) => void; h: SidebarHandlers; closer: Closer; reorder: Reorder; notice: string | null; onNotice: (text: string) => void; agentsOpen: Record<string, boolean>; onAgents: (slot: string, open: boolean) => void; onOnly?: () => void }) {
  const [menu, setMenu] = useState(false);
  // The pane closing takes the menu away at once: it would otherwise shrink with the pane, clipped as it goes.
  const shut = phase === "closing";
  useLayoutEffect(() => {
    if (shut) setMenu(false);
  }, [shut]);
  // The chats that are done: not a working one, a draft, or one with threads.
  const finished = group.items.flatMap((item) => (item.kind === "chat" && item.state === "done" ? [item.slot] : []));
  return (
    <section className={`sb-section${current ? " current" : ""}${reorder.lifted ? " lifted" : ""}`} aria-label={group.label} data-reorder-id={group.folder} style={{ ...reorder.style, "--pc": color } as CSSProperties}>
      <div
        className="sb-header"
        {...reorder.handle}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(true);
        }}
      >
        <button className="sb-header-toggle" aria-expanded={coordinatorOf(group.items) ? undefined : expanded} title={coordinatorOf(group.items) ? `${group.folder}: opens its coordinator` : group.folder} onClick={onToggle} onKeyDown={(e) => moveByKey(e, reorder.moves)}>
          {!coordinatorOf(group.items) && (
            <span className={`sb-fold${expanded ? " open" : ""}`} aria-hidden>
              <DisclosureIcon />
            </span>
          )}
          <span className="sb-name">{group.label}</span>
          {noted && (
            <span className="sb-notes" role="img" aria-label="Has project notes" title="This project has notes every new chat starts with">
              <NoteIcon />
            </span>
          )}
          {todos && todos.open > 0 && (
            <span className={`sb-todos${todos.overdue > 0 ? " overdue" : ""}`} role="img" aria-label={`${todos.open} open to-do${todos.open === 1 ? "" : "s"}${todos.overdue > 0 ? `, ${todos.overdue} overdue` : ""}`} title={`${todos.open} open to-do${todos.open === 1 ? "" : "s"}${todos.overdue > 0 ? `, ${todos.overdue} overdue` : ""} (the Todos tab)`}>
              <span className="sb-todos-ring" aria-hidden />
              {todos.open}
            </span>
          )}
          {current && branch && <span className="sb-branch">{branch}</span>}
          {!expanded && group.needs > 0 && (
            <span className="sb-badge" role="img" aria-label={`${group.needs} ${group.needs === 1 ? "needs" : "need"} you`}>
              {group.needs}
            </span>
          )}
        </button>
        <span className="sb-actions" data-no-drag>
          <button className="icon" aria-label={`New chat in ${group.label}`} title="New chat here" onClick={() => h.onNewChatIn(group.folder)}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
              <path d="M5 1v8M1 5h8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
          <button className="icon" aria-label={`More for ${group.label}`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <svg width="12" height="3" viewBox="0 0 12 3" aria-hidden>
              <circle cx="1.5" cy="1.5" r="1.3" fill="currentColor" />
              <circle cx="6" cy="1.5" r="1.3" fill="currentColor" />
              <circle cx="10.5" cy="1.5" r="1.3" fill="currentColor" />
            </svg>
          </button>
        </span>
        {menu && !shut && <ProjectMenu group={group} h={h} moves={reorder.moves} finished={finished} onOnly={onOnly} onClose={() => setMenu(false)} onClosed={(n) => onNotice(n === 0 ? "No finished chats to close" : `Closed ${n} finished ${n === 1 ? "chat" : "chats"}`)} />}
      </div>
      {moved && (
        <MovedNotice moved={moved} label={group.label} onRelocate={onRelocate} onDismiss={onDismissMoved} />
      )}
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
 * The left sidebar. Collapsed, it is a slim column with a square for each open chat and team (not for projects), the
 * chat's initials on it and a mark for how it is: a cyan ring while it works, a saffron dot when it needs you, a green dot
 * when it finished unread. Colour here is a chat's state only (Saffron & Ink): projects have none, and the chat on screen
 * is lit. A team is one square, for its Lead, with the team's combined state.
 *
 * Open (pinned beside the chat, or over it), the same pane lists the open chats and teams under a header for each project
 * (agents nested under their team, in the order they were opened, or with the setting on the chats working now first and then the most recently active) and nothing else: past chats are in History, which the
 * button under New opens. Chats close from the pane: a × on a row, "Close chat" in the menu of a right click, and "Close
 * finished chats" in a project's ⋯.
 *
 * Resting the pointer on the collapsed column (or moving focus into it) opens it over the chat to the pinned width: the
 * squares stay where they are, and the titles and statuses come in beside them. It closes when the pointer leaves, focus
 * goes, Escape is pressed, or something is picked.
 */
export function Sidebar(props: Props) {
  const { mode, onToggle, width, onWidth, open, currentFolder, branch, canNew, loadRecent, hidden, moved, onRelocate, onDismissMoved, memory, order = [], onOrder, colors: savedColors, onColors, noted = [], single, onSingle: setSingle, timeline, phones = [], onPhones, ...handlers } = props;
  // The list it shows open: the chats by project, or the timeline of what happened in them.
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

  // Collapsed, it opens over the chat after the pointer rests on it, or while focus is in it; then it takes a moment to close.
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [closingBar, setClosingBar] = useState(false);
  const rest = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const floating = mode === "collapsed" && (hovered || focused);
  // Collapsing the pinned sidebar: its new pane is drawn open for one frame (stage 1) and then closes like the open bar does.
  const [collapsing, setCollapsing] = useState(false);
  // And until the bar has taken its place: the pane keeps the pinned sidebar's edge, not the open bar's.
  const [fromPinned, setFromPinned] = useState(false);
  const expanded = mode !== "collapsed" || floating || collapsing;
  // Closing, the pane stays drawn while its width shrinks, then the bar takes its place.
  const full = expanded || closingBar;
  const closingNow = closingBar && !expanded;
  // Opening, the pane is drawn in the bar's look for one frame and then lets go of it, so everything moves to its open place
  // (stage 1: in the bar's look; 2: letting go, until the transitions are done).
  const [openingStage, setOpeningStage] = useState<0 | 1 | 2>(0);
  const openingNow = openingStage > 0 && expanded;
  const phase: Phase = closingNow ? "closing" : openingNow ? "opening" : null;
  const panel = useRef<HTMLDivElement>(null);
  const openPane = useRef<HTMLDivElement>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasFloating = useRef(false);
  wasFloating.current = floating;
  // Collapsing it from the button in it leaves the pointer on the bar it becomes: that rest isn't asking for it to open again,
  // over the chat, with the border it has there (the pinned sidebar's is another, so it would go and flash back).
  const aside = useRef<HTMLElement>(null);
  const lastMode = useRef(mode);
  const collapsedUnderPointer = useRef(0);
  // Pinning the open bar swaps its pane for the pinned one, which is the same on screen: the labels' fade-in on a new pane isn't
  // replayed (they would go and come back), for as long as the sidebar's width takes to grow.
  const wasFull = useRef(false);
  const carriedUntil = useRef(0);
  const [, settleCarried] = useState(0);
  // Pinning it from the rail, the rail stays drawn under the pinned pane while that fades in, so there is no empty frame between them.
  const railUntil = useRef(0);
  if (mode === "pinned" && lastMode.current === "collapsed") {
    if (wasFull.current) carriedUntil.current = Date.now() + CLOSE_MS + 120;
    else railUntil.current = Date.now() + CLOSE_MS + 120;
  }
  const carried = Date.now() < carriedUntil.current;
  const railLeaving = mode === "pinned" && Date.now() < railUntil.current;
  useEffect(() => {
    if (!carried && !railLeaving) return;
    const timer = setTimeout(() => settleCarried((n) => n + 1), CLOSE_MS + 140);
    return () => clearTimeout(timer);
  }, [carried, railLeaving]);
  useLayoutEffect(() => {
    wasFull.current = full;
  });
  useLayoutEffect(() => {
    if (mode === "collapsed" && lastMode.current === "pinned") {
      if (aside.current?.matches(":hover")) collapsedUnderPointer.current = Date.now();
      if (!reducedMotion()) {
        setCollapsing(true);
        setFromPinned(true);
      }
    }
    lastMode.current = mode;
  }, [mode]);
  useLayoutEffect(() => {
    if (!collapsing) return;
    // Reading the layout makes the browser compute the open look first, so closing is a change it animates.
    panel.current?.getBoundingClientRect();
    setCollapsing(false);
    setClosingBar(true);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(stopClosing, CLOSE_MS);
  }, [collapsing]);

  useLayoutEffect(() => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = null;
    setOpeningStage(floating && !reducedMotion() ? 1 : 0);
  }, [floating]);
  // Opened by the keyboard, focus goes on into the open pane: the rail under it goes inert, and its button would lose focus.
  useLayoutEffect(() => {
    if (floating && focused && !openPane.current?.contains(document.activeElement)) openPane.current?.querySelector<HTMLElement>("button")?.focus();
  }, [floating]);
  useLayoutEffect(() => {
    if (openingStage !== 1) return;
    // Reading the layout makes the browser compute the bar's look first, so letting go of it is a change it animates.
    panel.current?.getBoundingClientRect();
    setOpeningStage(2);
    settle.current = setTimeout(() => setOpeningStage(0), CLOSE_MS);
  }, [openingStage]);
  useEffect(
    () => () => {
      if (settle.current) clearTimeout(settle.current);
    },
    [],
  );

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

  const groups = useMemo(() => compactGroups(open, recent, order), [open, recent, order]);
  // The rows' times move on while the pane is open: every few seconds while something works (its seconds count), else each half minute.
  const working = groups.some((g) => g.chips.some((c) => c.state === "running"));
  const [, tick] = useState(0);
  useEffect(() => {
    if (!full) return;
    const timer = setInterval(() => tick((n) => n + 1), working ? 5000 : 30_000);
    return () => clearInterval(timer);
  }, [full, working]);
  // Each project's open to-dos, and how many are overdue (red).
  const todoCounts = useTodoCounts(groups.map((g) => g.folder));
  // The projects with something open get their colours first, in the order the collapsed bar lists them, then the others the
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
  const isExpanded = (g: CompactGroup) => !!coordinatorOf(g.items) || (by[g.folder] ?? true);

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
  const toggle = (g: CompactGroup) => setBy({ ...by, [g.folder]: !isExpanded(g) });

  // Closing a chat: asked about first when it works, or has threads, or has work that would be lost; the question is
  // inline under its row (the bar has no room, so there it opens where the user pressed). A menu is "Close chat".
  const [closing, setClosing] = useState<Closing | null>(null);
  const [menu, setMenu] = useState<{ target: CloseTarget; at: At } | null>(null);
  const [renaming, setRenaming] = useState<{ target: CloseTarget; at: At } | null>(null);
  const [notice, setNotice] = useState<{ folder: string; text: string } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = (folder: string, text: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice({ folder, text });
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };
  const ask = (target: CloseTarget, at: At) => {
    setMenu(null);
    const question = (text: string, yes: string, agreed: Record<string, CloseAgreed> = {}) => setClosing({ target, at, question: text, yes, agreed, error: null, busy: false });
    const failed = (e: unknown) => setClosing({ target, at, question: "", yes: "Try again", agreed: {}, error: e instanceof Error ? e.message : String(e), busy: false });
    if (target.kind === "chat") {
      if (target.state === "running" || target.state === "waiting") question("Stop and close?", "Stop and close");
      else handlers.onCloseChats([target.slot]);
    } else if (target.kind === "agent") {
      // Nothing to lose closes it; otherwise it says what would be thrown away and waits.
      handlers.closeCheck(target.slot).then(
        (check) => (lostText(check) ? question(`It has ${lostText(check)}. ${check.gone ? "Its worktree is already gone. Closing it deletes its branch" : "Closing it deletes its worktree"}, so that work is gone for good.`, "Discard work and close", { [target.slot]: agreeing(check) }) : handlers.closeWorker(target.slot).catch(failed)),
        failed,
      );
    } else {
      const n = target.agents.length;
      Promise.all(target.agents.map((a) => handlers.closeCheck(a).then((c) => [a, c] as const))).then((checks) => {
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
      handlers.onCloseChats([target.slot]);
      done();
    } else if (target.kind === "agent") {
      handlers.closeWorker(target.slot, c.agreed[target.slot]).then(done, failed);
    } else {
      // The threads first, one at a time (each tells its chat it is gone), then the chat.
      target.agents
        .reduce((p, a) => p.then(() => handlers.closeWorker(a, c.agreed[a])), Promise.resolve())
        .then(() => {
          handlers.onCloseChats([target.slot]);
          done();
        }, failed);
    }
  };
  const closer: Closer = { closing, ask, menu: (target, at) => setMenu({ target, at }), confirm, cancel: () => setClosing(null) };
  const menuRoot = useRef<HTMLDivElement>(null);
  useDismiss(menu !== null, menuRoot, () => setMenu(null));
  // While a question or a menu is open the bar stays open under it, and shuts when it is done if the pointer went elsewhere.
  const hold = closing !== null || menu !== null || renaming !== null;
  // A chat can be named once it has had a conversation (a draft has nothing to name yet); a thread keeps its own name.
  const canRename = !!handlers.onRename && !!menu && menu.target.kind !== "agent" && menu.target.state !== "draft";
  const inside = useRef(false);

  useEffect(
    () => () => {
      if (rest.current) clearTimeout(rest.current);
      if (closeTimer.current) clearTimeout(closeTimer.current);
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );
  const stopClosing = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
    setClosingBar(false);
    setFromPinned(false);
  };
  const enter = (e: { buttons: number }) => {
    inside.current = true;
    // Not while dragging something across it, nor as the pointer is still where the sidebar was collapsed from.
    if (e.buttons || rest.current || Date.now() - collapsedUnderPointer.current < AFTER_COLLAPSE_MS) return;
    rest.current = setTimeout(() => {
      rest.current = null;
      stopClosing();
      setHovered(true);
    }, OPEN_AFTER_MS);
  };
  /** Puts the open bar away: the pointer left, Escape, or something was picked. */
  const dismiss = () => {
    if (rest.current) clearTimeout(rest.current);
    rest.current = null;
    setHovered(false);
    setFocused(false);
    if (wasFloating.current && !reducedMotion()) {
      setClosingBar(true);
      if (closeTimer.current) clearTimeout(closeTimer.current);
      closeTimer.current = setTimeout(stopClosing, CLOSE_MS);
    }
  };
  const leave = () => {
    inside.current = false;
    // Not while a project is being dragged or a question is open: the pointer may leave the bar and they go on.
    if (!reorder.drag && !hold) dismiss();
  };
  useEffect(() => {
    if (!hold && mode === "collapsed" && !inside.current && wasFloating.current) dismiss();
  }, [hold]);
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
  };
  // Esc closes it, wherever focus is.
  useEffect(() => {
    if (!floating) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || hold) return;
      dismiss();
      (document.activeElement as HTMLElement | null)?.blur?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [floating, hold]);
  // Pinned or peeking, there is no bar to open.
  useEffect(() => {
    if (mode === "collapsed") return;
    if (rest.current) clearTimeout(rest.current);
    rest.current = null;
    setHovered(false);
    setFocused(false);
    stopClosing();
  }, [mode]);

  // Picking something in the bar takes you there and puts the bar away (the app does the same for a peek).
  const then = <A extends unknown[]>(run: (...args: A) => void) => (...args: A) => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    dismiss();
    run(...args);
  };
  const h: SidebarHandlers =
    mode !== "collapsed"
      ? handlers
      : {
          ...handlers,
          onChat: then(handlers.onChat),
          onHistory: then(handlers.onHistory),
          onNewChatIn: then(handlers.onNewChatIn),
          onBringOld: then(handlers.onBringOld),
          onProjectNotes: then(handlers.onProjectNotes),
          ...(handlers.onStartCoordinator ? { onStartCoordinator: then(handlers.onStartCoordinator) } : {}),
          onSetup: then(handlers.onSetup),
          onOpenFolder: then(handlers.onOpenFolder),
          onNewChat: then(handlers.onNewChat),
          ...(handlers.onNewThread ? { onNewThread: then(handlers.onNewThread) } : {}),
          onReviewPr: then(handlers.onReviewPr),
        };
  const toggleBar = () => {
    // Pinning it takes the open bar's place; collapsing it leaves nothing open.
    if (rest.current) clearTimeout(rest.current);
    rest.current = null;
    setHovered(false);
    setFocused(false);
    onToggle();
  };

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

  const newMenu = { canNew, onNewChat: h.onNewChat, onNewThread: h.onNewThread, onReviewPr: h.onReviewPr };
  const pin = mode === "pinned" ? "Collapse sidebar" : full ? "Keep sidebar open" : "Expand sidebar";
  const label = full ? "Projects" : "Open chats";
  const shownWidth = dragWidth ?? width;

  return (
    <NowContext.Provider value={Date.now()}>
    <CoordFold.Provider value={coordFold}>
    <aside ref={aside} className={`sidebar ${mode}${dragWidth !== null ? " dragging" : ""}${reorder.drag ? " reordering" : ""}`} aria-label={label} style={mode === "collapsed" ? undefined : { width: shownWidth }}>
      {/* Pinned and floating are different elements, so pinning or collapsing is at once, not a width transition. */}
      <div
        ref={panel}
        key={mode === "pinned" ? "pinned" : "floating"}
        className={`sb-panel${expanded ? " expanded" : ""}${closingNow ? " closing" : ""}${openingStage === 1 && expanded ? " opening" : ""}${fromPinned ? " from-pinned" : ""}${carried ? " carried" : ""}`}
        style={{ "--sb-open": `${shownWidth}px` } as CSSProperties}
        onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "width" && stopClosing()}
        onPointerEnter={mode === "collapsed" ? enter : undefined}
        onPointerLeave={mode === "collapsed" ? leave : undefined}
        onFocus={mode === "collapsed" ? (e) => keyboardFocus(e.target) && setFocused(true) : undefined}
        onBlur={mode === "collapsed" ? onBlur : undefined}
      >
        {/* Collapsed, the rail is always there; the open pane is drawn over it (over the chat) and fades as it narrows back
            onto it, so neither ever changes its layout as it moves: only the pane's width and the two layers' opacity do. */}
        {(mode === "collapsed" || railLeaving) && (
          <div className="sb-rail" aria-hidden={full || undefined} inert={full || undefined}>
            <div className="sb-head">
              <button className="icon sb-button sb-toggle" aria-label="Expand sidebar" title="Expand sidebar" onClick={toggleBar}>
                <SidebarIcon />
              </button>
              <button className="icon sb-button sb-new-icon" aria-label="New chat" title="New chat" disabled={!canNew} onClick={h.onNewChat}>
                <PlusIcon />
              </button>
              <button className="icon sb-button" data-history-toggle aria-label="History" title="History" onClick={h.onHistory}>
                <ClockIcon />
              </button>
            </div>
            <nav className="sb-list" aria-label="Open chats">
              {single !== null && <SingleBanner choice={choiceOf(single)} full={false} onNewChat={() => opening(h.onNewChatIn)(single)} onShowAll={() => setSingle(null)} />}
              {shown.map((group) => (
                <Fragment key={group.folder}>
                  <div className="sb-project" title={group.label} aria-hidden>
                    <BarLabel label={group.label} />
                  </div>
                  {isExpanded(group) ? <BarGroup group={group} color={PROJECT_COLORS[colors[group.folder]]} h={h} closer={closer} /> : <FoldedBar group={group} color={PROJECT_COLORS[colors[group.folder]]} onUnfold={() => toggle(group)} />}
                </Fragment>
              ))}
            </nav>
            {phones.length > 0 && (
              <button className="sb-phone" aria-label={`${phoneText(phones)}. Remote control`} title={phones.join(", ")} onClick={onPhones}>
                <span className="sb-phone-dot" aria-hidden />
              </button>
            )}
          </div>
        )}
        {full && (
          <div className="sb-open" ref={openPane}>
            <div className="sb-head">
              <button className={`icon sb-button sb-toggle${mode === "pinned" ? " on" : ""}`} aria-label={pin} title={pin} onClick={toggleBar}>
                <SidebarIcon />
              </button>
              <NewMenu {...newMenu} closing={phase === "closing"} />
              <span className="sb-head-space" aria-hidden />
              <button className="icon sb-button" data-history-toggle aria-label="History" title="History" onClick={h.onHistory}>
                <ClockIcon />
              </button>
              <SingleButton single={single} choices={choices} closing={phase === "closing"} onPick={setSingle} />
            </div>
            {timeline && (
              <div className="sb-views" role="group" aria-label="Show">
                <button aria-pressed={view === "chats"} onClick={() => setView("chats")}>
                  Chats
                </button>
                <button aria-pressed={view === "timeline"} onClick={() => setView("timeline")}>
                  Timeline
                </button>
              </div>
            )}
            <nav className="sb-list" aria-label={label} ref={list} onClickCapture={reorder.onClickCapture}>
              {single !== null && <SingleBanner choice={choiceOf(single)} full onNewChat={() => opening(h.onNewChatIn)(single)} onShowAll={() => setSingle(null)} />}
              {timeline && view === "timeline" ? (
                <Timeline events={single === null ? timeline() : timeline().filter((e) => e.folder === single)} onOpen={(e) => h.onChat(e.slot)} />
              ) : (
                <>
                  {shown.map((g, i) => (
                    <Project
                      key={g.folder}
                      group={g}
                      color={PROJECT_COLORS[colors[g.folder]]}
                      noted={noted.includes(g.folder)}
                      todos={todoCounts[g.folder]}
                      expanded={isExpanded(g)}
                      phase={phase}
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
                  {single === null && groups.length === 0 && <div className="sb-note">Nothing open. Start a chat with New, or find an old one in History.</div>}
                  {single !== null && shown.length === 0 && <div className="sb-note">Nothing open in {labelOf(single)}. Start a chat with + above, or find an old one in History.</div>}
                </>
              )}
            </nav>
            <button className="sb-foot" onClick={h.onOpenFolder}>
              <FolderIcon />
              <span>Open folder…</span>
            </button>
            {phones.length > 0 && (
              <button className="sb-phone" aria-label={`${phoneText(phones)}. Remote control`} title={phones.join(", ")} onClick={onPhones}>
                <span className="sb-phone-dot" aria-hidden />
                <span aria-hidden>{phoneText(phones)}</span>
              </button>
            )}
          </div>
        )}
      </div>
      {menu && (
        <div className="menu sb-context" role="menu" aria-label="Chat" ref={menuRoot} style={{ left: menu.at.x, top: menu.at.y }} onKeyDown={menuKeys}>
            {canRename && (
              <button
                role="menuitem"
                className="menu-row"
                autoFocus
                onClick={() => {
                  setRenaming(menu);
                  setMenu(null);
                }}
              >
                <span className="menu-row-title">Rename chat</span>
              </button>
            )}
            <button role="menuitem" className="menu-row" autoFocus={!canRename} onClick={() => ask(menu.target, menu.at)}>
              <span className="menu-row-title">{menu.target.kind === "agent" ? "Close thread" : "Close chat"}</span>
            </button>
          </div>
        )}
      {renaming && (
        <RenameBox
          target={renaming.target}
          at={renaming.at}
          onSave={(title) => {
            handlers.onRename?.(renaming.target.slot, title);
            setRenaming(null);
          }}
          onCancel={() => setRenaming(null)}
        />
      )}
      {!full && closing && <CloseConfirm closing={closing} closer={closer} floating />}
      {mode === "pinned" && <div className="sb-resize" role="separator" aria-orientation="vertical" aria-label="Resize the sidebar" aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={shownWidth} tabIndex={0} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onResizeKey} />}
    </aside>
    </CoordFold.Provider>
    </NowContext.Provider>
  );
}
