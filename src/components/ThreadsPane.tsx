import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { plainWords } from "../lib/gist";
import { shortAgo } from "../lib/time";
import { testsHeadline } from "../lib/mergeTests";
import { hasProblem, matchesThread, SECTION_TITLES, sectionOf, threadDot, type ThreadGroupKey, type ThreadRow, type ThreadSection, type ThreadsView } from "../lib/threads";
import { useSuggestionShelf } from "../lib/useSuggestionShelf";
import type { ThreadSuggestion } from "../types";
import { AgentMenu, type AgentMenuItem } from "./AgentMenu";
import { AgentText } from "./AgentText";
import { ArtifactStrip, ThreadThumb } from "./ArtifactThumb";
import { FoldHead } from "./FoldHead";
import { MERGE_ASK, useMergeApproval } from "./MergeCard";
import { ReadyToMergeHost } from "./ThreadHeader";
import { ThreadSpace } from "./ThreadSpace";
import { ApprovalsSwitch } from "./ApprovalsSwitch";
import { ReviewMenu } from "./ReviewMenu";

const RESOLVED_LINE = "A thread is resolved when its branch is merged or when you mark it done. Reopen it from Resolved.";
const MENU_WIDTH = 180;
/** How many finished threads show before "Show more". */
const FINISHED = 5;

/** Which threads the list is narrowed to. */
type Filter = "all" | "unread" | ThreadSection;
const FILTERS: [Filter, string][] = [["all", "All threads"], ["unread", "Unread"], ["waiting", "Waiting on you"], ["working", "Working"], ["finished", "Finished"], ["resolved", "Resolved"]];
const SECTIONS: ThreadSection[] = ["waiting", "working", "finished", "resolved"];

/** How a chat's list is set: Show more, the folded sections, what is searched for and the filter. */
interface Look {
  all: boolean;
  folded: ThreadSection[];
  query: string;
  filter: Filter;
}
const FRESH: Look = { all: false, folded: ["resolved"], query: "", filter: "all" };

/** How each chat's list was when a thread was opened from it: coming back finds the same rows, and the one it came from. */
const leftOpen = new Map<string, Look>();

/** What every thread's row needs from the tab. */
interface RowProps {
  row: ThreadRow;
  group: ThreadGroupKey;
  now: number;
  unread: boolean;
  /** It has just changed group: it fades in where it landed. */
  moved: boolean;
  onSettled: () => void;
  onOpen: (slot: string) => void;
  onResolve: (slot: string, resolved: boolean) => void;
  onRetryAccount?: (slot: string) => void;
}

/**
 * A coordinator's Threads tab, laid out as the Claude app's: a search over it, the chat's artifacts as a strip of small
 * pictures, then the threads in sections that fold (what waits on the user, what is at work, the finished ones newest first,
 * and the resolved ones, folded). A thread is a mark, its name, its latest words, and what it made, if it made something to
 * look at. The chat's two thread settings sit at the foot.
 */
