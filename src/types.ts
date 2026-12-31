import type { ReplyPart } from "../shared/protocol/generated/ReplyPart";
import type { ProviderUsage } from "../shared/protocol/generated/ProviderUsage";

/**
 * How a chat launches: Permissions Ask, Permissions Auto, or the Step by step workflow (a page per message, in a flavour:
 * see lib/flavour.ts), whose own Permissions are `auto_approve`. A chat's two settings, Permissions and Workflow, are
 * read from this with lib/workflow.ts.
 */
export type Mode = "ask" | "auto" | "steps";

/** Where an "Always allow" rule applies: this chat only, or every chat in the folder. */
export type RuleScope = "chat" | "folder";

/** What a rule matches within its tool's input (src-tauri/src/permission/rules.rs). */
/** What a project's files suggest for its setup lines and its Run command (see ProjectSetupDialog). */
export interface SetupSuggestion {
  commands: string[];
  run: string | null;
}

export type RuleMatcher = { kind: "any" } | { kind: "exact"; text: string } | { kind: "prefix"; text: string } | { kind: "dir"; path: string };

/** An "Always allow" rule: a tool and what of its calls it covers. */
export type Rule = { tool: string } & RuleMatcher;

/** A rule made from a card, and where it applies. */
export type NewRule = { scope: RuleScope } & Rule;

/** A rule as Settings lists it: `folder` is the folder a folder rule is for (null for a chat rule). */
export type RuleEntry = { scope: RuleScope; folder: string | null } & Rule;

export interface Hunk {
  old_start: number;
  old_lines: number;
  new_start: number;
  new_lines: number;
  lines: string[];
}

/** What an agent provider (the CLI behind a chat) can do (src-tauri/src/provider/mod.rs): the window hides what it can't. */
export interface Capabilities {
  supports_auto_mode: boolean;
  supports_advisor: boolean;
  reports_cost_usd: boolean;
  supports_skills: boolean;
  supports_effort: boolean;
  model_switchable: boolean;
  /** Lantern's own tools reach it, so what relies on them (the Network tab's Summarize) is offered. */
  supports_lantern_tools: boolean;
  /** It can be the Lead of a team (start agents): for now only Claude Code's. */
  can_lead_team: boolean;
  /** A paired phone can see and answer its approval cards (they come through Claude Code's permission bridge); Codex's ask in its own protocol. */
  phone_approvals: boolean;
  supports_images?: boolean;
  supports_compact?: boolean;
  supports_clear?: boolean;
  /** It can publish an artifact to a link the user can open and share (Claude Code's Artifact tool). */
  publishes_artifacts?: boolean;
  /** It can say what happened in a chat and what's next when the user comes back to it (Claude Code's /recap). */
  supports_recap?: boolean;
  /** In Auto mode, this chat skips permission checks instead of running a classifier or judge (opted-in gateway endpoints). */
  auto_bypasses_permissions?: boolean;
}

export interface ProviderInfo {
  id: string;
  capabilities: Capabilities;
}

/** A provider the window may start a chat on (the backend's `list_providers`): its models, and where its program is. */
export interface ProviderListing extends ProviderInfo {
  /** The model names its CLI takes, for the model picker and the "+ Agent" form. */
  models: string[];
  /** Its program, for starting a chat on it. Null for Claude Code when the window already found it. */
  binary: string | null;
  /** For an endpoint the user set up (run by Claude Code): which one. Null for every CLI. Its `id` here is "gateway:<endpoint id>". */
  endpoint?: { id: string; name: string; context_tokens?: number | null } | null;
}

/** A Claude account added in Settings → Accounts (the backend's `Account`): a login of its own, besides the default one. */
export interface Account {
  id: string;
  name: string;
}

/** An endpoint the user set up in Settings → Endpoints (the backend's `Endpoint`): where Claude Code sends a chat's requests. */
export interface Endpoint {
  /** Made by the backend when it is first saved; empty for one not saved yet. */
  id: string;
  name: string;
  url: string;
  /** The NAME of the environment variable that holds its key (never the key). */
  key_env: string | null;
  models: string[];
  /** Its chats may run on Auto, where the endpoint's own model approves their actions. Missing (an older backend) is off. */
  auto_mode?: boolean;
  /** In Auto mode, skip permission checks instead of judging each tool call (requires `auto_mode: true`). Missing is off. */
  bypass_permissions?: boolean;
  /** How many tokens its server holds in one conversation; null or missing leaves it to Claude Code (which takes it for a million). */
  context_tokens?: number | null;
  /** Its chats start with only what they need loaded, for a model with a small window. */
  lean?: boolean;
  /** Chats that run elsewhere may start threads on it, which sends it the project's code. Missing (an older backend) is off. */
  threads?: boolean;
}

/** What an endpoint's model list says of it. */
export interface Served {
  models: string[];
  /** What its server holds in one conversation, when it says (llama.cpp does). */
  context_tokens: number | null;
}

/** An endpoint with whether its key variable is set in the login shell (null: it has none). */
export interface EndpointStatus extends Endpoint {
  key_set: boolean | null;
  /** A key is saved for it in Settings (kept in the Keychain; never sent back). It wins over the variable. */
  saved_key: boolean;
}

/** A hosted provider (the backend's `HostedStatus`): a company whose Anthropic-compatible API a chat can run on, such as DeepSeek. */
export interface HostedProvider {
  id: string;
  name: string;
  url: string;
  models: string[];
  key_hint: string;
  /** Where the user makes a key. */
  key_page: string;
  /** The endpoint made for it, once connected. */
  endpoint_id: string | null;
  /** A key is saved for it. */
  connected: boolean;
}

/** What Settings → API keys shows (the backend's `AuthState`): which providers run on a key and which keys exist. Never a key. */
export interface AuthState {
  claude: { use_key: boolean; has_key: boolean };
  /** The ids of the endpoints that have a saved key. */
  endpoint_keys: string[];
  /** Why Codex has no key yet. */
  not_yet: string;
}

