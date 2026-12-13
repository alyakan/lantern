import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";

// These render the whole app against the mock backend, which a loaded CI runner can take longer than
// vitest's default 5 s to do.
vi.setConfig({ testTimeout: 60_000 });
// Their finds and waits take as long on such a runner: the default 1 s is for a component, not the whole app.
configure({ asyncUtilTimeout: 20_000 });

// The editor isn't needed here, and doesn't load in jsdom.
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));

const FOLDER = "/Users/you/projects/acme-api";

type Call = [string, Record<string, unknown> | undefined];

/** Opens the app on a project with an empty chat, recording every command it sends to the backend. */
async function launch(): Promise<Call[]> {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend();
  // The mock answers; this only listens, so what the window asks of the backend can be checked.
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: Call[] = [];
  const answer = internals.invoke;
  internals.invoke = (cmd, args, options) => {
    calls.push([cmd, args]);
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByRole("button", { name: /^Permissions: / });
  return calls;
}

const last = (calls: Call[], cmd: string) => [...calls].reverse().find(([c]) => c === cmd)?.[1];

async function choose(chip: RegExp, row: RegExp) {
  fireEvent.click(await screen.findByRole("button", { name: chip }));
  fireEvent.click(screen.getByRole("menuitemradio", { name: row }));
}

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
});

describe("Permissions and Workflow, under the box", () => {
  it("start a chat on Ask and Chat, with two chips where the mode chip was", async () => {
    await launch();
    expect(screen.getByRole("button", { name: "Permissions: Ask" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Workflow: Chat" })).toBeInTheDocument();
    expect(screen.queryByText(/Ask before actions|Auto-approve/)).toBeNull();
  });

  it("switch Permissions with a restart of the chat, and remember it for the project", async () => {
    const calls = await launch();
    await choose(/Permissions: Ask/, /^Auto/);
    await waitFor(() => expect(last(calls, "restart_session")).toMatchObject({ mode: "auto", autoApprove: false, team: null }));
    expect(await screen.findByRole("button", { name: "Permissions: Auto" })).toBeInTheDocument();
    await waitFor(() => expect(JSON.parse(localStorage.getItem("settings.permissionsByFolder") ?? "{}")).toEqual({ [FOLDER]: "auto" }));
  });

  it("keep Permissions when the Workflow changes: Step by step on Auto is auto-approve, Chat on Auto is the Auto mode", async () => {
    const calls = await launch();
    await choose(/Permissions: Ask/, /^Auto/);
    await choose(/Workflow: Chat/, /^Step by step/);
    await waitFor(() => expect(last(calls, "restart_session")).toMatchObject({ mode: "steps", autoApprove: true }));
    expect(screen.getByRole("button", { name: "Permissions: Auto" })).toBeInTheDocument();
    await choose(/Workflow: Step by step/, /^Chat/);
    await waitFor(() => expect(last(calls, "restart_session")).toMatchObject({ mode: "auto", autoApprove: false }));
    expect(screen.getByRole("button", { name: "Permissions: Auto" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("settings.workflowByFolder") ?? "{}")).toEqual({ [FOLDER]: "chat" });
  });

  it("show Step by step with no Auto-approve switch of its own", async () => {
    await launch();
    await choose(/Workflow: Chat/, /^Step by step/);
    await screen.findByRole("button", { name: "Workflow: Step by step" });
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(/Auto-approve/)).toBeNull();
  });

  it("offer Chat and Step by step only: any chat can start threads, so there is no Team to pick", async () => {
    await launch();
    fireEvent.click(await screen.findByRole("button", { name: "Workflow: Chat" }));
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(2);
    expect(screen.getByRole("menuitemradio", { name: /^Chat/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /^Step by step/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemradio", { name: /Team/ })).toBeNull();
  });
});

describe("what older versions saved", () => {
  it("a project that had Step by step with auto-approve on opens in Step by step, on Auto", async () => {
    localStorage.setItem("settings.modeByFolder", JSON.stringify({ [FOLDER]: "steps" }));
    localStorage.setItem("settings.autoApproveByFolder", JSON.stringify({ [FOLDER]: true }));
    const calls = await launch();
    expect(await screen.findByRole("button", { name: "Permissions: Auto" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Workflow: Step by step" })).toBeInTheDocument();
    const started = calls.filter(([c]) => c === "start_session").pop()![1] as { settings: Record<string, unknown> };
    expect(started.settings).toMatchObject({ mode: "steps", auto_approve: true });
    // The old keys are gone.
    expect(localStorage.getItem("settings.modeByFolder")).toBeNull();
    expect(localStorage.getItem("settings.autoApproveByFolder")).toBeNull();
  });

  it("a project saved on Team opens on Chat, a chat that can start threads", async () => {
    localStorage.setItem("settings.workflowByFolder", JSON.stringify({ [FOLDER]: "team" }));
    const calls = await launch();
    expect(await screen.findByRole("button", { name: "Workflow: Chat" })).toBeInTheDocument();
    const started = calls.filter(([c]) => c === "start_session").pop()![1] as { settings: Record<string, unknown> };
    expect(started.settings).toMatchObject({ orchestrator: true });
    expect(JSON.parse(localStorage.getItem("settings.workflowByFolder") ?? "{}")).toEqual({ [FOLDER]: "chat" });
  });
});
