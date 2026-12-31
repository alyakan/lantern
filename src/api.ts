import type { Insights } from "../shared/protocol/generated/Insights";
import type { InsightsRange } from "../shared/protocol/generated/InsightsRange";
import { Channel, invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ChangedFile } from "./store";
import type { FlavourGuide } from "./lib/pageNote";
import type { HookTable } from "./lib/chatHooks";
import type { RemoteClose, RemoteNewChat, RemoteRename, RemoteSetAccount, RemoteSetPermissions, RemoteSetPreset, RemoteSetWorkflow, RemoteSingle, WindowAccount, WindowChat, WindowModels, WindowPreset, WindowProvider, WindowRun, WindowSingle } from "./lib/remoteChats";
import type { PairView, RemoteView } from "./lib/remoteControl";
import type { Banner, BannerAction } from "./lib/banner";
import type { WebCard, WebClaudeView } from "./lib/webClaude";
import type { ArtifactListing } from "./lib/artifacts";
import type { ViewPlace } from "./lib/liveViewPlace";
import type { PastedImage } from "./lib/images";
import type { DroppedFile } from "./lib/drop";
import type { TodoCount, TodoEdit, TodoListing, TodoReminder } from "./lib/todos";
import type { WindowDesk } from "./lib/desk";
import type { WindowWork } from "./lib/phoneWork";
import type { Account, AsideEvent, AuthState, CaptureStatus, ChatSearchResults, CloseAgreed, CloseCheck, Dashboard, DashboardCommand, DashboardOptionsList, DashboardPreview, DashboardRun, DashboardState, DashboardValues, DirEntry, Endpoint, EndpointStatus, FileDiff, FolderSessions, FoundFile, GhAccess, HermesStatus, HistoryPage, HostedProvider, LinearWork, McpServerSpec, MemorySnapshot, MenuBarAction, MenuBarChat, MenuBarStats, MergeTestsInfo, MergeTestsReport, Mode, MovedFolder, NetworkDetail, NetworkView, NewRule, NewWorker, OldLocation, OpenedSession, OpenPr, OutsideTurns, ProjectPulls, ProviderInfo, ProviderListing, PrWatch, RecentFolder, RelocateOptions, RelocateOutcome, RelocationEntry, RelocationPreview, RepoStatus, RuleEntry, Served, SessionSummary, Settings, SetupSuggestion, ShipAction, ShipCard, ShipInfo, ShipRunCard, ShipWhich, SkillEntry, StorageOutcome, StorageView, TextQuery, TextResults, ThreadSpace, UiEvent, UpdateInfo, UpdateState } from "./types";

/** What becomes of a live view (live_view::LiveViewEvent): its picture each time it changes, or why there is none. */
export type LiveViewEvent = { kind: "picture"; png: string; width: number; height: number } | { kind: "failed" | "stopped" | "gone" | "unsealed" };

/** What the Changes pane compares against: the chat's start, the last message sent, or git's last commit. */
export type ChangeScope = "session" | "turn" | "git" | "pr" | "branch" | "commit";

/** A linked worktree of the chat's project. */
export interface Worktree {
  path: string;
  name: string;
  branch: string | null;
}

/** The worktree a chat works in (Claude entered one itself, or was put in one); `main`: the user chose to read the chat's own folder instead. */
export interface WorkView extends Worktree {
  main: boolean;
  /** The chat was put in it (enter_worktree, or the picker), rather than found from where it edited. */
  pinned: boolean;
}

/** A local branch under review: its commits (newest first) since it left `base`. */
export interface BranchReview {
  branch: string;
  /** What it is compared with: the branch it is stacked on, or the default branch. */
  base: string;
  /** Why it isn't the base the review named, when that one couldn't be found. */
  note?: string;
  commits: CommitInfo[];
}

/** One commit, as the branch list and the History list show it (`at` is ms since the epoch). */
export interface CommitInfo {
  sha: string;
  subject: string;
  author: string;
  at: number;
}

export type WriteResult = { status: "saved"; changed: boolean } | { status: "conflict"; current: string | null };

/** What reverting (or undoing a revert of) one file came to. `before` and `after` are the text either side of it (null: absent). */
export interface RevertOutcome {
  path: string;
  status: "reverted" | "trashed" | "conflict" | "not_revertible";
  before: string | null;
  after: string | null;
  reason: string | null;
}

/** What putting the folder back to before one of the user's messages would do (paths are whole). */
export interface RestorePlan {
  /** Files that go back to how they were: changed since, or deleted since. */
  put_back: string[];
  /** Files made since, which go to the Trash. */
  removed: string[];
  /** Files left alone, with why (links, a folder in the way). */
  skipped: { path: string; reason: string }[];
  /** Lines changed since, which are lost. */
  lines: number;
}

/** What a restore (or its undo) did. `id` is what Undo is asked with (null: it can't be undone). */
export interface RestoreResult {
  id: number | null;
  put_back: string[];
  removed: string[];
  skipped: { path: string; reason: string }[];
  /** After an undo: files edited since the restore, which were left as they are. */
  kept: string[];
}

/** Whether claude is logged in, and as whom. */
export interface ClaudeLogin {
  logged_in: boolean;
  account: string | null;
}

/** One picture of a waiting Variations card: a JPEG, base64. */
export type PermissionPicture = { media_type: string; data: string };
/** What a knob has in the running app after it was turned (the app clamps to its own range). */
export type KnobValue = { value: number };
/** What a Knobs card is shown of its app: JPEGs in base64 (the screen, or pictures of a replay with when, in ms, each was
 *  taken), or a replay as an H.264 mp4 in base64 with the picture it ends on as the one frame. */
export type TweakPreview = { frames: { data: string; at_ms: number }[]; video?: { data: string; duration_ms: number; width: number; height: number } };

