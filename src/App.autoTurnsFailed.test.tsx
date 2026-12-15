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
const note = `[Lantern: thread "Login form" (w1) finished its turn.]`;

describe("a coordinator whose threads' notes couldn't be sent", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  // The Mac keeps the notes when their message fails (lib::send_auto); the window keeps them too, so they go once the chat runs
  // again instead of only after a reload.
  it("keeps them, as the Mac does, and sends them once it is restarted", async () => {
    const mock = await import("./dev/mockBackend");
    mock.installMockBackend({});
    mock.mockAutoTurnsSaved("c0ffee", undefined);
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Args, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const calls: [string, Args][] = [];
    const answer = internals.invoke;
    let down = true;
    internals.invoke = async (cmd, args = {}, options) => {
      calls.push([cmd, args]);
      // Its agent is down: the first message of notes fails, as send_text does when claude has exited.
      if (cmd === "send_message" && args.notes && down) {
        down = false;
        return Promise.reject("The agent stopped");
      }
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
    const notesSent = () => calls.filter(([c, a]) => c === "send_message" && a.notes && a.slot === slot).map(([, a]) => String(a.text));
    await (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("ui-event", { slot, event: { kind: "agent_wake", text: note } });
    await waitFor(() => expect(notesSent()).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "Restart chat" }));
    await waitFor(() => expect(notesSent()).toHaveLength(2));
    expect(notesSent()[1]).toContain(note);
  });
});
