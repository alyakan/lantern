import { useEffect, useRef } from "react";
import { sentenceCase, type PaletteEntry } from "./palette";

/**
 * Every action Lantern offers by name: the macOS menu bar, the keyboard shortcuts, the command palette and the cheat
 * sheet all read this list. Each line is one action, so src-tauri's tests can check the menu against it line by line.
 *
 * `key` (with `shift`, and `ctrl` for ⌃⌘ ones) is the ⌘ shortcut. `menu`: the action is in the menu bar. `native`: the menu bar owns the key
 * (its accelerator runs the action even when the webview has focus); otherwise the webview's keydown does, and the menu
 * item shows the shortcut as its label. `skipInEditor`: while focus is in Monaco, the key is Monaco's (⌘/ comments,
 * ⌘K starts its chords), so the action doesn't run.
 */
const CATALOGUE = [
  { id: "new-session", title: "New Chat", group: "File", key: "n", menu: true, native: true },
  { id: "open-folder", title: "Open Folder…", group: "File", key: "o", menu: true, native: true },
  // In the palette (and the folder menu and a project's ⋯ menu): no shortcut and no native menu item.
  { id: "relocate-folder", title: "Bring old chats here…", group: "File" },
  // The left sidebar of every project, hidden or shown: macOS's own ⌃⌘S (⌘0 is the canvas's Fit). Collapsed is the slim
  // column of open chats; both say what they do now (Hide or Show, Collapse or Expand) in the palette and the menu.
  { id: "toggle-sidebar", title: "Hide Sidebar", group: "View", key: "s", ctrl: true, menu: true, native: true },
  // The title bar's inbox of what waits on you, across every project and team.
  { id: "show-inbox", title: "What Needs You…", group: "View" },
  { id: "toggle-compact", title: "Collapse Sidebar", group: "View", menu: true },
  // The board of every open chat, a destination like a chat: the sidebar's Desk button, the palette and ⇧⌘D all go there.
  // Only while there is a team: switches between its canvas and the chat view.
  // Only while the canvas has focus (see Canvas.tsx).
  { id: "canvas-next-agent", title: "Next Agent on the Canvas", group: "View", key: "]" },
  { id: "canvas-previous-agent", title: "Previous Agent on the Canvas", group: "View", key: "[" },
  // Back to the chat shown before this one (see chatHistory.ts); the canvas's ⌘[ comes first while it has focus.
  { id: "go-back", title: "Back to the Previous Chat", group: "View", key: "[", skipInEditor: true },
  { id: "session-history", title: "Chat History", group: "View", key: "k", menu: true, skipInEditor: true },
  { id: "find-file", title: "Find File…", group: "Search", key: "p", menu: true, native: true },
  { id: "search-files", title: "Search in Files…", group: "Search", key: "f", shift: true, menu: true, native: true },
  { id: "find-in-file", title: "Find in File", group: "Search", key: "f", menu: true },
  { id: "toggle-changes", title: "Show/Hide Side Panel", group: "View", key: "\\", menu: true, native: true },
  // ⌘1 to ⌘9: the side panel's tabs, in the order its strip shows them (as a browser's tabs).
  { id: "pane-tab-1", title: "Side Panel Tab 1", group: "View", key: "1", skipInEditor: true },
  { id: "pane-tab-2", title: "Side Panel Tab 2", group: "View", key: "2", skipInEditor: true },
  { id: "pane-tab-3", title: "Side Panel Tab 3", group: "View", key: "3", skipInEditor: true },
  { id: "pane-tab-4", title: "Side Panel Tab 4", group: "View", key: "4", skipInEditor: true },
  { id: "pane-tab-5", title: "Side Panel Tab 5", group: "View", key: "5", skipInEditor: true },
  { id: "pane-tab-6", title: "Side Panel Tab 6", group: "View", key: "6", skipInEditor: true },
  { id: "pane-tab-7", title: "Side Panel Tab 7", group: "View", key: "7", skipInEditor: true },
  { id: "pane-tab-8", title: "Side Panel Tab 8", group: "View", key: "8", skipInEditor: true },
  { id: "pane-tab-9", title: "Side Panel Tab 9", group: "View", key: "9", skipInEditor: true },
  // ⌃⌘0 the coordinator, ⌃⌘1 to ⌃⌘6 its threads in the order its threads line shows them (⌘1 to ⌘9 are the side panel's tabs).
  { id: "go-coordinator", title: "Go to the Coordinator", group: "View", key: "0", ctrl: true },
  { id: "go-thread-1", title: "Go to Thread 1", group: "View", key: "1", ctrl: true },
  { id: "go-thread-2", title: "Go to Thread 2", group: "View", key: "2", ctrl: true },
  { id: "go-thread-3", title: "Go to Thread 3", group: "View", key: "3", ctrl: true },
  { id: "go-thread-4", title: "Go to Thread 4", group: "View", key: "4", ctrl: true },
  { id: "go-thread-5", title: "Go to Thread 5", group: "View", key: "5", ctrl: true },
  { id: "go-thread-6", title: "Go to Thread 6", group: "View", key: "6", ctrl: true },
  { id: "command-palette", title: "Command Palette…", group: "View", key: "p", shift: true, menu: true, native: true },
  { id: "settings", title: "Settings…", group: "View", key: ",", menu: true, native: true },
  // Ways to start work (the Work menu): Build, Debug and Design are Step by step in that flavour, Review a PR lists the
  // open pull requests, and New Thread starts a thread of the chat on screen, by the user (see ThreadsBar.tsx).
  { id: "work-build", title: "Build", group: "Work", menu: true },
  { id: "work-review-pr", title: "Review a PR…", group: "Work", menu: true },
  { id: "work-debug", title: "Debug", group: "Work", menu: true },
  { id: "work-design", title: "Design", group: "Work", menu: true },
  { id: "new-thread", title: "New Thread", group: "Work", key: "n", shift: true, menu: true, native: true },
  // Only while the chat on screen has threads (see ThreadsBar.tsx): closes its stopped threads, asking about any with work that isn't merged.
  { id: "keyboard-shortcuts", title: "Keyboard Shortcuts", group: "Help", key: "/", menu: true, skipInEditor: true },
  { id: "report-bug", title: "Report a Bug…", group: "Help", menu: true },
  { id: "focus-input", title: "Focus the Message Box", group: "Chat", key: "l" },
  // A quick question about the chat, answered apart from it (see SideChat.tsx).
  { id: "side-chat", title: "Ask a Side Question…", group: "Chat", key: "b" },
  // The Desk's Ask, across every project: a sheet over the board, rather than a third of the window taken for good.
  { id: "stop", title: "Stop Claude", group: "Chat", key: "." },
  // In the palette (and the Done page and the Changes tab's Ship it…): no shortcut and no native menu item.
  { id: "ship-it", title: "Ship It…", group: "Chat" },
] as const satisfies readonly ActionDef[];

