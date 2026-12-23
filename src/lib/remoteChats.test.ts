import { describe, expect, it } from "vitest";
import type { Chats } from "../sessions";
import { initialState, type State } from "../store";
import { BUILT_IN } from "./preset";
import { PROJECT_COLORS } from "./projectColors";
import { checkRemoteAccount, checkRemoteClose, checkRemoteModel, checkRemoteNewChat, checkRemoteSetAccount, checkRemoteSwitch, windowChats, windowModels, windowPresets, windowProviders, type AccountTarget, type RemoteContext, type SwitchTarget } from "./remoteChats";
import { CLAUDE_CAPABILITIES } from "./provider";
import { PLAIN } from "../testProviders";
import type { ProjectOpen } from "./sidebar";

const chat = (over: Partial<State>): State => ({ ...initialState, folder: "/work/lantern", ...over });
const project = (items: { slot: string; title: string }[]): ProjectOpen => ({ items: items.map((i) => ({ kind: "chat" as const, ...i }) as ProjectOpen["items"][number]), sessionIds: [], needs: 0, target: null });

describe("windowChats", () => {
  it("tells the hub each open chat's title, and which are asleep with their session", () => {
    const chats: Chats = { active: "a", agents: {}, slots: { a: chat({ status: "running", sessionId: "s-a" }), b: chat({ status: "asleep", sessionId: "s-b" }) } };
    const open = { "/work/lantern": project([{ slot: "a", title: "Release 0.1.53" }, { slot: "b", title: "Network tab filters" }]) };
    expect(windowChats(chats, open)).toEqual([
      { slot: "a", folder: "/work/lantern", title: "Release 0.1.53", asleep: false, session_id: "s-a", permissions: "ask", preset: null, color: null, workflow: "chat" },
      { slot: "b", folder: "/work/lantern", title: "Network tab filters", asleep: true, session_id: "s-b", permissions: "ask", preset: null, color: null, workflow: "chat" },
    ]);
  });

  it("tells the hub which mode each chat is on, and the preset it was started with", () => {
    const chats: Chats = { active: "a", agents: {}, slots: { a: chat({ status: "idle", mode: "auto" }), b: chat({ status: "idle" }) } };
    const open = { "/work/lantern": project([{ slot: "a", title: "A" }, { slot: "b", title: "B" }]) };
    const told = windowChats(chats, open, { a: "max" });
    expect(told.map((c) => [c.slot, c.permissions, c.preset])).toEqual([["a", "auto", "max"], ["b", "ask", null]]);
  });

  it("tells the hub the colour the sidebar gives each chat's project, so a phone shows the same", () => {
    const chats: Chats = { active: "a", agents: {}, slots: { a: chat({ status: "idle" }), b: chat({ status: "idle", folder: "/work/other" }) } };
    const open = { "/work/lantern": project([{ slot: "a", title: "A" }]), "/work/other": project([{ slot: "b", title: "B" }]), "/work/new": project([{ slot: "c", title: "C" }]) };
    const told = windowChats(chats, open, {}, { "/work/lantern": 0, "/work/other": 2 });
    expect(told.map((c) => [c.slot, c.color])).toEqual([["a", PROJECT_COLORS[0]], ["b", PROJECT_COLORS[2]], ["c", null]]);
    expect(PROJECT_COLORS[0]).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("tells the hub a team's agents after their Lead, each with its Lead and the Lead's project, and never a role", () => {
    const chats: Chats = { active: "lead", agents: {}, slots: { lead: chat({ status: "idle", orchestrator: true }), w1: chat({ status: "running", folder: "/work/lantern-wt/reviewer-w1" }), w2: chat({ status: "idle", folder: "/work/lantern-wt/builder-w2" }), c: chat({ status: "idle" }) } };
    const agent = (slot: string, title: string) => ({ slot, title, state: "done", unread: false, background: 0, sessionId: null, active: false, pinned: false });
    const open = { "/work/lantern": { items: [{ kind: "team", ...agent("lead", "Gate"), agents: [agent("w1", "Login form"), agent("w2", "Settings page")] }, { kind: "chat", ...agent("c", "Other") }], sessionIds: [], needs: 0, target: null } as unknown as ProjectOpen };
    const told = windowChats(chats, open);
    expect(told.map((c) => [c.slot, c.title, c.folder, c.lead, c.project])).toEqual([
      ["lead", "Gate", "/work/lantern", undefined, undefined],
      ["w1", "Login form", "/work/lantern-wt/reviewer-w1", "lead", "/work/lantern"],
      ["w2", "Settings page", "/work/lantern-wt/builder-w2", "lead", "/work/lantern"],
      ["c", "Other", "/work/lantern", undefined, undefined],
    ]);
    expect(told[0]).not.toHaveProperty("lead");
    expect(told.some((c) => "role" in c)).toBe(false);
  });

  it("tells a phone a Lead may answer its threads' approvals only when its switch is on, and never for a thread", () => {
    const chats: Chats = { active: "a", agents: {}, slots: { a: chat({ status: "idle", orchestrator: true, review: { on: false, answers: true } }), b: chat({ status: "idle", orchestrator: true, review: { on: true } }), c: chat({ status: "idle", review: { on: false, answers: true } }) } };
    const open = { "/p": project([{ slot: "a", title: "A" }, { slot: "b", title: "B" }, { slot: "c", title: "C" }]) };
    expect(windowChats(chats, open).map((c) => [c.slot, c.answers_approvals])).toEqual([["a", true], ["b", undefined], ["c", undefined]]);
  });

  it("uses the project's folder for a chat the store doesn't have yet", () => {
    const chats: Chats = { active: "a", agents: {}, slots: {} };
    expect(windowChats(chats, { "/p": project([{ slot: "x", title: "New chat" }]) })).toEqual([{ slot: "x", folder: "/p", title: "New chat", asleep: false, session_id: null, permissions: null, preset: null, color: null, workflow: null }]);
  });
});

describe("checkRemoteNewChat", () => {
  const ask = { id: "r", folder: "/p", text: "hi", permissions: "ask" };

  it("lets a written message in a known project, on Ask, through", () => {
    expect(checkRemoteNewChat(ask, true, true)).toBeNull();
  });

  it("refuses anything that is not Ask or Auto, whatever else is right", () => {
    for (const permissions of ["steps", "", "Ask", "bypassPermissions"]) expect(checkRemoteNewChat({ ...ask, permissions }, true, true, { allowAuto: true, presetIds: [] })).toContain("Ask or Auto");
  });

  it("starts on Auto only when the Mac's own setting lets phones, however the request says it", () => {
    expect(checkRemoteNewChat({ ...ask, permissions: "auto" }, true, true)).toContain("Auto from a phone is off");
    expect(checkRemoteNewChat({ ...ask, permissions: "auto" }, true, true, { allowAuto: false, presetIds: [] })).toContain("Auto from a phone is off");
    expect(checkRemoteNewChat({ ...ask, permissions: "auto" }, true, true, { allowAuto: true, presetIds: [] })).toBeNull();
  });

  it("takes a preset only if it is one of the window's, not whatever name arrives", () => {
    const ctx: RemoteContext = { allowAuto: false, presetIds: ["default", "balanced"] };
    expect(checkRemoteNewChat({ ...ask, preset: "balanced" }, true, true, ctx)).toBeNull();
    expect(checkRemoteNewChat({ ...ask, preset: null }, true, true, ctx)).toBeNull();
    expect(checkRemoteNewChat({ ...ask, preset: "made-up" }, true, true, ctx)).toBe("That isn't one of your presets.");
    expect(checkRemoteNewChat({ ...ask, preset: "" }, true, true, ctx)).toBe("That isn't one of your presets.");
  });

  it("refuses a project the user doesn't work in, and a message that isn't one", () => {
    expect(checkRemoteNewChat(ask, false, true)).toBe("That isn't one of your projects.");
    expect(checkRemoteNewChat(ask, true, false)).toBe("Write what the chat should start with.");
  });
});

describe("checkRemoteSwitch", () => {
  const ctx: RemoteContext = { allowAuto: true, presetIds: ["default", "max"] };
  const target: SwitchTarget = { known: true, idle: true, asleep: false, background: 0 };

  it("lets an idle chat be put on Ask or Auto, or on one of the presets", () => {
    expect(checkRemoteSwitch({ permissions: "auto" }, target, ctx)).toBeNull();
    expect(checkRemoteSwitch({ permissions: "ask" }, target, ctx)).toBeNull();
    expect(checkRemoteSwitch({ preset: "max" }, target, ctx)).toBeNull();
  });

  it("refuses Auto while the Mac's setting is off, but never refuses Ask for that", () => {
    const off = { ...ctx, allowAuto: false };
    expect(checkRemoteSwitch({ permissions: "auto" }, target, off)).toContain("Auto from a phone is off");
    expect(checkRemoteSwitch({ permissions: "ask" }, target, off)).toBeNull();
  });

  it("refuses a mode that isn't one, and a preset that isn't listed", () => {
    expect(checkRemoteSwitch({ permissions: "bypassPermissions" }, target, ctx)).toContain("Ask or Auto");
    expect(checkRemoteSwitch({ preset: "nope" }, target, ctx)).toBe("That isn't one of your presets.");
  });

  it("refuses a chat that is unknown, asleep, busy, or has background tasks a restart would stop", () => {
    expect(checkRemoteSwitch({ preset: "max" }, { ...target, known: false }, ctx)).toContain("isn't open");
    expect(checkRemoteSwitch({ preset: "max" }, { ...target, asleep: true }, ctx)).toContain("asleep");
    expect(checkRemoteSwitch({ preset: "max" }, { ...target, idle: false }, ctx)).toContain("busy");
    expect(checkRemoteSwitch({ permissions: "ask" }, { ...target, background: 2 }, ctx)).toContain("background tasks");
  });
});

describe("windowPresets", () => {
  it("lists each preset by id, name and the line about what it does", () => {
    const told = windowPresets(BUILT_IN);
    expect(told[0]).toMatchObject({ id: "default", name: "Standard" });
    expect(told.find((p) => p.id === "balanced")?.summary).toBe("Sonnet · Opus advisor · Haiku subagents");
  });
});

describe("checkRemoteClose", () => {
  const target = { known: true, team: false, busy: false, background: 0 };

  it("lets a chat that is doing nothing be closed", () => {
    expect(checkRemoteClose(target)).toBeNull();
  });

  it("refuses a chat that is unknown, a team's, busy, or has background tasks closing would stop, and says why", () => {
    expect(checkRemoteClose({ ...target, known: false })).toContain("isn't open");
    expect(checkRemoteClose({ ...target, team: true })).toContain("team");
    expect(checkRemoteClose({ ...target, busy: true })).toContain("Stop it first");
    expect(checkRemoteClose({ ...target, background: 1 })).toContain("background tasks");
  });

  it("lets a team's chat be closed, busy or not, only when the phone said what the person agreed to lose", () => {
    expect(checkRemoteClose({ ...target, team: true, agreed: true })).toBeNull();
    expect(checkRemoteClose({ ...target, team: true, agreed: true, busy: true })).toBeNull();
    expect(checkRemoteClose({ ...target, team: true, agreed: false })).toContain("close it on your Mac");
    expect(checkRemoteClose({ ...target, known: false, team: true, agreed: true })).toContain("isn't open");
  });
});

describe("the workflow", () => {
  it("is told to the hub for each chat", () => {
    const chats: Chats = { active: "a", agents: {}, slots: { a: chat({ status: "idle", mode: "steps" }), b: chat({ status: "idle", orchestrator: true }), c: chat({ status: "idle" }) } };
    const open = { "/work/lantern": project([{ slot: "a", title: "A" }, { slot: "b", title: "B" }, { slot: "c", title: "C" }, { slot: "d", title: "D" }]) };
    // A chat that can start threads is a Chat like any other (the phone's "team" is for a Mac too old to have threads).
    expect(windowChats(chats, open).map((c) => [c.slot, c.workflow])).toEqual([["a", "steps"], ["b", "chat"], ["c", "chat"], ["d", null]]);
  });

  it("is Chat or Step by step for a chat a phone starts, never a team, whatever else is right", () => {
    const base = { id: "r", folder: "/p", text: "hi", permissions: "ask" };
    expect(checkRemoteNewChat({ ...base, workflow: "steps" }, true, true)).toBeNull();
    expect(checkRemoteNewChat({ ...base, workflow: "chat" }, true, true)).toBeNull();
    expect(checkRemoteNewChat(base, true, true)).toBeNull();
    for (const workflow of ["team", "Steps", "", "orchestra"]) expect(checkRemoteNewChat({ ...base, workflow }, true, true)).toContain("only start a chat or Cards");
  });

  it("is switched to Chat or Step by step, and never onto Team", () => {
    const ctx = { allowAuto: false, presetIds: [] };
    const target = { known: true, idle: true, asleep: false, background: 0 };
    expect(checkRemoteSwitch({ workflow: "steps" }, target, ctx)).toBeNull();
    expect(checkRemoteSwitch({ workflow: "chat" }, target, ctx)).toBeNull();
    expect(checkRemoteSwitch({ workflow: "team" }, target, ctx)).toContain("only start a chat or Cards");
    expect(checkRemoteSwitch({ workflow: "steps" }, { ...target, idle: false }, ctx)).toContain("busy");
    expect(checkRemoteSwitch({ workflow: "steps" }, { ...target, known: false }, ctx)).toContain("isn't open");
  });
});

describe("a chat on another provider than Claude's", () => {
  it("is said so to the backend, and nothing is said of a chat on Claude", () => {
    const chats: Chats = { active: "a", agents: {}, slots: { a: chat({ status: "running", sessionId: "s-a" }), b: chat({ status: "asleep", sessionId: "s-b" }) } };
    const open = { "/work/lantern": project([{ slot: "a", title: "On Claude" }, { slot: "b", title: "On an endpoint" }]) };
    const told = windowChats(chats, open, {}, {}, (slot) => (slot === "b" ? "Ollama" : null));
    expect(told.find((c) => c.slot === "b")).toMatchObject({ provider: "Ollama" });
    expect(told.filter((c) => c.slot !== "b").every((c) => !("provider" in c))).toBe(true);
  });
});

describe("switching a chat on another provider than Claude's from a phone", () => {
  const idle = { known: true, idle: true, asleep: false, background: 0 };
  const ctx: RemoteContext = { allowAuto: true, presetIds: ["balanced"] };
  const ollama = { name: "Ollama", auto: false };

  it("refuses Auto where the provider has none, and any Claude preset, saying why", () => {
    expect(checkRemoteSwitch({ permissions: "auto" }, { ...idle, provider: ollama }, ctx)).toBe("Ollama has no Auto mode: it asks before it acts.");
    expect(checkRemoteSwitch({ preset: "balanced" }, { ...idle, provider: ollama }, ctx)).toBe("Ollama runs on its own model: the presets don't apply to it.");
  });

  it("lets it go back to Ask or change its workflow, and leaves a Claude chat as it was", () => {
    expect(checkRemoteSwitch({ permissions: "ask" }, { ...idle, provider: ollama }, ctx)).toBeNull();
    expect(checkRemoteSwitch({ workflow: "steps" }, { ...idle, provider: ollama }, ctx)).toBeNull();
    expect(checkRemoteSwitch({ permissions: "auto" }, { ...idle, provider: null }, ctx)).toBeNull();
    expect(checkRemoteSwitch({ permissions: "auto" }, idle, ctx)).toBeNull();
    expect(checkRemoteSwitch({ preset: "balanced" }, idle, ctx)).toBeNull();
  });
});

describe("where a phone may start a chat", () => {
  const claude = { id: "claude", capabilities: CLAUDE_CAPABILITIES };
  const codex = PLAIN;
  const endpoint = { id: "gateway:ollama", capabilities: { ...PLAIN.capabilities, supports_skills: true, phone_approvals: true } };
  const nameOf = (id: string) => ({ claude: "Claude", codex: "Codex", "gateway:ollama": "Ollama" })[id] ?? id;

  it("lists Claude and each endpoint, with what each can do, and leaves out a provider whose questions a phone can't answer", () => {
    expect(windowProviders([claude, codex, endpoint], nameOf)).toEqual([
      { id: "claude", name: "Claude", auto: true, presets: true },
      { id: "gateway:ollama", name: "Ollama", auto: false, presets: false },
    ]);
  });

  it("offers Codex on its own when it can answer phone approvals, without inventing a Claude installation", () => {
    const ready = { ...codex, capabilities: { ...codex.capabilities, phone_approvals: true } };
    expect(windowProviders([ready], nameOf)).toEqual([{ id: "codex", name: "Codex", auto: false, presets: false }]);
    expect(checkRemoteNewChat({ id: "r", folder: "/p", text: "Fix it", permissions: "ask", provider: "codex" }, true, true, { allowAuto: false, presetIds: [], providers: windowProviders([ready], nameOf) })).toBeNull();
  });

  it("always has Claude, even before the providers are listed", () => {
    expect(windowProviders([], nameOf)).toEqual([{ id: "claude", name: "Claude", auto: true, presets: true }]);
  });

  const ctx: RemoteContext = { allowAuto: true, presetIds: ["balanced"], providers: windowProviders([claude, endpoint], nameOf) };
  const ask = { id: "x", folder: "/p", text: "hi", permissions: "ask" };

  it("takes a provider the window listed, and the project's own when none is named", () => {
    expect(checkRemoteNewChat({ ...ask, provider: "gateway:ollama" }, true, true, ctx)).toBeNull();
    expect(checkRemoteNewChat({ ...ask, provider: null }, true, true, ctx)).toBeNull();
    expect(checkRemoteNewChat(ask, true, true, ctx)).toBeNull();
  });

  it("refuses one it didn't list, including Codex and a name made up", () => {
    for (const provider of ["codex", "gateway:other", "", "claude "]) expect(checkRemoteNewChat({ ...ask, provider }, true, true, ctx), provider).toBe("That isn't one of your providers.");
    expect(checkRemoteNewChat({ ...ask, provider: "gateway:ollama" }, true, true)).toBe("That isn't one of your providers.");
  });

  it("refuses Auto, or a Claude preset, where the provider has none, in words", () => {
    expect(checkRemoteNewChat({ ...ask, permissions: "auto", provider: "gateway:ollama" }, true, true, ctx)).toBe("Ollama has no Auto mode: it asks before it acts.");
    expect(checkRemoteNewChat({ ...ask, preset: "balanced", provider: "gateway:ollama" }, true, true, ctx)).toBe("Ollama runs on its own model: the presets don't apply to it.");
    expect(checkRemoteNewChat({ ...ask, permissions: "auto", preset: "balanced", provider: "claude" }, true, true, ctx)).toBeNull();
  });
});

describe("the models a phone may start a chat on", () => {
  const claude = { id: "claude", name: "Claude", auto: true, presets: true };
  const ollama = { id: "gateway:ollama", name: "Ollama", auto: false, presets: false };
  const option = (value: string, levels: string[]) => ({ value, resolved_model: value, display_name: value === "opus" ? "Opus 5.5" : "", description: "", effort_levels: levels });

  it("are Claude's as a chat listed them (not Default), else the short list; an endpoint's as it names them, with no effort", () => {
    const listed = [{ id: "gateway:ollama", capabilities: CLAUDE_CAPABILITIES, models: ["qwen3"], binary: null }];
    expect(windowModels([claude, ollama], [option("default", ["low"]), option("opus", ["low", "max"]), option("claude-haiku-9", [])], listed)).toEqual([
      { provider: "claude", models: [{ value: "opus", name: "Opus 5.5", effort_levels: ["low", "max"] }, { value: "claude-haiku-9", name: "Haiku 9", effort_levels: [] }] },
      { provider: "gateway:ollama", models: [{ value: "qwen3", name: "qwen3", effort_levels: [] }] },
    ]);
    const short = windowModels([claude], [], [])[0].models;
    expect(short.map((m) => m.value)).toEqual(["opus", "sonnet", "haiku"]);
    expect(short[0]).toMatchObject({ name: "Opus 5.5", effort_levels: ["low", "medium", "high", "xhigh", "max"] });
  });

  it("carry the version when the CLI's display name is a bare family, and two Opus are told apart", () => {
    const bare = (value: string, resolved: string) => ({ value, resolved_model: resolved, display_name: "Opus", description: "", effort_levels: [] as string[] });
    const names = windowModels([claude], [bare("opus", "claude-opus-5-6"), bare("claude-opus-5-5", "claude-opus-5-5")], [])[0].models.map((m) => m.name);
    expect(names).toEqual(["Opus 5.6", "Opus 5.5"]);
  });

  it("are checked against where the chat runs: a listed model, an effort it takes, and never with a preset", () => {
    const list = { provider: "claude", models: [{ value: "opus", name: "Opus", effort_levels: ["low", "max"] }, { value: "haiku", name: "Haiku", effort_levels: [] }] };
    expect(checkRemoteModel(null, null, "balanced", list)).toBeNull();
    expect(checkRemoteModel("opus", "max", null, list)).toBeNull();
    expect(checkRemoteModel(null, "low", null, list)).toBeNull();
    expect(checkRemoteModel("opus", null, "balanced", list)).toBe("Pick a model or a preset, not both.");
    expect(checkRemoteModel(null, "low", "balanced", list)).toBe("Pick a model or a preset, not both.");
    expect(checkRemoteModel("gpt-5", null, null, list)).toBe("That isn't one of its models.");
    expect(checkRemoteModel(["opus"], null, null, list)).toBe("That isn't one of its models.");
    expect(checkRemoteModel("haiku", "low", null, list)).toBe("That model has no such effort.");
    expect(checkRemoteModel(null, "medium", null, list)).toBe("That model has no such effort.");
    expect(checkRemoteModel("opus", null, null, undefined)).toBe("Your Mac didn't list that provider's models.");
  });
});

describe("a phone's Claude account", () => {
  const ctx: RemoteContext = { allowAuto: false, presetIds: [], accounts: [{ id: "work", name: "Work" }] };
  const target = (over: Partial<AccountTarget> = {}): AccountTarget => ({ known: true, thread: false, onClaude: true, idle: true, asleep: false, background: 0, ...over });

  it("tells the hub which account each Claude chat runs on, and nothing for the default login", () => {
    const chats: Chats = { active: "a", agents: {}, slots: { a: chat({ status: "idle" }), b: chat({ status: "idle" }) } };
    const open = { "/work/lantern": project([{ slot: "a", title: "A" }, { slot: "b", title: "B" }]) };
    const told = windowChats(chats, open, {}, {}, () => null, () => null, (slot) => (slot === "a" ? "work" : null));
    expect(told.map((c) => [c.slot, c.account])).toEqual([["a", "work"], ["b", undefined]]);
  });

  it("takes only an account the window listed, and only for a chat on Claude Code", () => {
    expect(checkRemoteAccount(null, "claude", ctx)).toBeNull();
    expect(checkRemoteAccount("work", "claude", ctx)).toBeNull();
    expect(checkRemoteAccount("made-up", "claude", ctx)).toBe("That isn't one of your accounts.");
    expect(checkRemoteAccount("../work", "claude", ctx)).toBe("That isn't one of your accounts.");
    expect(checkRemoteAccount(7, "claude", ctx)).toBe("That isn't one of your accounts.");
    expect(checkRemoteAccount("work", "gateway:ollama", ctx)).toBe("An account is for a chat on Claude Code.");
    expect(checkRemoteAccount("work", "claude", { allowAuto: false, presetIds: [] })).toBe("That isn't one of your accounts.");
  });

  it("moves an idle Claude chat, and says why not for any other", () => {
    expect(checkRemoteSetAccount("work", target(), ctx)).toBeNull();
    expect(checkRemoteSetAccount(null, target(), ctx)).toBeNull();
    expect(checkRemoteSetAccount("made-up", target(), ctx)).toBe("That isn't one of your accounts.");
    expect(checkRemoteSetAccount("work", target({ known: false }), ctx)).toBe("That chat isn't open on your Mac.");
    expect(checkRemoteSetAccount("work", target({ thread: true }), ctx)).toBe("A thread runs on its coordinator's account. Change the account in the coordinator's chat instead.");
    expect(checkRemoteSetAccount("work", target({ moving: true }), ctx)).toBe("This chat's threads are still moving. Try again in a moment.");
    expect(checkRemoteSetAccount("work", target({ onClaude: false }), ctx)).toBe("An account is for a chat on Claude Code.");
    expect(checkRemoteSetAccount("work", target({ asleep: true, idle: false }), ctx)).toBe("This chat is asleep. Wake it first.");
    expect(checkRemoteSetAccount("work", target({ idle: false }), ctx)).toBe("Claude is busy in this chat. Move it once it has finished.");
    expect(checkRemoteSetAccount("work", target({ background: 2 }), ctx)).toBe("This chat has background tasks running, which moving it would stop.");
  });
});
