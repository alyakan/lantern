import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import type { SavedChat } from "./lib/restore";

// Two live chats on screen: a word streaming into one must not draw the other's conversation or box again. Counted per chat,
// at the components that draw them.
vi.setConfig({ testTimeout: 90_000 });
configure({ asyncUtilTimeout: 30_000 });
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));
vi.mock("./components/FullDiff", () => ({ default: () => null }));

/** Renders, as "what@slot". */
const drawn = vi.hoisted(() => new Map<string, number>());

vi.mock("./components/ChatView", async (actual) => {
  const real = await actual<typeof import("./components/ChatView")>();
  const { useSlot } = await import("./lib/slot");
  return {
    ...real,
    ChatView: (props: Parameters<typeof real.ChatView>[0]) => {
      const key = `chat@${useSlot()}`;
      drawn.set(key, (drawn.get(key) ?? 0) + 1);
      return <real.ChatView {...props} />;
    },
  };
});
vi.mock("./components/ChatStream", async (actual) => {
  const real = await actual<typeof import("./components/ChatStream")>();
  const { useSlot } = await import("./lib/slot");
  return {
    ...real,
    ChatStream: (props: Parameters<typeof real.ChatStream>[0]) => {
      const key = `stream@${useSlot()}`;
      drawn.set(key, (drawn.get(key) ?? 0) + 1);
      return <real.ChatStream {...props} />;
    },
  };
});
vi.mock("./components/MessageInput", async (actual) => {
  const real = await actual<typeof import("./components/MessageInput")>();
  const { useContext } = await import("react");
  const { PaneContext } = await import("./lib/pane");
  return {
    ...real,
    MessageInput: (props: Parameters<typeof real.MessageInput>[0]) => {
      const key = `box@${useContext(PaneContext)}`;
      drawn.set(key, (drawn.get(key) ?? 0) + 1);
      return <real.MessageInput {...props} />;
    },
  };
});

