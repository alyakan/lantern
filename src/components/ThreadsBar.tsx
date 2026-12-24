import { useEffect, useId, useState } from "react";
import { useChatState } from "../lib/canvasContext";
import { threadDot, askCardsOf, mergeAskOf, threadsWords, visibleProposals, type ThreadGroup, type ThreadsView } from "../lib/threads";
import { FOLD_MS, useSuggestionShelf, type SuggestionShelf } from "../lib/useSuggestionShelf";
import type { AgentTodo } from "../types";
import { AgentText } from "./AgentText";
import { MergeCard } from "./MergeCard";
import { NewAgent } from "./NewAgent";
import { ApprovalsSwitch } from "./ApprovalsSwitch";
import { ReviewMenu } from "./ReviewMenu";
import { ThreadAccount } from "./ThreadsPane";
import { AgentPlanSheet } from "./AgentPlanSheet";
import { ThreadAsks } from "./ThreadAsks";
import { ThreadSpace } from "./ThreadSpace";

interface Props {
  /** The chat on screen. */
  slot: string;
  /** Its threads, grouped; null when it has none open. */
  view: ThreadsView | null;
  /** The chat it was started from, when it is a thread. */
  parent: { slot: string; title: string } | null;
  /** Whether it can start threads (a chat on Claude Code in the Chat workflow, not a thread). */
  canStart: boolean;
  /** Goes to a chat: a thread from the list, or back to the chat a thread came from. */
  onOpen: (slot: string) => void;
  /** The New thread form, opened from here or from the New Thread action. */
  newOpen: boolean;
  onNewOpen: (open: boolean) => void;
  /** Marks a thread resolved (it folds away under Resolved), or reopens it. */
  onResolve: (slot: string, resolved: boolean) => void;
  /** Has a thread that couldn't move to its coordinator's Claude account try again. */
  onRetryAccount?: (slot: string) => void;
  /**
   * On a project's coordinator, whose threads live in the side pane's Threads tab: the line brings that tab up instead of
   * opening upward, and the merges are on the threads' cards there.
   */
  onShowPane?: () => void;
  /** A card's Answer: docks the thread's question where the box is. */
  onAnswer?: (slot: string) => void;
  /** The thread open in the panel beside the chat: what it asks is asked there, not a second time here. */
  openSlot?: string | null;
  /** The chat's checklist: it sits on the line's row, so the box has it only when there is no line. */
  todos?: AgentTodo[];
}

/**
 * What sits over a chat's box about its threads, one job each: a card for what needs the user (a question, a merge, a thread
 * that stopped on an error, stacked when several wait), and one quiet line ("◌ 4 working · 7 threads ›") that opens the
 * threads, in the side pane on a coordinator and upward over the box elsewhere. A thread has the way back to the chat that
 * started it instead. With nothing to say, nothing sits there.
 */
