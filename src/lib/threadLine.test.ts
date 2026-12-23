import { describe, expect, it } from "vitest";
import { initialState, type State, type ToolItem } from "../store";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { isPlainLine, plainStepText, toolVerb } from "./threadLine";
import { threadsOf } from "./threads";

const lead: State = { ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/p", orchestrator: true };
const start = (c: Chats, slot: string, name: string): Chats =>
  chatsReducer(c, { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "agent_spawned", worker: slot, name, brief: "do it", folder: `/wt/${slot}`, branch: `lantern/${slot}`, base: "main", isolation: "worktree", mode: "auto" } } });
const set = (c: Chats, slot: string, s: Partial<State>): Chats => ({ ...c, slots: { ...c.slots, [slot]: { ...c.slots[slot], ...s } } });
const tool = (id: string, name: string, summary: string): ToolItem => ({ type: "tool", id, name, summary, status: "running", output: null, edit: null, children: [] }) as ToolItem;
const working = (items: State["items"], todos: State["todos"] = []): Partial<State> => ({ status: "running", folder: "/wt", items, todos });

/** The five threads of Aly's phone screenshot, started in this order. */
const five = (): Chats => {
  let c = initialChats(lead);
  for (const [i, name] of ["Threads motion and fixes", "Chat motion", "Phone polish sweep", "Mac mid-turn send", "Shape it live"].entries()) c = start(c, `w${i + 1}`, name);
  return c;
};

const slots = (c: Chats, lead = "s1") => threadsOf(c, lead)!.groups.map((g) => [g.key, g.rows.map((r) => r.slot)]);

describe("a plain line", () => {
  it.each([
    "Running the tests",
    "Recording the iPhone demo",
    "Send a message while Claude is working",
    "Fix the and/or label",
    "Done: 3 of 5 steps",
  ])("reads %j as words", (line) => expect(isPlainLine(line)).toBe(true));

  it.each([
    "cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets",
    'PATH="/Users/alyyakan/.nvm/versions/node/v24/bin:$PATH" npx vitest run',
    "/private/tmp/claude-501/x.sh",
    "ls | wc -l",
    "cd apple && xcodebuild test",
    "git log -n 5",
    "Editing src/store.ts",
    "Reading mobile/src/net",
    "echo $(pwd)",
    "git push origin main",
    "echo hunter2",
    "-pSECRET",
    "token=abc",
    "mysql -pSECRET",
    "curl -H X-Key=abc https://x.dev",
    "",
    "   ",
  ])("does not read %j as words", (line) => expect(isPlainLine(line)).toBe(false));
});

describe("what a tool step is called", () => {
  it("says each tool as a verb", () => {
    expect(toolVerb({ name: "Bash" })).toBe("Running a command");
    expect(toolVerb({ name: "Read" })).toBe("Reading files");
    expect(toolVerb({ name: "Edit" })).toBe("Editing code");
    expect(toolVerb({ name: "Grep" })).toBe("Searching the code");
    expect(toolVerb({ name: "WebFetch" })).toBe("Looking something up");
    expect(toolVerb({ name: "TodoWrite" })).toBe("Planning");
    expect(toolVerb({ name: "mcp__linear__create_issue" })).toBe("Using a tool");
    expect(toolVerb({ name: "SomethingNew" })).toBe("Working");
  });

  it("prefers the checklist's step when it reads as words, and falls back to the verb when it doesn't", () => {
    expect(plainStepText("Recording the iPhone demo", { name: "Bash" })).toBe("Recording the iPhone demo");
    expect(plainStepText("npm test -- --runInBand mobile/src/net", { name: "Bash" })).toBe("Running a command");
    expect(plainStepText(null, { name: "Edit" })).toBe("Editing code");
    expect(plainStepText(null, null)).toBeNull();
  });
});

