import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetActionsForTest } from "../lib/actions";
import { onFileDrop, type FileDrop } from "../lib/drop";
import { keyPane, PaneContext, useSidePaneUp } from "../lib/pane";
import { initialState, type ChatItem, type State } from "../store";
import { ChatView } from "./ChatView";
import { MessageInput } from "./MessageInput";
import { ALLOW_ARRIVE_MS, PermissionCard } from "./PermissionCard";
import { StepsView } from "./StepsView";

// Two live chats in one window: the chat column and a thread open in the side panel. Whatever the window hears (a chord, a
// digit, Escape, ⌘., a dropped file) is for one of them only: the one with the keyboard.
vi.mock("../api", () => ({ api: { userName: () => Promise.resolve("Ada Lovelace"), changeSummary: () => Promise.resolve([]) } }));
vi.mock("../lib/drop", async (actual) => ({ ...(await actual<typeof import("../lib/drop")>()), onFileDrop: vi.fn(() => () => {}) }));

const bash = (id: string) => ({ type: "permission" as const, id, toolName: "Bash", input: { command: "npm test" }, decision: null });
const question = (id: string) => ({
  type: "permission" as const,
  id,
  toolName: "AskUserQuestion",
  input: { questions: [{ question: "Which codes?", header: "Codes", multiSelect: false, options: [{ label: "429", description: "" }, { label: "503", description: "" }] }] },
  decision: null,
});

/** The two panes, as the app marks them. */
function Two({ main, side }: { main: React.ReactNode; side: React.ReactNode }) {
  useSidePaneUp();
  return (
    <>
      <section data-pane="main">{main}</section>
      <section data-pane="side">
        <PaneContext.Provider value="side">{side}</PaneContext.Provider>
      </section>
    </>
  );
}

const box = (over: Partial<Parameters<typeof MessageInput>[0]> = {}) => <MessageInput status="idle" folder="/repo" onSend={() => {}} onStop={() => {}} {...over} />;
const areas = () => screen.getAllByRole("textbox") as HTMLTextAreaElement[];
const chord = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter", metaKey: true });
const blur = () => act(() => (document.activeElement as HTMLElement | null)?.blur());

beforeEach(() => {
  resetActionsForTest();
  vi.mocked(onFileDrop).mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("two docked requests", () => {
  const mount = () => {
    vi.useFakeTimers();
    const main = vi.fn();
    const side = vi.fn();
    render(<Two main={<><PermissionCard docked item={bash("a")} onDecide={main} />{box()}</>} side={<><PermissionCard docked item={bash("b")} onDecide={side} />{box()}</>} />);
    act(() => void vi.advanceTimersByTime(ALLOW_ARRIVE_MS + 1));
    return { main, side };
  };

  it("⌘⏎ allows only the request of the pane with the focus", () => {
    const { main, side } = mount();
    act(() => areas()[1].focus());
    // From a field the chord means something of its own: nothing is allowed.
    chord();
    expect(main).not.toHaveBeenCalled();
    expect(side).not.toHaveBeenCalled();
    blur();
    // Focus on the page: the pane last worked in.
    chord();
    expect(side).toHaveBeenCalledTimes(1);
    expect(side).toHaveBeenCalledWith("b", true);
    expect(main).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.querySelector('[data-pane="main"]')!);
    chord();
    expect(main).toHaveBeenCalledTimes(1);
    expect(main).toHaveBeenCalledWith("a", true);
    expect(side).toHaveBeenCalledTimes(1);
  });

  it("a number answers only the question of the pane with the keyboard", () => {
    vi.useFakeTimers();
    const main = vi.fn();
    const side = vi.fn();
    render(<Two main={<PermissionCard docked item={question("a")} onDecide={main} />} side={<PermissionCard docked item={question("b")} onDecide={side} />} />);
    fireEvent.pointerDown(document.querySelector('[data-pane="side"]')!);
    fireEvent.keyDown(document.body, { key: "2" });
    act(() => void vi.advanceTimersByTime(10_000));
    expect(main).not.toHaveBeenCalled();
    // The thread's went on to its recap; the chat's still waits on the question, nothing picked.
    expect(screen.getAllByRole("radio").map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    expect(screen.getByRole("listitem", { name: /^Which codes\?: 503/ })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: /^Which codes\?: 503/ }).closest("[data-pane]")!.getAttribute("data-pane")).toBe("side");
  });
});

describe("Escape with a second pane", () => {
  const running: State = { ...initialState, status: "running", folder: "/p", items: [bash("p1")] as ChatItem[] };

  it("in the thread's empty box never denies the chat's request", () => {
    const deny = vi.fn();
    vi.useFakeTimers();
    render(<Two main={<ChatView front state={running} onDecide={deny} onOpenFile={() => {}} />} side={box()} />);
    // Long enough for the request to have been seen.
    act(() => vi.advanceTimersByTime(ALLOW_ARRIVE_MS));
    const side = document.querySelector<HTMLTextAreaElement>('[data-pane="side"] textarea')!;
    act(() => side.focus());
    fireEvent.keyDown(side, { key: "Escape" });
    expect(deny).not.toHaveBeenCalled();
    // In the chat's own pane it still does.
    blur();
    fireEvent.pointerDown(document.querySelector('[data-pane="main"]')!);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(deny).toHaveBeenCalledWith("p1", false);
    vi.useRealTimers();
  });
});

