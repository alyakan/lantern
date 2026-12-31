import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { initialState, reducer, type ChatItem } from "../store";
import { NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import { visibleProposals } from "../lib/threads";
import { recallScroll } from "../lib/scrollMemory";
import { ChatView } from "./ChatView";
import { ALLOW_ARRIVE_MS } from "./PermissionCard";

const items: ChatItem[] = [
  { type: "user", id: "u1", text: "Add retries" },
  { type: "assistant", id: "a1", text: "Done." },
];

/** A scroll the reader makes: a turn of the wheel, then the scroll it causes. (A bare scroll event is the browser's own.) */
const byHand = (el: HTMLElement) => {
  fireEvent.wheel(el);
  fireEvent.scroll(el);
};

describe("ChatView under a thread's story", () => {
  const tool = (id: string): ChatItem => ({ type: "tool", id, name: "Read", summary: `/p/${id}.ts`, status: "done", output: "raw output", edit: null, children: [], startedAt: 0 });
  const steps = (turn: string) => Array.from({ length: 10 }, (_, i) => tool(`${turn}-${i}`));
  const long: ChatItem[] = [{ type: "user", id: "u1", text: "Add retries" }, { type: "assistant", id: "a1", text: "I'll look first." }, ...steps("t1"), { type: "assistant", id: "a2", text: "Retries are in." }];
  const props = { onDecide: () => {}, onOpenFile: () => {} };
  const work = (container: HTMLElement) => container.querySelectorAll(".turn-section .activity");

  it("shows the header over the conversation, and folds a long conversation's work behind Show the raw work", () => {
    const { container } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items: long }} top={<div>The story</div>} foldRaw {...props} />);
    expect(screen.getByText("The story")).toBeTruthy();
    expect(work(container)).toHaveLength(0);
    // The count is of the steps it hides, not of the messages that still show.
    fireEvent.click(screen.getByRole("button", { name: /Show the raw work\s*10 steps/ }));
    expect(work(container)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Hide the raw work" }));
    expect(work(container)).toHaveLength(0);
  });

  it("keeps every message and reply in sight while folded, in the middle of a turn too", () => {
    const midTurn: ChatItem[] = [...long, { type: "user", id: "u2", text: "Now the tests" }, { type: "assistant", id: "a3", text: "On the tests now." }, ...steps("t2")];
    const { container, rerender } = render(<ChatView state={{ ...initialState, status: "running", folder: "/p", items: midTurn }} top={<div>The story</div>} foldRaw {...props} />);
    for (const text of ["Add retries", "I'll look first.", "Retries are in.", "Now the tests", "On the tests now."]) expect(screen.getByText(text)).toBeVisible();
    expect(work(container)).toHaveLength(0);
    expect(screen.getByRole("status", { name: "Claude is thinking" })).toBeVisible();
    // The reply as it comes in after the work.
    rerender(<ChatView state={{ ...initialState, status: "running", folder: "/p", items: [...midTurn, { type: "assistant", id: "a4", text: "The tests pass." }] }} top={<div>The story</div>} foldRaw {...props} />);
    expect(screen.getByText("The tests pass.")).toBeVisible();
  });

  it("hides hook cards and answered requests", () => {
    const answered: ChatItem[] = [
      ...long,
      { type: "permission", id: "p1", toolName: "ExitPlanMode", input: { plan: "The whole plan" }, decision: "allowed" },
      { type: "hook", id: "h1", text: "Check it" },
    ];
    const { container } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items: answered }} foldRaw {...props} />);
    expect(container.textContent).not.toContain("Check it");
    expect(container.textContent).not.toMatch(/plan/i);
  });

  it("has nothing to fold in a long conversation of messages alone", () => {
    const talk = Array.from({ length: 30 }, (_, i): ChatItem => ({ type: "assistant", id: `a${i}`, text: `Reply ${i}.` }));
    render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items: talk }} foldRaw {...props} />);
    expect(screen.queryByRole("button", { name: /raw work/ })).toBeNull();
    expect(screen.getByText("Reply 29.")).toBeVisible();
  });

  it("leaves a short conversation open", () => {
    const { container } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items }} top={<div>The story</div>} foldRaw {...props} />);
    expect(container.textContent).toContain("Done.");
    expect(screen.queryByRole("button", { name: /raw work/ })).toBeNull();
  });

  it("never folds a chat that isn't a thread's", () => {
    const { container } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items: long }} {...props} />);
    expect(work(container)).toHaveLength(1);
  });

  it("shows a waiting card even in a long folded conversation", () => {
    const waiting: ChatItem[] = [...long, { type: "permission", id: "p1", toolName: "Bash", input: { command: "ls" }, decision: null }];
    const { container } = render(<ChatView state={{ ...initialState, status: "running", folder: "/p", items: waiting }} top={<div>The story</div>} foldRaw {...props} />);
    expect(work(container)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^Allow/ })).toBeVisible();
  });
});

