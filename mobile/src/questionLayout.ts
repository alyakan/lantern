/**
 * How Claude's answers to pick from are drawn, on this phone only (the Keychain): as tiles two across (the default, Saffron &
 * Ink's), or as rows. A question with more than four answers, or long ones, is rows whatever this says. Like the Work badge
 * (workBadge.ts) it is kept outside React and read with a hook.
 */
import { useSyncExternalStore } from "react";
import * as SecureStore from "expo-secure-store";

export type QuestionLayout = "tiles" | "rows";

const KEY = "lantern.question-layout";
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

let layout: QuestionLayout = "tiles";
/** Whether a question opens with Claude's pick (its "(Recommended)" answer) already picked: off unless turned on. */
const PICK_KEY = "lantern.question-preselect";
let preselect = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

function ensureLoaded(): Promise<void> {
  loading ??= (async () => {
    try {
      const saved = await SecureStore.getItemAsync(KEY, OPTIONS);
      if (saved === "tiles" || saved === "rows") layout = saved;
      preselect = (await SecureStore.getItemAsync(PICK_KEY, OPTIONS)) === "on";
    } catch {
      // Unreadable: tiles.
    }
    emit();
  })();
  return loading;
}

export function useQuestionLayout(): QuestionLayout {
  void ensureLoaded();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => layout,
  );
}

export function setQuestionLayout(next: QuestionLayout) {
  // What was chosen stands over what is read later.
  loading ??= Promise.resolve();
  layout = next;
  emit();
  void SecureStore.setItemAsync(KEY, next, OPTIONS).catch(() => {});
}

export function usePreselectPick(): boolean {
  void ensureLoaded();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => preselect,
  );
}

export function setPreselectPick(on: boolean) {
  loading ??= Promise.resolve();
  preselect = on;
  emit();
  void SecureStore.setItemAsync(PICK_KEY, on ? "on" : "off", OPTIONS).catch(() => {});
}

/** For tests: back to a layout (and Claude's pick not pre-selected), as if it had been read (nothing read from the store afterwards). */
export function resetQuestionLayout(to: QuestionLayout = "tiles", pick = false) {
  layout = to;
  preselect = pick;
  loading = Promise.resolve();
}

/** Short enough to sit in a tile: four answers or fewer, each a few words, with a line under it at most. */
export function fitsTiles(options: { label: string; description: string }[]): boolean {
  return options.length > 0 && options.length <= 4 && options.every((o) => o.label.replace(/\s*\(recommended\)\s*$/i, "").length <= 24 && o.description.length <= 60);
}
