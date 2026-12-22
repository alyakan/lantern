import { useState } from "react";
import { api } from "../api";
import { elapsed } from "../lib/time";
import { testsHeadline } from "../lib/mergeTests";
import type { ThreadGroup, ThreadRow, ThreadsView } from "../lib/threads";
import type { ThreadSuggestion } from "../types";
import { useMergeApproval } from "./MergeCard";
import { ReadyToMergeHost } from "./ThreadHeader";
import { ApprovalsSwitch } from "./ApprovalsSwitch";
import { ReviewMenu } from "./ReviewMenu";

/**
 * A coordinator's Threads tab, as Claude's projects show threads: grouped Waiting on you, Working, Ready to merge and Idle,
 * each a card with what it needs and the one thing to do about it, and the resolved ones folded at the bottom.
 */
export function ThreadsTab({ lead, view, docked, onOpen, onResolve, onRetryAccount }: { lead: string; view: ThreadsView | null; docked: string | null; onOpen: (slot: string) => void; onResolve: (slot: string, resolved: boolean) => void; onRetryAccount?: (slot: string) => void }) {
  const [resolvedOpen, setResolvedOpen] = useState(false);
  if (!view)
    return (
      <div className="tp-empty">
        <p className="tp-empty-title">No threads yet</p>
        <p>Ask for work in the chat. The coordinator hands each area of it to a thread of its own, and answers quick questions itself.</p>
      </div>
    );
  const now = Date.now();
  const resolved = view.groups.find((g) => g.key === "resolved");
  return (
    <div className="tp">
      {view.groups
        .filter((g) => g.key !== "resolved")
        .map((g) => (
          <section key={g.key} className={`tp-group ${g.key}`} aria-label={g.title}>
            <h3 className="tp-group-title">
              <span className="tp-dot" aria-hidden />
              {g.title}
              <span className="tp-count">{g.rows.length}</span>
            </h3>
            {g.rows.map((r) => (
              <Card key={r.slot} row={r} group={g} now={now} docked={docked === r.slot} onOpen={onOpen} onResolve={onResolve} onRetryAccount={onRetryAccount} />
            ))}
          </section>
        ))}
      {resolved && (
        <section className="tp-resolved" aria-label="Resolved">
          <button type="button" className="tp-resolved-head" aria-expanded={resolvedOpen} onClick={() => setResolvedOpen((v) => !v)}>
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="m4.8 8.2 2.2 2.2 4.2-4.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="tp-resolved-label">
              Resolved · <span className="tp-num">{resolved.rows.length}</span>
            </span>
            <svg className={`tp-fold${resolvedOpen ? " open" : ""}`} width="7" height="11" viewBox="0 0 7 11" aria-hidden="true">
              <path d="m1.5 1.5 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {resolvedOpen && (
            <ul className="tp-resolved-list">
              {resolved.rows.map((r) => (
                <li key={r.slot}>
                  <button type="button" className="tp-resolved-name" onClick={() => onOpen(r.slot)}>
                    {r.name}
                  </button>
                  <button type="button" className="tp-quiet" onClick={() => onResolve(r.slot, false)}>
                    Reopen
                  </button>
                  <ThreadAccount row={r} onRetry={onRetryAccount} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p className="tp-note">A thread is resolved when its branch is merged or when you mark it done. Reopen it from here.</p>
      <div className="tp-foot">
        <ReviewMenu main={lead} />
        <ApprovalsSwitch main={lead} />
      </div>
    </div>
  );
}

/** One thread: its name and age, what it needs, and its buttons. The card itself opens the thread. */
function Card({ row, group, now, docked, onOpen, onResolve, onRetryAccount }: { row: ThreadRow; group: ThreadGroup; now: number; docked: boolean; onOpen: (slot: string) => void; onResolve: (slot: string, resolved: boolean) => void; onRetryAccount?: (slot: string) => void }) {
  const age = row.since ? elapsed(now - row.since) : null;
  const open = () => onOpen(row.slot);
  return (
    <article className={`tp-card ${group.key}`} aria-label={row.name}>
      <button type="button" className="tp-card-open" onClick={open} aria-label={`Open ${row.name}`}>
        <span className="tp-card-head">
          <span className="tp-card-name">{row.name}</span>
          {group.key === "ready" && row.proposal ? <span className="tp-branch">{row.proposal.branch}</span> : age && <span className="tp-age">{age}</span>}
        </span>
        {group.key === "waiting" && <span className={`tp-card-line${docked ? " lit" : ""}`}>{docked ? "Its question is in your box" : (row.asks ?? row.label)}</span>}
        {group.key === "working" && (
          <span className="tp-card-line tp-step">
            <span className="spinner" aria-hidden />
            <span className="tp-clip">{row.step ? `${row.step.text} · ${row.step.count === 1 ? "1 step" : `${row.step.count} steps`}` : row.line}</span>
          </span>
        )}
        {group.key === "idle" && <span className="tp-card-line tp-clip2">{row.line}</span>}
      </button>
      <ThreadAccount row={row} onRetry={onRetryAccount} />
      {group.key === "ready" && row.proposal && <Ready proposal={row.proposal} onResolve={() => onResolve(row.slot, true)} />}
      {group.key === "waiting" && !docked && (
        <div className="tp-actions">
          <button type="button" className="tp-primary" onClick={open}>
            Open thread
          </button>
        </div>
      )}
      {group.key === "idle" && (
        <div className="tp-actions">
          <button type="button" className="tp-quiet" onClick={() => onResolve(row.slot, true)} title="Done with it: fold it away under Resolved">
            Resolve
          </button>
        </div>
      )}
    </article>
  );
}

/** A thread that isn't on its coordinator's Claude account: which it is on, and when it moves, or why it couldn't and Try again. */
export function ThreadAccount({ row, onRetry }: { row: ThreadRow; onRetry?: (slot: string) => void }) {
  if (!row.account) return null;
  return (
    <div className={`thread-account${row.account.failed ? " failed" : ""}`}>
      <span>{row.account.text}</span>
      {row.account.failed && onRetry && (
        <button type="button" aria-label={`Try moving ${row.name} again`} onClick={() => onRetry(row.slot)}>
          Try again
        </button>
      )}
    </div>
  );
}

/** A branch waiting on the user's merge: what it adds, and Merge or See the diff (the same test checks as the merge card). */
function Ready({ proposal, onResolve }: { proposal: NonNullable<ThreadRow["proposal"]>; onResolve: () => void }) {
  const m = useMergeApproval(proposal);
  const [details, setDetails] = useState(false);
  const added = proposal.files.reduce((n, f) => n + f.added, 0);
  const removed = proposal.files.reduce((n, f) => n + f.removed, 0);
  const last = m.tests.info?.last;
  const tests = m.tests.going ? "tests running" : last && !last.stale ? (last.result === "passed" ? "tests pass" : testsHeadline(last).toLowerCase()) : null;
  return (
    <>
      <span className="tp-card-line tp-facts">
        <span className="tp-num">{proposal.commits}</span> {proposal.commits === 1 ? "commit" : "commits"} · <span className="tp-num tp-add">+{added}</span> <span className="tp-num tp-del">−{removed}</span>
        {tests && <> · {tests}</>}
      </span>
      {proposal.problem && <p className="tp-problem" role="alert">{proposal.problem}</p>}
      {m.confirming ? (
        <div className="tp-confirm" role="alertdialog" aria-label={m.confirming === "failed" ? "Tests failed: merge anyway?" : "Tests are still running: merge anyway?"}>
          <span className="tp-problem">{m.confirming === "failed" ? "Tests failed: merge anyway?" : "Tests are still running: merge anyway?"}</span>
          <div className="tp-actions">
            <button type="button" className="tp-quiet" autoFocus onClick={() => m.setConfirming(null)}>
              Go back
            </button>
            <button
              type="button"
              className="tp-primary"
              disabled={m.busy}
              onClick={() => {
                m.setConfirming(null);
                m.approve();
              }}
            >
              Merge anyway
            </button>
          </div>
        </div>
      ) : (
        <div className="tp-actions">
          <button type="button" className="tp-primary" disabled={m.busy} onClick={m.onApprove}>
            {m.busy ? "Merging…" : proposal.problem ? "Try again" : `Merge into ${proposal.into}`}
          </button>
          <button type="button" className="tp-quiet" onClick={m.review}>
            See the diff
          </button>
          <button type="button" className="tp-quiet" onClick={() => setDetails(true)} title="What changed, its tests, its pictures and the reviewer's verdict, in one place">
            Details
          </button>
          <span className="tp-spacer" />
          <button type="button" className="tp-quiet" onClick={onResolve} title="Done with it without merging: fold it away under Resolved">
            Resolve
          </button>
        </div>
      )}
      {details && <ReadyToMergeHost proposal={proposal} onClose={() => setDetails(false)} />}
    </>
  );
}

/** The threads the coordinator suggested: nothing runs until the user starts one, as a thread with the coordinator's brief. */
export function SuggestedTab({ lead, suggestions }: { lead: string; suggestions: ThreadSuggestion[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (!suggestions.length)
    return (
      <div className="tp-empty">
        <p className="tp-empty-title">Nothing suggested</p>
        <p>When the coordinator sees work worth doing that you didn't ask for, it lists it here. Nothing runs until you start it.</p>
      </div>
    );
  const act = (id: string, run: () => Promise<unknown>) => {
    setBusy(id);
    setProblem(null);
    run().then(
      () => setBusy(null),
      (e) => {
        setBusy(null);
        setProblem(typeof e === "string" ? e : e instanceof Error ? e.message : "That didn't work.");
      },
    );
  };
  return (
    <div className="tp">
      <p className="tp-lede">Start the ones you want; nothing runs until you do.</p>
      <ul className="tp-suggested">
        {suggestions.map((s) => (
          <li key={s.id} className="tp-card">
            <span className="tp-card-head">
              <span className="tp-card-name">{s.name}</span>
            </span>
            <span className="tp-card-line">{s.why}</span>
            <div className="tp-actions">
              <button type="button" className="tp-primary" disabled={busy !== null} onClick={() => act(s.id, () => api.startSuggested(lead, s.id))}>
                {busy === s.id ? "Starting…" : "Start"}
              </button>
              <button type="button" className="tp-quiet" disabled={busy !== null} aria-label={`Dismiss ${s.name}`} onClick={() => act(s.id, () => api.dismissSuggested(lead, s.id))}>
                Dismiss
              </button>
            </div>
          </li>
        ))}
      </ul>
      {problem && <p className="tp-problem">{problem}</p>}
    </div>
  );
}