/** Hermes Agent (the backend's `HermesStatus`): its CLI is installed, and it runs on the Claude subscription plugin. */
export interface HermesStatus {
  installed: boolean;
  on: boolean;
}

/** One step in the agent's own progress checklist for a chat. */
export interface AgentTodo {
  content: string;
  status: string;
  active_form: string;
}

/** The short card a reply opens with (highlights.rs): a sentence, and up to a few lines under it. `more`: how many it had no room for. */
export interface HighlightCard {
  headline: string;
  lines?: { kind: "ask" | "todo" | "problem" | "point"; text: string }[];
  more?: number;
}

export type UiEvent =
  | { kind: "provider_changed"; provider: ProviderInfo; key: string }
  | { kind: "session_started"; session_id: string; model: string; cwd: string; permission_mode: string; claude_version: string }
  | { kind: "user_text"; text: string; at?: number; sent_by?: string; images?: number; record?: string }
  | { kind: "thinking"; parent: string | null }
  | { kind: "text_delta"; parent: string | null; block_id: string; text: string }
  | { kind: "assistant_text"; parent: string | null; block_id: string; text: string; at?: number }
  | { kind: "highlights"; block_id: string; card: HighlightCard }
  /** How the reply `block_id` is laid out around its live views (widgets.rs): sent again as each is written. */
  | { kind: "widgets"; block_id: string; parts: ReplyPart[] }
  | { kind: "tool_started"; parent: string | null; tool_use_id: string; name: string; summary: string }
  | { kind: "edit_applied"; parent: string | null; tool_use_id: string; path: string; created: boolean; hunks: Hunk[] }
  | { kind: "tool_finished"; parent: string | null; tool_use_id: string; is_error: boolean; output: string }
  | { kind: "test_run"; parent: string | null; tool_use_id: string; command: string; run: TestRun }
  /** The person stopped this chat's turn (here, on a phone, or wherever): what follows is the stop's, not a failure. */
  | { kind: "turn_stopping" }
  | { kind: "retrying"; attempt: number; max_retries: number; error: string }
  | { kind: "turn_done"; is_error: boolean; result: string | null; cost_usd: number | null; tokens?: number | null; session_cost_usd?: number | null; session_tokens?: number; duration_ms: number | null; auth_hint: boolean; denied: number; context_window: number | null }
  | { kind: "context_used"; tokens: number }
  | { kind: "background_tasks"; tasks: { id: string; task_type: string; description: string }[] }
  | { kind: "task_started"; task_id: string; tool_use_id: string }
  | { kind: "task_ended"; task_id: string; tool_use_id: string; status: string; summary: string }
  | { kind: "commands"; commands: SlashCommand[] }
  | { kind: "todos"; parent: string | null; items: AgentTodo[] }
  | { kind: "models"; models: ModelOption[] }
  | { kind: "mcp_tools"; tools: string[]; servers?: string[] }
  | { kind: "agent_model"; parent: string | null; model: string }
  | { kind: "agent_started"; tool_use_id: string; subagent_type: string; description: string; model: string | null }
  | { kind: "agent_progress"; tool_use_id: string; description: string; tokens: number; tool_uses: number; duration_ms: number }
  | { kind: "advisor_started"; parent: string | null; id: string }
  | { kind: "advisor_done"; parent: string | null; id: string; outcome: "reviewed" | "declined" | "unavailable"; error_code: string | null }
  | { kind: "model_usage"; models: ModelCost[] }
  | { kind: "conversation_reset" }
  /** The conversation is being compacted (/compact, the Compact menu, or Claude Code when the context was full): a minute or so. */
  | { kind: "compacting" }
  /** The conversation was compacted: the chat marks the place (the backend also brings the pre-hook back). */
  | { kind: "compacted" }
  | { kind: "permission_requested"; request_id: string; tool_name: string; input: unknown }
  | { kind: "permission_withdrawn"; request_id: string }
  | { kind: "permission_resolved"; request_id: string; allow: boolean; by: string }
  | { kind: "permission_auto_allowed"; request_id: string; tool_name: string; input: unknown; scope: RuleScope; rule: Rule }
  | { kind: "permission_judged"; request_id: string; tool_name: string; input: unknown; by: string; allow: boolean; reason: string }
  | { kind: "session_ended"; code: number | null; stderr_tail: string }
  | { kind: "shell_started"; id: string; command: string }
  | { kind: "shell_output"; id: string; text: string }
  | { kind: "shell_done"; id: string; code: number | null; stopped: boolean }
  | { kind: "shell_secret"; id: string; secret: boolean }
  /** On the main agent's chat: it started a worker, whose chat is the slot `worker` (open before its first event). */
  | { kind: "agent_spawned"; worker: string; name: string; brief: string; folder: string; branch: string | null; base: string | null; isolation: "worktree" | "shared"; mode: Mode; provider?: ProviderInfo; /** On an endpoint: its id (`provider` is then the one "gateway" all of them share). */ endpoint?: string; model?: string }
  /** On the main agent's chat: a note from Lantern for it (a worker finished, crashed or waits on the user). */
  | { kind: "agent_wake"; text: string }
  // The chat has had its cap of automatic turns in a row (its notes wait), or counts again (see lib/autoTurns.ts).
  | { kind: "auto_paused"; paused: boolean }
  /** On a worker: Lantern reviewed or tested a builder's work with it and closed it: its copy of the code is gone, its report stays. */
  /** On the Lead: where the review and test of a builder's latest work stands. */
  /** On a worker's chat: the main agent sent it this. */
  | { kind: "agent_message"; from: string; text: string }
  /** On a worker's chat: its claude was stopped to save memory (`asleep`), or started again: a message wakes it. */
  | { kind: "agent_asleep"; asleep: boolean }
  | { kind: "thread_parked"; parked: boolean }
  /** On a worker's chat: its claude was stopped on purpose, or never started (`reason`). */
  | { kind: "agent_stopped"; reason: string | null }
  /** On a worker's chat: it now runs on this mode, because its main agent's was lowered. */
  /** On a worker's slot: its worktree is being set up before it starts. "done": it starts now; "failed": it stopped at `command`. */
  | { kind: "agent_setup"; phase: "running" | "failed" | "done"; index: number; total: number; command: string; line: string; reason: string; tail: string }
  | { kind: "agent_mode"; mode: Mode }
  /** On the main agent's chat: it asks the user to merge a worker's branch. */
  | { kind: "merge_proposed"; /** The thread's lasting id: `worker` is another thread's after a restart (none: an older save). */ thread?: string | null; worker: string; name: string; branch: string; into: string; summary: string; commits: number; files: { path: string; added: number; removed: number }[]; uncommitted: number; loose: string[]; verdict?: string | null; /** Put back after a restart: not a new one. */ restored?: boolean }
  /** How that ended: "merged" (detail: the branch merged into), "conflicts" (the files), "declined", "failed" (why), or
   * "changed" (what changed since it was proposed: nothing was merged and the proposal is gone). */
  /** The subscription's five-hour window (the account's, whichever chat says): `used` 0–1, `resets_at` unix seconds. */
  | { kind: "provider_usage"; usage: ProviderUsage }
  | { kind: "plan_usage"; used: number; resets_at: number | null; status: string }
  /** The subscription's weekly window, the same way: `used` 0–1, `resets_at` unix seconds. */
  | { kind: "week_usage"; used: number; resets_at: number | null }
  /** The chat's review_target call: what the Changes pane compares (a pull request, or the checked-out branch against `base`; null: Lantern finds it). */
  | { kind: "review_target"; pr: number | null; base: string | null }
  /** On the main agent's chat: the threads it suggested that wait for the user to start or dismiss them, all of them each time. */
  | { kind: "thread_suggestions"; suggestions: ThreadSuggestion[] }
  | { kind: "merge_resolved"; worker: string; outcome: "merged" | "conflicts" | "declined" | "failed" | "changed"; detail: string }
  /** The thread with this lasting id was closed for good: nothing of it is left to tidy up. */
  | { kind: "thread_closed"; thread: string }
  | { kind: "unknown"; raw: unknown }
  | { kind: "parse_error"; line: string };

