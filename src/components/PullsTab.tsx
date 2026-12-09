import { useState } from "react";
import { board, pullsEmpty, updatedAgo, type PullAct, type PullRow, type PullState, type Row, type StackRow } from "../lib/pulls";
import type { PullsView } from "../lib/useProjectPulls";
import type { ProjectPulls, PullInfo } from "../types";
import { ExternalLink } from "./ExternalLink";
import { ChevronIcon, CommentIcon, PullIcon, StackIcon } from "./icons";
import { TabEmpty } from "./TabEmpty";

interface Props {
  view: PullsView;
  /** Hands a step to a chat; what it says back (sent, queued, started) shows under the list. Absent: no chat to hand it to. */
  onAct?: (act: PullAct, data: ProjectPulls) => string;
  /** Ticket titles by identifier (Linear's), to name a stack beside its ticket. */
  names?: Record<string, string>;
  /** The branch the chat works on: its pull request (or stack) gets a card of its own at the top. */
  branch?: string | null;
  /** For tests: the time now. */
  now?: number;
}

/** A row's status word, in its tone's colour (only blocked and yours to act on are coloured). */
function Word({ state }: { state: PullState }) {
  return <span className={`pulls-word pulls-${state.tone}`}>{state.word}</span>;
}

function Comments({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span className="pulls-comments" aria-label={`${n} comment${n === 1 ? "" : "s"}`} title={`${n} comment${n === 1 ? "" : "s"}`}>
      <CommentIcon />
      {n}
    </span>
  );
}

function Title({ pull }: { pull: PullInfo }) {
  return pull.url ? (
    <ExternalLink className="pulls-title" href={pull.url} title="Open on GitHub">
      {pull.title}
    </ExternalLink>
  ) : (
    <span className="pulls-title">{pull.title}</span>
  );
}

function ActButton({ act, onAct, small = false }: { act: PullAct; onAct: (act: PullAct) => void; small?: boolean }) {
  const nums = act.numbers.map((n) => `#${n}`).join(", ");
  return (
    <button className={`pulls-act${small ? " small" : ""}${act.kind === "merge" ? " merge" : ""}`} title={`${act.what} ${nums}: a chat on its branch is asked to do it${act.kind === "merge" ? ", and asks you before it merges" : ""}`} onClick={() => onAct(act)}>
      {act.button}
    </button>
  );
}

function PullLine({ row, now, onAct, review = false }: { row: PullRow; now: number; onAct?: (act: PullAct) => void; review?: boolean }) {
  const p = row.pull;
  return (
    <li className="pulls-row">
      <span className="pulls-icon" aria-hidden>
        <PullIcon />
      </span>
      <div className="pulls-main">
        <div className="pulls-line">
          <Title pull={p} />
        </div>
        <div className="pulls-meta">
          <span>#{p.number}</span>
          {review && <span>by @{p.author}</span>}
          {p.updated_at && <span>updated {updatedAgo(p.updated_at, now)}</span>}
          <Word state={row.state} />
        </div>
      </div>
      <div className="pulls-end">
        <Comments n={p.comments} />
        {onAct && row.state.act && <ActButton act={row.state.act} onAct={onAct} />}
      </div>
    </li>
  );
}

function StackLine({ row, now, onAct, name }: { row: StackRow; now: number; onAct?: (act: PullAct) => void; name?: string }) {
  const [open, setOpen] = useState(false);
  const first = row.pulls[0].pull.number;
  const last = row.pulls[row.pulls.length - 1].pull.number;
  const comments = row.pulls.reduce((n, m) => n + m.pull.comments, 0);
  const id = `pulls-stack-${row.key}`;
  return (
    // A click anywhere on the row opens or closes it, but not on its buttons and links, or inside the opened stack.
    <li
      className={`pulls-row pulls-stack${open ? " open" : ""}`}
      onClick={(e) => {
        if ((e.target as Element).closest("a, button, .pulls-stack-body")) return;
        setOpen(!open);
      }}
    >
      <span className="pulls-icon" aria-hidden>
        <StackIcon />
      </span>
      <div className="pulls-main">
        <div className="pulls-line">
          <button className="pulls-stack-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            <span className="pulls-title">
              {row.title}
              {name && <span className="pulls-name">{name}</span>}
            </span>
            <span className="pulls-count">Stack of {row.pulls.length}</span>
            <ChevronIcon up={open} />
          </button>
        </div>
        <div className="pulls-meta">
          <span>
            #{first} → #{last}
          </span>
          {row.updated && <span>updated {updatedAgo(row.updated, now)}</span>}
          <Word state={row.state} />
          {row.threads > 0 && row.state.act?.kind !== "threads" && <span className="pulls-word pulls-you">{row.threads} waiting on you</span>}
        </div>
        {open && (
          <div className="pulls-stack-body" id={id}>
            <div className={`pulls-headline${row.headline.ready ? " ready" : ""}`}>{row.headline.text}</div>
            {onAct && row.acts.length > 0 && (
              <div className="pulls-acts">
                {row.acts.map((a) => (
                  <ActButton key={`${a.kind}:${a.numbers.join(",")}`} act={a} onAct={onAct} />
                ))}
              </div>
            )}
            {/* Top of the stack first, as GitHub draws it, down to the branch it all merges into. */}
            <ol className="pulls-ladder" aria-label={`${row.title}, top of the stack first`}>
              {[...row.pulls].reverse().map(({ pull, state }) => (
                <li key={pull.number} className="pulls-rung">
                  <span className={`pulls-dot pulls-${state.tone}`} aria-hidden />
                  <div className="pulls-main">
                    <Title pull={pull} />
                    <div className="pulls-meta">
                      <span>#{pull.number}</span>
                      <span className="pulls-branch">{pull.branch}</span>
                    </div>
                  </div>
                  <div className="pulls-rung-end">
                    <Word state={state} />
                    {pull.threads_waiting > 0 && state.act?.kind !== "threads" && <span className="pulls-word pulls-you">{pull.threads_waiting} waiting on you</span>}
                  </div>
                </li>
              ))}
              <li className="pulls-rung pulls-base">
                <span className="pulls-dot base" aria-hidden />
                <code>{row.pulls[0].pull.base}</code>
              </li>
            </ol>
          </div>
        )}
      </div>
      <div className="pulls-end">
        <Comments n={comments} />
        {onAct && !open && row.acts[0] && <ActButton act={row.acts[0]} onAct={onAct} />}
      </div>
    </li>
  );
}