export function ThreadsTab({ lead, view, popped, unread = {}, folder = null, refreshKey = 0, onArtifact, onSettled, onOpen, onResolve, onRetryAccount, onAnswer }: { /** Just come back to, from a thread: it slides back in. */ popped?: boolean; /** The threads that finished and weren't looked at since. */ unread?: Record<string, unknown>; /** The chat's folder, whose artifacts are shown; `refreshKey` changes when Claude edits a file. */ folder?: string | null; refreshKey?: number; /** Opens an artifact, or all of them (null); without it they aren't shown. */ onArtifact?: (name: string | null) => void; onSettled?: () => void; lead: string; view: ThreadsView | null; onOpen: (slot: string) => void; onResolve: (slot: string, resolved: boolean) => void; onRetryAccount?: (slot: string) => void; onAnswer?: (slot: string) => void }) {
  const [look, setLook] = useState<Look>(() => (popped ? leftOpen.get(lead) : undefined) ?? FRESH);
  const change = (to: Partial<Look>) => setLook((l) => ({ ...l, ...to }));
  useEffect(() => {
    leftOpen.set(lead, look);
  }, [lead, look]);
  // Where each row was last drawn, to tell which one has changed group.
  const places = useRef(new Map<string, { group: ThreadGroupKey; moved: boolean }>());
  // At the foot with threads or without: an approvals switch left on must stay in sight.
  const settings = (
    <div className="tp-foot" role="group" aria-label="Thread settings">
      <ReviewMenu main={lead} />
      <ApprovalsSwitch main={lead} />
    </div>
  );
  if (!view)
    return (
      <div className="tp">
        <div className="tp-list">
          <div className="tp-empty">
            <p className="tp-empty-title">No threads yet</p>
            <p>Ask for work in the chat. The coordinator hands each area of it to a thread of its own, and answers quick questions itself.</p>
          </div>
        </div>
        {settings}
      </div>
    );
  const query = look.query.trim();
  // Looking for something: what is found shows wherever it is, folded away or not.
  const seeking = !!query || look.filter !== "all";
  const now = Date.now();
  const placed = view.groups.flatMap((g) => g.rows.map((row) => ({ row, group: g.key, section: sectionOf(row, g.key) })));
  const isOpen = (s: ThreadSection) => seeking || !look.folded.includes(s);
  for (const { row, group, section } of placed) {
    const at = places.current.get(row.slot);
    if (!at) places.current.set(row.slot, { group, moved: false });
    else if (at.group !== group) places.current.set(row.slot, { group, moved: isOpen(section) });
  }
  const found = placed.filter(({ row, section }) => (look.filter === "all" || (look.filter === "unread" ? row.slot in unread : section === look.filter)) && (!query || matchesThread(row, query)));
  // What stopped is seen before what can be merged.
  const rank = (p: (typeof placed)[number]) => (p.group === "waiting" ? 0 : hasProblem(p.row) ? 1 : 2);
  const newest = (x: { row: ThreadRow }, y: { row: ThreadRow }) => (y.row.active ?? y.row.since ?? 0) - (x.row.active ?? x.row.since ?? 0);
  const rowsIn = (section: ThreadSection) => {
    const rows = found.filter((p) => p.section === section);
    return section === "waiting" ? rows.sort((x, y) => rank(x) - rank(y)) : section === "working" ? rows : rows.sort(newest);
  };
  return (
    <div className={`tp${popped ? " popped" : ""}`} onAnimationEnd={popped ? (e) => e.target === e.currentTarget && onSettled?.() : undefined}>
      <SearchBar query={look.query} filter={look.filter} onQuery={(q) => change({ query: q })} onFilter={(filter) => change({ filter })} />
      <div className="tp-list">
        {folder && onArtifact && !seeking && <ArtifactStrip folder={folder} refreshKey={refreshKey} now={now} onOpen={onArtifact} />}
        {SECTIONS.map((section) => {
          const rows = rowsIn(section);
          if (!rows.length) return null;
          const open = isOpen(section);
          // One more is a row, not a button that shows one row.
          const folds = section === "finished" && !seeking && rows.length > FINISHED + 1;
          return (
            <section key={section} className="tp-group" aria-label={SECTION_TITLES[section]}>
              <FoldHead open={open} count={rows.length} onToggle={() => !seeking && change({ folded: open ? [...look.folded, section] : look.folded.filter((s) => s !== section) })}>
                {SECTION_TITLES[section]}
              </FoldHead>
              {open && (
                <ul className="tp-rows">
                  {(folds && !look.all ? rows.slice(0, FINISHED) : rows).map(({ row: r, group }) => {
                    const props: RowProps = {
                      row: r,
                      group,
                      now,
                      unread: r.slot in unread,
                      moved: !!places.current.get(r.slot)?.moved,
                      onSettled: () => {
                        const at = places.current.get(r.slot);
                        if (at) at.moved = false;
                      },
                      onOpen,
                      onResolve,
                      onRetryAccount,
                    };
                    return group === "ready" && r.proposal ? <ReadyRow key={r.slot} {...props} proposal={r.proposal} /> : <ThreadListRow key={r.slot} {...props} onAnswer={onAnswer} />;
                  })}
                </ul>
              )}
              {open && folds && (
                <button type="button" className="tp-show" aria-expanded={look.all} onClick={() => change({ all: !look.all })}>
                  {look.all ? "Show fewer" : `Show ${rows.length - FINISHED} more`}
                </button>
              )}
            </section>
          );
        })}
        {!found.length && (
          <div className="tp-empty" role="status">
            <p>{query ? `No threads match “${query}”.` : "No threads here."}</p>
            <button type="button" className="tp-show" onClick={() => change({ query: "", filter: "all" })}>
              Show all threads
            </button>
          </div>
        )}
      </div>
      {settings}
    </div>
  );
}

