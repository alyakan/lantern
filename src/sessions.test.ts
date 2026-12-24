import { describe, expect, it } from "vitest";
import { initialState, reducer, type State } from "./store";
import { chatsReducer, chatTitle, displayTitles, initialChats, isBusy, queuesToSend, type Chats } from "./sessions";

const ready: State = { ...initialState, status: "idle", claudePath: "/bin/claude", mode: "auto", folder: "/p", contextWindow: 200_000 };

describe("chatsReducer", () => {
  it("keeps each progress checklist with the chat that created it", () => {
    let c = chatsReducer(initialChats(ready), { type: "add", slot: "s2" });
    const items = [{ content: "Work on chat one", active_form: "Working on chat one", status: "pending" }];
    c = chatsReducer(c, { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "todos", parent: null, items } } });
    expect(c.slots.s1.todos).toEqual(items);
    expect(c.slots.s2.todos).toEqual([]);
    c = chatsReducer(c, { type: "in", slot: "s2", action: { type: "ui_event", event: { kind: "todos", parent: null, items: [{ ...items[0], content: "Work on chat two" }] } } });
    expect(c.slots.s1.todos).toEqual(items);
    expect(c.slots.s2.todos[0].content).toBe("Work on chat two");
  });

  it("routes actions and events to their own chat, even in the background", () => {
    let c: Chats = initialChats(ready);
    c = chatsReducer(c, { type: "add", slot: "s2" });
    c = chatsReducer(c, { type: "activate", slot: "s2" });
    c = chatsReducer(c, { type: "in", slot: "s1", action: { type: "user_sent", text: "keep going" } });
    c = chatsReducer(c, { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "assistant_text", parent: null, block_id: "m:0", text: "on it" } } });
    expect(c.active).toBe("s2");
    expect(c.slots.s1.items.map((i) => i.type)).toEqual(["user", "assistant"]);
    expect(c.slots.s1.status).toBe("running");
    expect(c.slots.s2.items).toEqual([]);
  });

  it("gives a new chat the app-wide settings but nothing of the conversation", () => {
    let c = chatsReducer(initialChats({ ...ready, items: [{ type: "user", id: "u1", text: "hi" }], queued: ["x"] }), { type: "add", slot: "s2" });
    expect(c.slots.s2).toMatchObject({ claudePath: "/bin/claude", mode: "auto", contextWindow: null, status: "no_folder", items: [], queued: [], folder: null });
    // A result for a chat that has been closed is dropped.
    c = chatsReducer(c, { type: "in", slot: "gone", action: { type: "session_ready" } });
    expect(Object.keys(c.slots)).toEqual(["s1", "s2"]);
  });

  it("never removes the chat on screen", () => {
    let c = chatsReducer(initialChats(ready), { type: "add", slot: "s2" });
    expect(chatsReducer(c, { type: "remove", slot: "s1" })).toBe(c);
    c = chatsReducer(chatsReducer(c, { type: "activate", slot: "s2" }), { type: "remove", slot: "s1" });
    expect(Object.keys(c.slots)).toEqual(["s2"]);
    expect(chatsReducer(c, { type: "activate", slot: "nope" }).active).toBe("s2");
  });

  describe("close (from the sidebar)", () => {
    const three = () => {
      let c = chatsReducer(initialChats({ ...ready, folder: "/a" }), { type: "add", slot: "s2" });
      c = chatsReducer(c, { type: "in", slot: "s2", action: { type: "folder_opened", folder: "/b" } });
      c = chatsReducer(c, { type: "add", slot: "s3" });
      return chatsReducer(c, { type: "in", slot: "s3", action: { type: "folder_opened", folder: "/a" } });
    };

    it("closes chats that are not on screen, and leaves the one that is", () => {
      const c = chatsReducer(three(), { type: "close", slots: ["s2", "s3", "gone"], fresh: "s9" });
      expect(Object.keys(c.slots)).toEqual(["s1"]);
      expect(c.active).toBe("s1");
    });

    it("closes the chat on screen too: another chat of its project takes its place, else any other", () => {
      let c = chatsReducer(three(), { type: "close", slots: ["s1"], fresh: "s9" });
      expect(c.active).toBe("s3");
      expect(Object.keys(c.slots)).toEqual(["s2", "s3"]);
      c = chatsReducer(three(), { type: "close", slots: ["s1", "s3"], fresh: "s9" });
      expect(c.active).toBe("s2");
    });

    it("opens a new empty chat (the start screen) when none is left", () => {
      const c = chatsReducer(initialChats(ready), { type: "close", slots: ["s1"], fresh: "s9" });
      expect(Object.keys(c.slots)).toEqual(["s9"]);
      expect(c.active).toBe("s9");
      expect(c.slots.s9.folder).toBeNull();
    });

    it("does nothing for chats that aren't open", () => {
      const c = initialChats(ready);
      expect(chatsReducer(c, { type: "close", slots: ["nope"], fresh: "s9" })).toBe(c);
    });
  });
});