/** A thread the main agent suggested (suggest_thread): nothing runs until the user starts it. */
export interface ThreadSuggestion {
  id: string;
  name: string;
  why: string;
  brief: string;
}

/** What a side chat's claude says (src-tauri/src/aside.rs): one of the events of an answer, or a note from Lantern (why an answer was stopped). Never a chat's own event. */
export interface AsideEvent {
  aside: string;
  event?: UiEvent;
  note?: string;
}

export interface DirEntry {
  name: string;
  path: string;
  dir: boolean;
}

export interface SessionSummary {
  id: string;
  title: string;
  updated_ms: number;
  prompts: number;
}

export interface RecentFolder {
  path: string;
  updated_ms: number;
}

/** A folder that moved: the places it was before, most recent first. Its sessions are read from there too. */
export interface RelocationEntry {
  folder: string;
  aliases: string[];
}

/** A recent folder that no longer exists, and the one place it probably moved to (null: none, or more than one). */
export interface MovedFolder {
  old: string;
  suggested: string | null;
}

/** A place a folder's sessions were started in, that can be brought over (old_locations). */
export interface OldLocation {
  path: string;
  exists: boolean;
  sessions: number;
  updated_ms: number;
  /** Already brought over: its sessions are in History. */
  already: boolean;
}

/** A folder that has sessions, whether or not it still exists (known_folders). */
export interface FolderSessions {
  path: string;
  exists: boolean;
  sessions: number;
  updated_ms: number;
}

/** What moving a folder would bring over, read without changing anything. */
export interface RelocationPreview {
  sessions: number;
  bytes: number;
  project_entry: boolean;
  memory_files: number;
  rules: number;
  /** Links among the transcripts and memory files: skipped, not copied. */
  linked: number;
}

/** What to carry over with a move, besides its sessions and Lantern's own rules (always carried). */
export interface RelocateOptions {
  project_settings: boolean;
  memory: boolean;
}

export interface RelocateOutcome {
  project_keys: string[];
  memory_files: number;
  rules: number;
}

/** What a sleeping thread's row says of its worktree (the backend's orchestra::rest::Space). */
export interface ThreadSpace {
  /** The bytes of build output cleared as it slept; 0: none. */
  cleared: number;
  /** Its branch is merged, so its worktree can go: what that frees, and all that is in it but not in git, by name (a folder ends in /; Xcode's for it begin with ~/), which goes with it. */
  offer: { bytes: number; ignored: string[] } | null;
  /** Where its worktree is, whole, when it was being removed and couldn't be put back in its place. */
  aside: string | null;
}

/** What closing a worker would throw away (the backend's CloseCheck): asked before anything is stopped or removed. */
export interface CloseCheck {
  /** It has a worktree of its own; a worker in the shared folder only gets stopped. */
  worktree: boolean;
  /** Its worktree's folder was removed outside Lantern: nothing in it can be lost, and only its branch is left to delete. */
  gone?: boolean;
  branch: string | null;
  /** Files changed in its worktree and not committed. */
  uncommitted: number;
  /** Commits on its branch that aren't in the branch it started from, or was proposed into. */
  unmerged_commits: number;
}

/** The thread a merge card's "Tidy up" would close: its slot now, what would be thrown away, and whether it is at work. */
export type TidyFound = CloseCheck & { worker: string; working: boolean };

/** What the user agreed to lose by closing a worker: the numbers in the question they confirmed. */
export type CloseAgreed = Pick<CloseCheck, "uncommitted" | "unmerged_commits">;

