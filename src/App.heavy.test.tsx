import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";

// These render the whole app against the mock backend, which a loaded CI runner can take longer than
// vitest's default 5 s to do.
vi.setConfig({ testTimeout: 60_000 });
configure({ asyncUtilTimeout: 20_000 });

// The editor isn't needed here, and doesn't load in jsdom.
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));

const FOLDER = "/Users/you/projects/acme-api";
const LINE = "Waiting for another build to finish";

type Call = [string, Record<string, unknown> | undefined];

/** Opens the app on a project, recording every command it sends; `waiting` names the chats the backend says are waiting,
 * and `refuses` says which changes of the setting it can't make. */
async function launch(waiting: (slots: string[]) => string[] = () => [], refuses: (on: unknown) => boolean = () => false): Promise<Call[]> {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend();
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: Call[] = [];
  const slots = new Set<string>();
  const answer = internals.invoke;
  internals.invoke = (cmd, args, options) => {
    calls.push([cmd, args]);
    if (typeof args?.slot === "string") slots.add(args.slot);
    if (cmd === "heavy_turns_waiting") return Promise.resolve(waiting([...slots]));
    if (cmd === "set_heavy_turns" && refuses(args?.on)) return Promise.reject("Couldn't change whether heavy jobs take turns: disk full");
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByRole("button", { name: /^Permissions: / });
  return calls;
}

const calledWith = (calls: Call[], cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  window.history.replaceState({}, "", "/");
});

describe("heavy jobs take turns", () => {
  it("is on by default, and Settings turns it off", async () => {
    const calls = await launch();
    await waitFor(() => expect(calledWith(calls, "set_heavy_turns")).toEqual([{ on: true }]));
    fireEvent.click(screen.getByRole("button", { name: /^Settings/ }));
    const box = await screen.findByRole("checkbox", { name: "Heavy jobs take turns" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(calledWith(calls, "set_heavy_turns").pop()).toEqual({ on: false }));
    expect(JSON.parse(localStorage.getItem("settings.heavyTurns") ?? "null")).toBe(false);
  });

  it("puts the switch back and says why when the Mac can't change it", async () => {
    const calls = await launch(undefined, (on) => on === false);
    await waitFor(() => expect(calledWith(calls, "set_heavy_turns")).toEqual([{ on: true }]));
    fireEvent.click(screen.getByRole("button", { name: /^Settings/ }));
    const box = await screen.findByRole("checkbox", { name: "Heavy jobs take turns" });
    fireEvent.click(box);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't change whether heavy jobs take turns: disk full");
    expect(box).toBeChecked();
    expect(JSON.parse(localStorage.getItem("settings.heavyTurns") ?? "null")).toBe(true);
    expect(calledWith(calls, "set_heavy_turns")).toEqual([{ on: true }, { on: false }]);
  });

  it("says the chat is waiting its turn, and only that chat", async () => {
    let held = true;
    await launch((slots) => (held ? slots : []));
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "run the tests" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText(LINE)).toBeInTheDocument();
    held = false;
    await waitFor(() => expect(screen.queryByText(LINE)).toBeNull());
  });
});
