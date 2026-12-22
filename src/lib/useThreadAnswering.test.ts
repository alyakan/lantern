import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { initialState, type State } from "../store";
import { useThreadAnswering } from "./useThreadAnswering";

const base: State = { ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/p", orchestrator: true };
const set = (c: Chats, slot: string, s: Partial<State>): Chats => ({ ...c, slots: { ...c.slots, [slot]: { ...c.slots[slot], ...s } } });
const asks = (...ids: string[]): Partial<State> => ({ status: "running", items: ids.map((id) => ({ type: "permission", id, toolName: "AskUserQuestion", input: { questions: [{ question: `Question ${id}?` }] }, decision: null })) as State["items"] });
const answered = (id: string, ...later: string[]): Partial<State> => ({
  status: "running",
  items: [{ type: "permission", id, toolName: "AskUserQuestion", input: {}, decision: "allow" }, ...asks(...later).items!] as State["items"],
});
const lead = (): Chats =>
  chatsReducer(initialChats(base), { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "agent_spawned", worker: "w2", name: "Sync layer", brief: "do it", folder: "/wt/w2", branch: "lantern/w2", base: "main", isolation: "worktree", mode: "auto" } } });

describe("a thread's question docked from its card", () => {
  it("docks only after Answer, and the thread's next question needs a new Answer", () => {
    const { result, rerender } = renderHook(({ chats }) => useThreadAnswering(chats, "s1", false), { initialProps: { chats: set(lead(), "w2", asks("q1")) } });
    // Asked, but not answered yet: nothing docks.
    expect(result.current.threadAsk).toBeNull();
    act(() => result.current.answer("w2"));
    expect(result.current.threadAsk?.item.id).toBe("q1");
    // Answered (the card's decision is made), and the thread asks again at once: the second is a card, not docked on its own.
    rerender({ chats: set(lead(), "w2", answered("q1", "q2")) });
    expect(result.current.threadAsk).toBeNull();
    // Its own Answer docks it.
    act(() => result.current.answer("w2"));
    expect(result.current.threadAsk?.item.id).toBe("q2");
  });

  it("stays out of the way while the chat's own prompt holds the box, and comes back after", () => {
    const chats = set(lead(), "w2", asks("q1"));
    const { result, rerender } = renderHook(({ docked }) => useThreadAnswering(chats, "s1", docked), { initialProps: { docked: false } });
    act(() => result.current.answer("w2"));
    expect(result.current.threadAsk?.item.id).toBe("q1");
    rerender({ docked: true });
    expect(result.current.threadAsk).toBeNull();
    rerender({ docked: false });
    expect(result.current.threadAsk?.item.id).toBe("q1");
  });

  it("does nothing for an Answer whose question is already gone", () => {
    const { result } = renderHook(() => useThreadAnswering(set(lead(), "w2", { status: "idle", items: [] }), "s1", false));
    act(() => result.current.answer("w2"));
    expect(result.current.threadAsk).toBeNull();
  });
});