/** What the user asks for when they start a worker from the canvas. */
export interface NewWorker {
  /** What the worker is asked to do: its brief. */
  task: string;
  /** Null: named from the task. */
  name: string | null;
  isolation: "worktree" | "shared";
  /** Null: the project's own model, as any chat there. */
  model: string | null;
  /** The provider it runs on, when not its main agent's own (absent: the main agent's, as the backend defaults). `model` is that provider's. */
  provider?: string;
}

/**
 * A past session as it opened: its events; the folder it was started in, when that was a place this folder moved from
 * (null otherwise); and why it's only readable, when its copy into the folder failed (null: it can be resumed).
 */
export interface OpenedSession {
  events: UiEvent[];
  /** How many turns before `events` are still on disk, for "Show earlier messages" (absent: none). */
  earlier?: number;
  moved_from: string | null;
  read_only: string | null;
  /** The CLI the chat runs on, and what it can do. */
  provider?: ProviderInfo;
  /** It had had its cap of automatic turns when last open: it opens paused (see auto_turns.rs). */
  auto_paused?: boolean;
  /** Its threads' notes not sent yet, oldest first. */
  waiting?: string[];
}

/** A run of a session's turns read from its transcript, and how many turns come before them. */
export interface HistoryPage {
  events: UiEvent[];
  hidden: number;
}

export interface FileDiff {
  path: string;
  original: string;
  current: string;
  created: boolean;
  deleted: boolean;
}

/** What a turn cost on one model (the main one, subagents', the advisor's). */
export interface ModelCost {
  model: string;
  cost_usd: number;
  /** Every input token: fresh, read from the cache and written to it. */
  input_tokens: number;
  output_tokens: number;
  /** The part of the input read from the prompt cache, and the part written to it. */
  cache_read_tokens?: number;
  cache_write_tokens?: number;
}

/** A slash command claude offers: built-in, custom (.claude/commands) or a skill. */
export interface SlashCommand {
  name: string;
  description: string;
  argument_hint: string;
}

/** An MCP server as claude reports it (the mcp_status control request). */
export interface McpServer {
  name: string;
  /** "connected", "needs-auth", "failed", "pending", "disabled"… */
  status: string;
  serverInfo?: { name?: string; title?: string; version?: string; icons?: { src: string }[]; websiteUrl?: string };
  /** How it's reached: { type: "stdio", command, args, env } or { type: "http" | "sse", url, headers }, or a claude.ai connector. */
  config?: Record<string, unknown>;
  /** "user", "local", "project", "claudeai", "dynamic"… */
  scope?: string;
  /** "plugin", "claudeai"… */
  source?: string;
  error?: string;
}

/** A skill or custom command found on disk (see src-tauri/src/skills.rs). */
export interface SkillEntry {
  name: string;
  kind: "skill" | "command" | "agent";
  /** "synced" is claude.ai's skills, kept in ~/.claude/skills/synced. */
  source: "user" | "project" | "plugin" | "synced";
  plugin: string | null;
  path: string;
  description: string;
  /** The plugin it comes from is turned off in settings, so claude doesn't load it. */
  disabled: boolean;
}

/** A server to add with `claude mcp add`. */
export interface McpServerSpec {
  name: string;
  transport: "stdio" | "http" | "sse";
  target: string;
  scope: "local" | "user" | "project";
  env: string[];
  headers: string[];
}

/** A model claude offers, in its order (recommended picks first). `value` is what --model takes; "default" = none. */
export interface ModelOption {
  value: string;
  display_name: string;
  description: string;
  resolved_model: string;
  /** The thinking-effort levels it takes; empty when it has none (e.g. Haiku). */
  effort_levels: string[];
}

/** How claude runs in a chat. null model or effort = Claude Code's default. */
export interface Settings {
  /** Which agent CLI runs the chat (absent: Claude Code, as for chats saved before there was a choice). */
  provider?: string;
  /** For a chat on an endpoint the user set up (`provider` is "gateway"): which one. */
  endpoint?: string;
  /** For a Claude chat: the account it runs on (an `Account` id); absent is the default login. */
  account?: string;
  mode: Mode;
  model: string | null;
  effort: string | null;
  /** In Step by step: Claude Code's auto mode approves actions instead of asking in the app. */
  auto_approve?: boolean;
  /** The preset: the advisor model and the subagents' model (null or absent = Claude Code's own settings). */
  advisor?: string | null;
  subagent_model?: string | null;
  /** Start claude without the user's plugins (a preset's Plugins: Off). */
  plugins_off?: boolean;
  /** Start the chat as the main agent of an orchestra: it can spawn workers. */
  orchestrator?: boolean;
  /** With `orchestrator`: the chat is its project's coordinator. */
  coordinator?: boolean;
  /** With `orchestrator`: "Review a thread's work before merging" is on (a line in its prompt). */
  review_threads?: boolean;
  /** A coordinator may allow its threads' harmless permission requests itself (only while it is on Auto). */
  answer_approvals?: boolean;
  /** Reopen the chat as a thread of an open main agent (a team restored after Lantern was closed). `read_only`: a shared thread, or one saved read-only before roles were gone. */
  /** `branch`: the one Lantern made for it (null when it shares the folder); its worktree's HEAD is the worker's to switch. */
  worker?: { name: string; parent: string; branch: string | null; shared: boolean; read_only: boolean };
  /** The user's notes for the project (the app cuts them to its limit): every new chat starts knowing them. A worker gets its Lead's. */
  project_notes?: string;
}

/** A file search result (see files::find): the file, and which characters of `rel` matched. */
export interface FoundFile {
  path: string;
  rel: string;
  hits: number[];
}

/** A text search across the folder's files (see files::search_text). */
export interface TextQuery {
  pattern: string;
  case_sensitive: boolean;
  whole_word: boolean;
  regex: boolean;
}

