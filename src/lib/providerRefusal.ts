import { isBusy } from "../sessions";
import type { State } from "../store";

/**
 * Why a chat that has a conversation can't change provider now, in words the user reads; null when it can. The Mac says the
 * same to a phone (lib.rs conversation_settings_inner), so neither side ignores a change without saying why.
 * `thread`: the chat is a thread (it stays on the provider it was started on). `threadsMoving`: a coordinator whose threads are
 * still following it to another Claude account.
 */
export function providerRefusal(s: State, thread: boolean, threadsMoving: boolean): string | null {
  if (thread) return "A thread stays on the provider it was started on. Start a new thread to use another one.";
  if (threadsMoving) return "This chat's threads are still moving to its account. Change its provider once they've moved.";
  if (isBusy(s) || s.status !== "idle") return "Wait until this chat has finished before changing its provider.";
  return null;
}