describe("a thread's row says what it does in words, never the command", () => {
  const raw = [
    tool("t1", "Bash", 'PATH="/Users/alyyakan/.nvm/versions/node/v24.13.0/bin:$PATH" npx vitest run src/lib/threads.test.ts'),
    tool("t2", "Bash", "cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings"),
  ] as State["items"];

  it("a working row's step is the tool as a verb, and its line the same, with no checklist", () => {
    const row = threadsOf(set(five(), "w1", working(raw)), "s1")!.groups[0].rows[0];
    expect(row.step).toEqual({ text: "Running a command", count: 2 });
    expect(row.line).toBe("Running a command");
    for (const said of [row.step!.text, row.line, row.pill]) expect(isPlainLine(said)).toBe(true);
  });

  it("a working row's step is its checklist's, when it has one", () => {
    const todos = [{ content: "Record the demo", status: "in_progress", active_form: "Recording the iPhone demo" }] as State["todos"];
    const row = threadsOf(set(five(), "w2", working(raw, todos)), "s1")!.groups[0].rows[1];
    expect(row.step).toEqual({ text: "Recording the iPhone demo", count: 2 });
    expect(row.line).toBe("Recording the iPhone demo");
  });

  it("a checklist step that is a command is not shown either", () => {
    const todos = [{ content: "Run npm test", status: "in_progress", active_form: "npm test -- --runInBand mobile/src/net" }] as State["todos"];
    const row = threadsOf(set(five(), "w2", working(raw, todos)), "s1")!.groups[0].rows[1];
    expect(row.step?.text).toBe("Running a command");
  });

  it("a pill says a plain step, and a background job by its plain name, else only its state", () => {
    const cmd = "npm test -- --runInBand mobile/src/net";
    const todos = (active_form: string) => [{ content: "x", status: "in_progress", active_form }] as State["todos"];
    const pill = (over: Partial<State>, slot = "w1") => threadsOf(set(five(), slot, over), "s1")!.groups.flatMap((g) => g.rows).find((r) => r.slot === slot)!.pill;
    expect(pill(working(raw, todos("Recording the iPhone demo")))).toBe("1 of 1 · Recording the iPhone demo");
    expect(pill(working(raw, todos(cmd)))).toBe("Working");
    const parked = (description: string): Partial<State> => ({ status: "idle", thinking: false, threadParked: true, backgroundTasks: [{ id: "b", description }] as State["backgroundTasks"], items: raw });
    // What a job is called is never said, however plain it reads: the thread only waits on a background job.
    expect(pill(parked("the release build"))).toBe("waiting on a background job");
    expect(pill(parked("the password reset email"))).toBe("waiting on a background job");
    expect(pill(parked(cmd))).toBe("waiting on a background job");
  });

  it("its latest words lead its line, unless they read as a command or a path, and then the step does", () => {
    const row = (text: string) => threadsOf(set(five(), "w1", { status: "idle", items: [tool("t", "Bash", "ls"), { type: "assistant", id: "a", text }] as State["items"] }), "s1")!.groups.flatMap((g) => g.rows).find((r) => r.slot === "w1")!;
    expect(row("Built the sheet.").line).toBe("Built the sheet.");
    expect(row("Edited src/lib/threads.ts and ran `npm test`").line).toBe("Running a command");
  });

  it("its latest words still lead its line, as before", () => {
    const row = threadsOf(set(five(), "w3", { status: "idle", items: [{ type: "assistant", id: "a", text: "Built the sheet." }] as State["items"] }), "s1")!.groups.flatMap((g) => g.rows).find((r) => r.slot === "w3")!;
    expect(row.line).toBe("Built the sheet.");
  });
});

describe("the threads keep their order", () => {
  it("lists a group's rows in the order the threads started, whatever they do or say next", () => {
    let c = five();
    for (const slot of ["w1", "w2", "w3", "w4", "w5"]) c = set(c, slot, working([tool("t", "Edit", "a.ts")] as State["items"]));
    const before = slots(c);
    expect(before).toEqual([["working", ["w1", "w2", "w3", "w4", "w5"]]]);
    // The newest thread says something, the oldest takes another step: no row moves.
    c = set(c, "w5", working([tool("t", "Edit", "a.ts"), { type: "assistant", id: "a", text: "Now the sheet." }] as State["items"]));
    c = set(c, "w1", working([tool("t", "Edit", "a.ts"), tool("t2", "Bash", "ls")] as State["items"]));
    expect(slots(c)).toEqual(before);
  });

  it("moves only the row whose group changed: one thread asks, the rest stay where they were", () => {
    let c = five();
    for (const slot of ["w1", "w2", "w3", "w4", "w5"]) c = set(c, slot, working([tool("t", "Edit", "a.ts")] as State["items"]));
    c = set(c, "w3", { status: "running", items: [{ type: "permission", id: "q", toolName: "AskUserQuestion", input: { questions: [{ question: "Cover the iPad?" }] }, decision: null }] as State["items"] });
    expect(slots(c)).toEqual([
      ["waiting", ["w3"]],
      ["working", ["w1", "w2", "w4", "w5"]],
    ]);
  });
});
