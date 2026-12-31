import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type UIEvent, type WheelEvent } from "react";
import { AWAY_FROM_END, JumpToLatest } from "./JumpToLatest";
import { useSlot } from "../lib/slot";
import { recallScroll, rememberScroll } from "../lib/scrollMemory";
import { isGliding, isScrollKey, useGlide } from "../lib/glide";
import { anchorOf, kept, scrollToAnchor, type ChatAnchor } from "../lib/scrollAnchor";
import { hasPendingPrompt, type MergeProposal, type State } from "../store";
import { REVEAL_CARD, type InlineCard } from "../lib/inlineCards";
import { ReadyToMergeHost } from "./ReadyToMerge";
import { SuggestedThreads } from "./SuggestedThreads";
import { workingVerb } from "../lib/verbs";
import { agentName } from "../lib/provider";
import { ChatStream, type ResendHandlers, type StreamHandlers } from "./ChatStream";
import type { ChatDecks } from "./ChatDeck";
import { RestoreDialog } from "./RestoreDialog";
import { api, type RestoreResult } from "../api";
import { restoredFiles, restoreSummary, undoRestoreSummary, useRestorePoints } from "../lib/restorePoint";
import { sinceLabel } from "../lib/revert";
import { escapeSpent, PaneContext, somethingOver, useInKeyPane } from "../lib/pane";
import { PlanCard, Since } from "./PlanCard";
import { ALLOW_ARRIVE_MS } from "./PermissionCard";

const fromEndOf = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;
/** A key that takes the chat up. */
const isUpKey = (e: KeyboardEvent) => ["PageUp", "Home", "ArrowUp"].includes(e.key) || (e.key === " " && e.shiftKey);
/** How long after the reader's last wheel, touch or key a scroll still counts as theirs (a trackpad's glide goes on after the fingers lift). */
const READER_WINDOW_MS = 600;
/** This near its end a chat is at it: a trackpad and a zoomed page leave a pixel or two. */
const AT_END = 2;
/** How long the place where the end was still counts as reaching it. */
const END_MOVED_MS = 250;
/** Between two events of one move of the trackpad there is less than this: until then the chat is in the reader's hand. */
const IN_HAND_MS = 150;
/** More than this many arriving at once is a load (history, earlier turns), not something happening: it doesn't animate. */
const ENTER_AT_ONCE = 4;
/** What a row opens to, anywhere in a turn: it settles in as a new row does. */
const ENTERS = ".steps, .step-output, .file-changes, .step-children, .hook-card-body, .always-menu, .plan-body";

/** A thread's conversation longer than this many items starts with its work folded behind "Show the raw work". */
export const RAW_FOLD_AFTER = 8;

/** What "Restore files to here" tells the app: a restore was done or undone, so it can show it and say it to Claude. */
export interface RestoreEvents {
  onRestored: (since: string, result: RestoreResult, summary: string, files: { path: string; trashed: boolean }[]) => void;
  onUndone: (id: number, text: string) => void;
}

/** The last item that is `wanted`, looked for from the end (a long chat isn't copied for it on every render). */
function lastOf(items: State["items"], wanted: (it: State["items"][number]) => boolean) {
  for (let i = items.length - 1; i >= 0; i--) if (wanted(items[i])) return items[i];
  return undefined;
}

/** Loads the turns before the first one shown ("Show earlier messages"); resolves when they are in the chat. */
export type LoadEarlier = () => Promise<void>;

/**
 * `front`: the chat in front of the window (not a card on the canvas): Escape answers its waiting card. `onSendDeck`: how a
 * deck Claude wrote in this chat is answered (its marks, a question about a card); without it a deck stays markdown.
 */
