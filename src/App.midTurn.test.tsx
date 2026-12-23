import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import { CONTINUE_TEXT } from "./lib/pendingSwitch";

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
  await screen.findByRole("button", { name: /^Permissions: / });
  await waitFor(() => expect(calls.some(([c]) => c === "start_session")).toBe(true));
  return calls;
}

const of = (calls: Call[], cmd: string) => calls.filter(([c]) => c === cmd);
const sent = (calls: Call[]) => of(calls, "send_message").map(([, a]) => String(a?.text));
const chat = () => document.querySelector(".chat") as HTMLElement;
const box = () => screen.getByRole("textbox", { name: "Message to Claude" });

function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
}

/** A turn that works until it is stopped. */
async function startWorking(calls: Call[]) {
  await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
  type("keep going until done");
  await waitFor(() => expect(sent(calls)).toHaveLength(1));
  await screen.findByRole("button", { name: "Stop" });
}

async function pick(chip: RegExp, row: RegExp) {
  const find = () => within(document.querySelector(".composer-meta") as HTMLElement).getByRole("button", { name: chip });
  await waitFor(() => expect(find()).toBeEnabled());
  await waitFor(() => {
    if (find().getAttribute("aria-expanded") !== "true") fireEvent.click(find());
    fireEvent.click(screen.getByRole("menuitemradio", { name: row }));
  });
}

// A mock turn a test started runs on after it, and its events would land in the next test's chat: let it end.
afterEach(() => new Promise((r) => setTimeout(r, 1500)));

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  window.history.replaceState({}, "", "/");
});

describe("sending from the Mac while Claude works", () => {
  it("sends at once, draws it once, and Stop and send on its row has Claude take it up next", async () => {
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sent(calls)).toEqual(["keep going until done", "and add tests"]));
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
    expect(within(chat()).getAllByText("and add tests")).toHaveLength(1);
    expect(of(calls, "interrupt")).toHaveLength(0);

    fireEvent.click(within(chat()).getByRole("button", { name: "Stop and send" }));
    await waitFor(() => expect(of(calls, "interrupt")).toHaveLength(1));
    expect(of(calls, "interrupt")[0][1]).toMatchObject({ byUser: true });
    await within(chat()).findByText("Got it: I'll cover that too.");
    expect(within(chat()).getAllByText("and add tests")).toHaveLength(1);
    expect(within(chat()).queryByText("Claude followed up on its own")).toBeNull();
    expect(within(chat()).queryByRole("button", { name: "Stop and send" })).toBeNull();
    expect(sent(calls)).toHaveLength(2);
  });

  it("lets Ask Claude in the Storage panel send to a working chat, once", async () => {
    const calls = await launch();
    await startWorking(calls);
    fireEvent.click(screen.getByRole("button", { name: /^Storage/ }));
    const ask = () => screen.getByRole("button", { name: /^Ask Claude( to scan and suggest)?$/ });
    await waitFor(() => expect(ask()).toBeEnabled());
    fireEvent.click(ask());
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    expect(sent(calls)[1]).toContain("Free up disk space");
    expect(ask()).toBeDisabled();
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
  });

  it("holds it while a change of settings waits for the turn to end", async () => {
    const calls = await launch();
    await startWorking(calls);
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "When it finishes" }));
    await screen.findByText(/once Claude finishes/);
    type("and add tests");
    const queue = await screen.findByLabelText("Queued messages");
    expect(within(queue).getByText("and add tests")).toBeInTheDocument();
    expect(sent(calls)).toHaveLength(1);
  });

  it("says it once when a change waits for the turn and the user stops the one before it", async () => {
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "When it finishes" }));
    await screen.findByText(/once Claude finishes/);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(of(calls, "restart_session")).toHaveLength(1), { timeout: 20_000 });
    // It was taken up as its own turn before the restart: said once.
    await within(chat()).findByText("Got it: I'll cover that too.");
    expect(sent(calls).filter((t) => t.includes("and add tests"))).toHaveLength(1);
  });

  it("resends one Claude hadn't taken up when Apply now restarts it", async () => {
    window.history.replaceState({}, "", "/?slowinit");
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Apply now" }));
    await waitFor(() => expect(of(calls, "restart_session")).toHaveLength(1));
    await waitFor(() => expect(sent(calls).some((t) => t.includes(CONTINUE_TEXT) && t.includes("and add tests"))).toBe(true));
    expect(sent(calls)).toHaveLength(3);
  });

  it("stops the turn that took it up too when Apply now was asked, and tells Claude to carry on", async () => {
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Apply now" }));
    await waitFor(() => expect(of(calls, "restart_session")).toHaveLength(1));
    await waitFor(() => expect(sent(calls).some((t) => t.includes(CONTINUE_TEXT))).toBe(true));
    // Claude has it already, in the turn that was stopped: not said twice.
    expect(sent(calls).filter((t) => t.includes("and add tests"))).toHaveLength(1);
  });
});
