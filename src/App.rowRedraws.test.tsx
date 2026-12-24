import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import type { ReactNode } from "react";
import type { SavedChat } from "./lib/restore";

// One streamed piece in a long chat draws the row being written and no other. Counted at what the rows themselves draw: the
// words of a reply, the actions under a message and a turn's note. (App.redraws.test.tsx counts whole conversations.)
vi.setConfig({ testTimeout: 90_000 });
configure({ asyncUtilTimeout: 30_000 });
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));
vi.mock("./components/FullDiff", () => ({ default: () => null }));

/** Renders of each row, by what it says. */
const drawn = vi.hoisted(() => new Map<string, number>());
const count = vi.hoisted(() => (key: string) => drawn.set(key, (drawn.get(key) ?? 0) + 1));

vi.mock("./components/Md", async (actual) => {
  const real = await actual<typeof import("./components/Md")>();
  return {
    ...real,
    MdStream: (props: { children: string }) => {
      count(`reply ${props.children}`);
      return <real.MdStream {...props} />;
    },
  };
});
vi.mock("./components/MessageActions", async (actual) => {
  const real = await actual<typeof import("./components/MessageActions")>();
  return {
    ...real,
    MessageActions: (props: Parameters<typeof real.MessageActions>[0]) => {
      count(`actions ${props.text}`);
      return <real.MessageActions {...props} />;
    },
  };
});
vi.mock("./components/TurnNote", async (actual) => {
  const real = await actual<typeof import("./components/TurnNote")>();
  return {
    ...real,
    TurnNote: (props: Parameters<typeof real.TurnNote>[0]): ReactNode => {
      count(`turn ${props.item.id}`);
      return <real.TurnNote {...props} />;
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
  const settle = (ms = 100) => act(() => new Promise((r) => setTimeout(r, ms)));
  const done = { kind: "turn_done", is_error: false, result: "ok", cost_usd: null, duration_ms: 100, auth_hint: false, denied: 0, context_window: null };
  /** A hundred finished turns: 300 rows, a message, a reply and a note each. */
  const fill = async (slot: string, who: string) => {
    for (let i = 0; i < 100; i++) {
      await emit(slot, { kind: "user_text", text: `${who} question ${i}`, at: 1_700_000_000 });
      await emit(slot, { kind: "text_delta", parent: null, block_id: `${who}-${i}`, text: `${who} answer ${i}` });
      await emit(slot, done);
    }
    await settle(300);
    expect(drawn.get(`actions ${who} question 99`)).toBeGreaterThan(0);
  };
  /** Starts a reply in `slot`, then counts what one more piece of it draws. */
  const piece = async (slot: string, who: string) => {
    await emit(slot, { kind: "user_text", text: `${who} one more`, at: 1_700_000_000 });
    await emit(slot, { kind: "text_delta", parent: null, block_id: `${who}-live`, text: `${who} writing` });
    await settle(300);
    drawn.clear();
    await emit(slot, { kind: "text_delta", parent: null, block_id: `${who}-live`, text: " on" });
    await settle(300);
    return Object.fromEntries(drawn);
  };
  return { slotOf, emit, fill, piece };
}

const side = () => document.querySelector<HTMLElement>('[data-pane="side"]');
const box = (pane: HTMLElement) => pane.querySelector<HTMLTextAreaElement>(".composer-box textarea")!;

/** How many rows were drawn, and the first few of them, so a failure says which. */
const summary = (rows: Record<string, number>) => ({ rows: Object.keys(rows).length, first: Object.keys(rows).slice(0, 3) });

describe("one streamed piece in a long chat", () => {
  beforeEach(() => {
    clearMocks();
    localStorage.clear();
    drawn.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  it("draws only the row being written", async () => {
    const { slotOf, fill, piece } = await launch();
    const lead = slotOf("c0ffee");
    await fill(lead, "lead");
    const rows = await piece(lead, "lead");
    console.log(`one piece, the chat alone: ${JSON.stringify(summary(rows))}`);
    expect(summary(rows)).toEqual({ rows: 1, first: ["reply lead writing on"] });
  });

  it("draws only that row with a thread open beside, whichever of the two is writing", async () => {
    const { slotOf, fill, piece } = await launch();
    const show = async () => screen.queryByRole("button", { name: "Open Login form" });
    if (!(await show())) fireEvent.click(await screen.findByRole("button", { name: /Show them in the side pane/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Login form" }));
    await waitFor(() => expect(side() && box(side()!)?.disabled === false).toBe(true));
    await waitFor(() => expect(slotOf("9b7e01")).toBeTruthy());
    const lead = slotOf("c0ffee");
    const own = slotOf("9b7e01");
    await fill(lead, "lead");
    await fill(own, "thread");
    const inThread = await piece(own, "thread");
    const inChat = await piece(lead, "lead");
    console.log(`one piece, two chats: in the thread ${JSON.stringify(summary(inThread))}, in the chat ${JSON.stringify(summary(inChat))}`);
    expect(summary(inThread)).toEqual({ rows: 1, first: ["reply thread writing on"] });
    expect(summary(inChat)).toEqual({ rows: 1, first: ["reply lead writing on"] });
  });
});
