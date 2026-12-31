import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import type { SavedChat } from "./lib/restore";
import { ALLOW_ARRIVE_MS } from "./components/PermissionCard";
import { chooseIn } from "./dev/chooseIn";

// A thread open in the side panel beside its chat: two live chats, and nothing typed, stopped or answered in one may reach
// the other.
vi.setConfig({ testTimeout: 60_000 });
configure({ asyncUtilTimeout: 20_000 });
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark", addProjectLibs: () => () => {} }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, Editor: () => null, DiffEditor: () => null, loader: { config: () => {} } }));
vi.mock("./components/FullDiff", () => ({ default: () => null }));
// (There is no canvas here to shrink a picture with.)
vi.mock("./lib/images", async (actual) => ({ ...(await actual<typeof import("./lib/images")>()), shrinkImage: async () => ({ media_type: "image/png", data: "iVBORw0KGgo=" }) }));

const FOLDER = "/Users/you/projects/acme-api";
const thread = (sessionId: string, title: string): SavedChat => ({
  sessionId,
  folder: FOLDER,
  title,
  draft: "",
  active: false,
  orchestra: { role: "worker", name: title, parentSession: "c0ffee", branch: null, base: null, isolation: "shared", adopted: true },
});
const saved: SavedChat[] = [
  { sessionId: "c0ffee", folder: FOLDER, title: "Coordinator", draft: "", active: true, orchestra: { role: "main", coordinator: true } },
  thread("9b7e01", "Login form"),
  thread("5d2f44", "API docs"),
];

type Args = Record<string, any>;