function Rows({ rows, now, onAct, names, viewer = null }: { rows: Row[]; now: number; onAct?: (act: PullAct) => void; names?: Record<string, string>; /** Set where someone else's may be listed: theirs say who it is by. */ viewer?: string | null }) {
  return (
    <ul className="pulls-list">
      {rows.map((r) => (r.kind === "stack" ? <StackLine key={r.key} row={r} now={now} onAct={onAct} name={names?.[r.title]} /> : <PullLine key={r.key} row={r} now={now} onAct={onAct} review={!!viewer && r.pull.author.toLowerCase() !== viewer.toLowerCase()} />))}
    </ul>
  );
}

/**
 * The project's pull requests: yours, a stack as one row that opens to it, then the ones whose review you are asked for. A
 * button hands the step to a chat on its branch (or a new one); merging still goes through the chat's approval card.
 */
export function PullsTab({ view, onAct, names, branch = null, now = Date.now() }: Props) {
  const [quietOpen, setQuietOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const { data } = view;
  if (!data) return <TabEmpty title="Pull requests">{view.loading ? "Asking GitHub…" : "This project's pull requests show here."}</TabEmpty>;
  const empty = pullsEmpty(data);
  if (empty) return <TabEmpty title="Pull requests">{empty}</TabEmpty>;
  const b = board(data, now, branch);
  const act = onAct ? (a: PullAct) => setSaid(onAct(a, data)) : undefined;
  const nothing = b.chat.length + b.mine.length + b.quiet.length + b.reviews.length === 0;
  return (
    <div className="pulls-tab">
      <div className="pulls-head">
        <span className="pulls-repo">{data.github}</span>
        {/* The list stays while it is asked again: this says it is being refreshed, or how fresh it is. */}
        <span className={`pulls-status${view.loading ? " busy" : ""}`} aria-live="polite">
          {view.loading ? (
            <>
              <span className="spinner" aria-hidden />
              Refreshing…
            </>
          ) : view.at ? (
            `Updated ${updatedAgo(new Date(view.at).toISOString(), now)}`
          ) : null}
        </span>
        <button className="ghost pulls-refresh" disabled={view.loading} onClick={view.refresh} title="Ask GitHub again">
          Refresh
        </button>
      </div>
      {view.error && !view.loading && (
        <p className="pulls-stale" role="alert">
          Couldn't reach GitHub just now, so this is the list from {view.at ? updatedAgo(new Date(view.at).toISOString(), now) : "before"}.
        </p>
      )}
      <div className="pulls-scroll">
        {nothing && <p className="pulls-none">You have no open pull requests here, and no review is asked of you.</p>}
        {b.chat.length > 0 && (
          <section aria-label="This chat">
            <h3 className="pulls-section">This chat</h3>
            <Rows rows={b.chat} now={now} onAct={act} names={names} viewer={data.viewer} />
          </section>
        )}
        {b.mine.length > 0 && (
          <section aria-label="Yours">
            <h3 className="pulls-section">Yours</h3>
            <Rows rows={b.mine} now={now} onAct={act} names={names} />
          </section>
        )}
        {b.quiet.length > 0 && (
          <section aria-label="Quiet for over a month">
            <button className="pulls-fold" aria-expanded={quietOpen} onClick={() => setQuietOpen(!quietOpen)}>
              {b.quiet.length} quiet for over a month
              <ChevronIcon up={quietOpen} />
            </button>
            {quietOpen && <Rows rows={b.quiet} now={now} onAct={act} names={names} />}
          </section>
        )}
        {b.reviews.length > 0 && (
          <section aria-label="Review requested">
            <h3 className="pulls-section">Review requested</h3>
            <ul className="pulls-list">
              {b.reviews.map((r) => (
                <PullLine key={r.key} row={r} now={now} onAct={act} review />
              ))}
            </ul>
          </section>
        )}
      </div>
      {said && (
        <div className="pulls-said" role="status">
          {said}
        </div>
      )}
    </div>
  );
}
