import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { api } from "./api";
import type { McpServerSpec, RuleEntry, Settings, TextQuery } from "./types";
import libRs from "../src-tauri/src/lib.rs?raw";
import mockSource from "./dev/mockBackend.ts?raw";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined as never);
});

// Each wrapper, the command it calls and the arguments Tauri gets: keys are camelCase, Rust's are snake_case.
const settings = {} as Settings;
const spec = {} as McpServerSpec;
const query = {} as TextQuery;
const folderRule: RuleEntry = { scope: "folder", folder: "/repo", tool: "Bash", kind: "prefix", text: "npm test" };

const wrappers: [string, () => unknown, unknown[]][] = [
  ["locateClaude", () => api.locateClaude(null), ["locate_claude", { pathOverride: null }]],
  ["claudeLogin", () => api.claudeLogin("/bin/claude"), ["claude_login", { claudePath: "/bin/claude", account: null }]],
  ["claudeLogin on an account", () => api.claudeLogin("/bin/claude", "work"), ["claude_login", { claudePath: "/bin/claude", account: "work" }]],
  ["listAccounts", () => api.listAccounts(), ["list_accounts"]],
  ["addAccount", () => api.addAccount("Work"), ["add_account", { name: "Work" }]],
  ["removeAccount", () => api.removeAccount("/bin/claude", "work"), ["remove_account", { claudePath: "/bin/claude", id: "work" }]],
  ["accountLogin", () => api.accountLogin("/bin/claude", "work"), ["account_login", { claudePath: "/bin/claude", id: "work" }]],
  ["listProviders", () => api.listProviders(), ["list_providers"]],
  // A worker on the main agent's own provider sends exactly what it always did; another provider is named.
  ["spawnWorker", () => api.spawnWorker("s1", { task: "Read it", name: null, isolation: "shared", model: null }), ["orchestra_spawn", { main: "s1", task: "Read it", name: null, isolation: "shared", model: null }]],
  ["spawnWorker (another provider)", () => api.spawnWorker("s1", { task: "Read it", name: null, isolation: "shared", model: "o3", provider: "codex" }), ["orchestra_spawn", { main: "s1", task: "Read it", name: null, isolation: "shared", model: "o3", provider: "codex" }]],
  ["startSession", () => api.startSession("s1", "/bin/claude", "/repo", settings), ["start_session", { slot: "s1", claudePath: "/bin/claude", folder: "/repo", settings }]],
  ["setAccount", () => api.setAccount("s1", "work"), ["set_account", { slot: "s1", account: "work" }]],
  ["setAccount to the default login", () => api.setAccount("s1", null), ["set_account", { slot: "s1", account: null }]],
  [
    "applyPreset",
    () => api.applyPreset("s1", { model: "opus", effort: "high", advisor: null, subagent_model: "haiku", plugins_off: true }),
    ["apply_preset", { slot: "s1", model: "opus", effort: "high", advisor: null, subagentModel: "haiku", pluginsOff: true }],
  ],
  ["closeSession", () => api.closeSession("s1"), ["close_session", { slot: "s1" }]],
  ["threadSpace", () => api.threadSpace("s1", { u1: ["/p"] }), ["thread_space", { main: "s1", chats: { u1: ["/p"] } }]],
  ["removeThreadWorktree", () => api.removeThreadWorktree("w1", [".env"], { u1: ["/p"] }), ["remove_thread_worktree", { worker: "w1", named: [".env"], chats: { u1: ["/p"] } }]],
  ["sleepTeam", () => api.sleepTeam(["s1", "w1"]), ["sleep_team", { slots: ["s1", "w1"] }]],
  ["setModel", () => api.setModel("s1", null), ["set_model", { slot: "s1", model: null }]],
  ["sendMessage", () => api.sendMessage("s1", "hi"), ["send_message", { slot: "s1", text: "hi" }]],
  // Lantern's own messages (an agents' note to a Lead) say so, so the user's hooks aren't run for them.
  ["sendMessage by Lantern", () => api.sendMessage("s1", "hi", true), ["send_message", { slot: "s1", text: "hi", auto: true }]],
  ["setChatHooks", () => api.setChatHooks({ pre: { text: "a", on: true }, post: { text: "", on: false }, projects: {} }), ["set_chat_hooks", { table: { pre: { text: "a", on: true }, post: { text: "", on: false }, projects: {} } }]],
  ["asideAsk", () => api.asideAsk("s1", "a1", "what is x?", "haiku"), ["aside_ask", { slot: "s1", aside: "a1", text: "what is x?", model: "haiku" }]],
  ["asideStop", () => api.asideStop("a1"), ["aside_stop", { aside: "a1" }]],
  ["asideStopAnswering", () => api.asideStopAnswering("a1"), ["aside_stop_answering", { aside: "a1" }]],
  ["runShell", () => api.runShell("s1", "r1", "ls"), ["run_shell", { slot: "s1", id: "r1", command: "ls" }]],
  ["claudeRequest", () => api.claudeRequest("s1", { subtype: "mcp_status" }), ["claude_request", { slot: "s1", request: { subtype: "mcp_status" } }]],
  ["skillIndex", () => api.skillIndex(null), ["skill_index", { slot: null }]],
  ["readSkill", () => api.readSkill(null, "/skills/a/SKILL.md"), ["read_skill", { slot: null, path: "/skills/a/SKILL.md" }]],
  [
    "skillCreate",
    () => api.skillCreate("s1", "command", "project", "ship", "Ship it"),
    ["skill_create", { slot: "s1", kind: "command", scope: "project", name: "ship", description: "Ship it" }],
  ],
  ["skillDelete", () => api.skillDelete("s1", "/skills/a/SKILL.md"), ["skill_delete", { slot: "s1", path: "/skills/a/SKILL.md" }]],
  ["skillSave", () => api.skillSave("s1", "/skills/a/SKILL.md", "new", "old"), ["skill_save", { slot: "s1", path: "/skills/a/SKILL.md", text: "new", expected: "old" }]],
  ["mcpAdd", () => api.mcpAdd("s1", spec), ["mcp_add", { slot: "s1", spec }]],
  ["mcpRemove", () => api.mcpRemove("s1", "linear", null), ["mcp_remove", { slot: "s1", name: "linear", scope: null }]],
  ["mcpForm", () => api.mcpForm("s1", "linear", "user"), ["mcp_form", { slot: "s1", name: "linear", scope: "user" }]],
  ["mcpEdit", () => api.mcpEdit("s1", { name: "linear", scope: "user" }, spec), ["mcp_edit", { slot: "s1", fromName: "linear", fromScope: "user", spec }]],
  ["shellInput", () => api.shellInput("s1", "r1", "y\r"), ["shell_input", { slot: "s1", id: "r1", text: "y\r" }]],
  ["stopShell", () => api.stopShell("s1", "r1"), ["stop_shell", { slot: "s1", id: "r1" }]],
  ["setProjectSetup", () => api.setProjectSetup("/repo", ["npm ci"], "npm run dev"), ["set_project_setup", { folder: "/repo", commands: ["npm ci"], run: "npm run dev" }]],
  ["suggestSetup", () => api.suggestSetup("/repo"), ["suggest_setup", { folder: "/repo" }]],
  ["answerSetup", () => api.answerSetup("w1", "start"), ["orchestra_setup_answer", { worker: "w1", answer: "start" }]],
  ["runProject", () => api.runProject("s1", "run-1"), ["run_project", { slot: "s1", id: "run-1" }]],
  ["interrupt", () => api.interrupt("s1"), ["interrupt", { slot: "s1", byUser: false, switching: false }]],
  ["interrupt (the user's Stop)", () => api.interrupt("s1", true), ["interrupt", { slot: "s1", byUser: true, switching: false }]],
  ["interrupt (for a change of settings)", () => api.interrupt("s1", false, true), ["interrupt", { slot: "s1", byUser: false, switching: true }]],
  ["restartSession", () => api.restartSession("s1", "ask", null), ["restart_session", { slot: "s1", mode: "ask", effort: null, autoApprove: null, team: null }]],
  [
    "restartSession (Step by step on Auto)",
    () => api.restartSession("s1", "steps", "high", true),
    ["restart_session", { slot: "s1", mode: "steps", effort: "high", autoApprove: true, team: null }],
  ],
  [
    "restartSession (into a team)",
    () => api.restartSession("s1", "auto", null, false, true),
    ["restart_session", { slot: "s1", mode: "auto", effort: null, autoApprove: false, team: true }],
  ],
  ["setReview", () => api.setReview("s1", true), ["orchestra_set_review", { main: "s1", on: true }]],
  ["setAnswers", () => api.setAnswers("s1", true), ["orchestra_set_answers", { main: "s1", on: true }]],
  [
    "getFileDiff",
    () => api.getFileDiff("s1", "a.ts"),
    ["get_file_diff", { slot: "s1", path: "a.ts", scope: "session", turn: null, toTurn: null, pr: null, base: null }],
  ],
  [
    "getFileDiff (a turn range)",
    () => api.getFileDiff("s1", "a.ts", "turn", 2, 4),
    ["get_file_diff", { slot: "s1", path: "a.ts", scope: "turn", turn: 2, toTurn: 4, pr: null, base: null }],
  ],
  ["changeSummary", () => api.changeSummary("s1"), ["change_summary", { slot: "s1", scope: "session", turn: null, toTurn: null, pr: null, hints: null, base: null }]],
  [
    "changeSummary (a PR)",
    () => api.changeSummary("s1", "pr", null, null, 128, ["a.ts"]),
    ["change_summary", { slot: "s1", scope: "pr", turn: null, toTurn: null, pr: 128, hints: ["a.ts"], base: null }],
  ],
  ["branchReview", () => api.branchReview("s1", ["a.ts"]), ["branch_review", { slot: "s1", hints: ["a.ts"], base: null }]],
  ["branchReview (stacked)", () => api.branchReview("s1", [], "feat/core"), ["branch_review", { slot: "s1", hints: [], base: "feat/core" }]],
  ["respondPermission", () => api.respondPermission("s1", "req-1", true), ["respond_permission", { slot: "s1", requestId: "req-1", allow: true, message: null, updatedInput: null }]],
  [
    "respondPermission (answers)",
    () => api.respondPermission("s1", "req-1", true, null, { answers: { Codes: "503" } }),
    ["respond_permission", { slot: "s1", requestId: "req-1", allow: true, message: null, updatedInput: { answers: { Codes: "503" } } }],
  ],
  [
    "addPermissionRule",
    () => api.addPermissionRule("s1", { scope: "folder", tool: "Bash", kind: "prefix", text: "npm test" }),
    ["add_permission_rule", { slot: "s1", rule: { scope: "folder", tool: "Bash", kind: "prefix", text: "npm test" } }],
  ],
  ["listPermissionRules", () => api.listPermissionRules(null), ["list_permission_rules", { slot: null }]],
  ["removePermissionRule", () => api.removePermissionRule("s1", folderRule), ["remove_permission_rule", { slot: "s1", entry: folderRule }]],
  ["gitBranch", () => api.gitBranch("/repo"), ["git_branch", { folder: "/repo" }]],
  ["shipInfo", () => api.shipInfo("/repo"), ["ship_info", { folder: "/repo" }]],
  ["userName", () => api.userName(), ["user_name"]],
  ["stopTask", () => api.stopTask("s1", "t1"), ["stop_task", { slot: "s1", taskId: "t1" }]],
  ["listSessions", () => api.listSessions("/repo"), ["list_sessions", { folder: "/repo" }]],
  ["searchHistory", () => api.searchHistory("retry"), ["search_history", { query: "retry" }]],
  ["renameSession", () => api.renameSession("sid", "Retries"), ["rename_session", { sessionId: "sid", title: "Retries" }]],
  [
    "adoptAsleep",
    () => api.adoptAsleep("s1", "s2", "Fix login", "/repo", "sid", null, true),
    ["orchestra_adopt_asleep", { main: "s1", slot: "s2", name: "Fix login", folder: "/repo", sessionId: "sid", branch: null, userChat: true }],
  ],
  ["tidyCheck", () => api.tidyCheck("uuid", "lantern/login"), ["orchestra_tidy_check", { thread: "uuid", branch: "lantern/login" }]],
  ["closeWorker", () => api.closeWorker("w2"), ["orchestra_close_worker", { worker: "w2", agreed: null, thread: null }]],
  ["closeWorker", () => api.closeWorker("w2", { uncommitted: 1, unmerged_commits: 0 }, "uuid"), ["orchestra_close_worker", { worker: "w2", agreed: { uncommitted: 1, unmerged_commits: 0 }, thread: "uuid" }]],
  ["tidy", () => api.tidy("uuid", "lantern/login", { uncommitted: 1, unmerged_commits: 0 }), ["orchestra_tidy", { thread: "uuid", branch: "lantern/login", agreed: { uncommitted: 1, unmerged_commits: 0 } }]],
  ["renamedSessions", () => api.renamedSessions(), ["renamed_sessions"]],
  ["sessionEvents", () => api.sessionEvents("/repo", "sid"), ["session_events", { folder: "/repo", sessionId: "sid" }]],
  [
    "titleSession",
    () => api.titleSession("/bin/claude", "/repo", "sid", "fix it"),
    ["title_session", { claudePath: "/bin/claude", folder: "/repo", sessionId: "sid", prompt: "fix it" }],
  ],
  ["recentFolders", () => api.recentFolders(), ["recent_folders"]],
  [
    "openSession",
    () => api.openSession("s1", "/bin/claude", "/repo", settings, "sid"),
    ["open_session", { slot: "s1", claudePath: "/bin/claude", folder: "/repo", settings, sessionId: "sid" }],
  ],
  ["relocationsList", () => api.relocationsList(), ["relocations_list"]],
  ["movedFolderCandidates", () => api.movedFolderCandidates(), ["moved_folder_candidates"]],
  ["oldLocations", () => api.oldLocations("/repo"), ["old_locations", { folder: "/repo" }]],
  ["knownFolders", () => api.knownFolders(), ["known_folders"]],
  ["relocationPreview", () => api.relocationPreview("/old", "/new"), ["relocation_preview", { old: "/old", new: "/new" }]],
  [
    "relocateFolder",
    () => api.relocateFolder("/old", "/new", { project_settings: true, memory: false }),
    ["relocate_folder", { old: "/old", new: "/new", options: { project_settings: true, memory: false } }],
  ],
  ["listDir", () => api.listDir("s1", "/repo/src"), ["list_dir", { slot: "s1", path: "/repo/src" }]],
  ["readFile", () => api.readFile("s1", "a.ts"), ["read_file", { slot: "s1", path: "a.ts" }]],
  ["writeFile", () => api.writeFile("s1", "a.ts", "x", null), ["write_file", { slot: "s1", path: "a.ts", text: "x", expected: null }]],
  [
    "revertFiles",
    () => api.revertFiles("s1", "turn", 2, 4, [{ path: "a.ts", expected: "x" }]),
    ["revert_files", { slot: "s1", scope: "turn", turn: 2, toTurn: 4, files: [{ path: "a.ts", expected: "x" }] }],
  ],
  ["undoRevert", () => api.undoRevert("s1", [{ path: "a.ts", target: null, expected: "x" }]), ["undo_revert", { slot: "s1", files: [{ path: "a.ts", target: null, expected: "x" }] }]],
  ["exportText", () => api.exportText("out.md", "# Doc"), ["export_text", { fileName: "out.md", text: "# Doc" }]],
  ["findFiles", () => api.findFiles("s1", "retry"), ["find_files", { slot: "s1", query: "retry" }]],
  ["searchText", () => api.searchText("s1", query), ["search_text", { slot: "s1", query }]],
  ["resolveFiles", () => api.resolveFiles("s1", ["retry.ts"]), ["resolve_files", { slot: "s1", mentions: ["retry.ts"], wholePathsOnly: false }]],
  ["updateStatus", () => api.updateStatus(), ["update_status"]],
  ["restartToUpdate", () => api.restartToUpdate(), ["restart_to_update"]],
  ["updateState", () => api.updateState(), ["update_state"]],
  ["checkForUpdates", () => api.checkForUpdates(), ["check_for_updates"]],
  ["appVersion", () => api.appVersion(), ["app_version"]],
  [
    "copyDiagnostics",
    () => api.copyDiagnostics("/bin/claude", "claude-opus-5-5", "boom"),
    ["copy_diagnostics", { claudePath: "/bin/claude", model: "claude-opus-5-5", lastError: "boom" }],
  ],
];