/** A run of a search result's text; `hit` marks what matched (see history_search.rs). */
export interface ChatPiece {
  text: string;
  hit: boolean;
}

/** A past chat whose text has what was searched for: its title, where it opens, and up to two lines around the match. */
export interface ChatHit {
  id: string;
  title: ChatPiece[];
  folder: string;
  project: string;
  updated_ms: number;
  snippets: { role: "user" | "assistant"; pieces: ChatPiece[] }[];
}

export interface ChatSearchResults {
  /** Newest first. */
  chats: ChatHit[];
  /** It stopped (its limit, or its time) before it had read every chat. */
  partial: boolean;
  /** A newer search replaced it: the answer is of no use. */
  cancelled: boolean;
}

export interface TextResults {
  files: { path: string; rel: string; lines: { line: number; pieces: { text: string; hit: boolean }[] }[]; more: number }[];
  /** More matches than listed. */
  truncated: boolean;
}

/** A test run read from a Bash step's output (see src-tauri/src/test_runs.rs). */
export interface TestRun {
  framework: string;
  /** Can be "failed" with no failed test: a suite that didn't load, a build error. */
  outcome: "passed" | "failed" | "unknown";
  passed: number;
  failed: number;
  skipped: number;
  duration_ms: number | null;
  /** Failed cases when the output names them; passed and skipped ones when it lists them. */
  cases: TestCase[];
  /** The end of the output, for when the cases couldn't be read. */
  tail: string;
}

export interface TestCase {
  name: string;
  suite: string | null;
  status: "passed" | "failed" | "skipped";
  duration_ms: number | null;
  message: string | null;
  /** `path:line` */
  location: string | null;
}

/** A downloaded update that's waiting (the backend's `UpdateInfo`). `notes`: the release's body, its "What's new". */
export interface UpdateInfo {
  version: string;
  notes?: string;
}

/** Where updating Lantern has got to (the backend's `UpdateState`). */
export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "up_to_date" }
  | { kind: "downloading"; version: string; downloaded: number; total: number | null }
  | { kind: "ready"; version: string; notes?: string }
  | { kind: "installing"; version: string }
  | { kind: "restarting" }
  | { kind: "failed"; error: string };

/** Lantern's capture (the backend's `capture::Status`): whether it's on, and how a phone connects to it. */
export interface CaptureStatus {
  running: boolean;
  /** The phone's Wi-Fi proxy: this Mac's address and port, e.g. "192.168.1.20:8888". */
  proxy: string | null;
  /** The page that hands out Lantern's root certificate. */
  setupUrl: string | null;
  /** The phone's WireGuard config, and it as an SVG QR code for the WireGuard app to scan. */
  wireguardConfig: string | null;
  wireguardQr: string | null;
  /** Why it couldn't start, or why the phone can't reach it. */
  error: string | null;
  /** Requests it has now. */
  captured: number;
}

/** One request Lantern's capture recorded, without its headers or bodies (see network.rs). */
export interface NetworkTx {
  id: string;
  revision: number;
  /** Milliseconds since 1970. */
  started_at: number;
  method: string;
  url: string;
  host: string;
  path: string;
  status: number | null;
  duration_ms: number | null;
  state: "pending" | "completed" | "failed";
  error: string | null;
  request_content_type: string | null;
  response_content_type: string | null;
  request_size: number;
  response_size: number;
}

/** A kind of request the user said matters, in a folder: any URL containing `url` (`*` for anything). */
export interface NetworkWatch {
  label: string;
  method: string | null;
  url: string;
}

/** Claude's summary of one response (markdown), with enough of the request to show after the capture forgets it. */
export interface NetworkSummary {
  id: string;
  method: string;
  url: string;
  status: number | null;
  started_at: number;
  text: string;
  written_at: number;
}

export interface NetworkItem {
  tx: NetworkTx;
  /** The watch it matched; null when only its summary is left. */
  watch: string | null;
  summary: NetworkSummary | null;
  /** Lantern still has its response to show. */
  has_response: boolean;
}

export type NetworkLink = { status: "unknown" } | { status: "connected" } | { status: "not_running" } | { status: "error"; message: string };

/** What a folder's Network tab shows. */
export interface NetworkView {
  link: NetworkLink;
  watches: NetworkWatch[];
  /** Newest first. */
  items: NetworkItem[];
}

/** A problem found in a dashboard file, where it is (like `panels[0].fields[2].default`; empty for the whole file) and what's wrong. */
export interface DashboardIssue {
  path: string;
  message: string;
}

export type DashboardFieldKind = "text" | "number" | "select" | "multiselect" | "toggle";

export interface DashboardField {
  id: string;
  type: DashboardFieldKind;
  label?: string;
  required: boolean;
  /** A string, number, boolean or list of strings, matching the type. */
  default?: string | number | boolean | string[];
  /** Select and multiselect only. */
  options?: string[];
  /** Select and multiselect only, instead of `options`: a command whose last line of output is a JSON list of strings, run when the form opens. */
  optionsFrom?: { command: string[]; dependsOn?: string[] };
  /** Number only. */
  min?: number;
  max?: number;
}

export interface DashboardAction {
  /** The program, then its arguments; `{field}` stands for that field's value. */
  command: string[];
  /** Shown, with the values in, before the command runs. */
  confirm?: string;
  output: "json" | "text";
}

export type DashboardPanel =
  | { type: "form"; id: string; title?: string; fields: DashboardField[]; action: DashboardAction }
  /** `of` is the id of the form it belongs to. */
  | { type: "result" | "history"; id?: string; title?: string; of: string };

export interface DashboardSpec {
  title: string;
  panels: DashboardPanel[];
}

/** One file in a folder's `.lantern/dashboards/`: its checked spec, or why it isn't one. Lantern checks; the UI only renders. */
export interface Dashboard {
  file: string;
  /** SHA-256 of the exact bytes that were checked; what trusting a dashboard pins. */
  hash: string;
  spec: DashboardSpec | null;
  issues: DashboardIssue[];
}

