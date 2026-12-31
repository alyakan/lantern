import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { RestoreResult } from "../api";
import { ArchitecturePane } from "../lib/architecturePane";
import { FileLinksProvider } from "../lib/fileLinks";
import { focusPane, PaneContext, somethingOver, useSidePaneUp } from "../lib/pane";
import { steers } from "../lib/midTurn";
import { useDismiss } from "../lib/useDismiss";
import { still } from "../lib/still";
import { storyKeyOf } from "../lib/story";
import { providerIdOf } from "../lib/provider";
import { SlotContext } from "../lib/slot";
import type { ThreadsView } from "../lib/threads";
import type { ChatItem, MergeProposal, State } from "../store";
import type { NewRule } from "../types";
import { AgentMenu, type AgentMenuItem } from "./AgentMenu";
import type { Resent, SentWith } from "./ChatStream";
import { ChatView } from "./ChatView";
import { ErrorBoundary } from "./ErrorBoundary";
import { LeadContext } from "./FromLead";
import { docksInPlaceOfBox, PermissionCard } from "./PermissionCard";
import { DockedPrompt } from "./QuestionCard";
import { revealMerge } from "../lib/inlineCards";
import { visibleProposals } from "../lib/threads";
import { threadState } from "./ThreadsPane";
import { ThreadStory, useThreadStory } from "./ThreadStory";

// Drawn again only when what they show changes: a word streaming into the chat beside draws nothing here (lib/still.tsx).
const Chat = still(ChatView, ["testRunFor"]);
const Docked = still(PermissionCard);

/**
 * What a thread open in the side panel asks the app to do. Every one names the chat it is for first, so nothing typed or
 * answered in the panel can reach the chat beside it.
 */
export type PaneActions = {
  decide: (slot: string, id: string, allow: boolean, note?: string, answered?: Record<string, unknown>, remember?: NewRule) => void;
  send: (slot: string, text: string, draft?: string) => void;
  click: (slot: string, text: string) => void;
  stop: (slot: string) => void;
  openFile: (slot: string, path: string, line: number | null) => void;
  openTestRun: (slot: string, id: string) => void;
  openThread: (slot: string) => void;
  stopShell: (slot: string, id: string) => void;
  shellInput: (slot: string, id: string, text: string) => void;
  edit: (slot: string, draft: string, pictures?: SentWith) => void;
  /** Retry and Regenerate: the message again, with any pictures it went with. */
  resend: (slot: string, message: Resent) => void;
  loadEarlier: (slot: string) => Promise<void>;
  restored: (slot: string, since: string, result: RestoreResult, summary: string, files: { path: string; trashed: boolean }[]) => void;
  restoreUndone: (slot: string, id: number, text: string) => void;
};

interface Props {
  slot: string;
  state: State;
  /** The lead's threads, for this one's name and state. */
  view: ThreadsView | null;
  name: string;
  /** The lead's proposal to merge this thread's branch, when there is one. */
  proposal?: MergeProposal;
  actions: PaneActions;
  /** The thread's own message box. */
  composer: ReactNode;
  /** A picture is open from that box: it stays until the picture is shut, and then the request takes its place. */
  viewing?: boolean;
  /** Its setup card, run panel and the like, above the box. */
  extras?: ReactNode;
  onBack: () => void;
  onOpenFull: () => void;
  onResolve: (resolved: boolean) => void;
  /** Said while it is drawn (and taken back when it isn't): what is on screen is read, awake and not asked about twice. */
  onShown: (slot: string | null) => void;
  /** True once, when the user just opened it: the cursor goes into its box. */
  takeFocus: () => boolean;
  /** Its conversation starts with the brief it was given (not a chat the user moved under the coordinator). */
  briefed?: boolean;
  /** Just opened from the list or the chat: it slides in. */
  pushed?: boolean;
  onSettled?: () => void;
}

