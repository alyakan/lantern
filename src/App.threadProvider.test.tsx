import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import { CONTINUE_TEXT } from "./lib/pendingSwitch";
import type { SavedChat } from "./lib/restore";

vi.setConfig({ testTimeout: 60_000 });
configure({ asyncUtilTimeout: 20_000 });
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));
vi.mock("./components/FullDiff", () => ({ default: () => null }));

/** A thread's provider, model and effort, changed at the Mac or from a phone: its own, and kept through sleep and a restart. */

const FOLDER = "/Users/you/projects/acme-api";
const THREAD = "9b7e01";
const saved: SavedChat[] = [
  { sessionId: "c0ffee", folder: FOLDER, title: "Coordinator", draft: "", active: true, orchestra: { role: "main", coordinator: true } },
  { sessionId: THREAD, folder: FOLDER, title: "Login form", draft: "", active: false, orchestra: { role: "worker", name: "Login form", parentSession: "c0ffee", branch: null, base: null, isolation: "shared", model: "haiku" } },
];

type Args = Record<string, any>;
const stored = <T,>(key: string): T | null => JSON.parse(localStorage.getItem(key) ?? "null");
const emit = (event: string, payload: unknown) => (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit(event, payload);

/** Restores the coordinator and opens its thread. `on`: the provider the backend says the thread's conversation runs on. */
async function launch(on = "claude") {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend({ providers: true });
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Args, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: [string, Args][] = [];
  const answer = internals.invoke;
  internals.invoke = async (cmd, args = {}, options) => {
    calls.push([cmd, args]);
    // (Not the mock's: the reply it plays would go on into the next test.)
    if (cmd === "send_message") return 1;
    if (cmd === "conversation_metadata") return args.sessionId === THREAD ? on : "claude";
    return answer(cmd, args, options);
  };
  const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);
  const slotOf = (id: string) => sent("open_session").find((a) => a.sessionId === id)?.slot as string;
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByText(/(chats were|chat was) open when Lantern closed/);
  fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
  await waitFor(() => expect(slotOf("c0ffee")).toBeTruthy());
  fireEvent.click(await screen.findByRole("button", { name: "Show the threads of Coordinator" }));
  fireEvent.click(within(screen.getByRole("list", { name: "Threads in Coordinator" })).getByRole("button", { name: /^Login form,/ }));
  await waitFor(() => expect(slotOf(THREAD)).toBeTruthy());
  await waitFor(() => expect(modelChip()).not.toBeDisabled());
  return { sent, slot: slotOf(THREAD) };
}

const modelChip = () => document.querySelector<HTMLElement>(".model-button")!;
/** The provider is a row in the model chip's menu. */
async function pickProvider(row: RegExp) {
  await waitFor(() => expect(modelChip()).not.toBeDisabled());
  fireEvent.click(modelChip());
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Provider/ }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: row }));
}
const chipSays = (text: RegExp) => waitFor(() => expect(modelChip().title).toMatch(text));
async function pick(chip: () => HTMLElement, row: RegExp) {
  await waitFor(() => expect(chip()).not.toBeDisabled());
  fireEvent.click(chip());
  fireEvent.click((await screen.findAllByRole("menuitemradio", { name: row }))[0]);
}
const changes = (sent: (cmd: string) => Args[], slot: string) => sent("conversation_settings").filter((a) => a.slot === slot && a.change).map((a) => a.change);

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  localStorage.setItem("settings.model", JSON.stringify("sonnet"));
  localStorage.setItem("settings.effort", JSON.stringify("medium"));
  localStorage.setItem("settings.providerPrefs", JSON.stringify({ codex: { model: "o3", effort: "high" } }));
  localStorage.setItem("settings.providerByFolder", JSON.stringify({ [FOLDER]: "claude" }));
  localStorage.setItem("session.openChats", JSON.stringify(saved));
});
afterEach(cleanup);

/** Nothing of the app's or the project's own choices moved with the thread's. */
const defaultsUntouched = () => {
  expect(stored("settings.model")).toBe("sonnet");
  expect(stored("settings.effort")).toBe("medium");
  expect(stored("settings.providerPrefs")).toEqual({ codex: { model: "o3", effort: "high" } });
  expect(stored("settings.providerByFolder")).toEqual({ [FOLDER]: "claude" });
  expect(stored<{ id: string }[]>("settings.harnessPresets")?.some((p) => p.id === "custom") ?? false).toBe(false);
};

describe("a thread's provider, changed at the Mac", () => {
  it("moves that thread, in place, and not the project's next chats nor the app's models", async () => {
    const { sent, slot } = await launch();
    await pickProvider(/Codex/);
    await waitFor(() => expect(changes(sent, slot)).toEqual([{ provider: "codex", model: "o3", effort: "high" }]));
    await screen.findByTitle(/Runs on Codex/);
    // The same chat: nothing was started or opened again for it, and it is under its coordinator still.
    expect(sent("start_session").filter((a) => a.slot === slot)).toHaveLength(0);
    expect(sent("open_session").filter((a) => a.slot === slot)).toHaveLength(1);
    expect(within(screen.getByRole("list", { name: "Threads in Coordinator" })).getByRole("button", { name: /^Login form,/ })).toBeTruthy();
    await chipSays(/o3/);
    defaultsUntouched();
    // Another model there is the thread's own too: Codex's own for other chats stays.
    await pick(modelChip, /^gpt-5-codex/);
    await waitFor(() => expect(sent("set_model")).toEqual([{ slot, model: "gpt-5-codex" }]));
    await chipSays(/gpt-5-codex/);
    defaultsUntouched();
  });

  it("changes its model and effort alone, on its project's preset too, which stays as it is", async () => {
    localStorage.setItem("settings.harnessByFolder", JSON.stringify({ [FOLDER]: "balanced" }));
    const { sent, slot } = await launch();
    await pick(modelChip, /^Opus/);
    await waitFor(() => expect(sent("set_model")).toEqual([{ slot, model: "opus" }]));
    await pick(modelChip, /^Low/);
    await waitFor(() => expect(sent("restart_session").filter((a) => a.slot === slot)).toHaveLength(1));
    expect(sent("restart_session")[0]).toMatchObject({ effort: "low" });
    await chipSays(/Opus.*Low|Low.*Opus/);
    expect(sent("apply_preset")).toHaveLength(0);
    expect(stored<Record<string, string>>("settings.harnessByFolder")?.[FOLDER]).toBe("balanced");
    defaultsUntouched();
  });
});

