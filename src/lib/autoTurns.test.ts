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
