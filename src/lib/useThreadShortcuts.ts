import { useAction } from "./actions";
import { threadForShortcut } from "./story";

/**
 * ⌃⌘0 opens a coordinator and ⌃⌘1 to ⌃⌘6 its threads, in the order its threads line shows them: from the coordinator or from any
 * of its threads. `coordinator` is null on a chat that has no threads (the shortcuts then do nothing and stay out of the palette).
 * `beside` is the thread open next to the chat: ⌃⌘0 then goes back to the coordinator, which is already on screen.
 */
export function useThreadShortcuts(coordinator: string | null, threads: string[], active: string, open: (slot: string) => void, beside: string | null = null): void {
  const go = (n: number) => {
    const to = coordinator ? threadForShortcut(n, coordinator, threads) : null;
    if (to && (to !== active || (n === 0 && beside))) open(to);
  };
  const can = (n: number) => !!coordinator && !!threadForShortcut(n, coordinator, threads) && threadForShortcut(n, coordinator, threads) !== active;
  useAction("go-coordinator", () => go(0), can(0) || (!!beside && coordinator === active));
  useAction("go-thread-1", () => go(1), can(1));
  useAction("go-thread-2", () => go(2), can(2));
  useAction("go-thread-3", () => go(3), can(3));
  useAction("go-thread-4", () => go(4), can(4));
  useAction("go-thread-5", () => go(5), can(5));
  useAction("go-thread-6", () => go(6), can(6));
}
