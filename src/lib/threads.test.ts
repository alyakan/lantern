import { describe, expect, it } from "vitest";
import { initialState, type MergeProposal, type State } from "../store";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { parentOf, threadQuestion, threadsLine, threadsOf } from "./threads";

const base: State = { ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/p" };
const lead: State = { ...base, orchestrator: true };
const start = (c: Chats, slot: string, name: string, parent = "s1"): Chats =>
  chatsReducer(c, { type: "in", slot: parent, action: { type: "ui_event", event: { kind: "agent_spawned", worker: slot, name, brief: "do it", folder: `/wt/${slot}`, branch: `lantern/${slot}`, base: "main", isolation: "worktree", mode: "auto" } } });
const set = (c: Chats, slot: string, s: Partial<State>): Chats => ({ ...c, slots: { ...c.slots, [slot]: { ...c.slots[slot], ...s } } });
const asking: Partial<State> = { status: "running", items: [{ type: "permission", id: "p", toolName: "Bash", input: {}, decision: null }] };
const said = (text: string): Partial<State> => ({ status: "idle", thinking: false, items: [{ type: "assistant", id: "a", text }] as State["items"] });
const proposal = (worker: string, status: MergeProposal["status"] = "open"): MergeProposal => ({ worker, branch: `lantern/${worker}`, summary: "Ready.", status, at: 1 }) as MergeProposal;

/** A chat with three threads: one asking the user, one at work, one done. */
const three = (): Chats => {
  let c = start(start(start(initialChats(lead), "w1", "Login form"), "w2", "Sync layer"), "w3", "Insights tab");
  c = set(c, "w1", { ...said("Built the form."), status: "idle" });
  c = set(c, "w2", asking);
  c = set(c, "w3", { status: "running" });
  return c;
};

describe("threadsOf", () => {
  it("has nothing for a chat with no threads, nor for a thread itself", () => {
    expect(threadsOf(initialChats(lead), "s1")).toBeNull();
    expect(threadsOf(three(), "w1")).toBeNull();
    expect(threadsOf(three(), "nope")).toBeNull();
  });

  it("groups a chat's threads by what they need: waiting on you, working, then idle, each in the order they started", () => {
    const view = threadsOf(three(), "s1")!;
    expect(view.lead).toBe("s1");
    expect(view.groups.map((g) => [g.key, g.title, g.rows.map((r) => r.slot)])).toEqual([
      ["waiting", "Waiting on you", ["w2"]],
      ["working", "Working", ["w3"]],
      ["idle", "Idle", ["w1"]],
    ]);
    const done = view.groups[2].rows[0];
    expect(done).toMatchObject({ slot: "w1", name: "Login form", label: "Done", line: "Built the form.", branch: "lantern/w1" });
  });

  it("puts a thread whose branch waits for the user's merge under Ready to merge, after Waiting on you", () => {
    const c = set(three(), "s1", { proposals: [proposal("w1")] });
    const view = threadsOf(c, "s1")!;
    expect(view.groups.slice(0, 2).map((g) => [g.key, g.rows.map((r) => [r.slot, r.label])])).toEqual([
      ["waiting", [["w2", "Needs you"]]],
      ["ready", [["w1", "Ready to merge"]]],
    ]);
    // An answered proposal is not waiting any more.
    expect(threadsOf(set(three(), "s1", { proposals: [proposal("w1", "merged")] }), "s1")!.groups.map((g) => g.key)).toEqual(["waiting", "working", "idle"]);
  });

  it("folds a resolved thread under Resolved, unless it still needs you, and leaves it out of the count", () => {
    let c = chatsReducer(three(), { type: "set_resolved", slot: "w1", resolved: true, at: 5 });
    c = chatsReducer(c, { type: "set_resolved", slot: "w2", resolved: true, at: 5 });
    const view = threadsOf(c, "s1")!;
    expect(view.groups.map((g) => [g.key, g.rows.map((r) => r.slot)])).toEqual([
      ["waiting", ["w2"]],
      ["working", ["w3"]],
      ["resolved", ["w1"]],
    ]);
    expect(view.counts).toEqual({ total: 2, waiting: 1, ready: 0, working: 1, resolved: 1 });
    expect(threadsLine({ total: 0, waiting: 0, working: 0, resolved: 2 })).toBe("2 threads, all resolved");
    // Reopened, it is back where it was.
    expect(threadsOf(chatsReducer(c, { type: "set_resolved", slot: "w1", resolved: false }), "s1")!.groups.map((g) => g.key)).toEqual(["waiting", "working", "idle"]);
  });

  it("says a thread Lantern stopped to save memory is Asleep, under Idle", () => {
    const view = threadsOf(set(three(), "w1", { agentAsleep: true }), "s1")!;
    expect(view.groups[2].rows.map((r) => [r.slot, r.label])).toEqual([["w1", "Asleep"]]);
  });

  it("leaves out a group with nothing in it, and a thread whose chat is closed", () => {
    let c = start(initialChats(lead), "w1", "One");
    c = set(c, "w1", { status: "running" });
    expect(threadsOf(c, "s1")!.groups.map((g) => g.key)).toEqual(["working"]);
    const closed = { ...c, slots: Object.fromEntries(Object.entries(c.slots).filter(([slot]) => slot !== "w1")) };
    expect(threadsOf(closed, "s1")).toBeNull();
  });

  it("counts what the line over the box says", () => {
    expect(threadsOf(three(), "s1")!.counts).toEqual({ total: 3, waiting: 1, ready: 0, working: 1, resolved: 0 });
  });
});

describe("threadsLine", () => {
  it("says how many threads, and of them how many need you and how many work", () => {
    expect(threadsLine({ total: 3, waiting: 1, working: 2 })).toBe("3 threads · 1 needs you · 2 working");
    expect(threadsLine({ total: 2, waiting: 2, working: 0 })).toBe("2 threads · 2 need you");
    expect(threadsLine({ total: 1, waiting: 0, working: 1 })).toBe("1 thread · working");
    expect(threadsLine({ total: 4, waiting: 0, working: 0 })).toBe("4 threads · all idle");
  });
});

describe("parentOf", () => {
  it("names the chat a thread was started from, and nothing for any other chat", () => {
    const c = set(three(), "s1", { sessionId: "x" });
    expect(parentOf(c, "w2", () => "Native app")).toEqual({ slot: "s1", title: "Native app" });
    expect(parentOf(c, "s1", () => "Native app")).toBeNull();
    // A thread whose chat was closed has nowhere to go back to.
    const orphan = { ...c, slots: Object.fromEntries(Object.entries(c.slots).filter(([slot]) => slot !== "s1")) };
    expect(parentOf(orphan, "w2", () => "x")).toBeNull();
  });
});

describe("threadQuestion", () => {
  const question = (decision: "allowed" | "denied" | null = null): Partial<State> => ({
    status: "running",
    items: [{ type: "permission", id: "q", toolName: "AskUserQuestion", input: { questions: [{ question: "Which route?", header: "Route", options: [] }] }, decision }] as State["items"],
  });

  it("finds a thread's unanswered question for its lead's chat, with the thread's name", () => {
    const c = set(three(), "w3", question());
    const q = threadQuestion(c, "s1")!;
    expect([q.slot, q.name, q.item.id]).toEqual(["w3", "Insights tab", "q"]);
  });

  it("leaves a thread's ask to use a tool, and an answered question, in the thread", () => {
    // w2 waits on a Bash permission: not a question.
    expect(threadQuestion(three(), "s1")).toBeNull();
    expect(threadQuestion(set(three(), "w3", question("allowed")), "s1")).toBeNull();
  });

  it("has nothing for a thread itself, nor for a chat that isn't open", () => {
    const c = set(three(), "w3", question());
    expect(threadQuestion(c, "w3")).toBeNull();
    expect(threadQuestion(c, "nope")).toBeNull();
  });
});
