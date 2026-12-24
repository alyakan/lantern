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

  it("that didn't reach the agent leaves the stream and is held for the restart", () => {
    let s: State = { ...send(working(), "and add tests"), queued: ["first"] };
    s = reducer(s, { type: "send_held", text: "and add tests" });
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking"]);
    expect(s.queued).toEqual(["first", "and add tests"]);
    expect(s.unheard).toEqual([]);
  });
});

describe("where a waiting message sits", () => {
  const from = (t: string, by = "desktop"): UiEvent => ({ kind: "user_text", text: t, sent_by: by });
  const said = (t: string, block: string): UiEvent => ({ kind: "assistant_text", parent: null, block_id: block, text: t });

  it("is under the reply it waited through, above the post-hook that follows", () => {
    let s = send(working(), "and add tests");
    s = ev(s, text("Done.", "b2"));
    s = ev(s, from("[Lantern post-hook]\nSave.", "lantern"));
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking", "agent:Done.", "you:and add tests", "hook"]);
    expect(s.unheard).toEqual([]);
  });

  it("stays ahead of one sent after the turn ended, from here or a phone", () => {
    const waited = ev(send(working(), "two"), done);
    const want = ["you:add retries", "agent:Looking", "turn", "you:two", "you:three"];
    expect(rows(send(waited, "three"))).toEqual(want);
    expect(rows(ev(waited, from("three", "phone:1")))).toEqual(want);
  });

  it("reads the same opened again as it did live", () => {
    // What the Mac saves: each reply whole, where it began (see conversations.rs).
    const saved: UiEvent[] = [from("add retries"), init, said("Looking at it.", "b1"), from("and add tests"), done, init, said("Adding tests.", "b2"), done];
    let live = ev(ev(send({ ...initialState, folder: "/p", status: "idle" }, "add retries"), init), text("Looking ", "b1"));
    live = ev(send(live, "and add tests"), text("at it.", "b1"));
    live = [said("Looking at it.", "b1"), done, init, said("Adding tests.", "b2"), done].reduce(ev, live);
    const reopened = reducer({ ...initialState, folder: "/p", status: "idle" }, { type: "history_loaded", sessionId: "s1", events: saved });
    const want = ["you:add retries", "agent:Looking at it.", "turn", "you:and add tests", "agent:Adding tests.", "turn"];
    expect(rows(live)).toEqual(want);
    expect(rows(reopened)).toEqual(want);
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

describe("a message claude never read, when that claude is gone", () => {
  const lost = () => ({ ...send(working(), "and add tests"), queued: ["later"] }) as State;
  const crashed: UiEvent = { kind: "session_ended", code: 1, stderr_tail: "" };
  const waits = (s: State, resend: string[]) => {
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking"]);
    expect(s.queued).toEqual(["and add tests", "later"]);
    expect(s.unheard).toEqual([]);
    expect(s.resend).toEqual(resend);
    expect(s.returned).toEqual([]);
  };
  const stopped = (s: State) => ev(s, { kind: "turn_stopping" });
  const stoppedTurn: UiEvent = { ...done, is_error: true } as UiEvent;

  it("never sends web Claude's work again, which would count as the user's click", () => {
    const s = ev(ev(working(), { kind: "user_text", text: "tidy the docs", at: 1, sent_by: "web-claude" }), crashed);
    expect(s.queued).toEqual([]);
    expect(s.returned).toEqual([]);
    expect(rows(s)).toContain("you:tidy the docs");
    // A phone's is the user's own, and goes again.
    expect(ev(ev(working(), { kind: "user_text", text: "tidy the docs", at: 1, sent_by: "phone-1" }), crashed).queued).toEqual(["tidy the docs"]);
  });

  it("leaves the stream and goes again by itself after a crash, a failed send or a move, and only it", () => {
    waits(ev(lost(), crashed), ["and add tests"]);
    waits(reducer(lost(), { type: "turn_failed", text: "broken pipe" }), ["and add tests"]);
    waits(reducer(lost(), { type: "claude_replaced" }), ["and add tests"]);
    // What was only queued waits, as it did: a later end of the claude doesn't send it.
    expect(ev({ ...working(), queued: ["later"] }, crashed).resend).toEqual([]);
  });

  it("waits for the user after a Lead's stop", () => {
    waits(ev(lost(), { kind: "agent_stopped", reason: null }), []);
  });

  it("waits for the new claude of a restart the user asked for, and doesn't go by itself", () => {
    const restarting = reducer(lost(), { type: "restarting" });
    expect(unheard(restarting)).toEqual(["and add tests"]);
    waits(reducer(restarting, { type: "session_ready" }), []);
    waits(reducer(restarting, { type: "failed", text: "didn't start" }), []);
    const refused = reducer(restarting, { type: "restart_refused", seen: { costSeen: 0, sessionTokens: 0 } });
    expect(unheard(refused)).toEqual(["and add tests"]);
    expect(refused.queued).toEqual(["later"]);
  });

  it("goes back to the box when the claude ends after a Stop, before or after the stopped turn's end", () => {
    for (const s of [ev(stopped(lost()), crashed), ev(ev(stopped(lost()), stoppedTurn), crashed), reducer(stopped(lost()), { type: "turn_failed", text: "broken pipe" })]) {
      expect(s.returned).toEqual([{ text: "and add tests", why: "stopped" }]);
      expect(s.queued).toEqual(["later"]);
      expect(s.resend).toEqual([]);
      expect(rows(s).filter((r) => r === "you:and add tests")).toEqual([]);
    }
  });

  it("drops a click's words after a Stop: from the box they would go as typed", () => {
    const s = ev(stopped(reducer(working(), { type: "user_sent", text: "summarize it", click: true })), crashed);
    expect(s.returned).toEqual([]);
    expect(s.queued).toEqual([]);
    expect(s.clicks).toEqual([]);
  });

  it("keeps one the agent never got: to go again after a crash, to the box after a Stop", () => {
    const failed = reducer(send(working(), "and add tests"), { type: "send_held", text: "and add tests" });
    expect(failed.queued).toEqual(["and add tests"]);
    expect(failed.resend).toEqual(["and add tests"]);
    const after = reducer(stopped(send(working(), "and add tests")), { type: "send_held", text: "and add tests" });
    expect(after.queued).toEqual([]);
    expect(after.returned).toEqual([{ text: "and add tests", why: "stopped" }]);
  });

  it("sends nothing by itself once it is taken off the queue", () => {
    const s = reducer(ev(lost(), crashed), { type: "queue_set", items: ["later"] });
    expect(s.resend).toEqual([]);
  });

  it("isn't taken for being answered when the new claude says it has started", () => {
    const s = ev(reducer({ ...lost(), status: "idle" }, { type: "restarting" }), init);
    expect(unheard(s)).toEqual(["and add tests"]);
    expect(s.status).toBe("idle");
  });

  it("isn't sent again once claude has read it", () => {
    let s = ev(send(ev(working(), step("t1")), "and add tests"), stepDone("t1"));
    s = ev(s, crashed);
    expect(s.queued).toEqual([]);
    expect(rows(s)).toContain("you:and add tests");
  });

  it("is kept across a reload of the same conversation only", () => {
    const s = ev(ev(lost(), init), crashed);
    const same = reducer(s, { type: "history_loaded", sessionId: "s1", events: [] });
    expect(same.queued).toEqual(["and add tests", "later"]);
    expect(same.resend).toEqual(["and add tests"]);
    // Another conversation, or a chat that had none yet: not for it. The words go back to the box, a click's nowhere.
    const click = reducer(s, { type: "click_queued", text: "summarize it" });
    for (const [from, to] of [[click, "other"], [{ ...click, sessionId: null }, "s1"]] as const) {
      const moved = reducer(from, { type: "history_loaded", sessionId: to, events: [] });
      expect(moved.queued).toEqual([]);
      expect(moved.clicks).toEqual([]);
      expect(moved.resend).toEqual([]);
      expect(moved.returned).toEqual([{ text: "and add tests", why: "moved" }, { text: "later", why: "moved" }]);
    }
  });

  it("goes back to the box when the chat is cleared, with what waited: it wasn't for the new conversation", () => {
    const s = ev(send(working(), "and add tests"), { kind: "conversation_reset" });
    expect(s.returned).toEqual([{ text: "and add tests", why: "cleared" }]);
    expect(s.queued).toEqual([]);
    expect(reducer(s, { type: "returned_taken" }).returned).toEqual([]);
    // A crashed chat carried on fresh.
    const fresh = ev(reducer(ev(lost(), crashed), { type: "click_queued", text: "summarize it" }), { kind: "conversation_reset" });
    expect(fresh.queued).toEqual([]);
    expect(fresh.clicks).toEqual([]);
    expect(fresh.resend).toEqual([]);
    expect(fresh.returned).toEqual([{ text: "and add tests", why: "cleared" }, { text: "later", why: "cleared" }]);
  });

  it("goes back to the box when a phone sent pictures with it: the Mac never had them", () => {
    const s = ev(ev(working(), { kind: "user_text", text: "like this", sent_by: "phone-1", images: 1 }), crashed);
    expect(rows(s)).toEqual(["you:add retries", "agent:Looking"]);
    expect(s.returned).toEqual([{ text: "like this", why: "picture" }]);
    expect(s.queued).toEqual([]);
  });

  it("stays a click when it was one, or came from anything but a phone or this window", () => {
    const click = ev(reducer(working(), { type: "user_sent", text: "summarize it", click: true }), crashed);
    expect(click.clicks).toEqual(["summarize it"]);
    const other = ev(ev(working(), { kind: "user_text", text: "lantern says", sent_by: "desktop" }), crashed);
    expect(other.clicks).toEqual(["lantern says"]);
    const phone = ev(ev(working(), { kind: "user_text", text: "phone says", sent_by: "phone-abc" }), crashed);
    expect(phone.queued).toEqual(["phone says"]);
    expect(phone.clicks).toEqual([]);
  });

  it("is left as it is when it was Lantern's own note: the Mac keeps those", () => {
    const s = ev(reducer(working(), { type: "user_sent", text: "CI failed", auto: true }), crashed);
    expect(s.queued).toEqual([]);
    expect(rows(s)).toContain("you:CI failed (note)");
  });
});

describe("a message with a picture, sent while a turn runs", () => {
  const shot = { media_type: "image/png", data: "iVBORw0KGgo=" };
  const text = "like this [Image #1]";
  const crashed: UiEvent = { kind: "session_ended", code: 1, stderr_tail: "" };
  const withPicture = (s: State = working()) => reducer(s, { type: "user_sent", text, pictures: { 1: shot } });

  it("says how many it carries, and keeps them only until the agent has read it", () => {
    let s = withPicture(ev(working(), step("t1")));
    expect(s.items[s.items.length - 1]).toMatchObject({ type: "user", images: 1 });
    expect(s.pictures).toEqual({ 1: shot });
    s = ev(s, stepDone("t1"));
    expect(s.pictures).toEqual({});
  });

  it("keeps none of one that started a turn: nothing sends it again", () => {
    const s = reducer({ ...initialState, folder: "/p", status: "idle" }, { type: "user_sent", text, pictures: { 1: shot } });
    expect(s.items[s.items.length - 1]).toMatchObject({ type: "user", images: 1 });
    expect(s.pictures).toEqual({});
  });

  it("goes again, with its picture, after a crash", () => {
    const s = ev(withPicture(), crashed);
    expect(s.queued).toEqual([text]);
    expect(s.resend).toEqual([text]);
    expect(s.returned).toEqual([]);
    expect(s.pictures).toEqual({ 1: shot });
  });

  it("gives no other message its picture, even one a phone sent that names the same number", () => {
    const sent = ev(withPicture(), { kind: "user_text", text: "and [Image #1]", sent_by: "phone-1", images: 1 });
    const s = ev(sent, crashed);
    expect(s.queued).toEqual([text]);
    expect(s.returned).toEqual([{ text: "and (Image #1)", why: "picture" }]);
  });

  it("goes back to the box with its picture after a Stop", () => {
    const s = ev(ev(withPicture(), { kind: "turn_stopping" }), crashed);
    expect(s.returned).toEqual([{ text, why: "stopped" }]);
    expect(s.queued).toEqual([]);
    expect(s.pictures).toEqual({ 1: shot });
    expect(reducer(s, { type: "returned_taken" }).pictures).toEqual({});
  });

  it("keeps its picture when it never reached the agent", () => {
    const s = reducer(withPicture(), { type: "send_held", text });
    expect(s.queued).toEqual([text]);
    expect(s.pictures).toEqual({ 1: shot });
  });

  it("keeps it across a reload of the same conversation, and takes it to the box for another", () => {
    const s = ev(ev(withPicture(), init), crashed);
    expect(reducer(s, { type: "history_loaded", sessionId: "s1", events: [] }).pictures).toEqual({ 1: shot });
    const moved = reducer(s, { type: "history_loaded", sessionId: "other", events: [] });
    expect(moved.returned).toEqual([{ text, why: "moved" }]);
    expect(moved.pictures).toEqual({ 1: shot });
  });

  it("goes back to the box with its picture when the chat is cleared", () => {
    const s = ev(withPicture(), { kind: "conversation_reset" });
    expect(s.returned).toEqual([{ text, why: "cleared" }]);
    expect(s.pictures).toEqual({ 1: shot });
  });

  it("keeps the pictures of a queued message, until it leaves the queue", () => {
    let s = reducer(working(), { type: "queue_set", items: ["later", text], pictures: { 1: shot } });
    expect(s.pictures).toEqual({ 1: shot });
    s = reducer(s, { type: "queue_set", items: ["later"] });
    expect(s.pictures).toEqual({});
  });
});

describe("the pictures of a sent message are found by its id", () => {
  const idle: State = { ...initialState, folder: "/p", status: "idle" };
  const shot = { media_type: "image/png", data: "AAAA" };
  const record = "c9138a94-6e44-4ee3-86a0-3c7248384dae";
  const last = (s: State) => s.items[s.items.length - 1] as Extract<ChatItem, { type: "user" }>;

  it("kept on a message sent from this window", () => {
    const s = reducer(idle, { type: "user_sent", text: "see [Image #1]", pictures: { 1: shot }, record });
    expect(last(s).record).toBe(record);
  });

  it("kept on one from a phone or from the chat\x27s history", () => {
    const s = ev(idle, { kind: "user_text", text: "see [Image #1]", images: 1, record } as UiEvent);
    expect(last(s).record).toBe(record);
  });
});