/** A thread open in the side panel, in place of the list of threads: a whole chat with a box of its own, beside its lead's. */
export function ThreadPane({ slot, state, view, name, proposal, actions, composer, viewing = false, extras, onBack, onOpenFull, onResolve, onShown, takeFocus, briefed = false, pushed, onSettled }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [about, setAbout] = useState(false);
  useSidePaneUp();
  useEffect(() => {
    onShown(slot);
    return () => onShown(null);
  }, [slot]);
  useEffect(() => {
    if (takeFocus()) focusPane("side");
  }, [slot]);

  const handlers = useMemo(
    () => ({
      onDecide: (id: string, allow: boolean, note?: string, answered?: Record<string, unknown>, remember?: NewRule) => actions.decide(slot, id, allow, note, answered, remember),
      onOpenFile: (path: string) => actions.openFile(slot, path, null),
      onOpenTestRun: (id: string) => actions.openTestRun(slot, id),
      onStopShell: (id: string) => actions.stopShell(slot, id),
      onShellInput: (id: string, text: string) => actions.shellInput(slot, id, text),
      onOpenThread: (to: string) => actions.openThread(to),
      // A thread starts none of its own.
      threadNamed: () => null,
    }),
    [slot, actions],
  );
  const runs = state.testRuns;
  const testRunFor = useCallback((id: string) => runs.find((r) => r.id === id), [runs]);
  const resend = useMemo(
    () => ({
      onEdit: (draft: string, pictures?: SentWith) => actions.edit(slot, draft, pictures),
      onResend: (p: Resent) => actions.resend(slot, p),
    }),
    [slot, actions],
  );
  const notRead = state.status === "running" && !state.stopRequested && steers(providerIdOf(state.provider)) ? state.items.filter((it) => it.type === "user" && !it.auto && state.unheard.includes(it.id)).map((it) => it.id).pop() : undefined;
  const restore = state.folder
    ? {
        onRestored: (since: string, result: RestoreResult, summary: string, files: { path: string; trashed: boolean }[]) => actions.restored(slot, since, result, summary, files),
        onUndone: (id: number, text: string) => actions.restoreUndone(slot, id, text),
      }
    : undefined;

  const docked = state.items.find((it): it is Extract<ChatItem, { type: "permission" }> => it.type === "permission" && docksInPlaceOfBox(it)) ?? null;
  // Cards decks need the whole window (see App's StepsView).
  const asCards = state.mode === "steps" && state.items.length > 0;
  const { row, group, word, mark } = threadState(view, slot, state);
  const briefId = briefed && state.earlierTurns === 0 ? (state.items.find((it) => it.type === "user")?.id ?? null) : null;
  const lead = useMemo(() => ({ briefId }), [briefId]);
  const ready = proposal && proposal.status !== "declined" ? { label: proposal.status === "merged" ? "Merged: tidy up…" : "Ready to merge…", run: () => void (revealMerge(slot, root.current ?? undefined) || onOpenFull()) } : null;
  const items: AgentMenuItem[] = [
    { key: "full", label: "Open in full", run: onOpenFull },
    { key: "about", label: "About this thread", run: () => setAbout(true) },
    ...(ready ? [{ key: "merge", ...ready }] : []),
    ...(row ? [group === "resolved" ? { key: "reopen", label: "Reopen", run: () => onResolve(false) } : { key: "resolve", label: "Resolve", run: () => onResolve(true) }] : []),
  ];

  // What ended it, said where its box is.
  const over = proposal?.status === "merged" ? "Its branch is merged." : state.leadStopped ? "The coordinator stopped this thread." : state.status === "ended" && !state.banner ? "This thread has stopped." : null;

  // Escape goes back to the list, from the thread's empty box or from the request standing where the box is. In here it
  // never stops the work, and never answers a request.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLTextAreaElement;
    // With its story open, Escape is the story's.
    if (about || e.key !== "Escape" || e.repeat || e.defaultPrevented) return;
    // A picture open large, or any other window over this one, has this Escape.
    if (document.querySelector("dialog[open]")) return;
    const emptyBox = t.tagName === "TEXTAREA" && !!t.closest(".composer-box") && t.value === "";
    // Not from a field, nor with something open over the card: that Escape is theirs.
    const request = !!t.closest(".question-dock-wrap") && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !somethingOver();
    if (!emptyBox && !request) return;
    e.preventDefault();
    onBack();
  };

  return (
    <div className={`thread-pane${pushed ? " pushed" : ""}`} data-pane="side" ref={root} onKeyDown={onKeyDown} onAnimationEnd={pushed ? (e) => e.target === e.currentTarget && onSettled?.() : undefined}>
      <div className="thread-pane-head">
        <button type="button" className="thread-pane-back" aria-label="Back to the threads" title="Back to the threads (Esc in the empty box)" onClick={onBack}>
          <svg width="12" height="12" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M6.5 1.5 3 5l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <h2 className="thread-pane-name">
          <button type="button" className="thread-pane-about" aria-expanded={about} title="About this thread" onPointerDown={(e) => e.stopPropagation()} onClick={() => setAbout((v) => !v)}>
            <span>{name}</span>
            <span className="thread-pane-chev" aria-hidden />
          </button>
        </h2>
        <span className="thread-pane-state">
          {mark}
          {word}
        </span>
        <button
          type="button"
          className="pane-more thread-pane-more"
          aria-label={`More about ${name}`}
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 200, y: r.bottom + 6 });
          }}
        >
          ⋯
        </button>
        {menu && createPortal(<AgentMenu name={name} fit x={menu.x} y={menu.y} items={items.map((it) => ({ ...it, run: () => (setMenu(null), it.run()) }))} onDismiss={() => setMenu(null)} />, document.body)}
      </div>
      {about && (
        <About
          slot={slot}
          name={name}
          refreshKey={storyKeyOf(state, proposal)}
          ready={ready ? { label: ready.label, onClick: () => (setAbout(false), ready.run()) } : undefined}
          onClose={() => {
            if (root.current?.querySelector(".thread-about")?.contains(document.activeElement)) root.current.querySelector<HTMLElement>(".thread-pane-about")?.focus();
            setAbout(false);
          }}
        />
      )}
      <SlotContext.Provider value={slot}>
        <PaneContext.Provider value="side">
          <ErrorBoundary name="thread">
            <LeadContext.Provider value={lead}>
            {asCards ? (
              <div className="thread-pane-cards">
                <p>This thread is working in cards, which need the whole window.</p>
                <button type="button" className="ghost" onClick={onOpenFull}>
                  Open in full
                </button>
              </div>
            ) : (
              <>
                <DockedPrompt.Provider value={docked?.id ?? null}>
                  <ArchitecturePane.Provider value={null}>
                    <FileLinksProvider slot={slot} folder={state.folder} epoch={state.seq} onOpen={(path, line) => actions.openFile(slot, path, line)}>
                      <Chat
                        state={state}
                        {...handlers}
                        testRunFor={testRunFor}
                        resend={state.status === "idle" ? resend : undefined}
                        restore={restore}
                        stopFor={notRead ? { id: notRead, onStop: () => actions.stop(slot) } : undefined}
                        loadEarlier={() => actions.loadEarlier(slot)}
                        merges={proposal ? visibleProposals([proposal], slot) : undefined}
                        onSendDeck={(text) => actions.send(slot, text)}
                      />
                    </FileLinksProvider>
                  </ArchitecturePane.Provider>
                </DockedPrompt.Provider>
                {over && (
                  <div className="thread-pane-over" role="status">
                    <span>{over}</span>
                    {proposal?.status === "merged" && (
                      <button type="button" className="ghost" onClick={() => revealMerge(slot, root.current ?? undefined)}>
                        Tidy up…
                      </button>
                    )}
                  </div>
                )}
                {extras}
                {docked && !viewing ? (
                  <div className="composer question-dock-wrap">
                    <Docked key={docked.id} docked item={docked} onDecide={handlers.onDecide} />
                  </div>
                ) : (
                  composer
                )}
              </>
            )}
            </LeadContext.Provider>
          </ErrorBoundary>
        </PaneContext.Provider>
      </SlotContext.Provider>
    </div>
  );
}