describe("ChatView", () => {
  it("offers a way back to the end once you've scrolled up from it", () => {
    const { container } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items }} onDecide={() => {}} onOpenFile={() => {}} />);
    const chat = container.querySelector(".chat") as HTMLElement;
    // jsdom lays nothing out: a 2000px conversation in a 500px view.
    Object.defineProperty(chat, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(chat, "clientHeight", { value: 500, configurable: true });
    let top = 0;
    Object.defineProperty(chat, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });

    top = 1500;
    byHand(chat);
    expect(screen.queryByRole("button", { name: /Latest/ })).toBeNull();
    top = 600;
    byHand(chat);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    fireEvent.click(screen.getByRole("button", { name: /Latest/ }));
    vi.advanceTimersByTime(500);
    vi.useRealTimers();
    // There, by the glide (ChatView.glide.test.tsx).
    expect(top).toBe(1500);
    byHand(chat);
    expect(screen.queryByRole("button", { name: /Latest/ })).toBeNull();
  });

  /** A 500px view of a chat `height` tall, at its end, as the browser keeps it (jsdom lays nothing out). */
  const laidOut = (chat: HTMLElement, height: number) => {
    const page = { height, top: height - 500 };
    Object.defineProperty(chat, "scrollHeight", { get: () => page.height, configurable: true });
    Object.defineProperty(chat, "clientHeight", { value: 500, configurable: true });
    Object.defineProperty(chat, "scrollTop", { get: () => page.top, set: (v: number) => (page.top = Math.max(0, Math.min(v, page.height - 500))), configurable: true });
    return page;
  };
  /** One event of a trackpad's scroll: the wheel, then the scroll it makes. */
  const trackpad = (chat: HTMLElement, by: number) => {
    fireEvent.wheel(chat, { deltaY: by });
    chat.scrollTop += by;
    fireEvent.scroll(chat);
  };
  const reply = (n: number): ChatItem[] => [...items, { type: "assistant", id: "a2", text: "word ".repeat(n) }];
  const live = (list: ChatItem[]) => <ChatView state={{ ...initialState, status: "running", folder: "/p", items: list }} onDecide={() => {}} onOpenFile={() => {}} />;

  it("lets a slow scroll up go on while a reply streams in, and shows the way back however near the end it is", () => {
    const { container, rerender } = render(live(items));
    const chat = container.querySelector(".chat") as HTMLElement;
    const page = laidOut(chat, 2000);
    for (let n = 1; n <= 30; n++) {
      trackpad(chat, -3);
      page.height += 10;
      rerender(live(reply(n)));
      expect(page.top).toBe(1500 - 3 * n);
      expect(screen.getByRole("button", { name: /Latest/ })).toBeInTheDocument();
    }
  });

  it("stops following at the wheel itself: a word that lands before the chat has moved doesn't undo the first step", () => {
    const { container, rerender } = render(live(items));
    const chat = container.querySelector(".chat") as HTMLElement;
    const page = laidOut(chat, 2000);
    rerender(live(reply(1)));
    fireEvent.wheel(chat, { deltaY: -2 });
    // The event of Lantern's own last move to the end comes in after it, and is no return of the reader's.
    fireEvent.scroll(chat);
    page.height += 20;
    rerender(live(reply(2)));
    expect(page.top).toBe(1500);
  });

  it("follows again once the reader is back at the very end, also at one that moved on as they got there", () => {
    const { container, rerender } = render(live(items));
    const chat = container.querySelector(".chat") as HTMLElement;
    const page = laidOut(chat, 2000);
    trackpad(chat, -60);
    trackpad(chat, 40);
    page.height = 2010;
    rerender(live(reply(1)));
    expect(page.top).toBe(1480);
    trackpad(chat, 600);
    expect(screen.queryByRole("button", { name: /Latest/ })).toBeNull();
    page.height = 2100;
    rerender(live(reply(2)));
    expect(page.top).toBe(1600);
    // Up, and down to where the end was a moment ago.
    trackpad(chat, -60);
    fireEvent.wheel(chat, { deltaY: 60 });
    page.top = 1600;
    page.height = 2125;
    fireEvent.scroll(chat);
    page.height = 2150;
    rerender(live(reply(3)));
    expect(page.top).toBe(1650);
  });

  it("goes on following after a wheel up that moved nothing here (a box in the chat scrolled instead)", () => {
    vi.useFakeTimers();
    try {
      const { container, rerender } = render(live(items));
      const chat = container.querySelector(".chat") as HTMLElement;
      const page = laidOut(chat, 2000);
      fireEvent.wheel(chat, { deltaY: -40 });
      page.height = 2100;
      act(() => void vi.advanceTimersByTime(700));
      expect(page.top).toBe(1600);
      page.height = 2200;
      rerender(live(reply(1)));
      expect(page.top).toBe(1700);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets what arrives while you watch settle in, but not what it was first drawn with or a load of many at once", async () => {
    const props = { onDecide: () => {}, onOpenFile: () => {} };
    const base = { ...initialState, status: "running" as const, folder: "/p" };
    const { container, rerender } = render(<ChatView state={{ ...base, items }} {...props} />);
    await Promise.resolve();
    expect(container.querySelectorAll(".enter")).toHaveLength(0);
    const more: ChatItem[] = [...items, { type: "user", id: "u2", text: "And the tests?" }];
    rerender(<ChatView state={{ ...base, items: more }} {...props} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector(".turn-section[data-turn='u2']")?.classList.contains("enter")).toBe(true);
    const many: ChatItem[] = [...more, ...[3, 4].map((n): ChatItem => ({ type: "user", id: `u${n}`, text: `Question ${n}` }))];
    rerender(<ChatView state={{ ...base, items: many }} {...props} />);
    await new Promise((r) => setTimeout(r, 0));
    // Two turns at once: a short history loading, not something happening.
    expect(container.querySelector(".turn-section[data-turn='u3']")?.classList.contains("enter")).toBe(false);
  });

  describe("a card waiting for an answer", () => {
    const waiting: ChatItem[] = [...items, { type: "permission", id: "p1", toolName: "Bash", input: { command: "rm -rf build" }, decision: null }];
    const running = { ...initialState, status: "running" as const, folder: "/p", items: waiting };
    afterEach(() => {
      vi.useRealTimers();
      // Whatever the last test's Escape was for, this one's presses are their own.
      fireEvent.pointerDown(document.body);
    });
    /** The chat with its request long enough in sight for Escape to answer it. */
    const seen = (onDecide: (id: string, allow: boolean) => void) => {
      vi.useFakeTimers();
      render(<ChatView front state={running} onDecide={onDecide} onOpenFile={() => {}} />);
      act(() => vi.advanceTimersByTime(ALLOW_ARRIVE_MS));
    };

    it("says the chat waits for you, with no spinner, instead of that Claude is thinking", () => {
      const { container } = render(<ChatView front state={running} onDecide={() => {}} onOpenFile={() => {}} />);
      expect(screen.getByText("Waiting for your answer")).toBeInTheDocument();
      expect(container.querySelector(".spinner")).toBeNull();
    });

    it("is denied by Escape in the chat in front, never allowed, and not while typing or in a dialog", () => {
      const onDecide = vi.fn();
      seen(onDecide);
      // The chat's own box, as the window has it.
      const composer = document.createElement("div");
      composer.className = "composer";
      const box = document.createElement("textarea");
      composer.appendChild(box);
      document.body.appendChild(composer);
      box.value = "half a sentence";
      fireEvent.keyDown(box, { key: "Escape" });
      expect(onDecide).not.toHaveBeenCalled();
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.appendChild(dialog);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onDecide).not.toHaveBeenCalled();
      dialog.remove();
      // That press was the dialog's: something else is done before the next one counts.
      fireEvent.pointerDown(box);
      box.value = "";
      fireEvent.keyDown(box, { key: "Escape" });
      expect(onDecide).toHaveBeenCalledWith("p1", false);
      fireEvent.keyDown(window, { key: "Enter" });
      expect(onDecide).toHaveBeenCalledTimes(1);
      composer.remove();
    });

    it("isn't denied by the Escape that closes its Always allow… menu, or one pressed in another pane's editor", () => {
      const onDecide = vi.fn();
      seen(onDecide);
      fireEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(screen.queryByRole("button", { name: /^Always allow/, expanded: true })).toBeNull();
      expect(onDecide).not.toHaveBeenCalled();
      const editor = document.createElement("div");
      editor.className = "monaco-editor";
      const hidden = document.createElement("textarea");
      editor.appendChild(hidden);
      document.body.appendChild(editor);
      fireEvent.keyDown(hidden, { key: "Escape" });
      expect(onDecide).not.toHaveBeenCalled();
      editor.remove();
    });

    it("isn't denied by an Escape already on its way as the request comes in", () => {
      vi.useFakeTimers();
      const onDecide = vi.fn();
      const view = (state: typeof running) => <ChatView front state={state} onDecide={onDecide} onOpenFile={() => {}} />;
      const { rerender } = render(view({ ...running, items }));
      act(() => vi.advanceTimersByTime(5000));
      rerender(view(running));
      fireEvent.keyDown(window, { key: "Escape" });
      act(() => vi.advanceTimersByTime(ALLOW_ARRIVE_MS - 1));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onDecide).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onDecide).toHaveBeenCalledWith("p1", false);
    });

    it("spends an Escape on whatever it closed, so a second press denies nothing", () => {
      const onDecide = vi.fn();
      seen(onDecide);
      for (const role of ["menu", "dialog", "alertdialog"]) {
        const over = document.createElement("div");
        over.setAttribute("role", role);
        // Closed by its own handler, before the chat hears the press.
        over.addEventListener("keydown", () => over.remove());
        document.body.appendChild(over);
        fireEvent.keyDown(over, { key: "Escape" });
        fireEvent.keyDown(window, { key: "Escape" });
        expect(onDecide, role).not.toHaveBeenCalled();
        fireEvent.keyDown(window, { key: "Shift" });
      }
      // Something that isn't any of those, and used the press (a recalled prompt taken back).
      const field = document.createElement("div");
      field.addEventListener("keydown", (e) => e.preventDefault());
      document.body.appendChild(field);
      fireEvent.keyDown(field, { key: "Escape" });
      field.remove();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onDecide).not.toHaveBeenCalled();
      fireEvent.pointerDown(document.body);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onDecide).toHaveBeenCalledWith("p1", false);
    });

    it("isn't answered by Escape from a chat on the canvas, or when two cards wait", () => {
      const onDecide = vi.fn();
      const { unmount } = render(<ChatView state={running} onDecide={onDecide} onOpenFile={() => {}} />);
      fireEvent.keyDown(window, { key: "Escape" });
      unmount();
      const two = { ...running, items: [...waiting, { type: "permission" as const, id: "p2", toolName: "Bash", input: {}, decision: null }] };
      render(<ChatView front state={two} onDecide={onDecide} onOpenFile={() => {}} />);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onDecide).not.toHaveBeenCalled();
    });
  });

  it("follows new messages by scrolling only the chat, never the page around it", () => {
    // scrollIntoView scrolls every scrollable ancestor too, the page included: message by message, the whole app
    // slid up and out of the window.
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const props = { onDecide: () => {}, onOpenFile: () => {} };
    const { container, rerender } = render(<ChatView state={{ ...initialState, status: "running", folder: "/p", items }} {...props} />);
    const chat = container.querySelector(".chat") as HTMLElement;
    Object.defineProperty(chat, "scrollHeight", { value: 2000, configurable: true });

    rerender(<ChatView state={{ ...initialState, status: "running", folder: "/p", items: [...items, { type: "assistant", id: "a2", text: "More." }] }} {...props} />);
    expect(chat.scrollTop).toBe(2000);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("stays at the end when what is in the chat grows after it showed (code coloured, a diagram drawn), and leaves a reader who scrolled up alone", () => {
    // jsdom has no ResizeObserver: ones that say what they watch and let the test say when something resized.
    const observers: { targets: Element[]; cb: () => void }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        targets: Element[] = [];
        constructor(cb: () => void) {
          observers.push({ targets: this.targets, cb });
        }
        observe(el: Element) {
          this.targets.push(el);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    try {
      const { container } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items }} onDecide={() => {}} onOpenFile={() => {}} />);
      const chat = container.querySelector(".chat") as HTMLElement;
      // The chat's own observer: it watches the chat, and also what is in it, since that is what grows.
      const mine = observers.find((o) => o.targets.includes(chat));
      expect(mine).toBeDefined();
      expect(mine!.targets.some((el) => el !== chat && chat.contains(el))).toBe(true);
      const resized = () => mine!.cb();
      let height = 2000;
      Object.defineProperty(chat, "scrollHeight", { get: () => height, configurable: true });
      Object.defineProperty(chat, "clientHeight", { value: 500, configurable: true });
      let top = 0;
      Object.defineProperty(chat, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
      // At the end, as a chat shown at its end is.
      top = 1500;
      byHand(chat);
      height = 2600;
      resized();
      expect(top).toBe(2600);
      // A reader who scrolled up to read isn't pulled to the end by it.
      top = 600;
      byHand(chat);
      height = 3200;
      resized();
      expect(top).not.toBe(3200);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("doesn't take the scroll event its own move to the end makes for the reader scrolling up, even when the chat has grown by then", () => {
    // Lantern puts a chat at its end by setting its scroll position; the browser reports that a frame later, and by then
    // the code in it has its colours and the chat is taller. Read as the reader's, it said "scrolled up": what was
    // remembered was the middle of the chat, and coming back to it put you there.
    const observers: { targets: Element[]; cb: () => void }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        targets: Element[] = [];
        constructor(cb: () => void) {
          observers.push({ targets: this.targets, cb });
        }
        observe(el: Element) {
          this.targets.push(el);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    try {
      const props = { onDecide: () => {}, onOpenFile: () => {} };
      const { container, rerender } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items }} {...props} />);
      const chat = container.querySelector(".chat") as HTMLElement;
      const mine = observers.find((o) => o.targets.includes(chat))!;
      let height = 2000;
      Object.defineProperty(chat, "scrollHeight", { get: () => height, configurable: true });
      Object.defineProperty(chat, "clientHeight", { value: 500, configurable: true });
      let top = 0;
      Object.defineProperty(chat, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
      // A new message: Lantern follows it to the end.
      rerender(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items: [...items, { type: "assistant", id: "a2", text: "More." }] }} {...props} />);
      expect(top).toBe(2000);
      // The chat grows before the browser reports that move, which is then 200px from the end.
      height = 2700;
      fireEvent.scroll(chat);
      mine.cb();
      expect(top).toBe(2700);
      // And what was remembered is "at the end" (-1): coming back to this chat follows its end.
      expect(recallScroll("s1:chat")).toBe(-1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the reader's choice through scrolls the browser makes by itself, whichever way they would read", () => {
    const observers: { targets: Element[]; cb: () => void }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        targets: Element[] = [];
        constructor(cb: () => void) {
          observers.push({ targets: this.targets, cb });
        }
        observe(el: Element) {
          this.targets.push(el);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    // The clock the chat tells the reader's last input by.
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const { container } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items }} onDecide={() => {}} onOpenFile={() => {}} />);
      const chat = container.querySelector(".chat") as HTMLElement;
      const mine = observers.find((o) => o.targets.includes(chat))!;
      let height = 2000;
      Object.defineProperty(chat, "scrollHeight", { get: () => height, configurable: true });
      Object.defineProperty(chat, "clientHeight", { value: 500, configurable: true });
      let top = 0;
      Object.defineProperty(chat, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
      // Shown at its end.
      top = 1500;
      fireEvent.scroll(chat);
      // The reader scrolls up to read: that is what is meant now.
      top = 600;
      byHand(chat);
      now += 5000;
      // The browser scrolls the chat by itself (clamped after a resize, say) to where it reads as the end: not the reader's.
      top = 1500;
      fireEvent.scroll(chat);
      height = 3000;
      mine.cb();
      expect(top).not.toBe(3000);
      now += 5000;
      // The reader goes to the end by hand: now the end is meant, and it follows what grows.
      top = 2500;
      byHand(chat);
      height = 3400;
      mine.cb();
      expect(top).toBe(3400);
      expect(recallScroll("s1:chat")).toBe(-1);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("keeps the reader where they read as the chat resizes, and remembers the place as it is by then", async () => {
    let resized = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          resized = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    try {
      const { container } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items }} onDecide={() => {}} onOpenFile={() => {}} />);
      const chat = container.querySelector(".chat") as HTMLElement;
      let top = 0;
      Object.defineProperty(chat, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
      Object.defineProperty(chat, "scrollHeight", { value: 2000, configurable: true });
      Object.defineProperty(chat, "clientHeight", { value: 500, configurable: true });
      // Shown at its end.
      top = 1500;
      fireEvent.scroll(chat);
      chat.getBoundingClientRect = () => ({ top: 0, bottom: 500, height: 500, width: 600 }) as DOMRect;
      /** Draws `el` at `y` in the chat's content, `height` tall (jsdom has no layout). */
      const draw = (el: Element, y: number, height: number) => (el.getBoundingClientRect = () => ({ top: y - top, bottom: y + height - top, height, width: 600 }) as DOMRect);
      const turn = chat.querySelector("[data-turn]") as HTMLElement;
      const reply = turn.querySelector(".msg.assistant") as HTMLElement;
      const paragraph = reply.querySelector("p") as HTMLElement;
      draw(turn, 0, 900);
      draw(reply, 0, 900);
      draw(paragraph, 300, 300);
      top = 450;
      byHand(chat);
      fireEvent.scroll(chat);
      // Something above the paragraph, in the same reply, takes its height (a picture loading).
      draw(turn, 0, 1020);
      draw(reply, 0, 1020);
      draw(paragraph, 420, 300);
      resized();
      // Not under the reader's fingers: once the trackpad rests.
      expect(top).toBe(450);
      await waitFor(() => expect(top).toBe(570));
      expect(recallScroll("s1:chat")).toMatchObject({ px: 570, width: 600 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("has a branch to merge in the conversation where it was proposed, and keeps it there as the chat goes on", () => {
    const merge = { worker: "w1", name: "Login form", branch: "lantern/w1", into: "main", summary: "It is done.", commits: 1, files: [], uncommitted: 0, loose: [], verdict: null };
    let state = reducer({ ...initialState, status: "idle", folder: "/p", items }, { type: "ui_event", event: { kind: "merge_proposed", thread: "t1", ...merge } });
    const view = () => (
      <NodeActionsContext.Provider value={{} as NodeActions}>
        <ChatView state={state} merges={state.proposals} onDecide={() => {}} onOpenFile={() => {}} />
      </NodeActionsContext.Provider>
    );
    const { container, rerender } = render(view());
    const card = screen.getByRole("region", { name: "Ready to merge: Login form" });
    expect(container.querySelector(".chat")).toContainElement(card);
    state = { ...state, items: [...state.items, { type: "user", id: "later", text: "And the next thing?" }, { type: "assistant", id: "later-r", text: "On it." }] };
    rerender(view());
    expect(card.compareDocumentPosition(screen.getByText("And the next thing?")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The thread works again, or its branch moved: nothing is left of it.
    const open = state;
    state = reducer(state, { type: "ui_event", event: { kind: "merge_resolved", worker: "w1", outcome: "changed", detail: "It started working again." } });
    state = { ...state, proposals: visibleProposals(state.proposals, null) };
    rerender(view());
    expect(screen.queryByRole("region", { name: /Login form/ })).toBeNull();
    state = open;
    // Merged: a line in the same place.
    state = reducer(state, { type: "ui_event", event: { kind: "merge_resolved", worker: "w1", outcome: "merged", detail: "main" } });
    rerender(view());
    const line = screen.getByRole("region", { name: "Merged: Login form" });
    expect(line.compareDocumentPosition(screen.getByText("And the next thing?")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("has a merge nobody answered before a restart back where it was, once its thread is", () => {
    const proposed = (over: object) => ({ type: "ui_event" as const, event: { kind: "merge_proposed" as const, thread: "t1", worker: "past:t1", name: "Login form", branch: "lantern/login", into: "main", summary: "It is done.", commits: 1, files: [], uncommitted: 0, loose: [], ...over } });
    let state = reducer({ ...initialState, status: "idle", folder: "/p", items }, proposed({}));
    state = { ...state, items: [...state.items, { type: "user", id: "later", text: "And the next thing?" }] };
    const view = () => (
      <NodeActionsContext.Provider value={{} as NodeActions}>
        <ChatView state={state} merges={visibleProposals(state.proposals, null)} onDecide={() => {}} onOpenFile={() => {}} />
      </NodeActionsContext.Provider>
    );
    const { rerender } = render(view());
    // Not until it is known to stand.
    expect(screen.queryByRole("region", { name: /Login form/ })).toBeNull();
    const resting = state;
    state = reducer(resting, proposed({ worker: "s7", restored: true }));
    rerender(view());
    expect(state.proposals).toHaveLength(1);
    const card = screen.getByRole("region", { name: "Ready to merge: Login form" });
    expect(card.compareDocumentPosition(screen.getByText("And the next thing?")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Or it was merged while Lantern was closed.
    state = reducer(resting, { type: "ui_event", event: { kind: "merge_resolved", worker: "past:t1", outcome: "merged", detail: "main" } });
    rerender(view());
    expect(screen.getByRole("region", { name: "Merged: Login form" })).toBeInTheDocument();
    // Or moved on: gone.
    state = reducer(resting, { type: "ui_event", event: { kind: "merge_resolved", worker: "past:t1", outcome: "changed", detail: "its branch has moved on" } });
    rerender(view());
    expect(screen.queryByRole("region", { name: /Login form/ })).toBeNull();
  });

  it("has the threads Claude suggested where it suggested them", () => {
    const state = reducer({ ...initialState, status: "idle", folder: "/p", items }, { type: "ui_event", event: { kind: "thread_suggestions", suggestions: [{ id: "s1", name: "Lockout tests", why: "Nothing covers it.", brief: "" }] } });
    const { container } = render(<ChatView state={state} onDecide={() => {}} onOpenFile={() => {}} />);
    expect(container.querySelector(".chat")).toContainElement(screen.getByRole("region", { name: "Suggested threads" }));
  });

  it("announces that Claude is thinking while it runs", () => {
    render(<ChatView state={{ ...initialState, status: "running", folder: "/p", items }} onDecide={() => {}} onOpenFile={() => {}} />);
    expect(screen.getByRole("status", { name: "Claude is thinking" })).toBeInTheDocument();
  });

  it("goes to the end when you send, even if you'd scrolled up from it", () => {
    const props = { onDecide: () => {}, onOpenFile: () => {} };
    const { container, rerender } = render(<ChatView state={{ ...initialState, status: "idle", folder: "/p", items }} {...props} />);
    const chat = container.querySelector(".chat") as HTMLElement;
    Object.defineProperty(chat, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(chat, "clientHeight", { value: 500, configurable: true });
    let top = 0;
    Object.defineProperty(chat, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
    // Shown at its end.
    top = 1500;
    fireEvent.scroll(chat);
    top = 600;
    byHand(chat);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    rerender(<ChatView state={{ ...initialState, status: "running", folder: "/p", items: [...items, { type: "user", id: "u2", text: "Also this" }] }} {...props} />);
    vi.advanceTimersByTime(500);
    vi.useRealTimers();
    expect(top).toBe(1500);
  });
});