describe("⌘. and ⌘L", () => {
  const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key, metaKey: true });

  it("stop only the chat of the focused pane", () => {
    const main = vi.fn();
    const side = vi.fn();
    render(<Two main={box({ status: "running", onStop: main })} side={box({ status: "running", onStop: side })} />);
    act(() => areas()[0].focus());
    press(".");
    expect(main).toHaveBeenCalledTimes(1);
    expect(side).not.toHaveBeenCalled();
    act(() => areas()[1].focus());
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 1000);
    press(".");
    expect(side).toHaveBeenCalledTimes(1);
    expect(main).toHaveBeenCalledTimes(1);
  });

  it("never stops the other chat when the focused one has nothing to stop", () => {
    const main = vi.fn();
    render(<Two main={box({ status: "running", onStop: main })} side={box()} />);
    act(() => areas()[1].focus());
    press(".");
    expect(main).not.toHaveBeenCalled();
  });

  it("put the cursor in the focused pane's box", () => {
    render(<Two main={box()} side={box()} />);
    fireEvent.pointerDown(document.querySelector('[data-pane="main"]')!);
    blur();
    press("l");
    expect(document.activeElement).toBe(areas()[0]);
  });
});

describe("files dropped with two boxes", () => {
  const droppers = (): FileDrop[] => vi.mocked(onFileDrop).mock.calls.map((c) => c[0]);
  const drop = (at?: { x: number; y: number }) => act(() => droppers().forEach((d) => d.drop(["/Users/r/plan.pdf"], at)));

  it("go into the box under them, else the focused pane's, never both", () => {
    render(<Two main={box()} side={box()} />);
    const side = document.querySelector('[data-pane="side"]')!;
    document.elementFromPoint = () => side;
    drop({ x: 900, y: 300 });
    expect(areas().map((a) => a.value)).toEqual(["", "/Users/r/plan.pdf "]);
    act(() => areas()[0].focus());
    drop();
    expect(areas().map((a) => a.value)).toEqual(["/Users/r/plan.pdf ", "/Users/r/plan.pdf "]);
    // @ts-expect-error jsdom has none of its own.
    delete document.elementFromPoint;
  });
});

describe("a deck of cards in the chat beside an open thread", () => {
  const deck = "# Plan deck — Reconnect\n## Card 1 — Socket keeps its pairing\nReopening a socket reuses the pairing.\n### Why\nA fresh pairing would mean scanning the code again.";
  const state: State = { ...initialState, status: "idle", folder: "/p", mode: "steps", items: [{ type: "user", id: "u1", text: "Reconnect", turn: 0 }, { type: "assistant", id: "a1", text: deck }, { type: "turn", id: "t1", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 }] as ChatItem[] };
  const view = <StepsView state={state} onDecide={() => {}} onOpenFile={() => {}} onNext={() => {}} onSend={() => {}} flavour="build" onPickFlavour={() => {}} onPage={() => {}} />;

  it("leaves its keys alone, and the thread's box its focus, while the thread has the keyboard", () => {
    const { container, rerender } = render(<Two main={null} side={box()} />);
    const side = areas()[0];
    act(() => side.focus());
    rerender(<Two main={view} side={box()} />);
    // Dealing the deck takes the keys from the chat's own empty box, not from the thread's.
    expect(document.activeElement).toBe(side);
    blur();
    fireEvent.pointerDown(document.querySelector('[data-pane="side"]')!);
    fireEvent.keyDown(document.body, { key: " " });
    expect(container.textContent).not.toContain("A fresh pairing would mean scanning the code again.");
    fireEvent.pointerDown(document.querySelector('[data-pane="main"]')!);
    fireEvent.keyDown(document.body, { key: " " });
    expect(container.textContent).toContain("A fresh pairing would mean scanning the code again.");
  });
});

describe("a box as it opens", () => {
  it("takes the keys only in the pane that has them: the other chat is being typed into", () => {
    render(<Two main={null} side={null} />);
    fireEvent.pointerDown(document.querySelector("[data-pane=main]")!);
    cleanup();
    render(<Two main={null} side={box()} />);
    expect(document.activeElement).toBe(document.body);
  });
});

describe("which pane something is in", () => {
  it("is the outermost one: nothing drawn inside a chat can claim to be the other", () => {
    render(
      <Two
        main={
          <div data-pane="side">
            <button type="button">inside</button>
          </div>
        }
        side={null}
      />,
    );
    act(() => screen.getByRole("button", { name: "inside" }).focus());
    expect(keyPane()).toBe("main");
  });

  it("is not moved by a class drawn inside a chat that looks like a full-width panel", () => {
    render(
      <Two
        main={
          <div className="split wide">
            <button type="button">diagram node</button>
          </div>
        }
        side={null}
      />,
    );
    act(() => screen.getByRole("button", { name: "diagram node" }).focus());
    expect(keyPane()).toBe("main");
  });
});
