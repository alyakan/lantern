import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import type { ThreadSuggestion } from "../types";
import { announce, announcer } from "./announce";
import { answered, fold, lapse, listed, press, refused, remove, shelfOf, type Choice, type Shelf } from "./suggestionShelf";

/** How long "Started" is up before the row folds away. */
const TICK_MS = 700;
/** How long the fold takes (`.sugg-fold` in styles.css), and a moment more. */
export const FOLD_MS = 320;
/** How long a refused row waits for the list to have it again. */
const LAPSE_MS = 4000;

/**
 * The suggested threads of chat `lead` as rows to draw: what became of each press, and the rows on their way out. Start and
 * Dismiss go through `act`. `root` goes on an element round the rows that outlives them, to keep the keyboard among them.
 */
export function useSuggestionShelf(lead: string, suggestions: ThreadSuggestion[]) {
  const [state, setState] = useState<{ lead: string; shelf: Shelf; problem: string | null }>(() => ({ lead, shelf: shelfOf(suggestions), problem: null }));
  // Another chat's: what it has is just there, with nothing leaving or arriving.
  const stale = state.lead !== lead;
  if (stale) setState({ lead, shelf: shelfOf(suggestions), problem: null });
  const shelf = stale ? shelfOf(suggestions) : state.shelf;

  const source = useRef(suggestions);
  source.current = suggestions;
  const asking = useRef(false);
  const timers = useRef(new Map<string, number>());
  const root = useRef<HTMLElement | null>(null);

  const update = useCallback((of: string, to: (s: Shelf) => Shelf, problem?: string | null) => setState((st) => (st.lead === of ? { lead: of, shelf: to(st.shelf), problem: problem === undefined ? st.problem : problem } : st)), []);

  // Before the frame is drawn, so no frame shows the list the rows haven't heard of.
  const key = suggestions.map((s) => `${s.id}\u0000${s.name}\u0000${s.why}`).join("\u0001");
  useLayoutEffect(() => update(lead, (s) => listed(s, source.current)), [key, lead, update]);

  // A tick folds, and a folded row goes: on a timer, since an animation's end never comes where nothing is painted.
  useEffect(() => {
    const due = new Set<string>();
    for (const row of shelf.rows) {
      if (row.phase !== "started" && row.phase !== "leaving") continue;
      const { id } = row.suggestion;
      const name = `${lead}:${id}:${row.phase}`;
      due.add(name);
      if (timers.current.has(name)) continue;
      const step = row.phase === "started" ? fold : remove;
      timers.current.set(name, window.setTimeout(() => update(lead, (s) => step(s, id)), row.phase === "started" ? TICK_MS : FOLD_MS));
    }
    for (const [name, timer] of timers.current)
      if (!due.has(name) && !name.endsWith(":lapse")) {
        window.clearTimeout(timer);
        timers.current.delete(name);
      }
  });
  useEffect(() => {
    announcer();
    const running = timers.current;
    return () => {
      running.forEach((t) => window.clearTimeout(t));
      running.clear();
    };
  }, []);

  // A row on its way out hands the keyboard on: to the next row, or the threads line, or the message box.
  useLayoutEffect(() => {
    const on = document.activeElement;
    if (!on || !root.current?.contains(on) || !on.closest("[data-going]")) return;
    const next = root.current.querySelector<HTMLElement>("[data-suggestion]:not([data-going]) [data-start]");
    (next ?? document.querySelector<HTMLElement>(".threads-handle") ?? document.querySelector<HTMLElement>(".composer-box textarea"))?.focus({ preventScroll: true });
  });

  const act = (id: string, choice: Choice) => {
    if (asking.current || shelf.rows.find((r) => r.suggestion.id === id)?.phase !== "resting") return;
    asking.current = true;
    update(lead, (s) => press(s, id, choice), null);
    const run = choice === "start" ? api.startSuggested(lead, id) : api.dismissSuggested(lead, id);
    run.then(
      () => {
        asking.current = false;
        update(lead, (s) => answered(s, id));
        announce(choice === "start" ? "Started" : "Dismissed");
      },
      (e) => {
        asking.current = false;
        update(lead, (s) => refused(s, id), typeof e === "string" ? e : e instanceof Error ? e.message : "That didn't work.");
        timers.current.set(`${lead}:${id}:lapse`, window.setTimeout(() => update(lead, (s) => lapse(s, id, source.current)), LAPSE_MS));
      },
    );
  };

  return {
    rows: shelf.rows,
    cardArrived: shelf.cardArrived,
    problem: stale ? null : state.problem,
    busy: shelf.rows.some((r) => r.phase === "pressed"),
    act,
    root: useCallback((el: HTMLElement | null) => void (root.current = el), []),
  };
}

export type SuggestionShelf = ReturnType<typeof useSuggestionShelf>;
