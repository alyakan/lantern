import { describe, expect, it } from "vitest";
import { initialState, reducer, type ChatItem, type State } from "./store";
import { pagesOf } from "./lib/steps";
import type { UiEvent } from "./types";

const ev = (state: State, event: UiEvent) => reducer(state, { type: "ui_event", event });
const send = (state: State, text: string) => reducer(state, { type: "user_sent", text });
const done: UiEvent = { kind: "turn_done", is_error: false, result: "ok", cost_usd: null, tokens: null, session_cost_usd: null, session_tokens: 0, duration_ms: 1, auth_hint: false, denied: 0, context_window: null };
// What Claude Code says at the start of every turn.
const init: UiEvent = { kind: "session_started", session_id: "s1", model: "m", cwd: "/p", permission_mode: "default", claude_version: "1" };
const text = (t: string, block = "b1"): UiEvent => ({ kind: "text_delta", parent: null, block_id: block, text: t });
const step = (id: string, parent: string | null = null): UiEvent => ({ kind: "tool_started", parent, tool_use_id: id, name: "Bash", summary: "ls" });
const stepDone = (id: string, isError = false, parent: string | null = null): UiEvent => ({ kind: "tool_finished", parent, tool_use_id: id, is_error: isError, output: "" });

/** A chat whose turn is running, a reply on its way. */
const working = (): State => ev(send({ ...initialState, folder: "/p", status: "idle" }, "add retries"), text("Looking", "b1"));

/** The stream as the chat draws it: one word per row. */
const rows = (s: State) => s.items.map((it: ChatItem) => (it.type === "user" ? `you:${it.text}${it.auto ? " (note)" : ""}` : it.type === "assistant" ? `agent:${it.text}` : it.type));
const unheard = (s: State) => s.items.filter((it) => s.unheard.includes("id" in it ? it.id : "")).map((it) => (it.type === "user" ? it.text : ""));

describe("a message sent while a turn runs", () => {
  it("is drawn at once, once, and marked as not yet read", () => {
    const s = send(working(), "and add tests");
    expect(s.status).toBe("running");
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking", "you:and add tests"]);
    expect(unheard(s)).toEqual(["and add tests"]);
    expect(s.queued).toEqual([]);
  });

  it("isn't marked when it starts a turn", () => {
    expect(working().unheard).toEqual([]);
  });

  it("is read once one of the agent's own steps finishes (a helper's step doesn't count)", () => {
    let s = ev(ev(working(), step("t1")), step("sub", "t1"));
    s = send(s, "and add tests");
    s = ev(s, stepDone("sub", false, "t1"));
    expect(unheard(s)).toEqual(["and add tests"]);
    s = ev(s, stepDone("t1"));
    expect(unheard(s)).toEqual([]);
    // Read in that turn: the next turn the agent starts on its own is its own.
    s = ev(ev(s, done), init);
    expect(s.status).toBe("idle");
    expect(rows(ev(s, text("The watcher ended", "b9")))).toContain("you:Claude followed up on its own (note)");
  });

  it("takes the turn the agent starts for it when the reply ended before it was read", () => {
    let s = send(working(), "and add tests");
    s = ev(s, text(" at the code.", "b1"));
    s = ev(s, done);
    expect(s.status).toBe("idle");
    s = ev(s, init);
    expect(s.status).toBe("running");
    expect(s.thinking).toBe(true);
    s = ev(s, text("Adding tests.", "b2"));
    // Below the turn that ended, as a reopened chat shows it, with no "followed up on its own".
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking at the code.", "turn", "you:and add tests", "agent:Adding tests."]);
    expect(s.unheard).toEqual([]);
  });

  it("takes it on the first words too, if the turn's start wasn't said", () => {
    const s = ev(ev(send(working(), "and add tests"), done), text("Adding tests.", "b2"));
    expect(s.status).toBe("running");
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking", "turn", "you:and add tests", "agent:Adding tests."]);
  });

  it("is drawn the same when a phone sent it", () => {
    let s = ev(working(), { kind: "user_text", text: "and add tests", sent_by: "phone:1" });
    expect(unheard(s)).toEqual(["and add tests"]);
    s = ev(ev(ev(s, done), init), text("Adding tests.", "b2"));
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking", "turn", "you:and add tests", "agent:Adding tests."]);
  });

  it("leaves a turn that was stopped as stopped, and the one that answers it as a turn of its own", () => {
    let s = ev(working(), step("t1"));
    s = send(s, "do this instead");
    s = reducer(s, { type: "stop_requested" });
    // The step the stop cut off ends with an error: the agent hasn't read the message by it.
    s = ev(s, stepDone("t1", true));
    expect(unheard(s)).toEqual(["do this instead"]);
    s = ev(s, { ...done, is_error: true } as UiEvent);
    expect(s.items.find((it) => it.type === "turn")).toMatchObject({ stopped: true, isError: false });
    s = ev(s, init);
    expect(s.status).toBe("running");
    expect(s.stopRequested).toBe(false);
    s = ev(ev(s, text("On it.", "b2")), done);
    expect(s.items.filter((it) => it.type === "turn")[1]).toMatchObject({ stopped: false });
  });

  it("keeps a Stop pressed before it was sent", () => {
    let s = reducer(working(), { type: "stop_requested" });
    s = send(s, "do this instead");
    expect(s.stopRequested).toBe(true);
    s = ev(s, { ...done, is_error: true } as UiEvent);
    expect(s.items.find((it) => it.type === "turn")).toMatchObject({ stopped: true });
  });

  it("is forgotten when the agent is gone, restarted or the chat cleared", () => {
    const s = send(working(), "and add tests");
    expect(ev(s, { kind: "session_ended", code: 1, stderr_tail: "" }).unheard).toEqual([]);
    expect(reducer(s, { type: "restarting" }).unheard).toEqual([]);
    expect(ev(s, { kind: "conversation_reset" }).unheard).toEqual([]);
    expect(reducer(s, { type: "history_loaded", sessionId: "s1", events: [] }).unheard).toEqual([]);
  });

  it("that didn't reach the agent leaves the stream and is held for the restart", () => {
    let s: State = { ...send(working(), "and add tests"), queued: ["first"] };
    s = reducer(s, { type: "send_held", text: "and add tests" });
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking"]);
    expect(s.queued).toEqual(["first", "and add tests"]);
    expect(s.unheard).toEqual([]);
  });
});

describe("a message sent while a deck is being written", () => {
  const deck = "# Plan deck — retries\n\n## Card 1 — back off\nFiles: a.ts\n---\nWhy.";

  it("stays on the page the deck arrives on", () => {
    let s = send({ ...initialState, folder: "/p", status: "idle" }, "Next");
    s = ev(s, step("t1"));
    s = send(s, "can you cover timeouts too?");
    s = ev(ev(s, stepDone("t1")), text(deck, "d1"));
    const pages = pagesOf(s.items);
    expect(pages.map((p) => p.heading?.kind ?? null)).toEqual(["deck"]);
    expect(pages[0].main).toBe(1);
    expect(pages[0].turns[1].answer).toBeFalsy();
  });

  it("but a message of its own, after the turn ended, still has its own page", () => {
    let s = send({ ...initialState, folder: "/p", status: "idle" }, "Next");
    s = ev(ev(s, text("Which file?", "a1")), done);
    s = send(s, "a.ts");
    s = ev(s, text(deck, "d1"));
    expect(pagesOf(s.items).map((p) => p.heading?.kind ?? null)).toEqual([null, "deck"]);
  });
});
