import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { initialState, type ChatItem, type State } from "../store";
import type { Flavour } from "../lib/flavour";
import { recallScroll } from "../lib/scrollMemory";
import { StepsView, UPDATE_STEP } from "./StepsView";
import { COMMIT_NEXT, SKIP_COMMIT_NEXT, UPDATE_MAP } from "../lib/steps";

vi.mock("../api", () => ({ api: { userName: () => Promise.resolve("Ada Lovelace"), changeSummary: () => Promise.resolve([]), exportText: () => Promise.resolve(null) } }));

const items: ChatItem[] = [
  { type: "user", id: "u1", text: "Add slugify", turn: 0 },
  { type: "assistant", id: "a1", text: "# Frame — Add slugify\n\n**Task:** add it." },
  { type: "turn", id: "t1", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
  { type: "user", id: "u2", text: "Next", turn: 1 },
  { type: "assistant", id: "a2", text: "# Plan step 1 — Add the function\n\nFile: utils.js" },
  { type: "turn", id: "t2", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
];
const state = (extra: Partial<State> = {}): State => ({ ...initialState, folder: "/p", status: "idle", mode: "steps", items, ...extra });
const handlers = (flavour: Flavour | null = "build") => ({ onDecide: () => {}, onOpenFile: () => {}, onNext: vi.fn(), flavour, onPickFlavour: vi.fn(), onPage: vi.fn() });
const current = () => document.querySelector('.step-page[aria-hidden="false"]')!;

describe("StepsView", () => {
  it("names the stages in the header, with the one you're in lit, earlier ones checked and later ones waiting", () => {
    render(<StepsView state={state()} {...handlers()} />);
    const progress = screen.getByRole("navigation", { name: "Progress" });
    const names = [...progress.querySelectorAll(".steps-phase-name")].map((n) => n.textContent);
    expect(names).toEqual(["Frame", "Plan", "Build", "Done"]);
    const plan = progress.querySelector('[aria-current="step"]')!;
    expect(plan).toHaveTextContent("Plan");
    // Frame is behind: checked, and a way back to its page. Build and Done are not reached.
    const frame = within(progress).getByRole("button", { name: /Frame/ });
    expect(frame).toHaveTextContent("✓");
    expect(within(progress).getByRole("button", { name: /Build/ })).toBeDisabled();
    expect(within(progress).getByRole("button", { name: /Done/ })).toBeDisabled();
    fireEvent.click(frame);
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    expect(progress.querySelector('[aria-current="step"]')).toHaveTextContent("Frame");
  });

  it("keeps a dot for each page of the stage you're in, to move between them", () => {
    const more: ChatItem[] = [...items, { type: "user", id: "u3", text: "Next", turn: 2 }, { type: "assistant", id: "a3", text: "# Plan step 2 — Export it\n\nFile: index.js" }, { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 }];
    render(<StepsView state={state({ items: more })} {...handlers()} />);
    const dots = screen.getAllByRole("tab");
    expect(dots).toHaveLength(2);
    expect(dots[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.click(dots[0]);
    expect(current().querySelector(".step-eyebrow")).toHaveTextContent("Plan step 1");
  });

  it("names the stages of the other flavours", () => {
    const names = (flavour: Flavour) => {
      const view = render(<StepsView state={state()} {...handlers(flavour)} />);
      const found = [...view.container.querySelectorAll(".steps-phase-name")].map((n) => n.textContent);
      view.unmount();
      return found;
    };
    expect(names("debug")).toEqual(["Frame", "Evidence", "Fix", "Done"]);
    expect(names("architecture")).toEqual(["Frame", "Overview", "Parts", "Summary"]);
  });

  it("draws a Review's route instead of stages: the Frame, every unit it plans (those ahead dim), and the Summary", () => {
    const review: ChatItem[] = [
      { type: "user", id: "u1", text: "Review PR 128", turn: 0 },
      { type: "assistant", id: "a1", text: "# Frame — Retry (#128)\n\nIntent.\n\n### Units\n1. `src/client/retry.ts` (+14 −3) — the loop\n2. `src/client/retry.test.ts` (+32 −0) — its tests\n\n### Risks\n- **Network errors**: may escape the loop (units 1)\n" },
      { type: "turn", id: "t1", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
      { type: "user", id: "u2", text: "Next", turn: 1 },
      { type: "assistant", id: "a2", text: "# File 1 of 2 — src/client/retry.ts (+14 −3)\n\n### What changed\n\nA loop.\n\n### Findings\n\n⚠ src/client/retry.ts:7 (blocker): network errors escape.\n\n### Notes\n\nChecked." },
      { type: "turn", id: "t2", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    render(<StepsView state={state({ items: review })} {...handlers("review")} />);
    expect(screen.queryByRole("navigation", { name: "Progress" })).toBeNull();
    const route = screen.getByRole("navigation", { name: "Review route" });
    const stops = within(route).getAllByRole("button");
    expect(stops.map((b) => b.querySelector(".review-stop-label")?.textContent)).toEqual(["Frame", "retry.ts", "retry.test.ts", "Summary"]);
    expect(stops[1]).toHaveAttribute("aria-current", "step");
    expect(stops[2]).toBeDisabled();
    expect(stops[3]).toBeDisabled();
    // Back on the Frame: its risks and route are drawn from its sections, and the read unit shows its one finding.
    fireEvent.click(stops[0]);
    expect(current().querySelector(".review-risk-title")).toHaveTextContent("Network errors");
    expect([...current().querySelectorAll(".review-unit-name")].map((n) => n.textContent)).toEqual(["retry.ts", "retry.test.ts"]);
    expect(within(route).getAllByRole("button")[1].querySelector(".review-stop-count")).toHaveTextContent("1");
    // A unit on the Frame opens its page once it's written.
    fireEvent.click(within(current() as HTMLElement).getByRole("button", { name: /retry\.ts\s*src\/client/ }));
    expect(current().querySelector(".step-eyebrow")).toHaveTextContent("File 1 of 2");
  });

  it("keeps a stop for a unit Claude added after the Frame planned the route", () => {
    const review: ChatItem[] = [
      { type: "user", id: "u1", text: "Review PR 128", turn: 0 },
      { type: "assistant", id: "a1", text: "# Frame — Retry (#128)\n\n### Units\n1. `src/a.ts` (+1 −0) — a\n2. `src/b.ts` (+1 −0) — b\n\n### Risks\nNone." },
      { type: "turn", id: "t1", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
      { type: "user", id: "u2", text: "Next", turn: 1 },
      { type: "assistant", id: "a2", text: "# File 3 of 3 — src/c.ts (+2 −0)\n\n### What changed\n\nC.\n\n### Findings\n\nNone.\n\n### Notes\n\nChecked." },
      { type: "turn", id: "t2", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    render(<StepsView state={state({ items: review })} {...handlers("review")} />);
    const stops = within(screen.getByRole("navigation", { name: "Review route" })).getAllByRole("button");
    expect(stops.map((b) => b.querySelector(".review-stop-label")?.textContent)).toEqual(["Frame", "a.ts", "b.ts", "c.ts", "Summary"]);
    expect(stops[3]).toHaveAttribute("aria-current", "step");
  });

  it("hands the Changes pane the findings of the Review page on screen, and a verdict set there shows on the page", async () => {
    const review: ChatItem[] = [
      { type: "user", id: "u1", text: "Review PR 128", turn: 0 },
      { type: "assistant", id: "a1", text: "# Frame — Retry (#128)\n\nIntent." },
      { type: "turn", id: "t1", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
      { type: "user", id: "u2", text: "Next", turn: 1 },
      { type: "assistant", id: "a2", text: "# File 1 of 1 — src/client/retry.ts (+14 −3)\n\n### What changed\n\nA loop.\n\n### Findings\n\n⚠ src/client/retry.ts:7 (blocker): network errors escape.\n\n### Notes\n\nChecked." },
      { type: "turn", id: "t2", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    const onFindings = vi.fn();
    render(<StepsView state={state({ items: review })} {...handlers("review")} onFindings={onFindings} reviewNotes={{ items: [{ id: "n", path: "/p/src/client/retry.ts", side: "new", line: 3, lineText: "x", kind: "added", text: "Hm" }], remove: vi.fn() }} />);
    const sent = onFindings.mock.lastCall![0];
    expect(sent.items).toEqual([expect.objectContaining({ path: "src/client/retry.ts", finding: expect.objectContaining({ line: 7, severity: "blocker" }), verdict: undefined })]);
    act(() => sent.onVerdict(0, "agree"));
    expect(within(current() as HTMLElement).getByRole("button", { name: "Agree" })).toHaveAttribute("aria-pressed", "true");
    expect(onFindings.mock.lastCall![0].items[0].verdict).toBe("agree");
    expect(screen.getByText("1 of 1 finding decided · 1 note for the summary")).toBeInTheDocument();
    // Unsent verdicts are kept for the chat while the app runs: leave none for the tests after this one.
    act(() => onFindings.mock.lastCall![0].onVerdict(0, null));
  });

  it("ends a Build on the hand-off, and only the Done page has it", () => {
    const done: ChatItem[] = [...items, { type: "user", id: "u3", text: "Next", turn: 2 }, { type: "assistant", id: "a3", text: "# Done — Added slugify\n\nIt is in." }, { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 }];
    const handoff = { slot: "s", summary: null, changed: [], doc: { pages: [], title: "t", folder: "/p" }, running: false, onReviewChanges: vi.fn(), onStartNew: vi.fn(), onShip: vi.fn() };
    render(<StepsView state={state({ items: done })} {...handlers()} handoff={handoff} />);
    expect(screen.getByRole("region", { name: "What next" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Progress" }).querySelector('[aria-current="step"]')).toHaveTextContent("Done");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(current().querySelector(".step-eyebrow")).toHaveTextContent("Plan step 1");
    expect(current().querySelector(".handoff")).toBeNull();
  });

  it("opens on the newest page, titled by its heading, and tells the Changes pane its turn", () => {
    const h = handlers();
    render(<StepsView state={state()} {...h} />);
    expect(current().querySelector(".step-title")).toHaveTextContent("Add the function");
    expect(current().querySelector(".step-eyebrow")).toHaveTextContent("Plan step 1");
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(h.onPage).toHaveBeenLastCalledWith({ from: 1, to: 1 });
  });

  it("goes back with Previous or ←, and Next on the newest page approves the step", () => {
    const h = handlers();
    render(<StepsView state={state()} {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "← Previous" }));
    expect(current().querySelector(".step-title")).toHaveTextContent("Add slugify");
    expect(current().querySelector(".step-asked")).toHaveTextContent("Add slugify");
    // The Changes pane hears about the page once the slide has ended, not while it runs.
    expect(h.onPage).toHaveBeenLastCalledWith({ from: 1, to: 1 });
    fireEvent.transitionEnd(document.querySelector(".steps-track")!);
    expect(h.onPage).toHaveBeenLastCalledWith({ from: 0, to: 0 });
    // On an older page, Next just moves on.
    fireEvent.click(screen.getByRole("button", { name: "Next →" }));
    expect(h.onNext).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: "Next step →" }));
    expect(h.onNext).toHaveBeenCalled();
  });

  it("answers the commit question with a Step page's Next: Commit & next, or Next without committing", () => {
    const step: ChatItem[] = [...items, { type: "user", id: "u3", text: "Next", turn: 2 }, { type: "assistant", id: "a3", text: "# Step 1 of 1 — Add the function\n\n1. utils.js:3 adds it." }, { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 }];
    const h = handlers();
    render(<StepsView state={state({ items: step })} {...h} />);
    expect(screen.queryByRole("button", { name: "Next step →" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Commit & next →" }));
    expect(h.onNext).toHaveBeenLastCalledWith(COMMIT_NEXT);
    fireEvent.click(screen.getByRole("button", { name: "Next, no commit" }));
    expect(h.onNext).toHaveBeenLastCalledWith(SKIP_COMMIT_NEXT);
  });

  it("keeps the commit choice for the step on a map brought up to date in the middle of it", () => {
    const step: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "Next", turn: 2 },
      { type: "assistant", id: "a3", text: "# Step 1 of 2 — Add the function\n\n1. utils.js:3 adds it." },
      { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
      { type: "user", id: "u4", text: UPDATE_MAP, turn: 3 },
      { type: "assistant", id: "a4", text: '# Overview — Slugify\n\n```architecture\n{"layers": [], "nodes": [{"id": "u", "label": "Utils", "status": "done"}], "edges": []}\n```' },
      { type: "turn", id: "t4", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    const h = handlers();
    render(<StepsView state={state({ items: step })} {...h} />);
    expect(current().querySelector(".step-eyebrow")).toHaveTextContent("Overview");
    fireEvent.click(screen.getByRole("button", { name: "Commit & next →" }));
    expect(h.onNext).toHaveBeenLastCalledWith(COMMIT_NEXT);
    expect(screen.getByRole("button", { name: "Next, no commit" })).toBeInTheDocument();
  });

  it("puts the page after a commit answer on its own, without showing the answer as a question", () => {
    const step: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "Next", turn: 2 },
      { type: "assistant", id: "a3", text: "# Step 1 of 2 — Add the function\n\n1. utils.js:3 adds it." },
      { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
      { type: "user", id: "u4", text: COMMIT_NEXT, turn: 3 },
      { type: "assistant", id: "a4", text: "# Step 2 of 2 — Export it\n\n1. index.js:1 exports it." },
      { type: "turn", id: "t4", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    render(<StepsView state={state({ items: step })} {...handlers()} />);
    expect(screen.getByText("Page 4 of 4")).toBeInTheDocument();
    expect(current().querySelector(".step-eyebrow")).toHaveTextContent("Step 2 of 2");
    expect(current().querySelector(".step-asked")).toBeNull();
  });

  it("offers to lock the plan on the Plan complete page, and to approve a change on a Plan update page", () => {
    const withPage = (text: string): ChatItem[] => [...items, { type: "user", id: "u3", text: "Next", turn: 2 }, { type: "assistant", id: "a3", text }, { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 }];
    const h = handlers();
    const view = render(<StepsView state={state({ items: withPage("# Plan complete — 1 step\n\nLock this plan?") })} {...h} />);
    fireEvent.click(screen.getByRole("button", { name: "Lock plan →" }));
    expect(h.onNext).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Next step →" })).toBeNull();
    view.unmount();
    render(<StepsView state={state({ items: withPage("# Plan update — a 404 step\n\nAdd one?") })} {...handlers()} />);
    expect(screen.getByRole("button", { name: "Approve update →" })).toBeInTheDocument();
  });

  it("shows your messages with your name and when you sent them", async () => {
    const at = new Date("2026-09-30T14:02:00").getTime();
    const sent: ChatItem[] = [{ ...(items[0] as Extract<ChatItem, { type: "user" }>), at }, ...items.slice(1)];
    render(<StepsView state={state({ items: sent })} {...handlers()} />);
    fireEvent.click(screen.getByRole("button", { name: "← Previous" }));
    const task = current().querySelector(".step-asked")!;
    expect(await screen.findAllByText("Ada Lovelace")).not.toHaveLength(0);
    expect(task.querySelector(".user-avatar")).toHaveTextContent("AL");
    expect(task.querySelector("time")).toHaveAttribute("datetime", new Date(at).toISOString());
    expect(task.querySelector(".user-note-tag")).toHaveTextContent("Task");
  });

  it("marks a built step's page, whose list of changes is numbered, and no other", () => {
    const built: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "Next", turn: 2 },
      { type: "assistant", id: "a3", text: "# Step 1 of 1 — Add the function\n\n- `utils.js:1`: added slugify.\n- `utils.js:9`: exported it." },
      { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    render(<StepsView state={state({ items: built })} {...handlers()} />);
    expect(current().querySelector(".step-page-body")).toHaveClass("built-step");
    fireEvent.click(screen.getByRole("button", { name: "← Previous" }));
    expect(current().querySelector(".step-eyebrow")).toHaveTextContent("Plan step 1");
    expect(current().querySelector(".step-page-body")).not.toHaveClass("built-step");
  });

  it("opens the page the Summary tab asks for, again when asked again, and ignores a request from before it was drawn", () => {
    const h = handlers();
    const view = <T extends { page: string; key: number } | null>(jump: T) => <StepsView state={state()} {...h} jump={jump} />;
    // A request left over from before this view was drawn (switching back to the chat) doesn't move it.
    const { rerender } = render(view({ page: "u1", key: 1 }));
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    rerender(view({ page: "u1", key: 2 }));
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    // Moved on by hand, asking for the same page again brings it back.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    rerender(view({ page: "u1", key: 3 }));
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    // A page that isn't there (the chat changed under it) is ignored.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    rerender(view({ page: "gone", key: 4 }));
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
  });

  it("keeps a question about the step on its page, with the answer underneath", () => {
    const asked: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "why not a regex?", turn: 2 },
      { type: "assistant", id: "a3", text: "A regex would work too; split reads more plainly." },
      { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    const h = handlers();
    render(<StepsView state={state({ items: asked })} {...h} />);
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    const thread = current().querySelector(".step-thread")!;
    expect(thread).toHaveTextContent("why not a regex?");
    expect(thread).toHaveTextContent("split reads more plainly");
    expect(h.onPage).toHaveBeenLastCalledWith({ from: 1, to: 2 });
  });

  it("keeps a reply Claude started on its own on the step's page, under a note instead of a question", () => {
    const followed: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "After npx vitest --watch ended", auto: true, at: Date.now() },
      { type: "assistant", id: "a3", text: "The watcher exited: the retry tests still pass." },
      { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    render(<StepsView state={state({ items: followed })} {...handlers()} />);
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    const thread = current().querySelector(".step-thread")!;
    expect(thread.querySelector(".auto-turn")).toHaveTextContent("After npx vitest --watch ended");
    expect(thread.querySelector(".user-note")).toBeNull();
    expect(thread).toHaveTextContent("the retry tests still pass");
  });

  it("a revision replaces the step, noted in the discussion, and Undo puts the previous version back", () => {
    const turn = (id: string): ChatItem => ({ type: "turn", id, isError: false, stopped: false, result: null, durationMs: 1, denied: 0 });
    const revised: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "why a function?", turn: 2 },
      { type: "assistant", id: "a3", text: "It keeps the call sites short." },
      turn("t3"),
      { type: "user", id: "u4", text: "use a regex instead", turn: 3 },
      { type: "assistant", id: "a4", text: "# Plan step 1 — Add the function\n\nFile: utils.js, with a regex" },
      turn("t4"),
    ];
    render(<StepsView state={state({ items: revised })} {...handlers()} />);
    const page = current();
    expect(page.querySelector(".step-content")).toHaveTextContent("with a regex");
    const thread = page.querySelector(".step-thread")!;
    expect(thread.querySelector(".step-discussion-divider")).toHaveTextContent("Discussion");
    // The answer stays an answer; the change request is a note.
    expect(thread).toHaveTextContent("why a function?");
    expect(thread).toHaveTextContent("It keeps the call sites short.");
    expect(thread).toHaveTextContent("Updated the step above");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(current().querySelector(".step-content")).toHaveTextContent("File: utils.js");
    expect(current().querySelector(".step-content")).not.toHaveTextContent("with a regex");
    fireEvent.click(screen.getByRole("button", { name: "Use this version" }));
    expect(current().querySelector(".step-content")).toHaveTextContent("with a regex");
  });

  it("keeps the step when Claude answers a question under its heading, and can still take it as the step", () => {
    const answered: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "what is the twelve-factor app?", turn: 2 },
      { type: "assistant", id: "a3", text: "# Plan step 1 — Add the function\n\n## The Twelve-Factor App\nA manifesto." },
      { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    render(<StepsView state={state({ items: answered })} {...handlers()} />);
    expect(current().querySelector(".step-content")).toHaveTextContent("File: utils.js");
    const thread = current().querySelector(".step-thread")!;
    expect(thread).toHaveTextContent("A manifesto.");
    expect(thread).not.toHaveTextContent("Updated the step above");
    fireEvent.click(screen.getByRole("button", { name: "Use this as the step" }));
    expect(current().querySelector(".step-content")).toHaveTextContent("A manifesto.");
  });

  it("offers to work the latest answer into the step", () => {
    const talked: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "maybe use a regex", turn: 2 },
      { type: "assistant", id: "a3", text: "A regex would work too. Want me to update the step with it?" },
      { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    const onSend = vi.fn();
    render(<StepsView state={state({ items: talked })} {...handlers()} onSend={onSend} />);
    fireEvent.click(screen.getByRole("button", { name: "Update the step with this" }));
    expect(onSend).toHaveBeenCalledWith(UPDATE_STEP);
    expect(onSend.mock.calls[0][0]).toMatch(/whole step again/);
  });

  it("shows a command started in the background as running, then how it ended, and counts it in the header", () => {
    const bash: ChatItem = { type: "tool", id: "toolu_1", name: "Bash", summary: "xcodebuild test -scheme App", status: "done", output: "Command running in background", edit: null, children: [] };
    const ran: ChatItem[] = [...items.slice(0, -1), bash, items[items.length - 1]];
    const running = { backgroundTasks: [{ id: "b1", taskType: "local_bash", description: "xcodebuild test -scheme App", since: Date.now() }], backgroundRuns: { toolu_1: { status: "running" } } };
    const { rerender } = render(<StepsView state={state({ items: ran, ...running })} {...handlers()} />);
    expect(screen.getByText("1 in background")).toBeInTheDocument();
    const line = current().querySelector(".step-command")!;
    expect(line).toHaveClass("running");
    expect(line).toHaveTextContent("in background");
    rerender(<StepsView state={state({ items: ran, backgroundTasks: [], backgroundRuns: { toolu_1: { status: "failed", summary: "Background command failed (exit code 65)" } } })} {...handlers()} />);
    expect(screen.queryByText("1 in background")).toBeNull();
    expect(current().querySelector(".step-command")).toHaveClass("error");
    expect(current().querySelector(".step-command")).toHaveTextContent("failed in background");
  });

  it("lists the commands that changed or checked the project, and has no auto-approve switch of its own", () => {
    const bash = (id: string, summary: string, status: "done" | "error"): ChatItem => ({ type: "tool", id, name: "Bash", summary, status, output: "out", edit: null, children: [] });
    const ran: ChatItem[] = [...items.slice(0, -1), bash("b1", "cat utils.js", "done"), bash("b2", "npm test", "error"), items[items.length - 1]];
    render(<StepsView state={state({ items: ran })} {...handlers()} />);
    const commands = current().querySelector(".step-commands")!;
    expect([...commands.querySelectorAll(".step-command-text")].map((c) => c.textContent)).toEqual(["npm test"]);
    expect(commands.querySelector(".step-command.error")).not.toBeNull();
    // Permissions are the chat's, under the box: nothing in the pages' header switches them.
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(/Auto-approve/)).toBeNull();
  });

  it("reviews a file a page at a time: finding cards, verdicts sent with Next, and a summary of them", () => {
    const turn = (id: string): ChatItem => ({ type: "turn", id, isError: false, stopped: false, result: null, durationMs: 1, denied: 0 });
    const file =
      "# File 1 of 2 — src/retry.ts (+14 −3)\n\n### What changed\n\n- A retry loop.\n\n### Findings\n\n⚠ line 7 (blocker): network errors aren't retried.\n\n⚠ line 3 (nit): rename `attempts`.\n\n### Notes\n\nChecked the timers.\n\nSay \"Next\" to go on.";
    const reviewed: ChatItem[] = [
      { type: "user", id: "u1", text: "Review PR 128", turn: 0 },
      { type: "assistant", id: "a1", text: "# Frame — Retries (#128)\n\nTwo files." },
      turn("t1"),
      { type: "user", id: "u2", text: "Next", turn: 1 },
      { type: "assistant", id: "a2", text: file },
      turn("t2"),
    ];
    const h = handlers("review");
    const { rerender } = render(<StepsView state={state({ items: reviewed })} {...h} />);
    expect(current().querySelector(".review-file-name")).toHaveTextContent("retry.ts");
    expect([...current().querySelectorAll(".finding")].map((f) => f.className)).toEqual(["finding sev-blocker", "finding sev-nit"]);
    expect(current()).not.toHaveTextContent('Say "Next"');
    const [agree, , , reject] = current().querySelectorAll(".finding-verdict button");
    fireEvent.click(agree);
    fireEvent.click(reject);
    fireEvent.click(screen.getByRole("button", { name: "Next file →" }));
    const sent = "Next. Agreed: line 7. Rejected: line 3.";
    expect(h.onNext).toHaveBeenCalledWith(sent);

    const onSend = vi.fn();
    const summed: ChatItem[] = [...reviewed, { type: "user", id: "u3", text: sent, turn: 2 }, { type: "assistant", id: "a3", text: "# Summary — 1 file reviewed\n\nOne thing to fix." }, turn("t3")];
    rerender(<StepsView state={state({ items: summed })} {...h} onSend={onSend} />);
    // The verdicts Next carried aren't shown as a question on the page.
    expect(current().querySelector(".step-asked")).toBeNull();
    expect([...current().querySelectorAll(".review-table tbody tr")].map((r) => r.lastElementChild!.textContent)).toEqual(["Agreed", "Rejected"]);
    fireEvent.click(screen.getByRole("button", { name: "Write it up" }));
    expect(onSend).toHaveBeenCalledWith(expect.stringMatching(/^Write it up/));
  });

  it("reviews a group of files on one page: the group's title, its files, and the files handed to the Changes pane", () => {
    const turn = (id: string): ChatItem => ({ type: "turn", id, isError: false, stopped: false, result: null, durationMs: 1, denied: 0 });
    const group =
      "# File 2 of 5 — #548 Add the field, model and mapping (+31 −2)\n\nFiles: src/user/User.swift, src/user/UserDTO.swift\n\n### What changed\n\nThreads the field through.\n\n### Findings\n\n⚠ src/user/UserDTO.swift:12 (nit): the key is spelled two ways.\n\n### Notes\n\nChecked the decoding.";
    // Their own ids: verdicts not yet sent are remembered by page key.
    const reviewed: ChatItem[] = [
      { type: "user", id: "g1", text: "Review PR 548", turn: 0 },
      { type: "assistant", id: "ga1", text: "# Frame — Add the field (#548)\n\nFive pages." },
      turn("gt1"),
      { type: "user", id: "g2", text: "Next", turn: 1 },
      { type: "assistant", id: "ga2", text: group },
      turn("gt2"),
    ];
    const onReviewFile = vi.fn();
    const h = handlers("review");
    render(<StepsView state={state({ items: reviewed })} {...h} onReviewFile={onReviewFile} />);
    expect(current().querySelector(".review-file-name")).toHaveTextContent("#548 Add the field, model and mapping");
    expect(current().querySelector(".counts")).toHaveTextContent("+31−2");
    expect([...current().querySelectorAll(".review-group-files li")].map((li) => li.textContent)).toEqual(["src/user/User.swift", "src/user/UserDTO.swift"]);
    // The Files: line is not left in the page as text, and the finding says which file it is in.
    expect(current()).not.toHaveTextContent("Files:");
    expect(current().querySelector(".finding-line")).toHaveTextContent("UserDTO.swift:12");
    expect(onReviewFile).toHaveBeenLastCalledWith(["src/user/User.swift", "src/user/UserDTO.swift"]);
    fireEvent.click(current().querySelector(".finding-verdict button")!);
    fireEvent.click(screen.getByRole("button", { name: "Next file →" }));
    expect(h.onNext).toHaveBeenCalledWith("Next. Agreed: src/user/UserDTO.swift:12.");
  });

  describe("review verdicts that outlive the view", () => {
    const turn = (id: string): ChatItem => ({ type: "turn", id, isError: false, stopped: false, result: null, durationMs: 1, denied: 0 });
    const file =
      "# File 1 of 2 — src/retry.ts (+14 −3)\n\n### What changed\n\n- A retry loop.\n\n### Findings\n\n⚠ line 7 (blocker): network errors aren't retried.\n\n⚠ line 3 (nit): rename `attempts`.\n\n### Notes\n\nChecked the timers.";
    const base: ChatItem[] = [
      { type: "user", id: "k1", text: "Review PR 128", turn: 0 },
      { type: "assistant", id: "ka1", text: "# Frame — Retries (#128)\n\nOne file." },
      turn("kt1"),
      { type: "user", id: "k2", text: "Next", turn: 1 },
      { type: "assistant", id: "ka2", text: file },
      turn("kt2"),
    ];
    const sent = "Next. Agreed: line 7. Rejected: line 3.";
    const summed: ChatItem[] = [...base, { type: "user", id: "k3", text: sent, turn: 2 }, { type: "assistant", id: "ka3", text: "# Summary — 1 file reviewed\n\nOne thing to fix." }, turn("kt3")];
    const cells = () => [...current().querySelectorAll(".review-table tbody tr")].map((r) => r.lastElementChild!.textContent);

    it("are in the summary table when the view is drawn afresh (another chat in between, a reopened chat)", () => {
      // The verdicts went to Claude in the Next that opened the summary: that message is what remembers them.
      render(<StepsView state={state({ items: summed })} {...handlers("review")} onSend={vi.fn()} />);
      expect(cells()).toEqual(["Agreed", "Rejected"]);
    });

    it("show on their file's page too, as read-only marks", () => {
      render(<StepsView state={state({ items: summed })} {...handlers("review")} onSend={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: /Previous/ }));
      expect([...current().querySelectorAll(".finding")].map((f) => f.className)).toEqual(["finding sev-blocker verdict-agree", "finding sev-nit verdict-reject"]);
    });

    it("that haven't been sent yet are still there when the view is drawn again", () => {
      const first = render(<StepsView state={state({ items: base })} {...handlers("review")} />);
      fireEvent.click(current().querySelectorAll(".finding-verdict button")[0]);
      expect(current().querySelector(".finding")).toHaveClass("verdict-agree");
      first.unmount();
      render(<StepsView state={state({ items: base })} {...handlers("review")} />);
      expect(current().querySelector(".finding")).toHaveClass("verdict-agree");
    });
  });

  it("moves on from the first file in a chat switched to Review from Build", () => {
    // Claude kept Build's headings: the file pages still count as files, and Next isn't stuck on "First file".
    const items: ChatItem[] = [
      { type: "user", id: "u1", text: "Add slugify", turn: 0 },
      { type: "assistant", id: "a1", text: "# Done — slugify" },
      { type: "user", id: "u2", text: "Start the review", turn: 1 },
      { type: "assistant", id: "a2", text: "# Frame — Review slugify" },
      { type: "user", id: "u3", text: "Next", turn: 2 },
      { type: "assistant", id: "a3", text: "# Step 1 of 2 — `utils.js`\n\n**utils.js** (+5 −0)\n\n### What changed\nslugify.\n\n### Findings\nNone." },
    ];
    render(<StepsView state={state({ items })} {...handlers("review")} />);
    expect(current().querySelector(".review-file-name")).toHaveTextContent("utils.js");
    expect(screen.getByRole("button", { name: "Next file →" })).toBeEnabled();
  });

  it("doesn't turn pages under an open dialog or menu", () => {
    render(<StepsView state={state()} {...handlers()} />);
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.appendChild(dialog);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    dialog.remove();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
  });

  it("shows Claude working instead of Next while a step runs, and picks a flavour from the header's badge", () => {
    const h = handlers();
    const running = render(<StepsView state={state({ status: "running" })} {...h} />);
    expect(screen.queryByRole("button", { name: "Next step →" })).toBeNull();
    expect(running.container.querySelector(".flavour-badge")).toBeDisabled();
    running.unmount();
    const idle = handlers();
    const { container } = render(<StepsView state={state()} {...idle} />);
    fireEvent.click(container.querySelector(".flavour-badge")!);
    expect(screen.getByRole("menuitemradio", { name: /^Build/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Debug/ }));
    expect(idle.onPickFlavour).toHaveBeenCalledWith("debug");
  });

  it("shows Claude's suggestion as a card: start it, stay, or start another; then how you answered", () => {
    const suggested: ChatItem[] = [
      ...items,
      { type: "user", id: "u3", text: "saving crashes when the title is empty", turn: 2 },
      { type: "assistant", id: "a3", text: "# Switch to Debug — this is a bug, so the cause comes first\n\nI'd find the cause before changing anything." },
      { type: "turn", id: "t3", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    const onSend = vi.fn();
    const { rerender } = render(<StepsView state={state({ items: suggested })} {...handlers()} onSend={onSend} />);
    const card = screen.getByRole("group", { name: "Claude suggests Debug" });
    expect(card).toHaveTextContent("this is a bug, so the cause comes first");
    expect(current().querySelector(".step-title")).toHaveTextContent("Debug?");
    // The card has the answers, not the Next button.
    expect(screen.queryByRole("button", { name: "Next step →" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stay in Build" }));
    expect(onSend).toHaveBeenLastCalledWith("Stay in Build.");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(onSend).toHaveBeenLastCalledWith("Start Review.");
    fireEvent.click(screen.getByRole("button", { name: "Start Debug" }));
    expect(onSend).toHaveBeenLastCalledWith("Start Debug.");

    const started: ChatItem[] = [...suggested, { type: "user", id: "u4", text: "Start Debug.", turn: 3 }, { type: "assistant", id: "a4", text: "# Frame — Empty titles crash the save\n\n1. A null title." }];
    rerender(<StepsView state={state({ items: started })} {...handlers("debug")} onSend={onSend} />);
    // The answer isn't shown as a question on the next page, and the card says how it went.
    expect(current().querySelector(".step-asked")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "← Previous" }));
    expect(screen.getByRole("group", { name: "Claude suggests Debug" })).toHaveTextContent("You started Debug");
  });

  it("suggests Explain as you go with a flavour, and answers with it; a suggestion of Learn reads the same way", () => {
    const asked: ChatItem[] = [
      { type: "user", id: "u1", text: "I'm learning Swift concurrency", turn: 1 },
      { type: "assistant", id: "a1", text: "# Switch to Build, explaining as you go — you want to learn it by building" },
      { type: "turn", id: "t1", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 },
    ];
    const onSend = vi.fn();
    const { rerender } = render(<StepsView state={state({ items: asked })} {...handlers()} onSend={onSend} />);
    expect(screen.getByRole("group", { name: "Claude suggests Build" })).toHaveTextContent("Claude suggests Build, explaining as you go");
    fireEvent.click(screen.getByRole("button", { name: "Start Build, explaining as you go" }));
    expect(onSend).toHaveBeenLastCalledWith("Start Build, explaining as you go.");
    // An older chat's "Switch to Learn" is the same suggestion.
    const old: ChatItem[] = [asked[0], { type: "assistant", id: "a1", text: "# Switch to Learn — you want to learn" }, asked[2]];
    rerender(<StepsView state={state({ items: old })} {...handlers()} onSend={onSend} />);
    expect(screen.getByRole("group", { name: "Claude suggests Build" })).toHaveTextContent("explaining as you go");
  });

  it("shows Explain as you go on the badge, and Design for the Architecture flavour", () => {
    const items: ChatItem[] = [{ type: "user", id: "u1", text: "add x", turn: 1 }, { type: "assistant", id: "a1", text: "# Frame — x" }, { type: "turn", id: "t1", isError: false, stopped: false, result: null, durationMs: 1, denied: 0 }];
    const { rerender } = render(<StepsView state={state({ items })} {...handlers("build")} explain />);
    expect(document.querySelector(".flavour-badge")).toHaveTextContent("explaining");
    rerender(<StepsView state={state({ items })} {...handlers("architecture")} />);
    expect(document.querySelector(".flavour-badge")).toHaveTextContent("Design");
  });
});

describe("StepsView's pill to the bottom", () => {
  // A step with a question under it, Claude still answering: the page follows its own end while it's near it.
  const talking: ChatItem[] = [...items, { type: "user", id: "u3", text: "Why a new function?" }, { type: "assistant", id: "a3", text: "Because" }];
  const answering = (text: string) => state({ status: "running", items: [...talking.slice(0, -1), { type: "assistant", id: "a3", text }] });

  /** The page on screen, 1500px tall in a 500px view (jsdom lays nothing out), read from 100px down. */
  function reading() {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const view = render(<StepsView state={answering("Because")} {...handlers()} />);
    const page = current() as HTMLElement;
    const size = { height: 1500, top: 100 };
    Object.defineProperty(page, "scrollHeight", { get: () => size.height, configurable: true });
    Object.defineProperty(page, "clientHeight", { value: 500, configurable: true });
    Object.defineProperty(page, "scrollTop", { get: () => size.top, set: (v: number) => (size.top = Math.max(0, Math.min(v, size.height - 500))), configurable: true });
    fireEvent.scroll(page);
    fireEvent.click(screen.getByRole("button", { name: /Bottom/ }));
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) {
        act(() => void vi.advanceTimersByTime(16));
        fireEvent.scroll(page);
      }
    };
    const more = (text: string, grown: number) => {
      size.height = grown;
      view.rerender(<StepsView state={answering(text)} {...handlers()} />);
    };
    return { page, size, frames, more };
  }

  it("glides there, and the words still arriving don't snap the last of the way", () => {
    try {
      const { page, frames, more } = reading();
      expect(page.scrollTop).toBe(100);
      frames(10);
      const near = page.scrollTop;
      // Within the distance at which the page would follow by itself, and not there yet.
      expect(1000 - near).toBeGreaterThan(0);
      expect(1000 - near).toBeLessThan(160);
      more("Because it is", 1520);
      expect(page.scrollTop).toBe(near);
      frames(20);
      expect(page.scrollTop).toBe(1020);
      more("Because it is shared", 1560);
      expect(page.scrollTop).toBe(1060);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops at the wheel, and remembers the end if you leave it to glide", () => {
    try {
      const { page, frames } = reading();
      expect(recallScroll(`s1:${page.dataset.key}`)).toBe(1500);
      frames(4);
      // Its own frames aren't the place to come back to.
      expect(recallScroll(`s1:${page.dataset.key}`)).toBe(1500);
      const at = page.scrollTop;
      fireEvent.wheel(page);
      frames(30);
      expect(page.scrollTop).toBe(at);
      expect(recallScroll(`s1:${page.dataset.key}`)).toBe(at);
    } finally {
      vi.useRealTimers();
    }
  });
});