describe("api wrappers", () => {
  it.each(wrappers)("%s calls its command with camelCase arguments", async (_name, call, expected) => {
    await call();
    expect(invokeMock).toHaveBeenLastCalledWith(...expected);
  });
});

// The drift guards below read the sources as text, so a command added on one side and not the other fails here.
const frontendFiles = import.meta.glob("./**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sourceFiles = Object.entries(frontendFiles).filter(([path]) => !/\.test\.tsx?$/.test(path));

/** The command names in `invoke("name")` and `invoke<T>("name")` calls. */
const invokedCommands = (text: string) => [...text.matchAll(/\binvoke(?:<[^;]*?>)?\(\s*"([^"]+)"/g)].map((m) => m[1]);

/** The command names in lib.rs's `generate_handler![...]`, without comments and module paths. */
function registeredCommands(rust: string) {
  const list = /generate_handler!\[([^\]]*)\]/.exec(rust)?.[1];
  if (list === undefined) throw new Error("lib.rs has no generate_handler![...] list");
  return list
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n")
    .split(",")
    .map((entry) => entry.trim().split("::").pop() ?? "")
    .filter(Boolean);
}

/** The labels of the `case "name":` lines in the text from `start` up to `end` (or the end of the file). */
function caseLabels(text: string, start: number, end = text.length) {
  return [...text.slice(start, end).matchAll(/\bcase "([^"]+)":/g)].map((m) => m[1]);
}

const invoked = [...new Set(sourceFiles.flatMap(([, text]) => invokedCommands(text)))];
const registered = registeredCommands(libRs);
// Registered commands no frontend code calls yet. Empty: add a name here only on purpose.
const UNCALLED_ALLOWLIST: string[] = [];

// The mock answers commands in the switch inside mockIPC(...), and claude_request subtypes in mockClaudeRequest.
const mockCommands = caseLabels(mockSource, mockSource.indexOf("mockIPC("));
const requestStart = mockSource.indexOf("function mockClaudeRequest");
const mockSubtypes = caseLabels(mockSource, requestStart, mockSource.indexOf("\n}\n", requestStart));
const usedSubtypes = [...new Set(sourceFiles.flatMap(([, text]) => [...text.matchAll(/subtype: "([a-z_]+)"/g)].map((m) => m[1])))];

describe("frontend, backend and mock stay in step", () => {
  it("the parsers find the lists they read", () => {
    expect(invoked.length).toBeGreaterThan(30);
    expect(registered.length).toBeGreaterThan(30);
    expect(mockCommands.length).toBeGreaterThan(30);
    expect(usedSubtypes.length).toBeGreaterThan(3);
    expect(mockSubtypes.length).toBeGreaterThan(3);
  });

  it("every command the frontend invokes is registered in lib.rs", () => {
    expect(invoked.filter((name) => !registered.includes(name))).toEqual([]);
  });

  it("every registered command is invoked by the frontend or on the allowlist", () => {
    expect(registered.filter((name) => !invoked.includes(name) && !UNCALLED_ALLOWLIST.includes(name))).toEqual([]);
  });

  it("the mock has a case for every command the frontend invokes", () => {
    expect(invoked.filter((name) => !mockCommands.includes(name))).toEqual([]);
  });

  it("the mock has a case for every claude_request subtype the frontend sends", () => {
    expect(usedSubtypes.filter((subtype) => !mockSubtypes.includes(subtype))).toEqual([]);
  });
});
