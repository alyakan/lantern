import { createContext, useCallback, useContext, useLayoutEffect } from "react";

/** The two places a live chat is drawn: the chat column, and a thread open in the side panel beside it. */
export type Pane = "main" | "side";
export const PaneContext = createContext<Pane>("main");

// The outermost mark counts: nothing drawn inside a chat (a message, a diagram) can claim to be the other pane.
const paneOf = (at: EventTarget | null): Pane | null => {
  let found: Pane | null = null;
  for (let el = at instanceof Element ? at.closest<HTMLElement>("[data-pane]") : null; el; el = el.parentElement?.closest<HTMLElement>("[data-pane]") ?? null) found = el.dataset.pane as Pane;
  return found;
};

/** What lies over the page and has the keys that answer a request to itself while it is there: a window, a menu, a pop-up. */
export const somethingOver = () => !!document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], .menu, .always-menu');

let workedIn: Pane = "main";
// Which pane has the keys, said on the page for the styles to show it (styles.css). Never read back from there.
const mark = () => {
  if (typeof document !== "undefined") document.documentElement.dataset.keys = keyPane();
};
if (typeof window !== "undefined") {
  const note = (e: Event) => {
    workedIn = paneOf(e.target) ?? workedIn;
    mark();
    // A press moves the focus after this, and may move it to nothing at all.
    if (e.type === "pointerdown") setTimeout(mark);
  };
  window.addEventListener("pointerdown", note, true);
  window.addEventListener("focusin", note, true);
  window.addEventListener("focusout", () => setTimeout(mark), true);
  // An Escape that had something else to do is no answer to a request, and nor is one pressed after it: a second press may
  // already be on its way. Anything else done since, and the next one is meant.
  window.addEventListener("pointerdown", () => (escaped = false), true);
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape") escaped = false;
      // Something is over the page: the press is its. Asked on the way down, before anything has closed.
      else if (somethingOver()) escaped = true;
    },
    true,
  );
  // Or something answered it on the way (a recalled prompt taken back, a thread left), and said so.
  window.addEventListener("keydown", (e) => e.key === "Escape" && e.defaultPrevented && (escaped = true));
}

let escaped = false;
/** Escape was last used for something else: see the listeners above. */
export const escapeSpent = () => escaped;

/**
 * The keys go to that pane: its box, or the request standing where the box was. The request itself takes them, never one of
 * its buttons, so a plain Enter allows nothing.
 */
export function focusPane(pane: Pane) {
  // By the panes' own classes too: a diagram in a message can name a data-pane of its own.
  const at = document.querySelector<HTMLElement>(pane === "side" ? ".thread-pane[data-pane=side]" : ".chat-pane[data-pane=main]");
  const box = at?.querySelector<HTMLElement>(".composer-box textarea");
  const card = box ? null : at?.querySelector<HTMLElement>(".question-dock-wrap > .permission");
  if (card) card.tabIndex = -1;
  (box ?? card)?.focus({ preventScroll: true });
}

/** Another chat came on screen: until the user goes into a thread beside it, the keys are its own. */
export function keysToMain() {
  workedIn = "main";
  mark();
}

// What is on screen, as told by what draws it. Never read from the page: a diagram in a message names its own classes, and
// could pass for a full-width panel.
let sides = 0;
let covers = 0;

/** A thread is drawn beside the chat while this component is. */
export function useSidePaneUp() {
  useLayoutEffect(() => {
    sides++;
    mark();
    return () => {
      sides--;
      mark();
    };
  }, []);
}

/** The side panel is over the chat column (full width) while `on`. */
export function useChatCovered(on: boolean) {
  useLayoutEffect(() => {
    if (!on) return;
    covers++;
    mark();
    return () => {
      covers--;
      mark();
    };
  }, [on]);
}

/**
 * The pane a window-wide key, command or drop is for: where the focus is, else the one last worked in. With the side panel
 * at full width the chat column is out of sight, so nothing reaches it.
 */
export function keyPane(): Pane {
  if (covers > 0) return "side";
  const focused = paneOf(document.activeElement);
  if (focused) return focused;
  return workedIn === "side" && sides === 0 ? "main" : workedIn;
}

/** The pane under a point of the window (a dropped file), else the key pane. */
export const paneAt = (x: number, y: number): Pane => paneOf(document.elementFromPoint?.(x, y) ?? null) ?? keyPane();

/** Whether the keyboard is in this component: asked when a key arrives, so it needs no re-render as the focus moves. */
export function useInKeyPane(): () => boolean {
  const pane = useContext(PaneContext);
  return useCallback(() => keyPane() === pane, [pane]);
}
