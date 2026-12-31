import type { ReplyPart } from "../shared/protocol/generated/ReplyPart";
import type { RevertOutcome } from "./api";
import { isRefusal } from "./lib/refusal";
import type { AgentTodo, HighlightCard, Hunk, ModelCost, ModelOption, Mode, ProviderInfo, Rule, RuleScope, SlashCommand, ThreadSuggestion, UiEvent, TestRun } from "./types";
import { agentName, isGateway, keepsPictures, providerIdOf, reportsUsd } from "./lib/provider";
import { countChanges } from "./lib/diff";
import { readFlavourNote, readSettingsNote, type Flavour } from "./lib/flavour";
import { readPageNote } from "./lib/pageNote";
import { postText } from "./lib/chatHooks";
import { restoreNoteId, revertSummary, undoOf, undoSummary, type RevertNote, type RevertUndo } from "./lib/revert";
import { KEEP_CHARS, readShellContext, takesShellContext } from "./lib/shell";
import { localUrlIn } from "./lib/localUrl";
import { readSkillNote } from "./lib/skillNote";
import { NO_REVIEW, type ReviewSetting } from "./lib/reviewChain";
import type { SavedChat } from "./lib/restore";
import { disown, imagesIn, picturesIn, type PastedImage } from "./lib/images";

export interface EditInfo {
  path: string;
  created: boolean;
  hunks: Hunk[];
}

/** A subagent's Agent step: what it is, the model it runs on, and what it's doing now. */
export interface AgentInfo {
  /** "Explore", "general-purpose", a custom agent's name. */
  type: string;
  description: string;
  /** The model its messages come from, once one has. */
  model?: string;
  /** The model it asked for, if any. */
  requested?: string | null;
  progress?: { description: string; tokens: number; toolUses: number; durationMs: number };
}

export interface ToolItem {
  type: "tool";
  id: string;
  name: string;
  summary: string;
  /** "stopped": the person ended the turn before it finished (the interrupt gives it an error result, which isn't a failure). */
  status: "running" | "done" | "error" | "stopped";
  output: string | null;
  edit: EditInfo | null;
  children: ChatItem[];
  /** When it started and ended (ms since the epoch), live only: a reopened session doesn't know. */
  startedAt?: number;
  endedAt?: number;
  /** Set on a subagent's Agent (or Task) step. */
  agent?: AgentInfo;
}

/** A command the user ran from the chat box ("!git status"), in the chat's folder, outside claude. */
export interface ShellItem {
  type: "shell";
  id: string;
  command: string;
  /** What it printed, stdout and stderr together; only the end of it once it's long (see KEEP_CHARS). */
  output: string;
  /** "unknown": replayed from a message sent while it still ran; how it ended was never recorded. */
  status: "running" | "done" | "failed" | "stopped" | "unknown";
  code: number | null;
  startedAt: number;
  endedAt?: number;
  /** Went to Claude with a message (see lib/shell.ts). */
  shared: boolean;
  /** It's reading a secret (a password): echo is off in its terminal. */
  secret?: boolean;
}

/** A worker's setup in its new worktree, before its claude starts (see lib/projectSetup.ts): running a line, or stopped at one. */
export interface SetupCard {
  status: "running" | "failed";
  /** The line it is at (from 0) and how many there are. */
  index: number;
  total: number;
  command: string;
  /** What the line printed last. */
  line: string;
  /** Failed: why, and the end of what it printed. */
  reason: string;
  tail: string;
}

/** The project's Run command, started from the Run button in the chat's folder (a command like the ones from the chat box). */
export interface RunTask {
  id: string;
  command: string;
  status: "running" | "stopped" | "failed";
  code: number | null;
  /** The end of what it printed (see KEEP_CHARS). */
  output: string;
  /** The first local address it printed (http://localhost:5173), kept even when the output moves on. */
  url: string | null;
  startedAt: number;
}

/** A compaction still running (see the "compact" item). */
const compacting = (it: ChatItem) => it.type === "compact" && it.state === "running";

export type ChatItem =
  /** `turn`: the backend's number for the turn this prompt started, for that turn's changes (Step-by-step pages). */
  | {
      type: "user";
      id: string;
      text: string;
      turn?: number;
      /** When it was sent, ms since the epoch (unknown for some reopened sessions). */
      at?: number;
      /** Not something the user sent: Claude replied on its own (a background task ended); `text` says why. */
      auto?: boolean;
      /** Sent while a turn was running (see lib/midTurn.ts): it asks for no new step of a Step by step page. */
      midTurn?: boolean;
      /** Lantern's words, sent by a click of the user's: never theirs to an Auto judge, however often it is sent again. */
      click?: boolean;
      /** Web Claude's work, as the backend told of it: never sent again from here (see keepUnread). */
      web?: boolean;
      /** Step by step: sent with the flavour the user had just picked (Claude was told in a note before the text). */
      switchedTo?: Flavour;
      /** ...with Explain as you go on. */
      explained?: boolean;
      /** Sent from the box: the box's text as an encoded draft, so Edit brings its paste placeholders back (see lib/paste.ts). */
      draft?: string;
      /** Sent by another agent, not typed here: the main agent's message to a worker, or a worker's brief. */
      from?: string;
      /** How many pictures a paired phone sent with it (only their count is ever known here; they went to Claude). */
      images?: number;
      /** Those pictures were pasted here, so they are here to send again (a phone's never are). */
      pictured?: boolean;
      /** The id claude records the message under: its pictures are read back by it (see lib/sentPictures.ts). */
      record?: string;
      /** Its agent keeps no transcript Lantern reads: the pictures are only what this window still holds of them. */
      windowOnly?: boolean;
    }
  /** `card`: the short card it opens with, drawn in a coordinator's chat (see UpdateCard). `parts`: its words and its live views, in order (lib/replyParts.ts). */
  | { type: "assistant"; id: string; text: string; card?: HighlightCard; parts?: ReplyPart[]; at?: number }
  /** The post-hook (see lib/chatHooks.ts) was sent: what follows it, up to the turn's end, is Claude doing it. `text` is the hook's words. */
  | { type: "hook"; id: string; text: string; at?: number }
  /** Where the conversation was compacted: `running` while it is, `done` once it was, `ended` when the turn ended without it. */
  | { type: "compact"; id: string; state: "running" | "done" | "ended" }
  | ToolItem
  | ShellItem
  /** `autoRule`: a rule allowed it with no card (decision is then "allowed"); `scope` is where that rule applies.
   *  `judged`: the chat's provider's own Auto decided it with no card: `by` (the model) and what it said. */
  | { type: "permission"; id: string; toolName: string; input: unknown; decision: "allowed" | "denied" | null; /** Never answered: claude stopped asking (it ended, or the chat was stopped). Its decision is "denied", since nothing ran. */ withdrawn?: boolean; note?: string; at?: number; autoRule?: { scope: RuleScope; rule: Rule }; judged?: { by: string; reason: string }; provider?: string }
  /** What the turn cost and used (see lib/cost.ts): each null when not known. */
  | { type: "turn"; id: string; isError: boolean; stopped: boolean; result: string | null; durationMs: number | null; denied: number; cost?: number | null; tokens?: number | null };

export interface ChangedFile {
  path: string;
  created: boolean;
  added: number;
  removed: number;
  /** Gone from disk since Claude changed it. */
  deleted?: boolean;
  /** Where a branch or pull request moved it from (absolute). */
  moved_from?: string;
}

/**
 * "asleep": a chat that is only a name in the sidebar: no claude process and none of its history in memory. It wakes (is
 * resumed, history and all) as soon as it is on screen, so it is never shown in this state.
 */
export type Status = "locating" | "setup" | "no_folder" | "starting" | "idle" | "running" | "ended" | "asleep";

export interface Banner {
  kind: "error" | "info" | "auth";
  text: string;
  action: "restart" | null;
}

/** A test run in this chat: the Bash step that ran it, and what it found. */
export interface TestRunItem {
  id: string;
  command: string;
  run: TestRun;
}

/** How the id of a thread that isn't open starts, on a merge shown again (see `Orchestra::rebind`): no chat has such a one. */
export const PAST = "past:";

/** A worker's branch the main agent asked the user to merge, and how that stands. */
export interface MergeProposal {
  /** The thread's slot; for one shown again whose thread isn't open, an id no chat has ("past:…"). Slots are given out again after a restart. */
  worker: string;
  /** The thread's lasting id, which is what "Tidy up" acts on (none: a merge saved before threads had one). */
  thread?: string | null;
  name: string;
  branch: string;
  into: string;
  summary: string;
  commits: number;
  files: { path: string; added: number; removed: number }[];
  /** Loose work in the worker's worktree, which approving commits first. */
  uncommitted: number;
  /** The loose files' names: what approving commits on top of the branch before it is merged. */
  loose: string[];
  /** What the coordinator's reviewer found, when the coordinator said (shown on the Ready to merge card). */
  verdict?: string | null;
  /** "resting": shown again after a restart, and not known to stand until its thread is back (the backend says; it isn't drawn). */
  status: "open" | "resting" | "merged" | "declined";
  /** Why the last approval didn't merge (conflicting files, a dirty checkout); the proposal stays open to try again. */
  problem: string | null;
  /** How many times the backend has answered an approval: an attempt that fails the same way twice is still an answer. */
  attempts: number;
  /** When it arrived (ms): a card drawn soon after is one that just came, and says so. */
  at?: number;
  /** The chat's last item then: the card stands after it, where the conversation was (see lib/inlineCards.ts). */
  after?: string;
  /** Merged, and its agent was closed with its worktree and branch ("Tidy up"). */
  tidied?: boolean;
}