/** What a form's fields were set to: field id to a string, number, boolean or list of strings. */
export type DashboardValues = Record<string, string | number | boolean | string[]>;

/** One run of a dashboard form, as kept in the history. */
export interface DashboardRun {
  id: string;
  file: string;
  form: string;
  /** Milliseconds since 1970. */
  started_at: number;
  duration_ms: number;
  /** Null when a signal ended it (stopped or timed out) rather than the command exiting. */
  exit_code: number | null;
  stopped: boolean;
  timed_out: boolean;
  inputs: DashboardValues;
  /** The program and arguments that ran, with the values in. */
  args: string[];
  stdout: string;
  stderr: string;
  /** More than the kept amount was printed; the start is missing. */
  truncated: boolean;
  /** For a form whose output is "json": the last line of stdout, when it parsed as an object or a list. */
  output: Record<string, unknown> | unknown[] | null;
}

/** A run without its output, as the history list has it; the output is fetched (`dashboardRunDetail`) for the one opened. */
export type DashboardRunSummary = Pick<DashboardRun, "id" | "file" | "form" | "started_at" | "duration_ms" | "exit_code" | "stopped" | "timed_out" | "inputs">;

/** What the Dashboard tab knows about a folder besides its files. */
export interface DashboardState {
  /** Hashes of the dashboards the user trusted; one whose hash isn't here asks first. */
  trusted: string[];
  running: { file: string; form: string }[];
  /** Newest first. */
  runs: DashboardRunSummary[];
}

/** One form's command as the trust card shows it: what would run, before any value is in. */
export interface DashboardCommand {
  form: string;
  title?: string;
  /** "action": what the form's button runs. "options": what loads a select's options by itself when the form opens. */
  kind: "action" | "options";
  /** For "options": the field whose options it loads. */
  field?: string;
  /** For "options": the fields whose chosen values it takes (a `{field}` in the command), so the list is one per value. */
  depends_on?: string[];
  /** The program and arguments as written, `~` as the home folder; `{field}` stands for that field's value. */
  command: string[];
  /** Where the program is on disk; null with `error` saying why not. */
  program: string | null;
  error: string | null;
}

/** The list a select's options command printed the last time it ran for this dashboard file. */
export interface DashboardOptionsList {
  options: string[];
  /** Milliseconds since 1970. */
  loaded_at: number;
}

/** What pressing a form's button will run, worked out by the code that runs it. */
export interface DashboardPreview {
  args: string[];
  confirm: string | null;
}

export type StorageKind = "worktree" | "repo" | "build_output" | "cache" | "simulator" | "archive" | "temp" | "download" | "trash";
/** How safe it is to delete: blocked items hold unsaved work and can't be deleted at all. */
export type StorageRisk = "safe" | "review" | "blocked";

/** One thing the Storage scan found that could be cleared. */
export interface StorageItem {
  id: string;
  kind: StorageKind;
  name: string;
  path: string;
  bytes: number;
  risk: StorageRisk;
  /** "permanent" is deleted for good; "trash" takes no space back until the Trash is emptied. */
  removal: "permanent" | "trash" | "worktree" | "simulator_device" | "simulator_runtime";
  /** What it is, and how it comes back if removed. */
  note: string;
  /** Why it isn't safe (review and blocked items). */
  warning: string | null;
  /** The scan ticks it to begin with. */
  ticked: boolean;
  idle_days: number | null;
  /** The id of the worktree or project it is inside, which deleting takes along. */
  within: string | null;
  /** Claude's reason for suggesting it. */
  suggestion: string | null;
  /** Its size may be shared with something that stays (an APFS copy of an app): deleting it frees up to `bytes`. */
  shared: boolean;
}

/** What the Storage tab shows. */
export interface StorageView {
  items: StorageItem[];
  scanning: boolean;
  progress: string;
  /** When the last scan finished (ms since the epoch); null before the first. */
  scanned_at: number | null;
  free_bytes: number | null;
  /** The size of the disk. */
  total_bytes: number | null;
  /** What macOS can free by itself when it needs the room, measured at the end of a scan; null before one. */
  purgeable_bytes: number | null;
  /** Local Time Machine snapshots, which can keep deleted space from showing as free. */
  snapshots: number;
  notes: string[];
  deleting: boolean;
}

export interface StorageOutcome {
  id: string;
  name: string;
  ok: boolean;
  freed: number;
  error: string | null;
}

export type MemoryKind = "app" | "lantern" | "simulator" | "macos" | "other";

/** One program inside a row: an executable's name (no path), what its processes hold, and how many there are. */
export interface MemoryProgram {
  name: string;
  bytes: number;
  processes: number;
}

/**
 * How a row can be ended: "quit" asks an app to quit as the Dock does (it can ask to save), "stop" asks a program's processes to
 * stop, "shutdown" shuts every booted simulator down. Null for Lantern, macOS, Other apps and anything another user runs.
 */
export type MemoryQuit = "quit" | "stop" | "shutdown" | null;

/** One app's part of the RAM: name, size, process count, share and its biggest programs (no paths, pids or arguments reach the screen). */
export interface MemoryApp {
  name: string;
  /** Resident memory of its processes, scaled so every app together adds up to the used memory. */
  bytes: number;
  processes: number;
  /** Its part of the Mac's whole RAM, 0 to 1. */
  share: number;
  kind: MemoryKind;
  /** Its biggest programs, largest first; for macOS, also the memory no process holds. */
  programs: MemoryProgram[];
  quit: MemoryQuit;
}