/** In place of a thread that was closed or removed while it was open. */
export function GoneThreadPane({ name, onBack }: { name: string; onBack: () => void }) {
  const back = useRef<HTMLButtonElement>(null);
  // Its box had the focus and went with it: the way back takes it, but never from something being typed in.
  useEffect(() => {
    if (document.activeElement === document.body || !document.activeElement) back.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="thread-pane">
      <div className="thread-pane-head">
        <button type="button" className="thread-pane-back" aria-label="Back to the threads" title="Back to the threads" onClick={onBack}>
          <svg width="12" height="12" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M6.5 1.5 3 5l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <h2 className="thread-pane-name">{name}</h2>
        <span className="thread-pane-state">Closed</span>
      </div>
      <div className="thread-pane-cards" role="status">
        <p>This thread was closed.</p>
        <button type="button" className="ghost" ref={back} onClick={onBack}>
          Back to the threads
        </button>
      </div>
    </div>
  );
}

/** A thread's story, behind its name: what it is for, where it has got to, what it reported. */
function About({ slot, name, refreshKey, ready, onClose }: { slot: string; name: string; refreshKey: string; ready?: { label: string; onClick: () => void }; onClose: () => void }) {
  const story = useThreadStory(slot, refreshKey);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(true, box, onClose);
  return (
    <div className="thread-about" role="dialog" aria-label={`About ${name}`} ref={box} tabIndex={-1}>
      {story ? <ThreadStory slot={slot} story={story} ready={ready} /> : <p className="thread-about-wait">Loading…</p>}
    </div>
  );
}