/** Over the list: words to look for among the threads, and which of them to show. */
function SearchBar({ query, filter, onQuery, onFilter }: { query: string; filter: Filter; onQuery: (q: string) => void; onFilter: (f: Filter) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const on = filter !== "all";
  const label = on ? `Filter threads: ${FILTERS.find(([f]) => f === filter)![1]}` : "Filter threads";
  return (
    <div className="tp-search">
      <label className="tp-search-box">
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M9.4 9.4 12.7 12.7M10.6 6A4.6 4.6 0 1 1 1.4 6a4.6 4.6 0 0 1 9.2 0Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          aria-label="Search threads"
          placeholder="Search threads"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            // Escape empties it first, and only then is anyone else's.
            if (e.key !== "Escape" || !query) return;
            e.preventDefault();
            e.stopPropagation();
            onQuery("");
          }}
        />
      </label>
      <button
        type="button"
        className={`tp-filter${on ? " on" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onPointerDown={at ? (e) => e.stopPropagation() : undefined}
        onClick={(e) => {
          if (at) return setAt(null);
          const box = e.currentTarget.getBoundingClientRect();
          setAt({ x: box.right - MENU_WIDTH, y: box.bottom + 2 });
        }}
      >
        <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true">
          <path d="M1 1.5h14M3.5 6h9M6 10.5h4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      {at &&
        createPortal(
          <AgentMenu name="Filter" className="tp-menu" fit x={at.x} y={at.y} items={FILTERS.map(([key, text]) => ({ key, label: text, checked: key === filter, run: () => (setAt(null), onFilter(key)) }))} onDismiss={() => setAt(null)} />,
          document.body,
        )}
    </div>
  );
}

/**
 * A thread's mark: half full while it waits on the user, a ring that fills as its checklist does (or turns when it has none)
 * while it is at work, a tick once it has finished.
 */
function StatusRing({ row, group }: { row: ThreadRow; group: ThreadGroupKey }) {
  const section = sectionOf(row, group);
  const parked = section === "working" && row.dot === "parked";
  const p = section === "working" && row.status !== "starting" ? row.progress : null;
  // The step it is on counts for half: a ring that has begun is never empty.
  const part = p ? Math.min(1, (p.done + (p.done < p.total ? 0.5 : 0)) / p.total) : parked ? 0 : 0.28;
  const turning = section === "working" && !p && !parked;
  const kind = section === "waiting" ? (hasProblem(row) && group !== "waiting" ? "problem" : "needs") : section === "working" ? "work" : "done";
  return (
    <svg className={`tp-ring ${kind}${turning ? " turning" : ""}`} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle className="track" cx="8" cy="8" r="6.75" />
      {kind === "needs" && <path className="fill" d="M8 4.5a3.5 3.5 0 0 1 0 7Z" />}
      {kind === "problem" && <path className="mark" d="M8 4.75v3.75M8 11v.1" />}
      {kind === "done" && <path className="mark" d="m5.4 8.2 1.8 1.8 3.4-3.7" />}
      {kind === "work" && part > 0 && <circle className="part" cx="8" cy="8" r="6.75" pathLength="1" strokeDasharray={`${part} 1`} transform="rotate(-90 8 8)" />}
    </svg>
  );
}

/** Where a thread works, after its name: on a branch of its own, or in the chat's folder. A dot on it while it waits on the user. */
function PlaceMark({ row, needs }: { row: ThreadRow; needs: boolean }) {
  const said = row.branch ? `On its own branch, ${row.branch}` : "In the chat's folder";
  return (
    <span className={`tp-place${needs ? " needs" : ""}`} title={said}>
      <svg width="13" height="12" viewBox="0 0 13 12" aria-hidden="true">
        <path d={row.branch ? "M3 3.6v4.8M3 3.6a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6Zm0 7.4a1.3 1.3 0 1 0 0-2.6A1.3 1.3 0 0 0 3 11Zm6-6.4A1.3 1.3 0 1 0 9 2a1.3 1.3 0 0 0 0 2.6Zm0 0c0 2.2-2.2 2.4-4.6 3.6" : "M2.5 7.5v-5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v5M1 7.5h11v1.75a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V7.5Z"} fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** What a row says under its name: the thread's words, and in fewer of ours where it stands. */
function linesOf(row: ThreadRow, group: ThreadGroupKey): { words?: string; status?: string; bad?: boolean } {
  const said = row.said ?? "";
  if (group === "waiting") return { words: plainWords(row.asks ?? "") || (row.askKind === "question" ? "Has a question for you" : "Needs you") };
  if (group === "working") {
    if (row.status === "starting") return { status: "Starting" };
    const p = row.progress;
    const place = p && p.done < p.total ? `${p.done + 1} of ${p.total}` : "";
    // Its own words already say it is at work.
    const doing = row.step?.text || (said ? "" : "Working");
    return { words: said, status: [doing, place].filter(Boolean).join(" · ") };
  }
  if (row.status === "failed") return { status: "Stopped on an error", bad: true };
  if (row.dot === "parked") return { status: "Waiting on a background job" };
  if (said) return { words: said };
  return { status: row.status === "ended" ? "Stopped" : "" };
}

/** The row's mark, as the sidebar and the phone mean them. Green is only a branch waiting to be merged: idle is quiet. */
function glyphOf(row: ThreadRow, group: ThreadGroupKey) {
  if (group !== "resolved" && (row.status === "working" || row.status === "starting")) return <span className="spinner" />;
  return <span className={threadDot(row, group)} />;
}

/** A thread waiting, working, idle or resolved. */
function ThreadListRow({ row, group, now, unread, moved, onSettled, onOpen, onResolve, onRetryAccount, onAnswer }: RowProps & { onAnswer?: (slot: string) => void }) {
  const open = () => onOpen(row.slot);
  // Which account a thread is on takes the line of a row with nothing else to say; any state keeps it, the account under it.
  const accountIsLine = !!row.account && (group === "idle" || group === "resolved") && row.status !== "failed" && row.dot !== "parked";
  const lines = accountIsLine ? {} : linesOf(row, group);
  // A thread at work says how long ago it was asked; any other, when it last did something.
  const when = group === "working" ? row.since : (row.active ?? row.since);
  const menu: AgentMenuItem[] = [{ key: "open", label: "Open", run: open }];
  if (group === "idle") menu.push({ key: "resolve", label: "Resolve", title: `Done with it: fold it away under Resolved. ${RESOLVED_LINE}`, run: () => onResolve(row.slot, true) });
  if (group === "resolved") menu.push({ key: "reopen", label: "Reopen", run: () => onResolve(row.slot, false) });
  // A question is answered in this chat's box; anything else it asks is answered in its own chat.
  const answer = () => (row.askKind === "question" && onAnswer ? onAnswer(row.slot) : open());
  const asks = group === "waiting";
  return (
    <Row
      thread={row.slot}
      name={row.name}
      group={group}
      glyph={<StatusRing row={row} group={group} />}
      place={<PlaceMark row={row} needs={asks || hasProblem(row)} />}
      age={when ? shortAgo(when, now) : null}
      unread={unread}
      words={lines.words}
      line={
        lines.status ? (
          <>
            {/* What the ring says, for someone who doesn't see it. */}
            {group === "working" && !/^(Working|Starting)/.test(lines.status) && <span className="sr-only">Working: </span>}
            {lines.status}
          </>
        ) : null
      }
      tone={lines.bad ? "bad" : undefined}
      account={
        <>
          <ThreadAccount row={row} onRetry={onRetryAccount} />
          <ThreadSpace row={row} />
        </>
      }
      action={
        asks ? (
          <button type="button" className="tp-primary" onClick={answer}>
            Answer
          </button>
        ) : null
      }
      thumb={<ThreadThumb row={row} />}
      menu={menu}
      onOpen={open}
      moved={moved}
      onSettled={onSettled}
    />
  );
}

/**
 * One thread's row and state, for the header of the thread open in the panel: its mark as the list draws it, and a word for
 * where it is. A thread the list no longer has says what its chat says.
 */
export function threadState(view: ThreadsView | null, slot: string, own: { status: string }) {
  for (const g of view?.groups ?? []) {
    const row = g.rows.find((r) => r.slot === slot);
    if (!row) continue;
    const word =
      g.key === "waiting" ? (row.askKind === "question" ? "Asks you something" : "Needs you")
      : g.key === "ready" ? "Ready to merge"
      : g.key === "resolved" ? "Resolved"
      : g.key === "working" ? (row.status === "starting" ? "Starting" : "Working")
      : row.status === "failed" ? "Stopped on an error"
      : row.dot === "parked" ? "Waiting on a background job"
      : row.status === "ended" ? "Stopped"
      : "Idle";
    return { row, group: g.key, word, mark: glyphOf(row, g.key) };
  }
  return { row: null, group: null, word: own.status === "ended" ? "Stopped" : "", mark: null };
}

/** A branch waiting on the user's merge: what it adds, and Merge (the same test checks as the merge card). */
function ReadyRow({ row, group, now, unread, moved, onSettled, onOpen, onResolve, onRetryAccount, proposal }: RowProps & { proposal: NonNullable<ThreadRow["proposal"]> }) {
  const m = useMergeApproval(proposal);
  const [details, setDetails] = useState(false);
  const added = proposal.files.reduce((n, f) => n + f.added, 0);
  const removed = proposal.files.reduce((n, f) => n + f.removed, 0);
  const last = m.tests.info?.last;
  const tests = m.tests.going ? "tests running" : last && !last.stale ? (last.result === "passed" ? "tests pass" : testsHeadline(last).toLowerCase()) : null;
  const open = () => onOpen(row.slot);
  const menu: AgentMenuItem[] = [{ key: "open", label: "Open", run: open }];
  // While the tests are looked at, or it asks once more about them, there is nothing else to do with the row.
  if (!m.checking && !m.confirming)
    menu.push(
      { key: "diff", label: "See the diff", run: m.review },
      { key: "details", label: "Details", title: "What changed, its tests, its pictures and the reviewer's verdict, in one place", run: () => setDetails(true) },
      { key: "resolve", label: "Resolve", title: `Done with it without merging: fold it away under Resolved. ${RESOLVED_LINE}`, run: () => onResolve(row.slot, true) },
    );
  const retry = !!proposal.problem;
  return (
    <Row
      thread={row.slot}
      name={row.name}
      group={group}
      glyph={<StatusRing row={row} group={group} />}
      place={<PlaceMark row={row} needs />}
      age={(row.active ?? row.since) ? shortAgo((row.active ?? row.since)!, now) : null}
      unread={unread}
      words={row.said}
      line={
        <>
          {row.status === "failed" && <span className="tp-del">Stopped on an error · </span>}
          <span className="tp-num">{proposal.commits}</span> {proposal.commits === 1 ? "commit" : "commits"} · <span className="tp-num tp-add">+{added}</span> <span className="tp-num tp-del">−{removed}</span>
          {tests && <> · {tests}</>}
        </>
      }
      account={
        <>
          <ThreadAccount row={row} onRetry={onRetryAccount} />
          <ThreadSpace row={row} />
        </>
      }
      action={
        m.confirming ? null : (
          <button type="button" className="tp-primary" disabled={m.busy || m.checking} onClick={m.onApprove} aria-label={m.busy || retry ? undefined : `Merge into ${proposal.into}`} title={`Merge into ${proposal.into}`}>
            {m.busy ? "Merging…" : retry ? "Try again" : "Merge"}
          </button>
        )
      }
      thumb={<ThreadThumb row={row} />}
      extras={
        <>
          {proposal.problem && (
            <p className="tp-problem" role="alert">
              {proposal.problem}
            </p>
          )}
          {m.confirming && (
            <div className="tp-confirm" role="alertdialog" aria-label={MERGE_ASK[m.confirming]}>
              <span className="tp-problem">{MERGE_ASK[m.confirming]}</span>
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
          )}
        </>
      }
      after={details && <ReadyToMergeHost proposal={proposal} onClose={() => setDetails(false)} />}
      menu={menu}
      onOpen={open}
      moved={moved}
      onSettled={onSettled}
    />
  );
}

/** The one box inside a row that folds: what a `.sugg-fold` closes over. */
function Folding({ fold, children }: { fold: boolean; children: ReactNode }) {
  return fold ? <div>{children}</div> : <>{children}</>;
}

/**
 * One row of the list: its mark, its name (with at most one button and its age beside it), its words under it, and a picture
 * of what it made. The whole row opens it (`onOpen`); the rest of what can be done is in its menu, from the "…" that shows
 * on hover or focus, or a right click.
 */
function Row({ thread, name, group, glyph, place, age, unread, words, line, tone, account, action, thumb, extras, after, menu, onOpen, moved, onSettled, fold }: { /** The thread the row is for: where the focus goes back to from it. */ thread?: string; name: string; group: string; glyph?: ReactNode; place?: ReactNode; age?: string | null; unread?: boolean; /** Its latest words: two lines of them, or one with `line` under it. */ words?: string; line?: ReactNode; tone?: "bad" | "why"; account?: ReactNode; action?: ReactNode; thumb?: ReactNode; extras?: ReactNode; after?: ReactNode; menu: AgentMenuItem[]; onOpen?: () => void; moved?: boolean; onSettled?: () => void; /** A suggestion's row, which comes and goes by its height. */ fold?: { id: string; going: boolean; className: string } }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const lineId = useId();
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!at) return;
    // The menu stays where it was asked for: its own list scrolled from under it takes it away. Anything else that
    // scrolls (the chat, following Claude as it writes) doesn't.
    const close = (e: Event) => e.target instanceof Node && e.target.contains(item.current) && setAt(null);
    document.addEventListener("scroll", close, true);
    return () => document.removeEventListener("scroll", close, true);
  }, [at]);
  return (
    <li className={`tp-item${fold ? ` ${fold.className}` : ""}`} ref={item} data-suggestion={fold?.id} data-going={fold?.going || undefined}>
      <Folding fold={!!fold}>
        <article
          className={`tp-row ${group}${moved ? " moved" : ""}${at ? " menu-open" : ""}`}
          aria-label={name}
          onContextMenu={(e) => {
            e.preventDefault();
            setAt({ x: e.clientX, y: e.clientY });
          }}
          onAnimationEnd={(e) => e.target === e.currentTarget && onSettled?.()}
        >
          {onOpen && <button type="button" className="tp-row-open" data-thread={thread} aria-label={`Open ${name}`} aria-describedby={words || line ? lineId : undefined} title={name} onClick={onOpen} />}
          {glyph && (
            <span className="tp-glyph" aria-hidden>
              {glyph}
            </span>
          )}
          <div className="tp-main">
            <div className="tp-title">
              <span className="tp-name">{name}</span>
              {place}
              {action}
              <span className="tp-trail">
                {unread ? <span className="tp-unread" role="img" aria-label="Unread" title={age ? `Unread, ${age}` : "Unread"} /> : age && <span className="tp-age">{age}</span>}
                <button
                  type="button"
                  className="tp-more"
                  aria-label={`Actions for ${name}`}
                  aria-haspopup="menu"
                  aria-expanded={!!at}
                  // A second press closes it: the press mustn't first count as one elsewhere.
                  onPointerDown={at ? (e) => e.stopPropagation() : undefined}
                  onClick={(e) => {
                    if (at) return setAt(null);
                    const box = e.currentTarget.getBoundingClientRect();
                    // Over the row's button rather than just short of it.
                    setAt({ x: box.right - MENU_WIDTH, y: box.bottom - 2 });
                  }}
                >
                  <svg width="14" height="4" viewBox="0 0 14 4" aria-hidden="true" fill="currentColor">
                    <circle cx="2" cy="2" r="1.5" />
                    <circle cx="7" cy="2" r="1.5" />
                    <circle cx="12" cy="2" r="1.5" />
                  </svg>
                </button>
              </span>
            </div>
            {(words || line) && (
              <div id={lineId}>
                {words && <span className={`tp-line${line ? " one" : ""}`}>{words}</span>}
                {line && <span className={`tp-line${tone ? ` ${tone}` : words ? " state" : ""}`}>{line}</span>}
              </div>
            )}
            {account}
            {extras}
            {thumb}
          </div>
        </article>
        {after}
        {at &&
          createPortal(
            <AgentMenu name={name} className="tp-menu" fit x={at.x} y={at.y} items={menu.map((it) => ({ ...it, run: () => (setAt(null), it.run()) }))} onDismiss={() => setAt(null)} />,
            document.body,
          )}
      </Folding>
    </li>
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

/** The threads the coordinator suggested: nothing runs until the user starts one, as a thread with the coordinator's brief. */
export function SuggestedTab({ lead, suggestions }: { lead: string; suggestions: ThreadSuggestion[] }) {
  const { rows, problem, busy, act, root } = useSuggestionShelf(lead, suggestions);
  // Said in place of the list: it fades in only where a list just was.
  const had = useRef(false);
  had.current ||= rows.length > 0;
  if (!rows.length)
    return (
      <div className={`tp-empty${had.current ? " settling" : ""}`}>
        <p className="tp-empty-title">Nothing suggested</p>
        <p>When the coordinator sees work worth doing that you didn't ask for, it lists it here. Nothing runs until you start it.</p>
      </div>
    );
  const going = rows.every((r) => r.phase === "leaving");
  return (
    <div className="tp" ref={root}>
      <div className="tp-list">
        <p className={`tp-lede${going ? " going" : ""}`}>Start the ones you want; nothing runs until you do.</p>
        <ul className="tp-rows">
          {rows.map(({ suggestion: s, phase, choice, arrived }) => {
            const off = busy || phase !== "resting";
            const starting = choice === "start" && phase === "pressed";
            const started = choice === "start" && (phase === "started" || phase === "leaving");
            return (
              <Row
                key={s.id}
                name={s.name}
                group="suggested"
                line={<AgentText>{s.why}</AgentText>}
                tone="why"
                action={
                  // One button from Start to Started, so the keyboard stays on it.
                  <button type="button" data-start className={`tp-primary${starting ? " taken" : ""}${started ? " done" : ""}`} aria-disabled={off || undefined} onClick={() => act(s.id, "start")}>
                    {starting ? (
                      "Starting…"
                    ) : started ? (
                      <>
                        <svg width="11" height="9" viewBox="0 0 12 10" aria-hidden="true">
                          <path d="M1.5 5.5 4.5 8.5 10.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        Started
                      </>
                    ) : (
                      "Start"
                    )}
                  </button>
                }
                menu={[{ key: "dismiss", label: "Dismiss", disabled: off, run: () => act(s.id, "dismiss") }]}
                fold={{ id: s.id, going: phase === "leaving", className: `sugg-fold${arrived ? " entering" : ""}${phase === "leaving" ? " leaving" : ""}${choice === "dismiss" ? " pressed" : ""}` }}
              />
            );
          })}
        </ul>
        {problem && (
          <p className="tp-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </div>
  );
}
