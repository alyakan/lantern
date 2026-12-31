import type { PointerEvent, Ref } from "react";
import { ACTIONS, shortcutLabel } from "../lib/actions";
import { SidebarIcon } from "./icons";

/** shown: the card is beside the chat. hidden: it is away. peek: it is away, and over the chat while the pointer is on it. */
export type SidebarState = "shown" | "hidden" | "peek";

const shortcut = (() => {
  const def = ACTIONS.find((a) => a.id === "toggle-sidebar");
  const label = def && shortcutLabel(def);
  return label ? ` (${label})` : "";
})();

const LABEL: Record<SidebarState, string> = { shown: "Hide sidebar", hidden: "Show sidebar", peek: "Keep sidebar open" };

/**
 * The sidebar's one button. It is drawn by the window, not by the card or the title bar, so it never moves: over the card's
 * head while the card shows, in the same place on the title bar while it is away, and a second press undoes the first.
 * It is a bare icon either way: the card itself says whether it is there. While the card is away, resting the pointer on it slides the card in
 * over the chat, and it is badged with how many chats and agents need you.
 */
export function SidebarToggle({ state, needs, onToggle, onPointerOver, onPointerLeave, ref }: { state: SidebarState; needs: number; onToggle: () => void; onPointerOver?: () => void; onPointerLeave?: (e: PointerEvent<HTMLButtonElement>) => void; ref?: Ref<HTMLButtonElement> }) {
  const away = state !== "shown";
  const badge = away && needs > 0 ? needs : 0;
  const label = badge ? `${LABEL[state]}, ${badge} ${badge === 1 ? "chat needs" : "chats need"} you` : LABEL[state];
  return (
    <button ref={ref} className="icon sidebar-toggle" aria-label={label} aria-expanded={state === "shown"} title={`${LABEL[state]}${shortcut}`} onClick={onToggle} onPointerEnter={(e) => !e.buttons && onPointerOver?.()} onPointerMove={(e) => !e.buttons && onPointerOver?.()} onPointerLeave={onPointerLeave}>
      <SidebarIcon />
      {badge > 0 && (
        <span className="sidebar-toggle-badge" aria-hidden>
          {badge}
        </span>
      )}
    </button>
  );
}
