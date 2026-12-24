import type { ThreadSuggestion } from "../types";

/**
 * The rows of the suggested threads as they are drawn, which is not always the Mac's list: the list drops a suggestion
 * before it has replied to Start, and at once when it is answered somewhere else, and a row has to be there to say what
 * became of it and to leave. A row rests, is pressed (the Mac is asked), started (it said yes: the tick), then leaving
 * (folding away). `suggestions` are kept in the order they were first drawn, so a refused one comes back where it was.
 */
export type Choice = "start" | "dismiss";
export type Phase = "resting" | "pressed" | "started" | "leaving";

export interface ShelfRow {
  suggestion: ThreadSuggestion;
  phase: Phase;
  choice: Choice | null;
  /** It joined a card that was already there, so it comes in by itself. */
  arrived: boolean;
}

export interface Shelf {
  rows: ShelfRow[];
  /** Answered here: not drawn again while the list still carries them. */
  gone: string[];
  /** The card itself came after what is on screen did, so it comes in rather than just being there. */
  cardArrived: boolean;
  /** What the Mac said to the last Start or Dismiss it refused. It goes with that row, or at the next press. */
  refusal: { id: string; why: string } | null;
}

const resting = (suggestion: ThreadSuggestion, arrived = false): ShelfRow => ({ suggestion, phase: "resting", choice: null, arrived });

export const shelfOf = (suggestions: ThreadSuggestion[]): Shelf => ({ rows: suggestions.map((s) => resting(s)), gone: [], cardArrived: false, refusal: null });

/** A refusal whose row has left, or is leaving, is gone with it. */
const settle = (shelf: Shelf): Shelf => (shelf.refusal && !shelf.rows.some((r) => r.suggestion.id === shelf.refusal!.id && r.phase !== "leaving") ? { ...shelf, refusal: null } : shelf);

/** The Mac's list changed. */
export function listed(shelf: Shelf, suggestions: ThreadSuggestion[]): Shelf {
  const now = new Map(suggestions.map((s) => [s.id, s]));
  // An id the list has dropped is forgotten: the Mac numbers from 1 again when it restarts.
  const gone = shelf.gone.filter((id) => now.has(id));
  const rows = shelf.rows.map((row): ShelfRow => {
    const s = now.get(row.suggestion.id);
    if (gone.includes(row.suggestion.id)) return row;
    if (s) return row.phase === "leaving" ? { ...row, suggestion: s, phase: "resting", choice: null } : { ...row, suggestion: s };
    // Pressed or started here, it stays until the reply and its exit; dropped by anyone else, it leaves.
    return row.phase === "resting" ? { ...row, phase: "leaving" } : row;
  });
  const drawn = new Set(rows.map((r) => r.suggestion.id));
  const fresh = suggestions.filter((s) => !drawn.has(s.id) && !gone.includes(s.id));
  const joins = rows.length > 0;
  return settle({ ...shelf, rows: [...rows, ...fresh.map((s) => resting(s, joins))], gone, cardArrived: joins ? shelf.cardArrived : fresh.length > 0 });
}

const change = (shelf: Shelf, id: string, from: Phase, to: Partial<ShelfRow>): Shelf =>
  settle({ ...shelf, rows: shelf.rows.map((r) => (r.suggestion.id === id && r.phase === from ? { ...r, ...to } : r)) });

export function press(shelf: Shelf, id: string, choice: Choice): Shelf {
  return shelf.rows.some((r) => r.phase === "pressed") ? shelf : change({ ...shelf, refusal: null }, id, "resting", { phase: "pressed", choice });
}

/** The Mac said yes: a start shows its tick, a dismissal just goes. */
export function answered(shelf: Shelf, id: string): Shelf {
  const row = shelf.rows.find((r) => r.suggestion.id === id);
  const next = change(shelf, id, "pressed", { phase: row?.choice === "start" ? "started" : "leaving" });
  return { ...next, gone: [...next.gone, id] };
}

/** The Mac said no, and why: the row is as it was. */
export function refused(shelf: Shelf, id: string, why: string): Shelf {
  if (!shelf.rows.some((r) => r.suggestion.id === id && r.phase === "pressed")) return shelf;
  return change({ ...shelf, refusal: { id, why } }, id, "pressed", { phase: "resting", choice: null });
}

/** A refused row the list still hasn't got back after a while is really gone. */
export function lapse(shelf: Shelf, id: string, suggestions: ThreadSuggestion[]): Shelf {
  return suggestions.some((s) => s.id === id) ? shelf : change(shelf, id, "resting", { phase: "leaving" });
}

/** The tick has been seen. */
export const fold = (shelf: Shelf, id: string): Shelf => change(shelf, id, "started", { phase: "leaving" });

/** It has folded away. */
export function remove(shelf: Shelf, id: string): Shelf {
  const rows = shelf.rows.filter((r) => !(r.suggestion.id === id && r.phase === "leaving"));
  return settle({ ...shelf, rows, cardArrived: rows.length > 0 && shelf.cardArrived });
}
