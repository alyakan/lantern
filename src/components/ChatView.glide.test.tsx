// The pill back to the end: a short glide that follows a reply still being written, and gets out of the reader's way.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { initialState, type ChatItem, type State } from "../store";
import { recallScroll } from "../lib/scrollMemory";
import { ChatView } from "./ChatView";

const items: ChatItem[] = [
  { type: "user", id: "u1", text: "Add retries" },
  { type: "assistant", id: "a1", text: "Done." },
];
const more = (n: number): ChatItem[] => [...items, ...Array.from({ length: n }, (_, i): ChatItem => ({ type: "assistant", id: `m${i}`, text: "More." }))];

const running: State = { ...initialState, status: "running", folder: "/p", items };
const handlers = { onDecide: () => {}, onOpenFile: () => {} };
const VIEW = 500;

/** A chat `height` tall in a 500px view, which jsdom doesn't lay out: scrollTop is held to its range, as a browser's is. */
function chatOf(height: number, props: { state?: State; loadEarlier?: () => Promise<void> } = {}) {
  const size = { height, top: 0 };
  const view = render(<ChatView state={props.state ?? running} loadEarlier={props.loadEarlier} {...handlers} />);
  const chat = view.container.querySelector(".chat") as HTMLElement;
  Object.defineProperty(chat, "scrollHeight", { get: () => size.height, configurable: true });
  Object.defineProperty(chat, "clientHeight", { value: VIEW, configurable: true });
  Object.defineProperty(chat, "scrollTop", { get: () => size.top, set: (v: number) => (size.top = Math.max(0, Math.min(v, size.height - VIEW))), configurable: true });
  // Shown at its end, as a chat is.
  size.top = height - VIEW;
  fireEvent.scroll(chat);
  const rerender = (items: ChatItem[], grown = size.height) => {
    size.height = grown;
    view.rerender(<ChatView state={{ ...(props.state ?? running), items }} loadEarlier={props.loadEarlier} {...handlers} />);
  };
  /** The reader wheels up to `top`, and the pill shows. */
  const readAt = (top: number) => {
    fireEvent.wheel(chat);
    size.top = top;
    fireEvent.scroll(chat);
  };
  const pill = () => screen.queryByRole("button", { name: /Latest/ });
  return { ...view, chat, size, rerender, readAt, pill, click: () => fireEvent.click(screen.getByRole("button", { name: /Latest/ })) };
}

/** `n` frames go by, each followed by the scroll event a browser sends for it. */
const frames = (chat: HTMLElement, n: number) => {
  const seen: number[] = [];
  for (let i = 0; i < n; i++) {
    act(() => void vi.advanceTimersByTime(16));
    fireEvent.scroll(chat);
    seen.push(chat.scrollTop);
  }
  return seen;
};

const last = (seen: number[]) => seen[seen.length - 1];

