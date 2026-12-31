import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from "react";
import { AWAY_FROM_END, JumpToLatest } from "./JumpToLatest";
import { useSlot } from "../lib/slot";
import { recallScroll, rememberScroll } from "../lib/scrollMemory";
import { isGliding, isScrollKey, useGlide } from "../lib/glide";
import { anchorOf, kept, scrollToAnchor, type ChatAnchor } from "../lib/scrollAnchor";
import { hasPendingPrompt, type State } from "../store";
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

/** How long after the reader's last wheel, touch or key a scroll still counts as theirs (a trackpad's glide goes on after the fingers lift). */
const READER_WINDOW_MS = 600;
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
export function ChatView({ state, resend, restore, stopFor, loadEarlier, front = false, outOfSight = false, onSendDeck, top, foldRaw = false, ...handlers }: { state: State; resend?: ResendHandlers; restore?: RestoreEvents; stopFor?: { id: string; onStop: () => void }; loadEarlier?: LoadEarlier; front?: boolean; /** Behind the side panel at full width, or a picture open from its box. */ outOfSight?: boolean; onSendDeck?: (text: string) => void; top?: ReactNode; foldRaw?: boolean } & StreamHandlers) {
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
  const nearBottom = useRef(left === undefined || left === -1);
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
  const dragging = useRef(false);
  const byHand = () => {
    restoring.current = false;
    lastInput.current = performance.now();
  };
  useEffect(() => {
    const release = () => (dragging.current = false);
    // The keys that scroll the chat (Page Up, Home, the arrows) go to the page, not to the chat, which has no focus of its own:
    // heard here, so a reader paging up isn't pulled back down by the next word. Not while typing, where they move the caret.
    const keys = (e: KeyboardEvent) => {
      if (isScrollKey(e)) byHand();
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
    rememberScroll<ChatAnchor | -1>(`${slot}:chat`, -1);
  };
  // Scrolled up from the end: the pill to get back.
  const [away, setAway] = useState(false);
  const glide = useGlide();
  // The pill: to the end in a short glide (lib/glide.ts), following from here on. The reader's hand on it stops it where
  // it is, and nothing follows from there.
  const jump = () => {
    const el = scroller.current;
    if (!el) return;
    nearBottom.current = true;
    anchor.current = null;
    restoring.current = false;
    // The glide's own scrolls are nobody's, however soon after a wheel it was asked for.
    lastInput.current = -Infinity;
    rememberScroll<ChatAnchor | -1>(`${slot}:chat`, -1);
    glide.to(el, () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= 1) return;
      nearBottom.current = false;
      anchor.current = anchorOf(el);
      rememberScroll<ChatAnchor | -1>(`${slot}:chat`, anchor.current ? kept(anchor.current) : -1);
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
      fromAbove = !nearBottom.current && !!id && !!sent.current;
      sent.current = id;
      nearBottom.current = true;
    }
    if (fromAbove) jump();
    else if (nearBottom.current && el) toEnd(el);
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
    nearBottom.current = false;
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
    const observer = new ResizeObserver(() => {
      if (nearBottom.current) toEnd(el);
      // Remembered again: what grew above the place has moved it down its row.
      else if (anchor.current && scrollToAnchor(el, anchor.current)) rememberScroll<ChatAnchor | -1>(`${slot}:chat`, kept(anchor.current));
    });
    // Border box: any change in a turn's size counts, not only its content's.
    const watch = () => Array.from(el.children).forEach((child) => observer.observe(child, { box: "border-box" }));
    observer.observe(el);
    watch();
    // A turn added later is watched too.
    const added = typeof MutationObserver === "undefined" ? null : new MutationObserver(watch);
    added?.observe(el, { childList: true });
    return () => {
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
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const fromEnd = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAway(fromEnd > AWAY_FROM_END);
    if (restoring.current || isGliding(el)) return;
    // Not the reader's (see byHand): the pill still tells how far from the end it is, and nothing else changes.
    if (!dragging.current && performance.now() - lastInput.current > READER_WINDOW_MS) return;
    // The same line as the pill's: following stops exactly where the way back shows, with no stretch where neither does.
    nearBottom.current = fromEnd <= AWAY_FROM_END;
    anchor.current = nearBottom.current ? null : anchorOf(el);
    // -1: at the end, so coming back follows the end even if it grew meanwhile.
    // Kept for coming back, without the page's elements (they are gone by then, and held would keep the old page alive).
    rememberScroll<ChatAnchor | -1>(`${slot}:chat`, anchor.current ? kept(anchor.current) : -1);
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
        onWheel={byHand}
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
        <ChatStream items={state.items} folder={state.folder} sections live={state.status === "running"} hideWork={folded} resend={resend} restore={restoreRows} stopFor={stopFor} decks={decks} {...handlers} />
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