export interface State {
  status: Status;
  /** This chat is the main agent of an orchestra: it can start workers. */
  orchestrator: boolean;
  /** It is its project's coordinator: it hands the work to threads (always with `orchestrator`). */
  coordinator: boolean;
  /** The threads it suggested, waiting for the user to start or dismiss them. */
  suggestions: ThreadSuggestion[];
  /** Where in the conversation the latest of them came: their card stands there. */
  suggestedAt?: { at: number; after?: string };
  /** Notes from Lantern for the main agent (a worker finished, crashed or waits on the user), sent when it is idle. */
  wakes: string[];
  /** It has had its cap of automatic turns in a row: `wakes` wait until the user says Continue or writes to it (lib/autoTurns.ts). */
  autoPaused: boolean;
  /** The merges the main agent asked for, oldest first. */
  proposals: MergeProposal[];
  /** The chat's "Review a thread's work before merging" setting (kept with the chat, see lib/reviewChain.ts). */
  review: ReviewSetting;
  /** Where the review and test of each builder's latest work stands, by builder (the Lead's). */
  /** What Claude last set the Changes pane to compare with review_target, as Lantern was told live (a reopened chat has none until it calls it again; see reviewTargetOf). */
  reviewTarget: { pr: number | null; base: string | null } | null;
  /**
   * What this chat has cost in dollars: `costBase` from claude processes that have since ended (a restart starts the
   * count again), plus `costSeen`, the running total the current one last reported (claude's total_cost_usd counts the
   * whole process, not each turn). See `totalCost`.
   */
  costBase: number;
  costSeen: number;
  /** Tokens from claude processes that have since ended, as `costBase` is for cost; `sessionTokens` is the current one's. */
  tokenBase: number;
  /** Messages typed while Claude works, sent together when the turn ends. Per chat, so a background chat keeps its own. */
  queued: string[];
  /** The pictures of the messages that are queued, unread or on their way back to the box, by the `[Image #n]` in their words
   * (see lib/images.ts). The rest are let go: see `reducer`. */
  pictures: Record<number, PastedImage>;
  /** Those of `queued` that Lantern wrote for a click: each goes as one, and never joined to what the user typed. */
  clicks: string[];
  /** The messages (by item id) sent while a turn ran that the agent isn't seen to have read yet. */
  unheard: string[];
  /** Those of `queued` the agent never read before it was lost unasked: they go as soon as the chat can take them. The rest wait. */
  resend: string[];
  /**
   * Messages that won't go by themselves, for the app to put back in the box: the chat was cleared before they were read, one had
   * a picture, the user pressed Stop first, or the chat now holds another conversation.
   */
  returned: { text: string; draft?: string; why: "cleared" | "picture" | "stopped" | "moved" }[];
  claudePath: string | null;
  setupError: string | null;
  folder: string | null;
  sessionId: string | null;
  /** Tokens the conversation takes up, and the model's context window once a turn has reported it. */
  contextUsed: number | null;
  /** What the chat box offers after "/"; from claude when its process starts. */
  commands: SlashCommand[];
  /** The models claude offers, for the model menu. */
  models: ModelOption[];
  /** The MCP tools claude can use this session ("mcp__server__tool"). */
  mcpTools: string[];
  /** What the last turn cost per model (main, subagents', advisor's). */
  modelUsage: ModelCost[];
  /**
   * Input tokens since the chat started, and how many of them were read from the prompt cache (cheap): from each turn's
   * share, so not a process's first turn, whose share isn't known (see stream_parser.rs).
   */
  inputSeen: number;
  cacheReadSeen: number;
  /** How big the conversation's first call was: what every message starts from (the prompt, tools, skills, CLAUDE.md…). */
  firstCall: number | null;
  /** The claude process's running totals (what the session has cost and used so far), null until a turn reports. */
  sessionCost: number | null;
  sessionTokens: number;
  /** /clear just emptied the conversation; its turn's end adds no marker. */
  cleared: boolean;
  contextWindow: number | null;
  mode: Mode;
  /** Permissions Auto on the Step by step workflow (the other workflows say it with `mode`): see `permissionsOf`. */
  autoApprove: boolean;
  /** Step by step: a flavour picked from the header and not yet sent (it goes with the next message). */
  flavourPick: Flavour | null;
  /** ...and whether Explain as you go is on with it (Build and Debug). */
  explainPick: boolean;
  /** Step by step: the flavour an older session was in, when its mode was Debug, Teach or Review. */
  flavourStart: Flavour | null;
  /** ...and Explain as you go, which a Teach session had on. */
  explainStart: boolean;
  model: string | null;
  items: ChatItem[];
  /** The latest progress checklist belonging to this chat. */
  todos: AgentTodo[];
  changedFiles: ChangedFile[];
  /** Every test run in the conversation, oldest first. */
  testRuns: TestRunItem[];
  editCount: number;
  selectedFile: string | null;
  lastEdited: string | null;
  /** Counts Claude's own edits (not the re-reads `editCount` also counts): a new one to `lastEdited` is a fresh edit. */
  claudeEdits: number;
  follow: boolean;
  thinking: boolean;
  /** When Claude last said or did anything (any event from its run): how long a working agent has been quiet. */
  activityAt: number | null;
  banner: Banner | null;
  stopRequested: boolean;
  /** A worker the main agent stopped (stop_thread), until it is restarted: it isn't brought back at launch. */
  leadStopped: boolean;
  debug: string[];
  seq: number;
  /** What claude runs in the background (a command with run_in_background, a background agent), and since when. */
  backgroundTasks: BackgroundTask[];
  /** The background task that ended last, for the note on a reply Claude starts about it. */
  lastEndedTask: string | null;
  /** Steps that started a background task, by tool call: still running, or how they ended. */
  backgroundRuns: Record<string, BackgroundRun>;
  /** The last revert, which Undo can take back until the next message or quit. */
  revertUndo: RevertUndo | null;
  /** The last "Restore files to here", which Undo can take back until the next message or quit. */
  restoreUndo: { id: number; summary: string } | null;
  /** Files reverted since the last message, which Claude is told about with the next one. */
  revertNotes: RevertNote[];
  revertSeq: number;
  /** The folder this session was started in, when that was a place the folder moved from: Claude is told once. */
  movedFrom: string | null;
  /** The project's notes this chat was started with (null: none), shown at the top as "Project notes applied". */
  notesApplied: string | null;
  /** A worker whose worktree is being set up before it starts, or whose setup stopped and waits for the user. */
  setup: SetupCard | null;
  /** The project's Run command in this chat, as it was last started. */
  run: RunTask | null;
  /** What an asleep chat is called (it has no messages to take a title from). */
  asleepTitle: string | null;
  /** A team's agent whose claude was stopped to save memory: it is idle, and a message wakes it (see the orchestra's `sleep_agent`). */
  agentAsleep: boolean;
  /** A thread's turn ended with jobs still running and its coordinator isn't told yet (the orchestra says so, and when it stops holding). */
  threadParked: boolean;
  /** Asleep in the window, and its coordinator now allows no more than Ask: the mode saved for it is lowered (see
   * `sessionModesToSave`), and its wake is capped by the backend whatever it asks for. */
  asleepCapped: boolean;
  /** What an asleep chat is, as it is saved for the next launch: for a team's Lead or agent, the part it had in the team. */
  asleepSaved: SavedChat | null;
  /** How many turns before the first message shown are on disk and not loaded: a long session opens with its last turns. */
  earlierTurns: number;
  /** The agent CLI this chat runs on and what it can do; null while unknown, which counts as Claude Code (see lib/provider.ts). */
  provider: ProviderInfo | null;
}

export interface BackgroundRun {
  /** "running", then claude's word for how it ended: "completed", "failed", "killed"… */
  status: string;
  /** How it ended, in claude's words ("Background command … completed (exit code 0)"). */
  summary?: string;
}

export interface BackgroundTask {
  id: string;
  /** claude's task type: "local_bash", "local_agent", … */
  taskType: string;
  description: string;
  /** When it was first listed (ms since the epoch). */
  since: number;
}

/** What the chat has cost so far, across restarts of its claude. */
/**
 * Whether the conversation's next call is its first: no earlier turns behind it (a reopened chat's first call carries its
 * whole history, which isn't what each message starts from) and at most the one message that starts it.
 */
const startsAfresh = (s: State) => s.earlierTurns === 0 && s.items.filter((i) => i.type === "user").length <= 1;

export const totalCost = (s: Pick<State, "costBase" | "costSeen">) => s.costBase + s.costSeen;
/** Every token this chat's claude processes have read and written, its advisor's calls included. */
export const totalTokens = (s: Pick<State, "tokenBase" | "sessionTokens">) => s.tokenBase + s.sessionTokens;

/** What to do when the chat's agent isn't signed in: the command is the agent's own, run in a terminal (Lantern never signs in for it). */
const signInText = (p: ProviderInfo | null): string => {
  const id = providerIdOf(p);
  if (id === "claude") return "Claude isn't logged in. Run `claude /login` in a terminal, then send your message again.";
  if (id === "codex") return "Codex isn't signed in. Run `codex login` in a terminal, then send your message again.";
  if (id === "gemini") return "Gemini isn't signed in. Run `gemini` in a terminal and choose how to sign in, then send your message again.";
  if (id === "antigravity") return "Antigravity isn't signed in. Run `agy` in a terminal and sign in with Google, then send your message again.";
  return `${agentName(p)} isn't logged in. Log in with its own CLI in a terminal, then send your message again.`;
};

