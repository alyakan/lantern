import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveViewEvent } from "../api";
import { groupItems } from "../lib/activity";
import { resetLiveViews } from "../lib/liveViews";
import { initialState, reducer, type ChatItem } from "../store";
import { ChatStream } from "./ChatStream";

const mocks = vi.hoisted(() => ({ liveViewDraw: vi.fn(), liveViewPlace: vi.fn(), liveViewAway: vi.fn(), liveViewDrop: vi.fn() }));
vi.mock("../api", () => ({ api: mocks }));

const words = "Build time: July 6, August 9 minutes.";
const hostile = `<p>July 6</p><script>parent.__TAURI_INTERNALS__.invoke('x')</script><img src=x onerror="window.ran=true">`;
const parts = [{ text: "Slower.\n\n" }, { text: words, widget: { title: "Build time", source: hostile, done: true } }];
const reply = (more: Partial<Extract<ChatItem, { type: "assistant" }>> = {}): ChatItem => ({ type: "assistant", id: "b", text: `Slower.\n\n${words}\n\nBy a lot.`, parts, ...more });

const drawn = (items: ChatItem[], coordinator = false) => render(<ChatStream items={items} folder={null} onDecide={() => {}} onOpenFile={() => {}} coordinator={coordinator} threadNamed={() => null} />);
/** What the app says of the latest view drawn. */
const say = (event: LiveViewEvent, nth = -1) => act(() => mocks.liveViewDraw.mock.calls.slice(nth)[0][4](event));
const picture = { kind: "picture", png: "AAAA", width: 600, height: 120 } as const;

beforeEach(() => {
  resetLiveViews();
  for (const mock of Object.values(mocks)) mock.mockReset().mockResolvedValue(undefined);
  mocks.liveViewPlace.mockResolvedValue(true);
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { value: 600, configurable: true });
  document.elementFromPoint = () => document.querySelector(".live-view-stage");
  HTMLElement.prototype.getBoundingClientRect = () => ({ x: 10, y: 20, left: 10, top: 20, right: 610, bottom: 140, width: 600, height: 120, toJSON: () => "" });
});
afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
  delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect;
});