export function ChatView({ state, resend, restore, stopFor, loadEarlier, front = false, outOfSight = false, onSendDeck, top, foldRaw = false, merges, ...handlers }: { state: State; /** The merges to answer in this chat, and the answered ones (see `visibleProposals`): the lead's, or a thread's own. */ merges?: MergeProposal[]; resend?: ResendHandlers; restore?: RestoreEvents; stopFor?: { id: string; onStop: () => void }; loadEarlier?: LoadEarlier; front?: boolean; /** Behind the side panel at full width, or a picture open from its box. */ outOfSight?: boolean; onSendDeck?: (text: string) => void; top?: ReactNode; foldRaw?: boolean } & StreamHandlers) {
  const scroller = useRef<HTMLDivElement>(null);
  // Back in this chat: where you left it; at the end if you were there (or it's new). Kept as a place in the chat, not
  // pixels, since the same chat shows at other widths (its card on the canvas, the chat itself, a resized pane).
  const slot = useSlot();
  // "Restore files to here": the messages it is offered on, the one whose dialog is open, and what Undo failed with.
  const points = useRestorePoints(slot, !!restore && !!state.folder, state.items, state.status);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [undoFailed, setUndoFailed] = useState<string | null>(null);
  const blocked = state.status === "running" ? "Wait for Claude to finish before restoring files." : state.status === "starting" ? "Claude isn't ready yet." : null;
  // The same object while nothing in it changes, so the messages that offer it aren't drawn again for every word streamed.
  const canRestore = !!restore;
  // Decks are answered while Claude isn't working and nothing waits for an answer. The same object while that holds, so a
  // deck isn't drawn again for every word streamed; the latest send function is called through a ref.
  const sendDeck = useRef(onSendDeck);
  sendDeck.current = onSendDeck;
  const deckIdle = state.status === "idle" && !hasPendingPrompt(state.items);
  const canSendDecks = !!onSendDeck;
  const decks = useMemo<ChatDecks | undefined>(() => (canSendDecks ? { idle: deckIdle, onSend: (text) => sendDeck.current?.(text) } : undefined), [canSendDecks, deckIdle]);
  const restoreRows = useMemo(() => (canRestore ? { points, blocked, onRestore: setConfirming } : undefined), [canRestore, points, blocked]);
  const undoRestore = () => {
    const undo = state.restoreUndo;
    if (!undo || !restore) return;
    setUndoFailed(null);
    api.undoRestore(slot, undo.id).then(
      (result) => restore.onUndone(undo.id, undoRestoreSummary(result)),
      (e) => setUndoFailed(String(e)),
    );
  };
  const left = recallScroll<ChatAnchor | -1>(`${slot}:chat`);
  // Following the end: it stops at the reader's first step up, however small, and starts again only at the very end (or by the
  // pill, or a message of theirs). A distance under which it goes on would snap a slow trackpad scroll back with every word
  // that streams in, before it could get clear; only a flick would leave.
  const following = useRef(left === undefined || left === -1);
  // Where the last scroll left the chat, which says which way the next one goes; and where its end was last seen, with where it
  // had been until a moment ago: the browser stops a scroll at the end it knows, which a reply being written has moved by then.
  const lastTop = useRef(0);
  const lastEnd = useRef(Infinity);
  const pastEnds = useRef<{ end: number; until: number }[]>([]);
  const seeEnd = (end: number) => {
    if (end === lastEnd.current) return;
    const now = performance.now();
    pastEnds.current = [...pastEnds.current.filter((p) => now - p.until < END_MOVED_MS), { end: lastEnd.current, until: now }];
    lastEnd.current = end;
  };
  const anchor = useRef<ChatAnchor | null>(left === undefined || left === -1 ? null : { ...left });
  // While it is being put back, the scrolling that does it isn't the user's: it mustn't move the place.
  const restoring = useRef(anchor.current !== null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !anchor.current) return;
    const place = anchor.current;
    scrollToAnchor(el, place);
    // Again once what renders a moment later (code, diagrams) has its height.
    const frame = requestAnimationFrame(() => {
      if (restoring.current) scrollToAnchor(el, place);
      restoring.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  // Where the chat is meant to be (at its end, or at a place in it) is the reader's to say, and only the reader's: by the
  // wheel or trackpad, a finger, the keys, the scrollbar, or the pill. The browser scrolls the chat by itself too, whenever
  // the layout changes under it (it grew, it was resized, it was clamped, it came back from another view), and read as the
  // reader's those scrolls said "you scrolled up" and made the middle of the chat the place to come back to. So a scroll
  // with no input of theirs just before it never changes what is meant.
  const lastInput = useRef(-Infinity);
  const lastWheel = useRef(-Infinity);
  const dragging = useRef(false);
  const byHand = () => {
    restoring.current = false;
    lastInput.current = performance.now();
  };
  // The reader starts up: what streams in from here on, even before the browser says the chat has moved, leaves it alone.
  const settle = useRef<number | undefined>(undefined);
  const stepUp = () => {
    const el = scroller.current;
    if (!el || el.scrollTop <= 0 || !following.current) return;
    following.current = false;
    window.clearTimeout(settle.current);
    // The browser may have moved the chat before it said so here: then this is where they are.
    if (el.scrollTop < lastEnd.current - AT_END) {
      hold(el);
      showPill(el);
      return;
    }
    // Till a scroll says it has moved: when none comes (what is under the pointer scrolled instead) the end is still meant.
    settle.current = window.setTimeout(() => {
      if (following.current) return;
      following.current = true;
      anchor.current = null;
      toEnd(el);
    }, READER_WINDOW_MS);
  };
  /** The place the chat is at is the one to keep, now and for coming back (then without the page's elements, see `kept`). */
  const hold = (el: HTMLElement) => {
    anchor.current = anchorOf(el);
    rememberScroll<ChatAnchor | -1>(`${slot}:chat`, anchor.current ? kept(anchor.current) : -1);
  };
  const onWheel = (e: WheelEvent) => {
    byHand();
    lastWheel.current = performance.now();
    if (e.deltaY < 0) stepUp();
  };
  useEffect(() => () => window.clearTimeout(settle.current), []);
  useEffect(() => {
    const release = () => (dragging.current = false);
    // The keys that scroll the chat (Page Up, Home, the arrows) go to the page, not to the chat, which has no focus of its own:
    // heard here, so a reader paging up isn't pulled back down by the next word. Not while typing, where they move the caret.
    const keys = (e: KeyboardEvent) => {
      if (!isScrollKey(e)) return;
      byHand();
      if (isUpKey(e)) stepUp();
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("keydown", keys);
    };
  }, []);
  // Following the end: the chat is put there, and that is what is remembered for coming back (never an older place).
  // Not while a glide is on its way there: it would be cut off by the next word.
  const toEnd = (el: HTMLElement) => {
    if (!isGliding(el)) el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
    seeEnd(el.scrollHeight - el.clientHeight);
    rememberScroll<ChatAnchor | -1>(`${slot}:chat`, -1);
  };
  // The pill to get back to the end: whenever the chat isn't following it, however near it is.
  const [away, setAway] = useState(false);
  const showPill = (el: HTMLElement) => setAway(fromEndOf(el) > (following.current ? AWAY_FROM_END : AT_END));
  const glide = useGlide();
  // The pill: to the end in a short glide (lib/glide.ts), following from here on. The reader's hand on it stops it where
  // it is, and nothing follows from there.
  const jump = () => {
    const el = scroller.current;
    if (!el) return;
    following.current = true;
    anchor.current = null;
    restoring.current = false;
    // The glide's own scrolls are nobody's, however soon after a wheel it was asked for.
    lastInput.current = -Infinity;
    rememberScroll<ChatAnchor | -1>(`${slot}:chat`, -1);
    glide.to(el, () => {
      if (fromEndOf(el) <= 1) return;
      following.current = false;
      hold(el);
      setAway(true);
    });
  };
  // Your own message goes to the end, even if you'd scrolled up to read: you're following what you just sent.
  const lastSent = (items: State["items"]) => lastOf(items, (it) => it.type === "user" && !it.auto)?.id;
  const sent = useRef(lastSent(state.items));
  // Only the chat scrolls: scrollIntoView would scroll the page around it too, and slide the whole app out of the window.
  // Before the frame is drawn: the height it reads is the layout the frame needs anyway. Read after the frame (an effect),
  // it laid the chat out a second time for every word a streaming agent added.
  useLayoutEffect(() => {
    const el = scroller.current;
    const id = lastSent(state.items);
    // Sent from further up: down to it in a glide, as by the pill. At the end already, or a chat just loading: at once.
    let fromAbove = false;
    if (id !== sent.current) {
      fromAbove = !following.current && !!id && !!sent.current;
      sent.current = id;
      following.current = true;
    }
    if (fromAbove) jump();
    else if (following.current && el) toEnd(el);
  }, [state.items, state.thinking, state.todos]);
  // Older turns put in above what is on screen: the turn that was at the top stays there (the browser doesn't hold the
  // place by itself when content appears above it).
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const loadingEarlierRef = useRef(false);
  loadingEarlierRef.current = loadingEarlier;
  const earlierTurns = useRef(state.earlierTurns);
  // With no turn to hold on to (the view above the first one), the distance from the end is kept instead.
  const fromEnd = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (state.earlierTurns < earlierTurns.current && el) {
      if (anchor.current) scrollToAnchor(el, anchor.current);
      else if (fromEnd.current !== null) el.scrollTop = el.scrollHeight - fromEnd.current;
    }
    earlierTurns.current = state.earlierTurns;
  }, [state.earlierTurns]);
  const showEarlier = () => {
    const el = scroller.current;
    if (!loadEarlier || !el || loadingEarlier) return;
    glide.stop();
    // Where it is now is what is kept, whether or not it was scrolled away from the end.
    following.current = false;
    anchor.current = anchorOf(el);
    fromEnd.current = el.scrollHeight - el.scrollTop;
    setLoadingEarlier(true);
    loadEarlier().finally(() => setLoadingEarlier(false));
  };
  // The chat box grows as you type, which makes this area shorter without scrolling it: stay at the end if you were
  // there, so the box doesn't end up over the last lines. Resized elsewhere (a wider pane, a card made bigger), it keeps
  // the place you were reading, which the same pixels no longer are.
  // And what is in it grows too, a moment after the chat shows: code gets its colours, a diagram is drawn in place of its
  // text, a picture loads. A chat opened at its end goes to the end once, so without this it would end up somewhere in the
  // middle once those arrive (back from another chat or canvas, that is what happened).
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let resting: number | undefined;
    let frame = 0;
    // What is kept is put back where it was, and remembered again: what grew above the place has moved it down its row.
    const putBack = () => {
      window.clearTimeout(resting);
      cancelAnimationFrame(frame);
      if (following.current || !anchor.current) return;
      // In the reader's hand the chat isn't put anywhere, which would end their move: once it rests. In a frame, which first
      // tells of any scroll still to be heard here: before that, the place kept is an older one.
      const left = IN_HAND_MS - (performance.now() - lastWheel.current);
      if (left > 0) resting = window.setTimeout(() => (frame = requestAnimationFrame(putBack)), left);
      else if (scrollToAnchor(el, anchor.current)) rememberScroll<ChatAnchor | -1>(`${slot}:chat`, kept(anchor.current));
    };
    const observer = new ResizeObserver(() => {
      seeEnd(el.scrollHeight - el.clientHeight);
      if (following.current) return toEnd(el);
      showPill(el);
      putBack();
    });
    // Border box: any change in a turn's size counts, not only its content's.
    const watch = () => Array.from(el.children).forEach((child) => observer.observe(child, { box: "border-box" }));
    observer.observe(el);
    watch();
    // A turn added later is watched too.
    const added = typeof MutationObserver === "undefined" ? null : new MutationObserver(watch);
    added?.observe(el, { childList: true });
    return () => {
      window.clearTimeout(resting);
      cancelAnimationFrame(frame);
      observer.disconnect();
      added?.disconnect();
    };
  }, []);
  // What arrives while you watch settles in (`.chat .enter` in styles.css): a turn, a row of one, a card answered into its
  // line, what a step opens to. Marked here as it lands, never what the chat was first drawn with, nor a load of many at once
  // (a chat's history coming in, earlier turns shown): those would all move together.
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof MutationObserver === "undefined") return;
    const arrivals = new MutationObserver((records) => {
      if (loadingEarlierRef.current) return;
      // Only what would settle in counts (not the words and colours a streaming reply adds inside itself).
      const entering = records
        .flatMap((r) => Array.from(r.addedNodes))
        .filter((n): n is HTMLElement => n instanceof HTMLElement)
        .filter((n) => (n.parentElement === el ? n.classList.contains("turn-section") : !!n.parentElement?.classList.contains("turn-section") || n.matches(ENTERS)));
      // A turn arrives alone: more than one at once, or many rows, is a load (a woken chat's history, however short).
      const turns = entering.filter((n) => n.parentElement === el).length;
      if (turns > 1 || entering.length > ENTER_AT_ONCE) return;
      for (const node of entering) node.classList.add("enter");
    });
    arrivals.observe(el, { childList: true, subtree: true });
    return () => arrivals.disconnect();
  }, []);
  // A merge asked for from elsewhere (the thread's header, its menu) comes to the middle, and the chat stays there.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const reveal = (e: Event) => {
      following.current = false;
      (e.target as HTMLElement).scrollIntoView?.({ block: "center" });
      lastTop.current = el.scrollTop;
      hold(el);
      showPill(el);
    };
    el.addEventListener(REVEAL_CARD, reveal);
    return () => el.removeEventListener(REVEAL_CARD, reveal);
  }, []);
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const fromEnd = fromEndOf(el);
    const by = el.scrollTop - lastTop.current;
    // At the end, or where it was when the reader got there: a reply being written moves it on under them.
    const now = performance.now();
    const ends = [lastEnd.current, ...pastEnds.current.filter((p) => now - p.until < END_MOVED_MS).map((p) => p.end)];
    const atEnd = fromEnd <= AT_END || ends.some((end) => Math.abs(el.scrollTop - end) <= AT_END);
    lastTop.current = el.scrollTop;
    seeEnd(el.scrollHeight - el.clientHeight);
    // Not the reader's (see byHand): the pill still tells how far from the end it is, and nothing else changes.
    if (restoring.current || isGliding(el) || (!dragging.current && performance.now() - lastInput.current > READER_WINDOW_MS)) return showPill(el);
    if (by > 0 && atEnd) following.current = true;
    // (Going up and still at the end is the browser's: the bounce after a flick down, or a chat that got shorter.)
    else if (by < 0 && fromEnd >= 1) {
      following.current = false;
      window.clearTimeout(settle.current);
    }
    showPill(el);
    if (!following.current) return hold(el);
    // -1: at the end, so coming back follows the end even if it grew meanwhile.
    anchor.current = null;
    rememberScroll<ChatAnchor | -1>(`${slot}:chat`, -1);
  };
  // For the whole turn, until Claude is fully done: a line at the bottom with the turn's word, like Claude Code's
  // spinner under its output.
  const prompt = lastOf(state.items, (it) => it.type === "user");
  // A worker whose worktree is being set up hasn't started: nothing is thinking yet.
  const thinkingLine = state.status === "running" && !state.setup;
  // A card waiting for your answer: Claude isn't working, it's waiting for you, and the line under the chat says so.
  const waiting = thinkingLine && hasPendingPrompt(state.items);
  // Escape answers No to the one card waiting, as Deny does: never Allow, which only a click or a key on the card itself
  // gives. Not while typing (a word in the box, an open menu), nor in a dialog, nor once something else took the key.
  const denyNow = useRef<(() => void) | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // The work in a thread's long conversation sits behind "Show the raw work" under its story header; what was said, and a card
  // waiting for an answer, always show.
  const [rawShown, setRawShown] = useState(false);
  const rawSteps = foldRaw && state.items.length > RAW_FOLD_AFTER ? state.items.filter((it) => it.type === "tool").length : 0;
  const folded = rawSteps > 0 && !rawShown && !hasPendingPrompt(state.items);
  const pending = front && hasPendingPrompt(state.items) ? state.items.filter((it) => it.type === "permission" && it.decision === null) : [];
  // A thread beside its chat has its checklist in the conversation and says how long the turn has run. Escape there only
  // goes back to the list (ThreadPane), and never denies.
  const beside = useContext(PaneContext) === "side";
  const alone = !beside && !outOfSight && pending.length === 1 ? pending[0].id : null;
  denyNow.current = alone ? () => handlers.onDecide(alone, false) : null;
  // When that request came into sight (again, after being out of it). An Escape pressed just after was on its way before
  // that (as for ⌘⏎, PermissionCard).
  const arrived = useRef<{ id: string; at: number } | null>(null);
  if ((arrived.current?.id ?? null) !== alone) arrived.current = alone ? { id: alone, at: Date.now() } : null;
  const mine = useInKeyPane();
  const turnAt = beside ? lastOf(state.items, (it) => it.type === "user" && !it.midTurn) : undefined;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.repeat || escapeSpent() || e.defaultPrevented || !denyNow.current || !mine()) return;
      if (Date.now() - arrived.current!.at < ALLOW_ARRIVE_MS) return;
      // Only from the chat itself (with the request docked where its box is), its empty box, or nowhere in particular (the
      // page): never from another pane's editor, a field with words in it, or anything open over the chat.
      const t = e.target instanceof HTMLElement ? e.target : null;
      const page = !t || t === document.body;
      const emptyBox = t?.tagName === "TEXTAREA" && !!t.closest(".composer") && (t as HTMLTextAreaElement).value === "";
      const inChat = !!t && (!!wrap.current?.contains(t) || !!t.closest(".permission-dock")) && !t.isContentEditable && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if (!(page || emptyBox || inChat)) return;
      if (somethingOver()) return;
      e.preventDefault();
      denyNow.current();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  const cards: InlineCard[] = (merges ?? []).map((p) => ({ key: `merge:${p.worker}:${p.branch}`, at: p.at, after: p.after, node: <ReadyToMergeHost proposal={p} /> }));
  if (state.suggestedAt) cards.push({ key: "suggested", ...state.suggestedAt, node: <SuggestedThreads lead={slot} suggestions={state.suggestions} /> });
  return (
    <div className={`chat-wrap${waiting ? " waiting" : ""}`} ref={wrap}>
      {state.restoreUndo && (
        <div className="restore-undo" role="status">
          <span className="revert-undo-text">{undoFailed ?? state.restoreUndo.summary}</span>
          <span className="revert-undo-note">Undo lasts until your next message or until you quit Lantern.</span>
          <button className="ghost" onClick={undoRestore} disabled={!!blocked}>
            Undo restore
          </button>
        </div>
      )}
      <div
        className="chat"
        ref={scroller}
        onScroll={onScroll}
        onWheel={onWheel}
        onPointerDown={() => {
          // The scrollbar is dragged with the pointer down: those scrolls are the reader's however long it takes.
          dragging.current = true;
          byHand();
        }}
        onKeyDown={byHand}
        onTouchStart={byHand}
        onTouchMove={byHand}
      >
        {top}
        {folded && (
          <button type="button" className="story-fold" aria-expanded={false} onClick={() => setRawShown(true)}>
            Show the raw work
            <span className="story-fold-count">{rawSteps === 1 ? "1 step" : `${rawSteps} steps`}</span>
          </button>
        )}
        {rawShown && rawSteps > 0 && (
          <button type="button" className="story-fold" aria-expanded onClick={() => setRawShown(false)}>
            Hide the raw work
          </button>
        )}
        {state.earlierTurns > 0 && loadEarlier && (
          <button className="earlier-bar" onClick={showEarlier} disabled={loadingEarlier}>
            {loadingEarlier ? "Loading…" : "Show earlier messages"}
            <span className="earlier-count">{state.earlierTurns === 1 ? "1 earlier turn" : `${state.earlierTurns} earlier turns`}</span>
          </button>
        )}
        {state.items.length === 0 && !state.thinking && <div className="empty">{`What should ${agentName(state.provider)} work on?`}</div>}
        <ChatStream items={state.items} folder={state.folder} sections live={state.status === "running"} hideWork={folded} resend={resend} restore={restoreRows} stopFor={stopFor} decks={decks} cards={cards} {...handlers} />
        {beside && !folded && <PlanCard todos={state.todos} />}
        {waiting ? (
          <div className="activity waiting-line" role="status">
            <span className="activity-line">
              <span className="waiting-dot" aria-hidden />
              <span className="activity-text">Waiting for your answer</span>
            </span>
          </div>
        ) : thinkingLine && (
          <div className="activity live thinking-line" role="status" aria-label={`${agentName(state.provider)} is thinking`}>
            <span className="activity-line">
              <span className="spinner" aria-hidden />
              <span className="activity-text">{workingVerb(prompt?.id ?? "start")}</span>
              {turnAt?.type === "user" && turnAt.at !== undefined && <Since at={turnAt.at} />}
            </span>
          </div>
        )}
      </div>
      <JumpToLatest show={away} onJump={jump} />
      {confirming !== null && restore && (
        <RestoreDialog
          slot={slot}
          folder={state.folder}
          turn={confirming}
          since={sinceLabel(state.items, "turn", confirming)}
          blocked={blocked}
          onCancel={() => setConfirming(null)}
          onDone={(result) => {
            const since = sinceLabel(state.items, "turn", confirming);
            setConfirming(null);
            setUndoFailed(null);
            restore.onRestored(since, result, restoreSummary(result, since), restoredFiles(result));
          }}
        />
      )}
    </div>
  );
}