export const initialState: State = {
  status: "locating",
  orchestrator: false,
  coordinator: false,
  suggestions: [],
  wakes: [],
  autoPaused: false,
  proposals: [],
  review: NO_REVIEW,
  reviewTarget: null,
  costBase: 0,
  costSeen: 0,
  tokenBase: 0,
  queued: [],
  pictures: {},
  clicks: [],
  unheard: [],
  resend: [],
  returned: [],
  claudePath: null,
  setupError: null,
  folder: null,
  sessionId: null,
  contextUsed: null,
  commands: [],
  models: [],
  mcpTools: [],
  modelUsage: [],
  inputSeen: 0,
  cacheReadSeen: 0,
  firstCall: null,
  sessionCost: null,
  sessionTokens: 0,
  cleared: false,
  contextWindow: null,
  mode: "ask",
  autoApprove: false,
  flavourPick: null,
  explainPick: false,
  flavourStart: null,
  explainStart: false,
  model: null,
  items: [],
  todos: [],
  changedFiles: [],
  testRuns: [],
  editCount: 0,
  selectedFile: null,
  lastEdited: null,
  claudeEdits: 0,
  follow: true,
  thinking: false,
  activityAt: null,
  banner: null,
  stopRequested: false,
  leadStopped: false,
  debug: [],
  seq: 0,
  backgroundTasks: [],
  lastEndedTask: null,
  backgroundRuns: {},
  revertUndo: null,
  restoreUndo: null,
  revertNotes: [],
  revertSeq: 0,
  movedFrom: null,
  notesApplied: null,
  setup: null,
  run: null,
  asleepTitle: null,
  asleepSaved: null,
  agentAsleep: false,
  threadParked: false,
  asleepCapped: false,
  earlierTurns: 0,
  provider: null,
};

const pendingIn = new WeakMap<ChatItem[], boolean>();
/**
 * Whether a permission prompt in the chat is waiting for an answer. Kept per list of items: the sidebar, the inbox and the
 * canvas ask it of every open chat each time any of them changes, and a chat that didn't change keeps its list.
 */
export function hasPendingPrompt(items: ChatItem[]): boolean {
  let pending = pendingIn.get(items);
  if (pending === undefined) {
    pending = items.some((it) => it.type === "permission" && it.decision === null);
    pendingIn.set(items, pending);
  }
  return pending;
}

/** What respond_permission fails with when the prompt was answered elsewhere first or withdrawn (lib.rs NOT_PENDING). */
export const NOT_PENDING = "That permission request is no longer pending: it was answered already, or Claude stopped asking.";

/**
 * What an answer to a card that didn't go through does to the chat. Answered first elsewhere (a phone) or withdrawn: a
 * lost race, nothing, since the card closes with the answer that won. Anything else didn't reach claude, so the turn
 * can't go on.
 */
export function answerFailed(text: string): Action | null {
  return text === NOT_PENDING ? null : { type: "turn_failed", text };
}

export type Action =
  | { type: "ui_event"; event: UiEvent }
  | { type: "agent_available" }
  | { type: "claude_found"; path: string }
  | { type: "claude_missing"; error: string }
  | { type: "folder_opened"; folder: string; /** What a chat brought back from the last launch was called, until its history says. */ title?: string }
  | { type: "folder_cleared" }
  | { type: "history_loaded"; sessionId: string; events: UiEvent[]; movedFrom?: string | null; earlier?: number }
  /** The turns before the ones loaded: `expected` is how many were not loaded when they were asked for, `hidden` how many still aren't. */
  | { type: "earlier_loaded"; sessionId: string; events: UiEvent[]; expected: number; hidden: number }
  | { type: "earlier_failed"; text: string }
  | { type: "session_ready" }
  /** A restart didn't happen and its claude goes on as it was, still counting from `seen` (what it had cost and used before "restarting"). */
  | { type: "restart_refused"; seen: Pick<State, "costSeen" | "sessionTokens"> }
  /** Its claude was started again behind the scenes (a thread that followed its coordinator's account): the chat goes on as it is. */
  | { type: "claude_replaced" }
  /** The chat goes to sleep (see Status): its history is dropped, and `title` is what it is called until it wakes. */
  | { type: "sleep"; folder: string; sessionId: string; title: string; saved?: SavedChat }
  /** The chat started with the project's notes: what it was told (after the chat opened, so the open doesn't clear it). */
  | { type: "notes_applied"; text: string | null }
  /** The chat runs on this provider (chosen, or told by the backend): what it can't do is hidden from now on. */
  | { type: "provider_set"; provider: ProviderInfo }
  /** `auto`: sent by Lantern from agents' notes, not typed by the user. */
  | { type: "user_sent"; text: string; switchedTo?: Flavour; explained?: boolean; draft?: string; auto?: boolean; pictures?: Record<number, PastedImage>; click?: boolean; record?: string }
  | { type: "wakes_taken" }
  /** It reopened (a reload, a restart, a wake from sleep) paused, or with notes that hadn't been sent: the backend kept them. */
  | { type: "waits_restored"; paused: boolean; notes: string[] }
  // The Mac refused these notes (the chat had its cap of automatic turns): they wait again, ahead of any that came since.
  | { type: "notes_refused"; text: string }
  | { type: "notes_returned"; text: string }
  | { type: "orchestrator_set"; on: boolean }
  | { type: "coordinator_set"; on: boolean }
  /** `autoApprove`: Step by step's Permissions (kept as it is when absent; other modes say it with the mode). */
  | { type: "mode_changed"; mode: Mode; autoApprove?: boolean; flavourStart?: Flavour | null; explainStart?: boolean }
  | { type: "review_set"; review: ReviewSetting }
  | { type: "flavour_picked"; flavour: Flavour | null; explain?: boolean }
  | { type: "permission_decided"; id: string; allow: boolean; note?: string }
  | { type: "stop_requested" }
  | { type: "restarting"; fresh?: boolean }
  | { type: "select_file"; path: string }
  | { type: "follow_latest" }
  | { type: "failed"; text: string }
  | { type: "turn_failed"; text: string }
  | { type: "stop_failed"; text: string }
  | { type: "dismiss_banner" }
  /** `pictures`: those of the messages just queued, by their `[Image #n]`. */
  | { type: "queue_set"; items: string[]; pictures?: Record<number, PastedImage> }
  | { type: "click_queued"; text: string }
  | { type: "returned_taken" }
  | { type: "send_held"; text: string }
  | { type: "shell_started"; id: string; command: string }
  /** The Run button was pressed: the run starts (its output arrives as shell events with this id). */
  | { type: "run_started"; id: string; command: string }
  /** The Run panel was closed (a run that is still going is stopped by the caller). */
  | { type: "run_closed" }
  /** The backend numbered the turn the latest prompt started. */
  | { type: "turn_numbered"; turn: number }
  | { type: "revert_done"; since: string; outcomes: RevertOutcome[] }
  | { type: "revert_undone"; id: number; outcomes: RevertOutcome[] }
  /** The folder was put back to before a message: `id` is what Undo is asked with (null: it can't be undone). */
  | { type: "restore_done"; id: number | null; since: string; summary: string; files: { path: string; trashed: boolean }[] }
  | { type: "restore_undone"; id: number; text: string }
  | { type: "notice"; text: string }
  /** The changed files as they stand on disk (from the backend): true counts, and files back to their original gone. */
  | { type: "changes_synced"; files: ChangedFile[] };

function containsTool(items: ChatItem[], id: string): boolean {
  return items.some((it) => it.type === "tool" && (it.id === id || containsTool(it.children, id)));
}

/**
 * The items with one changed, rebuilding only the path to it: an item that didn't change stays the same object (and a
 * list with nothing changed in it stays the same list), which is how the chat tells which rows to draw again.
 */
function mapTools(items: ChatItem[], id: string, fn: (t: ToolItem) => ToolItem): ChatItem[] {
  let changed = false;
  const out = items.map((it): ChatItem => {
    if (it.type !== "tool") return it;
    if (it.id === id) {
      changed = true;
      return fn(it);
    }
    const children = mapTools(it.children, id, fn);
    if (children === it.children) return it;
    changed = true;
    return { ...it, children };
  });
  return changed ? out : items;
}

function insert(items: ChatItem[], parent: string | null, item: ChatItem): ChatItem[] {
  if (parent && containsTool(items, parent)) return mapTools(items, parent, (t) => ({ ...t, children: [...t.children, item] }));
  return [...items, item];
}

function containsAssistant(items: ChatItem[], id: string): boolean {
  return items.some((it) => (it.type === "assistant" && it.id === id) || (it.type === "tool" && containsAssistant(it.children, id)));
}

/** Like mapTools: only the message and the steps it is inside are new. */
/** `at`: when the whole reply was said, when known: a time it has is never taken away. */
function mapAssistant(items: ChatItem[], id: string, fn: (text: string) => string, at?: number): ChatItem[] {
  let changed = false;
  const out = items.map((it): ChatItem => {
    if (it.type === "assistant" && it.id === id) {
      changed = true;
      return { ...it, text: fn(it.text), ...(at !== undefined && { at }) };
    }
    if (it.type !== "tool") return it;
    const children = mapAssistant(it.children, id, fn, at);
    if (children === it.children) return it;
    changed = true;
    return { ...it, children };
  });
  return changed ? out : items;
}

function upsertText(items: ChatItem[], parent: string | null, blockId: string, fn: (text: string) => string, at?: number): ChatItem[] {
  // The message streaming in is almost always the last one: no look through the whole chat (and no copy of it) per word.
  const last = items[items.length - 1];
  const dated = at !== undefined && { at };
  if (parent === null && last?.type === "assistant" && last.id === blockId) return [...items.slice(0, -1), { ...last, text: fn(last.text), ...dated }];
  if (containsAssistant(items, blockId)) return mapAssistant(items, blockId, fn, at);
  return insert(items, parent, { type: "assistant", id: blockId, text: fn(""), ...dated });
}

// `stopped`: the person ended the turn, so a step it never finished is stopped, not failed.
function failRunning(items: ChatItem[], stopped = false): ChatItem[] {
  return items.map((it): ChatItem =>
    it.type === "tool" ? { ...it, status: it.status === "running" ? (stopped ? "stopped" : "error") : it.status, children: failRunning(it.children, stopped) } : it,
  );
}

// A permission nobody answered can't be answered once claude is gone or stopping: denied, so the chat isn't left waiting.
function denyPending(items: ChatItem[]): ChatItem[] {
  return items.map((it): ChatItem => (it.type === "permission" && it.decision === null ? { ...it, decision: "denied", withdrawn: true } : it));
}