/** The catalogue, typed as plain entries (the ids are checked against the literal list above). */
export const ACTIONS: readonly ActionDef[] = CATALOGUE;

export type ActionGroup = "File" | "View" | "Search" | "Chat" | "Work" | "Help" | "Mode" | "Models" | "Settings";

export interface ActionDef {
  id: string;
  title: string;
  group: ActionGroup;
  key?: string;
  shift?: boolean;
  /** ⌃ as well as ⌘. */
  ctrl?: boolean;
  menu?: boolean;
  native?: boolean;
  skipInEditor?: boolean;
}

export type ActionId = (typeof CATALOGUE)[number]["id"];

/** The shortcut as macOS writes it: ⌃ and ⇧ before ⌘, the key in capitals. */
export function shortcutLabel(def: Pick<ActionDef, "key" | "shift" | "ctrl">): string | null {
  if (!def.key) return null;
  return `${def.ctrl ? "⌃" : ""}${def.shift ? "⇧" : ""}⌘${def.key.length === 1 && /[a-z]/.test(def.key) ? def.key.toUpperCase() : def.key}`;
}

interface Handler {
  run: () => void;
  enabled: () => boolean;
  /** What the palette calls it now, when that changes (Hide Sidebar, then Show Sidebar). */
  title: () => string | undefined;
  /** Which of several owners is meant now (two live chats each have a box): false when this one is not. */
  here?: () => boolean;
}

// The components that own each action, in the order they mounted. The newest owner wins, so one action has one handler.
const owners = new Map<string, Handler[]>();

