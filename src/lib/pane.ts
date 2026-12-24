import { createContext, useCallback, useContext } from "react";

/** The two places a live chat is drawn: the chat column, and a thread open in the side panel beside it. */
export type Pane = "main" | "side";
export const PaneContext = createContext<Pane>("main");

// The outermost mark counts: nothing drawn inside a chat (a message, a diagram) can claim to be the other pane.
const paneOf = (at: EventTarget | null): Pane | null => {
  let found: Pane | null = null;
  for (let el = at instanceof Element ? at.closest<HTMLElement>("[data-pane]") : null; el; el = el.parentElement?.closest<HTMLElement>("[data-pane]") ?? null) found = el.dataset.pane as Pane;
  return found;
};

let workedIn: Pane = "main";
if (typeof window !== "undefined") {
  const note = (e: Event) => {
    workedIn = paneOf(e.target) ?? workedIn;
  };
  window.addEventListener("pointerdown", note, true);
  window.addEventListener("focusin", note, true);
}

/** Another chat came on screen: until the user goes into a thread beside it, the keys are its own. */
export function keysToMain() {
  workedIn = "main";
}

/**
 * The pane a window-wide key, command or drop is for: where the focus is, else the one last worked in. With the side panel
 * at full width the chat column is out of sight, so nothing reaches it.
 */
export function keyPane(): Pane {
  if (document.querySelector(".split.wide")) return "side";
  const focused = paneOf(document.activeElement);
  if (focused) return focused;
  return workedIn === "side" && !document.querySelector("[data-pane=side]") ? "main" : workedIn;
}

/** The pane under a point of the window (a dropped file), else the key pane. */
export const paneAt = (x: number, y: number): Pane => paneOf(document.elementFromPoint?.(x, y) ?? null) ?? keyPane();

/** Whether the keyboard is in this component: asked when a key arrives, so it needs no re-render as the focus moves. */
export function useInKeyPane(): () => boolean {
  const pane = useContext(PaneContext);
  return useCallback(() => keyPane() === pane, [pane]);
}
