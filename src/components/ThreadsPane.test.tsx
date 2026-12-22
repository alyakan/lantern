import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import type { ThreadRow, ThreadsView } from "../lib/threads";
import type { MergeProposal } from "../store";
import { SuggestedTab, ThreadsTab } from "./ThreadsPane";

const proposal: MergeProposal = { worker: "w4", name: "API docs", branch: "lantern/api-docs", into: "main", summary: "", commits: 2, files: [{ path: "a.md", added: 30, removed: 4 }], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0 };
const row = (slot: string, name: string, over: Partial<ThreadRow> = {}): ThreadRow => ({ slot, name, status: "idle", dot: "done", pill: "Done", progress: null, label: "Done", line: "", branch: null, resolved: false, since: null, asks: null, askKind: null, step: null, proposal: null, ...over });
const view: ThreadsView = {
  lead: "lead",
  groups: [
    { key: "waiting", title: "Waiting on you", rows: [row("w1", "Login form", { status: "waiting", asks: "Remember the email?" })] },
    { key: "ready", title: "Ready to merge", rows: [row("w4", "API docs", { proposal })] },
    { key: "working", title: "Working", rows: [row("w2", "Sync layer", { status: "working", step: { text: "Editing store.ts", count: 3 } })] },
    { key: "idle", title: "Idle", rows: [row("w3", "Insights tab", { line: "Built the chart." })] },
    { key: "resolved", title: "Resolved", rows: [row("w5", "Old spike", { resolved: true })] },
  ],
  counts: { total: 4, waiting: 1, ready: 1, working: 1, resolved: 1 },
};

const actions = (over: Partial<NodeActions> = {}) =>
  ({ approveMerge: vi.fn(), declineMerge: vi.fn(() => Promise.resolve()), reviewMerge: vi.fn(), setReview: vi.fn(), ...over }) as unknown as NodeActions;

const show = (docked: string | null = null, a = actions()) => {
  const onOpen = vi.fn();
  const onResolve = vi.fn();
  render(
    <NodeActionsContext.Provider value={a}>
      <ThreadsTab lead="lead" view={view} docked={docked} onOpen={onOpen} onResolve={onResolve} />
    </NodeActionsContext.Provider>,
  );
  return { onOpen, onResolve, a };
};
const card = (name: string) => screen.getByRole("article", { name });

afterEach(cleanup);

describe("a coordinator's Threads tab", () => {
  it("groups the threads as Claude's projects do, each card saying what it needs", () => {
    show();
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Waiting on you1", "Ready to merge1", "Working1", "Idle1"]);
    expect(card("Login form")).toHaveTextContent("Remember the email?");
    expect(card("Sync layer")).toHaveTextContent("Editing store.ts · 3 steps");
    expect(card("Insights tab")).toHaveTextContent("Built the chart.");
    expect(card("API docs")).toHaveTextContent("lantern/api-docs");
    expect(card("API docs")).toHaveTextContent("2 commits · +30 −4");
    // Resolved threads fold away until asked for.
    expect(screen.queryByText("Old spike")).toBeNull();
  });

  it("opens a thread from its card, and says a docked question is in the box instead of offering to open it", () => {
    const { onOpen } = show();
    fireEvent.click(within(card("Login form")).getByRole("button", { name: "Open thread" }));
    expect(onOpen).toHaveBeenCalledWith("w1");
    fireEvent.click(screen.getByRole("button", { name: "Open Sync layer" }));
    expect(onOpen).toHaveBeenCalledWith("w2");
    cleanup();
    show("w1");
    expect(card("Login form")).toHaveTextContent("Its question is in your box");
    expect(within(card("Login form")).queryByRole("button", { name: "Open thread" })).toBeNull();
  });

  it("merges a ready branch, shows its diff, and resolves or reopens threads", () => {
    const { onOpen, onResolve, a } = show();
    fireEvent.click(within(card("API docs")).getByRole("button", { name: "See the diff" }));
    expect(a.reviewMerge).toHaveBeenCalledWith("w4");
    fireEvent.click(within(card("API docs")).getByRole("button", { name: "Merge into main" }));
    expect(a.approveMerge).toHaveBeenCalledWith("w4");
    fireEvent.click(within(card("Insights tab")).getByRole("button", { name: "Resolve" }));
    expect(onResolve).toHaveBeenCalledWith("w3", true);
    fireEvent.click(screen.getByRole("button", { name: /Resolved · 1/ }));
    fireEvent.click(screen.getByRole("button", { name: "Old spike" }));
    expect(onOpen).toHaveBeenCalledWith("w5");
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    expect(onResolve).toHaveBeenCalledWith("w5", false);
  });

  it("says how a coordinator hands out work before it has a thread", () => {
    render(<ThreadsTab lead="lead" view={null} docked={null} onOpen={vi.fn()} onResolve={vi.fn()} />);
    expect(screen.getByText("No threads yet")).toBeInTheDocument();
  });
});

describe("a coordinator's Suggested tab", () => {
  it("lists what the coordinator suggests, and says nothing runs until the user starts one", () => {
    render(<SuggestedTab lead="lead" suggestions={[{ id: "s1", name: "Flaky test sweep", why: "Three tests failed twice this week.", brief: "" } as never]} />);
    expect(screen.getByText("Start the ones you want; nothing runs until you do.")).toBeInTheDocument();
    expect(screen.getByText("Three tests failed twice this week.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Dismiss Flaky test sweep" })).toBeEnabled();
  });

  it("says when there is nothing suggested", () => {
    render(<SuggestedTab lead="lead" suggestions={[]} />);
    expect(screen.getByText("Nothing suggested")).toBeInTheDocument();
  });
});