/** What the Storage panel's Memory tab shows (read-only). */
export interface MemorySnapshot {
  total_bytes: number;
  used_bytes: number;
  cached_bytes: number;
  free_bytes: number;
  compressed_bytes: number;
  swap_used_bytes: number | null;
  pressure: "normal" | "warning" | "critical";
  /** "kernel": macOS's own level; "estimated": worked out from the free, cached and compressed shares. */
  pressure_source: "kernel" | "estimated";
  /** The apps' resident sizes added up to more than is used (shared pages), so they were scaled down. */
  scaled: boolean;
  /** Largest first, "Other apps" last; their bytes add up to used_bytes. */
  apps: MemoryApp[];
}

/** What the menu bar panel shows of the Mac, a few milliseconds to read (no process list). */
export interface MenuBarStats {
  ram: { total_bytes: number; used_bytes: number; pressure: "normal" | "warning" | "critical" } | null;
  disk_free: number | null;
  disk_total: number | null;
}

/** What the menu bar panel may ask the main window to do (the backend checks it, then the window does). */
export type MenuBarAction =
  | { kind: "open" }
  | { kind: "chat"; slot: string }
  | { kind: "new_chat"; folder: string; text: string }
  | { kind: "storage" }
  | { kind: "settings" };

/** An open chat (or a team's Lead) as the menu bar panel lists it. */
export interface MenuBarChat {
  slot: string;
  title: string;
  /** The project's folder name. */
  project: string;
  /** As the sidebar's dot says it: working, waiting for you, a draft typed but not sent, or done. */
  state: "running" | "waiting" | "draft" | "done";
  team: boolean;
}

export interface NetworkBody {
  encoding: "utf8" | "base64";
  data: string;
  size: number;
  /** Cut short by Lantern (it keeps the first 2 MB). */
  truncated: boolean;
}

/** One request with its headers and bodies. */
export interface NetworkDetail {
  transaction: NetworkTx;
  request_headers: { name: string; value: string }[];
  request_body: NetworkBody;
  response_headers: { name: string; value: string }[];
  response_body: NetworkBody;
}

/** An open pull request, as the "Review a PR" picker lists it (from `gh pr list`). */
export interface OpenPr {
  number: number;
  title: string;
  author: string;
  branch: string;
  draft: boolean;
}

/** One of your issues in Linear that isn't Done, Closed or Canceled (linear.rs). `state_type`: triage, backlog, unstarted, started,
 * or completed for a state of that kind that isn't Done or Closed (Ready, In Review, Testing); `priority`:
 * 0 none, 1 urgent, 2 high, 3 medium, 4 low; `branch`: the name Linear suggests; `links`: what is attached (linked PRs). */
export interface LinearIssue {
  identifier: string;
  title: string;
  url: string;
  priority: number;
  due: string | null;
  state: string;
  state_type: string;
  team: string;
  project: string | null;
  project_id: string | null;
  branch: string | null;
  links: string[];
}

/** What Linear says of your work (read-only); `connected`: a key is kept; `error`: why it couldn't be asked this time. */
export interface LinearWork {
  connected: boolean;
  viewer: string | null;
  org: string | null;
  teams: { key: string; name: string }[];
  issues: LinearIssue[];
  error: string | null;
}

/** How a repository with a chat open stands, for the Desk's board (status.rs). */
export interface RepoStatus {
  /** Its main checkout. */
  repo: string;
  /** "owner/name" on GitHub. */
  github: string | null;
  folders: { folder: string; branch: string | null; changed: number | null }[];
  /** Linked worktrees, besides the main checkout, from git's list (`agent`: a worker's or a subagent's, the team's to clean up). */
  worktrees: { path: string; branch: string | null; locked: boolean; agent: boolean }[];
  gh: "ready" | "missing" | "logged_out" | "not_github" | "failed";
  /** `mergeable`: MERGEABLE, CONFLICTING or UNKNOWN; `merge_state`: GitHub's mergeStateStatus (CLEAN, BEHIND, BLOCKED, DIRTY…);
   * `review_requests`: the logins asked to review it. */
  prs: { number: number; title: string; author: string; branch: string; base: string; draft: boolean; checks: "pass" | "fail" | "pending" | "none"; review: string | null; mergeable: string | null; merge_state: string | null; review_requests: string[] }[];
  /** The latest merged pull requests, newest first; `merged_at` is ISO 8601. */
  merged: { number: number; title: string; author: string; branch: string; merged_at: string }[];
  release: { tag: string; published_at: string | null } | null;
  /** Releases waiting as drafts, by tag. */
  drafts: string[];
  /** Who gh is logged in as. */
  viewer: string | null;
  /** Local branches never pushed, newest commit first; `committed` in seconds. */
  branches: { name: string; ahead: number; committed: number }[];
  error: string | null;
}

/** One open pull request of a project, for its chats' Pull requests tab (pulls.rs). */
export interface PullInfo {
  number: number;
  title: string;
  /** GitHub's page for it (https://github.com/…), or empty. */
  url: string;
  author: string;
  branch: string;
  base: string;
  /** Its branch is in a fork: it never joins a stack. */
  fork: boolean;
  draft: boolean;
  /** ISO 8601. */
  updated_at: string;
  checks: "pass" | "fail" | "pending" | "none";
  /** APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED. */
  review: string | null;
  /** MERGEABLE, CONFLICTING or UNKNOWN. */
  mergeable: string | null;
  /** GitHub's mergeStateStatus: CLEAN, BEHIND, BLOCKED, DIRTY, DRAFT, HAS_HOOKS, UNSTABLE or UNKNOWN. */
  merge_state: string | null;
  comments: number;
  /** Your review is asked for. */
  review_asked: boolean;
  /** Review threads not resolved, and of those the ones waiting on you (someone else wrote the last word). */
  threads_open: number;
  threads_waiting: number;
  /** Commits on its base its branch doesn't have (asked for yours only); null when not known. */
  behind: number | null;
}

/** A project's open pull requests (pulls.rs): who you are on GitHub, and the repository's checkouts with their branches. */
export interface ProjectPulls {
  github: string | null;
  gh: RepoStatus["gh"];
  error: string | null;
  viewer: string | null;
  default_branch: string | null;
  pulls: PullInfo[];
  checkouts: { path: string; branch: string | null }[];
}

