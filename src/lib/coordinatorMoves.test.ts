import { describe, expect, it } from "vitest";
import { initialState, type State } from "../store";
import { chatsReducer, chatTitle, type AgentMeta, type Chats } from "../sessions";
import { coordinatorMoves } from "./coordinatorMoves";
import { savedChatOf, type SavedChat } from "./restore";
import { membersToSleep, teamsAtRest } from "./idleSleep";

const FOLDER = "/p";
const awake = (sessionId: string | null, over: Partial<State> = {}): State => ({
  ...initialState,
  status: "idle",
  folder: FOLDER,
  sessionId,
  claudePath: "/c",
  items: sessionId ? [{ type: "user", id: "u1", text: `work on ${sessionId}`, at: 1 }] : [],
  ...over,
});
const asleep = (sessionId: string, title = sessionId, over: Partial<State> = {}): State => ({
  ...initialState,
  status: "asleep",
  folder: FOLDER,
  sessionId,
  claudePath: "/c",
  asleepTitle: title,
  asleepSaved: { sessionId, folder: FOLDER, title, draft: "", active: false, orchestra: { role: "main" } },
  ...over,
});
const meta = (parent: string, name: string, over: Partial<AgentMeta> = {}): AgentMeta => ({ parent, name, brief: "", folder: "/wt", branch: `b-${name}`, base: "main", isolation: "worktree", ...over });
const own = (over: Partial<Parameters<typeof coordinatorMoves>[2]> = {}) => ({ routine: () => false, draft: () => false, title: (slot: string) => `chat ${slot}`, ...over });

describe("Start a coordinator: which chats go under it", () => {
  it("moves every chat of a project that has all gone to sleep, without waking any", () => {
    const chats: Chats = { active: "s1", slots: { s1: asleep("a"), s2: asleep("b"), s3: asleep("c") }, agents: {} };
    const moves = coordinatorMoves(chats, FOLDER, own());
    expect(moves.asleep.map((m) => m.slot)).toEqual(["s1", "s2", "s3"]);
    expect(moves.awake).toEqual([]);
    expect(moves.empty).toEqual([]);
  });

  it("moves a chat that has threads of its own (they come along), where it used to stay", () => {
    const chats: Chats = { active: "s1", slots: { s1: awake("a", { orchestrator: true }), w1: awake("w", { folder: "/wt" }) }, agents: { w1: meta("s1", "Login") } };
    const moves = coordinatorMoves(chats, FOLDER, own());
    expect(moves.awake.map((m) => m.slot)).toEqual(["s1"]);
    // The thread itself isn't a separate chat to move: it goes with its chat.
    expect(moves.awake.some((m) => m.slot === "w1")).toBe(false);
  });

  it("closes a chat with nothing in it, and keeps one with something typed, running, or said", () => {
    const chats: Chats = {
      active: "s1",
      slots: { s1: awake(null), s2: awake(null), s3: awake(null, { status: "running" }), s4: awake("d") },
      agents: {},
    };
    const moves = coordinatorMoves(chats, FOLDER, own({ draft: (slot) => slot === "s2" }));
    expect(moves.empty).toEqual(["s1"]);
    expect(moves.awake.map((m) => m.slot)).toEqual(["s2", "s3", "s4"]);
  });

  it("leaves a routine's chat, other projects' chats, and chats that are threads already", () => {
    const chats: Chats = {
      active: "s1",
      slots: { s1: awake("a"), s2: awake("b"), s3: awake("c", { folder: "/elsewhere" }), t1: awake("t", { folder: "/wt" }) },
      agents: { t1: meta("s1", "T") },
    };
    const moves = coordinatorMoves(chats, FOLDER, own({ routine: (slot) => slot === "s2" }));
    expect([...moves.awake, ...moves.asleep].map((m) => m.slot)).toEqual(["s1"]);
    expect(moves.empty).toEqual([]);
  });

  it("names each moved chat by what it is called now", () => {
    const chats: Chats = { active: "s1", slots: { s1: awake("a") }, agents: {} };
    expect(coordinatorMoves(chats, FOLDER, own({ title: (slot) => chatTitle(chats.slots[slot]) })).awake[0].name).toBe("work on a");
  });
});

describe("a chat with threads moved under a coordinator", () => {
  it("re-parents its threads to the coordinator, keeping their worktrees and branches", () => {
    const chats: Chats = {
      active: "c",
      slots: { c: awake("coord", { coordinator: true, orchestrator: true }), s1: awake("a"), w1: awake("w1", { folder: "/wt" }), w2: awake("w2", { folder: "/wt2" }), t: awake("t") },
      agents: { w1: meta("s1", "Login", { resolved: 5 }), w2: meta("s1", "Tests"), t: meta("other", "Else") },
    };
    const after = chatsReducer(chatsReducer(chats, { type: "adopt", slot: "s1", meta: meta("c", "chat s1", { adopted: true, branch: null, base: null, isolation: "shared" }) }), { type: "reparent", from: "s1", to: "c" });
    expect(Object.fromEntries(Object.entries(after.agents).map(([slot, m]) => [slot, m.parent]))).toEqual({ w1: "c", w2: "c", s1: "c", t: "other" });
    expect(after.agents.w1).toMatchObject({ name: "Login", branch: "b-Login", folder: "/wt", resolved: 5 });
    expect(after.agents.w1.adopted).toBeUndefined();
  });

  it("changes nothing when the coordinator is gone or the chat has no threads", () => {
    const chats: Chats = { active: "s1", slots: { s1: awake("a"), w1: awake("w") }, agents: { w1: meta("s1", "Login") } };
    expect(chatsReducer(chats, { type: "reparent", from: "s1", to: "nope" })).toBe(chats);
    expect(chatsReducer(chats, { type: "reparent", from: "w1", to: "s1" })).toBe(chats);
  });
});

describe("an asleep chat moved under a coordinator", () => {
  const moved = (): Chats => ({
    active: "c",
    slots: { c: awake("coord", { coordinator: true, orchestrator: true }), s1: asleep("sess-1", "Fix login") },
    agents: { s1: meta("c", "Fix login", { adopted: true, branch: null, base: null, isolation: "shared", folder: FOLDER }) },
  });

  it("is saved as a thread of the coordinator, so a restart brings it back under it", () => {
    const chats = moved();
    const saved = savedChatOf("s1", chats.slots, "c", {}, {}, chats.agents) as SavedChat;
    expect(saved.sessionId).toBe("sess-1");
    expect(saved.orchestra).toMatchObject({ role: "worker", parentSession: "coord", adopted: true, isolation: "shared", branch: null });
  });

  it("is saved as an ordinary chat while the coordinator has no conversation to name yet", () => {
    const chats = moved();
    chats.slots.c = awake(null, { coordinator: true, orchestrator: true });
    const saved = savedChatOf("s1", chats.slots, "c", {}, {}, chats.agents) as SavedChat;
    expect(saved.orchestra).toBeUndefined();
  });

  it("keeps the saved place of an asleep chat that was not moved", () => {
    const chats: Chats = { active: "c", slots: { s1: asleep("sess-1") }, agents: {} };
    expect((savedChatOf("s1", chats.slots, "c", {}, {}, chats.agents) as SavedChat).orchestra).toEqual({ role: "main" });
  });

  it("is a thread whose Lead may go to sleep: sleepers already asleep don't hold the team up", () => {
    const chats = moved();
    chats.active = "other";
    chats.slots.other = awake("o");
    expect(membersToSleep(chats, "c")).toEqual(["c"]);
    expect(teamsAtRest(chats, () => false)).toEqual(["c"]);
  });
});