describe("a live view in a reply", () => {
  it("is a picture between the reply's words, and nothing of its page is in the window's", () => {
    const { container } = drawn([reply()]);
    expect(mocks.liveViewDraw).toHaveBeenCalledWith("s1/b#1", hostile, expect.stringContaining("--accent"), 600, expect.any(Function));
    say(picture);
    expect(screen.getByRole("img", { name: words })).toHaveAttribute("src", "data:image/png;base64,AAAA");
    expect(container.querySelector("iframe, script, object, embed, .live-view img[onerror]")).toBeNull();
    expect(container.innerHTML).not.toContain("onerror");
    const text = container.textContent!;
    expect(text.indexOf("Slower.")).toBeLessThan(text.indexOf("Live view · Build time"));
    expect(text.indexOf("Live view · Build time")).toBeLessThan(text.indexOf("By a lot."));
    // Its words are its picture's, not said twice.
    expect(screen.queryByText(words)).toBeNull();
  });

  it("comes as its words where it can't be drawn", async () => {
    mocks.liveViewDraw.mockRejectedValue("no such command");
    drawn([reply()]);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByText("Live view")).toBeNull();
    cleanup();
    resetLiveViews();
    mocks.liveViewDraw.mockResolvedValue(undefined);
    drawn([reply()]);
    say({ kind: "unsealed" });
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText("Live view")).toBeNull();
  });

  it("says so when it stopped, in words, and is drawn again on Reload", () => {
    drawn([reply()]);
    say({ kind: "stopped" });
    expect(screen.getByText(/This view stopped/)).toBeInTheDocument();
    expect(screen.getByText(words)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(mocks.liveViewDraw).toHaveBeenCalledTimes(2);
    say(picture);
    expect(screen.getByRole("img", { name: words })).toBeInTheDocument();
    say({ kind: "failed" });
    expect(screen.getByText(/controls don't work/)).toBeInTheDocument();
  });

  it("stands over its picture while the pointer is on it, and goes when the chat moves or something covers it", async () => {
    vi.useFakeTimers();
    try {
      const { container } = drawn([reply()]);
      say(picture);
      const stage = container.querySelector(".live-view-stage")!;
      // Drawn, but nobody is on it.
      expect(mocks.liveViewPlace).not.toHaveBeenCalled();
      fireEvent.mouseEnter(stage, { clientX: 100, clientY: 60 });
      expect(mocks.liveViewPlace).toHaveBeenLastCalledWith("s1/b#1", { x: 10, y: 20, width: 600, height: 120, from: 0, to: 120 });
      await act(() => vi.advanceTimersByTimeAsync(1));
      fireEvent.scroll(window);
      expect(mocks.liveViewAway).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(mocks.liveViewPlace).toHaveBeenCalledTimes(2);
      // A dialog of Lantern's.
      document.elementFromPoint = () => document.body;
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(mocks.liveViewAway).toHaveBeenCalledTimes(2);
      document.elementFromPoint = () => stage;
      // It is closed, and the pointer moves: back again. Off the view, it goes and stays gone.
      fireEvent.mouseMove(window, { clientX: 101, clientY: 60 });
      expect(mocks.liveViewPlace).toHaveBeenCalledTimes(3);
      await act(() => vi.advanceTimersByTimeAsync(1));
      fireEvent.mouseMove(window, { clientX: 5, clientY: 5 });
      expect(mocks.liveViewAway).toHaveBeenCalledTimes(3);
      fireEvent.scroll(window);
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(mocks.liveViewPlace).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is drawn again when its web view was let go, then put over", async () => {
    const { container } = drawn([reply()]);
    say(picture);
    mocks.liveViewPlace.mockResolvedValueOnce(false);
    await act(async () => void fireEvent.mouseEnter(container.querySelector(".live-view-stage")!, { clientX: 100, clientY: 60 }));
    expect(mocks.liveViewDraw).toHaveBeenCalledTimes(2);
    // Its picture stays meanwhile.
    expect(screen.getByRole("img", { name: words })).toBeInTheDocument();
    say(picture);
    expect(mocks.liveViewPlace).toHaveBeenCalledTimes(2);
  });

  it("draws no more at once than the app keeps", () => {
    drawn([0, 1, 2, 3, 4].map((n) => reply({ id: `b${n}` })));
    expect(mocks.liveViewDraw).toHaveBeenCalledTimes(3);
    say(picture, 0);
    expect(mocks.liveViewDraw).toHaveBeenCalledTimes(4);
  });

  it("stands under a coordinator's card, its words under Details", () => {
    drawn([reply({ card: { headline: "Two are in.", lines: [] } })], true);
    say(picture);
    expect(screen.getByRole("img", { name: words })).toBeInTheDocument();
    expect(screen.queryByText("By a lot.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("By a lot.")).toBeInTheDocument();
  });
});

describe("a reply with a view, in the chat's state", () => {
  it("keeps its layout, whether it or its words came first", () => {
    let s = reducer(initialState, { type: "ui_event", event: { kind: "widgets", block_id: "b", parts } });
    s = reducer(s, { type: "ui_event", event: { kind: "text_delta", parent: null, block_id: "b", text: "Slower." } });
    expect(s.items).toEqual([expect.objectContaining({ id: "b", text: "Slower.", parts })]);
  });
  it("stays in the conversation when said between steps", () => {
    const tool = (id: string): ChatItem => ({ type: "tool", id, name: "Bash", summary: "ls", status: "done", output: "", edit: null, children: [] }) as unknown as ChatItem;
    const items: ChatItem[] = [tool("1"), { ...reply(), text: "Short." } as ChatItem, tool("2"), { type: "assistant", id: "c", text: "Done." }];
    expect(groupItems(items).map((r) => r.id)).toContain("b");
  });
});
