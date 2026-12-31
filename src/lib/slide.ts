import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** The card's slide out of the window and back (the same in the stylesheet, `.sidebar-slot`). */
export const SLIDE_MS = 280;

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Something that slides away and back: `mounted` while it is on screen at all (it stays until the slide out is over, and is
 * gone after that), `open` while it is in its place. A change of mind half way turns it round from where it is, since the
 * stylesheet's transition is between the two looks. With reduced motion it simply goes and comes.
 */
export function useSlide(shown: boolean) {
  const [mounted, setMounted] = useState(shown);
  const [open, setOpen] = useState(shown);
  const node = useRef<HTMLDivElement>(null);
  if (shown && !mounted) setMounted(true);
  useLayoutEffect(() => {
    if (!shown || !mounted || open) return;
    // Reading the layout makes the browser work out the away look first, so coming back is a change it animates.
    node.current?.getBoundingClientRect();
    setOpen(true);
  }, [shown, mounted, open]);
  useEffect(() => {
    if (shown) return;
    setOpen(false);
    if (reducedMotion()) return setMounted(false);
    const timer = setTimeout(() => setMounted(false), SLIDE_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  return { mounted, open: open && shown, ref: node };
}
