import { describe, expect, it } from "vitest";
import { initialState, type ChatItem, type State } from "../store";
import type { Chats } from "../sessions";
import { keepSlot, lastSlot, splitThreadIds, threadIdsOf, withThreadTitles } from "./threadIds";

const ids = new Map([
  ["w1", { slot: "w1", name: "Message box layout" }],
  ["w12", { slot: "w12", name: "API docs" }],
  ["s56", { slot: "s56", name: "Login (v2)" }],
]);
const titled = (text: string) => withThreadTitles(text, ids);

describe("ids in an agent's words", () => {
  it("become the titles of the threads they are, wherever a sentence has them", () => {
    expect(titled("w1 is done; ask w12, then s56.")).toBe("Message box layout is done; ask API docs, then Login (v2).");
    expect(titled("(w1) w12's branch, w1: merged, w1—ready")).toBe("(Message box layout) API docs's branch, Message box layout: merged, Message box layout—ready");
    expect(titled("w1/w12 are both done")).toBe("Message box layout/API docs are both done");
  });

  it("stay as written when they are no thread's, or part of something else", () => {
    for (const text of ["w9 and s3 are strays", "W1 S56", "w123 aw1 w1a w1_b", "lantern/fix-w1 thread-w1-x", "src/w1/a.ts w1/notes ~/wt/w1", "w1.ts v2.w1 w1@x #w1 @w1", "a w1/w9 path", "w1=3"]) expect(titled(text)).toBe(text);
  });

  it("say a title once when the agent wrote it beside the id", () => {
    expect(titled('Message box layout (w1) is done')).toBe("Message box layout is done");
    expect(titled('thread "Message box layout" (w1) is done')).toBe("thread Message box layout is done");
    expect(titled("w1 (Message box layout) is done")).toBe("Message box layout is done");
    expect(titled('w1 "Message box layout" and s56 (Login (v2))')).toBe("Message box layout and Login (v2)");
    // Another thread's title beside it is no repeat.
    expect(titled("API docs (w1)")).toBe("API docs (Message box layout)");
    expect(splitThreadIds("no ids", ids)).toEqual(["no ids"]);
  });
});

describe("threadIdsOf", () => {
  const state = (items: ChatItem[] = []): State => ({ ...initialState, items });
  const agent = (name: string, parent = "s1001") => ({ parent, name, brief: "", folder: "/p", branch: null, base: null, isolation: "shared" }) as Chats["agents"][string];
  const note = (text: string): ChatItem => ({ type: "user", id: text, text, auto: true });
  const tool = (name: string, output: string): ChatItem => ({ type: "tool", id: output, name: `mcp__lantern__${name}`, summary: "", status: "done", output, edit: null, children: [] });
  const chats = (items: ChatItem[]): Chats => ({ active: "s1001", slots: { s1001: state(items), s1002: state(), w101: state(), s1003: state() }, agents: { s1002: agent("Login form"), w101: agent("API docs"), s1003: agent("Other", "s7") } });
  const slots = (c: Chats, slot = "s1001") => Object.fromEntries([...(threadIdsOf(c, slot) ?? [])].map(([id, t]) => [id, t.slot]));

  it("has the chat's own threads, the same for a thread of it, and none for a chat without", () => {
    expect(slots(chats([]))).toEqual({ s1002: "s1002", w101: "w101" });
    expect(slots(chats([]), "w101")).toEqual({ s1002: "s1002", w101: "w101" });
    expect(threadIdsOf({ active: "s1", slots: { s1: state() }, agents: {} }, "s1")).toBeNull();
    // A closed thread's id is a stray.
    const closed = chats([]);
    delete closed.slots.w101;
    expect(slots(closed)).toEqual({ s1002: "s1002" });
  });

  it("knows an id from before a restart by the name Lantern gave it with", () => {
    expect(slots(chats([tool("start_thread", 'Started thread w1 ("Login form") on branch x in its own worktree.')]))).toMatchObject({ w1: "s1002" });
    expect(slots(chats([tool("list_threads", 'w3 "API docs" — idle\ns5 "Login form" — working')]))).toMatchObject({ w3: "w101", s5: "s1002" });
    expect(slots(chats([note('[Lantern: thread "Login form" (w1) finished its turn. Its closing message, quoted (x): "ok"]')]))).toMatchObject({ w1: "s1002" });
    expect(slots(chats([note('[Lantern: the user started your suggested thread "Login form" (s3) as thread w4, with your brief.]')]))).toEqual({ s1002: "s1002", w101: "w101", w4: "s1002" });
  });

  it("leaves an old id alone when it was two threads', or its thread is gone, or only an agent says so", () => {
    const was = (id: string, name: string) => note(`[Lantern: thread "${name}" (${id}) stopped unexpectedly.]`);
    expect(slots(chats([was("w1", "Login form"), was("w1", "API docs"), was("w2", "Closed one")]))).toEqual({ s1002: "s1002", w101: "w101" });
    expect(slots(chats([{ type: "assistant", id: "a", text: '[Lantern: thread "Login form" (w1) stopped unexpectedly.]' }]))).toEqual({ s1002: "s1002", w101: "w101" });
  });
});

it("a chat's number goes on from the last launch's, above any from before they were kept", () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  expect(lastSlot(store)).toBe(1000);
  keepSlot(1007, store);
  expect(lastSlot(store)).toBe(1007);
  store.setItem("lantern.lastSlot", "junk");
  expect(lastSlot(store)).toBe(1000);
});
