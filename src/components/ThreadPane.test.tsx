import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { api } from "../api";
import { initialState, type State } from "../store";
import { ThreadPane, type PaneActions } from "./ThreadPane";

const nothing = () => {};
const actions = { decide: nothing, send: nothing, click: nothing, stop: nothing, openFile: nothing, openTestRun: nothing, openThread: nothing, stopShell: nothing, shellInput: nothing, edit: nothing, resend: nothing, loadEarlier: async () => {}, restored: nothing, restoreUndone: nothing } satisfies PaneActions;

const todos = (current: number) =>
  Array.from({ length: 8 }, (_, i) => ({ content: `Step ${i + 1}`, active_form: `Doing step ${i + 1}`, status: i < current ? "completed" : i === current ? "in_progress" : "pending" }) as const);

const started = (extra: Partial<State> = {}): State => ({
  ...initialState,
  folder: "/Users/you/projects/web-app",
  status: "running",
  thinking: true,
  items: [{ type: "user", id: "u1", text: "Build the login form, and its tests.", at: Date.now() - 20_000, from: "main agent" }],
  ...extra,
});

const pane = (state: State, props: { briefed?: boolean; onBack?: () => void } = {}) => (
  <ThreadPane slot="w1" state={state} view={null} name="Login form" actions={actions} composer={<div className="composer-box"><textarea aria-label="box" /></div>} briefed={props.briefed ?? true} onBack={props.onBack ?? nothing} onOpenFull={nothing} onResolve={nothing} onShown={nothing} takeFocus={() => false} />
);

beforeEach(() => {
  vi.spyOn(api, "threadStory").mockResolvedValue({ slot: "w1", name: "Login form", goal: "Build the login form", started_ms: Date.now() - 60_000, model: null, branch: null, base: null, steps: [], tests: [], files_changed: null, added: null, removed: null, images: [], merge: null, tidy_bytes: null });
  vi.spyOn(api, "restorePoints").mockResolvedValue([] as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a thread's conversation beside its chat", () => {
  it("folds what the coordinator wrote to a line, and keeps what it allowed in sight", () => {
    render(
      pane(
        started({
          items: [
            { type: "user", id: "u1", text: "Build the login form, and its tests.", from: "main agent" },
            { type: "user", id: "u2", text: "[From the lead] Also add a test for lockout." },
            { type: "user", id: "u3", text: "Allowed by the coordinator: it only reads.", from: "main agent" },
            { type: "user", id: "u4", text: "Use our Button component." },
          ],
        }),
      ),
    );
    const folds = screen.getAllByRole("button", { name: "From coordinator" });
    expect(folds).toHaveLength(2);
    expect(screen.queryByText(/Build the login form/)).toBeNull();
    expect(screen.queryByText(/lockout/)).toBeNull();
    fireEvent.click(folds[1]);
    expect(folds[1].getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Also add a test for lockout.")).toBeTruthy();
    expect(screen.getByText("Allowed by the coordinator: it only reads.")).toBeTruthy();
    expect(screen.getByText("Use our Button component.")).toBeTruthy();
  });

  it("folds the brief of a conversation read back from disk, but not a moved chat's own first words", () => {
    const state = started({ items: [{ type: "user", id: "u1", text: "Build the login form." }] });
    const view = render(pane(state));
    expect(screen.getByRole("button", { name: "From coordinator" })).toBeTruthy();
    view.rerender(pane(state, { briefed: false }));
    expect(screen.queryByRole("button", { name: "From coordinator" })).toBeNull();
    expect(screen.getByText("Build the login form.")).toBeTruthy();
    // Older turns not loaded: the first message on screen isn't the brief.
    view.rerender(pane({ ...state, earlierTurns: 3 }));
    expect(screen.queryByRole("button", { name: "From coordinator" })).toBeNull();
  });

  it("shows the checklist as a card around the step it is on, and how long the turn has run", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    render(pane(started({ todos: [...todos(5)] })));
    const card = screen.getByRole("region", { name: "Checklist, 5 of 8 done" });
    expect(within(card).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Step 4", "Step 5", "Step 6", "Step 7", "Step 8"]);
    fireEvent.click(within(card).getByRole("button", { name: "Show 3 more" }));
    expect(within(card).getAllByRole("listitem")).toHaveLength(8);
    const since = () => document.querySelector(".activity-since")?.textContent;
    expect(since()).toBe("20s");
    act(() => void vi.advanceTimersByTime(45_000));
    expect(since()).toBe("1m");
  });

  it("has its story behind its name, and Escape closes that before it leaves the thread", async () => {
    const onBack = vi.fn();
    render(pane(started(), { onBack }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.threadStory).not.toHaveBeenCalled();
    const name = screen.getByRole("button", { name: "Login form" });
    fireEvent.click(name);
    const about = screen.getByRole("dialog", { name: "About Login form" });
    await within(about).findByRole("heading", { name: "Build the login form" });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "box" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "box" }), { key: "Escape" });
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
