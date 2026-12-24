import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { initialState, type State } from "../store";
import { CONTINUE_MESSAGE, setPauseAtPercent } from "./planPause";
import { setProviderUsage, setPlanUsage } from "./planUsage";
import { teamAgentsWorking, useTeamGuards, type GuardActions } from "./teamGuards";

const lead: State = { ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/p", orchestrator: true, mode: "auto" };

function team(): Chats {
  let c = initialChats(lead);
  for (const w of ["w1", "w2"]) {
    c = chatsReducer(c, { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "agent_spawned", worker: w, name: w, brief: "task", folder: `/wt/${w}`, branch: `lantern/${w}`, base: "main", isolation: "worktree", mode: "auto" } } });
  }
  // A worker starts out running its brief: these are at rest until a test says otherwise.
  return withStatus(c, { w1: "idle", w2: "idle" });
}

/** The chats with each of these slots at the stated status. */
function withStatus(c: Chats, by: Record<string, State["status"]>): Chats {
  return { ...c, slots: Object.fromEntries(Object.entries(c.slots).map(([k, s]) => [k, k in by ? { ...s, status: by[k], thinking: by[k] === "running" } : s])) };
}

const actions = (): GuardActions => ({ stop: vi.fn(), send: vi.fn(), queue: vi.fn(), queueClick: vi.fn(), warn: vi.fn(), paused: vi.fn() });

/** When the window resets: later than now, so the text says how long. */
const RESET = Math.floor(Date.now() / 1000) + 72 * 60;
const reading = (percent: number, resetsAt = RESET) => act(() => setPlanUsage({ used: percent / 100, resetsAt }));

beforeEach(() => {
  localStorage.clear();
  setPauseAtPercent(95);
  // What an earlier test last heard would be what a new hook starts from.
  act(() => setPlanUsage({ used: 0, resetsAt: 1 }));
});
afterEach(() => vi.useRealTimers());

describe("which agents a pause stops", () => {
  it("is every working chat of a team: its Lead and its agents, and no one else", () => {
    const c = withStatus(team(), { s1: "running", w2: "running" });
    expect(teamAgentsWorking(c)).toEqual(["s1", "w2"]);
    expect(teamAgentsWorking(withStatus(team(), { s1: "idle" }))).toEqual([]);
    // A plain chat is not on any team.
    const plain = chatsReducer(withStatus(team(), { w1: "running" }), { type: "add", slot: "s9" });
    const running = { ...plain, slots: { ...plain.slots, s9: { ...plain.slots.s9, status: "running" as const } } };
    expect(teamAgentsWorking(running)).toEqual(["w1"]);
  });
});

