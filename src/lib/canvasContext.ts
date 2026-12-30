import { createContext, useContext, useSyncExternalStore } from "react";
import type { MergeProposal, State } from "../store";
import type { CloseAgreed, CloseCheck, NewWorker, TidyFound } from "../types";
import type { Permissions, Workflow } from "./workflow";
import type { ReviewSetting } from "./reviewChain";

/**
 * Every open chat's state, for what draws one chat's part of it (a thread's merge card, the New thread form): each
 * subscribes to its own chat, so a streaming reply in one chat redraws that part and nothing else.
 */
export interface ChatStore {
  get(slot: string): State | undefined;
  /** Replaces the chats without telling anyone: for the render that has them, so what its children read is current. */
  assign(slots: Record<string, State>): void;
  /** Tells subscribers the chats changed; only those whose own chat is a different object redraw. */
  notify(): void;
  /** Both: replace the chats and tell subscribers. */
  set(slots: Record<string, State>): void;
  subscribe(listener: () => void): () => void;
}

export function createChatStore(): ChatStore {
  let slots: Record<string, State> = {};
  const listeners = new Set<() => void>();
  const store: ChatStore = {
    get: (slot) => slots[slot],
    assign(next) {
      slots = next;
    },
    notify() {
      listeners.forEach((l) => l());
    },
    set(next) {
      if (next === slots) return;
      slots = next;
      store.notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}

export const ChatStoreContext = createContext<ChatStore>(createChatStore());

/** The state of one chat, redrawing only when that chat changes. */
export function useChatState(slot: string): State | undefined {
  const store = useContext(ChatStoreContext);
  return useSyncExternalStore(store.subscribe, () => store.get(slot), () => store.get(slot));
}

/** What an agent on the canvas can do, for whichever chat it is. Stable for the app's life, so agents needn't redraw for it. */
export interface NodeActions {
  send(slot: string, text: string): void;
  /** Starts the agent's conversation afresh (its files stay). The caller has already asked the user. */
  clear(slot: string): void;
  stop(slot: string): void;
  /** Messages typed while the agent works, sent together when its turn ends. */
  queue(slot: string, items: string[]): void;
  decide(slot: string, id: string, allow: boolean, note?: string, answered?: Record<string, unknown>): void;
  openFile(slot: string, path: string): void;
  openTestRun(slot: string, id: string): void;
  stopShell(slot: string, id: string): void;
  shellInput(slot: string, id: string, text: string): void;
  /** Starts the agent again after it stopped. */
  restart(slot: string): void;
  /** The user's answer to a worker's merge proposal: merge its branch into the main checkout, or not yet. */
  approveMerge(worker: string): void;
  /** Resolves once the answer is on its way; the card shows busy until then. */
  declineMerge(worker: string): Promise<void>;
  /** Opens the side panel's Changes on the worker's branch against its base, at `file`'s diff when one is named. */
  reviewMerge(worker: string, file?: string): void;
  /** What was typed in the agent's box and not sent, which the app keeps (the full-size chat box reads the same). */
  draft(slot: string): string;
  setDraft(slot: string, text: string): void;
  /** Removes a merged worker's worktree; rejects with why it couldn't. */
  removeWorktree(worker: string): Promise<void>;
  /** Removes a merged thread's worktree, keeping its branch, and closes the thread; rejects with why it couldn't. `named`: the files the user was told go with it. */
  removeMergedWorktree(worker: string, named: string[]): Promise<void>;
  /** What closing a worker would throw away; rejects with why it can't be closed (its branch is being merged, say). */
  closeCheck(worker: string): Promise<CloseCheck>;
  /** What tidying up after a merge would close; null when the thread it was for is gone, whoever has its slot now. */
  tidyCheck(proposal: MergeProposal): Promise<TidyFound | null>;
  /** Closes that thread and removes its worktree and branch; false (nothing touched) when it is gone. */
  tidy(proposal: MergeProposal, agreed?: CloseAgreed): Promise<boolean>;
  /** The user's answer on an agent whose setup stopped ("start" it anyway, run the setup "again"), or "stop" a setup that is running. */
  answerSetup(worker: string, answer: "start" | "again" | "stop"): Promise<void>;
  /** The project's Run command, started in the agent's folder (a run that is going is replaced); stopped; and its panel closed (which stops it). */
  run(slot: string): void;
  stopRun(slot: string): void;
  closeRun(slot: string): void;
  /** Stops a worker, removes its worktree and branch, and takes it off the canvas. Work that would be thrown away needs `agreed`, what the user confirmed. */
  closeWorker(worker: string, agreed?: CloseAgreed): Promise<void>;
  /** Starts a worker for the main agent `main` at the user's own request; rejects with why it didn't start (the limit, no git). */
  spawn(main: string, worker: NewWorker): Promise<void>;
  /** A window's Permissions: Ask or Auto. An agent's is capped by its Lead's (it comes back lowered when it asks for more). */
  setPermissions(slot: string, permissions: Permissions): void;
  /** A window's Workflow: Chat (which can start threads) or Step by step. */
  setWorkflow(slot: string, workflow: Workflow): void;
  /** The chat's "Review a thread's work before merging" setting, on the chat that starts the threads. */
  setReview(main: string, review: ReviewSetting): void;
}

export const NodeActionsContext = createContext<NodeActions | null>(null);

export function useNodeActions(): NodeActions {
  const actions = useContext(NodeActionsContext);
  if (!actions) throw new Error("An agent on the canvas needs NodeActionsContext");
  return actions;
}
