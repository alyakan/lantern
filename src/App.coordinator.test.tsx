import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import type { SavedChat } from "./lib/restore";

// These render the whole app against the mock backend, which a loaded CI runner can take longer than vitest's default 5 s to do.
vi.setConfig({ testTimeout: 60_000 });
configure({ asyncUtilTimeout: 20_000 });

// The editor isn't needed here, and doesn't load in jsdom.
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));

const FOLDER = "/Users/you/projects/acme-api";
const OTHER = "/Users/you/projects/web-dashboard";
// The chat on screen is in another project, so every chat of acme-api comes back asleep: the usual state of a project.
const lastTime: SavedChat[] = [
  { sessionId: "9b7e01", folder: FOLDER, title: "Retry transient fetch errors", draft: "", active: false },
  { sessionId: "5d2f44", folder: FOLDER, title: "Rename the config keys", draft: "", active: false },
  { sessionId: "3f1c2a", folder: OTHER, title: "Fix the login redirect", draft: "", active: true },
];

type Call = [string, Record<string, unknown> | undefined];

async function launch(): Promise<Call[]> {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend({});
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: Call[] = [];
  const answer = internals.invoke;
  internals.invoke = (cmd, args, options) => {
    calls.push([cmd, args]);
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByText(/(chats were|chat was) open when Lantern closed/);
  return calls;
}

const mockEmit = (event: string, payload?: unknown) => (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit(event, payload);

describe("Start a coordinator in a project whose chats are all asleep", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(OTHER));
    localStorage.setItem("session.openChats", JSON.stringify(lastTime));
  });

  it("moves every asleep chat under it without waking one, and each joins as a thread when it wakes", async () => {
    const calls = await launch();
    const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a as Record<string, any>);
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    // Only the chat on screen runs; the two of acme-api are asleep in the sidebar.
    expect(sent("open_session").map((a) => a.sessionId)).toEqual(["3f1c2a"]);

    await mockEmit("remote-start-coordinator", FOLDER);
    await waitFor(() => expect(sent("start_session").some((a) => a.settings?.coordinator)).toBe(true));
    const coordinator = sent("start_session").find((a) => a.settings?.coordinator)!.slot as string;
    // Moved, not woken: no claude was started for them, and the backend wasn't asked to adopt a chat that isn't running. It was
    // told they are there, asleep, so the coordinator can list them, read them, and have a message wake the one it is for.
    await waitFor(() => expect(sent("orchestra_adopt_asleep")).toHaveLength(2));
    expect(sent("orchestra_adopt_chat")).toEqual([]);
    expect(sent("orchestra_adopt_asleep").map((a) => [a.main, a.sessionId, a.folder, a.userChat])).toEqual([
      [coordinator, "9b7e01", FOLDER, true],
      [coordinator, "5d2f44", FOLDER, true],
    ]);
    expect(sent("open_session").map((a) => a.sessionId)).toEqual(["3f1c2a"]);

    // They are threads of the coordinator in what is saved for the next launch... (the coordinator has no conversation yet,
    // so they are saved as chats of their own until it has one)
    const saved = (): SavedChat[] => JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
    expect(saved().filter((c) => c.folder === FOLDER).map((c) => c.sessionId).sort()).toEqual(["5d2f44", "9b7e01"]);

    // ...and opening one wakes it by itself, as an adopted thread of the coordinator (its Permissions capped by the backend).
    // The project's sidebar heads it with "Coordinator" (not its first turn's summary); the two chats are its threads, listed
    // under it as Claude's projects list them.
    fireEvent.click(await screen.findByRole("button", { name: /^Coordinator, Claude, acme-api/ }));
    // Folded until its chevron is pressed.
    expect(screen.queryByRole("list", { name: "Threads in Coordinator" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Show the threads of Coordinator" }));
    const threads = await screen.findByRole("list", { name: "Threads in Coordinator" });
    expect(within(threads).getAllByRole("button", { name: /^(Rename the config keys|Retry transient fetch errors), Claude/ })).toHaveLength(2);
    fireEvent.click(within(threads).getByRole("button", { name: /^Rename the config keys, Claude/ }));
    await waitFor(() => expect(sent("open_session").map((a) => a.sessionId)).toEqual(["3f1c2a", "5d2f44"]));
    const woken = sent("open_session").find((a) => a.sessionId === "5d2f44")!;
    expect(woken.settings.worker).toMatchObject({ parent: coordinator, name: "Rename the config keys", adopted: true, shared: true });
    // The other one stays asleep: waking a thread doesn't wake its siblings.
    expect(sent("open_session").map((a) => a.sessionId)).not.toContain("9b7e01");
  });
});

