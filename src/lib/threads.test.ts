import { describe, expect, it } from "vitest";
import { initialState, type MergeProposal, type State } from "../store";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { lastWords, restKey, askCardsOf, matchesThread, needsCount, sectionOf, parentOf, parkedToSeed, threadQuestion, threadsLine, threadsOf, threadsWords } from "./threads";
import { POST_PREFIX } from "./chatHooks";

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
  it("gives each card what it needs: the question asked, the step at work, the proposal to merge, and when it was last asked", () => {
    const tool = (id: string, name: string, summary: string) => ({ type: "tool", id, name, summary, status: "done", output: null, edit: null, children: [] }) as const;
    let c = three();
    // A thread asking its question has those words on its card; one asking to run a tool says which.
    c = set(c, "w2", { status: "running", items: [{ type: "permission", id: "q", toolName: "AskUserQuestion", input: { questions: [{ question: "Remember the email?" }] }, decision: null }] as State["items"] });
    // A thread at work says its latest step, counted from its current turn only.
    c = set(c, "w3", { status: "running", folder: "/wt/w3", items: [tool("t0", "Read", "old.ts"), { type: "user", id: "u", text: "go", at: 42 }, tool("t1", "Read", "/wt/w3/a.ts"), tool("t2", "Edit", "/wt/w3/b.ts")] as State["items"] });
    c = set(c, "s1", { proposals: [proposal("w1")] });
    const rows = Object.fromEntries(threadsOf(c, "s1")!.groups.flatMap((g) => g.rows).map((r) => [r.slot, r]));
    expect(rows.w2).toMatchObject({ asks: "Remember the email?", step: null, proposal: null });
    expect(rows.w3).toMatchObject({ asks: null, since: 42, step: { text: "Editing code", count: 2 } });
    expect(rows.w1.proposal?.worker).toBe("w1");
    expect(rows.w1.since).toBeNull();
    expect(threadsOf(set(three(), "w2", asking), "s1")!.groups[0].rows[0].asks).toMatch(/^Asks to use /);
  });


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

  it("brings a resolved thread back when a new turn starts in it", () => {
    let c = chatsReducer(three(), { type: "set_resolved", slot: "w1", resolved: true, at: 5 });
    // Its lead writes to it (message_thread): a turn starts, so it is working again, in Working and not Resolved.
    c = chatsReducer(c, { type: "in", slot: "w1", action: { type: "user_sent", text: "one more thing", auto: true } });
    expect(c.slots.w1.status).toBe("running");
    expect(c.agents.w1.resolved).toBeUndefined();
    const view = threadsOf(c, "s1")!;
    expect(view.groups.find((g) => g.key === "working")!.rows.map((r) => r.slot)).toContain("w1");
    expect(view.groups.some((g) => g.key === "resolved")).toBe(false);
    expect(view.counts.resolved).toBe(0);
    // The same when the user writes in the thread's own chat.
    let d = chatsReducer(three(), { type: "set_resolved", slot: "w1", resolved: true, at: 5 });
    d = chatsReducer(d, { type: "in", slot: "w1", action: { type: "user_sent", text: "and this" } });
    expect(d.agents.w1.resolved).toBeUndefined();
    // Resolving it again after that sticks until the next turn.
    d = set(d, "w1", { status: "idle" });
    d = chatsReducer(d, { type: "set_resolved", slot: "w1", resolved: true, at: 8 });
    expect(d.agents.w1.resolved).toBe(8);
  });

  it("keeps a resolved thread resolved while Claude only carries on by itself: compacting, a hook's note", () => {
    const resolved = () => chatsReducer(three(), { type: "set_resolved", slot: "w1", resolved: true, at: 5 });
    // It compacts its own conversation: the chat runs, but nobody wrote to it.
    let c = chatsReducer(resolved(), { type: "in", slot: "w1", action: { type: "ui_event", event: { kind: "compacting" } } });
    expect(c.slots.w1.status).toBe("running");
    expect(c.agents.w1.resolved).toBe(5);
    // A post-hook's note sent live is Lantern's own message, not a prompt.
    c = chatsReducer(resolved(), { type: "in", slot: "w1", action: { type: "ui_event", event: { kind: "user_text", text: `${POST_PREFIX}lint passed`, sent_by: "hook" } as never } });
    expect(c.agents.w1.resolved).toBe(5);
  });

  it("brings a resolved thread back for its lead's message (message_thread) and for the user's from the phone", () => {
    const resolved = () => chatsReducer(three(), { type: "set_resolved", slot: "w1", resolved: true, at: 5 });
    const lead = chatsReducer(resolved(), { type: "in", slot: "w1", action: { type: "ui_event", event: { kind: "agent_message", from: "main agent", text: "one more thing" } } });
    expect(lead.slots.w1.status).toBe("running");
    expect(lead.agents.w1.resolved).toBeUndefined();
    const phone = chatsReducer(resolved(), { type: "in", slot: "w1", action: { type: "ui_event", event: { kind: "user_text", text: "and this", sent_by: "phone" } as never } });
    expect(phone.agents.w1.resolved).toBeUndefined();
  });

  it("says a thread Lantern stopped to save memory is Asleep, under Idle", () => {
    const view = threadsOf(set(three(), "w1", { agentAsleep: true }), "s1")!;
    expect(view.groups[2].rows.map((r) => [r.slot, r.label])).toEqual([["w1", "Asleep"]]);
  });

  it("says what became of a sleeping thread's build files, and nothing of it once it is awake", () => {
    const space = { w1: { cleared: 16e9, offer: { bytes: 1e9, ignored: [] }, aside: null } };
    const row = (c: Chats, slot: string) => threadsOf(c, "s1", {}, space)!.groups.flatMap((g) => g.rows).find((r) => r.slot === slot)!;
    // Asleep in the team, or asleep in the window: both sleep.
    expect(row(set(three(), "w1", { status: "idle", agentAsleep: true }), "w1").space).toEqual({ cleared: 16e9, offer: { bytes: 1e9, ignored: [] }, aside: null });
    expect(row(set(three(), "w1", { status: "asleep" }), "w1").space).toEqual({ cleared: 16e9, offer: { bytes: 1e9, ignored: [] }, aside: null });
    for (const status of ["idle", "running"] as const) expect(row(set(three(), "w1", { status }), "w1").space).toBeUndefined();
    // What is known is asked again when one goes to sleep, wakes or comes.
    expect(restKey(set(three(), "w1", { status: "idle", agentAsleep: true }), "s1")).not.toBe(restKey(three(), "s1"));
    expect(restKey(three(), "w1")).toBe("");
  });

  it("says a thread's latest message in one plain line, and nothing for one with nothing said", () => {
    const row = (c: Chats, slot: string) => threadsOf(c, "s1")!.groups.flatMap((g) => g.rows).find((r) => r.slot === slot)!;
    const report = set(three(), "w1", said("## Report: login form\n\nThe form **validates** as you type. Committed as `3f9a2c1`.\n\n- tests pass"));
    expect(row(report, "w1").said).toBe("The form validates as you type.");
    // Woken from disk with no conversation: no filler on its row.
    expect(row(set(three(), "w1", { items: [], agentAsleep: true }), "w1").said).toBe("");
    // Its latest message is the one that counts, not an older one that happens to read.
    const later = set(three(), "w1", { items: [{ type: "assistant", id: "a", text: "Built it." }, { type: "assistant", id: "b", text: "```\nnpm test\n```" }] as State["items"] });
    expect(row(later, "w1").said).toBe("");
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

describe("the Threads list's sections", () => {
  const sections = (c: Chats) => Object.fromEntries(threadsOf(c, "s1")!.groups.flatMap((g) => g.rows.map((r) => [r.slot, sectionOf(r, g.key)])));

  it("puts what waits on the user, a thread that failed among it, apart from what is at work", () => {
    expect(sections(three())).toEqual({ w1: "finished", w2: "waiting", w3: "working" });
    expect(needsCount(threadsOf(three(), "s1")!)).toBe(1);
    const failed = set(three(), "w1", { status: "ended", banner: { kind: "error", text: "Lost" } } as Partial<State>);
    expect(sections(failed)).toMatchObject({ w1: "waiting", w2: "waiting" });
    expect(needsCount(threadsOf(failed, "s1")!)).toBe(2);
  });

  it("finds a thread by any of its words, in any order", () => {
    const row = { name: "Login form", said: "Six tests pass.", asks: null, step: null, branch: "lantern/login" } as unknown as Parameters<typeof matchesThread>[0];
    for (const q of ["login", "FORM six", "tests lantern/"]) expect(matchesThread(row, q)).toBe(true);
    expect(matchesThread(row, "login docs")).toBe(false);
  });
});

describe("what a thread made to look at", () => {
  const edit = (path: string) => ({ type: "tool", id: path, name: "Write", summary: path, status: "done", output: "", edit: { path, created: true, hunks: [] }, children: [] });
  const rowWith = (over: Partial<State>) => threadsOf(set(start(initialChats(lead), "w1", "Login form"), "w1", over), "s1")!.groups[0].rows[0];

  it("is the artifact it changed last, in whichever folder it is, and nothing for any other file", () => {
    const items = [edit("/w/a/.lantern/artifacts/old.html"), edit("/w/a/.lantern/artifacts/maps/new.html"), edit("/w/a/src/x.ts")] as unknown as State["items"];
    expect(rowWith({ status: "idle", items }).artifact).toEqual({ folder: "/w/a", name: "maps/new.html" });
    // Another edit of the same file is another change; a step that edits something else is not.
    const change = (list: unknown[]) => rowWith({ status: "idle", items: list as State["items"] }).artifactEdit;
    const again = { ...(items[1] as object), id: "again" };
    expect(change(items.slice(0, 2))).toBe(change(items));
    expect(change([...items, again])).not.toBe(change(items));
    expect(rowWith({ status: "idle", items: items.slice(2) }).artifact).toBeUndefined();
  });

  it("comes back with a thread that sleeps", () => {
    const items = [edit("/w/a/.lantern/artifacts/new.html")] as unknown as State["items"];
    const last = lastWords(items)!;
    expect(last.artifact).toBe("/w/a/.lantern/artifacts/new.html");
    const asleepSaved = { sessionId: "x", folder: "/w/a", title: "Login form", draft: "", active: false, last };
    expect(rowWith({ status: "asleep", sessionId: "x", items: [], asleepSaved }).artifact).toEqual({ folder: "/w/a", name: "new.html" });
  });

  it("is the pictures it waits for a pick between, only while it waits", () => {
    const ask = (decision: string | null) => [{ type: "permission", id: "v1", toolName: "Variations", input: {}, decision }] as unknown as State["items"];
    expect(rowWith({ status: "running", items: ask(null) }).picture).toBe("v1");
    expect(rowWith({ status: "running", items: ask("allow") }).picture).toBeUndefined();
  });
});

describe("needsCount", () => {
  it("counts a thread at work that couldn't be moved to its coordinator's account, once, and no resolved one", () => {
    const stuck = { text: "Still on Work: the move failed.", failed: true };
    const c = three();
    const v = threadsOf(c, "s1", { w3: stuck })!;
    expect(needsCount(v)).toBe(2);
    const done = threadsOf(chatsReducer(c, { type: "set_resolved", slot: "w1", resolved: true }), "s1", { w1: stuck })!;
    expect(needsCount(done)).toBe(1);
  });
});

describe("when a thread last did something", () => {
  it("is its newest step's end, not when it was asked", () => {
    const items = [{ type: "user", id: "u", text: "Go", at: 10 }, { type: "tool", id: "t", name: "Edit", summary: "", status: "done", output: "", edit: null, children: [], endedAt: 90 }, { type: "assistant", id: "a", text: "Done." }] as unknown as State["items"];
    const c = set(start(initialChats(lead), "w1", "Login form"), "w1", { status: "idle", items });
    expect(threadsOf(c, "s1")!.groups[0].rows[0]).toMatchObject({ since: 10, active: 90 });
  });
});

describe("a thread asleep since a restart", () => {
  it("says what it last said and when, from its saved chat", () => {
    let c = start(initialChats(lead), "w1", "Login form");
    const asleepSaved = { sessionId: "x", folder: "/p", title: "Login form", draft: "", active: false, last: { said: "The form works.", at: 42 } };
    c = set(c, "w1", { status: "asleep", sessionId: "x", items: [], asleepSaved });
    expect(threadsOf(c, "s1")!.groups[0].rows[0]).toMatchObject({ said: "The form works.", active: 42 });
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

describe("a thread's pill: dot, step and progress", () => {
  const todo = (status: string, content: string) => ({ content, status, active_form: `${content}…` });
  const plan = [todo("completed", "Failing tests"), todo("in_progress", "Build the card"), todo("pending", "Phone"), todo("pending", "Knobs"), todo("pending", "Point")];
  const row = (c: Chats, slot: string) => threadsOf(c, "s1")!.groups.flatMap((g) => g.rows).find((r) => r.slot === slot)!;

  it("reads progress from the thread's own checklist and says the step it is on", () => {
    const r = row(set(three(), "w3", { status: "running", todos: plan }), "w3");
    expect(r.dot).toBe("working");
    expect(r.progress).toEqual({ done: 1, total: 5, current: "Build the card…" });
    expect(r.pill).toBe("2 of 5 · Build the card…");
  });

  it("has no bar for a thread with no checklist, and says only its status", () => {
    const r = row(three(), "w3");
    expect(r.progress).toBeNull();
    expect(r.pill).toBe("Working");
    expect(row(three(), "w1").pill).toBe("Done");
  });

  it("shows needs you with its question, ready to merge, and parked on a job", () => {
    let c = set(three(), "w2", { ...asking, todos: plan });
    expect(row(c, "w2")).toMatchObject({ dot: "needs", pill: "Needs you · Asks to use Bash" });
    c = set(c, "s1", { proposals: [proposal("w1")] });
    expect(row(c, "w1")).toMatchObject({ dot: "done", pill: "Ready to merge" });
    const job = { id: "b", taskType: "local_bash", description: "cargo build", since: 1 };
    const parked = row(set(three(), "w1", { status: "idle", todos: plan, backgroundTasks: [job], threadParked: true }), "w1");
    expect(parked).toMatchObject({ dot: "parked", pill: "2 of 5 · waiting on a background job" });
    // A job that still runs after the orchestra stopped holding the thread (the cap ran out, a dev server it was told of) is no park.
    expect(row(set(three(), "w1", { status: "idle", todos: plan, backgroundTasks: [job], threadParked: false }), "w1").dot).toBe("done");
    // A job on a thread that is working is just working.
    expect(row(set(three(), "w3", { status: "running", backgroundTasks: [job] }), "w3").dot).toBe("working");
  });

  it("counts a finished checklist as full, and fills the bar for a thread that is done", () => {
    const all = [todo("completed", "a"), todo("completed", "b")];
    expect(row(set(three(), "w1", { todos: all }), "w1").progress).toEqual({ done: 2, total: 2, current: null });
  });
});

describe("a window opened after a thread parked", () => {
  it("tells only the chats it has, and a chat that exists takes the parked flag", () => {
    let c = start(initialChats(lead), "w1", "Login");
    expect(parkedToSeed(["w1", "gone"], Object.keys(c.slots))).toEqual(["w1"]);
    // Told of a chat it doesn't have yet, it drops it: the ask is made again when the chat exists.
    expect(chatsReducer(c, { type: "in", slot: "later", action: { type: "ui_event", event: { kind: "thread_parked", parked: true } } })).toBe(c);
    c = chatsReducer(c, { type: "in", slot: "w1", action: { type: "ui_event", event: { kind: "thread_parked", parked: true } } });
    expect(c.slots.w1.threadParked).toBe(true);
  });
});

describe("askCardsOf: what over the box needs the user", () => {
  const question = (text: string): Partial<State> => ({ status: "running", items: [{ type: "permission", id: "q", toolName: "AskUserQuestion", input: { questions: [{ question: text }] }, decision: null }] as State["items"] });
  const failed: Partial<State> = { status: "ended", banner: { kind: "error", text: "It stopped." } as State["banner"] };
  const cards = (c: Chats) => askCardsOf(threadsOf(c, "s1"));

  it("has nothing when no thread needs the user, even with threads working", () => {
    expect(cards(initialChats(lead))).toEqual([]);
    expect(cards(set(three(), "w2", { status: "running", items: [] }))).toEqual([]);
  });

  it("makes a card for a question, with who asks, the words and Answer", () => {
    const [card] = cards(set(three(), "w2", question("Keep the old lock for hand runs?")));
    expect(card).toMatchObject({ kind: "question", slot: "w2", name: "Sync layer", text: "Keep the old lock for hand runs?", action: "Answer" });
  });

  it("makes a card for a tool approval that says Look, and for a merge that says Merge…", () => {
    let c = set(three(), "s1", { proposals: [{ ...proposal("w1"), summary: "Fixes checked, security check passed." }] });
    const all = cards(c);
    expect(all.map((a) => [a.kind, a.slot, a.action])).toEqual([["approval", "w2", "Look"], ["merge", "w1", "Merge…"]]);
    expect(all[0].text).toMatch(/^Asks to use /);
    expect(all[1]).toMatchObject({ name: "Login form", text: "Fixes checked, security check passed." });
    expect(all[1].proposal?.worker).toBe("w1");
    c = set(c, "w3", failed);
    expect(cards(c).map((a) => a.kind)).toEqual(["approval", "merge", "failed"]);
  });

  it("makes a card for a thread that stopped on an error, but not for one stopped on purpose or one marked done", () => {
    const [card] = cards(set(set(three(), "w2", { status: "idle", items: [] }), "w3", failed));
    expect(card).toMatchObject({ kind: "failed", slot: "w3", action: "Look" });
    expect(cards(set(set(three(), "w2", { status: "idle", items: [] }), "w3", { status: "ended", banner: null })).length).toBe(0);
    const resolved = chatsReducer(set(set(three(), "w2", { status: "idle", items: [] }), "w3", failed), { type: "set_resolved", slot: "w3", resolved: true });
    expect(cards(resolved)).toEqual([]);
  });
  it("still asks for a merge when the thread was marked resolved: the branch waits on the user all the same", () => {
    const idle = set(set(three(), "w2", { status: "idle", items: [] }), "w3", { status: "idle", items: [] });
    const c = chatsReducer(set(idle, "s1", { proposals: [proposal("w1")] }), { type: "set_resolved", slot: "w1", resolved: true });
    const view = threadsOf(c, "s1");
    expect(view?.groups.some((g) => g.key === "resolved")).toBe(true);
    // From the lead's open proposals, as the bar passes them, or from the rows' own.
    expect(askCardsOf(view, [proposal("w1")]).map((a) => [a.kind, a.slot])).toEqual([["merge", "w1"]]);
    expect(askCardsOf(view).map((a) => [a.kind, a.slot])).toEqual([["merge", "w1"]]);
  });

  it("gives a failed thread with a merge to answer the merge card alone, as the phone does", () => {
    const c = set(set(set(three(), "w2", { status: "idle", items: [] }), "w3", failed), "s1", { proposals: [proposal("w3")] });
    expect(cards(c).map((a) => [a.kind, a.slot])).toEqual([["merge", "w3"]]);
  });
});

describe("threadsWords: the control's words, and the same words said aloud", () => {
  it("says what the screen shows", () => {
    expect(threadsWords({ total: 7, working: 4 }, 2).said).toBe("4 working · 2 need you · 7 threads");
    expect(threadsWords({ total: 1, working: 1 }, 0).said).toBe("Working · 1 thread");
    expect(threadsWords({ total: 3, working: 0 }, 1).said).toBe("1 needs you · 3 threads");
  });
});