/** Every chat-specific call names its slot: the chat (and claude process) it's about. */
export const api = {
  locateClaude: (pathOverride: string | null) => invoke<string>("locate_claude", { pathOverride }),
  /** Whether the claude at this path is logged in, and as whom; rejects when claude can't say. */
  claudeLogin: (claudePath: string, account: string | null = null) => invoke<ClaudeLogin>("claude_login", { claudePath, account }),
  /** The Claude accounts added besides the default login (Settings → Accounts). */
  listAccounts: () => invoke<Account[]>("list_accounts"),
  /** Adds an account, with the user's own setup shared into it; it is signed in with `accountLogin`. */
  addAccount: (name: string) => invoke<Account>("add_account", { name }),
  /** Signs the account out and takes it away (never the user's own setup it shares). */
  removeAccount: (claudePath: string, id: string) => invoke<void>("remove_account", { claudePath, id }),
  /** Opens the browser to sign the account in and waits for it; resolves with who it is now, rejects in words. */
  accountLogin: (claudePath: string, id: string) => invoke<ClaudeLogin>("account_login", { claudePath, id }),
  /** The providers a chat can run on: Claude Code, and each other whose CLI is installed. */
  listProviders: () => invoke<ProviderListing[]>("list_providers"),
  /** The endpoints the user set up (Settings → Endpoints), with whether each one's key variable is set in their login shell. */
  listEndpoints: () => invoke<EndpointStatus[]>("list_endpoints"),
  /** Saves the whole list; rejects, in words, with what to fix. Resolves to what was kept (ids made for new ones). */
  saveEndpoints: (endpoints: Endpoint[]) => invoke<Endpoint[]>("save_endpoints", { endpoints }),
  /** Asks an endpoint what models it serves; rejects, in words, when it can't say (then they are typed). */
  fetchEndpointModels: (url: string, keyEnv: string | null, endpointId: string | null = null) => invoke<Served>("fetch_endpoint_models", { url, keyEnv, endpointId }),
  /** Which providers run on an API key and which keys are saved. Never a key. */
  providerAuthState: () => invoke<AuthState>("provider_auth_state"),
  /** Hermes Agent: installed, and running on the Claude subscription plugin (see hermes.rs). */
  hermesStatus: () => invoke<HermesStatus>("hermes_status"),
  hermesSet: (on: boolean) => invoke<HermesStatus>("hermes_set", { on }),
  /** Saves Claude Code's API key in the Keychain; the key is not sent back. Rejects, in words, for a key that isn't one. */
  providerClaudeKeySet: (key: string) => invoke<AuthState>("provider_claude_key_set", { key }),
  providerClaudeKeyClear: () => invoke<AuthState>("provider_claude_key_clear"),
  /** Claude Code on its API key (true) or its own sign-in. New chats follow it; a running chat keeps what it started with. */
  providerClaudeUseKey: (on: boolean) => invoke<AuthState>("provider_claude_use_key", { on }),
  /** Saves an endpoint's key in the Keychain (for an endpoint that is saved); it wins over the variable the endpoint names. */
  endpointKeySet: (id: string, key: string) => invoke<AuthState>("endpoint_key_set", { id, key }),
  endpointKeyClear: (id: string) => invoke<AuthState>("endpoint_key_clear", { id }),
  /** The hosted providers (DeepSeek and the like), and whether each is connected. */
  hostedProviders: () => invoke<HostedProvider[]>("hosted_provider_list"),
  /** Makes the provider's endpoint if there is none and saves its key in the Keychain; the key is not sent back. */
  hostedProviderConnect: (id: string, key: string) => invoke<HostedProvider[]>("hosted_provider_connect", { id, key }),
  hostedProviderDisconnect: (id: string) => invoke<HostedProvider[]>("hosted_provider_disconnect", { id }),
  conversationMetadata: (sessionId: string) => invoke<string | null>("conversation_metadata", { sessionId }),
  /** Continues a long chat in a fresh session with only its words carried over (see continue_fresh in lib.rs). */
  continueFresh: (slot: string) => invoke<void>("continue_fresh", { slot }),
  conversationSettings: (slot: string, change?: { provider?: string; model?: string | null; effort?: string | null }) => invoke<import("../shared/protocol/generated/ConversationConfiguration").ConversationConfiguration>("conversation_settings", { slot, change: change ?? null }),
  conversationAction: (slot: string, action: "compact" | "clear") => invoke<void>("conversation_action", { slot, action }),
  /** `moved`: the change put the chat on another provider. */
  onConversationConfigured: (f: (r: { slot: string; provider: import("./types").ProviderInfo; moved?: boolean; mode: import("./types").Mode; autoApprove: boolean; model: string | null; effort: string | null }) => void) => listen<{ slot: string; provider: import("./types").ProviderInfo; moved?: boolean; mode: import("./types").Mode; autoApprove: boolean; model: string | null; effort: string | null }>("conversation-configured", (e) => f(e.payload)),
  startSession: (slot: string, claudePath: string, folder: string, settings: Settings) => invoke<ProviderInfo | null>("start_session", { slot, claudePath, folder, settings }),
  /** Restarts the chat's claude on the same session with another preset (main model and effort, advisor, subagents). */
  applyPreset: (slot: string, h: { model: string | null; effort: string | null; advisor: string | null; subagent_model: string | null; plugins_off?: boolean }) =>
    invoke<void>("apply_preset", { slot, model: h.model, effort: h.effort, advisor: h.advisor, subagentModel: h.subagent_model, pluginsOff: h.plugins_off ?? false }),
  /** Moves a started Claude chat to another account (an id; null is the default login): its claude restarts on the same session. */
  setAccount: (slot: string, account: string | null) => invoke<void>("set_account", { slot, account }),
  closeSession: (slot: string) => invoke<void>("close_session", { slot }),
  /** A chat and its threads (the chat first) go to sleep together: closed, and the threads' worktrees cleared of build output. */
  sleepTeam: (slots: string[]) => invoke<void>("sleep_team", { slots }),
  setModel: (slot: string, model: string | null) => invoke<void>("set_model", { slot, model }),
  /** Resolves to the turn's number (see the Changes pane's per-turn views). */
  /** `auto`: Lantern sends it, not the user (an agents' note to a Lead): the user's hooks aren't run for it. */
  /** `images`: pictures pasted into the box (see lib/images.ts), sent to Claude with the text. */
  /** `notes`: its threads' notes, an automatic turn, which the Mac refuses once the chat has had its cap of them (lib/autoTurns.ts). */
  /** `byUser`: an `auto` message a person sent with a click; every other `auto` one is an automatic turn (see auto_turns.rs). */
  sendMessage: (slot: string, text: string, auto?: boolean, images?: PastedImage[], notes?: boolean, byUser?: boolean, record?: string) => invoke<number>("send_message", { slot, text, ...(auto ? { auto } : {}), ...(images?.length ? { images } : {}), ...(notes ? { notes } : {}), ...(byUser ? { byUser } : {}), ...(record ? { record } : {}) }),
  /** The pictures of a sent message, read from the chat's transcript (null: one that isn't fit to show). */
  // Null: the chat's transcript has no such message.
  messagePictures: (slot: string, record: string) => invoke<(PastedImage | null)[] | null>("message_pictures", { slot, record }),
  /** The pictures among the files just dropped on the window: the backend reads the drop itself, and no path goes to it. */
  takeDroppedPictures: () => invoke<DroppedFile[]>("take_dropped_pictures"),
  /** Asks where to save a picture, and writes it there. Null: the user cancelled. */
  savePicture: (image: PastedImage) => invoke<string | null>("save_picture", { data: image.data }),
  /** Continue for a chat paused after its cap of automatic turns: it counts again, and its waiting notes go. */
  continueAutoTurns: (slot: string) => invoke<void>("continue_auto_turns", { slot }),
  /**
   * Asks a side question about the chat (`aside` names the popover's side chat, started by its first question): a read-only copy
   * of the chat's conversation answers it, as aside events. `model` null is the chat's own. Resolves to whether it has the
   * chat's conversation to go on (false: the chat has no messages yet).
   */
  asideAsk: (slot: string, aside: string, text: string, model: string | null) => invoke<boolean>("aside_ask", { slot, aside, text, model }),
  /** Closes a side chat: its claude stops and nothing of it is kept. */
  asideStop: (aside: string) => invoke<void>("aside_stop", { aside }),
  /** Ends the answer being written; the side chat stays for another question. */
  asideStopAnswering: (aside: string) => invoke<void>("aside_stop_answering", { aside }),
  /** What side chats say: their own event, apart from every chat's `onUiEvent`. */
  onAsideEvent: (cb: (e: AsideEvent) => void): Promise<UnlistenFn> => listen<AsideEvent>("aside-event", (e) => cb(e.payload)),
  /** The user approves a worker's merge: its branch goes into the main checkout (the outcome comes as `merge_resolved`). */
  approveMerge: (worker: string) => invoke<void>("orchestra_approve_merge", { worker }),
  declineMerge: (worker: string) => invoke<void>("orchestra_decline_merge", { worker }),
  /** The threads parked on their jobs now (a window opened after they parked missed the event). */
  parkedThreads: () => invoke<string[]>("orchestra_parked_threads"),
  /** What the merge card knows about its worker's tests: how they would run, the run going now, the last result and whether it still holds. */
  mergeTestsInfo: (worker: string) => invoke<MergeTestsInfo>("orchestra_merge_tests_info", { worker }),
  /** Runs the tests in the worker's worktree (the user asked): `command` is the words of what they typed, null for what the worktree says. Resolves when they end; null if they were cancelled. */
  runMergeTests: (worker: string, command: string[] | null) => invoke<MergeTestsReport | null>("orchestra_run_merge_tests", { worker, command }),
  cancelMergeTests: (worker: string) => invoke<void>("orchestra_cancel_merge_tests", { worker }),
  /** What a typed test command would run as: its words, or why it can't run. Nothing is run. */
  splitTestCommand: (text: string) => invoke<string[]>("merge_tests_split_command", { text }),
  /** "Run tests when a merge is proposed" (Settings). */
  setAutoMergeTests: (on: boolean) => invoke<void>("set_auto_merge_tests", { on }),
  setRestorePoints: (on: boolean) => invoke<void>("set_restore_points", { on }),
  /** Removes a worker's worktree; loose work needs `force`, and an unmerged branch is kept either way. */
  discardWorktree: (worker: string, force: boolean) => invoke<void>("orchestra_discard", { worker, force }),
  /** What closing a worker would throw away. Nothing is stopped or removed by asking. */
  /** A thread's story (its goal, steps, test counts, pictures, and merge sheet), and one of its pictures by the id the story gave. */
  threadStory: (worker: string) => invoke<import("../shared/protocol/generated/RemoteThreadStory").RemoteThreadStory>("orchestra_thread_story", { worker }),
  threadPicture: (worker: string, id: string) => invoke<import("../shared/protocol/generated/RemoteImage").RemoteImage>("orchestra_thread_picture", { worker, id }),
  /** What to say of the worktrees of chat `main`'s threads, by thread; `onRestsChanged` says to ask again. `chats`: every open chat's places (see `openFolders`). */
  threadSpace: (main: string, chats: Record<string, string[]>) => invoke<Record<string, ThreadSpace>>("thread_space", { main, chats }),
  onRestsChanged: (cb: () => void): Promise<UnlistenFn> => listen("rests-changed", () => cb()),
  /** Removes a merged thread's worktree and keeps its branch; rejects with why it couldn't. `named`: the files the user was told go with it. */
  removeThreadWorktree: (worker: string, named: string[], chats: Record<string, string[]>) => invoke<void>("remove_thread_worktree", { worker, named, chats }),
  closeWorkerCheck: (worker: string) => invoke<CloseCheck>("orchestra_close_check", { worker }),
  /** Stops a worker and removes its worktree and branch (and tells its main agent). Work that would be thrown away needs `agreed`: the numbers the user confirmed, which a worker that has gone on since is refused over. `thread`: its lasting id, and nothing is closed if `worker` is another's by now. */
  /** How many workers may run at once across all of Lantern (Settings → General). */
  setAgentLimit: (limit: number) => invoke<void>("set_agent_limit", { limit }),
  /** What the user saved for a project (its setup lines, its Run command): the backend runs them from here, never from a file in the project. */
  setProjectSetup: (folder: string, commands: string[], run: string | null) => invoke<void>("set_project_setup", { folder, commands, run }),
  /** The pre- and post-hooks the user wrote, workspace-wide and per project: the backend applies them where a message goes out and a turn ends. */
  setChatHooks: (table: HookTable) => invoke<void>("set_chat_hooks", { table }),
  /** What the project's files suggest for its setup and Run command. Only offered: nothing is saved until the user presses Save. */
  suggestSetup: (folder: string) => invoke<SetupSuggestion>("suggest_setup", { folder }),
  /** The user's answer on an agent whose setup failed: "start" it anyway, or run the setup "again"; or "stop" a setup that is running. */
  answerSetup: (worker: string, answer: "start" | "again" | "stop") => invoke<void>("orchestra_setup_answer", { worker, answer }),
  /** Starts the project's saved Run command in the chat's folder; `id` starts with "run-". Output comes as shell_output, then shell_done. */
  runProject: (slot: string, id: string) => invoke<void>("run_project", { slot, id }),
  /** What tidying up after the merge of `thread`'s `branch` would close and throw away; null when that thread is gone. */
  tidyCheck: (thread: string, branch: string) => invoke<(CloseCheck & { worker: string }) | null>("orchestra_tidy_check", { thread, branch }),
  /** Closes that thread, as closeWorker does: the slot it had, or null (nothing was touched) when it is gone. */
  tidy: (thread: string, branch: string, agreed?: CloseAgreed) => invoke<string | null>("orchestra_tidy", { thread, branch, agreed: agreed ?? null }),
  closeWorker: (worker: string, agreed?: CloseAgreed, thread?: string) => invoke<void>("orchestra_close_worker", { worker, agreed: agreed ?? null, thread: thread ?? null }),
  /** Starts a worker for the main agent `main`, as the user's own doing (the main agent is told). Resolves to the worker's id. */
  /** Moves the open chat `slot` under the Lead `main` as a thread (starting a coordinator moves its project's chats). */
  /** A thread goes to the account its coordinator is on now: "moved" (its claude was started again), "following" (nothing to do: it starts there), or "busy" (it is in the middle of something; ask again once it rests). */
  followAccount: (slot: string) => invoke<"moved" | "following" | "busy">("orchestra_follow_account", { slot }),
  adoptChat: (main: string, slot: string, name: string) => invoke<void>("orchestra_adopt_chat", { main, slot, name }),
  /**
   * Lists the asleep chat `slot` (it has no claude) as a thread of the Lead `main`, without waking it: the Lead sees it asleep
   * with its branch, reads its saved conversation, and a message to it wakes that one chat. `userChat`: one of the user's own
   * chats moved under the Lead, not a thread the Lead started.
   */
  adoptAsleep: (main: string, slot: string, name: string, folder: string, sessionId: string, branch: string | null, userChat: boolean) =>
    invoke<void>("orchestra_adopt_asleep", { main, slot, name, folder, sessionId, branch, userChat }),
  /** Starts a thread the Lead suggested, with its brief: the thread's slot. */
  startSuggested: (main: string, id: string) => invoke<string>("orchestra_start_suggested", { main, id }),
  dismissSuggested: (main: string, id: string) => invoke<void>("orchestra_dismiss_suggested", { main, id }),
  spawnWorker: (main: string, w: NewWorker) => invoke<string>("orchestra_spawn", { main, task: w.task, name: w.name, isolation: w.isolation, model: w.model, ...(w.provider ? { provider: w.provider } : {}) }),
  /** Tells a Lead's team the project's own roles (the built-in ones need no telling), so the Lead may ask for one by id. */
  /** Puts an idle agent to sleep to save memory (its claude stops; a message wakes it). Refused while it is in the middle of something. */
  sleepAgent: (slot: string) => invoke<void>("orchestra_sleep_agent", { slot }),
  /** A chat's "Review a thread's work before merging" switched: a line in its prompt, told with its next message. */
  setReview: (main: string, on: boolean) => invoke<void>("orchestra_set_review", { main, on }),
  /** "Let it answer its threads' approvals" for coordinator `main`. */
  setAnswers: (main: string, on: boolean) => invoke<void>("orchestra_set_answers", { main, on }),
  /** Runs a command the user typed after "!" in the chat's folder; its output comes as shell_output, then shell_done. */
  runShell: (slot: string, id: string, command: string) => invoke<void>("run_shell", { slot, id, command }),
  /** Asks the chat's claude something for Settings (MCP status and actions, reloading skills); resolves to its reply. */
  claudeRequest: <T = unknown>(slot: string, request: { subtype: string; [k: string]: unknown }) => invoke<T>("claude_request", { slot, request }),
  /** The skills and custom commands on disk: yours, the chat folder's, plugins'. */
  skillIndex: (slot: string | null) => invoke<SkillEntry[]>("skill_index", { slot }),
  readSkill: (slot: string | null, path: string) => invoke<string>("read_skill", { slot, path }),
  /** Makes a skill (a folder with a SKILL.md) or a command (a .md file) in yours (`user`) or the project's; resolves to its file. */
  skillCreate: (slot: string | null, kind: "skill" | "command", scope: "user" | "project", name: string, description: string) =>
    invoke<string>("skill_create", { slot, kind, scope, name, description }),
  /** Moves a skill's folder or a command's file to the Trash, where it can be put back; resolves to where it went. */
  skillDelete: (slot: string | null, path: string) => invoke<string>("skill_delete", { slot, path }),
  /** Saves a skill or command file's full text if the file is still `expected` (what was read); otherwise a conflict, nothing written. */
  skillSave: (slot: string | null, path: string, text: string, expected: string) => invoke<WriteResult>("skill_save", { slot, path, text, expected }),
  mcpAdd: (slot: string, spec: McpServerSpec) => invoke<string>("mcp_add", { slot, spec }),
  /** `scope` null: whichever scope it's in. */
  mcpRemove: (slot: string, name: string, scope: string | null) => invoke<string>("mcp_remove", { slot, name, scope }),
  /** A server's stored settings for the edit form: its secret values come back as "•••" (kept as they are when saved). */
  mcpForm: (slot: string, name: string, scope: string) => invoke<McpServerSpec>("mcp_form", { slot, name, scope }),
  /** Saves an edited server from where it is (`from`) to `spec`: the new entry is added before the old one is removed. */
  mcpEdit: (slot: string, from: { name: string; scope: string }, spec: McpServerSpec) => invoke<string>("mcp_edit", { slot, fromName: from.name, fromScope: from.scope, spec }),
  /** Types into a running command: a reply ending in "\r", or "\u0004" to end its input. */
  shellInput: (slot: string, id: string, text: string) => invoke<void>("shell_input", { slot, id, text }),
  stopShell: (slot: string, id: string) => invoke<void>("stop_shell", { slot, id }),
  /**
   * `byUser`: the user pressed Stop (in the window, on a thread's card or node). Lantern's own stops (a plan pause, a
   * switch made "now") leave it false, so a thread's coordinator isn't told the user stopped it.
   */
  /** `switching`: stopped for a change of the chat's settings, after which it carries on (its coordinator isn't told it ended). */
  interrupt: (slot: string, byUser = false, switching = false) => invoke<void>("interrupt", { slot, byUser, switching }),
  /**
   * `autoApprove`: Permissions Auto on Step by step (null keeps the chat's current setting). `team`: Workflow Team, which
   * makes the chat the Lead of a team (true) or an ordinary chat again (false); null leaves its role alone.
   */
  restartSession: (slot: string, mode: Mode, effort: string | null, autoApprove: boolean | null = null, team: boolean | null = null) => invoke<void>("restart_session", { slot, mode, effort, autoApprove, team }),
  /** `turn`: with the "turn" scope, which turn (the latest when null); `toTurn`: the end of a range of turns from it. */
  /** `pr`: with the "pr" scope, the pull request's number. */
  /** `base`: with the "branch" scope, the branch it is compared with (null: Lantern works it out). */
  getFileDiff: (slot: string, path: string, scope: ChangeScope = "session", turn: number | null = null, toTurn: number | null = null, pr: number | null = null, base: string | null = null) =>
    invoke<FileDiff>("get_file_diff", { slot, path, scope, turn, toTurn, pr, base }),
  /** `hints`: with "pr" and "branch", the reviewed files, which pick the repository in a folder that holds several. */
  changeSummary: (slot: string, scope: ChangeScope = "session", turn: number | null = null, toTurn: number | null = null, pr: number | null = null, hints: string[] | null = null, base: string | null = null) =>
    invoke<ChangedFile[]>("change_summary", { slot, scope, turn, toTurn, pr, hints, base }),
  /** `base`: the branch the review says it is stacked on; null lets Lantern work it out. */
  branchReview: (slot: string, hints: string[], base: string | null = null) => invoke<BranchReview>("branch_review", { slot, hints, base }),
  /** The newest commits of the worktree the Changes pane shows, newest first. Read one's files with the "commit" scope, its sha as `base`. */
  commitHistory: (slot: string) => invoke<CommitInfo[]>("commit_history", { slot }),
  /** The worktree the chat is working in (Claude entered one itself), whose changes Git and Branch show; null when it works in its own folder. */
  workFolder: (slot: string) => invoke<WorkView | null>("work_folder", { slot }),
  /** `main`: read Git and Branch from the chat's own folder even while it works in a worktree. */
  setViewMain: (slot: string, main: boolean) => invoke<void>("set_view_main", { slot, main }),
  /** The project's linked worktrees, for the Changes pane's picker. */
  listWorktrees: (slot: string) => invoke<Worktree[]>("list_worktrees", { slot }),
  /** Put the chat in one of them (`path` from listWorktrees), so Git and Branch read from it; null lets its latest edit decide again. */
  pinWorktree: (slot: string, path: string | null) => invoke<void>("pin_worktree", { slot, path }),
  /** `message` goes back to Claude: a reason, or the user's note on a reproduce or approval request. */
  /** `updatedInput`: on allow, the tool's input as it should run (AskUserQuestion's, with the user's answers). */
  /** Fails with store.ts's NOT_PENDING when the prompt was already answered (on a phone, say) or withdrawn. */
  respondPermission: (slot: string, requestId: string, allow: boolean, message: string | null = null, updatedInput: Record<string, unknown> | null = null) =>
    invoke<void>("respond_permission", { slot, requestId, allow, message, updatedInput }),
  /** One picture of a waiting Variations card, as Lantern shrank it (base64 of a JPEG). Fails once the card is answered. */
  permissionImage: (slot: string, requestId: string, index: number) => invoke<PermissionPicture>("permission_image", { slot, requestId, index }),
  /** Turns one knob of a waiting Knobs card in the running app; what the app has now. Fails once the card is answered. */
  tweakSet: (slot: string, requestId: string, id: string, value: number) => invoke<KnobValue>("tweak_set", { slot, requestId, id, value }),
  /** Plays the waiting Knobs card's animation again in the running app. */
  tweakReplay: (slot: string, requestId: string) => invoke<void>("tweak_replay", { slot, requestId }),
  /** What the running app looks like: its screen as it is, or (replay) its animation played again and filmed. */
  tweakPreview: (slot: string, requestId: string, replay: boolean) => invoke<TweakPreview>("tweak_preview", { slot, requestId, replay }),
  /** Step by step's flavours as the prompt Claude runs with has them: each one's instructions and its pages' headings. */
  stepsGuide: () => invoke<FlavourGuide[]>("steps_guide"),
  /** Where the main agent's helpers run from now on in this chat (null: ask each time again). */
  /** Makes an "Always allow" rule from a card (the request itself is answered by respondPermission). */
  addPermissionRule: (slot: string, rule: NewRule) => invoke<void>("add_permission_rule", { slot, rule }),
  /** The rules Settings lists: this chat's (when `slot` is open) and every folder's. */
  listPermissionRules: (slot: string | null) => invoke<RuleEntry[]>("list_permission_rules", { slot }),
  removePermissionRule: (slot: string | null, entry: RuleEntry) => invoke<void>("remove_permission_rule", { slot, entry }),
  gitBranch: (folder: string) => invoke<string | null>("git_branch", { folder }),
  /** Ship it's read-only look at the folder's repository: branch, remote, base branch, and whether gh is there. */
  shipInfo: (folder: string) => invoke<ShipInfo>("ship_info", { folder }),
  /** The pull request on the folder's branch and how its checks stand (read-only). Rejects when gh failed for a reason that may pass. */
  prWatch: (folder: string) => invoke<PrWatch>("pr_watch", { folder }),
  /** The end of the log of a failed check's run (`runId` is digits). */
  prFailureLog: (folder: string, runId: string) => invoke<string>("pr_failure_log", { folder, runId }),
  /** Whether the GitHub CLI is installed and logged in. */
  ghAccess: () => invoke<GhAccess>("gh_access"),
  /** The user's name for their messages (macOS full name, else git's user.name); null if none. */
  userName: () => invoke<string | null>("user_name"),
  /** Stops one of the chat's background tasks (a run_in_background command, a background agent). */
  stopTask: (slot: string, taskId: string) => invoke<void>("stop_task", { slot, taskId }),
  listSessions: (folder: string) => invoke<SessionSummary[]>("list_sessions", { folder }),
  searchHistory: (query: string) => invoke<ChatSearchResults>("search_history", { query }),
  /** Names a past session in Lantern (its History menu's Rename). The name beats every other title the session has. */
  renameSession: (sessionId: string, title: string) => invoke<void>("rename_session", { sessionId, title }),
  /** A past session's events, read from its transcript without starting claude (for Export as Markdown). */
  sessionEvents: (folder: string, sessionId: string) => invoke<UiEvent[]>("session_events", { folder, sessionId }),
  /** A short title for the session (Claude Code's, one made before, or a new one from its first prompt); null if none. */
  /** What the user named sessions (Rename), by session id: kept apart from the titles made for them. */
  renamedSessions: () => invoke<Record<string, string>>("renamed_sessions"),
  titleSession: (claudePath: string, folder: string, sessionId: string, prompt: string) => invoke<string | null>("title_session", { claudePath, folder, sessionId, prompt }),
  /** What happened in a session and what's next, from Claude Code's /recap; null when none could be made. */
  recapSession: (claudePath: string, folder: string, sessionId: string) => invoke<string | null>("recap_session", { claudePath, folder, sessionId }),
  recentFolders: () => invoke<RecentFolder[]>("recent_folders"),
  /** Replays a past session into the chat and resumes it. A session only in a folder's old place is copied into the folder first. */
  openSession: (slot: string, claudePath: string, folder: string, settings: Settings, sessionId: string) =>
    invoke<OpenedSession>("open_session", { slot, claudePath, folder, settings, sessionId }),
  /** The turns before the ones a chat has loaded: `hidden` is how many it still doesn't have, counted from the first. */
  earlierEvents: (folder: string, sessionId: string, hidden: number) => invoke<HistoryPage>("earlier_events", { folder, sessionId, hidden }),
  /** Which of the folders no longer exist. */
  foldersGone: (folders: string[]) => invoke<string[]>("folders_gone", { folders }),
  /** Whether a restart that didn't go through the window (a script swapping the app in place) asked for the chats back. */
  takeRestoreMarker: () => invoke<boolean>("take_restore_marker"),
  /** Where each folder was before it moved, as Lantern recorded it. */
  relocationsList: () => invoke<RelocationEntry[]>("relocations_list"),
  /** The recent folders that are gone, each with the place it probably moved to. */
  movedFolderCandidates: () => invoke<MovedFolder[]>("moved_folder_candidates"),
  /** The places the folder was before whose sessions can be brought over: named like it, or already brought over. */
  oldLocations: (folder: string) => invoke<OldLocation[]>("old_locations", { folder }),
  /** The open pull requests of the folder's repository (gh); rejects with a message for the user when gh is missing, logged out or the folder isn't on GitHub. */
  openPrs: (folder: string) => invoke<OpenPr[]>("list_open_prs", { folder }),
  /** How the repositories with a chat open stand (branches, pull requests and checks, merges, releases), for a phone's Work tab. */
  /** `fresh`: ask GitHub again rather than use what it said in the last 90 s (the Mac allows it every 15 s). */
  deskStatus: (fresh = false) => invoke<RepoStatus[]>("desk_status", { fresh }),
  projectPulls: (folder: string, fresh = false) => invoke<ProjectPulls>("project_pulls", { folder, fresh }),
  /** Checks a Linear API key and keeps it in the Keychain; it never comes back. */
  linearConnect: (key: string) => invoke<LinearWork>("linear_connect", { key }),
  linearDisconnect: () => invoke<void>("linear_disconnect"),
  /** Your issues in Linear (read-only); `fresh`: the Desk's Refresh. */
  linearWork: (fresh = false) => invoke<LinearWork>("linear_work", { fresh }),
  /** Every folder with sessions, gone ones included, for choosing where a folder was before. */
  knownFolders: () => invoke<FolderSessions[]>("known_folders"),
  /** What moving `old` to `next` would bring over. Nothing is changed. */
  relocationPreview: (old: string, next: string) => invoke<RelocationPreview>("relocation_preview", { old, new: next }),
  /** Records that the folder at `old` is now at `next`, carrying over what `options` chooses. Nothing is deleted or overwritten. */
  relocateFolder: (old: string, next: string, options: RelocateOptions) => invoke<RelocateOutcome>("relocate_folder", { old, new: next, options }),
  listDir: (slot: string, path: string) => invoke<DirEntry[]>("list_dir", { slot, path }),
  readFile: (slot: string, path: string) => invoke<string>("read_file", { slot, path }),
  /**
   * Saves the user's edit of a file in the chat's folder. `expected` is the text the editor was based on (null: the
   * file shouldn't exist): if the file isn't that any more nothing is written and the answer is a conflict, with what's
   * there now (null: gone).
   */
  writeFile: (slot: string, path: string, text: string, expected: string | null) => invoke<WriteResult>("write_file", { slot, path, text, expected }),
  /**
   * Puts the files back to how they stood before a range of turns (`scope` "turn", with `turn` and `toTurn`) or before
   * the chat ("session"). Each file comes with the text the user was shown as its current text (null: shown as deleted).
   */
  revertFiles: (slot: string, scope: ChangeScope, turn: number | null, toTurn: number | null, files: { path: string; expected: string | null }[]) =>
    invoke<RevertOutcome[]>("revert_files", { slot, scope, turn, toTurn, files }),
  /** Undoes a revert: each file goes back to `target` (null: absent), if it still holds `expected` (what the revert left). */
  undoRevert: (slot: string, files: { path: string; target: string | null; expected: string | null }[]) => invoke<RevertOutcome[]>("undo_revert", { slot, files }),
  /** The messages (by turn number) the chat has a restore point for: none when its folder isn't a git repository. */
  restorePoints: (slot: string) => invoke<number[]>("restore_points", { slot }),
  /** What putting the folder back to before message `turn` would change. Nothing is written. */
  restorePreview: (slot: string, turn: number) => invoke<RestorePlan>("restore_preview", { slot, turn }),
  /** Puts the folder back to before message `turn`, after keeping how it stands now. Rejects while Claude is working. */
  restoreFiles: (slot: string, turn: number) => invoke<RestoreResult>("restore_files", { slot, turn }),
  /** Takes the last restore back (`id` is what it returned). Files edited since stay as they are. */
  undoRestore: (slot: string, id: number) => invoke<RestoreResult>("undo_restore", { slot, id }),
  /** Saves an exported document at a path from the save dialog (a markdown file, anywhere). */
  /** Opens the save dialog and writes the document where the user picks; the path picked, or null if they cancel. */
  exportText: (fileName: string, text: string) => invoke<string | null>("export_text", { fileName, text }),
  /** Files in the chat's folder whose paths fuzzy-match `query`, best first. */
  findFiles: (slot: string, query: string) => invoke<FoundFile[]>("find_files", { slot, query }),
  /** Lines matching `query` across the chat folder's files. A newer search cancels an older one (it rejects). */
  searchText: (slot: string, query: TextQuery) => invoke<TextResults>("search_text", { slot, query }),
  /** For each file mention in Claude's text, the file in the chat's folder it means (null: not a file there). */
  resolveFiles: (slot: string, mentions: string[], wholePathsOnly = false) => invoke<(string | null)[]>("resolve_files", { slot, mentions, wholePathsOnly }),
  /** A newer Lantern already downloaded and verified, if there is one. */
  updateStatus: () => invoke<UpdateInfo | null>("update_status"),
  /** Installs the downloaded update and relaunches Lantern (stopping every chat's claude). */
  restartToUpdate: () => invoke<void>("restart_to_update"),
  onUpdateReady: (cb: (update: UpdateInfo) => void): Promise<UnlistenFn> => listen<UpdateInfo>("update-ready", (e) => cb(e.payload)),
  /** Where updating has got to, for a window that opened after it began. */
  updateState: () => invoke<UpdateState>("update_state"),
  /** Looks for a newer Lantern now and downloads it. If a check is already running, where that one has got to. */
  checkForUpdates: () => invoke<UpdateState>("check_for_updates"),
  /** The version of Lantern that's running. */
  appVersion: () => invoke<string>("app_version"),
  /** Help ▸ Report a Bug…: copies the diagnostics block to the clipboard and returns it. */
  copyDiagnostics: (claudePath: string | null, model: string | null, lastError: string | null) => invoke<string>("copy_diagnostics", { claudePath, model, lastError }),
  /** Every step of looking for, downloading and installing an update, as it happens. */
  onUpdateState: (cb: (state: UpdateState) => void): Promise<UnlistenFn> => listen<UpdateState>("update-state", (e) => cb(e.payload)),
  /** "Lantern ▸ Check for Updates…" was chosen in the app menu. */
  onCheckForUpdates: (cb: () => void): Promise<UnlistenFn> => listen("check-for-updates", () => cb()),
  /** The sidebar is now hidden, or collapsed: View's two sidebar items say what choosing them does. */
  sidebarMenu: (hidden: boolean) => invoke<void>("sidebar_menu", { hidden }),
  /** Anything is working (and the user allows it): the Mac is kept from idle sleep until it isn't. */
  /** Posts a macOS notification, in place of the one with the same id. `picture`: a waiting Variations card, whose first picture it carries. */
  bannerPost: (banner: Banner & { token: string; buttons: "decide" | "deny" | null }, picture?: { slot: string; requestId: string }) => invoke<void>("banner_post", { banner, picture: picture ?? null }),
  /** The user clicked a notification, or a button on it: which one (`id`), and which posting of it (`token`). */
  onBannerAction: (cb: (e: { id: string; token: string; action: BannerAction }) => void): Promise<UnlistenFn> => listen<{ id: string; token: string; action: BannerAction }>("banner-action", (e) => cb(e.payload)),
  /** Takes down the notifications with these ids. */
  bannerClear: (ids: string[]) => invoke<void>("banner_clear", { ids }),
  /** Brings Lantern's window to the front, for a banner's button that turned out to need it. */
  bannerShowWindow: () => invoke<void>("banner_show_window"),
  keepAwake: (working: boolean, allowed: boolean) => invoke<void>("keep_awake", { working, allowed }),
  /** The "Heavy jobs take turns" setting. Off, nothing a chat starts is held. */
  setHeavyTurns: (on: boolean) => invoke<void>("set_heavy_turns", { on }),
  /** Whether jobs outside Lantern take turns too, and the files that changes. */
  outsideTurns: () => invoke<OutsideTurns>("outside_turns"),
  setOutsideTurns: (on: boolean) => invoke<OutsideTurns>("set_outside_turns", { on }),
  setOutsideRunner: (id: string, ticked: boolean) => invoke<OutsideTurns>("set_outside_runner", { id, ticked }),
  /** The chats with a build, test or simulator boot waiting its turn. */
  heavyTurnsWaiting: () => invoke<string[]>("heavy_turns_waiting"),
  /** One line in sleep.log about a chat the window put to sleep (see lib/idleSleep.ts `sleepNote`). */
  sleepLog: (line: string) => invoke<void>("sleep_log", { line }),
  /** A menu bar item backed by an action was chosen: the action's id (see src/lib/actions.ts). */
  onMenuAction: (cb: (id: string) => void): Promise<UnlistenFn> => listen<string>("menu-action", (e) => cb(e.payload)),
  /** A folder in File ▸ Open Recent was chosen. */
  onOpenRecent: (cb: (path: string) => void): Promise<UnlistenFn> => listen<string>("open-recent", (e) => cb(e.payload)),
  /** The folder's artifacts (`.lantern/artifacts/`), newest first, and the key the sandboxed frame loads them under. */
  artifactsList: (folder: string) => invoke<ArtifactListing>("artifacts_list", { folder }),
  /** A Markdown or Mermaid artifact's text. */
  artifactsRead: (folder: string, name: string) => invoke<string>("artifacts_read", { folder, name }),
  /** Draws a reply's live view in a sealed web view of its own (see lib/liveViews.ts); pictures of it come to `hear`. */
  liveViewDraw: (id: string, source: string, style: string, width: number, hear: (event: LiveViewEvent) => void) => invoke<void>("live_view_draw", { id, source, style, width, onEvent: new Channel<LiveViewEvent>(hear) }),
  /** Puts it over its picture, to be used. False when its web view was let go. */
  liveViewPlace: (id: string, place: ViewPlace) => invoke<boolean>("live_view_place", { id, place }),
  liveViewAway: (id: string) => invoke<void>("live_view_away", { id }),
  /** Lets its web view go; every one with null. */
  liveViewDrop: (id: string | null) => invoke<void>("live_view_drop", { id }),
  /** The theme `lantern.css` gives artifacts, as CSS variables. */
  artifactsTheme: (vars: Record<string, string>) => invoke<void>("artifacts_theme", { vars }),
  /** The user's to-do list for the folder's project (its repository's, shared by worktrees). */
  todosList: (folder: string) => invoke<TodoListing>("todos_list", { folder }),
  /** How many to-dos are open and overdue in each folder's project. */
  todosCounts: (folders: string[]) => invoke<Record<string, TodoCount>>("todos_counts", { folders }),
  /** One edit of the folder's project's list by the user; answers with the list after it. */
  todosEdit: (folder: string, edit: TodoEdit) => invoke<TodoListing>("todos_edit", { folder, edit }),
  /** A project's to-do list changed (the user, Claude, or a reminder going off). */
  onTodosChanged: (cb: (key: string) => void): Promise<UnlistenFn> => listen<string>("todos-changed", (e) => cb(e.payload)),
  /** To-do reminders that just went off, for the window to post. */
  onTodosRemind: (cb: (due: TodoReminder[]) => void): Promise<UnlistenFn> => listen<TodoReminder[]>("todos-remind", (e) => cb(e.payload)),
  /** The folder's dashboards (`.lantern/dashboards/*.json`), each checked: a spec to render, or the issues in the file. */
  dashboardsList: (folder: string) => invoke<Dashboard[]>("dashboards_list", { folder }),
  /** Which of the folder's dashboards are trusted, what is running, and the history of runs. */
  dashboardsState: (folder: string) => invoke<DashboardState>("dashboards_state", { folder }),
  /** Trusts a dashboard as the user saw it (the hash they were shown); rejects if the file changed since. */
  dashboardTrust: (folder: string, file: string, hash: string) => invoke<void>("dashboard_trust", { folder, file, hash }),
  /** Each form's command in a dashboard, `~` expanded and its program found: what the user reads before trusting it. */
  dashboardCommands: (folder: string, file: string) => invoke<DashboardCommand[]>("dashboard_commands", { folder, file }),
  /** The list a select's options command printed the last time it ran for this dashboard file and these chosen values of what it depends on (null if never). Runs nothing. */
  dashboardOptions: (folder: string, file: string, form: string, field: string, values: DashboardValues) => invoke<DashboardOptionsList | null>("dashboard_options", { folder, file, form, field, values }),
  /** Runs a select's options command now and keeps its list (rejects with why it couldn't). Only from a click: Trust, Reload, Retry, Load options. */
  dashboardLoadOptions: (folder: string, file: string, form: string, field: string, values: DashboardValues) => invoke<DashboardOptionsList>("dashboard_load_options", { folder, file, form, field, values }),
  /** What pressing a form's button would run, with the values in (rejects with why when a value is wrong). */
  dashboardPreview: (folder: string, file: string, form: string, values: DashboardValues) => invoke<DashboardPreview>("dashboard_preview", { folder, file, form, values }),
  /** Runs a form of a trusted dashboard; resolves when it ends, with the run (also in the history). Rejects with why it didn't start. */
  dashboardRun: (folder: string, file: string, form: string, values: DashboardValues) => invoke<DashboardRun>("dashboard_run", { folder, file, form, values }),
  /** One kept run with its output (null when it has been deleted). */
  dashboardRunDetail: (folder: string, id: string) => invoke<DashboardRun | null>("dashboard_run_detail", { folder, id }),
  /** Stops a running form's command and what it started; false when it wasn't running. */
  dashboardStop: (folder: string, file: string, form: string) => invoke<boolean>("dashboard_stop", { folder, file, form }),
  dashboardDeleteRun: (folder: string, id: string) => invoke<boolean>("dashboard_delete_run", { folder, id }),
  dashboardClearRuns: (folder: string, file: string, form: string) => invoke<void>("dashboard_clear_runs", { folder, file, form }),
  /** A dashboard was trusted, started, stopped or finished a run, or a run was deleted. */
  onDashboardsChanged: (cb: () => void): Promise<UnlistenFn> => listen("dashboards-changed", () => cb()),
  /** The project's Ship card: its recipe, what is on main since the last release, the draft, the numbers, and what can be done now. Reads git and GitHub, so it takes seconds. */
  shipCard: (folder: string) => invoke<ShipCard>("ship_card", { folder }),
  /** Trusts the project's release recipe as the user read it (the hash they were shown); rejects if the file changed since. */
  shipTrust: (folder: string, hash: string) => invoke<void>("ship_trust", { folder, hash }),
  /** Starts a release action. Carries only which action and the token of the proposal the user confirmed: the Mac runs the recipe's commands, never one from here. */
  /** The one-time code a start must carry, asked for when the person confirms (it is replay protection, not proof of the confirm). */
  shipPrepare: (folder: string, token: string) => invoke<string>("ship_prepare", { folder, token }),
  shipStart: (folder: string, action: ShipAction, which: ShipWhich | null, token: string, nonce: string) => invoke<void>("ship_start", { folder, action, which, token, nonce }),
  shipStop: (folder: string) => invoke<boolean>("ship_stop", { folder }),
  shipDismiss: (folder: string) => invoke<void>("ship_dismiss", { folder }),
  /** The run going now (or the last that finished), without reading git and GitHub again. */
  shipRun: (folder: string) => invoke<ShipRunCard | null>("ship_run", { folder }),
  /** A release run started, moved a step, ended, or a recipe was trusted. */
  onShipChanged: (cb: () => void): Promise<UnlistenFn> => listen("ship-changed", () => cb()),
  /** The folder's Network tab: its watches, the requests that matched them (and summaries), and the capture's state. */
  networkState: (folder: string) => invoke<NetworkView>("network_state", { folder }),
  /** Lantern's capture: whether it's on, and how a phone connects to it. */
  captureStatus: () => invoke<CaptureStatus>("capture_status"),
  /** Starts its proxy and WireGuard endpoint; the status says why if it couldn't. */
  captureStart: () => invoke<CaptureStatus>("capture_start"),
  captureStop: () => invoke<CaptureStatus>("capture_stop"),
  /** One request's headers and bodies (rejects with why, e.g. the capture no longer has it). */
  networkResponse: (folder: string, id: string) => invoke<NetworkDetail>("network_response", { folder, id }),
  /** Removes a watch; false if the folder had none by that label. */
  networkUnwatch: (folder: string, label: string) => invoke<boolean>("network_unwatch", { folder, label }),
  networkRewatch: (folder: string, label: string, method: string | null, url: string) => invoke<void>("network_rewatch", { folder, label, method, url }),
  /** A folder's Network tab has something new: a match, a summary, a watch, or the capture starting or stopping. */
  onNetworkChanged: (cb: () => void): Promise<UnlistenFn> => listen("network-changed", () => cb()),
  /** The Storage tab: the last scan, Claude's suggestions on it, free space. */
  storageState: () => invoke<StorageView>("storage_state"),
  /** Starts a scan in the background; false when one is already running. */
  storageScan: () => invoke<boolean>("storage_scan"),
  storageCancel: () => invoke<void>("storage_cancel"),
  /** Deletes the items with these ids (from the last scan), each checked again first; the outcome says what each came to. */
  storageDelete: (ids: string[]) => invoke<StorageOutcome[]>("storage_delete", { ids }),
  /** Insights for a stretch of time, worked out from Claude Code's logs and git (reads weeks of logs: may take a few seconds the first time). */
  insights: (range: InsightsRange) => invoke<Insights>("insights", { range }),
  /** How the RAM is used and by which apps (read-only: process names, sizes and counts; nothing is stopped). */
  memorySnapshot: () => invoke<MemorySnapshot>("memory_snapshot"),
  /** Quits (or stops, or shuts down) the Memory tab's row called `name`; says what was done. */
  memoryQuit: (name: string) => invoke<string>("memory_quit", { name }),
  /** The menu bar item as the user chose it (mode, readout, alerts): pushed at launch and on every change. */
  setMenuBar: (config: { mode: "off" | "icon" | "full"; ram: boolean; disk: boolean; alerts: boolean }) => invoke<void>("set_menu_bar", { config }),
  /** The menu bar panel's numbers: RAM used and pressure, disk free and total (a few milliseconds). */
  menubarStats: () => invoke<MenuBarStats>("menubar_stats"),
  /** The panel is as tall as what it shows (logical pixels, kept within bounds by the backend). */
  menubarFit: (height: number) => invoke<void>("menubar_fit", { height }),
  menubarHide: () => invoke<void>("menubar_hide"),
  /** Asks the main window to do something (the backend checks it, brings the window forward and passes it on). Rejects with why. */
  menubarAct: (action: MenuBarAction) => invoke<void>("menubar_act", { action }),
  /** The main window: what the menu bar panel asked for. */
  onMenubarAction: (cb: (action: MenuBarAction) => void): Promise<UnlistenFn> => listen<MenuBarAction>("menubar-action", (e) => cb(e.payload)),
  /** The panel: it was just opened (refresh, and take the theme as it is now). */
  onMenubarShown: (cb: () => void): Promise<UnlistenFn> => listen("menubar-shown", () => cb()),
  /** The main window tells the panel which chats are open; the panel asks for them when it starts. */
  publishMenubarChats: (chats: MenuBarChat[]) => emit("menubar-chats", chats),
  onMenubarChats: (cb: (chats: MenuBarChat[]) => void): Promise<UnlistenFn> => listen<MenuBarChat[]>("menubar-chats", (e) => cb(e.payload)),
  askMenubarChats: () => emit("menubar-need-chats"),
  onMenubarNeedChats: (cb: () => void): Promise<UnlistenFn> => listen("menubar-need-chats", () => cb()),
  /** The scan moved on, finished, or Claude marked suggestions. */
  onStorageChanged: (cb: () => void): Promise<UnlistenFn> => listen("storage-changed", () => cb()),
  /** Settings › Web Claude: the connector claude.ai adds, its address, and who is connected. */
  webclaudeView: () => invoke<WebClaudeView>("webclaude_view"),
  /** On starts the connector and puts it on the internet with Tailscale Funnel; rejects, in words, when it can't. */
  webclaudeSetEnabled: (on: boolean) => invoke<WebClaudeView>("webclaude_set_enabled", { on }),
  /** Tries a connector that is on but not working now, not at its next turn. The view says how it went. */
  webclaudeRetry: () => invoke<WebClaudeView>("webclaude_retry"),
  webclaudeCards: () => invoke<WebCard[]>("webclaude_cards"),
  /** Allow needs the code the claude.ai sign-in page shows; rejects, in words, when it doesn't match. */
  webclaudeAllow: (id: string, allow: boolean, code: string | null) => invoke<void>("webclaude_allow", { id, allow, code }),
  webclaudeSetAuto: (on: boolean) => invoke<WebClaudeView>("webclaude_set_auto", { on }),
  webclaudeSetAutoRun: (on: boolean) => invoke<WebClaudeView>("webclaude_set_auto_run", { on }),
  webclaudeRevoke: (id: string) => invoke<void>("webclaude_revoke", { id }),
  /** The projects a Run card may pick from, as [folder, name]. */
  webclaudeProjects: () => invoke<[string, string][]>("webclaude_projects"),
  /** Run (true) or Decline (false) web Claude's work; `folder` picks the project when the card has none. Rejects with why it couldn't. */
  webclaudeRun: (id: string, run: boolean, folder: string | null) => invoke<void>("webclaude_run", { id, run, folder }),
  /** A card came or went, or a connection changed. */
  onWebclaudeChanged: (cb: () => void): Promise<UnlistenFn> => listen("webclaude-changed", () => cb()),
  /** Settings › Remote control: whether it is on, and the paired phones. */
  remoteSettings: () => invoke<RemoteView>("remote_settings"),
  remoteSetEnabled: (on: boolean) => invoke<RemoteView>("remote_set_enabled", { on }),
  remoteSetShowTitles: (on: boolean) => invoke<RemoteView>("remote_set_show_titles", { on }),
  remoteSetRichNotifications: (on: boolean) => invoke<RemoteView>("remote_set_rich_notifications", { on }),
  /** Holds the Mac awake while Remote control is on, so a phone away from home can still reach it. */
  remoteSetKeepAwake: (on: boolean) => invoke<RemoteView>("remote_set_keep_awake", { on }),
  remoteSetAnywhere: (on: boolean) => invoke<RemoteView>("remote_set_anywhere", { on }),
  remoteSetAllowAuto: (on: boolean) => invoke<RemoteView>("remote_set_allow_auto", { on }),
  /** Whether paired phones may run `!` commands on the Mac. Off by default. */
  remoteSetAllowShell: (on: boolean) => invoke<RemoteView>("remote_set_allow_shell", { on }),
  /** Imports the push key (a .p8 file) for the phones' lock-screen cards: checked, then kept in the Keychain. Rejects, in words, when it isn't one. */
  remoteSetLiveKey: (path: string, keyId: string, teamId: string) => invoke<RemoteView>("remote_set_live_key", { path, keyId, teamId }),
  /** A QR code a phone pairs with: one try, for five minutes. Rejects while Remote control is off. */
  remotePair: () => invoke<PairView>("remote_pair"),
  remotePairCancel: () => invoke<void>("remote_pair_cancel"),
  /** Forgets a paired phone: it can't connect again until it pairs again. */
  remoteRemoveDevice: (id: string) => invoke<RemoteView>("remote_remove_device", { id }),
  /** Tells the backend's session hub each open chat's title and which are asleep (see lib/remoteChats.ts). */
  remoteWindowChats: (chats: WindowChat[]) => invoke<void>("remote_window_chats", { chats }),
  /** Tells the backend what the Desks hold, for a phone's Desk (see lib/desk.ts windowDesk). */
  remoteWindowDesk: (desk: WindowDesk) => invoke<void>("remote_window_desk", { desk }),
  /** Tells the backend where the user's work stands, for a phone's Work tab (see lib/phoneWork.ts). */
  remoteWindowWork: (work: WindowWork) => invoke<void>("remote_window_work", { work }),
  /** A paired phone asked for a step of the user's work (the backend checked the item is listed and as the phone saw it): answered with remoteWorkStepDone. */
  onRemoteWorkStep: (cb: (r: { id: string; key: string; sig: string }) => void): Promise<UnlistenFn> => listen<{ id: string; key: string; sig: string }>("remote-work-step", (e) => cb(e.payload)),
  /** A paired phone asked the Mac to look at git, GitHub and Linear again. */
  onRemoteWorkRefresh: (cb: () => void): Promise<UnlistenFn> => listen("remote-work-refresh", () => cb()),
  /** The window's answer to a phone's step: "sent" to a chat or "started" one (and where), or why it didn't. */
  remoteWorkStepDone: (id: string, kind: "sent" | "started" | null, to: string | null, error: string | null) => invoke<void>("remote_work_step_done", { id, kind, to, error }),
  /** A paired phone opened a chat's Pull requests (`step` null) or tapped one of its buttons (`step`: the key it was shown). */
  onRemotePulls: (cb: (r: { id: string; slot: string; fresh: boolean; step: string | null }) => void): Promise<UnlistenFn> => listen<{ id: string; slot: string; fresh: boolean; step: string | null }>("remote-pulls", (e) => cb(e.payload)),
  /** The window's answer to a phone's Pull requests: the list as JSON, or what a step did; or why not. */
  remotePullsDone: (id: string, said: string | null, error: string | null) => invoke<void>("remote_pulls_done", { id, said, error }),
  /** The sidebar's One project (null: every project), for the phones that follow it. */
  remoteWindowSingle: (single: WindowSingle | null) => invoke<void>("remote_window_single", { single }),
  /** A phone connected or went: ask remoteSettings who is connected now. */
  onRemoteChanged: (cb: () => void): Promise<UnlistenFn> => listen("remote-changed", () => cb()),
  /** A paired phone asked for an asleep chat: wake it where it is. */
  onRemoteWake: (cb: (slot: string) => void): Promise<UnlistenFn> => listen<string>("remote-wake", (e) => cb(e.payload)),
  /** A paired phone asked to start a chat in a project: the window checks it, starts it on Ask, and answers with remoteNewChatDone. */
  onRemoteNewChat: (cb: (r: RemoteNewChat) => void): Promise<UnlistenFn> => listen<RemoteNewChat>("remote-new-chat", (e) => cb(e.payload)),
  /** Which presets a phone may choose between (see lib/remoteChats.ts WindowPreset), and where it may start a chat (WindowProvider). */
  remoteWindowControls: (presets: WindowPreset[], providers: WindowProvider[], models: WindowModels[], accounts: WindowAccount[], runs: WindowRun[] = []) => invoke<void>("remote_window_controls", { presets, providers, models, accounts, runs }),
  /** A paired phone asked to put a chat on Ask or Auto: the window checks it (Auto only if Settings allows it) and switches it. */
  onRemoteSetPermissions: (cb: (r: RemoteSetPermissions) => void): Promise<UnlistenFn> => listen<RemoteSetPermissions>("remote-set-permissions", (e) => cb(e.payload)),
  /** A paired phone asked to close a chat: the window checks it and closes it as the sidebar does. */
  onRemoteClose: (cb: (r: RemoteClose) => void): Promise<UnlistenFn> => listen<RemoteClose>("remote-close-chat", (e) => cb(e.payload)),
  /** A paired phone named a chat (the backend checked it has a conversation and the name is one). */
  onRemoteRename: (cb: (r: RemoteRename) => void): Promise<UnlistenFn> => listen<RemoteRename>("remote-rename-chat", (e) => cb(e.payload)),
  /** A phone picked the One project, or showed every project again. */
  onRemoteSingle: (cb: (r: RemoteSingle) => void): Promise<UnlistenFn> => listen<RemoteSingle>("remote-single", (e) => cb(e.payload)),
  /** A phone asked to make a chat of the project in `folder` its coordinator (the backend checked the folder is one of the Mac's projects). */
  onRemoteStartCoordinator: (cb: (folder: string) => void): Promise<UnlistenFn> => listen<string>("remote-start-coordinator", (e) => cb(e.payload)),
  /** A phone marked a thread (a chat that has a Lead) done, or open again. */
  onRemoteResolveThread: (cb: (r: { slot: string; resolved: boolean }) => void): Promise<UnlistenFn> => listen<{ slot: string; resolved: boolean }>("remote-resolve-thread", (e) => cb(e.payload)),
  /** A phone switched a coordinator's "Let it answer its threads' approvals" (the gateway checked the chat is a Lead). */
  onRemoteSetAnswerApprovals: (cb: (r: { slot: string; on: boolean }) => void): Promise<UnlistenFn> => listen<{ slot: string; on: boolean }>("remote-set-answer-approvals", (e) => cb(e.payload)),
  /** A paired phone asked to put a chat on Chat or Step by step. */
  onRemoteSetWorkflow: (cb: (r: RemoteSetWorkflow) => void): Promise<UnlistenFn> => listen<RemoteSetWorkflow>("remote-set-workflow", (e) => cb(e.payload)),
  /** A paired phone asked to put a chat on one of the presets. */
  onRemoteSetPreset: (cb: (r: RemoteSetPreset) => void): Promise<UnlistenFn> => listen<RemoteSetPreset>("remote-set-preset", (e) => cb(e.payload)),
  /** A paired phone asked to move a chat to one of the Claude accounts (null: the default login): the window checks it and restarts the chat on it. */
  onRemoteSetAccount: (cb: (r: RemoteSetAccount) => void): Promise<UnlistenFn> => listen<RemoteSetAccount>("remote-set-account", (e) => cb(e.payload)),
  /** A phone changed a working chat's settings (the backend checked it as it checks a change to an idle one): the window holds it. */
  onRemoteQueueSwitch: (cb: (r: { slot: string; change: unknown; when: string }) => void): Promise<UnlistenFn> => listen<{ slot: string; change: unknown; when: string }>("remote-queue-switch", (e) => cb(e.payload)),
  /** Where this window found claude, for the calls the backend makes itself (what Claude suggests on a phone). */
  remoteClaudePath: (path: string) => invoke<void>("remote_claude_path", { path }),
  /** The window's answer to a phone's new chat: the slot it made, or why it didn't. */
  remoteNewChatDone: (id: string, slot: string | null, error: string | null) => invoke<void>("remote_new_chat_done", { id, slot, error }),
  onUiEvent: (cb: (slot: string, event: UiEvent) => void): Promise<UnlistenFn> =>
    listen<{ slot: string; event: UiEvent }>("ui-event", (e) => cb(e.payload.slot, e.payload.event)),
};
