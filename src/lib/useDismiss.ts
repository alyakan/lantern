import { useEffect, useRef, type RefObject } from "react";

/** Calls `close` when the user presses outside `box` (and `also`, a part of it drawn elsewhere in the page) or presses Escape, for as long as `open`. */
export function useDismiss(open: boolean, box: RefObject<HTMLElement | null>, close: () => void, also?: RefObject<HTMLElement | null>) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !also?.current?.contains(e.target as Node) && latest.current();
    // The Escape that closes it is used up: nothing behind it (a chat's waiting card) also takes it.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      latest.current();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, box]);
}