describe("a thread's settings, changed from a phone", () => {
  it("are the thread's own when the backend changed them in place", async () => {
    const { slot } = await launch();
    const info = { id: "claude", capabilities: { supports_auto_mode: true, supports_advisor: true, reports_cost_usd: true, supports_skills: true, supports_effort: true, model_switchable: true, supports_lantern_tools: true, can_lead_team: true, phone_approvals: true } };
    await emit("conversation-configured", { slot, provider: info, moved: false, mode: "ask", autoApprove: false, model: "opus", effort: "high" });
    await chipSays(/Opus.*High/);
    defaultsUntouched();
  });

  it("leave the thread's preset behind when the provider changed, for its next start too", async () => {
    localStorage.setItem("settings.harnessByFolder", JSON.stringify({ [FOLDER]: "balanced" }));
    const { slot } = await launch();
    await waitFor(() => expect(stored<Record<string, string>>("settings.harnessBySession")?.[THREAD]).toBe("balanced"));
    const codex = { id: "codex", capabilities: { supports_auto_mode: false, supports_advisor: false, reports_cost_usd: false, supports_skills: false, supports_effort: true, model_switchable: true, supports_lantern_tools: true, can_lead_team: true, phone_approvals: false } };
    // The window may hear of the new provider before the change itself.
    await emit("ui-event", { slot, event: { kind: "provider_changed", provider: codex, key: "codex" } });
    await screen.findByTitle(/Runs on Codex/);
    await emit("conversation-configured", { slot, provider: codex, moved: true, mode: "ask", autoApprove: false, model: null, effort: null });
    await waitFor(() => expect(stored<Record<string, string>>("settings.harnessBySession")?.[THREAD]).toBe("default"));
    expect(stored<Record<string, string>>("settings.harnessByFolder")?.[FOLDER]).toBe("balanced");
    defaultsUntouched();
  });

  it("wait for a working thread: now stops it as a switch, changes it, and has it carry on", async () => {
    const { sent, slot } = await launch();
    await emit("ui-event", { slot, event: { kind: "thinking", parent: null } });
    await screen.findByRole("button", { name: "Stop" });
    await emit("remote-queue-switch", { slot, change: { conversation: { provider: "codex" } }, when: "now" });
    await waitFor(() => expect(sent("interrupt")).toEqual([{ slot, byUser: false, switching: true }]));
    expect(changes(sent, slot)).toEqual([]);
    await emit("ui-event", { slot, event: { kind: "turn_done", is_error: true, result: null, cost_usd: 0, duration_ms: 1, auth_hint: false, denied: 0, context_window: 200_000 } });
    await waitFor(() => expect(changes(sent, slot)).toEqual([{ provider: "codex" }]));
    await waitFor(() => expect(sent("send_message").filter((a) => a.slot === slot && String(a.text).includes(CONTINUE_TEXT))).toHaveLength(1));
    defaultsUntouched();
  });

  it("wait for a working thread to finish, with nothing stopped", async () => {
    const { sent, slot } = await launch();
    await emit("ui-event", { slot, event: { kind: "thinking", parent: null } });
    await screen.findByRole("button", { name: "Stop" });
    await emit("remote-queue-switch", { slot, change: { conversation: { model: "opus" } }, when: "finished" });
    await screen.findByText(/opus once Claude finishes/i);
    expect(changes(sent, slot)).toEqual([]);
    await emit("ui-event", { slot, event: { kind: "turn_done", is_error: false, result: "Done", cost_usd: 0, duration_ms: 1, auth_hint: false, denied: 0, context_window: 200_000 } });
    await waitFor(() => expect(changes(sent, slot)).toEqual([{ model: "opus" }]));
    expect(sent("interrupt")).toHaveLength(0);
    expect(sent("send_message").filter((a) => a.slot === slot)).toHaveLength(0);
  });
});

describe("a moved thread after Lantern was closed", () => {
  it("comes back on the provider, model and effort it was moved to", async () => {
    const first = await launch();
    await pickProvider(/Codex/);
    await screen.findByTitle(/Runs on Codex/);
    await pick(modelChip, /^gpt-5-codex/);
    await chipSays(/gpt-5-codex/);
    expect(first.slot).toBeTruthy();
    cleanup();
    // (Its listeners let go a tick later, through the mocks.)
    await new Promise((done) => setTimeout(done));
    vi.resetModules();
    clearMocks();
    // What the window saved of the chats and the app's choices; its layout is the test's to start afresh.
    for (const key of Object.keys(localStorage)) if (!key.startsWith("settings.")) localStorage.removeItem(key);
    localStorage.setItem("session.openChats", JSON.stringify(saved));
    const { sent, slot } = await launch("codex");
    const opened = sent("open_session").find((a) => a.slot === slot)!;
    expect(opened.settings).toMatchObject({ provider: "codex", model: "gpt-5-codex", effort: "high", worker: { name: "Login form" } });
    await screen.findByTitle(/Runs on Codex/);
    await chipSays(/gpt-5-codex/);
    defaultsUntouched();
  });
});
