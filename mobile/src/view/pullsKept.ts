/**
 * Each chat's last Pull requests list and when it came, while the app runs: the pane opens on it at once and asks again, rather
 * than starting from nothing. Never kept on the phone: a Mac numbers its chats afresh when it restarts, so a kept one could land
 * on another chat (see panelChoice).
 */
import type { RemotePulls } from "../protocol/generated/RemotePulls";

export type KeptPulls = { data: RemotePulls; at: number };

const kept = new Map<string, KeptPulls>();

export const keptPulls = (slot: string): KeptPulls | null => kept.get(slot) ?? null;

export function keepPulls(slot: string, got: KeptPulls) {
  kept.set(slot, got);
}

/** For tests, and a phone unpaired from its Mac. */
export function forgetKeptPulls() {
  kept.clear();
}

/** "just now", "4 min ago", "2 h ago". */
export function agoShort(at: number, now: number): string {
  const m = Math.floor((now - at) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}