describe("waking a coordinator", () => {
  // The coordinator and two threads, saved as they were: all asleep (the chat on screen is in another project).
  const thread = (sessionId: string, title: string): SavedChat => ({
    sessionId,
    folder: FOLDER,
    title,
    draft: "",
    active: false,
    orchestra: { role: "worker", name: title, parentSession: "c0ffee", branch: null, base: null, isolation: "shared", adopted: true },
  });
  const saved: SavedChat[] = [
    { sessionId: "c0ffee", folder: FOLDER, title: "Coordinator", draft: "", active: false, orchestra: { role: "main", coordinator: true } },
    thread("9b7e01", "Retry transient fetch errors"),
    thread("5d2f44", "Rename the config keys"),
    { sessionId: "3f1c2a", folder: OTHER, title: "Fix the login redirect", draft: "", active: true },
  ];

  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(OTHER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  it("wakes the coordinator alone and lists its asleep threads for it; a thread wakes when it is opened", async () => {
    const calls = await launch();
    const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a as Record<string, any>);
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    // Restore all starts the chat on screen only: the coordinator and its threads are asleep.
    expect(sent("open_session").map((a) => a.sessionId)).toEqual(["3f1c2a"]);
    expect(sent("orchestra_adopt_asleep")).toEqual([]);

    fireEvent.click(await screen.findByRole("button", { name: /^Coordinator, Claude, acme-api/ }));
    await waitFor(() => expect(sent("open_session").map((a) => a.sessionId)).toEqual(["3f1c2a", "c0ffee"]));
    // The threads were not started with it: they are on its list as asleep (name, folder, conversation), and that is all.
    await waitFor(() => expect(sent("orchestra_adopt_asleep")).toHaveLength(2));
    const coordinator = sent("open_session").find((a) => a.sessionId === "c0ffee")!.slot;
    expect(sent("orchestra_adopt_asleep").map((a) => [a.main, a.sessionId, a.name, a.userChat]).sort()).toEqual([
      [coordinator, "5d2f44", "Rename the config keys", true],
      [coordinator, "9b7e01", "Retry transient fetch errors", true],
    ]);
    await new Promise((r) => setTimeout(r, 500));
    expect(sent("open_session").map((a) => a.sessionId)).toEqual(["3f1c2a", "c0ffee"]);

    // The coordinator's pane opens on its Threads, as Claude's projects do, with both threads on it.
    expect(await screen.findByRole("tab", { name: /^Threads/ })).toHaveAttribute("aria-selected", "true");
    const pane = screen.getByRole("tabpanel", { name: /^Threads/ });
    expect(within(pane).getByRole("article", { name: "Rename the config keys" })).toBeInTheDocument();
    expect(within(pane).getByRole("article", { name: "Retry transient fetch errors" })).toBeInTheDocument();

    // Opening one wakes that one, as a thread of the coordinator; the other stays asleep.
    // Folded until its chevron is pressed.
    expect(screen.queryByRole("list", { name: "Threads in Coordinator" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Show the threads of Coordinator" }));
    const threads = await screen.findByRole("list", { name: "Threads in Coordinator" });
    fireEvent.click(within(threads).getByRole("button", { name: /^Rename the config keys, Claude/ }));
    await waitFor(() => expect(sent("open_session").map((a) => a.sessionId)).toEqual(["3f1c2a", "c0ffee", "5d2f44"]));
    expect(sent("open_session").find((a) => a.sessionId === "5d2f44")!.settings.worker).toMatchObject({ parent: coordinator, adopted: true });
  });
});
