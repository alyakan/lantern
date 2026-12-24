import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { ChatStoreContext, createChatStore, NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import { threadsOf } from "../lib/threads";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { initialState, type State } from "../store";
import type { ThreadSuggestion } from "../types";
import { ThreadsBar } from "./ThreadsBar";

vi.mock("../api", async (importActual) => {
  const real = await importActual<typeof import("../api")>();
  return { ...real, api: { ...real.api, startSuggested: vi.fn(), dismissSuggested: vi.fn(), mergeTestsInfo: vi.fn(() => Promise.resolve(null)) } };
});

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const base: State = { ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/p", orchestrator: true };
const flaky: ThreadSuggestion = { id: "s1", name: "Flaky test", why: "It failed twice.", brief: "" };
const docs: ThreadSuggestion = { id: "s2", name: "Docs sweep", why: "Three links are dead.", brief: "" };

const withThread = (c: Chats): Chats => chatsReducer(c, { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "agent_spawned", worker: "w1", name: "Flaky test", brief: "do it", folder: "/wt/w1", branch: "lantern/w1", base: "main", isolation: "worktree", mode: "auto" } } });
const suggest = (c: Chats, suggestions: ThreadSuggestion[]): Chats => ({ ...c, slots: { ...c.slots, s1: { ...c.slots.s1, suggestions } } });

/** The bar over the lead's box, its store and view moved on as the Mac's events would. */
function mount(suggestions: ThreadSuggestion[]) {
  let chats = suggest(initialChats(base), suggestions);
  const store = createChatStore();
  store.set(chats.slots);
  const actions = { spawn: vi.fn(() => Promise.resolve()), setReview: vi.fn() } as unknown as NodeActions;
  const bar = () => (
    <ChatStoreContext.Provider value={store}>
      <NodeActionsContext.Provider value={actions}>
        <ThreadsBar slot="s1" view={threadsOf(chats, "s1")} parent={null} canStart onOpen={() => {}} newOpen={false} onNewOpen={() => {}} onResolve={() => {}} />
      </NodeActionsContext.Provider>
    </ChatStoreContext.Provider>
  );
  const { rerender } = render(bar());
  return {
    move(next: (c: Chats) => Chats) {
      chats = next(chats);
      act(() => store.set(chats.slots));
      rerender(bar());
    },
  };
}

