import type { ReactNode } from "react";
import type { Row } from "./activity";

/** Something of the chat's own that stands in its conversation where it happened, and scrolls away with it: a branch to merge, the suggested threads. */
export interface InlineCard {
  key: string;
  /** When it came (ms), and the chat's last item then. */
  at?: number;
  after?: string;
  node: ReactNode;
}

const holds = (row: Row, id: string): boolean =>
  row.id === id || (row.type === "activity" && row.entries.some((e) => e.id === id)) || (row.type === "hook" && row.rows.some((r) => holds(r, id)));

/**
 * The cards by the row each stands after (-1: before them all): the one it came after, or, when that isn't in the chat any more (it was
 * opened again, or this is the thread's own chat), before the first message sent since. Failing both, it is the latest thing there.
 */
export function placeCards(rows: Row[], cards: InlineCard[]): Map<number, InlineCard[]> {
  const placed = new Map<number, InlineCard[]>();
  for (const card of cards) {
    let at = card.after ? rows.findIndex((row) => holds(row, card.after!)) : -1;
    if (at < 0) {
      const next = rows.findIndex((row) => row.type === "user" && row.at !== undefined && card.at !== undefined && row.at > card.at);
      at = next < 0 ? rows.length - 1 : next - 1;
    }
    placed.set(at, [...(placed.get(at) ?? []), card]);
  }
  return placed;
}

/** Said to a chat's merge card (it bubbles to the chat round it): the user asked for it from elsewhere, so it opens and comes into view. */
export const REVEAL_CARD = "lantern:reveal-card";

/** Brings the card for `worker`'s branch into view in the chat it is in; false when there is none on screen. */
export function revealMerge(worker: string, root: ParentNode = document): boolean {
  const card = root.querySelector(`.chat [data-merge="${CSS.escape(worker)}"]`);
  card?.dispatchEvent(new CustomEvent(REVEAL_CARD, { bubbles: true }));
  return !!card;
}