function addChange(files: ChangedFile[], path: string, created: boolean, hunks: Hunk[]): ChangedFile[] {
  const { added, removed } = countChanges(hunks);
  if (!files.some((f) => f.path === path)) return [...files, { path, created, added, removed }];
  return files.map((f) => (f.path === path ? { ...f, created: f.created || created, added: f.added + added, removed: f.removed + removed } : f));
}

// A replayed step whose result isn't in the transcript (e.g. the session was interrupted) shouldn't spin forever.
function settleRunning(items: ChatItem[]): ChatItem[] {
  return items.map((it): ChatItem =>
    it.type === "tool" ? { ...it, status: it.status === "running" ? "done" : it.status, children: settleRunning(it.children) } : it,
  );
}

// Replayed steps were all "started" at load time: not when they ran.
function withoutTimes(items: ChatItem[]): ChatItem[] {
  return items.map((it): ChatItem => (it.type === "tool" ? { ...it, startedAt: undefined, endedAt: undefined, children: withoutTimes(it.children) } : it));
}

// An empty conversation for `folder`, as after opening it.
function freshSession(state: State, folder: string | null): State {
  return { ...state, folder, sessionId: null, contextUsed: null, queued: [], pictures: {}, clicks: [], unheard: [], resend: [], returned: [], status: "starting", flavourPick: null, explainPick: false, flavourStart: null, explainStart: false, items: [], todos: [], changedFiles: [], testRuns: [], editCount: 0, selectedFile: null, lastEdited: null, claudeEdits: 0, follow: true, banner: null, model: null, thinking: false, backgroundTasks: [], backgroundRuns: {}, modelUsage: [], inputSeen: 0, cacheReadSeen: 0, firstCall: null, sessionCost: null, sessionTokens: 0, lastEndedTask: null, stopRequested: false, leadStopped: false, cleared: false, revertUndo: null, restoreUndo: null, revertNotes: [], movedFrom: null, notesApplied: null, setup: null, run: null, wakes: [], autoPaused: false, proposals: [], reviewTarget: null, costBase: 0, costSeen: 0, tokenBase: 0, asleepTitle: null, asleepSaved: null, agentAsleep: false, threadParked: false, asleepCapped: false, earlierTurns: 0 };
}

// Claude replying with no prompt from here (a background task ended and it reports back) is a turn like any other,
// opened by a note in place of a prompt. A helper's own steps (`parent`) aren't: one still at work after the turn ended
// would leave the chat running with no turn to end, which nothing could stop or clear.
function wake(state: State, parent: string | null): State {
  if (state.status !== "idle" || parent !== null) return state;
  if (state.unheard.length > 0) return takeUp(state);
  const seq = state.seq + 1;
  const text = state.lastEndedTask ? `After ${state.lastEndedTask} ended` : `${agentName(state.provider)} followed up on its own`;
  return { ...state, status: "running", seq, lastEndedTask: null, items: [...state.items, { type: "user", id: `u${seq}`, text, at: Date.now(), auto: true }] };
}

/** The chat's items with what the agent hasn't read yet at the end: it takes those up once its reply is over. */
function unheardLast({ items, unheard }: Pick<State, "items" | "unheard">): ChatItem[] {
  if (unheard.length === 0) return items;
  const mine = (it: ChatItem) => it.type === "user" && unheard.includes(it.id);
  return [...items.filter((it) => !mine(it)), ...items.filter(mine)];
}

/** The agent takes up what was sent while its last turn ran, as a turn of its own: the messages move below that turn's end
 * (where a reopened chat shows them), and the chat is working again. */
function takeUp(state: State): State {
  if (state.status !== "idle" || state.unheard.length === 0) return state;
  return { ...state, status: "running", thinking: true, stopRequested: false, lastEndedTask: null, unheard: [], items: unheardLast(state) };
}

/** A message that won't go by itself, back in the box for the user to send or drop (see `returned`). */
type Returned = State["returned"][number];

/**
 * What the agent never read, when the claude that had it is gone: its bubble goes. With `again` (it crashed, or was moved under
 * the chat: nothing the user asked for), it goes by itself once the chat can take it (see queuesToSend); otherwise it waits in
 * the queue, ahead of what was queued since. After the user's Stop nothing of theirs goes without them: it goes back to the box,
 * and a click's words are dropped, which from the box would go as typed. A message's pictures go with it either way; one
 * whose pictures this window never had (a phone sent them) goes back to the box, to have them attached again. Lantern's own
 * automatic notes stay as they are: the Mac keeps those.
 */
function keepUnread(state: State, again: boolean): State {
  const lost = state.items.filter((it): it is Extract<ChatItem, { type: "user" }> => it.type === "user" && state.unheard.includes(it.id) && !it.web && (!it.auto || !!it.click));
  if (!lost.length) return { ...state, unheard: [] };
  const whole = (it: Extract<ChatItem, { type: "user" }>) => !it.images || (!!it.pictured && imagesIn(it.text, state.pictures).length >= it.images);
  const held = state.stopRequested ? [] : lost.filter(whole);
  // Words whose pictures aren't here are kept from naming another message's.
  const boxed = lost.filter((it) => !it.click && !held.includes(it)).map((it): Returned => (whole(it) ? { text: it.text, draft: it.draft, why: "stopped" } : { text: disown(it.text, {}), draft: it.draft && disown(it.draft, {}), why: "picture" }));
  const texts = held.map((it) => it.text);
  const flavoured = lost.find((it) => it.switchedTo && (held.includes(it) || !it.click));
  return {
    ...state,
    unheard: [],
    items: state.items.filter((it) => !lost.some((l) => l === it)),
    queued: [...texts, ...state.queued],
    clicks: [...held.filter((it) => it.click).map((it) => it.text), ...state.clicks],
    resend: again ? [...texts, ...state.resend] : state.resend,
    returned: [...state.returned, ...boxed],
    // The flavour it switched to goes with it again.
    flavourPick: flavoured?.switchedTo ?? state.flavourPick,
    explainPick: flavoured?.explained ?? state.explainPick,
  };
}

/** The queue as it goes to another conversation: none of it by itself. What was typed goes back to the box; a click's words go nowhere. */
function unqueued(state: State, why: Returned["why"]): Pick<State, "queued" | "clicks" | "resend" | "returned"> {
  const typed = state.queued.filter((q) => !state.clicks.includes(q));
  return { queued: [], clicks: [], resend: [], returned: [...state.returned, ...typed.map((text): Returned => ({ text, why }))] };
}

/** The ids of the shells the Run button starts (the backend only runs those with this start as the project's Run command). */
export const RUN_PREFIX = "run-";

function mapShell(items: ChatItem[], id: string, fn: (s: ShellItem) => ShellItem): ChatItem[] {
  return items.map((it) => (it.type === "shell" && it.id === id ? fn(it) : it));
}

const isPlanFile = (path: string) => /\/\.claude\/plans\/[^/]+\.md$/.test(path);

function lastLine(text: string): string {
  return text.trim().split("\n").filter(Boolean).pop() ?? "";
}

