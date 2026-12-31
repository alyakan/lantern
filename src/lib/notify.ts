import { api } from "../api";
import type { Attention } from "./attention";
import type { Banner } from "./banner";
import { loadNotifyPrefs, shouldNotify } from "./notifyPrefs";

/**
 * Posts a macOS notification (macOS asked the user for permission at the first launch). Nothing is posted when Settings has this
 * kind of event off, or notifications are paused. `picture`: the waiting card whose first picture goes with it. `buttons`: its
 * Allow and Deny, or only Deny. Returns this posting's token, which a click or a button on it comes back with (see api.onBannerAction).
 * Does nothing outside the app (tests, mock).
 */
export function notify(banner: Banner, kind: Attention["kind"] | "reminder", { picture, buttons = null }: { picture?: { slot: string; requestId: string }; buttons?: "decide" | "deny" | null } = {}): string | null {
  // A to-do's reminder is the user's own: only notifications being off or paused holds it back, not a kind of chat event.
  const prefs = loadNotifyPrefs();
  if (kind === "reminder" ? !prefs.on || Date.now() < prefs.pausedUntil : !shouldNotify(prefs, kind)) return null;
  const token = crypto.randomUUID();
  // No app to post it (tests, the mock): nothing to say.
  api.bannerPost({ ...banner, token, buttons }, picture).catch(() => {});
  return token;
}

/** Takes notifications down that no longer have anything to say. */
export function unnotify(ids: string[]) {
  api.bannerClear(ids).catch(() => {});
}
