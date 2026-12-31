import { Fragment, memo, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FromLead, LeadContext, leadWords } from "./FromLead";
import { MdStream } from "./Md";
import { MessageActions, type MessageAction } from "./MessageActions";
import type { ChatItem, TestRunItem } from "../store";
import type { NewRule } from "../types";
import { placeCards, type InlineCard } from "../lib/inlineCards";
import { groupTurns, sameRow, type HookRow, type Row, type TurnCache } from "../lib/activity";
import { draftOf } from "../lib/paste";
import { workingVerb } from "../lib/verbs";
import { noteParts, startedThread } from "../lib/wakeNote";
import { breakDay, clockTime, messageTime } from "../lib/time";
import { timeBreaks } from "../lib/timeBreaks";
import { useToday } from "../lib/today";
import { leadOf } from "../lib/calm";
import { ThreadText } from "../lib/threadLinks";
import { ActivityGroup } from "./ActivityGroup";
import { FailIcon, HudCheckIcon } from "./icons";
import { PermissionCard } from "./PermissionCard";
import { ShellBlock } from "./ShellBlock";
import { StartedLine } from "./StartedLine";
import { UpdateCard } from "./UpdateCard";
import { ReplyViews } from "./LiveView";
import { TurnNote } from "./TurnNote";
import { ChatDeck, isDeckMessage, type ChatDecks } from "./ChatDeck";
import { askedAbout, isDeckAnswers } from "../lib/deck";
import { UserText } from "./UserText";
import { parseHeading } from "../lib/steps";
import { wordsOf } from "../lib/images";
import { SentNote, SentPictures } from "./SentPictures";

type UserRow = Extract<ChatItem, { type: "user" }>;

/** A sent message's words, and whether its pictures can be drawn (older ones, and other providers', only counted). */
const wordsIn = (row: UserRow) => (row.images ? wordsOf(row.text) : row.text);
/** What Edit and Regenerate take of its pictures; `record` is empty when nothing names them, so they can say so. */
const sentWith = (row: UserRow): SentWith | undefined => (row.images ? { id: row.id, record: row.record ?? "", count: row.images } : undefined);
const drawn = (row: UserRow, waiting: boolean) => (row.images && row.record ? <SentPictures record={row.record} count={row.images} windowOnly={row.windowOnly} waiting={waiting} /> : null);