function applyEvent(state: State, ev: UiEvent): State {
  switch (ev.kind) {
    case "provider_changed":
      return reducer(state, { type: "provider_set", provider: { ...ev.provider, id: ev.key } });
    case "session_started":
      // A claude that has started is awake, whatever said it was asleep before. Claude Code says this at the start of every
      // turn: one that follows a turn's end, with messages unread, is the turn that answers them.
      {
      const started = { ...state, model: ev.model, sessionId: ev.session_id, agentAsleep: false };
      // (A claude a restart just started never had them: see keepUnread.)
      return state.status === "starting" ? { ...started, status: "idle" } : takeUp(started);
    }
    case "user_text": {
      const seq = state.seq + 1;
      // A post-hook is Lantern's own message, sent once Claude has answered (see lib/chatHooks.ts): a note, not a prompt.
      const hook = postText(ev.text);
      // What waited is taken up as the reply ends, ahead of the hook.
      if (hook !== null) return { ...state, ...(ev.sent_by ? { status: "running" as const, thinking: true } : {}), stopRequested: false, seq, unheard: [], items: [...unheardLast(state), { type: "hook", id: `h${seq}`, text: hook, at: ev.at }] };
      const sent = readShellContext(readSettingsNote(ev.text));
      const read = readFlavourNote(readPageNote(sent.text));
      const { flavour, explain } = read;
      const text = readSkillNote(read.text);
      const at = ev.at ?? 0;
      const shells = sent.shells.map((s, i): ShellItem => ({ type: "shell", id: `sh-u${seq}-${i}`, command: s.command, output: s.output, status: s.stopped ? "stopped" : s.running ? "unknown" : s.code ? "failed" : "done", code: s.code, startedAt: at, endedAt: at, shared: true }));
      // Commands alone (Claude Code's own `!` mode writes them so): no prompt to show after them.
      if (shells.length > 0 && !text.trim() && !ev.images) return { ...state, seq, items: [...state.items, ...shells] };
      // Sent live from a paired phone (the window's own messages never come back as events): Claude is working on it now.
      // A new message is a new turn, whoever sent it: a stop asked for earlier no longer ends this one. One sent while a
      // turn runs joins that turn (see lib/midTurn.ts), so a stop asked for is still that turn's.
      const live = ev.sent_by ? { status: "running" as const, thinking: true } : {};
      const midTurn = !!ev.sent_by && state.status === "running";
      // Another agent's words (web Claude's), or anyone's but a phone's: if this window ever sends them again, not as the user's.
      const click = !!ev.sent_by && !ev.sent_by.startsWith("phone");
      // Web Claude's work, which may have run with no tap: sent again it would count as the user's click and end a run of
      // automatic turns. It isn't sent again; its bubble stays, and its card can run it.
      const web = ev.sent_by === "web-claude";
      const unheard = midTurn ? [...state.unheard, `u${seq}`] : ev.sent_by ? [] : state.unheard;
      // One that waited while the last turn ran goes ahead of this one, sent after that turn ended.
      const before = ev.sent_by && !midTurn ? unheardLast(state) : state.items;
      return { ...state, ...live, unheard, stopRequested: midTurn && state.stopRequested, seq, items: [...before, ...shells, { type: "user", id: `u${seq}`, text, at: ev.at, ...(midTurn ? { midTurn } : {}), ...(click ? { click } : {}), ...(web ? { web } : {}), ...(ev.images ? { images: ev.images } : {}), ...(ev.record ? { record: ev.record } : {}), ...(flavour ? { switchedTo: flavour, ...(explain ? { explained: true } : {}) } : {}) }] };
    }
    case "shell_started":
      // A command started from a paired phone: this window didn't start it, so its block is added here. One it already has
      // (the window's own commands never come this way) isn't added twice.
      if (state.items.some((it) => it.type === "shell" && it.id === ev.id)) return state;
      return { ...state, items: [...state.items, { type: "shell", id: ev.id, command: ev.command, output: "", status: "running", code: null, startedAt: Date.now(), shared: false }] };
    case "shell_output":
      if (ev.id.startsWith(RUN_PREFIX)) {
        if (state.run?.id !== ev.id) return state;
        const output = (state.run.output + ev.text).slice(-KEEP_CHARS);
        return { ...state, run: { ...state.run, output, url: state.run.url ?? localUrlIn(ev.text) ?? localUrlIn(output) } };
      }
      return { ...state, items: mapShell(state.items, ev.id, (s) => ({ ...s, output: (s.output + ev.text).slice(-KEEP_CHARS) })) };
    case "shell_done":
      if (ev.id.startsWith(RUN_PREFIX)) {
        return state.run?.id === ev.id ? { ...state, run: { ...state.run, status: ev.stopped || ev.code === 0 ? "stopped" : "failed", code: ev.code } } : state;
      }
      return {
        ...state,
        items: mapShell(state.items, ev.id, (s) => ({ ...s, status: ev.stopped ? "stopped" : ev.code === 0 ? "done" : "failed", code: ev.code, endedAt: Date.now(), secret: false })),
      };
    case "shell_secret":
      if (ev.id.startsWith(RUN_PREFIX)) return state;
      return { ...state, items: mapShell(state.items, ev.id, (s) => ({ ...s, secret: ev.secret })) };
    case "thinking":
      return { ...wake(state, ev.parent), thinking: true };
    case "text_delta": {
      const s = wake(state, ev.parent);
      return { ...s, thinking: false, items: upsertText(s.items, ev.parent, ev.block_id, (t) => t + ev.text) };
    }
    case "assistant_text": {
      const s = wake(state, ev.parent);
      return { ...s, thinking: false, items: upsertText(s.items, ev.parent, ev.block_id, () => ev.text, ev.at) };
    }
    case "highlights": {
      // Before its words, for a reply on its way: the row is made here then.
      const items = upsertText(state.items, null, ev.block_id, (t) => t);
      return { ...state, items: items.map((it) => (it.type === "assistant" && it.id === ev.block_id ? { ...it, card: ev.card } : it)) };
    }
    case "widgets": {
      const items = upsertText(state.items, null, ev.block_id, (t) => t);
      return { ...state, items: items.map((it) => (it.type === "assistant" && it.id === ev.block_id ? { ...it, parts: ev.parts } : it)) };
    }
    case "tool_started": {
      const s = wake(state, ev.parent);
      return {
        ...s,
        thinking: false,
        items: insert(s.items, ev.parent, { type: "tool", id: ev.tool_use_id, name: ev.name, summary: ev.summary, status: "running", output: null, edit: null, children: [], startedAt: Date.now() }),
      };
    }
    // In plan mode Claude writes its plan to ~/.claude/plans; that's not a change to the project.
    case "edit_applied":
      if (isPlanFile(ev.path)) return state;
      return {
        ...state,
        editCount: state.editCount + 1,
        changedFiles: addChange(state.changedFiles, ev.path, ev.created, ev.hunks),
        lastEdited: ev.path,
        claudeEdits: state.claudeEdits + 1,
        selectedFile: state.follow ? ev.path : state.selectedFile,
        items: mapTools(state.items, ev.tool_use_id, (t) => ({ ...t, edit: { path: ev.path, created: ev.created, hunks: ev.hunks } })),
      };
    // A step claude was in the middle of when the person stopped the turn ends with an error result: that is the stop's doing,
    // not the work failing, so it reads as stopped. So does one a permission, a hook or the tool's own guard turned away: a
    // routine refusal that never ran, never red.
    case "tool_finished": {
      // Claude reads what was sent mid-turn along with the result of its own step (a helper's are its own), unless the step
      // is one a Stop cut off.
      const read = !state.stopRequested && state.items.some((it) => it.type === "tool" && it.id === ev.tool_use_id);
      return { ...state, unheard: read ? [] : state.unheard, items: mapTools(state.items, ev.tool_use_id, (t) => ({ ...t, status: ev.is_error ? (state.stopRequested || isRefusal(ev.output, t.name) ? "stopped" : "error") : "done", output: ev.output, endedAt: Date.now() })) };
    }
    case "agent_started":
      return { ...state, items: mapTools(state.items, ev.tool_use_id, (t) => ({ ...t, agent: { ...t.agent, type: ev.subagent_type, description: ev.description, requested: ev.model } })) };
    case "agent_model":
      // The main thread's: what the chat runs on now (the model menu names it).
      if (!ev.parent) return { ...state, model: ev.model };
      return { ...state, items: mapTools(state.items, ev.parent, (t) => ({ ...t, agent: { type: "general-purpose", description: "", ...t.agent, model: ev.model } })) };
    case "agent_progress":
      return {
        ...state,
        items: mapTools(state.items, ev.tool_use_id, (t) => ({ ...t, agent: { type: "general-purpose", description: "", ...t.agent, progress: { description: ev.description, tokens: ev.tokens, toolUses: ev.tool_uses, durationMs: ev.duration_ms } } })),
      };
    // The advisor is a step like any other in the turn's work: running while it's consulted, then what it said.
    case "advisor_started": {
      const s = wake(state, ev.parent);
      return { ...s, thinking: false, items: insert(s.items, ev.parent, { type: "tool", id: ev.id, name: "advisor", summary: "", status: "running", output: null, edit: null, children: [], startedAt: Date.now() }) };
    }
    case "advisor_done": {
      const summary = ev.outcome === "unavailable" ? `unavailable${ev.error_code ? ` (${ev.error_code})` : ""}` : ev.outcome;
      return { ...state, items: mapTools(state.items, ev.id, (t) => ({ ...t, summary, status: ev.outcome === "unavailable" ? "error" : "done", endedAt: Date.now() })) };
    }
    case "model_usage": {
      const sum = (f: (m: ModelCost) => number) => ev.models.reduce((n, m) => n + f(m), 0);
      return { ...state, modelUsage: ev.models, inputSeen: state.inputSeen + sum((m) => m.input_tokens), cacheReadSeen: state.cacheReadSeen + sum((m) => m.cache_read_tokens ?? 0) };
    }
    case "test_run": {
      const run: TestRunItem = { id: ev.tool_use_id, command: ev.command, run: ev.run };
      const others = state.testRuns.filter((r) => r.id !== run.id);
      return { ...state, testRuns: [...others, run] };
    }
    case "retrying":
      return { ...state, banner: { kind: "info", text: `Retrying (${ev.attempt}/${ev.max_retries}): ${ev.error}`, action: null } };
    case "context_used":
      return { ...state, contextUsed: ev.tokens, firstCall: state.firstCall ?? (startsAfresh(state) ? ev.tokens : null) };
    case "task_started":
      return ev.tool_use_id ? { ...state, backgroundRuns: { ...state.backgroundRuns, [ev.tool_use_id]: { status: "running" } } } : state;
    case "task_ended":
      return ev.tool_use_id ? { ...state, backgroundRuns: { ...state.backgroundRuns, [ev.tool_use_id]: { status: ev.status || "completed", summary: ev.summary } } } : state;
    case "background_tasks": {
      const since = new Map(state.backgroundTasks.map((t) => [t.id, t.since]));
      const ended = state.backgroundTasks.filter((t) => !ev.tasks.some((n) => n.id === t.id)).pop();
      return { ...state, lastEndedTask: ended ? ended.description || "a background task" : state.lastEndedTask, backgroundTasks: ev.tasks.map((t) => ({ id: t.id, taskType: t.task_type, description: t.description, since: since.get(t.id) ?? Date.now() })) };
    }
    case "todos":
      return ev.parent === null ? { ...state, todos: ev.items } : state;
    case "commands":
      return { ...state, commands: ev.commands };
    case "models":
      return { ...state, models: ev.models };
    case "mcp_tools":
      return { ...state, mcpTools: ev.tools };
    // /clear: a new conversation in the same folder. Changed files stay listed; the edits are still on disk.
    // Lantern runs /clear by starting the agent afresh, so no turn ends it: the chat is free again here.
    // A compaction takes a minute or so: the chat says so where it started, and the line stays where it happened.
    case "compacting": {
      if (state.items.some(compacting)) return { ...state, status: "running", thinking: false };
      const seq = state.seq + 1;
      return { ...state, status: "running", thinking: false, seq, items: [...state.items, { type: "compact", id: `c${seq}`, state: "running" }] };
    }
    case "compacted": {
      if (state.items.some(compacting)) return { ...state, items: state.items.map((it) => (compacting(it) ? { ...it, state: "done" as const } : it)) };
      // A reopened chat (no start was replayed), or one compacted before this window heard it start.
      const seq = state.seq + 1;
      return { ...state, seq, items: [...state.items, { type: "compact", id: `c${seq}`, state: "done" }] };
    }
    case "conversation_reset": {
      const unread = state.items.flatMap((it): Returned[] => (it.type === "user" && state.unheard.includes(it.id) && !it.auto && !it.click ? [{ text: it.text, draft: it.draft, why: "cleared" }] : []));
      return { ...state, ...unqueued({ ...state, returned: [...state.returned, ...unread] }, "cleared"), items: [], unheard: [], todos: [], sessionId: null, contextUsed: null, firstCall: null, thinking: false, cleared: true, reviewTarget: null, earlierTurns: 0, status: state.status === "running" ? "idle" : state.status, stopRequested: false };
    }
    case "turn_done": {
      const banner: Banner | null = ev.auth_hint
        ? { kind: "auth", text: signInText(state.provider), action: null }
        : state.banner?.kind === "info"
          ? null
          : state.banner;
      const seq = state.seq + 1;
      // A total lower than the last one is a claude that started over (a restart): what the earlier one cost is kept.
      // A provider that doesn't report dollars has none to count: only its tokens are known.
      const usd = reportsUsd(state.provider);
      const reported = usd ? ev.cost_usd : null;
      const restarted = reported !== null && reported < state.costSeen;
      const tokens = ev.session_tokens ?? state.sessionTokens;
      // A compaction the turn ended without (it failed, or was stopped) no longer says it is compacting.
      const items = state.items.some(compacting) ? state.items.map((it) => (compacting(it) ? { ...it, state: "ended" as const } : it)) : state.items;
      return {
        ...state,
        status: "idle",
        thinking: false,
        banner,
        seq,
        costBase: restarted ? state.costBase + state.costSeen : state.costBase,
        costSeen: reported ?? state.costSeen,
        contextWindow: ev.context_window ?? state.contextWindow,
        // The turn that ran /clear ends in an empty conversation; a marker alone would leave a blank chat, not the start screen.
        cleared: false,
        items: state.cleared ? items : [...items, { type: "turn", id: `t${seq}`, isError: ev.is_error && !state.stopRequested, stopped: state.stopRequested, result: ev.is_error ? ev.result : null, durationMs: ev.duration_ms, denied: ev.denied, cost: reported, tokens: ev.tokens ?? null }],
        ...(usd && ev.session_cost_usd != null ? { sessionCost: ev.session_cost_usd } : {}),
        sessionTokens: tokens,
        tokenBase: tokens < state.sessionTokens ? state.tokenBase + state.sessionTokens : state.tokenBase,
      };
    }
    case "permission_requested": {
      // Which agent asked is the chat's own provider, never a word in the request: only a chat on another agent's CLI than Claude
      // Code gets its kind of card (see PermissionCard). A chat on an endpoint of the user's is Claude Code underneath, so its
      // requests are Claude's (an AskUserQuestion has no command to show, which is all that card can read).
      const provider = providerIdOf(state.provider);
      return { ...state, items: [...state.items, { type: "permission", id: ev.request_id, toolName: ev.tool_name, input: ev.input, decision: null, at: Date.now(), ...(provider === "claude" || isGateway(provider) ? {} : { provider }) }] };
    }
    case "permission_auto_allowed":
      return {
        ...state,
        items: [...state.items, { type: "permission", id: ev.request_id, toolName: ev.tool_name, input: ev.input, decision: "allowed", autoRule: { scope: ev.scope, rule: ev.rule } }],
      };
    // Decided by the chat's provider's own Auto (a gateway chat's, on the endpoint's model), with no card.
    case "permission_judged":
      return {
        ...state,
        items: [...state.items, { type: "permission", id: ev.request_id, toolName: ev.tool_name, input: ev.input, decision: ev.allow ? "allowed" : "denied", judged: { by: ev.by, reason: ev.reason } }],
      };
    // Withdrawn while still pending (only those are: one answered in time never is), so the card says it wasn't answered,
    // even one this window allowed a moment too late: that answer was refused, and nothing ran. Not "You declined": nobody did.
    case "permission_withdrawn":
      return {
        ...state,
        items: state.items.map((it): ChatItem => (it.type === "permission" && it.id === ev.request_id && it.decision !== "denied" ? { ...it, decision: "denied", withdrawn: true } : it)),
      };
    case "permission_resolved": {
      // Answered (here, or on a paired phone first): the card closes with that answer, the one that counted. A card this
      // window answered at the same moment as a phone shows the phone's answer if the phone's came first.
      const decision = ev.allow ? "allowed" : "denied";
      return {
        ...state,
        items: state.items.map((it): ChatItem => (it.type === "permission" && it.id === ev.request_id && it.decision !== decision ? { ...it, decision } : it)),
      };
    }
    // The person stopped this turn (here, on a phone, or wherever it was asked for), before the interrupt landed. What
    // follows is the stop's: the step claude was in the middle of ends with an error result, and so does the turn.
    case "turn_stopping":
      return state.status === "running" ? { ...state, stopRequested: true, items: denyPending(state.items) } : state;
    case "session_ended": {
      const detail = lastLine(ev.stderr_tail);
      const text = `${agentName(state.provider)} stopped unexpectedly${ev.code === null ? "" : ` (exit code ${ev.code})`}.${detail ? ` ${detail}` : ""}`;
      const left = keepUnread(state, true);
      return {
        ...left,
        status: "ended",
        thinking: false,
        backgroundTasks: [],
        items: denyPending(failRunning(left.items, state.stopRequested)),
        banner: state.stopRequested ? state.banner : { kind: "error", text, action: "restart" },
      };
    }
    case "agent_setup": {
      // Nothing is thinking while it sets up: the worker's claude starts when setup is done.
      if (ev.phase === "done") return state.setup ? { ...state, setup: null, thinking: true } : state;
      if (ev.phase === "failed") return { ...state, thinking: false, setup: { status: "failed", index: ev.index, total: ev.total, command: ev.command, line: "", reason: ev.reason, tail: ev.tail } };
      // A line starting names its command; a progress line after it only says what it printed.
      const before = state.setup?.status === "running" ? state.setup : null;
      return { ...state, thinking: false, setup: { status: "running", index: ev.index, total: ev.total, command: ev.command || before?.command || "", line: ev.command ? "" : ev.line, reason: "", tail: "" } };
    }
    case "agent_wake":
      return { ...state, wakes: [...state.wakes, ev.text] };
    case "auto_paused":
      return state.autoPaused === ev.paused ? state : { ...state, autoPaused: ev.paused };
    // The main agent wrote to this worker: it shows as a message from it, and the worker is at work on it.
    case "agent_message": {
      const seq = state.seq + 1;
      return { ...state, seq, stopRequested: false, leadStopped: false, status: state.status === "idle" ? "running" : state.status, thinking: state.status === "idle" || state.thinking, items: [...state.items, { type: "user", id: `u${seq}`, text: ev.text, at: Date.now(), from: ev.from }] };
    }
    case "agent_asleep":
      return state.agentAsleep === ev.asleep ? state : { ...state, agentAsleep: ev.asleep };
    case "thread_parked":
      return state.threadParked === ev.parked ? state : { ...state, threadParked: ev.parked };
    // Stopped by the main agent, which is a decision of its own: the user's earlier Stop (if any) must not turn it into a
    // restart (the app restarts a chat that ended after the user pressed Stop).
    case "agent_stopped": {
      const left = keepUnread(state, false);
      return {
        ...left,
        status: "ended",
        thinking: false,
        stopRequested: false,
        leadStopped: true,
        items: denyPending(failRunning(left.items, true)),
        banner: ev.reason ? { kind: "error", text: ev.reason, action: null } : { kind: "info", text: "The Lead stopped this agent. Restart it to carry on.", action: "restart" },
      };
    }
    // The main agent's mode was lowered, so this worker's was too (its claude restarted on the same conversation).
    case "agent_mode":
      return { ...state, mode: ev.mode, autoApprove: ev.mode === "steps" ? state.autoApprove : false };
    case "review_target":
      return { ...state, reviewTarget: { pr: ev.pr, base: ev.base } };
    case "merge_proposed": {
      // Put back after a restart: the same card, where it was in the conversation.
      const was = ev.restored ? state.proposals.find((p) => p.status === "resting" && !!p.thread && p.thread === ev.thread) : undefined;
      const proposal: MergeProposal = { worker: ev.worker, thread: ev.thread ?? null, name: ev.name, branch: ev.branch, into: ev.into, summary: ev.summary, commits: ev.commits, files: ev.files, uncommitted: ev.uncommitted, loose: ev.loose, verdict: ev.verdict ?? null, status: ev.worker.startsWith(PAST) ? "resting" : "open", problem: null, attempts: 0, ...(was ? { at: was.at, after: was.after } : { at: Date.now(), after: state.items[state.items.length - 1]?.id }) };
      // One card per thread, and per branch: a name is free again only once the thread that had it is gone, so an earlier merge of
      // the same branch is a closed thread's, and its card would only repeat this one.
      return { ...state, proposals: [...state.proposals.filter((p) => p.worker !== ev.worker && p.branch !== ev.branch && (!p.thread || p.thread !== ev.thread)), proposal] };
    }
    case "thread_closed":
      return { ...state, proposals: state.proposals.map((p) => (p.status === "merged" && p.thread === ev.thread ? { ...p, tidied: true } : p)) };
    case "thread_suggestions":
      return { ...state, suggestions: ev.suggestions, ...(ev.suggestions.some((s) => !state.suggestions.some((old) => old.id === s.id)) ? { suggestedAt: { at: Date.now(), after: state.items[state.items.length - 1]?.id } } : {}) };
    case "merge_resolved":
      return {
        ...state,
        proposals: state.proposals.map((p): MergeProposal => {
          if (p.worker !== ev.worker) return p;
          const answered = { attempts: p.attempts + 1 };
          if (ev.outcome === "merged") return { ...p, ...answered, status: "merged", problem: null };
          if (ev.outcome === "declined") return { ...p, ...answered, status: "declined", problem: null };
          // Not what the user was shown any more: the card goes, saying why.
          if (ev.outcome === "changed") return { ...p, ...answered, status: "declined", problem: ev.detail };
          return { ...p, ...answered, problem: ev.outcome === "conflicts" ? `Conflicts with ${p.into} in ${ev.detail}.` : ev.detail };
        }),
      };
    case "unknown":
      return { ...state, debug: [...state.debug.slice(-99), JSON.stringify(ev.raw)] };
    case "parse_error":
      return { ...state, debug: [...state.debug.slice(-99), ev.line] };
    default:
      // An event this version doesn't know (a newer backend's): left alone, never an empty chat.
      return state;
  }
}