beforeEach(() => vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the glide to the end", () => {
  it("moves there over about a third of a second, without the next words of the reply snapping it", () => {
    const { chat, readAt, click, rerender } = chatOf(1500);
    readAt(0);
    click();
    expect(chat.scrollTop).toBe(0);
    const first = frames(chat, 3);
    expect(first[0]).toBeGreaterThan(0);
    expect(first[2]).toBeLessThan(1000);
    rerender(more(1), 1540);
    expect(chat.scrollTop).toBe(first[2]);
    const rest = frames(chat, 30);
    expect(rest.every((top, i) => top >= (i ? rest[i - 1] : first[2]))).toBe(true);
    expect(chat.scrollTop).toBe(1040);
  });

  it("lands on the end of a reply that grew meanwhile, and follows it from there", () => {
    const { chat, readAt, click, rerender, size } = chatOf(1500);
    readAt(0);
    click();
    for (let n = 1; n <= 24; n++) {
      rerender(more(n), size.height + 20);
      frames(chat, 1);
    }
    expect(chat.scrollTop).toBe(size.height - VIEW);
    rerender(more(25), size.height + 200);
    expect(chat.scrollTop).toBe(size.height - VIEW);
  });

  it("starts no more than a screen and a half above the end, however far up you were", () => {
    const { chat, readAt, click } = chatOf(200_000);
    readAt(0);
    click();
    const [first] = frames(chat, 1);
    expect(first).toBeGreaterThanOrEqual(199_500 - 1.5 * VIEW);
    expect(first).toBeLessThan(199_500);
    frames(chat, 30);
    expect(chat.scrollTop).toBe(199_500);
  });

  it.each([
    ["the wheel", (chat: HTMLElement) => fireEvent.wheel(chat)],
    ["a finger", (chat: HTMLElement) => fireEvent.touchStart(chat)],
    ["the scrollbar, pressed", (chat: HTMLElement) => fireEvent.pointerDown(chat)],
    ["a key that scrolls", () => fireEvent.keyDown(document.body, { key: "PageUp" })],
  ])("stops where it is at %s, and stays there", (_, touch) => {
    const { chat, readAt, click, rerender, pill } = chatOf(1500);
    readAt(0);
    click();
    frames(chat, 4);
    const at = chat.scrollTop;
    touch(chat);
    expect(last(frames(chat, 30))).toBe(at);
    rerender(more(1), 1900);
    expect(chat.scrollTop).toBe(at);
    expect(pill()).not.toBeNull();
  });

  it("goes on while you type in the message box, where keys move the caret", () => {
    const { chat, readAt, click } = chatOf(1500);
    const box = document.body.appendChild(document.createElement("textarea"));
    readAt(0);
    click();
    fireEvent.keyDown(box, { key: "ArrowUp" });
    frames(chat, 30);
    expect(chat.scrollTop).toBe(1000);
    box.remove();
  });

  it("isn't thrown off by a key that doesn't scroll", () => {
    const { chat, readAt, click, rerender } = chatOf(1500);
    readAt(0);
    click();
    frames(chat, 3);
    fireEvent.keyDown(chat, { key: "Tab" });
    frames(chat, 30);
    expect(chat.scrollTop).toBe(1000);
    rerender(more(1), 1600);
    expect(chat.scrollTop).toBe(1100);
  });

  it("never takes its own scrolls for the reader's, so a place part way there isn't remembered", () => {
    const { chat, readAt, click, container, unmount } = chatOf(1500);
    // A turn with a size, so the view has a place in it to remember.
    (container.querySelector(".turn-section") as HTMLElement).getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100 }) as DOMRect;
    readAt(0);
    click();
    fireEvent.keyDown(chat, { key: "Tab" });
    frames(chat, 3);
    unmount();
    expect(recallScroll("s1:chat")).toBe(-1);
  });

  it("goes straight there with Reduce Motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("prefers-reduced-motion"), addEventListener: () => {}, removeEventListener: () => {} }));
    const { chat, readAt, click } = chatOf(200_000);
    readAt(0);
    click();
    expect(chat.scrollTop).toBe(199_500);
  });

  it("isn't started over by a second click", () => {
    const { chat, readAt, click } = chatOf(1500);
    readAt(0);
    click();
    frames(chat, 14);
    // Still far enough for the pill to be there.
    fireEvent.click(document.querySelector(".jump-latest")!);
    frames(chat, 9);
    expect(chat.scrollTop).toBe(1000);
  });

  it("stops when you leave the chat, which is remembered as at its end", () => {
    const { chat, readAt, click, unmount, size } = chatOf(1500);
    readAt(0);
    click();
    frames(chat, 3);
    const at = size.top;
    unmount();
    act(() => void vi.advanceTimersByTime(1000));
    expect(size.top).toBe(at);
    expect(recallScroll("s1:chat")).toBe(-1);
  });

  it("stops when earlier turns are asked for", () => {
    const { chat, readAt, click } = chatOf(1500, { state: { ...running, earlierTurns: 3 }, loadEarlier: () => new Promise(() => {}) });
    readAt(0);
    click();
    frames(chat, 3);
    const at = chat.scrollTop;
    fireEvent.click(screen.getByRole("button", { name: /Show earlier messages/ }));
    expect(last(frames(chat, 30))).toBe(at);
  });

  it("is how a message of your own, sent from further up, gets to the end", () => {
    const { chat, readAt, rerender } = chatOf(1500);
    readAt(0);
    rerender([...items, { type: "user", id: "u2", text: "And the tests?" }], 1600);
    expect(chat.scrollTop).toBe(0);
    frames(chat, 30);
    expect(chat.scrollTop).toBe(1100);
  });

  it("isn't how a chat already at its end follows one: that is at once", () => {
    const { chat, rerender } = chatOf(1500);
    chat.scrollTop = 1000;
    rerender([...items, { type: "user", id: "u2", text: "And the tests?" }], 1600);
    expect(chat.scrollTop).toBe(1100);
  });
});
