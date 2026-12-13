import { useId, useState } from "react";
import { useChatState } from "../lib/canvasContext";
import { threadsLine, visibleProposals, type ThreadsView } from "../lib/threads";
import { MergeCard } from "./MergeCard";
import { NewAgent } from "./NewAgent";
import { ReviewMenu } from "./ReviewMenu";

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
}

/**
 * What sits over a chat's box about its threads, as the Claude app shows them: the merges its threads wait on, then one slim
 * line ("3 threads · 1 needs you · 2 working") that opens upward into the threads grouped Waiting on you, Working and Idle.
 * A thread has the way back to the chat that started it instead.
 */
export function ThreadsBar({ slot, view, parent, canStart, onOpen, newOpen, onNewOpen }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const lead = parent?.slot ?? slot;
  const proposals = visibleProposals(useChatState(lead)?.proposals ?? [], parent ? slot : null);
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
    return canStart && newOpen ? (
      <div className="threads">
        <div className="threads-tools">
          <NewAgent main={slot} shown={shown} />
        </div>
      </div>
    ) : null;

  const words = threadsLine(view.counts);
  return (
    <section className={`threads${open ? " open" : ""}`}>
      {proposals.length > 0 && <Merges proposals={proposals} />}
      <div id={id} className="threads-details" role="region" aria-label="Threads" aria-hidden={!open} inert={!open}>
        <div className="threads-card">
          {view.groups.map((g) => (
            <div key={g.key} className={`threads-group ${g.key}`}>
              <h3 className="threads-group-title">
                {g.title}
                <span className="threads-group-count">{g.rows.length}</span>
              </h3>
              <ul>
                {g.rows.map((r) => (
                  <li key={r.slot}>
                    <button type="button" className="threads-row" onClick={() => onOpen(r.slot)}>
                      <span className={`node-dot ${r.status}`} aria-hidden />
                      <span className="threads-row-text">
                        <span className="threads-row-head">
                          <span className="threads-row-name">{r.name}</span>
                          {r.role && <span className="threads-row-role">{r.role}</span>}
                          <span className="threads-row-label">{r.label}</span>
                        </span>
                        {r.line && <span className="threads-row-line">{r.line}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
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

function Merges({ proposals }: { proposals: Parameters<typeof MergeCard>[0]["proposal"][] }) {
  return (
    <div className="threads-merges">
      {proposals.map((p) => (
        <MergeCard key={`${p.worker}-${p.at ?? p.branch}`} proposal={p} />
      ))}
    </div>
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