function reply() {
  let yes!: () => void;
  let no!: (e: string) => void;
  const promise = new Promise<string>((res, rej) => {
    yes = () => res("w1");
    no = rej;
  });
  return { promise, yes: () => act(async () => yes()), no: (e: string) => act(async () => no(e)) };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const row = (name: string) => screen.getByText(name, { selector: ".threads-suggestion-name" }).closest("[data-suggestion]") as HTMLElement;
const card = () => document.querySelector(".threads-suggested");
const startOf = (name: string) => row(name).querySelector<HTMLButtonElement>("[data-start]")!;
const said = () => document.querySelector("[data-announcer]")?.textContent ?? "";

describe("the last suggestion, started", () => {
  it("stays while the Mac is asked, says Started only on its yes, then folds away", async () => {
    const mac = reply();
    vi.mocked(api.startSuggested).mockReturnValue(mac.promise);
    const bar = mount([flaky]);
    fireEvent.click(startOf("Flaky test"));
    expect(startOf("Flaky test")).toHaveTextContent("Starting…");
    // The Mac's list loses it, and the new thread appears, before the reply.
    bar.move((c) => suggest(withThread(c), []));
    expect(startOf("Flaky test")).toHaveTextContent("Starting…");
    expect(card()).not.toHaveTextContent("Started");
    await mac.yes();
    expect(startOf("Flaky test")).toHaveTextContent("Started");
    await wait(100);
    expect(said()).toBe("Started");
    await wait(650);
    // Leaving: the whole card folds, and it is still drawn while it does.
    expect(card()!.closest(".sugg-fold")).toHaveClass("leaving", "to-line");
    await wait(400);
    expect(card()).toBeNull();
  });

  it("keeps the same row when the chat's first thread turns up under it", async () => {
    const mac = reply();
    vi.mocked(api.startSuggested).mockReturnValue(mac.promise);
    const bar = mount([flaky]);
    const before = row("Flaky test");
    fireEvent.click(startOf("Flaky test"));
    bar.move(withThread);
    expect(row("Flaky test")).toBe(before);
    await mac.yes();
  });
});

describe("a dismissed suggestion", () => {
  it("goes on the Mac's yes without a tick, leaving the others", async () => {
    const mac = reply();
    vi.mocked(api.dismissSuggested).mockReturnValue(mac.promise as unknown as Promise<void>);
    const bar = mount([flaky, docs]);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Flaky test" }));
    expect(api.dismissSuggested).toHaveBeenCalledWith("s1", "s1");
    expect(row("Flaky test").querySelector(".threads-suggestion")).toHaveClass("pressed");
    await mac.yes();
    bar.move((c) => suggest(c, [docs]));
    expect(row("Flaky test")).toHaveClass("leaving");
    expect(card()).not.toHaveTextContent("Started");
    await wait(100);
    expect(said()).toBe("Dismissed");
    await wait(400);
    expect(screen.queryByText("Flaky test", { selector: ".threads-suggestion-name" })).toBeNull();
    expect(row("Docs sweep")).not.toHaveClass("leaving");
  });

  it("fades the last card when it was answered somewhere else", async () => {
    const bar = mount([flaky]);
    bar.move((c) => suggest(c, []));
    expect(card()!.closest(".sugg-fold")).toHaveClass("leaving");
    expect(card()!.closest(".sugg-fold")).not.toHaveClass("to-line");
    await wait(400);
    expect(card()).toBeNull();
    expect(document.querySelector(".threads")).toBeNull();
  });
});

describe("a start the Mac refuses", () => {
  it("brings the row back with the reason, and never says Started", async () => {
    const mac = reply();
    vi.mocked(api.startSuggested).mockReturnValue(mac.promise);
    mount([flaky, docs]);
    fireEvent.click(startOf("Flaky test"));
    await mac.no("No room for another thread.");
    expect(startOf("Flaky test")).toHaveTextContent("Start");
    expect(startOf("Flaky test")).not.toHaveTextContent("Started");
    expect(screen.getByRole("alert")).toHaveTextContent("No room for another thread.");
    expect(row("Flaky test")).not.toHaveClass("leaving");
  });

  it("takes the reason's line out once it has folded, so no blank line stays behind", async () => {
    const first = reply();
    const second = reply();
    vi.mocked(api.startSuggested).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    mount([flaky, docs]);
    fireEvent.click(startOf("Flaky test"));
    await first.no("No room for another thread.");
    fireEvent.click(startOf("Flaky test"));
    // Cleared by the new press: it is hidden from a reader at once, and gone once folded.
    expect(screen.queryByRole("alert")).toBeNull();
    await wait(400);
    expect(card()).not.toHaveTextContent("No room for another thread.");
    await second.yes();
  });
});

describe("an old refusal, once its row has gone", () => {
  /** Flaky test refused, then dropped from the Mac's list: its row folds away. */
  async function refusedAndDropped() {
    const mac = reply();
    vi.mocked(api.startSuggested).mockReturnValue(mac.promise);
    const bar = mount([flaky]);
    fireEvent.click(startOf("Flaky test"));
    await mac.no("No room for another thread.");
    bar.move((c) => suggest(c, []));
    await wait(4000);
    return bar;
  }

  it("is not shown on the next suggestion", async () => {
    const bar = await refusedAndDropped();
    await wait(400);
    expect(card()).toBeNull();
    bar.move((c) => suggest(c, [docs]));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(card()).not.toHaveTextContent("No room for another thread.");
  });

  it("is not shown on one that arrives while the refused row is still folding", async () => {
    const bar = await refusedAndDropped();
    bar.move((c) => suggest(c, [docs]));
    await wait(400);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(card()).not.toHaveTextContent("No room for another thread.");
  });
});

describe("what comes in, and where the keyboard goes", () => {
  it("does not animate what the chat was opened with, only what arrives", () => {
    const bar = mount([flaky]);
    expect(card()!.closest(".sugg-fold")).not.toHaveClass("entering");
    bar.move((c) => suggest(c, [flaky, docs]));
    expect(row("Docs sweep")).toHaveClass("entering");
    expect(row("Flaky test")).not.toHaveClass("entering");
  });

  it("brings in a card that arrives with the chat on screen", () => {
    const bar = mount([]);
    bar.move((c) => suggest(c, [flaky]));
    expect(card()!.closest(".sugg-fold")).toHaveClass("entering");
  });

  it("moves to the next row's Start when the focused row goes", async () => {
    const mac = reply();
    vi.mocked(api.startSuggested).mockReturnValue(mac.promise);
    mount([flaky, docs]);
    startOf("Flaky test").focus();
    fireEvent.click(startOf("Flaky test"));
    await mac.yes();
    await wait(750);
    expect(document.activeElement).toBe(startOf("Docs sweep"));
  });
});