/** How a worker's tests went when the user ran them from its merge card. */
export interface MergeTestsReport {
  command: string[];
  result: "passed" | "failed" | "timed_out";
  passed: number | null;
  failed: number | null;
  skipped: number | null;
  exit_code: number | null;
  took_ms: number;
  /** The last lines of the output. */
  tail: string;
  /** What the numbers don't say (no packages installed, stopped for time). */
  note: string | null;
  /** Files the run left in the worktree that weren't there before. */
  new_files: string[];
  /** When it ended (unix milliseconds). */
  at: number;
  /** The branch (or its loose work) isn't what it was when the tests ran. */
  stale: boolean;
}

/** What a merge card knows about its tests: how they would run, the run going now, and the last result. */
export interface MergeTestsInfo {
  /** The project's folder: the command a user types is remembered for it. */
  project: string;
  detected: { command: string[]; source: string } | null;
  running: { command: string[]; elapsed_ms: number; last_line: string } | null;
  last: MergeTestsReport | null;
}

/** What Ship it learns about the folder's repository, read-only: where a push would go and whether a pull request can be opened. */
export interface ShipInfo {
  /** The checked-out branch (null: not a repository, or a detached HEAD). */
  branch: string | null;
  remote: string | null;
  /** The remote's address, without any password or token in it. */
  remote_url: string | null;
  github: boolean;
  /** The GitHub CLI can be run. */
  gh: boolean;
  /** The branch a pull request would go into. */
  base: string | null;
}

/** One check of a pull request, as gh lists it (read-only). */
export interface PrCheck {
  name: string;
  state: string;
  /** gh's grouping: pass, fail, pending, skipping or cancel. */
  bucket: "pass" | "fail" | "pending" | "skipping" | "cancel";
  link: string | null;
  workflow: string | null;
  /** The GitHub Actions run the link points at, when it is one: its log can be read. */
  run_id: string | null;
}

/** The pull request of a folder's branch. */
export interface PullRequest {
  number: number;
  url: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  branch: string;
  base: string;
  /** The commit the branch is at on GitHub: a new one means a push happened. */
  head_sha: string | null;
}

/** What looking at a folder's pull request found. */
export type PrWatch = { kind: "no_gh" } | { kind: "logged_out" } | { kind: "no_pr" } | { kind: "found"; pr: PullRequest; checks: PrCheck[] };

export type GhAccess = "ready" | "missing" | "logged_out";

// MARK: - Ship (a project's release as one card; the Mac's ship/ module)

export type ShipStepState = "waiting" | "running" | "done" | "failed" | "skipped";
export type ShipRunState = "running" | "done" | "failed" | "stopped";

export interface ShipStepView {
  id: string;
  label: string;
  state: ShipStepState;
  /** The last lines it printed (cleaned on the Mac: no control characters, nothing that looks like a secret). */
  tail: string[];
  secs: number;
  error: string | null;
}

export interface ShipRunView {
  state: ShipRunState;
  steps: ShipStepView[];
  error: string | null;
}

export type ShipAction = "ship" | "publish" | "install" | "rollback";
export type ShipWhich = "both" | "mac" | "phone";

export interface ShipRunCard {
  action: ShipAction;
  which: ShipWhich | null;
  version: string | null;
  build: number | null;
  /** Seconds since 1970. */
  started: number;
  view: ShipRunView;
}

export interface ShipCommand {
  id: string;
  label: string;
  group: "release" | "publish" | "install" | "rollback";
  track: "mac" | "phone" | null;
  /** As written in the recipe: `{version}` and the like are not filled in. */
  command: string;
}

export interface ShipProposal {
  action: ShipAction;
  which: ShipWhich | null;
  /** What a start must carry: the Mac checks it is still what it would run. */
  token: string;
  version: string | null;
  build: number | null;
  steps: { label: string; command: string }[];
}

export interface ShipChange {
  sha: string;
  kind: "feat" | "fix";
  /** Commit titles come from the repository: shown as plain text only. */
  title: string;
  needs: { mac: boolean; phone: boolean };
}

export type ShipDraftState = "none" | "building" | "ready" | "failed";

export interface ShipStatus {
  title: string;
  head: string | null;
  lastVersion: string | null;
  published: string | null;
  previous: string | null;
  nextVersion: string | null;
  nextBuild: number | null;
  buildFromTags: boolean;
  changes: ShipChange[];
  moreChanges: boolean;
  needs: { mac: boolean; phone: boolean };
  draft: { state: ShipDraftState; version: string | null; url: string | null; note: string };
  problems: string[];
}

export interface ShipCard {
  recipe: { title: string; hash: string; trusted: boolean; commands: ShipCommand[] } | null;
  recipeError: string | null;
  status: ShipStatus | null;
  installed: { version: string; dev: boolean };
  /** Another release holds the lock: why a new run is refused. */
  busy: string | null;
  run: ShipRunCard | null;
  ship: ShipProposal[];
  recommended: ShipWhich | null;
  publish: ShipProposal | null;
  install: ShipProposal | null;
  rollback: ShipProposal | null;
}

/** The "Jobs outside Lantern take turns too" setting, as the Mac has it (turns/outside.rs `Outside`). */
export interface OutsideTurns {
  on: boolean;
  /** The files it changes, with `~` for the home folder: while on, those that have Lantern's lines. */
  files: string[];
  runners: OutsideRunner[];
  notes: string[];
}

/** A GitHub runner found on the Mac (turns/outside.rs `Runner`). */
export interface OutsideRunner {
  id: string;
  /** Its folder, with `~` for the home folder. */
  name: string;
  repo: string | null;
  ticked: boolean;
  /** Why it can't join, if it can't. */
  note: string | null;
}
