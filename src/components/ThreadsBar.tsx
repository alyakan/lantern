import { useId, useState } from "react";
import { api } from "../api";
import { useChatState } from "../lib/canvasContext";
import { threadsLine, visibleProposals, type ThreadGroup, type ThreadsView } from "../lib/threads";
import type { ThreadSuggestion } from "../types";
import { MergeCard } from "./MergeCard";
import { NewAgent } from "./NewAgent";
import { ApprovalsSwitch } from "./ApprovalsSwitch";
import { ReviewMenu } from "./ReviewMenu";
import { ThreadAccount } from "./ThreadsPane";
import { ThreadPills } from "./ThreadPills";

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
}

/**
 * What sits over a chat's box about its threads, as the Claude app shows them: the merges its threads wait on, then one slim
 * line ("3 threads · 1 needs you · 2 working") that opens upward into the threads grouped Waiting on you, Working and Idle.
 * A thread has the way back to the chat that started it instead.
 */
export function ThreadsBar({ slot, view, parent, canStart, onOpen, newOpen, onNewOpen, onResolve, onRetryAccount, onShowPane }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [resolvedOpen, setResolvedOpen] = useState(false);
  const lead = parent?.slot ?? slot;
  const leadState = useChatState(lead);
  const proposals = visibleProposals(leadState?.proposals ?? [], parent ? slot : null);
  const suggestions = parent ? [] : (leadState?.suggestions ?? []);
  const shown = { open: newOpen, setOpen: onNewOpen };

  if (parent)
    return (
      <div className="threads">
        {proposals.length > 0 && <Merges proposals={proposals} />}
        <button type="button" className="threads-back" aria-label={`Back to ${parent.title}`} onClick={() => onOpen(parent.slot)}>
          <svg className="threads-back-mark" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M6.5 2 3.5 5 6.5 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="threads-back-text">from {parent.title}</span>
        </button>
      </div>
    );

  if (!view)
    return (canStart && newOpen) || suggestions.length > 0 ? (
      <div className="threads">
        {suggestions.length > 0 && <Suggested lead={slot} suggestions={suggestions} />}
        {canStart && newOpen && (
          <div className="threads-tools">
            <NewAgent main={slot} shown={shown} />
          </div>
        )}
      </div>
    ) : null;

  const words = threadsLine(view.counts);
  if (onShowPane)
    return (
      <section className="threads">
        {suggestions.length > 0 && <Suggested lead={slot} suggestions={suggestions} />}
        <ThreadPills view={view} onOpen={onOpen} />
        <div className="threads-tools">
          <button type="button" className="threads-handle" aria-label={`Threads, ${words}. Show them in the side pane`} onClick={onShowPane}>
            <CoordinatorMark />
            <ThreadsWords counts={view.counts} />
            <svg className="threads-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M3.5 2 6.5 5 3.5 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </section>
    );
  return (
    <section className={`threads${open ? " open" : ""}`}>
      {proposals.length > 0 && <Merges proposals={proposals} />}
      {suggestions.length > 0 && <Suggested lead={slot} suggestions={suggestions} />}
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
      {!open && <ThreadPills view={view} onOpen={onOpen} />}
      <div className="threads-tools">
        <button
          type="button"
          className="threads-handle"
          aria-label={`Threads, ${words}`}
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
          <ThreadsMark />
          <span className="threads-words" aria-hidden="true">{words}</span>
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
            <span className={`node-dot ${r.status}`} aria-hidden />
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
        </li>
      ))}
    </ul>
  );
}

/**
 * The threads the chat suggested (suggest_thread), each with why and Start and Dismiss: nothing runs until the user starts
 * one, and then it runs with the chat's brief, in its own worktree.
 */
function Suggested({ lead, suggestions }: { lead: string; suggestions: ThreadSuggestion[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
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
    <section className="threads-suggested" aria-label="Suggested threads">
      <h3 className="threads-suggested-title">
        <span className="threads-suggested-eyebrow">Suggested</span>
        <span className="threads-suggested-lede">Start the ones you want; nothing runs until you do.</span>
      </h3>
      <ul>
        {suggestions.map((s) => (
          <li key={s.id} className="threads-suggestion">
            <span className="threads-suggestion-text">
              <span className="threads-suggestion-name">{s.name}</span>
              <span className="threads-suggestion-why">{s.why}</span>
            </span>
            <button type="button" className="threads-suggestion-start" disabled={busy !== null} onClick={() => act(s.id, () => api.startSuggested(lead, s.id))}>
              {busy === s.id ? (
                "Starting…"
              ) : (
                <>
                  Start
                  <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden="true">
                    <path d="M1 5h9.5M6.5 1l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </>
              )}
            </button>
            <button type="button" className="threads-suggestion-dismiss" disabled={busy !== null} aria-label={`Dismiss ${s.name}`} onClick={() => act(s.id, () => api.dismissSuggested(lead, s.id))}>
              Dismiss
            </button>
          </li>
        ))}
      </ul>
      {problem && <p className="threads-suggested-problem">{problem}</p>}
    </section>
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

/** The line's words, with what needs the user lit: "3 threads · 1 needs you · 1 working". */
function ThreadsWords({ counts }: { counts: ThreadsView["counts"] }) {
  const parts = threadsLine(counts).split(" · ");
  return (
    <span className="threads-words" aria-hidden="true">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && " · "}
          <span className={/need/.test(p) ? "threads-needs" : undefined}>{p}</span>
        </span>
      ))}
    </span>
  );
}

/** A coordinator's mark: a hub and the threads around it. */
export function CoordinatorMark({ className = "threads-mark coord" }: { className?: string }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="2.2" fill="currentColor" />
      <circle cx="7" cy="1.8" r="1.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="2" cy="10.8" r="1.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="12" cy="10.8" r="1.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M7 4.8V3.2M5.2 8.3 3.2 9.9M8.8 8.3l2 1.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/** Branches from one line: a chat and the threads it started. */
function ThreadsMark() {
  return (
    <svg className="threads-mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 1.5v9M3 4.5c0 2 1.5 2.5 3.5 2.5H9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="9.5" cy="7" r="1.3" fill="currentColor" />
    </svg>
  );
}
