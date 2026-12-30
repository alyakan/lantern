import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { plainWords } from "../lib/gist";
import { shortAgo } from "../lib/time";
import { testsHeadline } from "../lib/mergeTests";
import { hasProblem, isLive, threadDot, threadsHeadline, type ThreadGroupKey, type ThreadRow, type ThreadsView } from "../lib/threads";
import { useSuggestionShelf } from "../lib/useSuggestionShelf";
import type { ThreadSuggestion } from "../types";
import { AgentMenu, type AgentMenuItem } from "./AgentMenu";
import { AgentText } from "./AgentText";
import { MERGE_ASK, useMergeApproval } from "./MergeCard";
import { ReadyToMergeHost } from "./ThreadHeader";
import { ThreadSpace } from "./ThreadSpace";
import { ApprovalsSwitch } from "./ApprovalsSwitch";
import { ReviewMenu } from "./ReviewMenu";

const RESOLVED_LINE = "A thread is resolved when its branch is merged or when you mark it done. Reopen it from Resolved.";
const MENU_WIDTH = 180;
/** How many finished threads show before "Show more". */
const FINISHED = 5;

/** What was open in each chat's list when a thread was opened from it: coming back finds the same rows, and the one it came from. */
const leftOpen = new Map<string, { all: boolean; resolved: boolean }>();

/** What every thread's row needs from the tab. */
interface RowProps {
  row: ThreadRow;
  group: ThreadGroupKey;
  look: "card" | "line";
  now: number;
  /** It has just changed group: it fades in where it landed. */
  moved: boolean;
  onSettled: () => void;
  onOpen: (slot: string) => void;
  onResolve: (slot: string, resolved: boolean) => void;
  onRetryAccount?: (slot: string) => void;
}

/**
 * A coordinator's Threads tab. A headline says where things stand; under it, a row for each thread that needs the person or
 * is at work (a question large, with Answer; a branch with Merge; a ring that fills with the checklist), then the finished
 * ones as one quiet line each, newest first, and the resolved ones folded. The chat's two thread settings sit at the foot.
 */
