import { useEffect, useState } from "react";
import { FOLD_MS, useSuggestionShelf, type SuggestionShelf } from "../lib/useSuggestionShelf";
import type { ThreadSuggestion } from "../types";
import { AgentText } from "./AgentText";

/** The threads chat `lead` suggested, as a card of its conversation. Its rows outlive the list (to say Started, and to fold away). */
export function SuggestedThreads({ lead, suggestions, alone = false }: { lead: string; suggestions: ThreadSuggestion[]; /** With no threads strip round it: it is the strip. */ alone?: boolean }) {
  const shelf = useSuggestionShelf(lead, suggestions);
  if (!shelf.rows.length) return null;
  return (
    <div className={`suggested-threads${alone ? " threads" : ""}`} ref={shelf.root}>
      <Suggested shelf={shelf} />
    </div>
  );
}

/**
 * The threads the chat suggested (suggest_thread), each with why and Start and Dismiss: nothing runs until the user starts
 * one, and then it runs with the chat's brief, in its own worktree. A started row says so and folds away toward the threads
 * line under it; the card goes with its last row.
 */
function Suggested({ shelf }: { shelf: SuggestionShelf }) {
  const { rows, problem, busy, act, cardArrived } = shelf;
  const going = rows.every((r) => r.phase === "leaving");
  // The last reason, kept so its line can fold away after it is cleared.
  const [said, setSaid] = useState(problem);
  if (problem && problem !== said) setSaid(problem);
  // Out once it has folded: with Reduce Motion a folded line keeps its height, and would stay as a blank one.
  useEffect(() => {
    if (problem || !said) return;
    const done = window.setTimeout(() => setSaid(null), FOLD_MS);
    return () => window.clearTimeout(done);
  }, [problem, said]);
  return (
    <div className={`sugg-card sugg-fold${cardArrived ? " entering" : ""}${going ? " leaving" : ""}${going && rows.some((r) => r.choice === "start") ? " to-line" : ""}`}>
      <div>
        <section className="threads-suggested" aria-label="Suggested threads">
          <h3 className="threads-suggested-title">
            <span className="threads-suggested-eyebrow">Suggested</span>
            <span className="threads-suggested-lede">Start the ones you want; nothing runs until you do.</span>
          </h3>
          <ul>
            {rows.map(({ suggestion: s, phase, choice, arrived }) => {
              const starting = choice === "start" && phase === "pressed";
              const started = choice === "start" && (phase === "started" || phase === "leaving");
              const off = busy || phase !== "resting" || undefined;
              return (
                <li key={s.id} data-suggestion={s.id} data-going={phase === "leaving" || undefined} className={`sugg-fold${arrived ? " entering" : ""}${!going && phase === "leaving" ? " leaving" : ""}`}>
                  <div>
                    <div className={`threads-suggestion${choice === "dismiss" ? " pressed" : ""}`}>
                      <span className="threads-suggestion-text">
                        <span className="threads-suggestion-name">{s.name}</span>
                        <span className="threads-suggestion-why">
                          <AgentText>{s.why}</AgentText>
                        </span>
                      </span>
                      {/* One button from Start to Started, so the keyboard stays on it. */}
                      <button type="button" data-start className={`threads-suggestion-start${starting ? " taken" : ""}${started ? " done" : ""}`} aria-disabled={off} onClick={() => act(s.id, "start")}>
                        {starting ? (
                          "Starting…"
                        ) : started ? (
                          <>
                            <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden="true">
                              <path d="M1.5 5.5 4.5 8.5 10.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                            Started
                          </>
                        ) : (
                          <>
                            Start
                            <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden="true">
                              <path d="M1 5h9.5M6.5 1l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </>
                        )}
                      </button>
                      <button type="button" className={`threads-suggestion-dismiss${starting || started ? " away" : ""}`} aria-disabled={off} aria-label={`Dismiss ${s.name}`} onClick={() => act(s.id, "dismiss")}>
                        Dismiss
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {/* Folds in and out as the rows do: a line that just appeared would move the chat by itself. */}
          {said && (
            <div className={`sugg-fold entering${problem ? "" : " leaving"}`}>
              <div>
                <p className="threads-suggested-problem" role={problem ? "alert" : undefined} aria-hidden={!problem || undefined}>
                  {said}
                </p>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