describe("the pause at the plan's limit", () => {
  it("interrupts every working agent of every team the first time the plan reaches it, and says so", () => {
    const act_ = actions();
    const chats = withStatus(team(), { s1: "running", w1: "running", w2: "idle" });
    const { result } = renderHook(() => useTeamGuards(chats, act_));
    expect(result.current.pause).toBeNull();
    reading(95);
    expect(act_.stop).toHaveBeenCalledTimes(2);
    expect(act_.stop).toHaveBeenCalledWith("s1");
    expect(act_.stop).toHaveBeenCalledWith("w1");
    expect(act_.paused).toHaveBeenCalledWith(expect.stringMatching(/^Paused: Claude is 95% used, it resets in /));
    expect(result.current.pause).toMatchObject({ percent: 95, resetsAt: RESET, slots: ["s1", "w1"] });
    // It resumes nothing by itself.
    expect(act_.send).not.toHaveBeenCalled();
  });

  it("never pauses twice for the same window, not even after a restart of the app", () => {
    const act_ = actions();
    const chats = withStatus(team(), { w1: "running" });
    const first = renderHook(() => useTeamGuards(chats, act_));
    reading(95);
    reading(97);
    expect(act_.stop).toHaveBeenCalledTimes(1);
    first.unmount();
    const again = renderHook(() => useTeamGuards(chats, act_));
    reading(98);
    expect(act_.stop).toHaveBeenCalledTimes(1);
    expect(again.result.current.pause).toBeNull();
    // The next window pauses again.
    reading(96, RESET + 5 * 3600);
    expect(act_.stop).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the setting is off, or when nothing is working", () => {
    setPauseAtPercent(0);
    const off = actions();
    renderHook(() => useTeamGuards(withStatus(team(), { w1: "running" }), off));
    reading(99);
    expect(off.stop).not.toHaveBeenCalled();
    setPauseAtPercent(95);
    const idle = actions();
    const { result } = renderHook(() => useTeamGuards(team(), idle));
    reading(99, RESET + 10 * 3600);
    expect(idle.stop).not.toHaveBeenCalled();
    expect(result.current.pause).toBeNull();
  });

  it("warns once, 5 points before the limit", () => {
    const act_ = actions();
    renderHook(() => useTeamGuards(withStatus(team(), { w1: "running" }), act_));
    reading(89);
    expect(act_.warn).not.toHaveBeenCalled();
    reading(90);
    reading(92);
    expect(act_.warn).toHaveBeenCalledTimes(1);
    expect(act_.warn).toHaveBeenCalledWith("Claude: Your plan is 90% used. Lantern will pause the teams' work at 95%.");
    expect(act_.stop).not.toHaveBeenCalled();
    reading(95);
    expect(act_.stop).toHaveBeenCalledTimes(1);
  });
});

describe("the end of a pause", () => {
  const paused = () => {
    const act_ = actions();
    const hook = renderHook(() => useTeamGuards(withStatus(team(), { w1: "running" }), act_));
    return { act_, ...hook };
  };

  it("comes by itself when the plan's window resets, and tells no agent to continue", () => {
    vi.useFakeTimers();
    const { act_, result } = paused();
    reading(95);
    expect(result.current.pause).not.toBeNull();
    // Not before it: the card is still true.
    act(() => vi.advanceTimersByTime(71 * 60_000));
    expect(result.current.pause).not.toBeNull();
    act(() => vi.advanceTimersByTime(2 * 60_000));
    expect(result.current.pause).toBeNull();
    expect(act_.send).not.toHaveBeenCalled();
    expect(act_.queue).not.toHaveBeenCalled();
  });

  it("ends at the end of the clock's five-hour block when the plan didn't say when it resets", () => {
    vi.useFakeTimers();
    const { result } = paused();
    act(() => setPlanUsage({ used: 0.96, resetsAt: null }));
    expect(result.current.pause).toMatchObject({ resetsAt: null });
    act(() => vi.advanceTimersByTime(5 * 3600_000 + 1000));
    expect(result.current.pause).toBeNull();
  });

  it("can be dismissed: the card goes, nothing is resumed, and the agents stay stopped", () => {
    const { act_, result } = paused();
    reading(96);
    expect(result.current.pause).not.toBeNull();
    act(() => result.current.dismiss());
    expect(result.current.pause).toBeNull();
    expect(act_.send).not.toHaveBeenCalled();
    expect(act_.queue).not.toHaveBeenCalled();
    // Resume has nothing left to do.
    act(() => result.current.resume());
    expect(act_.send).not.toHaveBeenCalled();
  });
});