describe("queuesToSend", () => {
  it("sends a chat's queue, joined, when its turn ends normally, in the background too", () => {
    const slots = { s1: { ...ready, queued: ["add tests", "bump version"] }, s2: { ...ready, queued: ["x"] }, s3: { ...ready, queued: [] } };
    expect(queuesToSend({ s1: "running", s2: "idle", s3: "running" }, slots)).toEqual([{ slot: "s1", text: "add tests\n\nbump version", click: false, rest: [] }]);
  });

  it("never joins what Lantern wrote for a click to what the user typed", () => {
    const at = (queued: string[]) => queuesToSend({ s1: "running" }, { s1: { ...ready, queued, clicks: ["summarize it"] } })[0];
    expect(at(["add tests", "bump version", "summarize it", "and docs"])).toEqual({ slot: "s1", text: "add tests\n\nbump version", click: false, rest: ["summarize it", "and docs"] });
    expect(at(["summarize it", "and docs"])).toEqual({ slot: "s1", text: "summarize it", click: true, rest: ["and docs"] });
  });

  it("joins messages with pictures only as far as one message can carry them", () => {
    const pictures = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, { media_type: "image/png", data: "AAA" }]));
    const queued = ["a [Image #1] [Image #2]", "b [Image #3] [Image #4]", "c [Image #5]", "d"];
    const [due] = queuesToSend({ s1: "running" }, { s1: { ...ready, queued, pictures } });
    expect(due.text).toBe("a [Image #1] [Image #2]\n\nb [Image #3] [Image #4]");
    expect(due.rest).toEqual(["c [Image #5]", "d"]);
  });

  it("keeps the queue when claude ended unexpectedly or restarted", () => {
    expect(queuesToSend({ s1: "ended" }, { s1: { ...ready, queued: ["next"] } })).toEqual([]);
    expect(queuesToSend({ s1: "starting" }, { s1: { ...ready, queued: ["next"] } })).toEqual([]);
  });

  it("sends what claude never read as soon as the chat can take it again", () => {
    const next = { ...ready, queued: ["next"], resend: ["next"] };
    expect(queuesToSend({ s1: "starting" }, { s1: next })).toEqual([{ slot: "s1", text: "next", click: false, rest: [] }]);
    expect(queuesToSend({ s1: "idle" }, { s1: next })).toHaveLength(1);
    expect(queuesToSend({ s1: "starting" }, { s1: { ...next, status: "ended" } })).toEqual([]);
  });

  it("sends by itself only what claude never read; the rest goes when a turn ends", () => {
    const next = { ...ready, queued: ["unread", "held"], resend: ["unread"] };
    expect(queuesToSend({ s1: "starting" }, { s1: next })).toEqual([{ slot: "s1", text: "unread", click: false, rest: ["held"] }]);
    expect(queuesToSend({ s1: "running" }, { s1: next })).toEqual([{ slot: "s1", text: "unread\n\nheld", click: false, rest: [] }]);
    // Wherever it sits in the queue.
    expect(queuesToSend({ s1: "idle" }, { s1: { ...next, queued: ["held", "unread"] } })).toEqual([{ slot: "s1", text: "unread", click: false, rest: ["held"] }]);
  });

  it("sends a command alone, never joined to what was typed: /clear would take those words with it", () => {
    const due = (queued: string[]) => queuesToSend({ s1: "running" }, { s1: { ...ready, queued } });
    expect(due(["/clear", "fix y"])).toEqual([{ slot: "s1", text: "/clear", click: false, rest: ["fix y"] }]);
    expect(due(["fix y", "/clear"])).toEqual([{ slot: "s1", text: "fix y", click: false, rest: ["/clear"] }]);
    // A path is not a command.
    expect(due(["fix y", "/tmp/a.log is empty"])[0].text).toBe("fix y\n\n/tmp/a.log is empty");
  });

  it("holds a command while a message sent mid-turn is still unread: it is for after that one", () => {
    const due = (queued: string[], unheard: string[]) => queuesToSend({ s1: "running" }, { s1: { ...ready, queued, unheard } });
    expect(due(["/clear"], ["u2"])).toEqual([]);
    expect(due(["/context"], ["u2"])).toEqual([]);
    // Words go as ever, and leave the command behind them.
    expect(due(["fix y", "/clear"], ["u2"])).toEqual([{ slot: "s1", text: "fix y", click: false, rest: ["/clear"] }]);
    // Read, in the turn that took it up: that turn's end sends it.
    expect(due(["/clear"], [])).toEqual([{ slot: "s1", text: "/clear", click: false, rest: [] }]);
  });

  it("keeps the queue when a message or answer failed, since the turn didn't end normally", () => {
    const failed = reducer({ ...ready, status: "running", queued: ["next"] }, { type: "turn_failed", text: "broken pipe" });
    expect(queuesToSend({ s1: "running" }, { s1: failed })).toEqual([]);
  });
});

