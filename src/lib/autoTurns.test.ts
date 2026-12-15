import { describe, expect, it } from "vitest";
import { initialState, reducer, type State } from "../store";
import { wakesToSend, type Chats } from "../sessions";
import { inboxItems } from "./inbox";
import { openProjects } from "./sidebar";
import { AUTO_PAUSED, autoPausedLine } from "./autoTurns";

const idle = (over: Partial<State> = {}): State => ({ ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/work/lantern", ...over });
const ev = (s: State, event: Record<string, unknown>) => reducer(s, { type: "ui_event", event } as never);
const note = (n: number) => `[Lantern: thread "w${n}" finished its turn.]`;

describe("a chat paused after its cap of automatic turns", () => {
  it("opens again as the Mac kept it: paused, with the notes that waited, in order and none twice", () => {
    // A reload or a restart: the history comes back fresh, then what the Mac kept with the conversation.
    let s = reducer(idle({ wakes: [note(1)] }), { type: "history_loaded", sessionId: "c1", events: [{ kind: "user_text", text: "Coordinate it" }] });
    expect(s.wakes).toEqual([]);
    s = reducer({ ...s, status: "idle" }, { type: "waits_restored", paused: true, notes: [note(1), note(2)] });
    expect(s.autoPaused).toBe(true);
    expect(s.wakes).toEqual([note(1), note(2)]);
    expect(wakesToSend({ s1: s })).toEqual([]);
    // Not paused, with notes that never went (it was busy when the window went away): they go when it is idle.
    let fresh = reducer(idle(), { type: "history_loaded", sessionId: "c1", events: [] });
    fresh = reducer({ ...fresh, status: "idle" }, { type: "waits_restored", paused: false, notes: [note(2)] });
    expect(wakesToSend({ s1: fresh })).toEqual([{ slot: "s1", text: note(2) }]);
  });

  it("keeps a note that came between the Mac's answer and the window hearing it, after the ones the Mac kept", () => {
    let s = reducer(idle(), { type: "history_loaded", sessionId: "c1", events: [{ kind: "user_text", text: "Coordinate it" }] });
    // A thread finishes while open_session's answer is on its way: its note reaches the window first.
    s = ev(s, { kind: "agent_wake", text: note(3) });
    s = reducer({ ...s, status: "idle" }, { type: "waits_restored", paused: true, notes: [note(1), note(2)] });
    expect(s.wakes).toEqual([note(1), note(2), note(3)]);
    // One the window has already, alone or in a message put back, isn't there twice.
    const back = reducer(idle({ wakes: [`${note(1)}\n\n${note(2)}`] }), { type: "waits_restored", paused: false, notes: [note(1), note(2), note(4)] });
    expect(back.wakes).toEqual([note(4), `${note(1)}\n\n${note(2)}`]);
  });

  it("puts notes whose message failed back, as the Mac keeps them, to go once the chat runs again", () => {
    let s = idle({ items: [{ type: "user", id: "u1", text: "Coordinate it" }], wakes: [note(1)] });
    s = reducer(s, { type: "wakes_taken" });
    s = reducer(s, { type: "user_sent", text: note(1), auto: true });
    s = ev(s, { kind: "agent_wake", text: note(2) });
    s = reducer(reducer(s, { type: "turn_failed", text: "The agent stopped" }), { type: "notes_returned", text: note(1) });
    expect(s.wakes).toEqual([note(1), note(2)]);
    expect(wakesToSend({ s1: s }), "not again while it is down").toEqual([]);
    expect(wakesToSend({ s1: { ...s, status: "idle" } })).toEqual([{ slot: "s1", text: `${note(1)}\n\n${note(2)}` }]);
  });

  it("sends what waited only after a phone's message, in a turn of its own once that one ends", () => {
    let s = ev(ev(idle({ items: [{ type: "user", id: "u1", text: "Coordinate it" }] }), { kind: "auto_paused", paused: true }), { kind: "agent_wake", text: note(1) });
    // In the order the Mac sends them (lib::send_user_message): the phone's message, then that it isn't paused.
    s = ev(s, { kind: "user_text", text: "How is it going?", sent_by: "phone" });
    s = ev(s, { kind: "auto_paused", paused: false });
    expect(wakesToSend({ s1: s }), "not on top of the phone's turn").toEqual([]);
    s = ev(s, { kind: "turn_done", is_error: false, result: null, cost_usd: null, tokens: null, session_cost_usd: null, session_tokens: 0, duration_ms: null, auth_hint: false, denied: 0, context_window: null });
    expect(wakesToSend({ s1: s })).toEqual([{ slot: "s1", text: note(1) }]);
  });

  it("keeps its threads' notes, in order, while paused, and sends them all once when it counts again", () => {
    let s = ev(idle({ items: [{ type: "user", id: "u1", text: "Coordinate it" }] }), { kind: "auto_paused", paused: true });
    s = ev(ev(s, { kind: "agent_wake", text: note(1) }), { kind: "agent_wake", text: note(2) });
    expect(wakesToSend({ s1: s })).toEqual([]);
    expect(s.wakes).toEqual([note(1), note(2)]);
    s = ev(s, { kind: "auto_paused", paused: false });
    expect(wakesToSend({ s1: s })).toEqual([{ slot: "s1", text: `${note(1)}\n\n${note(2)}` }]);
    // Taken once: the next pass has nothing to send.
    s = reducer(s, { type: "wakes_taken" });
    expect(wakesToSend({ s1: s })).toEqual([]);
  });

  it("puts a note the Mac refused back in front of any that came after it, and takes back the message it showed", () => {
    let s = idle({ items: [{ type: "user", id: "u1", text: "Coordinate it" }], wakes: [] });
    s = reducer(s, { type: "wakes_taken" });
    s = reducer(s, { type: "user_sent", text: note(1), auto: true });
    s = ev(s, { kind: "agent_wake", text: note(2) });
    s = reducer(s, { type: "notes_refused", text: note(1) });
    expect(s.items.map((i) => i.id)).toEqual(["u1"]);
    expect(s.status).toBe("idle");
    expect(s.autoPaused).toBe(true);
    expect(s.wakes).toEqual([note(1), note(2)]);
  });

  it("says so plainly, with how many notes wait, and never the word held", () => {
    expect(AUTO_PAUSED).toBe("Paused after 30 turns on its own.");
    expect(autoPausedLine(0)).toBe("Paused after 30 turns on its own. Continue?");
    expect(autoPausedLine(1)).toBe("Paused after 30 turns on its own. A note from its threads waits. Continue?");
    expect(autoPausedLine(3)).toBe("Paused after 30 turns on its own. 3 notes from its threads wait. Continue?");
    for (const n of [0, 1, 3]) expect(autoPausedLine(n)).not.toMatch(/held/i);
  });

  it("is a row in the inbox, waiting on the user, until it counts again", () => {
    const paused = ev(idle({ items: [{ type: "user", id: "u1", text: "Coordinate it" }], wakes: [note(1)] }), { kind: "auto_paused", paused: true });
    const chats: Chats = { active: "s1", slots: { s1: paused }, agents: {} };
    const rows = inboxItems(chats, openProjects(chats, { titles: {}, drafts: {}, unread: {}, pinned: {} }), { unread: {}, describe: () => "" });
    expect(rows).toEqual([expect.objectContaining({ kind: "paused", slot: "s1", need: "Paused after 30 turns on its own. A note from its threads waits.", needsYou: true })]);
    const going = { ...chats, slots: { s1: ev(paused, { kind: "auto_paused", paused: false }) } };
    expect(inboxItems(going, openProjects(going, { titles: {}, drafts: {}, unread: {}, pinned: {} }), { unread: {}, describe: () => "" })).toEqual([]);
  });

  it("isn't brought back by a new conversation in the chat", () => {
    const s = ev(idle(), { kind: "auto_paused", paused: true });
    expect(reducer(s, { type: "folder_opened", folder: "/work/lantern" } as never).autoPaused).toBe(false);
  });
});