describe("a message Claude hadn't read when the pause stopped its chat", () => {
  const w1 = (chats: Chats, change: Partial<State>): Chats => ({ ...chats, slots: { ...chats.slots, w1: { ...chats.slots.w1, ...change } } });

  it("has its turn stopped too, once, when Claude takes it up", () => {
    const act_ = actions();
    const chats = w1(withStatus(team(), { w1: "running" }), { unheard: ["u9"] });
    const { rerender } = renderHook(({ c }) => useTeamGuards(c, act_), { initialProps: { c: chats } });
    reading(96);
    expect(act_.stop).toHaveBeenCalledTimes(1);
    rerender({ c: w1(chats, { stopRequested: true }) });
    rerender({ c: w1(chats, { status: "idle", stopRequested: true }) });
    expect(act_.stop).toHaveBeenCalledTimes(1);
    rerender({ c: w1(chats, { status: "running", stopRequested: false, unheard: [] }) });
    expect(act_.stop).toHaveBeenCalledTimes(2);
    rerender({ c: w1(chats, { status: "idle", unheard: [] }) });
    rerender({ c: w1(chats, { status: "running", unheard: [] }) });
    expect(act_.stop).toHaveBeenCalledTimes(2);
  });

  it("leaves a turn the user starts after a stop with nothing unread", () => {
    const act_ = actions();
    const chats = withStatus(team(), { w1: "running" });
    const { rerender } = renderHook(({ c }) => useTeamGuards(c, act_), { initialProps: { c: chats } });
    reading(96);
    rerender({ c: w1(chats, { status: "idle" }) });
    rerender({ c: w1(chats, { status: "running" }) });
    expect(act_.stop).toHaveBeenCalledTimes(1);
  });
});

describe("Resume", () => {
  /** A chat that was stopped by the pause: idle, its last turn stopped. */
  const stopped = (s: State): State => ({ ...s, status: "idle", thinking: false, items: [...s.items, { type: "turn", id: "t9", isError: false, stopped: true, result: null, durationMs: 1, denied: [], cost: null, tokens: null } as never] });

  it("tells each agent that was stopped to continue, and clears the pause", () => {
    const act_ = actions();
    let chats = withStatus(team(), { s1: "running", w1: "running" });
    const { result, rerender } = renderHook(({ c }) => useTeamGuards(c, act_), { initialProps: { c: chats } });
    reading(96);
    chats = { ...chats, slots: { ...chats.slots, s1: stopped(chats.slots.s1), w1: stopped(chats.slots.w1) } };
    rerender({ c: chats });
    act(() => result.current.resume());
    expect(act_.send).toHaveBeenCalledTimes(2);
    expect(act_.send).toHaveBeenCalledWith("s1", CONTINUE_MESSAGE, true);
    expect(act_.send).toHaveBeenCalledWith("w1", CONTINUE_MESSAGE, true);
    expect(result.current.pause).toBeNull();
  });

  it("sends what was queued for an agent along with it, and leaves one the user already spoke to alone", () => {
    const act_ = actions();
    let chats = withStatus(team(), { s1: "running", w1: "running" });
    const { result, rerender } = renderHook(({ c }) => useTeamGuards(c, act_), { initialProps: { c: chats } });
    reading(96);
    const spoken = { ...stopped(chats.slots.w1), items: [...stopped(chats.slots.w1).items, { type: "user", id: "u9", text: "go on", at: 1 } as never] };
    chats = { ...chats, slots: { ...chats.slots, s1: { ...stopped(chats.slots.s1), queued: ["also this"] }, w1: spoken } };
    rerender({ c: chats });
    act(() => result.current.resume());
    expect(act_.send).toHaveBeenCalledTimes(1);
    expect(act_.send).toHaveBeenCalledWith("s1", `${CONTINUE_MESSAGE}\n\nalso this`, false);
    expect(act_.queue).toHaveBeenCalledWith("s1", []);
  });

  it("hands the queued messages' pictures over with them", () => {
    const act_ = actions();
    let chats = withStatus(team(), { s1: "running" });
    const { result, rerender } = renderHook(({ c }) => useTeamGuards(c, act_), { initialProps: { c: chats } });
    reading(96);
    const shot = { media_type: "image/png", data: "AAAA" };
    chats = { ...chats, slots: { ...chats.slots, s1: { ...stopped(chats.slots.s1), queued: ["like [Image #1]"], pictures: { 1: shot } } } };
    rerender({ c: chats });
    act(() => result.current.resume());
    expect(act_.send).toHaveBeenCalledWith("s1", `${CONTINUE_MESSAGE}\n\nlike [Image #1]`, false, { 1: shot });
  });

  it("queues it behind an agent whose interrupt hasn't landed yet", () => {
    const act_ = actions();
    const chats = withStatus(team(), { w1: "running" });
    const { result, rerender } = renderHook(({ c }) => useTeamGuards(c, act_), { initialProps: { c: chats } });
    reading(96);
    rerender({ c: { ...chats, slots: { ...chats.slots, w1: { ...chats.slots.w1, stopRequested: true } } } });
    act(() => result.current.resume());
    expect(act_.send).not.toHaveBeenCalled();
    expect(act_.queueClick).toHaveBeenCalledWith("w1", CONTINUE_MESSAGE);
  });

  it("leaves a queued click to go by itself, never joined to what the user typed", () => {
    const act_ = actions();
    let chats = withStatus(team(), { s1: "running", w1: "running" });
    const { result, rerender } = renderHook(({ c }) => useTeamGuards(c, act_), { initialProps: { c: chats } });
    reading(96);
    chats = { ...chats, slots: { ...chats.slots, s1: { ...stopped(chats.slots.s1), queued: ["summarize it", "also this"], clicks: ["summarize it"] }, w1: { ...stopped(chats.slots.w1), queued: ["summarize it"], clicks: ["summarize it"] } } };
    rerender({ c: chats });
    act(() => result.current.resume());
    expect(act_.send).toHaveBeenCalledWith("s1", `${CONTINUE_MESSAGE}\n\nalso this`, false);
    expect(act_.queue).toHaveBeenCalledWith("s1", ["summarize it"]);
    // Nothing typed: Lantern's words, and the click's, go as a click.
    expect(act_.send).toHaveBeenCalledWith("w1", `${CONTINUE_MESSAGE}\n\nsummarize it`, true);
  });

  it("does nothing when nothing is paused", () => {
    const act_ = actions();
    const { result } = renderHook(() => useTeamGuards(team(), act_));
    act(() => result.current.resume());
    expect(act_.send).not.toHaveBeenCalled();
  });
});

