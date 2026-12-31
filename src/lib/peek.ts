import { useCallback, useEffect, useRef, useState } from "react";

/** How long the pointer rests on the sidebar's button before the hidden sidebar slides in: one passing over doesn't open it. */
export const PEEK_DELAY_MS = 150;
/** The slide, in and out (the same in the stylesheet, `.sidebar-slot.away`). */
export const PEEK_SLIDE_MS = 220;

/** "in": showing, or on its way in; "out": sliding away, still on screen and still the user's; "off": away. */
export type PeekPhase = "off" | "in" | "out";

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The peek of a hidden sidebar (`away`): it slides in over the chat once the pointer has rested on the sidebar's button, and
 * goes again when the pointer leaves it, on Escape, or once something was picked in it. Coming back to it while it goes turns
 * it round where it is. Showing the sidebar for good (`away` false) ends the peek.
 */
export function usePeek(away: boolean) {
  const [phase, setPhase] = useState<PeekPhase>("off");
  const delay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const picked = useRef<{ frame: number; timer?: ReturnType<typeof setTimeout> } | undefined>(undefined);
  // The pointer is on the button; and it was there when the sidebar was put away, so it has to leave before it asks again.
  const over = useRef(false);
  const spent = useRef(false);
  const stopDelay = () => {
    clearTimeout(delay.current);
    delay.current = undefined;
  };
  const stopPick = () => {
    if (!picked.current) return;
    cancelAnimationFrame(picked.current.frame);
    clearTimeout(picked.current.timer);
    picked.current = undefined;
  };

  /** The pointer is back on the card while it slides away. */
  const enter = useCallback(() => setPhase((p) => (p === "out" ? "in" : p)), []);
  /** The pointer is on the button (called on every move too, since WebKit can miss the enter): the delay runs from the first. */
  const hover = useCallback(() => {
    over.current = true;
    if (spent.current) return;
    enter();
    if (delay.current !== undefined) return;
    delay.current = setTimeout(() => {
      delay.current = undefined;
      setPhase("in");
    }, PEEK_DELAY_MS);
  }, []);
  const unhover = useCallback(() => {
    over.current = false;
    spent.current = false;
    stopDelay();
  }, []);

  const close = useCallback(() => {
    stopDelay();
    stopPick();
    setPhase((p) => (p === "in" ? "out" : p));
  }, []);
  /**
   * Something was picked: it goes once the window has drawn what the pick changed. A chat can take longer to draw than the
   * whole slide, and a slide that starts with it is over before anyone sees it.
   */
  const closeAfterPick = useCallback(() => {
    stopPick();
    const pick: { frame: number; timer?: ReturnType<typeof setTimeout> } = { frame: 0 };
    picked.current = pick;
    pick.frame = requestAnimationFrame(() => {
      pick.timer = setTimeout(close, 0);
    });
  }, [close]);

  // The slide out is over: counted from when it started to be drawn, not from what asked for it.
  useEffect(() => {
    if (phase !== "out") return;
    const timer = setTimeout(() => setPhase((p) => (p === "out" ? "off" : p)), reducedMotion() ? 0 : PEEK_SLIDE_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  const first = useRef(true);
  useEffect(() => {
    if (!first.current && away) spent.current = over.current;
    first.current = false;
    stopDelay();
    stopPick();
    setPhase("off");
  }, [away]);
  useEffect(
    () => () => {
      stopDelay();
      stopPick();
    },
    [],
  );

  // Escape closes it.
  useEffect(() => {
    if (phase !== "in") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      spent.current = over.current;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [phase, close]);

  return { phase: away ? phase : "off", hover, unhover, enter, close, closeAfterPick } as const;
}

/** The slide when the sidebar is hidden or shown for good (the same in the stylesheet, `--side-slide`). */
export const SIDE_SLIDE_MS = 280;

/** Whether a sidebar that was hidden (`away`) has finished sliding out. One that starts hidden has. */
export function useSlidOut(away: boolean): boolean {
  const [out, setOut] = useState(away);
  useEffect(() => {
    if (!away) return setOut(false);
    const timer = setTimeout(() => setOut(true), reducedMotion() ? 0 : SIDE_SLIDE_MS);
    return () => clearTimeout(timer);
  }, [away]);
  return away && out;
}
