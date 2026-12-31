import { api } from "../api";
import type { Attention } from "./attention";
import type { Banner } from "./banner";
import { loadNotifyPrefs, shouldNotify } from "./notifyPrefs";

/**
 * Posts a macOS notification (macOS asks the user for permission the first time). Nothing is posted when Settings has this
 * kind of event off, or notifications are paused. `picture`: the waiting card whose first picture goes with it.
 * Does nothing outside the app (tests, mock).
 */
export async function notify(banner: Banner, kind: Attention["kind"] | "reminder", picture?: { slot: string; requestId: string }) {
  // A to-do's reminder is the user's own: only notifications being off or paused holds it back, not a kind of chat event.
  const prefs = loadNotifyPrefs();
  if (kind === "reminder" ? !prefs.on || Date.now() < prefs.pausedUntil : !shouldNotify(prefs, kind)) return;
  try {
    await api.bannerPost(banner, picture);
  } catch {
    // no app to post it (tests, the mock)
  }
}

/** Takes notifications down that no longer have anything to say. */
export async function unnotify(ids: string[]) {
  try {
    await api.bannerClear(ids);
  } catch {
    // as above
  }
}