export function ThreadsTab({ lead, view, popped, onSettled, onOpen, onResolve, onRetryAccount, onAnswer }: { /** Just come back to, from a thread: it slides back in. */ popped?: boolean; onSettled?: () => void; lead: string; view: ThreadsView | null; onOpen: (slot: string) => void; onResolve: (slot: string, resolved: boolean) => void; onRetryAccount?: (slot: string) => void; onAnswer?: (slot: string) => void }) {
  const [before] = useState(() => (popped ? leftOpen.get(lead) : undefined));
  const [resolvedOpen, setResolvedOpen] = useState(!!before?.resolved);
  const [all, setAll] = useState(!!before?.all);
  useEffect(() => {
    leftOpen.set(lead, { all, resolved: resolvedOpen });
  }, [lead, all, resolvedOpen]);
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
  for (const g of view.groups)
    for (const r of g.rows) {
      const at = places.current.get(r.slot);
      if (!at) places.current.set(r.slot, { group: g.key, moved: false });
      else if (at.group !== g.key) places.current.set(r.slot, { group: g.key, moved: g.key !== "resolved" || resolvedOpen });
    }
  const now = Date.now();
  const placed = view.groups.flatMap((g) => g.rows.map((row) => ({ row, group: g.key })));
  const live = placed.filter((p) => isLive(p.row, p.group));
  // What stopped is seen before what is at work.
  const rank = (p: (typeof placed)[number]) => (p.group === "waiting" ? 0 : hasProblem(p.row) ? 1 : p.group === "ready" ? 2 : 3);
  live.sort((x, y) => rank(x) - rank(y));
  const newest = (x: { row: ThreadRow }, y: { row: ThreadRow }) => (y.row.active ?? y.row.since ?? 0) - (x.row.active ?? x.row.since ?? 0);
  const finished = placed.filter((p) => p.group === "idle" && !isLive(p.row, p.group)).sort(newest);
  const resolved = placed.filter((p) => p.group === "resolved").sort(newest);
  // One more is a row, not a button that shows one row.
  const shown = all || finished.length <= FINISHED + 1 ? finished : finished.slice(0, FINISHED);
  const headline = threadsHeadline(view);
  const rowsOf = (list: typeof placed, look: "card" | "line") => (
    <ul className={`tp-rows ${look}s`}>
      {list.map(({ row: r, group }) => {
        const props: RowProps = {
          row: r,
          group,
          look,
          now,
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
  );
  return (
    <div className={`tp${popped ? " popped" : ""}`} onAnimationEnd={popped ? (e) => e.target === e.currentTarget && onSettled?.() : undefined}>
      <div className="tp-list">
        <h2 className="tp-headline">
          {headline.first}
          {headline.rest && <span className="tp-headline-rest">, {headline.rest}</span>}
        </h2>
        {live.length > 0 && rowsOf(live, "card")}
        {finished.length > 0 && (
          <section className="tp-group" aria-label="Finished">
            <h3 className="tp-group-title">Finished</h3>
            {rowsOf(shown, "line")}
            {finished.length > FINISHED + 1 && (
              <button type="button" className="tp-show" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                {all ? "Show fewer" : `Show ${finished.length - FINISHED} more`}
              </button>
            )}
          </section>
        )}
        {resolved.length > 0 && (
          <section className="tp-group" aria-label="Resolved">
            <h3 className="tp-group-title">
              <button type="button" className="tp-fold-head" aria-expanded={resolvedOpen} onClick={() => setResolvedOpen((v) => !v)}>
                Resolved
                <span className="tp-count">{resolved.length}</span>
                <svg className="tp-fold" width="7" height="11" viewBox="0 0 7 11" aria-hidden="true">
                  <path d="m1.5 1.5 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </h3>
            {resolvedOpen && rowsOf(resolved, "line")}
          </section>
        )}
      </div>
      {settings}
    </div>
  );
}

/** A thread at work: a ring that fills as its checklist does, or turns when it has none. */
function WorkRing({ row }: { row: ThreadRow }) {
  const p = row.status === "starting" ? null : row.progress;
  const parked = row.dot === "parked";
  // The step it is on counts for half: a ring that has begun is never empty.
  const part = p ? Math.min(1, (p.done + (p.done < p.total ? 0.5 : 0)) / p.total) : parked ? 0 : 0.28;
  return (
    <svg className={`tp-ring${p || parked ? "" : " turning"}${parked ? " parked" : ""}`} width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
      <circle className="track" cx="13" cy="13" r="11" />
      {part > 0 && <circle className="part" cx="13" cy="13" r="11" pathLength="1" strokeDasharray={`${part} 1`} transform="rotate(-90 13 13)" />}
    </svg>
  );
}

/** A row's one line under its name, and whether it is lit (waiting in your box) or red (it failed). */
function lineOf(row: ThreadRow, group: ThreadGroupKey): { text: string; tone?: "lit" | "bad" } {
  const said = row.said ?? "";
  if (group === "waiting") {
    return { text: plainWords(row.asks ?? "") || (row.askKind === "question" ? "Has a question for you" : "Needs you") };
  }
  if (group === "working") {
    if (row.status === "starting") return { text: "Starting" };
    const p = row.progress;
    const place = p && p.done < p.total ? ` · ${p.done + 1} of ${p.total}` : "";
    return { text: `${row.step?.text || said || "Working"}${place}` };
  }
  if (row.status === "failed") return { text: "Stopped on an error", tone: "bad" };
  if (row.dot === "parked") return { text: "Waiting on a background job" };
  if (said) return { text: said };
  return { text: row.status === "ended" ? "Stopped" : "" };
}

/** The row's mark, as the sidebar and the phone mean them. Green is only a branch waiting to be merged: idle is quiet. */
function glyphOf(row: ThreadRow, group: ThreadGroupKey) {
  if (group !== "resolved" && (row.status === "working" || row.status === "starting")) return <span className="spinner" />;
  return <span className={threadDot(row, group)} />;
}

/** A thread waiting, working, idle or resolved. */
function ThreadListRow({ row, group, look, now, moved, onSettled, onOpen, onResolve, onRetryAccount, onAnswer }: RowProps & { onAnswer?: (slot: string) => void }) {
  const open = () => onOpen(row.slot);
  // Which account a thread is on takes the line of a row with nothing else to say; any state keeps it, the account under it.
  const accountIsLine = !!row.account && (group === "idle" || group === "resolved") && row.status !== "failed" && row.dot !== "parked";
  const line = accountIsLine ? null : lineOf(row, group);
  // A finished thread says when it finished; one at work, how long ago it was asked.
  const when = look === "line" ? (row.active ?? row.since) : row.since;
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
      look={look}
      glyph={look === "card" && !asks && !hasProblem(row) ? <WorkRing row={row} /> : null}
      age={when && !asks ? shortAgo(when, now) : null}
      line={
        line?.text ? (
          <>
            {/* What the ring says, for someone who doesn't see it. */}
            {group === "working" && !line.text.startsWith("Working") && !line.text.startsWith("Starting") && <span className="sr-only">Working: </span>}
            {line.text}
          </>
        ) : null
      }
      tone={line?.tone}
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
function ReadyRow({ row, group, look, moved, onSettled, onOpen, onResolve, onRetryAccount, proposal }: RowProps & { proposal: NonNullable<ThreadRow["proposal"]> }) {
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
      look={look}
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
 * One row of the list, at two lines (the name, its line and at most one button) or as a single quiet line (the name, its result
 * beside it, the age). The whole row opens it (`onOpen`); the rest of what can be done is in its menu, from the "…" that shows on hover or focus, or a
 * right click.
 */
function Row({ thread, name, group, look = "card", glyph, age, line, tone, account, action, extras, after, menu, onOpen, moved, onSettled, fold }: { /** The thread the row is for: where the focus goes back to from it. */ thread?: string; name: string; group: string; look?: "card" | "line"; glyph?: ReactNode; age?: string | null; line?: ReactNode; tone?: "lit" | "bad" | "why"; account?: ReactNode; action?: ReactNode; extras?: ReactNode; after?: ReactNode; menu: AgentMenuItem[]; onOpen?: () => void; moved?: boolean; onSettled?: () => void; /** A suggestion's row, which comes and goes by its height. */ fold?: { id: string; going: boolean; className: string } }) {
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
          className={`tp-row ${look} ${group}${moved ? " moved" : ""}${at ? " menu-open" : ""}`}
          aria-label={name}
          onContextMenu={(e) => {
            e.preventDefault();
            setAt({ x: e.clientX, y: e.clientY });
          }}
          onAnimationEnd={(e) => e.target === e.currentTarget && onSettled?.()}
        >
          {onOpen && <button type="button" className="tp-row-open" data-thread={thread} aria-label={`Open ${name}`} aria-describedby={line ? lineId : undefined} title={name} onClick={onOpen} />}
          {glyph && (
            <span className="tp-glyph" aria-hidden>
              {glyph}
            </span>
          )}
          <div className="tp-main">
            <div className="tp-top">
              <div className="tp-text">
                <div className="tp-title">
              <span className="tp-name">{name}</span>
              <span className="tp-trail">
                {age && <span className="tp-age">{age}</span>}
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
                {line && (
                  <span id={lineId} className={`tp-line${tone ? ` ${tone}` : ""}`}>
                    {line}
                  </span>
                )}
              </div>
              {action}
            </div>
            {account}
            {extras}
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
        <ul className="tp-rows cards">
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