export function ThreadsBar({ slot, view, parent, canStart, onOpen, newOpen, onNewOpen, onResolve, onRetryAccount, onShowPane, onAnswer, openSlot, todos = [] }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [resolvedOpen, setResolvedOpen] = useState(false);
  const lead = parent?.slot ?? slot;
  const leadState = useChatState(lead);
  const proposals = visibleProposals(leadState?.proposals ?? [], parent ? slot : null);
  // Its rows outlive the list they come from (to say Started, and to fold away), so they are kept here, above every shape
  // the bar takes: the first thread must not start them over.
  const shelf = useSuggestionShelf(lead, parent ? [] : (leadState?.suggestions ?? []));
  const suggested = shelf.rows.length > 0 ? <Suggested key="suggested" shelf={shelf} /> : null;
  const shown = { open: newOpen, setOpen: onNewOpen };
  const answer = onAnswer ?? (() => {});
  // A merge still to answer is a card; one answered (merged, "not yet") stays a quiet line with its own button.
  const settled = proposals.filter((p) => p.status !== "open");
  const cards = askCardsOf(view, proposals.filter((p) => p.status === "open")).filter((c) => c.slot !== openSlot || c.kind === "merge");

  if (parent) {
    const own = proposals.filter((p) => p.status === "open").map((p) => mergeAskOf(p));
    return (
      <div className="threads">
        <ThreadAsks cards={own} proposals={proposals} onAnswer={answer} onOpen={onOpen} />
        {settled.length > 0 && <Merges proposals={settled} />}
        <button type="button" className="threads-back" aria-label={`Back to ${parent.title}`} onClick={() => onOpen(parent.slot)}>
          <svg className="threads-back-mark" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M6.5 2 3.5 5 6.5 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="threads-back-text">from {parent.title}</span>
        </button>
      </div>
    );
  }

  if (!view)
    return (canStart && newOpen) || suggested ? (
      <section className="threads" ref={shelf.root}>
        {suggested}
        {canStart && newOpen && (
          <div className="threads-tools">
            <NewAgent main={slot} shown={shown} />
          </div>
        )}
      </section>
    ) : null;

  const control = threadsWords(view.counts, cards.length);
  if (onShowPane)
    return (
      <section className="threads" ref={shelf.root}>
        <ThreadAsks cards={cards} proposals={proposals} onAnswer={answer} onOpen={onOpen} />
        {settled.length > 0 && <Merges proposals={settled} />}
        {suggested}
        <div className="threads-tools">
          <button type="button" className="threads-handle" aria-label={`Threads, ${control.said}. Show them in the side pane`} onClick={onShowPane}>
            <ThreadsWords control={control} />
            <svg className="threads-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M3.5 2 6.5 5 3.5 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <AgentPlanSheet todos={todos} />
        </div>
      </section>
    );
  return (
    <section className={`threads${open ? " open" : ""}`} ref={shelf.root}>
      <ThreadAsks cards={cards} proposals={proposals} onAnswer={answer} onOpen={onOpen} />
      {settled.length > 0 && <Merges proposals={settled} />}
      {suggested}
      <div id={id} className="threads-details" role="region" aria-label="Threads" aria-hidden={!open} inert={!open}>
        <div className="threads-card">
          {view.groups.map((g) =>
            g.key === "resolved" ? (
              <div key={g.key} className="threads-group resolved">
                <button type="button" className="threads-group-title threads-fold" aria-expanded={resolvedOpen} onClick={() => setResolvedOpen((v) => !v)}>
                  <svg className={`threads-fold-mark${resolvedOpen ? " open" : ""}`} width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
                    <path d="M2.5 1.5 5.5 4 2.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {g.title}
                  <span className="threads-group-count">{g.rows.length}</span>
                </button>
                {resolvedOpen && <Rows group={g} onOpen={onOpen} onResolve={onResolve} onRetryAccount={onRetryAccount} />}
              </div>
            ) : (
              <div key={g.key} className={`threads-group ${g.key}`}>
                <h3 className="threads-group-title">
                  {g.title}
                  <span className="threads-group-count">{g.rows.length}</span>
                </h3>
                <Rows group={g} onOpen={onOpen} onResolve={onResolve} onRetryAccount={onRetryAccount} />
              </div>
            ),
          )}
        </div>
      </div>
      <div className="threads-tools">
        <button
          type="button"
          className="threads-handle"
          aria-label={`Threads, ${control.said}`}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open) {
              setOpen(false);
              e.stopPropagation();
            }
          }}
        >
          <ThreadsWords control={control} />
          <svg className="threads-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 6.5 5 3.5 8 6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {(open || newOpen) && (
          <>
            {open && <ReviewMenu main={slot} />}
            {open && <ApprovalsSwitch main={slot} />}
            {!newOpen && (
              <button type="button" className="threads-new" onClick={() => onNewOpen(true)}>
                + New thread
              </button>
            )}
            <NewAgent main={slot} shown={shown} />
          </>
        )}
        <AgentPlanSheet todos={todos} />
      </div>
    </section>
  );
}

/** A group's threads: each opens its chat, and is marked resolved (or reopened) with the button at its end. */
function Rows({ group, onOpen, onResolve, onRetryAccount }: { group: ThreadGroup; onOpen: (slot: string) => void; onResolve: (slot: string, resolved: boolean) => void; onRetryAccount?: (slot: string) => void }) {
  return (
    <ul>
      {group.rows.map((r) => (
        <li key={r.slot} className="threads-row-wrap">
          <button type="button" className="threads-row" onClick={() => onOpen(r.slot)}>
            <span className={threadDot(r, group.key)} aria-hidden />
            <span className="threads-row-text">
              <span className="threads-row-head">
                <span className="threads-row-name">{r.name}</span>
                <span className="threads-row-label">{r.resolved ? "Resolved" : r.label}</span>
              </span>
              {r.line && <span className="threads-row-line">{r.line}</span>}
            </span>
          </button>
          {(r.resolved || r.status !== "working") && (
            <button type="button" className="threads-resolve" title={r.resolved ? "Put it back with the other threads" : "Done with it: fold it away under Resolved"} onClick={() => onResolve(r.slot, !r.resolved)}>
              {r.resolved ? "Reopen" : "Resolve"}
            </button>
          )}
          <ThreadAccount row={r} onRetry={onRetryAccount} />
          <ThreadSpace row={r} />
        </li>
      ))}
    </ul>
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

function Merges({ proposals }: { proposals: Parameters<typeof MergeCard>[0]["proposal"][] }) {
  return (
    <div className="threads-merges">
      {proposals.map((p) => (
        <MergeCard key={`${p.worker}-${p.at ?? p.branch}`} proposal={p} />
      ))}
    </div>
  );
}

/** The line's words, led by a small ring that turns while a thread works: "◌ 4 working · 2 need you · 7 threads". */
function ThreadsWords({ control }: { control: ReturnType<typeof threadsWords> }) {
  return (
    <>
      <span className={`threads-spin${control.busy ? " busy" : ""}`} aria-hidden="true" />
      <span className="threads-words" aria-hidden="true">
        {control.parts.map((p, i) => (
          <span key={i}>
            {i > 0 && " · "}
            <span className={p.needs ? "threads-needs" : undefined}>{p.text}</span>
          </span>
        ))}
      </span>
    </>
  );
}