const FOLDER = "/Users/you/projects/acme-api";
const saved: SavedChat[] = [
  { sessionId: "c0ffee", folder: FOLDER, title: "Coordinator", draft: "", active: true, orchestra: { role: "main", coordinator: true } },
  { sessionId: "9b7e01", folder: FOLDER, title: "Login form", draft: "", active: false, orchestra: { role: "worker", name: "Login form", parentSession: "c0ffee", branch: null, base: null, isolation: "shared", adopted: true } },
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
    if (cmd === "send_message") return 1;
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByText(/(chats were|chat was) open when Lantern closed/);
  fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
  const slotOf = (sessionId: string) => calls.find(([c, a]) => c === "open_session" && a.sessionId === sessionId)?.[1].slot as string;
  await waitFor(() => expect(slotOf("c0ffee")).toBeTruthy());
  await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
  const emit = (slot: string, event: Args) => act(async () => void (await (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("ui-event", { slot, event })));
  return { slotOf, emit };
}

const side = () => document.querySelector<HTMLElement>('[data-pane="side"]');
const main = () => document.querySelector<HTMLElement>('[data-pane="main"]')!;
const box = (pane: HTMLElement) => pane.querySelector<HTMLTextAreaElement>(".composer-box textarea")!;
const send = (pane: HTMLElement, text: string) => {
  fireEvent.change(box(pane), { target: { value: text } });
  fireEvent.keyDown(box(pane), { key: "Enter" });
};

const WORDS = 40;

describe("two live chats, one of them streaming", () => {
  beforeEach(() => {
    // Not vi.resetModules(): a mocked component keeps the modules it was first made with, and would talk to the first
    // test's app.
    clearMocks();
    localStorage.clear();
    drawn.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  it("draws the other chat's conversation and box for none of its words", async () => {
    const { slotOf, emit } = await launch();
    const show = async () => screen.queryByRole("button", { name: "Open Login form" });
    if (!(await show())) fireEvent.click(await screen.findByRole("button", { name: /Show them in the side pane/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Login form" }));
    await waitFor(() => expect(side() && box(side()!)?.disabled === false).toBe(true));
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    const own = slotOf("9b7e01");
    send(side()!, "go on");
    send(main(), "and you");
    await act(() => new Promise((r) => setTimeout(r, 300)));

    const stream = async (slot: string) => {
      await emit(slot, { kind: "text_delta", parent: null, block_id: `b-${slot}`, text: "First " });
      await act(() => new Promise((r) => setTimeout(r, 300)));
      drawn.clear();
      for (let i = 0; i < WORDS; i++) {
        await emit(slot, { kind: "text_delta", parent: null, block_id: `b-${slot}`, text: "word " });
        // (The app takes a stream in batches, one a frame.)
        await act(() => new Promise((r) => setTimeout(r, 40)));
      }
      await act(() => new Promise((r) => setTimeout(r, 100)));
      return Object.fromEntries(drawn);
    };
    const threadStreams = await stream(own);
    const leadStreams = await stream(lead);
    console.log(`redraws over ${WORDS} words. Thread streaming: ${JSON.stringify(threadStreams)} Lead streaming: ${JSON.stringify(leadStreams)}`);

    // The chat that streams draws its conversation for each word.
    expect(threadStreams[`stream@${own}`]).toBeGreaterThanOrEqual(WORDS);
    expect(leadStreams[`stream@${lead}`]).toBeGreaterThanOrEqual(WORDS);
    // The other one not at all: neither its conversation nor its box. Nor does a box draw for its own chat's words.
    expect(threadStreams[`chat@${lead}`] ?? 0).toBe(0);
    expect(threadStreams[`stream@${lead}`] ?? 0).toBe(0);
    expect(threadStreams["box@main"] ?? 0).toBe(0);
    expect(leadStreams[`chat@${own}`] ?? 0).toBe(0);
    expect(leadStreams[`stream@${own}`] ?? 0).toBe(0);
    expect(leadStreams["box@side"] ?? 0).toBe(0);
  });

  it("says a thread's state on its line under the reply, drawing the chat around it for none of it", async () => {
    const { slotOf, emit } = await launch();
    const say = async (slot: string, event: Args) => {
      await emit(slot, event);
      await act(() => new Promise((r) => setTimeout(r, 60)));
    };
    const show = async () => screen.queryByRole("button", { name: "Open Login form" });
    if (!(await show())) fireEvent.click(await screen.findByRole("button", { name: /Show them in the side pane/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Login form" }));
    await waitFor(() => expect(side() && box(side()!)?.disabled === false).toBe(true));
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    const own = slotOf("9b7e01");
    fireEvent.click(screen.getByRole("button", { name: "Back to the threads" }));

    // The chat starts it: a line under what it said, and no card or fold for the call.
    await say(lead, { kind: "tool_started", parent: null, tool_use_id: "st1", name: "mcp__lantern__start_thread", summary: "Login form" });
    await say(lead, { kind: "tool_finished", parent: null, tool_use_id: "st1", is_error: false, output: `Started thread w1 ("Login form"). It runs on its own; you'll get a note when it finishes a turn.` });
    await say(lead, { kind: "turn_done", is_error: false, result: "ok", cost_usd: null, duration_ms: 100, auth_hint: false, denied: 0, context_window: null });
    const line = () => main().querySelector<HTMLElement>(".thread-line")!;
    await waitFor(() => expect(line()).not.toBeNull());
    expect(main().textContent).not.toMatch(/Started thread|start thread/i);
    drawn.clear();

    await say(own, { kind: "text_delta", parent: null, block_id: "t1", text: "On it. " });
    expect(line()).toHaveAccessibleName("Login form, working. Open thread");
    expect(line().querySelector(".thread-line-dots")).not.toBeNull();
    await say(own, { kind: "permission_requested", request_id: "q1", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which?", header: "Which", multiSelect: false, options: [{ label: "a", description: "" }] }] } });
    expect(line()).toHaveAccessibleName("Login form, asks you something. Open thread");
    expect(line().querySelector(".thread-line-dots")).toBeNull();
    await say(own, { kind: "permission_resolved", request_id: "q1", allow: true, by: "user" });
    await say(own, { kind: "turn_done", is_error: false, result: "ok", cost_usd: null, duration_ms: 100, auth_hint: false, denied: 0, context_window: null });
    expect(line()).toHaveAccessibleName("Login form, done. Open thread");
    expect(drawn.get(`stream@${lead}`) ?? 0).toBe(0);

    // The whole line opens it beside the chat.
    fireEvent.click(line());
    await waitFor(() => expect(side()).not.toBeNull());
    expect(box(main())).not.toBeNull();
  });
});