/** A line of a note from the agents: two lines of it, and Show more for the rest. */
function NoteLine({ text, about }: { text: string; about?: { id: string; name: string } }) {
  const [open, setOpen] = useState(false);
  const line = useRef<HTMLSpanElement>(null);
  // Where there is layout it is measured; where there is none (a test), a long line is taken to be clipped.
  const [clipped, setClipped] = useState(text.length > 200);
  useLayoutEffect(() => {
    const el = line.current;
    if (el && !open) setClipped(el.clientHeight > 0 ? el.scrollHeight > el.clientHeight + 1 : text.length > 200);
  }, [text, open]);
  return (
    <>
      <span ref={line} className={`auto-turn-line${open ? "" : " clamped"}`}>
        <ThreadText about={about}>{text}</ThreadText>
      </span>
      {clipped && (
        <button className="link-button auto-turn-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </>
  );
}

/** The time, in the middle of the chat, over a message that comes after a rest. */
function TimeBreak({ at }: { at: number }) {
  useToday();
  return (
    <time className="time-break" dateTime={new Date(at).toISOString()}>
      {breakDay(at)} {clockTime(at)}
    </time>
  );
}

/** A thread's report, once it finishes a turn: one line saying so and its first sentence. All it said, and the way to it, is
 * under "Details"; its full work stays in the thread. */
function ReportCard({ name, message, error, at, slot, onOpen }: { name: string; message: string; error: boolean; at?: number; slot: string | null; onOpen?: (slot: string) => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  useToday();
  const lead = leadOf(message);
  return (
    <article className={`report-card${error ? " error" : ""}`} aria-label={`Report from ${name}`}>
      <button type="button" className="report-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span className="report-mark" aria-hidden>
          {error ? <FailIcon /> : <HudCheckIcon />}
        </span>
        <span className="report-name">{name}</span>
        <span className="report-says">{error ? "hit an error" : "finished"}</span>
        <span className="report-spacer" />
        {at && <span className="report-at">{messageTime(at)}</span>}
        <span className="report-more">
          Details
          <span className={`chev${open ? " open" : ""}`} aria-hidden />
        </span>
      </button>
      {!open && lead && <p className="report-lead"><ThreadText>{lead}</ThreadText></p>}
      <div id={id} hidden={!open}>
        {open && (
          <div className="report-body">
            <div className="msg assistant">
              <MdStream>{message}</MdStream>
            </div>
            {slot && onOpen && (
              <button type="button" className="tp-quiet" onClick={() => onOpen(slot)}>
                Open thread
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/** The post-hook sent after an answer, with what Claude did for it folded away; open while something in it waits for the user. */
function HookCard({ row, render }: { row: HookRow; render: (row: Row) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const shown = open || row.waiting;
  // A hook that came while the turn was at work has no work of its own: just the note, where it was sent.
  if (!row.rows.length) {
    return (
      <div className="hook-card">
        <div className="hook-card-head" style={{ cursor: "default" }}>
          <span className="auto-turn-dot" aria-hidden />
          <span className="hook-card-text">Post-hook: {row.text}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="hook-card">
      <button type="button" className="hook-card-head" aria-expanded={shown} onClick={() => setOpen(!open)} title={shown ? "Hide what Claude did" : "Show what Claude did"}>
        <span className="auto-turn-dot" aria-hidden />
        <span className="hook-card-text">Post-hook: {row.text}</span>
        <span className="hook-card-toggle">{shown ? "Hide" : "Show"}</span>
      </button>
      {shown && <div className="hook-card-body">{row.rows.map(render)}</div>}
    </div>
  );
}

/** The pictures a sent message took with it: they go with it again (see lib/sentPictures.ts). */
export interface SentWith {
  /** The message's own id: while its pictures are read, the chat can come to hold another conversation. */
  id: string;
  record: string;
  count: number;
}

/** What a sent prompt can do again: Edit puts it back in the box, Retry and Regenerate send it. Only offered when idle. */
export interface ResendHandlers {
  /** The box's draft for the message (see lib/paste.ts), to be put in front of what's typed. */
  onEdit: (draft: string, pictures?: SentWith) => void;
  onResend: (prompt: Resent) => void;
}

/** A sent message asked for again. */
export type Resent = { text: string; draft?: string; click?: boolean; pictures?: SentWith };

/** "Restore files to here" on a sent message: the project's files go back to how they were before it. */
export interface RestoreHandlers {
  /** The messages (by turn number) the chat has a restore point for. */
  points: ReadonlySet<number>;
  /** Why it can't be done now (Claude is working), or null. */
  blocked: string | null;
  onRestore: (turn: number) => void;
}

export interface StreamHandlers {
  /** `note`: what the user typed on a reproduce card, passed back to Claude; `answered`: AskUserQuestion's input with the answers; `remember`: an "Always allow…" rule to save. */
  onDecide: (id: string, allow: boolean, note?: string, answered?: Record<string, unknown>, remember?: NewRule) => void;
  onOpenFile: (path: string) => void;
  /** The test run a Bash step produced, if any, and how to show it in the Tests tab. */
  testRunFor?: (toolUseId: string) => TestRunItem | undefined;
  onOpenTestRun?: (id: string) => void;
  /** Stops a command the user ran from the chat box. */
  onStopShell?: (id: string) => void;
  /** Types the user's reply into a running command. */
  onShellInput?: (id: string, text: string) => void;
  /** In a chat with threads: the open thread of that name (null: none, e.g. closed since), and how to go to it. */
  threadNamed?: (name: string) => string | null;
  onOpenThread?: (slot: string) => void;
  /** The chat is its project's coordinator: a reply with a card is drawn as an update. */
  coordinator?: boolean;
}

interface Props extends StreamHandlers {
  items: ChatItem[];
  folder: string | null;
  /** Main chat only: wrap each prompt and its reply in a section. */
  sections?: boolean;
  /** The stream is still running, so its last turn's work shows live. */
  live?: boolean;
  /** Leaves out the raw work (see `rawWork`): the messages, the replies and how each turn ended still show. */
  hideWork?: boolean;
  /** Edit, Retry and Regenerate, where the chat can send again (not while a turn runs, not in Step by step). */
  resend?: ResendHandlers;
  restore?: RestoreHandlers;
  /** A message sent while the turn runs that the agent hasn't read: its row offers to stop the turn for it. */
  stopFor?: { id: string; onStop: () => void };
  /** The chat's own stream (not a page's or a step's): a deck Claude writes in it is drawn as a deck and answered here. */
  decks?: ChatDecks;
  /** With `sections`: what stands between its rows, where it happened. */
  cards?: InlineCard[];
}

/** What a thread's fold tucks away: tool steps, hook cards and requests already answered. The agent's short notes between steps are in the work's row (lib/activity.ts); its replies aren't. */
const rawWork = (row: Row) => row.type === "activity" || row.type === "hook" || (row.type === "permission" && row.decision !== null);

// Resending runs the work again, so the tooltip says so.
const RESTORE_TITLE = "Put the project's files back to how they were just before this message";
const REGENERATE_TITLE = "Sends the last prompt again. Files it changes and commands it runs happen again.";

export function ChatStream({ items, folder, sections, live = false, hideWork = false, resend, restore, stopFor, decks, cards, ...handlers }: Props) {
  const turns = useRef<TurnCache>(new WeakMap());
  const rows = groupTurns(items, live, turns.current);
  // Each turn's word ("Pondering…") comes from its prompt, so the live line and the thinking line agree.
  const verbFor = new Map<string, string>();
  // The prompt each reply (and its turn's note) answers: none for a reply Claude started on its own.
  const answering = new Map<string, UserRow | null>();
  let prompt = "start";
  let current: UserRow | null = null;
  // The latest answer: the reply after the last prompt, if nothing was sent since.
  let latest: string | null = null;
  for (const row of rows) {
    if (row.type === "user") {
      prompt = row.id;
      current = row.auto ? null : row;
      latest = null;
    } else if (row.type === "activity") verbFor.set(row.id, workingVerb(prompt));
    else if (row.type === "assistant") latest = row.id;
    if (row.type === "assistant" || row.type === "turn") answering.set(row.id, current);
  }
  // The reply still coming in: the last row, while the chat runs. It has nothing to copy or regenerate yet.
  const last = rows[rows.length - 1];
  const streaming = live && last?.type === "assistant" ? last.id : null;
  // Decks, closed as the phone closes them (Deck.swift's deckState): by the next message of yours that isn't a question about
  // one of its cards (its answers, when that message is them), or by Claude's next deck or page. Lantern's own notes (a
  // thread's report) don't close it: they aren't you moving on. Only the newest deck, still open, can be marked, while
  // Claude isn't working.
  const deckSent = new Map<string, string | null>();
  const closedDecks = new Set<string>();
  let newestDeck: string | null = null;
  if (decks) {
    let open: string | null = null;
    for (const row of rows) {
      if (row.type === "assistant" && parseHeading(row.text) !== null) {
        if (open) closedDecks.add(open);
        open = null;
        if (isDeckMessage(row.text)) {
          deckSent.set(row.id, null);
          open = newestDeck = row.id;
        }
      } else if (open && row.type === "user" && !row.auto && !askedAbout(row.text)) {
        if (isDeckAnswers(row.text)) deckSent.set(open, row.text);
        closedDecks.add(open);
        open = null;
      }
    }
  }
  const deckOpen = (id: string) => !!decks?.idle && id === newestDeck && !closedDecks.has(id) && id !== streaming;
  // Messages of the turn that's running: claude may not have written them down yet, so their pictures are asked for again.
  const unwritten = new Set<string>();
  if (live) for (let i = items.length - 1; i >= 0 && items[i].type !== "turn"; i--) unwritten.add(items[i].id);
  // Each row gets what it shows, not closures made here, so one that hasn't changed isn't drawn again while another streams.
  const render = (row: Row, picturesAbove = false): ReactNode => hideWork && rawWork(row) ? null : (
    <RowView key={row.id} picturesAbove={picturesAbove} waiting={unwritten.has(row.id)} row={row} folder={folder} verb={verbFor.get(row.id)} latest={row.id === latest} streaming={row.id === streaming} answers={answering.get(row.id)} resend={resend} restore={restore} onStopAndSend={stopFor?.id === row.id ? stopFor.onStop : undefined} {...(decks && deckSent.has(row.id) ? { deckSent: deckSent.get(row.id) ?? null, deckOpen: deckOpen(row.id), onSendDeck: decks.onSend } : {})} {...handlers} />
  );

  if (!sections) return <>{rows.map((row) => render(row))}</>;

  const placed = placeCards(rows, cards ?? []);
  const after = (i: number) => placed.get(i)?.map((card) => <Fragment key={card.key}>{card.node}</Fragment>);
  const indexOf = new Map(rows.map((row, i) => [row, i]));
  const breaks = timeBreaks(items);
  const sectionRows: Row[][] = [];
  for (const row of rows) {
    if (row.type === "user" || sectionRows.length === 0) sectionRows.push([row]);
    else sectionRows[sectionRows.length - 1].push(row);
  }
  return (
    <>
      {after(-1)}
      {sectionRows.map(([first, ...rest]) => {
        // Pictures sit above the words they went with.
        const head = first.type === "user" && !first.auto && wordsIn(first) ? first : null;
        return (
          <section key={first.id} className="turn-section" data-turn={first.id}>
            {breaks.has(first.id) && <TimeBreak at={breaks.get(first.id)!} />}
            {head && drawn(head, unwritten.has(head.id))}
            {head ? <div className="turn-head">{render(first, true)}</div> : render(first)}
            {after(indexOf.get(first)!)}
            {rest.map((row) => (
              <Fragment key={row.id}>
                {render(row)}
                {after(indexOf.get(row)!)}
              </Fragment>
            ))}
          </section>
        );
      })}
    </>
  );
}

interface RowProps extends StreamHandlers {
  row: Row;
  folder: string | null;
  /** An activity row's word for its turn. */
  verb?: string;
  /** A reply that is the latest answer, so it can be regenerated. */
  latest: boolean;
  /** The reply still streaming in: no actions under it until it is whole. */
  streaming?: boolean;
  /** The prompt a reply or a turn's note answers (null: none, for one Claude started on its own). */
  answers?: UserRow | null;
  resend?: ResendHandlers;
  restore?: RestoreHandlers;
  onStopAndSend?: () => void;
  /** A deck in the chat's own stream: the answers that sent it (null: not sent), whether it can be marked, how it is sent. */
  deckSent?: string | null;
  deckOpen?: boolean;
  onSendDeck?: (text: string) => void;
  /** A sent message's pictures are drawn above this row already. */
  picturesAbove?: boolean;
  /** A sent message whose turn still runs. */
  waiting?: boolean;
}

/** The same row as before, with the same everything else: nothing to draw again. */
function sameRowProps(a: RowProps, b: RowProps): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof RowProps)[]);
  return [...keys].every((k) => (k === "row" ? sameRow(a.row, b.row) : Object.is(a[k], b[k])));
}

/** Where the conversation was compacted: what came before it is a summary now. While it runs (a minute or so), it says so. */
function CompactLine({ state }: { state: "running" | "done" | "ended" }) {
  return (
    <div className={`compact-line ${state}`} role={state === "running" ? "status" : "note"}>
      {state === "running" && <span className="spinner" aria-hidden />}
      <span>{state === "running" ? "Compacting the chat…" : state === "done" ? "Chat compacted" : "Compacting stopped"}</span>
    </div>
  );
}

/** One row of the stream. A message streaming in redraws its own row; the hundreds before it stay as they are. */
const RowView = memo(function RowView({ row, folder, verb, latest, streaming = false, answers, resend, restore, onStopAndSend, deckSent, deckOpen = false, onSendDeck, picturesAbove = false, waiting = false, ...handlers }: RowProps) {
  const lead = useContext(LeadContext);
  const resendOf = (p: UserRow | null | undefined) => (resend && p ? () => resend.onResend({ text: p.text, draft: p.draft, click: p.click, pictures: sentWith(p) }) : undefined);
  switch (row.type) {
    case "user": {
      if (row.auto) {
        // A thread's report is a card of its own, as Claude's projects show one; other notes read as what happened.
        const parts = noteParts(row.text);
        const lines = parts.flatMap((p) => (p.kind === "line" ? [p] : []));
        return (
          <>
            {parts.map((p, i) => (p.kind === "report" ? <ReportCard key={i} name={p.name} message={p.message} error={p.error} at={row.at} slot={handlers.threadNamed?.(p.name) ?? null} onOpen={handlers.onOpenThread} /> : null))}
            {lines.length > 0 && (
              <div className="auto-turn" role="note">
                <span className="auto-turn-dot" aria-hidden />
                <span>{lines.map((line, i) => <NoteLine key={i} text={line.text} about={line.about} />)}</span>
              </div>
            )}
          </>
        );
      }
      // In a thread beside its chat, the coordinator's words are a line to open, not a bubble of the reader's own.
      const said = lead ? leadWords(row, lead.briefId) : null;
      if (said !== null) return <FromLead text={said} />;
      const actions: MessageAction[] = resend ? [{ label: "Edit", title: "Edit and send as a new message", onClick: () => {
        const draft = row.draft ?? draftOf(row.text);
        const sent = sentWith(row);
        if (sent) resend.onEdit(draft, sent);
        else resend.onEdit(draft);
      } }] : [];
      const turn = row.turn;
      if (restore && turn !== undefined && restore.points.has(turn)) {
        actions.push({ label: "Restore files to here", title: restore.blocked ?? RESTORE_TITLE, disabled: !!restore.blocked, onClick: () => restore.onRestore(turn) });
      }
      const words = wordsIn(row);
      return (
        <>
          {!picturesAbove && drawn(row, waiting)}
          {(words || !row.images) && (
            <div className="msg user">
              <UserText text={words} />
            </div>
          )}
          {/* Nothing names these pictures (an older message, or another provider's): only that they were sent is known. */}
          {!!row.images && !row.record && <SentNote count={row.images} />}
          {onStopAndSend && (
            <div className="msg-note">
              <button className="link-button" title="Stops the current work, so this is read now" onClick={onStopAndSend}>
                Stop and send
              </button>
            </div>
          )}
          <MessageActions text={words} align="end" actions={actions} />
        </>
      );
    }
    case "assistant": {
      if (onSendDeck && deckSent !== undefined)
        return (
          <>
            <ChatDeck id={row.id} text={row.text} prompt={answers?.text ?? null} sent={deckSent} canMark={deckOpen} live={streaming} onSend={onSendDeck} folder={folder} {...handlers} />
            {!streaming && row.at !== undefined && <MessageActions text="" align="start" at={row.at} />}
          </>
        );
      // A card that came before its words, in a chat that doesn't draw it: nothing to show yet.
      if (row.card && !handlers.coordinator && !row.text.trim()) return null;
      const regen = latest ? resendOf(answers) : undefined;
      const actions: MessageAction[] = regen ? [{ label: "Regenerate", title: REGENERATE_TITLE, onClick: regen }] : [];
      return (
        <>
          <div className={`msg assistant${streaming ? " streaming" : ""}`}>
            {handlers.coordinator && row.card ? (
              <>
                <UpdateCard card={row.card} find={handlers.threadNamed} onOpen={handlers.onOpenThread}>
                  {row.text.trim() ? <MdStream>{row.text}</MdStream> : null}
                </UpdateCard>
                {/* Its views stand under the card; their words are with the rest, under Details. */}
                <ReplyViews row={row} streaming={!!streaming} viewsOnly />
              </>
            ) : (
              <ReplyViews row={row} streaming={!!streaming} />
            )}
          </div>
          {!streaming && <MessageActions text={row.text} align="start" actions={actions} at={row.at} />}
        </>
      );
    }
    case "hook":
      return <HookCard row={row} render={(r) => <RowView key={r.id} row={r} folder={folder} latest={false} {...handlers} />} />;
    case "activity": {
      // Each thread the turn started is a line under the reply, and the way to it.
      const startedBy = (step: (typeof row.steps)[number]) => (step.name.endsWith("start_thread") && step.status === "done" ? startedThread(step.output, step.summary) : null);
      const started = row.steps.flatMap((s) => {
        const thread = startedBy(s);
        return thread ? [{ id: s.id, thread }] : [];
      });
      // Work that was only starting them is told by their lines.
      const onlyStarting = started.length > 0 && row.entries.every((e) => e.type === "tool" && startedBy(e));
      return (
        <>
          {!onlyStarting && <ActivityGroup steps={row.steps} entries={row.entries} live={row.live} verb={verb} folder={folder} {...handlers} />}
          {started.length > 0 && (
            <div className="thread-lines">
              {started.map(({ id, thread }) => (
                <StartedLine key={id} name={thread.name} where={thread.branch ?? (thread.shared ? "reads in this folder" : "in its own worktree")} find={handlers.threadNamed} onOpen={handlers.onOpenThread} />
              ))}
            </div>
          )}
        </>
      );
    }
    case "permission":
      return <PermissionCard item={row} onDecide={handlers.onDecide} />;
    case "turn":
      return <TurnNote item={row} onRetry={resendOf(answers)} />;
    case "compact":
      return <CompactLine state={row.state} />;
    case "shell":
      return <ShellBlock item={row} onStop={handlers.onStopShell} onInput={handlers.onShellInput} />;
  }
}, sameRowProps);