describe("isBusy / chatTitle", () => {
  it("counts running, queued and waiting-for-permission chats as busy", () => {
    expect(isBusy(ready)).toBe(false);
    expect(isBusy({ ...ready, status: "running" })).toBe(true);
    expect(isBusy({ ...ready, queued: ["next"] })).toBe(true);
    expect(isBusy({ ...ready, items: [{ type: "permission", id: "p", toolName: "Bash", input: {}, decision: null }] })).toBe(true);
    expect(isBusy({ ...ready, items: [{ type: "permission", id: "p", toolName: "Bash", input: {}, decision: "allowed" }] })).toBe(false);
  });

  it("names a chat by its first prompt", () => {
    expect(chatTitle(ready)).toBe("New chat");
    expect(chatTitle({ ...ready, items: [{ type: "user", id: "u1", text: "Fix the login\nredirect" }] })).toBe("Fix the login");
    // Once a title is made for its session, that's the name.
    const titled = { ...ready, sessionId: "abc", items: [{ type: "user" as const, id: "u1", text: "Fix the login redirect after the OAuth callback fails" }] };
    expect(chatTitle(titled, { abc: "Fix OAuth login redirect" })).toBe("Fix OAuth login redirect");
    expect(chatTitle(titled, { other: "Something else" })).toBe("Fix the login redirect after the OAuth callback fails");
  });
});

describe("displayTitles (a coordinator keeps its name)", () => {
  const coordinator = { ...ready, sessionId: "coord", coordinator: true, items: [{ type: "user" as const, id: "u1", text: "Review the org selector" }] };
  const plain = { ...ready, sessionId: "plain", items: [{ type: "user" as const, id: "u1", text: "Fix the login redirect" }] };
  const slots = { s1: coordinator, s2: plain };

  it("calls a coordinator \"Coordinator\" once a summary title exists for its session", () => {
    const titles = displayTitles(slots, { coord: "Org selector review status", plain: "Fix login redirect" }, {});
    expect(chatTitle(coordinator, titles)).toBe("Coordinator");
    // Any other chat is called by its summary, as before.
    expect(chatTitle(plain, titles)).toBe("Fix login redirect");
  });

  it("lets a name the user picked with Rename win, over the summary and over \"Coordinator\"", () => {
    const titles = displayTitles(slots, { coord: "Org selector review status" }, { coord: "Release captain", plain: "Mine" });
    expect(chatTitle(coordinator, titles)).toBe("Release captain");
    expect(chatTitle(plain, titles)).toBe("Mine");
  });

  it("keeps the name for a coordinator that is asleep, by what it was saved as", () => {
    const saved = { sessionId: "coord", folder: "/repo", title: "Coordinator", draft: "", active: false, orchestra: { role: "main" as const, coordinator: true } };
    const asleep = { ...ready, sessionId: "coord", status: "asleep" as const, asleepTitle: "Coordinator", asleepSaved: saved };
    const titles = displayTitles({ s1: asleep }, { coord: "Org selector review status" }, {});
    expect(chatTitle(asleep, titles)).toBe("Coordinator");
  });

  it("changes nothing for a project with no coordinator", () => {
    expect(displayTitles({ s2: plain }, { plain: "A" }, { x: "B" })).toEqual({ plain: "A", x: "B" });
  });
});

describe("a chat that begins with a picture", () => {
  const begins = (text: string, images?: number) => chatTitle({ ...initialState, items: [{ type: "user", id: "u1", text, ...(images ? { images } : {}) }] });

  it("is named by its words, never by [Image #1]", () => {
    expect(begins("what is this [Image #1]", 1)).toBe("what is this");
    expect(begins("[Image #1]", 1)).toBe("Picture");
    // Typed words that only look like one are the user\x27s own.
    expect(begins("what is [Image #1]")).toBe("what is [Image #1]");
  });
});