async function launch() {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend({});
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Args, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: [string, Args][] = [];
  const answer = internals.invoke;
  internals.invoke = async (cmd, args = {}, options) => {
    calls.push([cmd, args]);
    // (Not the mock's: the reply it plays would go on into the next test.)
    if (cmd === "send_message") return 1;
    if (cmd === "respond_permission" || cmd === "interrupt") return undefined;
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByText(/(chats were|chat was) open when Lantern closed/);
  fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
  const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);
  const slotOf = (sessionId: string) => sent("open_session").find((a) => a.sessionId === sessionId)?.slot as string;
  await waitFor(() => expect(slotOf("c0ffee")).toBeTruthy());
  await screen.findAllByText("Should the backoff have jitter so clients don't retry in lockstep?");
  const emit = (slot: string, event: Args) => act(async () => void (await (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("ui-event", { slot, event })));
  return { sent, slotOf, emit };
}

const side = () => document.querySelector<HTMLElement>('[data-pane="side"]');
const main = () => document.querySelector<HTMLElement>('[data-pane="main"]')!;
const box = (pane: HTMLElement) => pane.querySelector<HTMLTextAreaElement>(".composer-box textarea")!;
const type = (pane: HTMLElement, text: string) => {
  fireEvent.change(box(pane), { target: { value: text } });
  fireEvent.keyDown(box(pane), { key: "Enter" });
};
const request = (id: string, command: string) => ({ kind: "permission_requested", request_id: id, tool_name: "Bash", input: { command } });
const asks = () => within(main()).queryByRole("region", { name: "A thread needs you" });
/** Long enough for a request to have been seen: an Escape pressed sooner was on its way before it, and denies nothing. */
const seen = async () => {
  // Drawn first (events are drawn a frame at a time, and `act` holds the drawing until it ends), then left up.
  await act(() => new Promise((r) => setTimeout(r, 60)));
  await act(() => new Promise((r) => setTimeout(r, ALLOW_ARRIVE_MS + 50)));
};

async function openThread(name = "Login form") {
  const row = async () => screen.queryByRole("button", { name: `Open ${name}` });
  if (!(await row())) fireEvent.click(await screen.findByRole("button", { name: /Show them in the side pane/ }));
  fireEvent.click(await screen.findByRole("button", { name: `Open ${name}` }));
  await waitFor(() => expect(side()).not.toBeNull());
  // Its box, or a request waiting where the box is.
  await waitFor(() => expect(box(side()!)?.disabled === false || !!side()!.querySelector(".question-dock-wrap")).toBe(true));
  return side()!;
}

describe("a thread open beside its chat", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  it("has a box of its own, and what is typed goes only to the chat it was typed in", async () => {
    const { sent, slotOf } = await launch();
    const pane = await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    const own = slotOf("9b7e01");
    // The chat that started it stays where it was, its box with it.
    expect(box(main()).placeholder).toMatch(/coordinator/i);
    expect(box(pane).placeholder).toBe("Reply in thread");
    fireEvent.change(box(main()), { target: { value: "half for the coordinator" } });
    type(pane, "for the thread");
    await waitFor(() => expect(sent("send_message").map((a) => [a.slot, a.text])).toEqual([[own, "for the thread"]]));
    expect(box(main()).value).toBe("half for the coordinator");
    type(main(), "for the coordinator");
    await waitFor(() => expect(sent("send_message").map((a) => [a.slot, a.text])).toEqual([[own, "for the thread"], [lead, "for the coordinator"]]));

    // Both work now: each stop button, and ⌘. from each box, stops its own chat only.
    fireEvent.click(await within(side()!).findByRole("button", { name: /^Stop/ }));
    expect(sent("interrupt").map((a) => a.slot)).toEqual([own]);
    act(() => box(main()).focus());
    fireEvent.keyDown(box(main()), { key: ".", metaKey: true });
    expect(sent("interrupt").map((a) => a.slot)).toEqual([own, lead]);
  });

  it("links a thread its coordinator names by id, which opens it here, and leaves an unknown id and the stored words alone", async () => {
    const { sent, slotOf, emit } = await launch();
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const own = slotOf("9b7e01");
    await emit(slotOf("c0ffee"), { kind: "assistant_text", parent: null, block_id: "m1:0", text: `${own} is done, and w77 is a stray.` });
    const link = await within(main()).findByRole("link", { name: "Login form" });
    expect(link.closest("p")!.textContent).toBe("Login form is done, and w77 is a stray.");
    // Back at the list, the link brings the thread up again.
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    await waitFor(() => expect(side()).toBeNull());
    fireEvent.click(link);
    await waitFor(() => expect(within(side()!).getByRole("heading", { name: /Login form/ })).toBeInTheDocument());
    // What the thread says names its siblings, and itself, the same way.
    await emit(own, { kind: "assistant_text", parent: null, block_id: "m2:0", text: `This is ${own}.` });
    expect(await within(side()!).findByRole("link", { name: "Login form" })).toBeInTheDocument();
    expect(sent("send_message")).toEqual([]);
  });

  it("answers each docked request for its own chat, by button and by ⌘⏎, and asks a thread's only once", async () => {
    const { sent, slotOf, emit } = await launch();
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    const own = slotOf("9b7e01");
    await emit(own, request("perm-thread", "npm test -- login"));
    await emit(lead, request("perm-lead", "npm run lint"));
    // Each waits where its own box was, and the thread's is not asked a second time over the chat's.
    await waitFor(() => expect(within(side()!).getByRole("button", { name: "Allow" })).toBeInTheDocument());
    expect(within(main()).getByRole("button", { name: "Allow" })).toBeInTheDocument();
    expect(within(main()).queryByText(/npm test -- login/)).toBeNull();
    expect(asks()).toBeNull();

    await act(() => new Promise((r) => setTimeout(r, ALLOW_ARRIVE_MS + 50)));
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.pointerDown(side()!);
    fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });
    await waitFor(() => expect(sent("respond_permission").map((a) => [a.slot, a.requestId, a.allow])).toEqual([[own, "perm-thread", true]]));
    expect(within(main()).getByRole("button", { name: "Allow" })).toBeInTheDocument();

    await emit(own, request("perm-thread-2", "npm test -- signup"));
    await within(side()!).findByRole("button", { name: "Allow" });
    fireEvent.click(within(main()).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(sent("respond_permission").map((a) => [a.slot, a.requestId])).toEqual([[own, "perm-thread"], [lead, "perm-lead"]]));
    expect(within(side()!).getByRole("button", { name: "Allow" })).toBeInTheDocument();

    // Back on the list, the thread asks over the chat's box as before; so does it with the panel put away.
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    expect(side()).toBeNull();
    expect(asks()).not.toBeNull();
    await openThread();
    expect(asks()).toBeNull();
    const { runAction } = await import("./lib/actions");
    act(() => void runAction("toggle-changes"));
    await waitFor(() => expect(side()).toBeNull());
    await waitFor(() => expect(asks()).not.toBeNull());
  });

  it("gives the keys to the request standing where a box was, never to one of its buttons", async () => {
    const { sent, slotOf, emit } = await launch();
    // A first look, for the thread's chat to be loaded; its request arrives while the list is up.
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    const own = slotOf("9b7e01");
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    await waitFor(() => expect(side()).toBeNull());
    await emit(own, request("perm-thread", "npm test -- login"));
    await emit(lead, request("perm-lead", "npm run lint"));
    // Events are drawn a frame at a time.
    await act(() => new Promise((r) => setTimeout(r, 60)));
    const card = (pane: HTMLElement) => pane.querySelector<HTMLElement>(".question-dock-wrap > .permission")!;

    const pane = await openThread();
    await waitFor(() => expect(document.activeElement).toBe(card(pane)));
    expect(document.documentElement.dataset.keys).toBe("side");
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(sent("respond_permission")).toEqual([]);
    // Escape here goes back, as it does from the empty box: opening a thread to look never denies what it asks.
    expect(within(pane).getByRole("button", { name: "Deny" }).title).toBe("Deny");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(side()).toBeNull());
    expect(sent("respond_permission")).toEqual([]);
    expect(sent("interrupt")).toEqual([]);
    // Nor with the keys on the page, the pane having them.
    const again = await openThread();
    await waitFor(() => expect(document.activeElement).toBe(card(again)));
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.pointerDown(side()!);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(sent("respond_permission")).toEqual([]);
    act(() => card(side()!).focus());

    // ⌃⌘0 goes to the chat, whose box has a request in its place too.
    fireEvent.keyDown(document.activeElement!, { key: "0", code: "Digit0", metaKey: true, ctrlKey: true });
    await waitFor(() => expect(document.activeElement).toBe(card(main())));
    expect(document.documentElement.dataset.keys).toBe("main");
    await act(() => new Promise((r) => setTimeout(r, ALLOW_ARRIVE_MS + 50)));
    fireEvent.keyDown(document.activeElement!, { key: "Enter", metaKey: true });
    await waitFor(() => expect(sent("respond_permission").map((a) => [a.slot, a.requestId])).toEqual([[lead, "perm-lead"]]));
  });

  it("goes back to the list on Escape in its empty box, without stopping or denying anything", async () => {
    const { sent, slotOf, emit } = await launch();
    const pane = await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    type(pane, "keep going");
    await emit(slotOf("c0ffee"), request("perm-lead", "npm run lint"));
    await within(main()).findByRole("button", { name: "Allow" });
    fireEvent.change(box(side()!), { target: { value: "half" } });
    fireEvent.keyDown(box(side()!), { key: "Escape" });
    expect(side()).not.toBeNull();
    fireEvent.change(box(side()!), { target: { value: "" } });
    act(() => box(side()!).focus());
    fireEvent.keyDown(box(side()!), { key: "Escape" });
    expect(side()).toBeNull();
    expect(sent("interrupt")).toEqual([]);
    expect(sent("respond_permission")).toEqual([]);
  });

  it("never denies the chat's request with what is left of an Escape that took the keys there", async () => {
    const { sent, slotOf, emit } = await launch();
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    const later = () => act(() => new Promise((r) => setTimeout(r, 60)));
    await emit(lead, request("perm-lead", "npm run lint"));
    await within(main()).findByRole("button", { name: "Allow" });
    await seen();
    const denied = () => sent("respond_permission").map((a) => [a.slot, a.requestId, a.allow]);
    const escape = (repeat = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", repeat });

    // Held down in the thread's box: the first goes back, the repeats land in the chat.
    act(() => box(side()!).focus());
    escape();
    await waitFor(() => expect(side()).toBeNull());
    await later();
    escape(true);
    escape(true);
    // Pressed again, straight after.
    escape();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await later();
    expect(denied()).toEqual([]);
    expect(within(main()).getByRole("button", { name: "Allow" })).toBeInTheDocument();

    // A held key alone never denies, even once the user is back at work here.
    fireEvent.pointerDown(main());
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    escape(true);
    expect(denied()).toEqual([]);
    // Used on purpose, it does.
    escape();
    await waitFor(() => expect(denied()).toEqual([[lead, "perm-lead", false]]));
  });

  it("lets Escape deny in the chat again after any other key", async () => {
    const { sent, slotOf, emit } = await launch();
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    await emit(lead, request("perm-lead", "npm run lint"));
    await within(main()).findByRole("button", { name: "Allow" });
    await seen();
    act(() => box(side()!).focus());
    fireEvent.keyDown(box(side()!), { key: "Escape" });
    await waitFor(() => expect(side()).toBeNull());
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(sent("respond_permission")).toEqual([]);
    fireEvent.keyDown(document.body, { key: "Shift" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(sent("respond_permission").map((a) => [a.requestId, a.allow])).toEqual([["perm-lead", false]]));
  });

  it("shows a thread's test run in the Tests tab without taking the chat away, with the way back", async () => {
    const { slotOf, emit } = await launch();
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const own = slotOf("9b7e01");
    await emit(own, { kind: "tool_started", parent: null, tool_use_id: "vt", name: "Bash", summary: "npx vitest run login" });
    await emit(own, { kind: "tool_finished", parent: null, tool_use_id: "vt", is_error: false, output: "Tests  3 passed (3)" });
    await emit(own, { kind: "test_run", parent: null, tool_use_id: "vt", command: "npx vitest run login", run: { framework: "vitest", outcome: "passed", passed: 3, failed: 0, skipped: 0, duration_ms: 1100, cases: [], tail: "Tests  3 passed (3)" } });
    await emit(own, { kind: "turn_done", is_error: false, result: "ok", cost_usd: null, duration_ms: 100, auth_hint: false, denied: 0, context_window: null });
    fireEvent.click(await within(side()!).findByRole("button", { name: /1 test run/ }));
    fireEvent.click(within(side()!).getByRole("listitem", { name: /npx vitest run login/ }));

    const tests = await screen.findByRole("tabpanel", { name: /Tests/ });
    expect(within(tests).getByText(/npx vitest run login/)).toBeInTheDocument();
    expect(box(main()).placeholder).toMatch(/coordinator/i);
    fireEvent.click(within(tests).getByRole("button", { name: "Back to Login form" }));
    await waitFor(() => expect(side()).not.toBeNull());
    expect(box(main()).placeholder).toMatch(/coordinator/i);
  });

  it("applies a preset edited from a thread's box to that thread, not to the chat beside it", async () => {
    localStorage.setItem("settings.harnessBySession", JSON.stringify({ c0ffee: "thrifty", "9b7e01": "thrifty" }));
    const { sent, slotOf } = await launch();
    const pane = await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const own = slotOf("9b7e01");
    fireEvent.click(pane.querySelector<HTMLElement>(".model-button")!);
    fireEvent.click(screen.getByRole("menuitem", { name: /Edit presets/ }));
    const settings = await screen.findByRole("dialog", { name: "Settings", hidden: true });
    fireEvent.click(within(settings).getByRole("button", { name: /^Thrifty/, hidden: true }));
    chooseIn(within(settings).getByRole("combobox", { name: "Effort", hidden: true }), "max");
    await waitFor(() => expect(sent("apply_preset").map((a) => [a.slot, a.effort])).toEqual([[own, "max"]]));
  });

  it("says which chat a question in a window of its own is about, with two on screen", async () => {
    const { slotOf, emit } = await launch();
    const asked: Args[] = [];
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Args, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const answer = internals.invoke;
    internals.invoke = async (cmd, args = {}, options) => {
      if (!cmd.startsWith("plugin:dialog|")) return answer(cmd, args, options);
      asked.push(args);
      return false;
    };
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const own = slotOf("9b7e01");
    const lead = slotOf("c0ffee");
    const last = () => asked[asked.length - 1];
    const settle = () => act(() => new Promise((r) => setTimeout(r, 60)));
    const clear = async (pane: HTMLElement) => {
      fireEvent.click(pane.querySelector<HTMLElement>(".context-used")!);
      fireEvent.click(screen.getByRole("menuitem", { name: /^Clear/ }));
      await settle();
    };
    await emit(own, { kind: "context_used", tokens: 50_000 });
    await emit(lead, { kind: "context_used", tokens: 50_000 });
    await settle();
    await clear(side()!);
    expect(last().title).toBe("Clear “Login form”?");
    await clear(main());
    expect(last().title).toBe("Clear “Coordinator”?");

    await emit(own, { kind: "background_tasks", tasks: [{ id: "b1", task_type: "shell", description: "dev server" }] });
    await settle();
    fireEvent.click(within(side()!).getByRole("button", { name: /^Permissions/ }));
    fireEvent.click(screen.getAllByRole("menuitemradio").find((o) => o.getAttribute("aria-checked") === "false")!);
    await settle();
    expect(last().message).toContain("running in “Login form”");

    // With one chat on screen there is nothing to tell apart.
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    await clear(main());
    expect(last().title).toBe("Clear this conversation?");
  });

  it("is never on both sides: switching to the thread itself leaves only the chat", async () => {
    const { slotOf } = await launch();
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    fireEvent.click(within(side()!).getByRole("button", { name: "More about Login form" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in full" }));
    await waitFor(() => expect(side()).toBeNull());
    expect(box(main()).placeholder).not.toMatch(/coordinator/i);
  });

  it("leaves nothing to type into behind the panel at full width, and shows the chat again on switching chats", async () => {
    const { sent, slotOf } = await launch();
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    act(() => box(main()).focus());
    fireEvent.click(screen.getByRole("button", { name: "Full width" }));
    // Nothing typed can go to a chat that is out of sight.
    expect(main().closest(".split-left")!.hasAttribute("inert")).toBe(true);
    expect(main().contains(document.activeElement)).toBe(false);
    fireEvent.click(within(side()!).getByRole("button", { name: "More about Login form" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in full" }));
    await waitFor(() => expect(side()).toBeNull());
    expect(document.querySelector(".split.wide")).toBeNull();
    expect(main().closest(".split-left")!.hasAttribute("inert")).toBe(false);
    expect(sent("send_message")).toEqual([]);
  });

  it("puts a message that didn't go back into the box of its own chat, and rebuilds only that box", async () => {
    const { slotOf, emit } = await launch();
    const pane = await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const own = slotOf("9b7e01");
    const chatBox = box(main());
    fireEvent.change(chatBox, { target: { value: "half for the coordinator" } });
    type(pane, "start on it");
    await within(side()!).findByRole("button", { name: /^Stop/ });
    type(side()!, "and the tests too");
    // Its conversation is cleared before that was read: back in the thread's box, not the chat's.
    await emit(own, { kind: "conversation_reset" });
    await waitFor(() => expect(box(side()!).value).toContain("and the tests too"));
    expect(box(main())).toBe(chatBox);
    expect(chatBox.value).toBe("half for the coordinator");
  });

  it("says which pane has the keys, and gives them back to where the thread was opened from", async () => {
    const { slotOf, emit } = await launch();
    const say = async (slot: string, event: Args) => {
      await emit(slot, event);
      await act(() => new Promise((r) => setTimeout(r, 60)));
    };
    const keys = () => document.documentElement.dataset.keys;
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    act(() => box(side()!).focus());
    expect(keys()).toBe("side");
    act(() => box(main()).focus());
    expect(keys()).toBe("main");

    // Opened from its row: back there.
    act(() => box(side()!).focus());
    fireEvent.keyDown(box(side()!), { key: "Escape" });
    await waitFor(() => expect(side()).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open Login form" }));
    expect(keys()).toBe("main");

    // Opened from its line in the chat: back there.
    const lead = slotOf("c0ffee");
    await say(lead, { kind: "tool_started", parent: null, tool_use_id: "st1", name: "mcp__lantern__start_thread", summary: "Login form" });
    await say(lead, { kind: "tool_finished", parent: null, tool_use_id: "st1", is_error: false, output: `Started thread w1 ("Login form"). It runs on its own.` });
    const line = await within(main()).findByRole("button", { name: /^Login form, .*Open thread$/ });
    fireEvent.click(line);
    await waitFor(() => expect(side()).not.toBeNull());
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    await waitFor(() => expect(side()).toBeNull());
    expect(document.activeElement).toBe(within(main()).getByRole("button", { name: /^Login form, .*Open thread$/ }));
  });
});

describe("commands and files with a thread open beside its chat", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  it("gives the palette's commands for a chat to the pane that has the keys", async () => {
    const { sent, slotOf, emit } = await launch();
    const pane = await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    const own = slotOf("9b7e01");
    const { availableActions, runAction } = await import("./lib/actions");
    const offered = () => availableActions().map((a) => a.id);
    type(pane, "keep going");
    await within(side()!).findByRole("button", { name: /^Stop/ });
    type(main(), "and you");
    await within(main()).findByRole("button", { name: /^Stop/ });

    act(() => box(main()).focus());
    expect(offered()).toContain("stop");
    // Stop, chosen while the thread's box had the focus, stops the thread: also from the palette, which takes the focus.
    act(() => box(side()!).focus());
    const stopIt = availableActions().find((a) => a.id === "stop")!;
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => stopIt.run());
    expect(sent("interrupt").map((a) => a.slot)).toEqual([own]);

    // The thread's box gone before it is picked: nothing stands in for it.
    await act(() => new Promise((r) => setTimeout(r, 200)));
    act(() => box(side()!).focus());
    const gone = availableActions().find((a) => a.id === "stop")!;
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    act(() => gone.run());
    expect(sent("interrupt").map((a) => a.slot)).toEqual([own]);
    expect(sent("interrupt").map((a) => a.slot)).not.toContain(lead);

    // The ways to start work are the chat's own: not offered from a thread's pane.
    await openThread();
    await emit(own, { kind: "turn_done", is_error: false, result: null, cost_usd: 0, duration_ms: 1000, auth_hint: false, denied: 0, context_window: 200_000 });
    await act(() => new Promise((r) => setTimeout(r, 60)));
    act(() => box(side()!).focus());
    expect(offered().filter((id) => id.startsWith("work-"))).toEqual([]);
    act(() => void runAction("command-palette"));
    await screen.findByRole("option", { name: /Permissions: (Ask|Auto)/ });
    expect(screen.getByRole("option", { name: /Permissions: (Ask|Auto)/ }).textContent).toContain("Login form");
  });

  it("keeps the chat's commands with the panel at full width on another tab", async () => {
    const { slotOf } = await launch();
    await waitFor(() => expect(slotOf("c0ffee")).toBeTruthy());
    const { availableActions, runAction } = await import("./lib/actions");
    const offered = () => availableActions().map((a) => a.id);
    act(() => void runAction("pane-tab-1"));
    await screen.findByRole("button", { name: "Full width" });
    const before = offered().filter((id) => id === "ship-it" || id.startsWith("work-"));
    expect(before).toContain("ship-it");
    fireEvent.click(screen.getByRole("button", { name: "Full width" }));
    expect(document.querySelector(".split.wide")).not.toBeNull();
    expect(offered().filter((id) => id === "ship-it" || id.startsWith("work-"))).toEqual(before);
  });

  it("opens a file from the thread's pane in the Files tab, from the thread's own folder, with the way back", async () => {
    const { sent, slotOf } = await launch();
    const pane = await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const own = slotOf("9b7e01");
    const lead = slotOf("c0ffee");
    fireEvent.change(box(pane), { target: { value: "half for the thread" } });
    // An edit in its own history: its name is a link to the file.
    fireEvent.click(await within(side()!).findByRole("button", { name: /1 file changed/ }));
    fireEvent.click(await within(side()!).findByRole("button", { name: /^src\/client\/retry\.ts/ }));
    const path = expect.stringMatching(/src\/client\/retry\.ts$/);

    const back = await screen.findByRole("button", { name: "Back to Login form" });
    await waitFor(() => expect(sent("read_file").map((a) => [a.slot, a.path])).toEqual([[own, path]]));
    expect(sent("read_file").map((a) => a.slot)).not.toContain(lead);
    // Never the thread in full: the chat column is still the coordinator's.
    expect(box(main()).placeholder).toMatch(/coordinator/i);

    fireEvent.click(back);
    await waitFor(() => expect(side()).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Back to Login form" })).toBeNull();
    expect(box(side()!).value).toBe("half for the thread");
    await waitFor(() => expect(document.activeElement).toBe(box(side()!)));
  });
});

describe("the edges of a thread open beside its chat", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  it("comes back open after a restart, without taking the keys", async () => {
    const first = await launch();
    await openThread();
    await waitFor(() => expect(first.slotOf("9b7e01")).toBeTruthy());
    await waitFor(() => expect(localStorage.getItem("ui.threadBesideBySession")).toBe(JSON.stringify({ c0ffee: "9b7e01" })));
    cleanup();
    // What the unmount let go of is let go of before the mock goes.
    await act(() => new Promise((r) => setTimeout(r, 50)));
    vi.resetModules();
    clearMocks();
    await launch();
    await waitFor(() => expect(side()).not.toBeNull());
    expect(within(side()!).getByRole("button", { name: "Login form" })).toBeInTheDocument();
    expect(side()!.contains(document.activeElement)).toBe(false);
    // Put away by the user, it stays away.
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    await waitFor(() => expect(localStorage.getItem("ui.threadBesideBySession")).toBe("{}"));
  });

  it("says in place why a thread is over, and that one closed under it was closed", async () => {
    const { slotOf, emit } = await launch();
    await openThread();
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const own = slotOf("9b7e01");
    await emit(own, { kind: "agent_stopped", reason: null });
    expect(await within(side()!).findByText("The coordinator stopped this thread.")).toBeInTheDocument();

    // Closed from the sidebar while it is open beside the chat.
    fireEvent.click(screen.getByRole("button", { name: "Show the threads of Coordinator" }));
    fireEvent.click(await screen.findByRole("button", { name: "More for Login form" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Close thread" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard work and close" }));
    expect(await screen.findByText("This thread was closed.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Login form" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Back to the threads" })[0]);
    await waitFor(() => expect(screen.queryByText("This thread was closed.")).toBeNull());
  });

  it("opens a thread in full when the split has no room for both", async () => {
    await launch();
    const open = await screen.findByRole("button", { name: "Open Login form" }).catch(async () => {
      fireEvent.click(await screen.findByRole("button", { name: /Show them in the side pane/ }));
      return screen.findByRole("button", { name: "Open Login form" });
    });
    Object.defineProperty(document.querySelector(".split")!, "clientWidth", { configurable: true, value: 700 });
    fireEvent.click(open);
    await waitFor(() => expect(box(main()).placeholder).not.toMatch(/coordinator/i));
    expect(side()).toBeNull();
  });
});

describe("pictures with a thread open beside its chat", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  const PICTURE = { media_type: "image/png", data: "iVBORw0KGgo=" };

  /** The app with the thread open, and a way to drop a picture on either pane. */
  async function opened() {
    const app = await launch();
    let dropped: Args[] = [];
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Args, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const answer = internals.invoke;
    internals.invoke = async (cmd, args = {}, options) => (cmd === "take_dropped_pictures" ? dropped : answer(cmd, args, options));
    await openThread();
    await waitFor(() => expect(app.slotOf("9b7e01")).toBeTruthy());
    // The chat is left of 500, the thread right of it.
    document.elementFromPoint = (x: number) => (x < 500 ? main() : side());
    const drop = async (x: number, name: string) => {
      dropped = [{ path: `/Users/r/${name}`, name, kind: "picture", ...PICTURE }];
      await act(async () => void (await (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("tauri://drag-drop", { paths: [`/Users/r/${name}`], position: { x, y: 10 } })));
      await act(() => new Promise((r) => setTimeout(r, 60)));
    };
    return { ...app, drop, lead: app.slotOf("c0ffee"), own: app.slotOf("9b7e01") };
  }
  const held = (pane: HTMLElement) => within(pane).queryAllByRole("button", { name: /^Open picture \d+$/ }).length;
  const shown = (pane: HTMLElement) => within(pane).queryAllByRole("button", { name: /^Open picture \d+ of \d+$/ });

  it("keeps a picture dropped on a pane in that pane's box, and sends it with that chat's message", async () => {
    const { sent, drop, lead, own } = await opened();
    await drop(900, "thread.png");
    expect([held(main()), held(side()!)]).toEqual([0, 1]);
    await drop(100, "chat.png");
    expect([held(main()), held(side()!)]).toEqual([1, 1]);

    type(side()!, "look at this");
    await waitFor(() => expect(sent("send_message")).toHaveLength(1));
    expect(sent("send_message")[0]).toMatchObject({ slot: own, images: [PICTURE] });
    expect([held(main()), held(side()!)]).toEqual([1, 0]);
    await waitFor(() => expect(shown(side()!)).toHaveLength(1));
    expect(shown(main())).toHaveLength(0);

    type(main(), "and at this");
    await waitFor(() => expect(sent("send_message")).toHaveLength(2));
    expect(sent("send_message")[1]).toMatchObject({ slot: lead, images: [PICTURE] });
  });

  it("keeps the thread's pictures for it while its box is off screen", async () => {
    const { drop } = await opened();
    await drop(900, "thread.png");
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    await waitFor(() => expect(side()).toBeNull());
    expect(held(main())).toBe(0);
    await openThread();
    expect([held(main()), held(side()!)]).toEqual([0, 1]);
  });

  it("closes only the picture on Escape, when it was opened from the thread", async () => {
    const { sent, drop, emit, lead } = await opened();
    await drop(900, "thread.png");
    type(side()!, "look at this");
    await waitFor(() => expect(shown(side()!)).toHaveLength(1));
    await emit(lead, request("perm-lead", "npm run lint"));
    await within(main()).findByRole("button", { name: "Allow" });
    const viewer = () => document.querySelector("dialog.picture-viewer");
    fireEvent.click(shown(side()!)[0]);
    await waitFor(() => expect(viewer()).not.toBeNull());
    // Even were the keyboard left in the thread's empty box, Escape is the picture's.
    fireEvent.keyDown(box(side()!), { key: "Escape" });
    expect(side()).not.toBeNull();
    fireEvent.keyDown(viewer()!, { key: "Escape" });
    await waitFor(() => expect(viewer()).toBeNull());
    expect(side()).not.toBeNull();
    expect(sent("respond_permission")).toEqual([]);
    expect(sent("interrupt")).toEqual([]);
  });

  it("denies nothing on a second press after Escape shut a picture", async () => {
    const { sent, drop, emit, lead } = await opened();
    await drop(100, "chat.png");
    type(main(), "look at this");
    await waitFor(() => expect(shown(main())).toHaveLength(1));
    await emit(lead, request("perm-lead", "npm run lint"));
    await within(main()).findByRole("button", { name: "Allow" });
    await seen();
    const viewer = () => document.querySelector("dialog.picture-viewer");
    fireEvent.click(shown(main())[0]);
    await waitFor(() => expect(viewer()).not.toBeNull());
    fireEvent.keyDown(viewer()!, { key: "Escape" });
    await waitFor(() => expect(viewer()).toBeNull());
    // The keyboard is back on the thumbnail, in the chat whose request is waiting.
    const thumbnail = shown(main())[0];
    expect(document.activeElement).toBe(thumbnail);
    fireEvent.keyDown(thumbnail, { key: "Escape" });
    expect(sent("respond_permission")).toEqual([]);

    // Anything else first, and the next Escape is meant.
    fireEvent.keyDown(thumbnail, { key: "Shift" });
    fireEvent.keyDown(thumbnail, { key: "Escape" });
    expect(sent("respond_permission")).toMatchObject([{ slot: lead, requestId: "perm-lead" }]);
  });

  it("denies nothing on a second press after Escape shut a picture's menu", async () => {
    const { sent, drop, emit, lead } = await opened();
    await drop(100, "chat.png");
    type(main(), "look at this");
    await waitFor(() => expect(shown(main())).toHaveLength(1));
    await emit(lead, request("perm-lead", "npm run lint"));
    await within(main()).findByRole("button", { name: "Allow" });
    await seen();
    fireEvent.contextMenu(shown(main())[0]);
    fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(sent("respond_permission")).toEqual([]);
  });

  it.each([
    ["the chat", 100, () => main(), "c0ffee"],
    ["its thread", 900, () => side()!, "9b7e01"],
  ])("keeps a picture open from %s's box when a request takes the box's place", async (_, x, pane, chat) => {
    const { sent, drop, emit, slotOf } = await opened();
    await drop(x, "waiting.png");
    const viewer = () => document.querySelector("dialog.picture-viewer");
    fireEvent.click(within(pane()).getByRole("button", { name: "Open picture 1" }));
    await waitFor(() => expect(viewer()).not.toBeNull());
    await emit(slotOf(chat), request("perm-1", "npm run lint"));
    await seen();
    expect(viewer()).not.toBeNull();
    fireEvent.keyDown(viewer()!, { key: "Escape" });
    await waitFor(() => expect(viewer()).toBeNull());
    // Now the request has the box's place, and that press was the picture's.
    await within(pane()).findByRole("button", { name: "Allow" });
    expect(pane().querySelector(".composer-box")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(sent("respond_permission")).toEqual([]);
  });

  it("gives a request its moment when it comes into sight, from behind a picture or the side panel", async () => {
    const { sent, drop, emit, lead } = await opened();
    await drop(100, "waiting.png");
    const viewer = () => document.querySelector<HTMLElement>("dialog.picture-viewer");
    fireEvent.click(within(main()).getByRole("button", { name: "Open picture 1" }));
    await waitFor(() => expect(viewer()).not.toBeNull());
    await emit(lead, request("perm-lead", "npm run lint"));
    await seen();
    // Shut with the pointer, and Escape pressed at once.
    const press = (button: HTMLElement) => {
      fireEvent.pointerDown(button);
      fireEvent.click(button);
    };
    const escape = () => {
      fireEvent.pointerDown(main());
      act(() => (document.activeElement as HTMLElement | null)?.blur());
      fireEvent.keyDown(document.body, { key: "Escape" });
    };
    press(within(viewer()!).getByRole("button", { name: "Close" }));
    await within(main()).findByRole("button", { name: "Allow" });
    escape();
    expect(sent("respond_permission")).toEqual([]);

    await seen();
    press(screen.getByRole("button", { name: "Full width" }));
    await seen();
    press(screen.getByRole("button", { name: "Show the chat again" }));
    escape();
    expect(sent("respond_permission")).toEqual([]);

    await seen();
    escape();
    await waitFor(() => expect(sent("respond_permission")).toMatchObject([{ slot: lead, requestId: "perm-lead" }]));
  });

  const dropFile = (x: number, path: string) => act(async () => void (await (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("tauri://drag-drop", { paths: [path], position: { x, y: 10 } })));

  it.each([
    ["the chat", 100, () => main(), () => side()!, "c0ffee"],
    ["its thread", 900, () => side()!, () => main(), "9b7e01"],
  ])("keeps what is dropped on %s while a request stands where its box is, and says so", async (_, x, pane, other, chat) => {
    const { sent, drop, emit, slotOf } = await opened();
    fireEvent.focus(window);
    await emit(slotOf(chat), request("perm-1", "npm run lint"));
    await within(pane()).findByRole("button", { name: "Allow" });
    await seen();
    await drop(x, "waiting.png");
    expect(await screen.findByText(/It’s in the message box once you’ve answered/)).toBeTruthy();
    // Escape while that is said puts it away, and is no answer to the request.
    fireEvent.pointerDown(pane());
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(sent("respond_permission")).toEqual([]);
    await dropFile(x, "/Users/r/notes.txt");
    fireEvent.click(within(pane()).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(box(pane())).not.toBeNull());
    expect([held(pane()), held(other())]).toEqual([1, 0]);
    expect(box(pane()).value).toContain("/Users/r/notes.txt");
    expect(box(other()).value).toBe("");
  });

  it("keeps what is dropped on the panel at full width for the chat it hides, and says so", async () => {
    const { drop } = await opened();
    fireEvent.focus(window);
    fireEvent.click(within(side()!).getByRole("button", { name: "Back to the threads" }));
    await waitFor(() => expect(side()).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Full width" }));
    await drop(900, "behind.png");
    expect(await screen.findByText("Added to your message. It’s in the chat behind the panel.")).toBeTruthy();
    expect(held(main())).toBe(1);
  });

  it("puts a picture pasted into a pane in that pane's box", async () => {
    await opened();
    const file = new File(["x"], "pasted.png", { type: "image/png" });
    await act(async () => void fireEvent.paste(box(side()!), { clipboardData: { items: [{ kind: "file", type: "image/png", getAsFile: () => file }], files: [file], types: ["Files"], getData: () => "" } }));
    await waitFor(() => expect(held(side()!)).toBe(1));
    expect(held(main())).toBe(0);
  });

  it("leaves the keys where you went while an edited message's pictures were read back", async () => {
    const { sent, drop, emit, own } = await opened();
    await drop(900, "thread.png");
    type(side()!, "what is wrong here?");
    await waitFor(() => expect(sent("send_message")).toHaveLength(1));
    await emit(own, { kind: "text_delta", parent: null, block_id: "picture-reply", text: "The button is off." });
    await emit(own, { kind: "turn_done", is_error: false, result: "ok", cost_usd: null, duration_ms: 100, auth_hint: false, denied: 0, context_window: null });
    await act(() => new Promise((r) => setTimeout(r, 60)));
    const all = await within(side()!).findAllByRole("button", { name: "Edit" });
    const edit = all[all.length - 1];
    act(() => edit.focus());
    fireEvent.click(edit);
    // Gone to the other chat before the pictures are back.
    act(() => box(main()).focus());
    await waitFor(() => expect(box(side()!).value).toBe("what is wrong here?"));
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(document.activeElement).toBe(box(main()));
  });

  it("puts the keys in the box an edited message went back to", async () => {
    const { sent, emit, own } = await opened();
    type(side()!, "shorter, please");
    await waitFor(() => expect(sent("send_message")).toHaveLength(1));
    await emit(own, { kind: "text_delta", parent: null, block_id: "plain-reply", text: "Done." });
    await emit(own, { kind: "turn_done", is_error: false, result: "ok", cost_usd: null, duration_ms: 100, auth_hint: false, denied: 0, context_window: null });
    await act(() => new Promise((r) => setTimeout(r, 60)));
    const all = await within(side()!).findAllByRole("button", { name: "Edit" });
    const edit = all[all.length - 1];
    act(() => edit.focus());
    fireEvent.click(edit);
    await waitFor(() => expect(box(side()!).value).toBe("shorter, please"));
    expect(document.activeElement).toBe(box(side()!));
  });

  it("regenerates a thread's answer with its picture, in the thread", async () => {
    const { sent, drop, emit, own } = await opened();
    await drop(900, "thread.png");
    type(side()!, "what is wrong here?");
    await waitFor(() => expect(sent("send_message")).toHaveLength(1));
    await emit(own, { kind: "text_delta", parent: null, block_id: "picture-reply", text: "The button is off." });
    await emit(own, { kind: "turn_done", is_error: false, result: "ok", cost_usd: null, duration_ms: 100, auth_hint: false, denied: 0, context_window: null });
    await act(() => new Promise((r) => setTimeout(r, 60)));
    fireEvent.click(await within(side()!).findByRole("button", { name: /^Regenerate/ }));
    await waitFor(() => expect(sent("send_message")).toHaveLength(2));
    expect(sent("send_message")[1]).toMatchObject({ slot: own, images: [PICTURE] });
  });
});
