import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { forgetSent, keepSent, peekSent } from "../lib/sentPictures";
import { initialState, reducer, type State } from "../store";
import type { UiEvent } from "../types";
import { ChatStream } from "./ChatStream";
import { SentPictures } from "./SentPictures";

vi.mock("../api", () => ({ api: { messagePictures: vi.fn(), savePicture: vi.fn().mockResolvedValue(null) } }));

const png = (data: string) => ({ media_type: "image/png", data });
// The chat on screen is "s1" where nothing says (lib/slot.ts).
const tiles = (record: string, count: number) => <SentPictures record={record} count={count} />;
const settle = () => act(async () => {});
const viewer = () => screen.queryByRole("dialog", { name: /^Picture \d of \d$/ });

beforeEach(() => {
  forgetSent();
  vi.mocked(api.messagePictures).mockReset();
  vi.mocked(api.savePicture).mockClear();
});
afterEach(() => vi.useRealTimers());

describe("the pictures of a sent message", () => {
  it("are drawn as pictures, one button each, without asking when this window sent them", () => {
    keepSent("r1", [png("AAAA"), png("BBBB")]);
    render(tiles("r1", 2));
    const group = screen.getByRole("group", { name: "2 pictures you sent" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Open picture 1 of 2", "Open picture 2 of 2"]);
    expect(group.querySelectorAll("img")).toHaveLength(2);
    expect(api.messagePictures).not.toHaveBeenCalled();
  });

  it("are read from the chat's transcript otherwise, taking the last ones when two messages were joined", async () => {
    vi.mocked(api.messagePictures).mockResolvedValue([png("AAAA"), png("BBBB")]);
    render(tiles("r2", 1));
    await settle();
    expect(api.messagePictures).toHaveBeenCalledWith("s1", "r2");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect((screen.getByRole("group").querySelector("img") as HTMLImageElement).src).toBe(peekSent("r2")![1]!.url);
  });

  it("say so, with Try again, when they can't be read: never an endless wait", async () => {
    vi.useFakeTimers();
    vi.mocked(api.messagePictures).mockRejectedValue(new Error("Those pictures aren't in this chat's transcript."));
    render(tiles("r3", 2));
    for (let i = 0; i < 6; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    const calls = vi.mocked(api.messagePictures).mock.calls.length;
    expect(calls).toBeGreaterThan(1);
    expect(calls).toBeLessThan(8);
    expect(screen.getAllByText("Couldn’t load")).toHaveLength(2);
    vi.mocked(api.messagePictures).mockResolvedValue([png("AAAA"), png("BBBB")]);
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]));
    expect(screen.queryByText("Couldn’t load")).toBeNull();
    expect(screen.getByRole("group").querySelectorAll("img")).toHaveLength(2);
  });

  it("say quietly that one was sent when a finished turn's transcript has no such message: claude joined it into a later one", async () => {
    vi.mocked(api.messagePictures).mockResolvedValue(null);
    render(tiles("r14", 1));
    await settle();
    expect(screen.getByRole("note").textContent).toBe("1 picture sent with it");
    expect(screen.queryByText("Couldn’t load")).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
    expect(api.messagePictures).toHaveBeenCalledTimes(1);
  });

  it("are asked for as long as their turn runs: claude writes a message down only when it reads it", async () => {
    vi.useFakeTimers();
    vi.mocked(api.messagePictures).mockResolvedValue(null);
    const view = render(<SentPictures record="r15" count={1} waiting />);
    for (let i = 0; i < 4; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.queryByText("Couldn’t load")).toBeNull();
    vi.mocked(api.messagePictures).mockResolvedValue([png("AAAA")]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    expect(screen.getByRole("button", { name: "Open picture 1 of 1" })).toBeTruthy();
    // The turn's end changes nothing for one that was read.
    view.rerender(<SentPictures record="r15" count={1} />);
    await settle();
    expect(screen.getByRole("button", { name: "Open picture 1 of 1" })).toBeTruthy();
  });

  it("are given up on once the turn has ended without them, and drawn after all if they turn up", async () => {
    vi.mocked(api.messagePictures).mockResolvedValue(null);
    const view = render(<SentPictures record="r16" count={1} waiting />);
    await settle();
    expect(screen.queryByRole("note")).toBeNull();
    view.rerender(<SentPictures record="r16" count={1} />);
    await settle();
    expect(screen.getByRole("note").textContent).toBe("1 picture sent with it");
    // A turn that takes it up after all.
    vi.mocked(api.messagePictures).mockResolvedValue([png("AAAA")]);
    view.rerender(<SentPictures record="r16" count={1} waiting />);
    await settle();
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getByRole("button", { name: "Open picture 1 of 1" })).toBeTruthy();
  });

  it("come back by themselves when claude writes them down just after the turn ended, and are not asked for for ever", async () => {
    vi.useFakeTimers();
    vi.mocked(api.messagePictures).mockResolvedValue(null);
    render(tiles("r17", 1));
    await settle();
    expect(screen.getByRole("note").textContent).toBe("1 picture sent with it");
    vi.mocked(api.messagePictures).mockResolvedValue([png("AAAA")]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(screen.getByRole("button", { name: "Open picture 1 of 1" })).toBeTruthy();
    expect(screen.queryByRole("note")).toBeNull();

    // One that never turns up: a few more looks, then no more, with the line there all along.
    vi.mocked(api.messagePictures).mockReset().mockResolvedValue(null);
    render(tiles("r18", 1));
    for (let i = 0; i < 10; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    expect(api.messagePictures).toHaveBeenCalledTimes(5);
    expect(screen.getByRole("note").textContent).toBe("1 picture sent with it");
  });

  it("are asked for again when the next turn takes up a message sent mid-turn", async () => {
    const event = (state: State, event: UiEvent) => reducer(state, { type: "ui_event", event });
    const picture = png("AAAA");
    let state = reducer({ ...initialState, status: "running" }, { type: "user_sent", text: "look [Image #1]", pictures: { 1: picture }, record: "r19" });
    state = event(state, { kind: "turn_done", is_error: false, result: null, cost_usd: null, duration_ms: null, auth_hint: false, denied: 0, context_window: null });
    const stream = () => <ChatStream items={state.items} folder={null} sections live={state.status === "running"} onDecide={() => {}} onOpenFile={() => {}} />;
    // The window let its copy go, and claude has not read the message.
    vi.mocked(api.messagePictures).mockResolvedValue(null);
    const view = render(stream());
    await settle();
    expect(screen.getByRole("note").textContent).toBe("1 picture sent with it");
    // The next turn: the message moves into it, and the transcript has it now.
    vi.mocked(api.messagePictures).mockResolvedValue([picture]);
    state = event(state, { kind: "session_started", session_id: "s", model: "m", cwd: "/", permission_mode: "default", claude_version: "1" });
    view.rerender(stream());
    await settle();
    expect(screen.getByRole("button", { name: "Open picture 1 of 1" })).toBeTruthy();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("show a plain tile for one that isn't fit to show", async () => {
    vi.mocked(api.messagePictures).mockResolvedValue([null]);
    render(tiles("r4", 1));
    await settle();
    expect(screen.getByText("Can’t show this picture")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("that only this window holds are never asked for: once let go, it says quietly that one was sent", async () => {
    keepSent("w1", [png("AAAA")]);
    const view = render(<SentPictures record="w1" count={1} windowOnly />);
    expect(screen.getByRole("button", { name: "Open picture 1 of 1" })).toBeTruthy();
    view.unmount();
    render(<SentPictures record="w2" count={1} windowOnly />);
    expect(screen.getByRole("note").textContent).toBe("1 picture sent with it");
    expect(screen.queryByRole("group")).toBeNull();
    render(<SentPictures record="w3" count={2} windowOnly />);
    expect(screen.getAllByRole("note")[1].textContent).toBe("2 pictures sent with it");
    await settle();
    expect(api.messagePictures).not.toHaveBeenCalled();
  });

  it("open large on a click, move with the arrows, and close with Escape", () => {
    keepSent("r5", [png("AAAA"), png("BBBB")]);
    render(tiles("r5", 2));
    fireEvent.click(screen.getByRole("button", { name: "Open picture 1 of 2" }));
    expect(viewer()?.getAttribute("aria-label")).toBe("Picture 1 of 2");
    fireEvent.keyDown(viewer()!, { key: "ArrowRight" });
    expect(viewer()?.getAttribute("aria-label")).toBe("Picture 2 of 2");
    fireEvent.keyDown(viewer()!, { key: "ArrowRight" });
    expect(viewer()?.getAttribute("aria-label")).toBe("Picture 2 of 2");
    fireEvent.keyDown(viewer()!, { key: "ArrowLeft" });
    expect(viewer()?.getAttribute("aria-label")).toBe("Picture 1 of 2");
    fireEvent.keyDown(viewer()!, { key: "Escape" });
    expect(viewer()).toBeNull();
  });

  it("give the keyboard back to the picture it closed on", () => {
    keepSent("r8", [png("AAAA"), png("BBBB")]);
    render(tiles("r8", 2));
    fireEvent.click(screen.getByRole("button", { name: "Open picture 1 of 2" }));
    fireEvent.keyDown(viewer()!, { key: "ArrowRight" });
    fireEvent.keyDown(viewer()!, { key: "Escape" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Open picture 2 of 2");
  });

  it("zoom with ⌘+, ⌘− and a double click, and close from outside or the button", () => {
    keepSent("r6", [png("AAAA")]);
    render(tiles("r6", 1));
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Open picture 1 of 1" }));
    open();
    const big = () => viewer()!.querySelector("img") as HTMLImageElement;
    const scale = () => Number(/scale\(([\d.]+)\)/.exec(big().style.transform)?.[1] ?? 1);
    fireEvent.keyDown(viewer()!, { key: "=", metaKey: true });
    expect(scale()).toBeGreaterThan(1);
    fireEvent.keyDown(viewer()!, { key: "-", metaKey: true });
    expect(scale()).toBe(1);
    fireEvent.doubleClick(big());
    expect(scale()).toBeGreaterThan(1);
    fireEvent.doubleClick(big());
    expect(scale()).toBe(1);
    fireEvent.click(viewer()!.querySelector(".picture-stage")!);
    expect(viewer()).toBeNull();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(viewer()).toBeNull();
  });

  it("offer Copy Image and Save Image As… on a right click", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
    vi.stubGlobal("ClipboardItem", class { constructor(public items: Record<string, unknown>) {} });
    keepSent("r7", [png("AAAA")]);
    render(tiles("r7", 1));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Open picture 1 of 1" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save Image As…" }));
    expect(api.savePicture).toHaveBeenCalledWith({ media_type: "image/png", data: "AAAA" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open picture 1 of 1" }));
    fireEvent.contextMenu(viewer()!.querySelector("img")!);
    await act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: "Copy Image" })));
    expect(write).toHaveBeenCalledTimes(1);
    // Escape shuts the menu first, then the viewer.
    fireEvent.contextMenu(viewer()!.querySelector("img")!);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(viewer()).not.toBeNull();
    vi.unstubAllGlobals();
  });

  it("say in one line, under the picture or in the viewer, when it couldn't be saved or copied", async () => {
    const write = vi.fn().mockRejectedValue(new Error("NotAllowedError"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
    vi.stubGlobal("ClipboardItem", class { constructor(public items: Record<string, unknown>) {} });
    vi.mocked(api.savePicture).mockRejectedValue("No space left on device");
    keepSent("r13", [png("AAAA"), png("BBBB")]);
    render(tiles("r13", 2));
    const tile = () => screen.getByRole("button", { name: "Open picture 1 of 2" });
    const choose = (on: Element, item: string) => {
      fireEvent.contextMenu(on);
      return act(async () => void fireEvent.click(screen.getByRole("menuitem", { name: item })));
    };
    await choose(tile(), "Save Image As…");
    expect(screen.getByRole("alert").textContent).toBe("Couldn’t save the picture: No space left on device");
    await choose(tile(), "Copy Image");
    expect(screen.getByRole("alert").textContent).toBe("Couldn’t copy the picture.");
    fireEvent.click(tile());
    await choose(viewer()!.querySelector("img")!, "Copy Image");
    expect(within(viewer()!).getByRole("alert").textContent).toBe("Couldn’t copy the picture.");
    // Gone with the next picture.
    fireEvent.keyDown(viewer()!, { key: "ArrowRight" });
    expect(within(viewer()!).queryByRole("alert")).toBeNull();
    vi.mocked(api.savePicture).mockReset().mockResolvedValue(null);
    vi.unstubAllGlobals();
  });

  it("keep Escape to the viewer and the tile menu, so a waiting request isn't denied", () => {
    const heard = vi.fn((e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented);
    window.addEventListener("keydown", heard);
    keepSent("r9", [png("AAAA")]);
    render(tiles("r9", 1));
    fireEvent.click(screen.getByRole("button", { name: "Open picture 1 of 1" }));
    fireEvent.keyDown(viewer()!, { key: "Escape" });
    fireEvent.contextMenu(screen.getByRole("button", { name: "Open picture 1 of 1" }));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(heard).not.toHaveBeenCalled();
    window.removeEventListener("keydown", heard);
  });

  it("put the keyboard back where it was when the menu closes, in the viewer too", () => {
    keepSent("r10", [png("AAAA")]);
    render(tiles("r10", 1));
    const tile = screen.getByRole("button", { name: "Open picture 1 of 1" });
    tile.focus();
    fireEvent.contextMenu(tile);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(document.activeElement).toBe(tile);
    fireEvent.click(tile);
    fireEvent.contextMenu(viewer()!.querySelector("img")!);
    fireEvent.click(screen.getByRole("menuitem", { name: "Save Image As…" }));
    expect(document.activeElement).toBe(viewer());
  });

  it("are asked for before they scroll into sight: the margin is around the chat's own scroller", () => {
    const made: (IntersectionObserverInit | undefined)[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(_: unknown, options?: IntersectionObserverInit) {
          made.push(options);
        }
        observe() {}
        disconnect() {}
      },
    );
    const { container } = render(<div className="chat">{tiles("r11", 1)}</div>);
    expect(made[0]?.root).toBe(container.querySelector(".chat"));
    expect(made[0]?.rootMargin).toBe("800px 0px");
    vi.unstubAllGlobals();
  });

  it("stay, with the one open large, when a growing reply pushes the message far off screen", async () => {
    let scroll!: (near: boolean) => void;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
          scroll = (near) => act(() => tell([{ isIntersecting: near }]));
        }
        observe() {}
        disconnect() {}
      },
    );
    keepSent("r12", [png("AAAA")]);
    render(tiles("r12", 1));
    scroll(true);
    fireEvent.click(screen.getByRole("button", { name: "Open picture 1 of 1" }));
    scroll(false);
    await settle();
    expect(viewer()).toBeTruthy();
    // Shut, it's let go of like any other off screen.
    fireEvent.keyDown(viewer()!, { key: "Escape" });
    expect(screen.queryByRole("button", { name: /^Open picture/ })).toBeNull();
    scroll(true);
    expect(viewer()).toBeNull();
    vi.unstubAllGlobals();
  });
});
