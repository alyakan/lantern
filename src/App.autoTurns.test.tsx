import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import type { SavedChat } from "./lib/restore";

vi.setConfig({ testTimeout: 60_000 });
configure({ asyncUtilTimeout: 20_000 });
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));
vi.mock("./components/FullDiff", () => ({ default: () => null }));

const FOLDER = "/Users/you/projects/acme-api";
const saved: SavedChat[] = [{ sessionId: "c0ffee", folder: FOLDER, title: "Coordinator", draft: "", active: true, orchestra: { role: "main", coordinator: true } }];
type Args = Record<string, any>;
const note = (n: number) => `[Lantern: thread "Login form" (w${n}) finished its turn.]`;

async function launch(kept?: { paused: boolean; waiting: string[] }) {
  const mock = await import("./dev/mockBackend");
  mock.installMockBackend({});
  mock.mockAutoTurnsSaved("c0ffee", kept);
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Args, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: [string, Args][] = [];
  const answer = internals.invoke;
  internals.invoke = async (cmd, args = {}, options) => {
    calls.push([cmd, args]);
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByText(/(chats were|chat was) open when Lantern closed/);
  fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
  const slot = await waitFor(() => {
    const s = calls.find(([c, a]) => c === "open_session" && a.sessionId === "c0ffee")?.[1].slot as string;
    expect(s).toBeTruthy();
    return s;
  });
  await screen.findByRole("button", { name: /^Coordinator, Claude, acme-api/ });
  const emit = (event: Args) => (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("ui-event", { slot, event });
  const notesSent = () => calls.filter(([c, a]) => c === "send_message" && a.notes).map(([, a]) => String(a.text));
  return { slot, emit, notesSent, used: () => mock.mockAutoTurnsUsed(slot) };
}

describe("a coordinator paused after 30 automatic turns", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  it("keeps its threads' notes, says so with a Continue button, and sends them once, in order, when the user continues", async () => {
    const { emit, notesSent } = await launch();
    await emit({ kind: "auto_paused", paused: true });
    await screen.findByText("Paused after 30 turns on its own. Continue?");
    await emit({ kind: "agent_wake", text: note(1) });
    await emit({ kind: "agent_wake", text: note(2) });
    await screen.findByText("Paused after 30 turns on its own. 2 notes from its threads wait. Continue?");
    await new Promise((r) => setTimeout(r, 300));
    expect(notesSent()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(notesSent()).toHaveLength(1));
    expect(notesSent()[0]).toContain(`${note(1)}\n\n${note(2)}`);
    await new Promise((r) => setTimeout(r, 300));
    expect(notesSent()).toHaveLength(1);
    expect(screen.queryByText(/^Paused after 30 turns/)).toBeNull();
  });

  it("keeps a note the Mac refused at the cap, and sends it with the ones after it on Continue", async () => {
    const { emit, notesSent, used } = await launch();
    used();
    await emit({ kind: "agent_wake", text: note(1) });
    // Tried once, refused: it waits, and the message it showed is taken back.
    await screen.findByText("Paused after 30 turns on its own. A note from its threads waits. Continue?");
    expect(notesSent()).toHaveLength(1);
    expect(screen.queryByText(note(1))).toBeNull();
    await emit({ kind: "agent_wake", text: note(2) });
    await screen.findByText("Paused after 30 turns on its own. 2 notes from its threads wait. Continue?");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(notesSent()).toHaveLength(2));
    expect(notesSent()[1]).toContain(`${note(1)}\n\n${note(2)}`);
    await new Promise((r) => setTimeout(r, 300));
    expect(notesSent()).toHaveLength(2);
  });
});