/** The owner an action goes to: the newest of those it is meant for. */
function ownerOf(id: string): Handler | undefined {
  return owners.get(id)?.filter((h) => h.here?.() ?? true).pop();
}

// Within this long, a second run of the same action is the same keystroke arriving twice (the webview's keydown and the
// menu's event), so it's dropped.
const SAME_RUN_MS = 150;
let lastRun = { id: "", at: 0 };

/** Runs an action if an owner has it enabled. True when it's enabled (so the key it came from is used up). */
export function runAction(id: string): boolean {
  return runBy(id, ownerOf(id));
}

function runBy(id: string, handler: Handler | undefined): boolean {
  if (!handler?.enabled()) return false;
  const now = Date.now();
  if (lastRun.id === id && now - lastRun.at < SAME_RUN_MS) return true;
  lastRun = { id, at: now };
  handler.run();
  return true;
}

type KeyPress = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean };

/** The catalogue actions a ⌘ keystroke names, in catalogue order. Option keys are left to the page, and so is Ctrl unless the action is a ⌃⌘ one. */
export function actionsForKey(e: KeyPress): ActionDef[] {
  if (!e.metaKey || e.altKey) return [];
  const key = e.key.toLowerCase();
  return ACTIONS.filter((a) => a.key === key && !!a.shift === !!e.shiftKey && !!a.ctrl === !!e.ctrlKey);
}

/** The first catalogue action a ⌘ keystroke names, if any. */
export const actionForKey = (e: KeyPress): ActionDef | undefined => actionsForKey(e)[0];

// A key two actions share (⌘[: the canvas's previous agent, else Back) runs the first that is enabled now.
function onKeyDown(e: KeyboardEvent) {
  for (const def of actionsForKey(e)) {
    if (def.skipInEditor && document.activeElement?.closest(".monaco-editor")) continue;
    if (runAction(def.id)) {
      e.preventDefault();
      return;
    }
  }
}

let listening = false;

/**
 * Makes an action available while the calling component is mounted: `run` when its shortcut or menu item is chosen,
 * and only while `enabled`. The latest `run`, `enabled` and `title` (the palette's wording, if it changes) are the ones used,
 * so no effect needs to re-register it.
 */
export function useAction(id: ActionId, run: () => void, enabled = true, title?: string, here?: () => boolean): void {
  const latest = useRef({ run, enabled, title, here });
  latest.current = { run, enabled, title, here };
  useEffect(() => {
    if (!listening) {
      listening = true;
      window.addEventListener("keydown", onKeyDown);
    }
    const handler: Handler = { run: () => latest.current.run(), enabled: () => latest.current.enabled, title: () => latest.current.title, here: () => latest.current.here?.() ?? true };
    const list = owners.get(id) ?? [];
    owners.set(id, [...list, handler]);
    return () => {
      const rest = (owners.get(id) ?? []).filter((h) => h !== handler);
      if (rest.length) owners.set(id, rest);
      else owners.delete(id);
    };
  }, [id]);
}

/** The actions that can run now, with their shortcuts, for the palette. */
export function availableActions(): PaletteEntry[] {
  return ACTIONS.flatMap((def) => {
    const handler = ownerOf(def.id);
    if (!handler?.enabled()) return [];
    // It runs the owner it was offered for, or nothing: with two chats on screen, one that has gone since isn't stood in
    // for by the other's (Stop Claude must not stop the chat beside).
    const run = () => void (owners.get(def.id)?.includes(handler) && runBy(def.id, handler));
    return [{ id: def.id, title: sentenceCase(handler.title() ?? def.title), group: def.group, shortcut: shortcutLabel(def), run }];
  });
}

/** The catalogue entry for a shortcut of a component (`useShortcut`), by its key. */
export function actionIdForKey(key: string, shift = false): ActionId {
  const def = ACTIONS.find((a) => a.key === key && !!a.shift === shift && !a.ctrl);
  if (!def) throw new Error(`No action has the shortcut ${shortcutLabel({ key, shift })}`);
  return def.id as ActionId;
}

/** Test support: forgets every owner and the last run. */
export function resetActionsForTest(): void {
  owners.clear();
  lastRun = { id: "", at: 0 };
}
