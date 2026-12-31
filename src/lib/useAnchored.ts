import { useLayoutEffect, useRef } from "react";

/** What a menu opens from, in the window's own coordinates: a button's box, or the point that was pressed. */
export interface Anchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Room kept to the window's edges, and between a menu and what it opened from. */
const MARGIN = 8;
const GAP = 4;

/** Where a menu of `size` goes: under its anchor (over it when there is more room there) or beside it, always inside the window. */
export function placeMenu(anchor: Anchor, size: { width: number; height: number }, view: { width: number; height: number }, side: "below" | "beside"): { left: number; top: number; maxHeight: number } {
  const clamp = (at: number, length: number, room: number) => Math.max(MARGIN, Math.min(at, room - length - MARGIN));
  if (side === "beside") {
    const maxHeight = view.height - 2 * MARGIN;
    // Over the anchor's end by a hair, so the pointer never crosses a gap on its way to the menu.
    return { left: clamp(anchor.right - GAP, size.width, view.width), top: clamp(anchor.top, Math.min(size.height, maxHeight), view.height), maxHeight };
  }
  const left = clamp(anchor.left, size.width, view.width);
  const below = view.height - anchor.bottom - GAP - MARGIN;
  const above = anchor.top - GAP - MARGIN;
  if (size.height <= below || below >= above) return { left, top: anchor.bottom + GAP, maxHeight: below };
  return { left, top: Math.max(MARGIN, anchor.top - GAP - size.height), maxHeight: above };
}

/**
 * Keeps an open menu beside what it opened from and inside the window. The menu is drawn at the end of the page (a portal),
 * so the sidebar's scrolled list never clips it. Put the ref on its element; `deps` are what changes its size.
 */
export function useAnchored(open: boolean, anchor: () => Anchor | null | undefined, side: "below" | "beside" = "below", deps: unknown[] = []) {
  const ref = useRef<HTMLDivElement>(null);
  const from = useRef(anchor);
  from.current = anchor;
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = ref.current;
      const at = from.current();
      if (!el || !at) return;
      const scrolled = el.scrollTop;
      el.style.position = "fixed";
      el.style.right = "auto";
      el.style.maxHeight = "";
      const spot = placeMenu(at, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, side);
      el.style.left = `${spot.left}px`;
      el.style.top = `${spot.top}px`;
      // Only when it has to be cut: a menu with a height of its own keeps it.
      if (el.offsetHeight > spot.maxHeight) el.style.maxHeight = `${Math.max(0, spot.maxHeight)}px`;
      el.scrollTop = scrolled;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, side, ...deps]);
  return ref;
}