it("pauses only the exhausted provider in a mixed team and resumes it independently", () => {
  const act_ = actions();
  const c = withStatus(team(), { s1: "running", w1: "running", w2: "running" });
  c.slots.w2 = { ...c.slots.w2, provider: { id: "codex", capabilities: {} as NonNullable<State["provider"]>["capabilities"] } };
  const { result } = renderHook(() => useTeamGuards(c, act_));
  reading(95);
  expect(act_.stop).toHaveBeenCalledWith("s1");
  expect(act_.stop).toHaveBeenCalledWith("w1");
  expect(act_.stop).not.toHaveBeenCalledWith("w2");
  expect(result.current.pausedSlots).toEqual(["s1", "w1"]);
  act(() => setProviderUsage({ provider: "codex", updated_at: Date.now() / 1000, windows: [{ label: "5 hours", used: .96, resets_at: RESET, minutes: 300 }] }));
  expect(act_.stop).toHaveBeenCalledWith("w2");
  expect(result.current.pausedSlots).toEqual(["s1", "w1", "w2"]);
  act(() => result.current.dismiss());
  expect(result.current.pause?.provider).toBe("codex");
  expect(result.current.pausedSlots).toEqual(["w2"]);
});

it("holds queued work on idle chats of the paused provider while letting other providers continue", () => {
  const c = withStatus(team(), { s1: "running", w1: "idle", w2: "idle" });
  c.slots.w2 = { ...c.slots.w2, provider: { id: "codex", capabilities: {} as NonNullable<State["provider"]>["capabilities"] } };
  act(() => setProviderUsage({ provider: "codex", updated_at: 1, windows: [] }));
  const { result } = renderHook(() => useTeamGuards(c, actions()));
  reading(95);
  expect(result.current.heldSlots).toContain("w1");
  expect(result.current.heldSlots).not.toContain("w2");
});