/** A message's pictures are kept only while it may have to be sent again: queued, unread, or on its way back to the box. */
function letGo(state: State): State {
  const kept = Object.keys(state.pictures).length;
  if (kept === 0) return state;
  const unread = state.items.flatMap((it) => (it.type === "user" && state.unheard.includes(it.id) ? [it.text] : []));
  const pictures = picturesIn([...state.queued, ...unread, ...state.returned.map((r) => r.text)].join("\n"), state.pictures);
  return Object.keys(pictures).length === kept ? state : { ...state, pictures };
}

export function reducer(state: State, action: Action): State {
  const next = reduce(state, action);
  return next === state ? state : letGo(next);
}

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case "ui_event": {
      // Nothing is running behind an asleep chat: whatever arrives late (its process ending) is not its news. Only its
      // coordinator lowering what it may run is (see `asleepCapped`).
      if (state.status === "asleep") return action.event.kind === "agent_mode" ? { ...state, asleepCapped: true } : state;
      // An event it doesn't know leaves the chat as it is (and isn't counted as Claude doing something).
      const next = applyEvent(state, action.event);
      // A dev server's output and a setup command's progress aren't Claude doing something, nor is a claude that has just
      // started (opening an asleep chat) saying what it can do.
      const ev = action.event;
      const aside = ev.kind === "agent_setup" || ev.kind === "session_started" || ev.kind === "commands" || ev.kind === "models" || ev.kind === "mcp_tools" || ((ev.kind === "shell_output" || ev.kind === "shell_done") && ev.id.startsWith(RUN_PREFIX));
      return next === state ? state : { ...next, activityAt: aside ? state.activityAt : Date.now() };
    }
    case "agent_available":
      return { ...state, status: state.folder ? state.status : "no_folder", setupError: null };
    case "claude_found":
      return { ...state, claudePath: action.path, setupError: null, status: state.folder ? state.status : "no_folder" };
    case "claude_missing":
      return { ...state, claudePath: null, setupError: action.error, status: "setup" };
    case "folder_opened": {
      const fresh = freshSession(state, action.folder);
      // A chat waking from sleep is still that conversation until its history arrives: it stays saved for the next launch, found
      // by its session, and called what it was called (not "New chat" for the moment it takes to load).
      if (state.status === "asleep") return { ...fresh, sessionId: state.sessionId, asleepTitle: state.asleepTitle, asleepSaved: state.asleepSaved };
      return action.title ? { ...fresh, asleepTitle: action.title } : fresh;
    }
    case "sleep":
      return { ...freshSession(state, action.folder), sessionId: action.sessionId, status: "asleep", asleepTitle: action.title, asleepSaved: action.saved ?? null };
    case "folder_cleared":
      return { ...freshSession(state, null), status: "no_folder" };
    case "history_loaded": {
      const replayed = action.events.reduce(applyEvent, { ...freshSession(state, state.folder), sessionId: action.sessionId });
      // The backend keeps the replayed session's last turn as turn 0; earlier turns' changes aren't known.
      const last = replayed.items.map((it) => it.type).lastIndexOf("user");
      const items = replayed.items.map((it, i): ChatItem => (i === last && it.type === "user" ? { ...it, turn: 0 } : it));
      // Its name stays until the history has the chat's own first prompt: a chat with no title of its own (another provider's)
      // is called what it was called, not "New chat" because the history has no prompt (or begins after it, on a later page).
      // An open chat that starts again on the same session was called by its first message: that is its name, too.
      const was = state.sessionId === action.sessionId ? state.items.find((it) => it.type === "user" && !it.auto) : undefined;
      const name = state.asleepTitle ?? (was?.type === "user" ? was.text.split("\n")[0] || null : null);
      const first = !action.earlier && items.some((it) => it.type === "user" && !it.auto);
      // A card the saved copy never saw end (Lantern quit while it waited, or an older build didn't save the answer) has
      // nothing waiting on it any more: no claude of the run that asked it is left to take an answer.
      // The replayed wakes were notes already sent (the Mac cleared them from its waiting list when they went): they wait
      // for nothing, and only a note the Mac still keeps comes back, with waits_restored after this.
      const left = keepUnread(state, false);
      // Only for the conversation it was written to: one that had none yet (cleared, or never started) isn't this one.
      const same = !!state.sessionId && state.sessionId === action.sessionId;
      const held = { pictures: left.pictures, ...(same ? { queued: left.queued, clicks: left.clicks, resend: left.resend, returned: left.returned } : unqueued(left, "moved")) };
      return { ...replayed, ...held, wakes: [], status: "starting", thinking: false, items: denyPending(settleRunning(withoutTimes(items))), movedFrom: action.movedFrom ?? null, earlierTurns: action.earlier ?? 0, asleepTitle: first ? null : name };
    }
    case "earlier_loaded": {
      // A page for a chat that has moved on (another session, or loaded further since) is let go.
      if (state.sessionId !== action.sessionId || state.earlierTurns !== action.expected) return state;
      // Numbered on their own, apart from the messages the chat has, so no two share an id.
      const scratch = action.events.reduce(applyEvent, { ...freshSession(state, state.folder), seq: -(action.hidden + 1) * 100_000 });
      // As a reopened chat's last turns do (history_loaded): a card these turns never saw end has nothing left waiting on it.
      const older = denyPending(settleRunning(withoutTimes(scratch.items)));
      const runs = scratch.testRuns.filter((r) => !state.testRuns.some((t) => t.id === r.id));
      return { ...state, items: [...older, ...state.items], testRuns: [...runs, ...state.testRuns], earlierTurns: action.hidden };
    }
    case "earlier_failed":
      return { ...state, banner: { kind: "error", text: action.text, action: null } };
    case "turn_numbered": {
      const at = state.items.map((it) => it.type === "user" && it.turn === undefined).lastIndexOf(true);
      if (at < 0) return state;
      return { ...state, items: state.items.map((it, i): ChatItem => (i === at && it.type === "user" ? { ...it, turn: action.turn } : it)) };
    }
    case "notes_applied":
      return state.notesApplied === action.text ? state : { ...state, notesApplied: action.text };
    case "session_ready": {
      // The claude that is ready now never had what the one before it hadn't read.
      const kept = state.unheard.length ? keepUnread(state, false) : state;
      return kept.status === "starting" ? { ...kept, status: "idle" } : kept;
    }
    case "provider_set": {
      const next = action.provider;
      // Another provider's models, commands and tools are not this one's: they come again from its own session.
      const moved = providerIdOf(state.provider) !== next.id ? { models: [], commands: [], mcpTools: [], modelUsage: [], model: null, contextUsed: null } : {};
      // Dollars it can't report are taken away, so nothing shown for this chat is a price it never had (a provider told late).
      const unpriced = reportsUsd(next) ? {} : { costBase: 0, costSeen: 0, sessionCost: null, items: state.provider ? state.items : state.items.map((it): ChatItem => (it.type === "turn" && it.cost ? { ...it, cost: null } : it)) };
      return { ...state, ...moved, ...unpriced, provider: next };
    }
    case "user_sent": {
      const seq = state.seq + 1;
      // Sent while a turn runs, it joins that turn: a Stop already asked for is still that turn's.
      const midTurn = state.status === "running";
      const pictured = imagesIn(action.text, action.pictures ?? {}).length;
      const pictures = pictured ? { ...state.pictures, ...action.pictures } : state.pictures;
      const item: ChatItem = { type: "user", id: `u${seq}`, text: action.text, at: Date.now(), ...(midTurn ? { midTurn } : {}), ...(pictured ? { images: pictured, pictured: true, ...(action.record ? { record: action.record, ...(keepsPictures(providerIdOf(state.provider)) ? {} : { windowOnly: true }) } : {}) } : {}), ...(action.auto ? { auto: true } : {}), ...(action.click ? { click: true } : {}), ...(action.switchedTo ? { switchedTo: action.switchedTo, ...(action.explained ? { explained: true } : {}) } : {}), ...(action.draft ? { draft: action.draft } : {}) };
      // A picked flavour went with this message.
      // The commands run since the last message went with this one (unless it's a slash command).
      // One that waited while the last turn ran goes ahead of this one, sent after that turn ended.
      const before = midTurn ? state.items : unheardLast(state);
      const sent = takesShellContext(action.text) ? before.map((it): ChatItem => (it.type === "shell" && !it.shared ? { ...it, shared: true } : it)) : before;
      // The revert note went with this message (a slash command gets none, so the note waits for the next).
      const noted = takesShellContext(action.text) ? [] : state.revertNotes;
      // The moved-folder note goes with the first message that isn't a slash command, like the revert notes.
      const movedFrom = takesShellContext(action.text) ? null : state.movedFrom;
      // Anything the user sends ends a run of automatic turns; the guard counts only the unattended ones.
      // A new message is a new turn: a /clear before it (which no turn ended) no longer hides its end.
      return { ...state, status: "running", thinking: true, stopRequested: midTurn && state.stopRequested, unheard: midTurn ? [...state.unheard, item.id] : [], cleared: false, seq, flavourPick: action.switchedTo ? null : state.flavourPick, explainPick: action.switchedTo ? false : state.explainPick, pictures, items: [...sent, item], revertUndo: null, restoreUndo: null, revertNotes: noted, movedFrom };
    }
    case "wakes_taken":
      return { ...state, wakes: [] };
    // What the backend kept waits, in front of any note that came since it said so (none is lost between the two), and none
    // twice: one already here, alone or in a message of them put back, isn't added again (see auto_turns.rs).
    case "waits_restored": {
      const kept = action.notes.filter((n) => !state.wakes.some((w) => w.includes(n)));
      return { ...state, autoPaused: action.paused, wakes: [...kept, ...state.wakes] };
    }
    // The notes it sent didn't go (its agent was down): they wait again, as the Mac kept them, for when it runs again.
    case "notes_returned":
      return { ...state, wakes: [action.text, ...state.wakes] };
    case "notes_refused": {
      // The message it showed for them never went: taken back, and the chat is idle as it was.
      const last = state.items[state.items.length - 1];
      const items = last?.type === "user" && last.auto && last.text === action.text ? state.items.slice(0, -1) : state.items;
      return { ...state, items, status: "idle", thinking: false, autoPaused: true, wakes: [action.text, ...state.wakes] };
    }
    case "orchestrator_set":
      return { ...state, orchestrator: action.on, ...(action.on ? {} : { coordinator: false, suggestions: [] }) };
    case "coordinator_set":
      return { ...state, coordinator: action.on };
    case "mode_changed":
      return { ...state, mode: action.mode, autoApprove: action.mode === "steps" ? (action.autoApprove ?? state.autoApprove) : false, ...(action.flavourStart !== undefined ? { flavourStart: action.flavourStart } : {}), ...(action.explainStart !== undefined ? { explainStart: action.explainStart } : {}) };
    case "review_set":
      return { ...state, review: action.review };
    case "flavour_picked":
      return { ...state, flavourPick: action.flavour, explainPick: !!action.flavour && !!action.explain };
    case "permission_decided":
      // The agent was waiting on the user, not quiet: its clock starts again from the answer.
      return {
        ...state,
        activityAt: Date.now(),
        items: state.items.map((it): ChatItem => (it.type === "permission" && it.id === action.id ? { ...it, decision: action.allow ? "allowed" : "denied", note: action.note } : it)),
      };
    // Only while a turn runs: a Stop that lands just after the turn ended would stay set while the chat sits idle, and
    // a crash later would then pass for the stop's (no error shown, and a quiet restart).
    case "stop_requested":
      return state.status === "running"
        ? {
            ...state,
            stopRequested: true,
            items: denyPending(state.items),
          }
        : state;
    // The old claude's cost is kept: the new one counts from nothing, and its first total may be more than the old one's.
    case "restarting":
      return {
        ...state,
        status: "starting",
        banner: null,
        // (What is unread stays until the new claude is there: a restart can be refused.)
        stopRequested: false,
        leadStopped: false,
        costBase: state.costBase + state.costSeen,
        costSeen: 0,
        tokenBase: state.tokenBase + state.sessionTokens,
        sessionTokens: 0,
        items: denyPending(state.items),
        // Continue fresh: a new session, whose context is its own (none until it reports it). Its first call isn't known: the
        // messages before it stay on screen, so it doesn't look like a new conversation (see startsAfresh).
        ...(action.fresh ? { contextUsed: null, firstCall: null } : {}),
      };
    // What "restarting" put away is the running claude's own count again (or what it has reported since).
    case "restart_refused":
      return {
        ...state,
        status: state.status === "starting" ? "idle" : state.status,
        costBase: state.costBase - action.seen.costSeen,
        costSeen: state.costSeen || action.seen.costSeen,
        tokenBase: state.tokenBase - action.seen.sessionTokens,
        sessionTokens: state.sessionTokens || action.seen.sessionTokens,
      };
    // As for "restarting": the new claude counts from nothing.
    case "claude_replaced":
      return { ...keepUnread(state, true), costBase: state.costBase + state.costSeen, costSeen: 0, tokenBase: state.tokenBase + state.sessionTokens, sessionTokens: 0 };
    case "select_file":
      return { ...state, selectedFile: action.path, follow: false };
    case "follow_latest":
      return { ...state, follow: true, selectedFile: state.lastEdited ?? state.selectedFile };
    // A failed call (a model change, an update) leaves the chat's status as it was: a turn may well be going on.
    // A start that failed has nothing running, so it's ended, with a restart to try again.
    case "failed":
      if (state.status === "starting") return { ...keepUnread(state, false), status: "ended", thinking: false, banner: { kind: "error", text: action.text, action: "restart" } };
      return { ...state, banner: { kind: "error", text: action.text, action: null } };
    // A message or an answer that didn't reach claude: the turn can't go on from here, so the chat ends and a restart resumes it.
    case "turn_failed": {
      const left = keepUnread(state, true);
      return { ...left, status: "ended", thinking: false, items: denyPending(failRunning(left.items)), banner: { kind: "error", text: action.text, action: "restart" } };
    }
    // Stop didn't reach claude: the turn runs on, so it isn't recorded as stopped.
    case "stop_failed":
      return { ...state, stopRequested: false, banner: { kind: "error", text: action.text, action: null } };
    case "dismiss_banner":
      return { ...state, banner: null };
    case "queue_set":
      return { ...state, queued: action.items, pictures: action.pictures ? { ...state.pictures, ...action.pictures } : state.pictures, clicks: state.clicks.filter((c) => action.items.includes(c)), resend: state.resend.filter((r) => action.items.includes(r)) };
    case "returned_taken":
      return { ...state, returned: [] };
    case "click_queued":
      return { ...state, queued: [...state.queued, action.text], clicks: [...state.clicks, action.text] };
    // A message sent mid-turn that never reached the agent: its bubble goes, and it waits with what is held.
    case "send_held": {
      const at = state.items.map((it) => it.type === "user" && it.turn === undefined && it.text === action.text).lastIndexOf(true);
      if (at < 0) return state;
      const gone = state.items[at] as Extract<ChatItem, { type: "user" }>;
      const without = { ...state, items: state.items.filter((_, i) => i !== at), unheard: state.unheard.filter((id) => id !== gone.id) };
      // As an unread one (see keepUnread): after a Stop it is the user's to send, otherwise it goes once the chat can take it.
      if (state.stopRequested) return gone.click ? without : { ...without, returned: [...state.returned, { text: action.text, draft: gone.draft, why: "stopped" }] };
      return { ...without, queued: [...state.queued, action.text], clicks: gone.click ? [...state.clicks, action.text] : state.clicks, resend: [...state.resend, action.text] };
    }
    case "run_started":
      return { ...state, run: { id: action.id, command: action.command, status: "running", code: null, output: "", url: null, startedAt: Date.now() } };
    case "run_closed":
      return state.run ? { ...state, run: null } : state;
    case "shell_started":
      return { ...state, items: [...state.items, { type: "shell", id: action.id, command: action.command, output: "", status: "running", code: null, startedAt: Date.now(), shared: false }] };
    case "revert_done": {
      const id = state.revertSeq + 1;
      const undo = undoOf(action.outcomes);
      const summary = revertSummary(action.outcomes);
      const notes = action.outcomes
        .filter((o) => o.status === "reverted" || o.status === "trashed")
        .map((o): RevertNote => ({ path: o.path, trashed: o.status === "trashed", since: action.since, revert: id }));
      // Only a revert that changed something can be undone; one that only met conflicts says so in the banner instead.
      return {
        ...state,
        revertSeq: id,
        revertUndo: undo.length ? { id, files: undo, summary } : state.revertUndo,
        revertNotes: [...state.revertNotes, ...notes],
        banner: undo.length ? state.banner : { kind: "info", text: summary, action: null },
      };
    }
    case "revert_undone":
      return {
        ...state,
        revertUndo: state.revertUndo?.id === action.id ? null : state.revertUndo,
        revertNotes: state.revertNotes.filter((n) => n.revert !== action.id),
        banner: { kind: "info", text: undoSummary(action.outcomes), action: null },
      };
    case "restore_done": {
      // A restore's notes are filed under its undo's number, below the reverts' (which count up from 1); 0 if it can't be undone.
      const revert = action.id === null ? 0 : restoreNoteId(action.id);
      const notes = action.files.map((f): RevertNote => ({ path: f.path, trashed: f.trashed, since: action.since, revert }));
      return { ...state, restoreUndo: action.id === null ? null : { id: action.id, summary: action.summary }, revertNotes: [...state.revertNotes, ...notes], banner: action.id === null ? { kind: "info", text: action.summary, action: null } : state.banner };
    }
    case "restore_undone":
      return { ...state, restoreUndo: state.restoreUndo?.id === action.id ? null : state.restoreUndo, revertNotes: state.revertNotes.filter((n) => n.revert !== restoreNoteId(action.id)), banner: { kind: "info", text: action.text, action: null } };
    case "notice":
      return { ...state, banner: { kind: "info", text: action.text, action: null } };
    case "changes_synced": {
      const now = new Map(action.files.map((f) => [f.path, f]));
      // Keep the list's order (the order Claude touched things); anything the backend adds goes at the end.
      const kept = state.changedFiles.filter((f) => now.has(f.path)).map((f) => ({ ...f, ...now.get(f.path)! }));
      const added = action.files.filter((f) => !state.changedFiles.some((c) => c.path === f.path));
      const changedFiles = [...kept, ...added];
      const same = changedFiles.length === state.changedFiles.length && changedFiles.every((f, i) => JSON.stringify(f) === JSON.stringify(state.changedFiles[i]));
      if (same) return state;
      const selectedFile = changedFiles.some((f) => f.path === state.selectedFile) ? state.selectedFile : (changedFiles[changedFiles.length - 1]?.path ?? null);
      return { ...state, changedFiles, selectedFile, editCount: state.editCount + 1 };
    }
  }
}
