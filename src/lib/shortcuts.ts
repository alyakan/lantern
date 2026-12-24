import { actionIdForKey, useAction } from "./actions";

/**
 * Runs `handler` on ⌘+`key` (with Shift when `shift`; no other modifiers) while `enabled`. The key is an action of the
 * registry (src/lib/actions.ts), so the menu bar, the palette and the keyboard all run the same one. Components use
 * this for the shortcuts of the buttons they own, so a shortcut is off exactly when its button is.
 * `here`: for a component that can be on screen twice, whether this copy is the one the keys are for.
 */
export function useShortcut(key: string, handler: () => void, enabled = true, shift = false, here?: () => boolean) {
  useAction(actionIdForKey(key, shift), handler, enabled, undefined, here);
}
