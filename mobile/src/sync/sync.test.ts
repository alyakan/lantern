import type { Request } from "../protocol/generated/Request";
import { ANSWER_WAIT, LinkLost, UPLOAD_WAIT, type Pushed, type Session } from "../net/session";
import { FIRST_SEND_WAIT, LOST_SEND, NEW_CHAT_WAIT, RESTARTED, Sync, SUGGESTIONS_KEPT_MS } from "./sync";
import type { Held, OutboxStore } from "../outbox";

/** A session that records what it was asked and answers from a table. */
function fakeSession(epoch: number, answers: Partial<Record<Request["op"], unknown>> = {}, fail: Partial<Record<Request["op"], string>> = {}, features: string[] = []) {
  const asked: Request[] = [];
  /** How long each request said it would wait for its answer (undefined: the usual). */
  const waits: (number | undefined)[] = [];
  const session = {
    welcome: { type: "welcome", protocol: 1, app_version: "t", mac_name: "Mac", epoch, features },
    ask: async (r: Request, wait?: number) => {
      asked.push(r);
      waits.push(wait);
      if (fail[r.op]) throw new Error(fail[r.op]);
      return answers[r.op] ?? null;
    },
  } as unknown as Session;
  return { session, asked, waits };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

function rig() {
  const frames: (() => void)[] = [];
  const sync = new Sync({ schedule: (fn) => frames.push(fn), now: () => 100, newId: () => "m-1" });
  const renders: number[] = [];
  sync.subscribe(() => renders.push(1));
  const frame = () => frames.splice(0).forEach((f) => f());
  return { sync, renders, frame };
}

const delta = (seq: number, text: string): Pushed => ({ type: "event", slot: "a", seq, event: { kind: "text_delta", block_id: "b", text } });

describe("the phone's sync", () => {
  it("refreshes pending approvals after replay so already answered requests cannot be answered again", async () => {
    const { sync, frame } = rig();
    sync.onSession(fakeSession(7, { list_waiting: [] }).session);
    await settle();
    sync.onPushed({ type: "reset", slot: "a", seq: 20, page: 0, done: true, hidden: 0, events: [{ kind: "permission_requested", request_id: "old", tool_name: "Bash", input: {} }] });
    await settle();
    frame();
    expect(sync.getState().views.a.items[0]).toMatchObject({ kind: "prompt", state: "withdrawn" });
  });

  it("applies streamed pieces once a frame, not one render each", () => {
    const { sync, renders, frame } = rig();
    for (let i = 1; i <= 50; i++) sync.onPushed(delta(i, "x"));
    expect(renders).toHaveLength(0);
    frame();
    expect(renders).toHaveLength(1);
    expect(sync.getState().views.a.items[0]).toMatchObject({ text: "x".repeat(50) });
  });

  it("follows a chat from where it was when a connection comes back, in the Mac's epoch", async () => {
    const { sync, frame } = rig();
    const first = fakeSession(7);
    sync.onSession(first.session);
    sync.follow("a");
    await settle();
    expect(first.asked).toContainEqual({ op: "subscribe", slot: "a", after: 0, epoch: 7 });
    sync.onPushed(delta(12, "hi"));
    frame();
    const second = fakeSession(7);
    sync.onSession(second.session);
    await settle();
    expect(second.asked).toContainEqual({ op: "subscribe", slot: "a", after: 12, epoch: 7 });
  });

  it("lets go of the open chats while the app is in the back, so the Mac pushes about them, and follows them again from where they were", async () => {
    const { sync, frame } = rig();
    const s = fakeSession(7);
    sync.onSession(s.session);
    sync.follow("a");
    await settle();
    sync.onPushed(delta(12, "hi"));
    frame();
    sync.setAway(true);
    await settle();
    expect(s.asked).toContainEqual({ op: "unsubscribe", slot: "a" });
    // A connection that comes up while away follows nothing; one opened while away waits too.
    const away = fakeSession(7);
    sync.onSession(away.session);
    sync.follow("b");
    await settle();
    expect(away.asked.filter((r) => r.op === "subscribe")).toEqual([]);
    // Back in front: nothing until the link is known to work, then both, the first from where it was.
    sync.setAway(false);
    await settle();
    expect(away.asked.filter((r) => r.op === "subscribe")).toEqual([]);
    sync.onStillUp(away.session);
    await settle();
    expect(away.asked).toContainEqual({ op: "subscribe", slot: "a", after: 12, epoch: 7 });
    expect(away.asked).toContainEqual({ op: "subscribe", slot: "b", after: 0, epoch: 7 });
    // A link that was dialled again in the meantime is the new one's to follow: the old one's word is ignored.
    const before = away.asked.length;
    sync.onStillUp(s.session);
    await settle();
    expect(away.asked).toHaveLength(before);
  });

  it("keeps the last few closed chats' messages and lets older ones go, so a long session doesn't hold every chat", async () => {
    const { sync, frame } = rig();
    sync.onSession(fakeSession(7).session);
    const slots = ["a", "b", "c", "d", "e", "f"];
    for (const s of slots) {
      sync.follow(s);
      sync.onPushed({ type: "event", slot: s, seq: 1, event: { kind: "text_delta", block_id: "b", text: s } });
    }
    frame();
    for (const s of slots) sync.unfollow(s);
    frame();
    expect(Object.keys(sync.getState().views).sort()).toEqual(["c", "d", "e", "f"]);
    // One opened again asks from the start.
    const again = fakeSession(7);
    sync.onSession(again.session);
    sync.follow("a");
    await settle();
    expect(again.asked).toContainEqual({ op: "subscribe", slot: "a", after: 0, epoch: 7 });
  });

  it("sends a message that didn't go again under its own id, in its own place", async () => {
    const { sync, frame } = rig();
    const s = fakeSession(7, {}, { send: "Your Mac didn't answer in time." });
    sync.onSession(s.session);
    await sync.send("a", "ship it");
    frame();
    expect(sync.getState().views.a.items[0]).toMatchObject({ failed: "Your Mac didn't answer in time." });
    const ok = fakeSession(7);
    sync.onSession(ok.session);
    await sync.retry("a", "local-m-1");
    frame();
    expect(ok.asked).toContainEqual({ op: "send", slot: "a", text: "ship it", client_id: "m-1" });
    expect(sync.getState().views.a.items).toHaveLength(1);
    expect(sync.getState().views.a.items[0]).not.toHaveProperty("failed");
  });

  it("never lets go of a closed chat's message that didn't go", () => {
    const { sync, frame } = rig();
    sync.apply({ type: "sending", slot: "a", clientId: "m-1", text: "hi", at: 1 });
    sync.apply({ type: "send_failed", slot: "a", clientId: "m-1", error: "No" });
    sync.apply({ type: "forget", slot: "a" });
    frame();
    expect(sync.getState().views.a.items[0]).toMatchObject({ text: "hi", failed: "No" });
  });

  it("a chat whose pages stopped coming part way (the link dropped) is asked for from the start, not from the number its first page gave", async () => {
    const { sync, frame } = rig();
    sync.onSession(fakeSession(7).session);
    sync.follow("a");
    await settle();
    // The first of several pages: it carries the chat's latest number, and the rest are still to come.
    sync.onPushed({ type: "reset", slot: "a", seq: 900, page: 0, done: false, hidden: 0, events: [{ kind: "user_text", text: "first", at: 1, sent_by: "desktop" }] });
    frame();
    const again = fakeSession(7);
    sync.onSession(again.session);
    await settle();
    expect(again.asked).toContainEqual({ op: "subscribe", slot: "a", after: 0, epoch: 7 });
  });

  it("after the Mac restarted (another epoch) it follows from the start", async () => {
    const { sync, frame } = rig();
    sync.onSession(fakeSession(7).session);
    sync.follow("a");
    sync.onPushed(delta(40, "hi"));
    frame();
    const after = fakeSession(8);
    sync.onSession(after.session);
    await settle();
    expect(after.asked).toContainEqual({ op: "subscribe", slot: "a", after: 0, epoch: 8 });
  });

  it("shows a sent message at once, sends it with its id, and says why when it didn't go", async () => {
    const { sync, frame } = rig();
    const s = fakeSession(7, {}, { send: "That chat isn't open on your Mac." });
    sync.onSession(s.session);
    await sync.send("a", "ship it");
    expect(s.asked).toContainEqual({ op: "send", slot: "a", text: "ship it", client_id: "m-1" });
    frame();
    expect(sync.getState().views.a.items[0]).toMatchObject({ text: "ship it", failed: "That chat isn't open on your Mac." });
  });

  it("sends a message's photos only to a Mac that takes them, as the JPEGs they are, and shows them at once", async () => {
    const photo = (n: number) => ({ id: `i${n}`, uri: `file:///p${n}.jpg`, data: `DATA${n}`, mediaType: "image/jpeg" as const, width: 10, height: 10 });
    const { sync, frame } = rig();
    const takes = fakeSession(7, {}, {}, ["images"]);
    sync.onSession(takes.session);
    await sync.send("a", "what is this?", [photo(1), photo(2)]);
    expect(takes.asked).toContainEqual({ op: "send", slot: "a", text: "what is this?", client_id: "m-1", images: [{ media_type: "image/jpeg", data: "DATA1" }, { media_type: "image/jpeg", data: "DATA2" }] });
    frame();
    expect(sync.getState().views.a.items[0]).toMatchObject({ images: 2, thumbs: ["file:///p1.jpg", "file:///p2.jpg"], sending: true });
    // A message with none says nothing of them, so an older Mac reads it as it always did.
    await sync.send("a", "no photos");
    expect(takes.asked.at(-1)).toEqual({ op: "send", slot: "a", text: "no photos", client_id: "m-1" });
  });

  it("gives a send with photos long to be answered, since they are megabytes to get across, and words the usual wait", async () => {
    const { sync } = rig();
    const takes = fakeSession(7, {}, {}, ["images"]);
    sync.onSession(takes.session);
    const sends = () => takes.asked.flatMap((r, i) => (r.op === "send" ? [takes.waits[i]] : []));
    await sync.send("a", "words");
    await sync.send("a", "look", [{ id: "i1", uri: "file:///p1.jpg", data: "DATA1", mediaType: "image/jpeg", width: 10, height: 10 }]);
    expect(sends()).toEqual([undefined, UPLOAD_WAIT]);
    expect(UPLOAD_WAIT).toBeGreaterThan(ANSWER_WAIT * 4);
  });

  it("doesn't send photos to a Mac that can't take them: it says so instead of sending the words alone", async () => {
    const { sync, frame } = rig();
    const old = fakeSession(7);
    sync.onSession(old.session);
    await sync.send("a", "what is this?", [{ id: "i1", uri: "file:///p1.jpg", data: "DATA1", mediaType: "image/jpeg", width: 10, height: 10 }]);
    expect(old.asked.filter((r) => r.op === "send")).toEqual([]);
    frame();
    expect(sync.getState().views.a.items[0]).toMatchObject({ failed: expect.stringMatching(/can't take photos/) });
  });

  it("tells its card controller as a message goes out to a Mac that keeps cards, with the chat's project, and whether it was taken", async () => {
    const chats = [{ slot: "a", title: null, project: "lantern", status: "idle" as const, last_seq: 1, active_at: 1, permissions: null, preset: null, project_color: null, workflow: null }];
    const { sync, frame } = rig();
    const told: string[] = [];
    sync.onSending = (id, slot, project) => void told.push(`sending ${id} ${slot} ${project}`);
    sync.onSent = (id) => void told.push(`sent ${id}`);
    sync.onFailed = (id) => void told.push(`failed ${id}`);
    sync.onPushed({ type: "chats", chats });
    frame();
    // A Mac that doesn't keep cards: nothing to start.
    sync.onSession(fakeSession(7).session);
    await sync.send("a", "hi");
    expect(told).toEqual([]);
    // One that does: told as the message goes (before the Mac answers), then that it was taken.
    const keeps = fakeSession(7, {}, {}, ["liveactivity"]);
    sync.onSession(keeps.session);
    const sending = sync.send("a", "hi");
    expect(told).toEqual(["sending m-1 a lantern"]);
    await sending;
    expect(told).toEqual(["sending m-1 a lantern", "sent m-1"]);
    await sync.send("unlisted", "hi");
    expect(told.at(-2)).toBe("sending m-1 unlisted null");
    // A message the Mac didn't take: the card started for it is given back.
    told.length = 0;
    sync.onSession(fakeSession(7, {}, { send: "That chat isn't open on your Mac." }, ["liveactivity"]).session);
    await sync.send("a", "hi");
    expect(told).toEqual(["sending m-1 a lantern", "failed m-1"]);
    // A message that never went (photos to a Mac that can't take them) starts no card.
    told.length = 0;
    sync.onSession(fakeSession(7, {}, {}, ["liveactivity"]).session);
    await sync.send("a", "look", [{ id: "i1", uri: "file:///p.jpg", data: "D", mediaType: "image/jpeg", width: 1, height: 1 }]);
    expect(told).toEqual([]);
  });

  it("says what card it shows only to a Mac that keeps them, and clears it with no card", async () => {
    const { sync } = rig();
    const old = fakeSession(7);
    sync.onSession(old.session);
    await sync.liveActivity({ card: { slot: "a", token: "ab".repeat(32), project: "p", since: 1 } });
    expect(old.asked.filter((r) => r.op === "live_activity")).toEqual([]);
    const keeps = fakeSession(7, {}, {}, ["liveactivity"]);
    sync.onSession(keeps.session);
    await sync.liveActivity({ card: { slot: "a", token: "ab".repeat(32), project: "p", since: 1 } });
    await sync.liveActivity({ card: null });
    expect(keeps.asked.filter((r) => r.op === "live_activity")).toEqual([{ op: "live_activity", card: { slot: "a", token: "ab".repeat(32), project: "p", since: 1 } }, { op: "live_activity" }]);
  });

  it("says when a connection came up", () => {
    const { sync } = rig();
    let up = 0;
    sync.onConnected = () => void up++;
    sync.onSession(fakeSession(7).session);
    sync.onSession(fakeSession(7).session);
    expect(up).toBe(2);
  });

  it("refreshes what waits on you when the chat list moves on, and after answering", async () => {
    const { sync, frame } = rig();
    const waiting = [{ slot: "a", chat_title: null, request_id: "p1", tool_name: "Bash", input: {}, at: 1 }];
    const s = fakeSession(7, { list_waiting: waiting });
    sync.onSession(s.session);
    await settle();
    frame();
    expect(sync.getState().waiting).toEqual(waiting);
    const before = s.asked.filter((r) => r.op === "list_waiting").length;
    sync.onPushed({ type: "chats", chats: [{ slot: "a", title: null, project: null, status: "needs_you", last_seq: 1, active_at: 1, permissions: null, preset: null, project_color: null, workflow: null }] });
    await sync.answer("a", "p1", true, { "Which?": "Dark" });
    await settle();
    expect(s.asked).toContainEqual({ op: "answer", slot: "a", request_id: "p1", allow: true, message: null, answers: { "Which?": "Dark" } });
    expect(s.asked.filter((r) => r.op === "list_waiting").length).toBe(before + 2);
  });

  it("knows what waits on you once the Mac has answered, and still when it couldn't answer (not waiting for ever)", async () => {
    const answered = rig();
    answered.sync.onSession(fakeSession(7, { list_waiting: [] }).session);
    await settle();
    answered.frame();
    expect(answered.sync.getState().waitingLoaded).toBe(true);

    const failed = rig();
    failed.sync.onSession(fakeSession(7, {}, { list_waiting: "The Mac is busy." }).session);
    await settle();
    failed.frame();
    expect(failed.sync.getState().waitingLoaded).toBe(true);
    expect(failed.sync.getState().waiting).toEqual([]);
  });

  it("does not claim to know it while there is no connection to ask", async () => {
    const { sync, frame } = rig();
    await sync.refreshWaiting();
    frame();
    expect(sync.getState().waitingLoaded).toBe(false);
  });

  it("keeps what a question was answered with, once the Mac has taken it, joined for a multi-select", async () => {
    const { sync, frame } = rig();
    const s = fakeSession(7);
    sync.onSession(s.session);
    await settle();
    sync.onPushed({ type: "event", slot: "a", seq: 1, event: { kind: "permission_requested", request_id: "q1", tool_name: "AskUserQuestion", input: {} } });
    frame();
    await sync.answer("a", "q1", true, { "Which channel?": "Stable", "Which tests?": "Unit, Integration" });
    frame();
    expect(sync.getState().views.a.items[0]).toMatchObject({ kind: "prompt", answer: "Stable, Unit, Integration" });
  });

  it("doesn't keep an answer the Mac refused as something answered with", async () => {
    const { sync, frame } = rig();
    const s = fakeSession(7, {}, { answer: "That was answered already." });
    sync.onSession(s.session);
    await settle();
    sync.onPushed({ type: "event", slot: "a", seq: 1, event: { kind: "permission_requested", request_id: "q1", tool_name: "AskUserQuestion", input: {} } });
    frame();
    await expect(sync.answer("a", "q1", true, { "Which?": "Dark" })).rejects.toThrow("answered already");
    frame();
    expect(sync.getState().views.a.items[0]).not.toHaveProperty("answer");
  });

  it("doesn't call a declined question answered with anything", async () => {
    const { sync, frame } = rig();
    sync.onSession(fakeSession(7).session);
    await settle();
    sync.onPushed({ type: "event", slot: "a", seq: 1, event: { kind: "permission_requested", request_id: "q1", tool_name: "AskUserQuestion", input: {} } });
    frame();
    await sync.answer("a", "q1", false, { "Which?": "Dark" });
    frame();
    expect(sync.getState().views.a.items[0]).not.toHaveProperty("answer");
  });

  describe("what Claude suggests", () => {
    const suggestions = { items: [{ id: "s1", title: "Write the notes", why: "It is cut.", message: "Write the release notes.", target: { kind: "continue", slot: "a" } }], generated_at: 1 };
    const connected = async (t: { now: number }, answers = {}, fail = {}) => {
      const sync = new Sync({ schedule: (fn) => fn(), now: () => t.now });
      const s = fakeSession(7, answers, fail);
      sync.onSession(s.session);
      await settle();
      return { sync, asked: () => s.asked.filter((r) => r.op === "suggest") };
    };

    it("is asked of the Mac once and kept for a few minutes, and a refresh asks again", async () => {
      const t = { now: 1_000 };
      const { sync, asked } = await connected(t, { suggest: suggestions });
      expect(await sync.suggest()).toEqual(suggestions);
      await sync.suggest();
      expect(asked()).toEqual([{ op: "suggest", refresh: false }]);
      t.now += SUGGESTIONS_KEPT_MS - 1;
      await sync.suggest();
      expect(asked()).toHaveLength(1);
      t.now += 1;
      await sync.suggest();
      expect(asked()).toHaveLength(2);
      await sync.suggest(true);
      expect(asked()[2]).toEqual({ op: "suggest", refresh: true });
    });

    it("says why when the Mac couldn't make them, and doesn't keep that", async () => {
      const t = { now: 1_000 };
      const { sync, asked } = await connected(t, {}, { suggest: "Claude didn't answer in time." });
      await expect(sync.suggest()).rejects.toThrow("Claude didn't answer in time.");
      await expect(sync.suggest()).rejects.toThrow("Claude didn't answer in time.");
      expect(asked()).toHaveLength(2);
    });

    it("doesn't take or keep an answer that isn't a list of suggestions", async () => {
      const t = { now: 1_000 };
      for (const bad of [null, {}, { items: "none" }, "text"]) {
        const { sync, asked } = await connected(t, { suggest: bad });
        await expect(sync.suggest()).rejects.toThrow("didn't come through");
        await expect(sync.suggest()).rejects.toThrow("didn't come through");
        expect(asked()).toHaveLength(2);
      }
    });

    it("can't be asked while not connected", async () => {
      const sync = new Sync({ schedule: (fn) => fn() });
      await expect(sync.suggest()).rejects.toThrow("Not connected");
    });
  });

  describe("cruise", () => {
    const drafts = { items: [{ id: "c1", title: "Re-run", why: "It failed.", message: "Re-run the tests.", target: { kind: "continue", slot: "a" } }], generated_at: 1 };
    const connected = async (t: { now: number }, answers = {}, fail = {}) => {
      const sync = new Sync({ schedule: (fn) => fn(), now: () => t.now });
      const s = fakeSession(7, answers, fail, ["cruise"]);
      sync.onSession(s.session);
      await settle();
      return { sync, asked: () => s.asked.filter((r) => r.op === "cruise") };
    };

    it("asks the Mac every time, and says whether it was a refresh: only the Mac knows whether the chat moved on", async () => {
      const t = { now: 1_000 };
      const { sync, asked } = await connected(t, { cruise: drafts });
      expect(await sync.cruise("a")).toEqual(drafts);
      await sync.cruise("a");
      await sync.cruise("a", true);
      await sync.cruise("b");
      expect(asked()).toEqual([
        { op: "cruise", slot: "a", refresh: false },
        { op: "cruise", slot: "a", refresh: false },
        { op: "cruise", slot: "a", refresh: true },
        { op: "cruise", slot: "b", refresh: false },
      ]);
    });

    it("doesn't take an answer that isn't a list of drafts", async () => {
      const t = { now: 1_000 };
      const { sync } = await connected(t, { cruise: { items: "none" } });
      await expect(sync.cruise("a")).rejects.toThrow("didn't come through");
    });
  });

  it("loads earlier turns when there are some, and says so when not connected", async () => {
    const { sync, frame } = rig();
    await expect(sync.wake("a")).rejects.toThrow("Not connected");
    const s = fakeSession(7, { earlier: { events: [{ kind: "user_text", text: "first", at: 1, sent_by: null }], hidden: 0 } });
    sync.onSession(s.session);
    sync.onPushed({ type: "reset", slot: "a", seq: 3, page: 0, done: true, hidden: 2, events: [] });
    frame();
    await sync.loadEarlier("a");
    frame();
    expect(s.asked).toContainEqual({ op: "earlier", slot: "a", hidden: 2 });
    expect(sync.getState().views.a.items[0]).toMatchObject({ text: "first" });
    expect(sync.getState().views.a.hidden).toBe(0);
  });
});

describe("what a phone may choose for a chat", () => {
  it("asks a Mac that has Controls, and checks and keeps only what it makes sense of", async () => {
    const { sync } = rig();
    const { session, asked } = fakeSession(1, { controls: { allow_auto: true, presets: [{ id: "a", name: "A", summary: "x" }, { id: 5, name: "bad" }, { id: "b", name: "B" }] } }, {}, ["controls"]);
    sync.onSession(session);
    expect(sync.hasControls).toBe(true);
    // (A Mac that says nothing of providers is only Claude Code: none.)
    expect(await sync.controls()).toEqual({ allow_auto: true, presets: [{ id: "a", name: "A", summary: "x" }, { id: "b", name: "B", summary: "" }], providers: [], models: [] });
    expect(asked).toContainEqual({ op: "controls" });
  });

  it("keeps the providers a Mac lists that are well formed, and nothing else", async () => {
    const { sync } = rig();
    const listed = [
      { id: "claude", name: "Claude", auto: true, presets: true },
      { id: "gateway:ollama", name: "Ollama", auto: false, presets: false },
      { id: "", name: "No id", auto: true, presets: true },
      { id: "x", name: "", auto: true, presets: true },
      { id: 7, name: "Number", auto: true, presets: true },
      null,
      { id: "odd", name: "Odd", auto: "yes", presets: 1 },
    ];
    sync.onSession(fakeSession(1, { controls: { allow_auto: false, presets: [], providers: listed } }, {}, ["controls"]).session);
    // What isn't exactly true counts as not having it: a phone never offers more than the Mac said.
    expect((await sync.controls())?.providers).toEqual([
      { id: "claude", name: "Claude", auto: true, presets: true },
      { id: "gateway:ollama", name: "Ollama", auto: false, presets: false },
      { id: "odd", name: "Odd", auto: false, presets: false },
    ]);
  });

  it("reads a providers field that isn't a list as none, without refusing the rest", async () => {
    const { sync } = rig();
    sync.onSession(fakeSession(1, { controls: { allow_auto: true, presets: [], providers: "claude" } }, {}, ["controls"]).session);
    expect(await sync.controls()).toEqual({ allow_auto: true, presets: [], providers: [], models: [] });
  });

  it("keeps each provider's models that are well formed, and nothing else", async () => {
    const { sync } = rig();
    const models = [
      { provider: "claude", models: [{ value: "opus", name: "Opus 5.5", effort_levels: ["low", 3, "max"] }, { value: "", name: "x", effort_levels: [] }, { value: "haiku", effort_levels: "high" }, null] },
      { provider: "", models: [] },
      { provider: "codex", models: "gpt" },
      null,
    ];
    sync.onSession(fakeSession(1, { controls: { allow_auto: true, presets: [], models } }, {}, ["controls"]).session);
    expect((await sync.controls())?.models).toEqual([{ provider: "claude", models: [{ value: "opus", name: "Opus 5.5", effort_levels: ["low", "max"] }, { value: "haiku", name: "haiku", effort_levels: [] }] }]);
  });

  it("keeps the Claude accounts a Mac lists that are well formed, each once, and leaves the field out when there are none", async () => {
    const { sync } = rig();
    const accounts = [{ id: "work", name: "Work" }, { id: "work", name: "Again" }, { id: "", name: "No id" }, { id: "x", name: "" }, { id: 4, name: "Number" }, null];
    sync.onSession(fakeSession(1, { controls: { allow_auto: true, presets: [], accounts } }, {}, ["controls"]).session);
    expect((await sync.controls())?.accounts).toEqual([{ id: "work", name: "Work" }]);
    const none = rig().sync;
    none.onSession(fakeSession(1, { controls: { allow_auto: true, presets: [], accounts: "work" } }, {}, ["controls"]).session);
    expect("accounts" in ((await none.controls()) as object)).toBe(false);
  });

  it("sends a new chat's account and moves a chat between accounts, only to a Mac that lists them", async () => {
    const { sync } = rig();
    const { session, asked } = fakeSession(1, { new_chat: { slot: "s9" } }, {}, ["controls", "accounts"]);
    sync.onSession(session);
    sync.startChat({ id: "start-1", project: "/p", projectName: "p", text: "hi", choice: { account: "work" } });
    sync.startChat({ id: "start-2", project: "/p", projectName: "p", text: "hi" });
    await settle();
    await sync.setAccount("a", "work");
    await sync.setAccount("a", null);
    expect(asked.filter((r) => r.op !== "list_waiting")).toEqual([
      { op: "new_chat", project: "/p", text: "hi", permissions: null, preset: null, workflow: null, account: "work" },
      // No account chosen: the field isn't there at all.
      { op: "new_chat", project: "/p", text: "hi", permissions: null, preset: null, workflow: null },
      { op: "set_account", slot: "a", account: "work" },
      { op: "set_account", slot: "a", account: null },
    ]);
    // An older Mac ends the connection at a request it doesn't know: nothing is sent.
    const old = rig().sync;
    const oldSession = fakeSession(1, { new_chat: { slot: "s9" } }, {}, ["controls"]);
    old.onSession(oldSession.session);
    old.startChat({ id: "start-1", project: "/p", projectName: "p", text: "hi", choice: { account: "work" } });
    await settle();
    old.flush();
    expect(old.getState().starts[0].problem).toContain("Update Lantern");
    await expect(old.setAccount("a", "work")).rejects.toThrow("Update Lantern");
    expect(oldSession.asked.some((r) => r.op === "set_account" || r.op === "new_chat")).toBe(false);
  });

  it("never asks a Mac that can't say: it would end the connection at a request it doesn't know", async () => {
    const { sync } = rig();
    const { session, asked } = fakeSession(1);
    sync.onSession(session);
    expect(sync.hasControls).toBe(false);
    expect(await sync.controls()).toBeNull();
    expect(asked.some((r) => r.op === "controls")).toBe(false);
  });

  it("refuses an answer that isn't what it asked for", async () => {
    const { sync } = rig();
    sync.onSession(fakeSession(1, { controls: { allow_auto: "yes", presets: [] } }, {}, ["controls"]).session);
    await expect(sync.controls()).rejects.toThrow("didn't come through");
  });

  it("sends the mode or preset it is asked to switch to, and a new chat's choice", async () => {
    const { sync } = rig();
    const { session, asked } = fakeSession(1, { new_chat: { slot: "s9" } }, {}, ["controls"]);
    sync.onSession(session);
    await sync.setPermissions("a", "auto");
    await sync.setPreset("a", "max");
    sync.startChat({ id: "start-1", project: "/p", projectName: "p", text: "hi", choice: { permissions: "auto", preset: "max" } });
    sync.startChat({ id: "start-2", project: "/p", projectName: "p", text: "hi" });
    sync.startChat({ id: "start-3", project: "/p", projectName: "p", text: "hi", choice: { permissions: "ask", provider: "gateway:ollama" } });
    await settle();
    expect(asked.filter((r) => r.op !== "list_waiting")).toEqual([
      { op: "set_permissions", slot: "a", permissions: "auto" },
      { op: "set_preset", slot: "a", preset: "max" },
      { op: "new_chat", project: "/p", text: "hi", permissions: "auto", preset: "max", workflow: null },
      // No provider chosen: the field isn't there at all, so a Mac that doesn't know it is never sent it.
      { op: "new_chat", project: "/p", text: "hi", permissions: null, preset: null, workflow: null },
      { op: "new_chat", project: "/p", text: "hi", permissions: "ask", preset: null, workflow: null, provider: "gateway:ollama" },
    ]);
    expect("provider" in (asked.filter((r) => r.op === "new_chat")[1] as object)).toBe(false);
  });

  describe("a chat started from the phone", () => {
    const photo = { id: "p1", uri: "file:///a.jpg", mediaType: "image/jpeg" as const, data: "/9j/", width: 10, height: 10 };
    const listed = (slot: string): Pushed => ({ type: "chats", chats: [{ slot, title: null, project: "web", status: "idle", last_seq: 0, active_at: 1, permissions: null, preset: null, project_color: null, workflow: null }] });
    /** A session whose answers to `send` wait until let go, one by one, in the order they were asked. */
    const gatedSession = (features: string[], newChat: () => Promise<unknown> = async () => ({ slot: "s9" })) => {
      const asked: Request[] = [];
      const waits: (number | undefined)[] = [];
      const gates: (() => void)[] = [];
      const session = {
        welcome: { type: "welcome", protocol: 1, app_version: "t", mac_name: "Mac", epoch: 1, features },
        ask: (r: Request, wait?: number) => {
          asked.push(r);
          waits.push(wait);
          if (r.op === "new_chat") return newChat();
          if (r.op === "send") return new Promise<null>((res) => gates.push(() => res(null)));
          return Promise.resolve(null);
        },
      } as unknown as Session;
      return { session, asked, waits, letGo: () => gates.shift()?.() };
    };

    it("is asked of the Mac by its id with no message, then its first message goes into the chat with its photos, given time for the agent to start", async () => {
      const { sync } = rig();
      const { session, asked, waits } = fakeSession(1, { new_chat: { slot: "s9" } }, {}, ["newchatstart", "images"]);
      sync.onSession(session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "Fix the footer", images: [photo] });
      sync.flush();
      // It shows at once, starting, before the Mac has answered.
      expect(sync.getState().starts).toEqual([expect.objectContaining({ id: "start-1", slot: null, problem: null, text: "Fix the footer", thumbs: ["file:///a.jpg"] })]);
      await settle();
      sync.flush();
      const mine = asked.filter((r) => r.op === "new_chat" || r.op === "send");
      expect(mine).toEqual([
        { op: "new_chat", project: "/p", text: "", permissions: null, preset: null, workflow: null, start_id: "start-1" },
        { op: "send", slot: "s9", text: "Fix the footer", client_id: "m-1", images: [{ media_type: "image/jpeg", data: "/9j/" }] },
      ]);
      expect(waits.filter((_, i) => asked[i].op === "new_chat" || asked[i].op === "send")).toEqual([NEW_CHAT_WAIT, FIRST_SEND_WAIT]);
      // Made: it is that chat now, its message in it as any message is.
      expect(sync.getState().starts[0].slot).toBe("s9");
      expect(sync.getState().views.s9.items).toEqual([expect.objectContaining({ id: "local-m-1", text: "Fix the footer", thumbs: ["file:///a.jpg"] })]);
      // Once the Mac lists the chat, the chat's own row takes the start's place.
      sync.apply({ type: "pushed", msg: listed("s9") });
      sync.flush();
      expect(sync.getState().starts).toEqual([]);
    });

    it("isn't lost when the Mac doesn't make it: it stays with why, and Try again asks by the same id, so a chat made after all is the one opened", async () => {
      const { sync } = rig();
      const fail: Partial<Record<Request["op"], string>> = { new_chat: "Not connected to your Mac." };
      const { session, asked } = fakeSession(1, { new_chat: { slot: "s9" } }, fail, ["newchatstart"]);
      sync.onSession(session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "hi" });
      await settle();
      sync.flush();
      expect(sync.getState().starts).toEqual([expect.objectContaining({ id: "start-1", slot: null, problem: "Not connected to your Mac." })]);
      delete fail.new_chat;
      sync.retryStart("start-1");
      sync.flush();
      expect(sync.getState().starts[0].problem).toBeNull();
      await settle();
      sync.flush();
      const starts = asked.filter((r) => r.op === "new_chat");
      expect(starts).toHaveLength(2);
      expect(starts.every((r) => r.op === "new_chat" && r.start_id === "start-1")).toBe(true);
      expect(sync.getState().starts[0].slot).toBe("s9");
      expect(asked.filter((r) => r.op === "send")).toEqual([{ op: "send", slot: "s9", text: "hi", client_id: "m-1" }]);
    });

    it("sends what was written on its page after the first message, in order, and a message from the chat waits for the first too", async () => {
      let made!: (v: unknown) => void;
      const { sync } = rig();
      let n = 0;
      (sync as unknown as { newId: () => string }).newId = () => `m-${++n}`;
      const { session, asked, letGo } = gatedSession(["newchatstart"], () => new Promise((r) => (made = r)));
      sync.onSession(session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "one" });
      sync.queueStart("start-1", "two");
      sync.flush();
      expect(sync.getState().starts[0].queued).toEqual(["two"]);
      made({ slot: "s9" });
      await settle();
      sync.flush();
      // Both show in the chat, in order; only the first has gone to the Mac.
      expect(sync.getState().views.s9.items.map((it) => it.kind === "user" && it.text)).toEqual(["one", "two"]);
      void sync.send("s9", "three");
      await settle();
      sync.flush();
      const sent = () => asked.filter((r) => r.op === "send").map((r) => r.op === "send" && r.text);
      expect(sent()).toEqual(["one"]);
      expect(sync.getState().views.s9.items.map((it) => it.kind === "user" && it.text)).toEqual(["one", "two", "three"]);
      letGo();
      await settle();
      expect(sent()).toEqual(["one", "two"]);
      letGo();
      await settle();
      expect(sent()).toEqual(["one", "two", "three"]);
    });

    it("holds back what was written after a first message that didn't go, saying why, instead of sending it without it", async () => {
      const { sync } = rig();
      let n = 0;
      (sync as unknown as { newId: () => string }).newId = () => `m-${++n}`;
      const fail: Partial<Record<Request["op"], string>> = { send: "The chat's agent didn't start on your Mac." };
      const { session, asked } = fakeSession(1, { new_chat: { slot: "s9" } }, fail, ["newchatstart"]);
      sync.onSession(session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "one" });
      sync.queueStart("start-1", "two");
      await settle();
      sync.flush();
      expect(asked.filter((r) => r.op === "send").map((r) => r.op === "send" && r.text)).toEqual(["one"]);
      expect(sync.getState().views.s9.items).toEqual([expect.objectContaining({ text: "one", failed: "The chat's agent didn't start on your Mac." }), expect.objectContaining({ text: "two", failed: "Not sent: the message before it didn't go." })]);
    });

    it("says in the chat when its first message didn't go, and Try again sends it again under the same id, photos and all", async () => {
      const { sync } = rig();
      const fail: Partial<Record<Request["op"], string>> = { send: "The chat's agent didn't start on your Mac." };
      const { session, asked } = fakeSession(1, { new_chat: { slot: "s9" } }, fail, ["newchatstart", "images"]);
      sync.onSession(session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "look", images: [photo] });
      await settle();
      sync.flush();
      expect(sync.getState().views.s9.items).toEqual([expect.objectContaining({ id: "local-m-1", failed: "The chat's agent didn't start on your Mac." })]);
      delete fail.send;
      await sync.retry("s9", "local-m-1");
      const sends = asked.filter((r) => r.op === "send");
      expect(sends).toHaveLength(2);
      expect(sends[1]).toEqual({ op: "send", slot: "s9", text: "look", client_id: "m-1", images: [{ media_type: "image/jpeg", data: "/9j/" }] });
    });

    /** A session whose `op` requests are lost with the link (the phone went into a pocket, or changed networks). */
    const droppingSession = (features: string[], op: Request["op"]) => {
      const asked: Request[] = [];
      const session = {
        welcome: { type: "welcome", protocol: 1, app_version: "t", mac_name: "Mac", epoch: 1, features },
        ask: async (r: Request) => {
          asked.push(r);
          if (r.op === op) throw new LinkLost("The connection to your Mac closed.");
          return r.op === "new_chat" ? { slot: "s9" } : null;
        },
      } as unknown as Session;
      return { session, asked };
    };

    it("goes on by itself over the next connection when its ask was lost with the link, by the same id, so it is never made twice", async () => {
      const { sync } = rig();
      const first = droppingSession(["newchatstart"], "new_chat");
      sync.onSession(first.session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "hi" });
      await settle();
      sync.flush();
      expect(sync.getState().starts[0]).toEqual(expect.objectContaining({ slot: null, problem: "The connection to your Mac closed." }));
      // Back: nothing to tap. The Mac made it (or is making it) for that id, and answers with that chat.
      const { session, asked } = fakeSession(1, { new_chat: { slot: "s9" } }, {}, ["newchatstart"]);
      sync.onSession(session);
      await settle();
      sync.flush();
      expect(asked.filter((r) => r.op === "new_chat")).toEqual([expect.objectContaining({ start_id: "start-1" })]);
      expect(sync.getState().starts[0].slot).toBe("s9");
      expect(asked.filter((r) => r.op === "send")).toEqual([{ op: "send", slot: "s9", text: "hi", client_id: "m-1" }]);
    });

    it("sends again by itself a first message lost with the link, and what was written after it, once a Mac that keeps a line of messages is back", async () => {
      const { sync } = rig();
      let n = 0;
      (sync as unknown as { newId: () => string }).newId = () => `m-${++n}`;
      const first = droppingSession(["newchatstart", "sendline"], "send");
      sync.onSession(first.session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "one" });
      sync.queueStart("start-1", "two");
      await settle();
      sync.flush();
      // Said for what it is, not as a failure to deal with.
      expect(sync.getState().views.s9.items).toEqual([expect.objectContaining({ text: "one", failed: LOST_SEND }), expect.objectContaining({ text: "two", failed: LOST_SEND })]);
      const { session, asked } = fakeSession(1, {}, {}, ["newchatstart", "sendline"]);
      sync.onSession(session);
      await settle();
      sync.flush();
      // Under their own ids, in order: the Mac sent each once, whatever became of the link.
      expect(asked.filter((r) => r.op === "send")).toEqual([
        { op: "send", slot: "s9", text: "one", client_id: "m-1" },
        { op: "send", slot: "s9", text: "two", client_id: "m-2" },
      ]);
      expect(sync.getState().views.s9.items.every((it) => it.kind === "user" && !it.failed)).toBe(true);
    });

    it("leaves a message lost with the link to an older Mac for Try again: it might say it went when it didn't", async () => {
      const { sync } = rig();
      const first = droppingSession(["newchatstart"], "send");
      sync.onSession(first.session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "one" });
      await settle();
      sync.flush();
      expect(sync.getState().views.s9.items).toEqual([expect.objectContaining({ failed: "The connection to your Mac closed." })]);
      const { session, asked } = fakeSession(1, {}, {}, ["newchatstart"]);
      sync.onSession(session);
      await settle();
      expect(asked.some((r) => r.op === "send")).toBe(false);
    });

    it("lets a start go: one the Mac then refuses says nothing, and what it had is given back first", async () => {
      const { sync } = rig();
      let refuse!: (e: Error) => void;
      const { session } = gatedSession(["newchatstart"], () => new Promise((_, no) => (refuse = no)));
      sync.onSession(session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "one" });
      sync.queueStart("start-1", "two");
      expect(sync.startText("start-1")).toBe("one\n\ntwo");
      sync.dropStart("start-1");
      refuse(new Error("nope"));
      await settle();
      sync.flush();
      expect(sync.getState().starts).toEqual([]);
    });

    it("sends an older Mac the message with the chat, as it did, and shows it going until the Mac tells of it", async () => {
      const { sync } = rig();
      const { session, asked, waits } = fakeSession(1, { new_chat: { slot: "s9" } }, {}, ["newchatimages"]);
      sync.onSession(session);
      sync.startChat({ id: "start-1", project: "/p", projectName: "web", text: "hi", images: [photo] });
      await settle();
      sync.flush();
      expect(asked.filter((r) => r.op === "new_chat")).toEqual([{ op: "new_chat", project: "/p", text: "hi", permissions: null, preset: null, workflow: null, images: [{ media_type: "image/jpeg", data: "/9j/" }] }]);
      expect(waits[asked.findIndex((r) => r.op === "new_chat")]).toBe(UPLOAD_WAIT);
      expect(asked.some((r) => r.op === "send")).toBe(false);
      expect(sync.getState().views.s9.items).toEqual([expect.objectContaining({ text: "hi", sending: true, opening: true })]);
    });
  });

  describe("messages written while the Mac was out of reach", () => {
    const memoryStore = (start: Held[] = [], epoch: number | null = null, slow?: Promise<void>) => {
      let kept = { held: start, epoch };
      const store: OutboxStore = { load: async () => (await slow, kept), save: async (k) => void (kept = { held: [...k.held], epoch: k.epoch }) };
      return { store, kept: () => kept.held, epoch: () => kept.epoch };
    };
    const held = (sync: Sync) => sync.getState().views.a.items.find((it) => it.kind === "user");
    const chatList = (project: string | null = "web"): Pushed => ({ type: "chats", chats: [{ slot: "a", title: null, project, status: "idle", last_seq: 1, active_at: 1, permissions: null, preset: null, project_color: null, workflow: null }] });
    /** A connection as the Mac makes one: welcome, then its chat list first. */
    const connect = async (sync: Sync, epoch: number, project: string | null = "web") => {
      const s = fakeSession(epoch);
      sync.onSession(s.session);
      sync.onPushed(chatList(project));
      await settle();
      return s;
    };
    const sent = (s: ReturnType<typeof fakeSession>) => s.asked.filter((r) => r.op === "send").map((r) => (r as { text: string }).text);

    it("go in the order written once the same Mac run is back, and are kept on the phone until then", async () => {
      const { store, kept } = memoryStore();
      let n = 0;
      const sync = new Sync({ schedule: (fn) => fn(), now: () => ++n, newId: () => `m-${n}`, outbox: store });
      await connect(sync, 7);
      sync.hold("a", "first");
      sync.hold("a", "second");
      await settle();
      expect(kept().map((h) => [h.text, h.epoch, h.project])).toEqual([["first", 7, "web"], ["second", 7, "web"]]);
      expect(held(sync)).toMatchObject({ held: true });
      const back = await connect(sync, 7);
      expect(sent(back)).toEqual(["first", "second"]);
      expect(kept()).toEqual([]);
    });

    it("aren't sent when the Mac came back as another run (its chats are named afresh), and say why with no Try again", async () => {
      const { store, kept } = memoryStore();
      const sync = new Sync({ schedule: (fn) => fn(), now: () => 100, newId: () => "m-1", outbox: store });
      await connect(sync, 7);
      sync.hold("a", "for project A");
      const restarted = await connect(sync, 8);
      expect(sent(restarted)).toEqual([]);
      expect(held(sync)).toMatchObject({ failed: RESTARTED, stale: true, held: false });
      expect(kept()).toEqual([]);
    });

    it("aren't sent when their chat is now another project's, in the same run", async () => {
      const sync = new Sync({ schedule: (fn) => fn(), now: () => 100, newId: () => "m-1", outbox: memoryStore().store });
      await connect(sync, 7, null);
      sync.hold("a", "for the empty chat");
      const back = await connect(sync, 7, "billing");
      expect(sent(back)).toEqual([]);
      expect(held(sync)).toMatchObject({ failed: RESTARTED, stale: true });
    });

    it("written before any connection this launch, are for the Mac run the phone last spoke to", async () => {
      const { store, epoch } = memoryStore([], 7);
      const sync = new Sync({ schedule: (fn) => fn(), now: () => 100, newId: () => "m-1", outbox: store });
      await sync.restoreHeld();
      sync.hold("a", "on the train");
      const back = await connect(sync, 7, null);
      expect(sent(back)).toEqual(["on the train"]);
      await connect(sync, 9);
      expect(epoch()).toBe(9);
    });

    it("show again waiting after the app was closed, and go to the run they were written for", async () => {
      const { store } = memoryStore([{ slot: "a", text: "kept", clientId: "m-9", epoch: 7, at: 50, project: "web" }]);
      const sync = new Sync({ schedule: (fn) => fn(), now: () => 100, outbox: store });
      await sync.restoreHeld();
      expect(held(sync)).toMatchObject({ id: "local-m-9", text: "kept", held: true });
      const back = await connect(sync, 7);
      expect(back.asked).toContainEqual(expect.objectContaining({ op: "send", text: "kept", client_id: "m-9" }));
    });

    it("aren't lost when a connection comes before they are read back, and go before what was written since", async () => {
      let read: () => void = () => {};
      const slow = new Promise<void>((r) => (read = r));
      const { store, kept } = memoryStore([{ slot: "a", text: "older", clientId: "m-9", epoch: 7, at: 50, project: "web" }], 7, slow);
      const sync = new Sync({ schedule: (fn) => fn(), now: () => 100, newId: () => "m-10", outbox: store });
      void sync.restoreHeld();
      const back = fakeSession(7);
      sync.onSession(back.session);
      sync.onPushed(chatList());
      sync.hold("a", "newer");
      await settle();
      // Nothing was written over what is kept while it was still being read.
      expect(kept().map((h) => h.text)).toEqual(["older"]);
      read();
      await settle();
      expect(sent(back)).toEqual(["older", "newer"]);
      expect(kept()).toEqual([]);
    });
  });
});
