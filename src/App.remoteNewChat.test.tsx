import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, render, screen, waitFor } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";

// These render the whole app against the mock backend, which a loaded CI runner can take longer than
// vitest's default 5 s to do.
vi.setConfig({ testTimeout: 60_000 });
configure({ asyncUtilTimeout: 20_000 });

// The editor isn't needed here, and doesn't load in jsdom.
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));

const FOLDER = "/Users/you/projects/acme-api";

type Call = [string, Record<string, unknown> | undefined];

/** Opens the app on a project with an empty chat, recording every command it sends to the backend. */
async function launch(over: Record<string, unknown> = {}, backend: { providers?: boolean; endpoints?: boolean } = {}): Promise<Call[]> {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend(backend);
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: Call[] = [];
  const answer = internals.invoke;
  internals.invoke = (cmd, args, options) => {
    calls.push([cmd, args]);
    // `over`: what a command answers instead (the window reads Settings' "Let paired phones use Auto" through remote_settings).
    return cmd in over ? Promise.resolve(over[cmd]) : answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByRole("button", { name: /^Permissions: / });
  await waitFor(() => expect(calls.some(([c]) => c === "start_session")).toBe(true));
  return calls;
}

/** What the backend sends the window when a phone starts a chat (see remote::NewChatRequest). */
const fromPhone = (request: Record<string, unknown>) => (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("remote-new-chat", request);
const sessions = (calls: Call[]) => calls.filter(([c]) => c === "start_session");
const sent = (calls: Call[]) => calls.filter(([c]) => c === "send_message").map(([, a]) => String(a?.text));
const answers = (calls: Call[]) => calls.filter(([c]) => c === "remote_new_chat_done").map(([, a]) => a);
const quiet = () => new Promise((r) => setTimeout(r, 600));
const ask = (over: Record<string, unknown> = {}) => ({ id: "req-1", folder: FOLDER, text: "add a dark mode toggle", permissions: "ask", ...over });

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  window.history.replaceState({}, "", "/");
});

describe("what the backend is told for a phone's suggestions", () => {
  it("is where this window found claude, once it has", async () => {
    const calls = await launch();
    await waitFor(() => expect(calls.some(([c]) => c === "remote_claude_path")).toBe(true));
    const told = calls.find(([c]) => c === "remote_claude_path")?.[1]?.path;
    expect(typeof told).toBe("string");
    expect(String(told).startsWith("/")).toBe(true);
  });
});

