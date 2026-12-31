import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { useDismiss } from "../lib/useDismiss";

export interface AgentMenuItem {
  key: string;
  label: string;
  /** One line under the label saying what it does (or why it can't now). */
  hint?: string;
  /** Its tooltip. */
  title?: string;
  danger?: boolean;
  disabled?: boolean;
  /** One of a set to choose from, and whether it is the one chosen. */
  checked?: boolean;
  run: () => void;
}

const ITEM = '[role^="menuitem"]:not(:disabled)';

/**
 * The menu of an agent's card or a thread's row (right-click): what the user can do with it without going through the main agent.
 * Opens on its first item; the arrow keys move between items, Enter chooses, Escape or a press elsewhere closes it, and
 * focus goes back to where it was.
 */
export function AgentMenu({ name, items, x, y, onDismiss, fit }: { name: string; items: AgentMenuItem[]; x: number; y: number; onDismiss: () => void; /** Keep it inside the window: `x` and `y` are the window's own. */ fit?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(true, box, onDismiss);
  useLayoutEffect(() => {
    const el = box.current;
    if (!fit || !el) return;
    el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8))}px`;
  }, [fit, x, y]);
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>(ITEM)?.focus();
    return () => from?.focus?.();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const enabled = [...(box.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])];
    const at = enabled.indexOf(document.activeElement as HTMLElement);
    const n = enabled.length;
    const to = e.key === "ArrowDown" ? (at + 1) % n : e.key === "ArrowUp" ? (at - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (to !== null && n > 0) {
      e.preventDefault();
      enabled[to].focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      onDismiss();
    }
  };

  return (
    <div className="menu agent-menu canvas-overlay" role="menu" aria-label={`${name} actions`} ref={box} style={{ left: x, top: y }} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it) => (
        <button key={it.key} role={it.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={it.checked} className={`menu-row${it.danger ? " danger" : ""}${it.checked ? " current" : ""}`} disabled={it.disabled} title={it.title} onClick={it.run}>
          <span className="menu-row-title">
            {it.label}
            {it.hint && <span className="menu-hint">{it.hint}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}