describe("a chat a paired phone starts", () => {
  it("starts in a project the user works in, sends the first message, and says which chat it made", async () => {
    const calls = await launch();
    const before = sessions(calls).length;
    await fromPhone(ask());
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    await waitFor(() => expect(sent(calls).some((t) => t.includes("add a dark mode toggle"))).toBe(true));
    expect(sessions(calls)[sessions(calls).length - 1]?.[1]?.folder).toBe(FOLDER);
    const [done] = answers(calls);
    expect(done).toMatchObject({ id: "req-1", error: null });
    expect(String(done?.slot)).toMatch(/^s\d+$/);
  });

  it("starts the chat but leaves the first message to the backend when the phone sent photos with it", async () => {
    const calls = await launch();
    const before = sessions(calls).length;
    await fromPhone(ask({ hold_first: true }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    await waitFor(() => expect(answers(calls)[0]).toMatchObject({ id: "req-1", error: null }));
    expect(sent(calls).some((t) => t.includes("add a dark mode toggle"))).toBe(false);
  });

  it("starts a chat with no message when the backend holds the first one (the phone sends it once the chat is there), and not otherwise", async () => {
    const calls = await launch();
    const before = { started: sessions(calls).length, sent: sent(calls).length };
    await fromPhone(ask({ id: "held", text: "", hold_first: true }));
    await waitFor(() => expect(sessions(calls).length).toBe(before.started + 1));
    await waitFor(() => expect(answers(calls).find((a) => a?.id === "held")).toMatchObject({ error: null }));
    expect(sent(calls).length).toBe(before.sent);
    await fromPhone(ask({ id: "bare", text: "" }));
    await waitFor(() => expect(answers(calls).find((a) => a?.id === "bare")).toMatchObject({ slot: null, error: expect.any(String) }));
    expect(sessions(calls).length).toBe(before.started + 1);
  });

  it("starts on Ask even when the project was left on Auto", async () => {
    localStorage.setItem("settings.permissionsByFolder", JSON.stringify({ [FOLDER]: "auto" }));
    const calls = await launch();
    const before = sessions(calls).length;
    await fromPhone(ask());
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    const settings = sessions(calls)[sessions(calls).length - 1]?.[1]?.settings as { mode: string; auto_approve: boolean };
    expect(settings.mode).toBe("ask");
    expect(settings.auto_approve).toBe(false);
  });

  it("leaves what the window shows and the project's Permissions as they were", async () => {
    localStorage.setItem("settings.permissionsByFolder", JSON.stringify({ [FOLDER]: "auto" }));
    const calls = await launch();
    const shown = (await screen.findByRole("button", { name: /^Permissions: / })).getAttribute("aria-label") ?? "";
    expect(shown).toContain("Auto");
    const before = sessions(calls).length;
    await fromPhone(ask());
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    await quiet();
    // The chat on screen is the one the user was in, still on Auto, and the project is still remembered as Auto.
    expect((await screen.findByRole("button", { name: /^Permissions: / })).getAttribute("aria-label")).toBe(shown);
    expect(JSON.parse(localStorage.getItem("settings.permissionsByFolder") ?? "{}")[FOLDER]).toBe("auto");
  });

  it("starts nothing in a folder it doesn't know, nothing without a message, nothing that isn't on Ask, and says why", async () => {
    const calls = await launch();
    const before = { started: sessions(calls).length, sent: sent(calls).length };
    await fromPhone(ask({ id: "a", folder: "/etc" }));
    await fromPhone(ask({ id: "b", text: "   " }));
    await fromPhone(ask({ id: "c", text: "x".repeat(20_001) }));
    await fromPhone(ask({ id: "d", text: 42 }));
    await fromPhone(ask({ id: "e", permissions: "auto" }));
    await fromPhone(ask({ id: "f", permissions: "bypassPermissions" }));
    await waitFor(() => expect(answers(calls)).toHaveLength(6));
    expect({ started: sessions(calls).length, sent: sent(calls).length }).toEqual(before);
    for (const a of answers(calls)) expect(a).toMatchObject({ slot: null, error: expect.any(String) });
    expect(answers(calls).find((a) => a?.id === "e")?.error).toContain("Auto from a phone is off");
    expect(answers(calls).find((a) => a?.id === "f")?.error).toContain("Ask or Auto");
  });
});

/** What Settings says about phones using Auto, as remote_settings answers it. */
const settingsSaying = (allow: boolean) => ({ remote_settings: { enabled: true, show_titles: false, rich_notifications: false, allow_phone_auto: allow, allow_phone_shell: false, devices: [], connected: [], listening: true, pairing: false } });
const fromPhoneEvent = (event: string, payload: Record<string, unknown>) => (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit(event, payload);
const restarts = (calls: Call[]) => calls.filter(([c]) => c === "restart_session");
const presetApplied = (calls: Call[]) => calls.filter(([c]) => c === "apply_preset");

describe("a chat a paired phone starts on Auto or on a preset", () => {
  it("starts on Auto when Settings let phones use it", async () => {
    const calls = await launch(settingsSaying(true));
    const before = sessions(calls).length;
    await fromPhone(ask({ permissions: "auto" }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect((sessions(calls)[sessions(calls).length - 1]?.[1]?.settings as { mode: string }).mode).toBe("auto");
    expect(answers(calls)[0]).toMatchObject({ error: null });
  });

  it("starts nothing on Auto while Settings don't let phones use it, whatever the request says", async () => {
    const calls = await launch(settingsSaying(false));
    const before = sessions(calls).length;
    await fromPhone(ask({ permissions: "auto" }));
    await waitFor(() => expect(answers(calls)).toHaveLength(1));
    expect(sessions(calls).length).toBe(before);
    expect(answers(calls)[0]).toMatchObject({ slot: null, error: expect.stringContaining("Auto from a phone is off") });
  });

  it("runs on the preset the phone chose, and doesn't make it the project's", async () => {
    const calls = await launch();
    const before = sessions(calls).length;
    await fromPhone(ask({ preset: "thrifty" }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect((sessions(calls)[sessions(calls).length - 1]?.[1]?.settings as { model: string }).model).toBe("haiku");
    expect(JSON.parse(localStorage.getItem("settings.harnessByFolder") ?? "{}")[FOLDER]).toBeUndefined();
  });

  it("starts nothing on a preset the window doesn't have, rather than quietly running another", async () => {
    const calls = await launch();
    const before = sessions(calls).length;
    await fromPhone(ask({ preset: "made-up" }));
    await waitFor(() => expect(answers(calls)).toHaveLength(1));
    expect(sessions(calls).length).toBe(before);
    expect(answers(calls)[0]).toMatchObject({ slot: null, error: "That isn't one of your presets." });
  });

  it("tells the backend which presets a phone may choose between", async () => {
    const calls = await launch();
    await waitFor(() => expect(calls.some(([c]) => c === "remote_window_controls")).toBe(true));
    const presets = calls.find(([c]) => c === "remote_window_controls")?.[1]?.presets as { id: string; name: string; summary: string }[];
    expect(presets.map((p) => p.id)).toEqual(expect.arrayContaining(["default", "balanced", "thrifty", "max"]));
    expect(presets.find((p) => p.id === "balanced")?.summary).toBe("Sonnet · Opus advisor · Haiku subagents");
  });

  it("tells the backend what a project's new chats run on when a phone chooses nothing, so the phone can name it", async () => {
    localStorage.setItem("settings.harnessByFolder", JSON.stringify({ "/p/a": "max" }));
    const calls = await launch();
    const runs = () => (calls.filter(([c]) => c === "remote_window_controls").slice(-1)[0]?.[1]?.runs ?? []) as { folder: string | null; provider: string; model: string | null }[];
    await waitFor(() => expect(runs().length).toBeGreaterThan(0));
    // Every project without a choice of its own: Claude Code, on Standard. The one on Max says so, by the preset's name.
    expect(runs().find((r) => r.folder === null)).toMatchObject({ provider: "claude" });
    expect(runs().find((r) => r.folder === "/p/a")).toMatchObject({ provider: "claude", model: "Max" });
  });
});

describe("a chat a paired phone starts on a model of its own", () => {
  const last = (calls: Call[]) => sessions(calls)[sessions(calls).length - 1]?.[1]?.settings as { model: string | null; effort: string | null; advisor: string | null };
  /** The models the window last told the backend a phone may pick, for one provider. */
  const toldModels = (calls: Call[], provider: string) =>
    (calls.filter(([c]) => c === "remote_window_controls").map(([, a]) => a?.models as { provider: string; models: { value: string; effort_levels: string[] }[] }[]).slice(-1)[0] ?? []).find((m) => m.provider === provider);

  it("tells the backend Claude's models, with their effort levels", async () => {
    const calls = await launch();
    await waitFor(() => expect(toldModels(calls, "claude")?.models.length).toBeGreaterThan(0));
    const claude = toldModels(calls, "claude")!;
    expect(claude.models.some((m) => m.value === "default")).toBe(false);
    expect(claude.models.map((m) => m.value)).toEqual(expect.arrayContaining(["opus", "sonnet"]));
  });

  it("starts on the model and effort the phone chose, on Standard, and leaves the Mac's own model alone", async () => {
    localStorage.setItem("settings.model", JSON.stringify("haiku"));
    const calls = await launch();
    await waitFor(() => expect(toldModels(calls, "claude")?.models.some((m) => m.value === "opus")).toBe(true));
    const levels = toldModels(calls, "claude")!.models.find((m) => m.value === "opus")!.effort_levels;
    const effort = levels[levels.length - 1];
    const before = sessions(calls).length;
    await fromPhone(ask({ model: "opus", effort }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect(last(calls)).toMatchObject({ model: "opus", effort, advisor: null });
    expect(answers(calls)[0]).toMatchObject({ error: null });
    expect(JSON.parse(localStorage.getItem("settings.model") ?? "null")).toBe("haiku");
    // Changed again in that chat (its settings on the phone): still its own, and still not the Mac's.
    const slot = String(answers(calls)[0]?.slot);
    await fromPhoneEvent("conversation-configured", { slot, provider: { id: "claude", capabilities: {} }, mode: "ask", autoApprove: false, model: "sonnet", effort: null });
    await quiet();
    expect(JSON.parse(localStorage.getItem("settings.model") ?? "null")).toBe("haiku");
  });

  it("starts on the phone's model instead of the project's preset, and leaves the project's preset as it was", async () => {
    localStorage.setItem("settings.harnessByFolder", JSON.stringify({ [FOLDER]: "balanced" }));
    const calls = await launch();
    await waitFor(() => expect(toldModels(calls, "claude")?.models.some((m) => m.value === "opus")).toBe(true));
    const before = sessions(calls).length;
    await fromPhone(ask({ model: "opus" }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect(last(calls)).toMatchObject({ model: "opus", advisor: null });
    expect(JSON.parse(localStorage.getItem("settings.harnessByFolder") ?? "{}")[FOLDER]).toBe("balanced");
  });

  it("starts nothing on a model the window didn't list, an effort its model hasn't, or a model with a preset", async () => {
    const calls = await launch();
    await waitFor(() => expect(toldModels(calls, "claude")?.models.length).toBeGreaterThan(0));
    const before = sessions(calls).length;
    await fromPhone(ask({ id: "a", model: "gpt-5" }));
    await fromPhone(ask({ id: "b", model: "opus", effort: "turbo" }));
    await fromPhone(ask({ id: "c", model: "opus", preset: "balanced" }));
    await fromPhone(ask({ id: "d", model: 42 }));
    await waitFor(() => expect(answers(calls)).toHaveLength(4));
    expect(sessions(calls).length).toBe(before);
    const why = (id: string) => answers(calls).find((a) => a?.id === id)?.error;
    expect(why("a")).toBe("That isn't one of its models.");
    expect(why("b")).toBe("That model has no such effort.");
    expect(why("c")).toBe("Pick a model or a preset, not both.");
    expect(why("d")).toBe("That isn't one of its models.");
  });
});

describe("a chat a paired phone starts on an endpoint", () => {
  const started = (calls: Call[]) => sessions(calls)[sessions(calls).length - 1]?.[1] as { claudePath: string; settings: Record<string, unknown> };
  /** An endpoint ("Ollama") and Codex beside Claude: a phone is offered the endpoint, not Codex. */
  const both = { providers: true, endpoints: true };

  it("tells the backend where a phone may start a chat: Claude and the endpoint, not Codex", async () => {
    const calls = await launch({}, both);
    await waitFor(() => expect(calls.filter(([c]) => c === "remote_window_controls").some(([, a]) => ((a?.providers as unknown[]) ?? []).length > 1)).toBe(true));
    const told = calls.filter(([c]) => c === "remote_window_controls").map(([, a]) => a?.providers as { id: string; name: string; auto: boolean; presets: boolean }[]).find((p) => p.length > 1);
    expect(told).toEqual([
      { id: "claude", name: "Claude", auto: true, presets: true },
      { id: "gateway:ollama", name: "Ollama", auto: false, presets: false },
    ]);
  });

  it("starts on the endpoint the phone chose, with its first model, on Ask, and doesn't make it the project's", async () => {
    const calls = await launch({}, both);
    await waitFor(() => expect(calls.some(([c, a]) => c === "remote_window_controls" && ((a?.providers as unknown[]) ?? []).length > 1)).toBe(true));
    const before = sessions(calls).length;
    await fromPhone(ask({ provider: "gateway:ollama" }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect(started(calls).claudePath).toBe("/Users/you/.local/bin/claude");
    expect(started(calls).settings).toMatchObject({ provider: "gateway", endpoint: "ollama", model: "qwen3:8b", mode: "ask", auto_approve: false });
    expect(answers(calls)[0]).toMatchObject({ error: null });
    expect(JSON.parse(localStorage.getItem("settings.providerByFolder") ?? "{}")[FOLDER]).toBeUndefined();
  });

  it("starts nothing on a provider the window didn't list, Codex included, and says so", async () => {
    const calls = await launch({}, both);
    await waitFor(() => expect(calls.some(([c, a]) => c === "remote_window_controls" && ((a?.providers as unknown[]) ?? []).length > 1)).toBe(true));
    const before = sessions(calls).length;
    await fromPhone(ask({ id: "a", provider: "codex" }));
    await fromPhone(ask({ id: "b", provider: "gateway:other" }));
    await waitFor(() => expect(answers(calls)).toHaveLength(2));
    expect(sessions(calls).length).toBe(before);
    for (const a of answers(calls)) expect(a).toMatchObject({ slot: null, error: "That isn't one of your providers." });
  });

  it("refuses Auto on an endpoint, which has none, rather than quietly asking", async () => {
    const calls = await launch(settingsSaying(true), both);
    await waitFor(() => expect(calls.some(([c, a]) => c === "remote_window_controls" && ((a?.providers as unknown[]) ?? []).length > 1)).toBe(true));
    const before = sessions(calls).length;
    await fromPhone(ask({ permissions: "auto", provider: "gateway:ollama" }));
    await waitFor(() => expect(answers(calls)).toHaveLength(1));
    expect(sessions(calls).length).toBe(before);
    expect(answers(calls)[0]).toMatchObject({ slot: null, error: "Ollama has no Auto mode: it asks before it acts." });
  });

  it("starts where the project's own chats are when the phone names nothing: an endpoint stays an endpoint", async () => {
    localStorage.setItem("settings.providerByFolder", JSON.stringify({ [FOLDER]: "gateway:ollama" }));
    const calls = await launch({}, both);
    const before = sessions(calls).length;
    await fromPhone(ask());
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect(started(calls).settings).toMatchObject({ provider: "gateway", endpoint: "ollama" });
  });

  it("is not put on Auto or a Claude preset from the phone afterwards, whatever Settings let phones do, and nothing restarts", async () => {
    localStorage.setItem("settings.providerByFolder", JSON.stringify({ [FOLDER]: "gateway:ollama" }));
    const calls = await launch(settingsSaying(true), both);
    await quiet();
    const slot = String(sessions(calls)[0]?.[1]?.slot);
    await fromPhoneEvent("remote-set-permissions", { slot, permissions: "auto" });
    await fromPhoneEvent("remote-set-preset", { slot, preset: "max" });
    await quiet();
    expect(restarts(calls)).toHaveLength(0);
    expect(presetApplied(calls)).toHaveLength(0);
  });

  /** A Codex chat started from a phone would stop at its first question with nobody able to answer: it starts on Claude instead. */
  it("starts on Claude, not Codex, when the project's own is Codex: a phone can't answer its questions", async () => {
    localStorage.setItem("settings.providerByFolder", JSON.stringify({ [FOLDER]: "codex" }));
    const calls = await launch({}, both);
    const before = sessions(calls).length;
    await fromPhone(ask());
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect(started(calls).settings.provider).toBeUndefined();
    expect(started(calls).claudePath).toBe("/Users/you/.local/bin/claude");
  });
});

describe("a chat web Claude's work starts", () => {
  const started = (calls: Call[]) => sessions(calls)[sessions(calls).length - 1]?.[1] as { claudePath: string; settings: Record<string, unknown> };
  /** The project runs on Codex, on the "Work" Claude account when it is on Claude. */
  const project = () => {
    window.history.replaceState({}, "", "/?accounts=1");
    localStorage.setItem("settings.providerByFolder", JSON.stringify({ [FOLDER]: "codex" }));
    localStorage.setItem("settings.accountByFolder", JSON.stringify({ [FOLDER]: "work" }));
  };

  it("runs on Claude, on the project's own Claude account, as a chat started on the Mac would", async () => {
    project();
    const calls = await launch({}, { providers: true });
    const before = sessions(calls).length;
    await fromPhone(ask({ provider: "claude", web: true }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect(started(calls).settings.provider).toBeUndefined();
    expect(started(calls).settings.account).toBe("work");
    expect(answers(calls)[0]).toMatchObject({ error: null });
  });

  it("is on the default login when the project has no account of its own", async () => {
    window.history.replaceState({}, "", "/?accounts=1");
    const calls = await launch({}, { providers: true });
    const before = sessions(calls).length;
    await fromPhone(ask({ provider: "claude", web: true }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect(started(calls).settings.account).toBeUndefined();
  });

  /** Web Claude's chats start on Auto by Settings › Web Claude's own switch, not the phone's. */
  const webView = (auto: boolean) => ({ webclaude_view: { enabled: true, listening: true, address: null, error: null, new_chats_auto: auto, auto_run: false, connections: [], links: [] } });

  it("starts on Auto when Web Claude's setting says so, though phones may not use Auto", async () => {
    const calls = await launch({ ...settingsSaying(false), ...webView(true) });
    const before = sessions(calls).length;
    await fromPhone(ask({ provider: "claude", web: true, permissions: "auto" }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect((started(calls).settings as { mode: string }).mode).toBe("auto");
    expect(answers(calls)[0]).toMatchObject({ error: null });
  });

  it("starts nothing on Auto once Web Claude's setting is off, whatever the request says", async () => {
    const calls = await launch({ ...settingsSaying(true), ...webView(false) });
    const before = sessions(calls).length;
    await fromPhone(ask({ provider: "claude", web: true, permissions: "auto" }));
    await waitFor(() => expect(answers(calls)).toHaveLength(1));
    expect(sessions(calls).length).toBe(before);
    expect(answers(calls)[0]).toMatchObject({ slot: null });
  });

  it("leaves a phone's chat on the default login, as before", async () => {
    project();
    const calls = await launch({}, { providers: true });
    const before = sessions(calls).length;
    await fromPhone(ask({ provider: "claude" }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect(started(calls).settings.account).toBeUndefined();
  });
});

describe("a chat a paired phone switches", () => {
  const firstSlot = (calls: Call[]) => String(sessions(calls)[0]?.[1]?.slot);

  it("goes to Auto when Settings let phones, leaving the project's Permissions as they were", async () => {
    const calls = await launch(settingsSaying(true));
    await quiet();
    await fromPhoneEvent("remote-set-permissions", { slot: firstSlot(calls), permissions: "auto" });
    await waitFor(() => expect(restarts(calls)).toHaveLength(1));
    expect(restarts(calls)[0][1]).toMatchObject({ slot: firstSlot(calls), mode: "auto" });
    await quiet();
    expect(JSON.parse(localStorage.getItem("settings.permissionsByFolder") ?? "{}")[FOLDER]).not.toBe("auto");
  });

  it("stays on Ask when Settings don't let phones use Auto, whatever the request says", async () => {
    const calls = await launch(settingsSaying(false));
    await quiet();
    await fromPhoneEvent("remote-set-permissions", { slot: firstSlot(calls), permissions: "auto" });
    await quiet();
    expect(restarts(calls)).toHaveLength(0);
  });

  it("is put on a preset the window has, without making it the project's, and not on one it hasn't", async () => {
    const calls = await launch();
    await quiet();
    await fromPhoneEvent("remote-set-preset", { slot: firstSlot(calls), preset: "made-up" });
    await quiet();
    expect(presetApplied(calls)).toHaveLength(0);
    await fromPhoneEvent("remote-set-preset", { slot: firstSlot(calls), preset: "max" });
    await waitFor(() => expect(presetApplied(calls)).toHaveLength(1));
    expect(presetApplied(calls)[0][1]).toMatchObject({ slot: firstSlot(calls), model: "opus" });
    await quiet();
    expect(JSON.parse(localStorage.getItem("settings.harnessByFolder") ?? "{}")[FOLDER]).toBeUndefined();
  });

  it("does nothing for a chat it doesn't have", async () => {
    const calls = await launch(settingsSaying(true));
    await quiet();
    await fromPhoneEvent("remote-set-permissions", { slot: "nope", permissions: "auto" });
    await fromPhoneEvent("remote-set-preset", { slot: "nope", preset: "max" });
    await quiet();
    expect(restarts(calls)).toHaveLength(0);
    expect(presetApplied(calls)).toHaveLength(0);
  });
});

describe("a chat a paired phone closes", () => {
  const firstSlot = (calls: Call[]) => String(sessions(calls)[0]?.[1]?.slot);
  const closed = (calls: Call[]) => calls.filter(([c]) => c === "close_session").map(([, a]) => a?.slot);

  it("is closed as the sidebar closes one", async () => {
    const calls = await launch();
    await quiet();
    await fromPhoneEvent("remote-close-chat", { slot: firstSlot(calls) });
    await waitFor(() => expect(closed(calls)).toContain(firstSlot(calls)));
  });

  it("does nothing for a chat it doesn't have", async () => {
    const calls = await launch();
    await quiet();
    await fromPhoneEvent("remote-close-chat", { slot: "nope" });
    await quiet();
    expect(closed(calls)).not.toContain("nope");
  });
});

describe("a chat a paired phone names", () => {
  const renamed = (calls: Call[]) => calls.filter(([c]) => c === "rename_session").map(([, a]) => a);
  const toWindow = (event: string, payload: unknown) => (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit(event, payload);

  it("is named as the History menu's Rename names one, by its session, once it has had a conversation", async () => {
    const calls = await launch();
    await fromPhone(ask());
    await waitFor(() => expect(answers(calls)).toHaveLength(1));
    await waitFor(() => expect(sent(calls).some((t) => t.includes("add a dark mode toggle"))).toBe(true));
    const slot = String(answers(calls)[0]?.slot);
    // (The conversation's id comes with the chat's first events, after the message is sent.)
    await quiet();
    await toWindow("remote-rename-chat", { slot, title: "Dark mode" });
    await waitFor(() => expect(renamed(calls)).toEqual([{ sessionId: `mock-${slot}`, title: "Dark mode" }]));
  });

  it("does nothing for a chat it doesn't have", async () => {
    const calls = await launch();
    await quiet();
    await toWindow("remote-rename-chat", { slot: "nope", title: "Dark mode" });
    await quiet();
    expect(renamed(calls)).toEqual([]);
  });
});

describe("a chat a paired phone starts or switches to Step by step", () => {
  const firstSlot = (calls: Call[]) => String(sessions(calls)[0]?.[1]?.slot);

  it("starts in Step by step when asked", async () => {
    const calls = await launch();
    const before = sessions(calls).length;
    await fromPhone(ask({ workflow: "steps" }));
    await waitFor(() => expect(sessions(calls).length).toBe(before + 1));
    expect((sessions(calls)[sessions(calls).length - 1]?.[1]?.settings as { mode: string }).mode).toBe("steps");
  });

  it("starts nothing as a team, and says why", async () => {
    const calls = await launch();
    const before = sessions(calls).length;
    await fromPhone(ask({ workflow: "team" }));
    await waitFor(() => expect(answers(calls)).toHaveLength(1));
    expect(sessions(calls).length).toBe(before);
    expect(answers(calls)[0]).toMatchObject({ slot: null, error: expect.stringContaining("only start a chat or Step by step") });
  });

  it("puts a chat on Step by step without making it the project's Workflow", async () => {
    const calls = await launch();
    await quiet();
    await fromPhoneEvent("remote-set-workflow", { slot: firstSlot(calls), workflow: "steps" });
    await waitFor(() => expect(restarts(calls)).toHaveLength(1));
    expect(restarts(calls)[0][1]).toMatchObject({ slot: firstSlot(calls), mode: "steps" });
    await quiet();
    expect(JSON.parse(localStorage.getItem("settings.workflowByFolder") ?? "{}")[FOLDER]).not.toBe("steps");
  });

  it("puts a chat on nothing it doesn't know", async () => {
    const calls = await launch();
    await quiet();
    await fromPhoneEvent("remote-set-workflow", { slot: firstSlot(calls), workflow: "team" });
    await quiet();
    expect(restarts(calls)).toHaveLength(0);
  });
});
