import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import type { ThreadGroupKey, ThreadRow, ThreadsView } from "../lib/threads";
import type { MergeProposal } from "../store";
import type { MergeTestsInfo } from "../types";
import { SuggestedTab, ThreadsTab } from "./ThreadsPane";
import { ThreadSpace } from "./ThreadSpace";

vi.mock("../api", async (orig) => {
  const real = await orig<typeof import("../api")>();
  return { ...real, api: { ...real.api, mergeTestsInfo: vi.fn(), startSuggested: vi.fn(() => Promise.resolve()), dismissSuggested: vi.fn(() => Promise.resolve()) } };
});

const noTests: MergeTestsInfo = { project: "/p", detected: null, running: null, last: null };
const failedTests: MergeTestsInfo = { ...noTests, last: { command: ["npm", "test"], result: "failed", passed: 3, failed: 1, skipped: 0, exit_code: 1, took_ms: 900, tail: "", stale: false } as never };

const proposal: MergeProposal = { worker: "w4", name: "API docs", branch: "lantern/api-docs", into: "main", summary: "", commits: 2, files: [{ path: "a.md", added: 30, removed: 4 }], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0 };
const row = (slot: string, name: string, over: Partial<ThreadRow> = {}): ThreadRow => ({ slot, name, status: "idle", dot: "done", pill: "Done", progress: null, label: "Done", line: "", said: "", branch: null, resolved: false, since: null, asks: null, askKind: null, step: null, proposal: null, ...over });

const TITLES: Record<ThreadGroupKey, string> = { waiting: "Waiting on you", ready: "Ready to merge", working: "Working", idle: "Idle", resolved: "Resolved" };
const viewOf = (groups: Partial<Record<ThreadGroupKey, ThreadRow[]>>): ThreadsView => ({
  lead: "lead",
  groups: (Object.keys(TITLES) as ThreadGroupKey[]).filter((k) => groups[k]?.length).map((k) => ({ key: k, title: TITLES[k], rows: groups[k]! })),
  counts: { total: 4, waiting: 1, ready: 1, working: 1, resolved: 1 },
});

const login = row("w1", "Login form", { status: "waiting", asks: "Remember the email?", askKind: "question" });
const docs = row("w4", "API docs", { proposal });
const sync = row("w2", "Sync layer", { status: "working", step: { text: "Editing store.ts", count: 3 } });
const insights = row("w3", "Insights tab", { line: "## Report", said: "Built the chart." });
const spike = row("w5", "Old spike", { resolved: true });
const view = viewOf({ waiting: [login], ready: [docs], working: [sync], idle: [insights], resolved: [spike] });

const actions = (over: Partial<NodeActions> = {}) =>
  ({ approveMerge: vi.fn(), declineMerge: vi.fn(() => Promise.resolve()), reviewMerge: vi.fn(), setReview: vi.fn(), ...over }) as unknown as NodeActions;

type Props = Partial<Parameters<typeof ThreadsTab>[0]>;
const show = (props: Props = {}, a = actions()) => {
  const onOpen = vi.fn();
  const onResolve = vi.fn();
  const ui = (p: Props) => (
    <NodeActionsContext.Provider value={a}>
      <ThreadsTab lead="lead" view={view} onOpen={onOpen} onResolve={onResolve} {...p} />
    </NodeActionsContext.Provider>
  );
  const r = render(ui(props));
  return { onOpen, onResolve, a, update: (p: Props) => r.rerender(ui(p)) };
};
const card = (name: string) => screen.getByRole("article", { name });
/** The buttons a row shows without opening anything: all but the row itself and its "…". */
const shown = (name: string) =>
  within(card(name))
    .queryAllByRole("button")
    .map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "")
    .filter((label) => label !== `Open ${name}` && label !== `Actions for ${name}`);
const openMenu = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  return screen.getByRole("menu", { name: `${name} actions` });
};
const items = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((b) => b.textContent);

beforeEach(() => {
  vi.mocked(api.mergeTestsInfo).mockResolvedValue(noTests);
});
afterEach(cleanup);

describe("a coordinator's Threads tab", () => {
  it("groups the threads, each row with at most one plain line under its name", () => {
    show();
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Waiting on you1", "Ready to merge1", "Working1", "Idle1", "Resolved1"]);
    expect(card("Login form")).toHaveTextContent("Remember the email?");
    expect(card("Sync layer")).toHaveTextContent("Editing store.ts · 3 steps");
    expect(card("Insights tab")).toHaveTextContent("Built the chart.");
    expect(card("Insights tab")).not.toHaveTextContent("Report");
    expect(card("API docs")).toHaveTextContent("2 commits · +30 −4");
    expect(card("API docs")).not.toHaveTextContent("lantern/api-docs");
    for (const name of ["Login form", "API docs", "Sync layer", "Insights tab"]) expect(card(name).querySelectorAll(".tp-line")).toHaveLength(1);
    // Resolved threads fold away until asked for, and the explanation is no longer a paragraph.
    expect(screen.queryByText("Old spike")).toBeNull();
    expect(screen.queryByText(/A thread is resolved when/)).toBeNull();
  });

  it("shows a button only on what needs the person, one per row", () => {
    show();
    expect(shown("Login form")).toEqual(["Answer"]);
    expect(shown("API docs")).toEqual(["Merge into main"]);
    expect(shown("Sync layer")).toEqual([]);
    expect(shown("Insights tab")).toEqual([]);
    expect(screen.getByRole("button", { name: "Merge into main" })).toHaveTextContent(/^Merge$/);
  });

  it("opens a thread from anywhere on its row", () => {
    const { onOpen } = show();
    fireEvent.click(screen.getByRole("button", { name: "Open Sync layer" }));
    expect(onOpen).toHaveBeenCalledWith("w2");
  });

  it("answers a question in the box, and opens a thread that asks for something else", () => {
    const onAnswer = vi.fn();
    const first = show({ onAnswer });
    fireEvent.click(within(card("Login form")).getByRole("button", { name: "Answer" }));
    expect(onAnswer).toHaveBeenCalledWith("w1");
    expect(first.onOpen).not.toHaveBeenCalled();
    cleanup();

    const approval = row("w1", "Login form", { status: "waiting", asks: "Asks to use Bash", askKind: "approval" });
    const second = show({ onAnswer, view: viewOf({ waiting: [approval] }) });
    onAnswer.mockClear();
    fireEvent.click(within(card("Login form")).getByRole("button", { name: "Answer" }));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(second.onOpen).toHaveBeenCalledWith("w1");
    cleanup();

    const third = show();
    fireEvent.click(within(card("Login form")).getByRole("button", { name: "Answer" }));
    expect(third.onOpen).toHaveBeenCalledWith("w1");
  });

  it("keeps each row's other actions in its menu", () => {
    const { a, onOpen, onResolve } = show();
    expect(items(openMenu("API docs"))).toEqual(["Open", "See the diff", "Details", "Resolve"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "See the diff" }));
    expect(a.reviewMerge).toHaveBeenCalledWith("w4");
    expect(screen.queryByRole("menu")).toBeNull();

    expect(items(openMenu("Insights tab"))).toEqual(["Open", "Resolve"]);
    expect(screen.getByRole("menuitem", { name: "Resolve" })).toHaveAttribute("title", expect.stringContaining("A thread is resolved when its branch is merged or when you mark it done."));
    fireEvent.click(screen.getByRole("menuitem", { name: "Resolve" }));
    expect(onResolve).toHaveBeenCalledWith("w3", true);

    expect(items(openMenu("Login form"))).toEqual(["Open"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledWith("w1");
    expect(items(openMenu("Sync layer"))).toEqual(["Open"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens the same menu on a right click, and closes it from its button", () => {
    show();
    // False: the event's default (the webview's own menu) was prevented.
    expect(fireEvent.contextMenu(card("Insights tab"), { clientX: 40, clientY: 60 })).toBe(false);
    expect(items(screen.getByRole("menu", { name: "Insights tab actions" }))).toEqual(["Open", "Resolve"]);
    fireEvent.keyDown(document, { key: "Escape" });
    const more = screen.getByRole("button", { name: "Actions for Insights tab" });
    fireEvent.pointerDown(more);
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    fireEvent.pointerDown(more);
    fireEvent.click(more);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the menu open while something else scrolls, and drops it when its own list does", () => {
    show();
    openMenu("Insights tab");
    // The chat beside the pane scrolls all the time while Claude writes.
    const chat = document.body.appendChild(document.createElement("div"));
    fireEvent.scroll(chat);
    expect(screen.getByRole("menu", { name: "Insights tab actions" })).toBeInTheDocument();
    chat.remove();
    fireEvent.scroll(document.querySelector(".tp-list")!);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("folds resolved threads, which open and reopen", () => {
    const { onOpen, onResolve } = show();
    const fold = screen.getByRole("button", { name: /Resolved/ });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(fold);
    fireEvent.click(screen.getByRole("button", { name: "Open Old spike" }));
    expect(onOpen).toHaveBeenCalledWith("w5");
    expect(shown("Old spike")).toEqual([]);
    expect(items(openMenu("Old spike"))).toEqual(["Open", "Reopen"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Reopen" }));
    expect(onResolve).toHaveBeenCalledWith("w5", false);
  });

  it("merges a ready branch from its button", async () => {
    const { a } = show();
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Merge into main" }));
    expect(a.approveMerge).toHaveBeenCalledWith("w4");
    expect(screen.getByRole("button", { name: "Merging…" })).toBeDisabled();
  });

  it("asks once more before merging over failed tests", async () => {
    vi.mocked(api.mergeTestsInfo).mockResolvedValue(failedTests);
    const { a } = show();
    await waitFor(() => expect(card("API docs")).toHaveTextContent("1 test failed"));
    fireEvent.click(screen.getByRole("button", { name: "Merge into main" }));
    const ask = await screen.findByRole("alertdialog", { name: "Tests failed: merge anyway?" });
    expect(a.approveMerge).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Merge into main" })).toBeNull();
    expect(within(ask).getByRole("button", { name: "Go back" })).toHaveFocus();
    fireEvent.click(within(ask).getByRole("button", { name: "Go back" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Merge into main" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Merge anyway" }));
    expect(a.approveMerge).toHaveBeenCalledWith("w4");
  });

  it("asks before merging while tests still run", async () => {
    vi.mocked(api.mergeTestsInfo).mockResolvedValue({ ...noTests, running: { command: ["npm", "test"], elapsed_ms: 10, last_line: "" } });
    const { a } = show();
    await waitFor(() => expect(card("API docs")).toHaveTextContent("tests running"));
    fireEvent.click(screen.getByRole("button", { name: "Merge into main" }));
    expect(screen.getByRole("alertdialog", { name: "Tests are still running: merge anyway?" })).toBeInTheDocument();
    expect(a.approveMerge).not.toHaveBeenCalled();
  });

  it("says why a merge did not happen, in full, and offers to try again", async () => {
    const stuck = row("w4", "API docs", { proposal: { ...proposal, problem: "main has uncommitted changes in a.md" } });
    const { a } = show({ view: viewOf({ ready: [stuck] }) });
    expect(screen.getByRole("alert")).toHaveTextContent("main has uncommitted changes in a.md");
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(a.approveMerge).toHaveBeenCalledWith("w4");
  });

  it("keeps the account line and its Try again, in place of an idle row's words", () => {
    const onRetryAccount = vi.fn();
    const moved = row("w3", "Insights tab", { said: "Built the chart.", account: { text: "Still on Work: the move failed.", failed: true } });
    show({ view: viewOf({ idle: [moved] }), onRetryAccount });
    expect(card("Insights tab")).toHaveTextContent("Still on Work: the move failed.");
    expect(card("Insights tab")).not.toHaveTextContent("Built the chart.");
    fireEvent.click(screen.getByRole("button", { name: "Try moving Insights tab again" }));
    expect(onRetryAccount).toHaveBeenCalledWith("w3");
  });

  it("says quietly that a sleeping thread's build files were cleared, under its own words", () => {
    show({ view: viewOf({ idle: [row("w3", "Insights tab", { said: "Built the chart.", space: { cleared: 16_200_000_000, offer: null, aside: null } })] }) });
    expect(card("Insights tab")).toHaveTextContent("Built the chart.");
    expect(card("Insights tab")).toHaveTextContent("Cleared 16 GB of build files");
    expect(shown("Insights tab")).toEqual([]);
  });

  it("says where a worktree is that couldn't be put back in its place", () => {
    show({ view: viewOf({ idle: [row("w3", "Insights tab", { space: { cleared: 0, offer: null, aside: "/w/.removing/1-1/app/insights-w3" } })] }) });
    expect(card("Insights tab")).toHaveTextContent("Its worktree couldn't be put back in its place. It is whole, in /w/.removing/1-1/app/insights-w3.");
  });

  describe("the offer to remove a merged thread's worktree", () => {
    const merged = row("w3", "Insights tab", { branch: "lantern/insights", space: { cleared: 0, offer: { bytes: 1_240_000_000, ignored: [".env", "a", "b", "c", "d"] }, aside: null } });
    const ask = () => fireEvent.click(screen.getByRole("button", { name: "Remove Insights tab's worktree…" }));

    it("asks first, naming what it frees, what stays and what goes with it, and removes nothing on Keep it", () => {
      const { a } = show({ view: viewOf({ resolved: [], idle: [merged] }) }, actions({ removeMergedWorktree: vi.fn(() => Promise.resolve()) }));
      expect(card("Insights tab")).toHaveTextContent("Merged, its worktree takes 1.2 GB");
      expect(screen.queryByRole("alertdialog")).toBeNull();
      ask();
      const asked = screen.getByRole("alertdialog", { name: "Remove Insights tab's worktree?" });
      expect(asked).toHaveTextContent("This frees 1.2 GB and closes the thread. Its branch lantern/insights stays. These aren't in git and are deleted with it:");
      // Every one of them, however many.
      expect(within(asked).getAllByRole("listitem").map((li) => li.textContent)).toEqual([".env", "a", "b", "c", "d"]);
      expect(screen.getByRole("button", { name: "Keep it" })).toHaveFocus();
      fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(a.removeMergedWorktree).not.toHaveBeenCalled();
    });

    it("removes it on a yes, and says why when it couldn't", async () => {
      const removeMergedWorktree = vi.fn(() => Promise.reject("It has uncommitted changes. Nothing was removed."));
      show({ view: viewOf({ idle: [merged] }) }, actions({ removeMergedWorktree }));
      ask();
      fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
      expect(screen.getByRole("button", { name: "Removing…" })).toBeDisabled();
      expect(removeMergedWorktree).toHaveBeenCalledExactlyOnceWith("w3", [".env", "a", "b", "c", "d"]);
      expect(await screen.findByRole("alert")).toHaveTextContent("It has uncommitted changes. Nothing was removed.");
      // It can be tried again.
      ask();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("agrees only to the files it named when it was opened", () => {
      const a = actions({ removeMergedWorktree: vi.fn(() => Promise.resolve()) });
      const tree = (ignored: string[]) => (
        <NodeActionsContext.Provider value={a}>
          <ThreadSpace row={{ ...merged, space: { cleared: 0, offer: { bytes: 1_240_000_000, ignored }, aside: null } }} />
        </NodeActionsContext.Provider>
      );
      const { rerender } = render(tree([".env"]));
      ask();
      rerender(tree([".env", "secrets/"]));
      expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([".env"]);
      fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
      expect(a.removeMergedWorktree).toHaveBeenCalledExactlyOnceWith("w3", [".env"]);
    });

    it("still says why when the refusal was also the end of the offer", async () => {
      const a = actions({ removeMergedWorktree: vi.fn(() => Promise.reject("A program is using the worktree. Nothing was removed.")) });
      const tree = (r: ThreadRow) => (
        <NodeActionsContext.Provider value={a}>
          <ThreadSpace row={r} />
        </NodeActionsContext.Provider>
      );
      const { rerender } = render(tree(merged));
      ask();
      fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
      await screen.findByRole("alert");
      rerender(tree({ ...merged, space: undefined }));
      expect(screen.getByRole("alert")).toHaveTextContent("A program is using the worktree.");
      // It works again: that is over.
      rerender(tree({ ...merged, space: undefined, status: "working" }));
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("keeps a failed, working or parked thread's own line, with the account under it", () => {
    const account = { text: "Still on Work. It moves to Home as soon as it's done.", failed: false };
    const broke = row("w6", "Release notes", { status: "failed", said: "Halfway.", account });
    const parked = row("w7", "Webhooks", { dot: "parked", said: "I started the build.", account });
    const busy = row("w2", "Sync layer", { status: "working", step: { text: "Editing store.ts", count: 3 }, account });
    show({ view: viewOf({ working: [busy], idle: [broke, parked] }) });
    for (const [name, line] of [["Release notes", "Stopped on an error"], ["Webhooks", "Waiting on a background job"], ["Sync layer", "Editing store.ts · 3 steps"]]) {
      expect(card(name).querySelector(".tp-line")).toHaveTextContent(line);
      expect(card(name)).toHaveTextContent(account.text);
    }
  });

  it("merges once from a row, and offers only Open, while the tests are looked at again", async () => {
    vi.mocked(api.mergeTestsInfo).mockResolvedValue(failedTests);
    const { a } = show();
    await waitFor(() => expect(card("API docs")).toHaveTextContent("1 test failed"));
    let answer!: (i: MergeTestsInfo) => void;
    vi.mocked(api.mergeTestsInfo).mockReturnValue(new Promise((r) => (answer = r)));
    const merge = screen.getByRole("button", { name: "Merge into main" });
    fireEvent.click(merge);
    fireEvent.click(merge);
    expect(merge).toBeDisabled();
    expect(items(openMenu("API docs"))).toEqual(["Open"]);
    await act(async () => answer({ ...noTests }));
    expect(a.approveMerge).toHaveBeenCalledTimes(1);
  });

  it("gives green only to a branch waiting to merge", () => {
    show();
    expect(card("API docs").querySelector(".tp-glyph .node-dot")).toHaveClass("ready");
    expect(card("Insights tab").querySelector(".tp-glyph .node-dot")).toHaveClass("idle");
    expect(card("Insights tab").querySelector(".tp-glyph .node-dot")).not.toHaveClass("ready");
  });

  it("shows no age on a row with a button, so the button has the row's side to itself", () => {
    const since = Date.now() - 6 * 60_000;
    show({ view: viewOf({ waiting: [{ ...login, since }], ready: [{ ...docs, since }], idle: [{ ...insights, since }] }) });
    expect(card("Login form").querySelector(".tp-age")).toBeNull();
    expect(card("API docs").querySelector(".tp-age")).toBeNull();
    expect(card("Insights tab").querySelector(".tp-age")).toHaveTextContent("6m");
  });

  it("never shows a command in a question, and says so of a failed or silent thread", () => {
    const ask = row("w1", "Login form", { status: "waiting", asks: "Run `git push -f origin main`?", askKind: "question" });
    const bold = row("w9", "Sign in", { status: "waiting", asks: "Call it **Sign in** or `Log in`?", askKind: "question" });
    const broke = row("w6", "Release notes", { status: "failed", said: "Halfway." });
    const asleep = row("w7", "Webhooks", { label: "Asleep", line: "Waiting to start" });
    show({ view: viewOf({ waiting: [ask, bold], idle: [broke, asleep] }) });
    expect(card("Login form")).toHaveTextContent("Has a question for you");
    expect(card("Login form")).not.toHaveTextContent("git push");
    expect(card("Sign in")).toHaveTextContent("Call it Sign in or Log in?");
    expect(card("Release notes")).toHaveTextContent("Stopped on an error");
    expect(card("Webhooks").querySelector(".tp-line")).toBeNull();
    expect(card("Webhooks")).not.toHaveTextContent("Waiting to start");
  });

  it("marks only a row that changed group, so it alone moves", () => {
    const other = row("w6", "Docs", { said: "Done." });
    const { update } = show({ view: viewOf({ working: [sync], idle: [other] }) });
    expect(document.querySelector(".tp-row.moved")).toBeNull();
    update({ view: viewOf({ idle: [{ ...sync, status: "idle", step: null }, other] }) });
    expect(card("Sync layer")).toHaveClass("moved");
    expect(card("Docs")).not.toHaveClass("moved");
    // Once it has moved, a later update leaves it where it is without starting again.
    fireEvent.animationEnd(card("Sync layer"));
    update({ view: viewOf({ idle: [{ ...sync, status: "idle", step: null, said: "Synced." }, other] }) });
    expect(card("Sync layer")).not.toHaveClass("moved");
  });

  it("says how a coordinator hands out work before it has a thread", () => {
    show({ view: null });
    expect(screen.getByText("No threads yet")).toBeInTheDocument();
    // The settings stay with no thread open: an approvals switch left on must be in sight.
    expect(screen.getByRole("group", { name: "Thread settings" })).toBeInTheDocument();
  });
});

describe("a coordinator's Suggested tab", () => {
  const suggestion = { id: "s1", name: "Flaky test sweep", why: "Three tests failed **twice** this week.", brief: "" } as never;

  it("lists what the coordinator suggests with one button each, and says nothing runs until the user starts one", async () => {
    render(<SuggestedTab lead="lead" suggestions={[suggestion]} />);
    expect(screen.getByText("Start the ones you want; nothing runs until you do.")).toBeInTheDocument();
    expect(card("Flaky test sweep")).toHaveTextContent("Three tests failed twice this week.");
    expect(shown("Flaky test sweep")).toEqual(["Start"]);
    expect(items(openMenu("Flaky test sweep"))).toEqual(["Dismiss"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Dismiss" }));
    expect(api.dismissSuggested).toHaveBeenCalledWith("lead", "s1");
    // It folds away on the Mac's yes, and the tab says it is empty.
    expect(await screen.findByText("Nothing suggested")).toBeInTheDocument();
  });

  it("says Started on the Mac's yes, not before, then folds the row away", async () => {
    let yes!: () => void;
    vi.mocked(api.startSuggested).mockReturnValueOnce(new Promise<string>((res) => (yes = () => res("w1"))));
    const { rerender } = render(<SuggestedTab lead="lead" suggestions={[suggestion]} />);
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(api.startSuggested).toHaveBeenCalledWith("lead", "s1");
    // The Mac's list loses it before the reply: the row is held, and says nothing it doesn't know.
    rerender(<SuggestedTab lead="lead" suggestions={[]} />);
    expect(shown("Flaky test sweep")).toEqual(["Starting…"]);
    await act(async () => yes());
    expect(shown("Flaky test sweep")).toEqual(["Started"]);
    expect(await screen.findByText("Nothing suggested", {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it("says what went wrong when one can't start", async () => {
    vi.mocked(api.startSuggested).mockRejectedValueOnce("No room for another thread.");
    render(<SuggestedTab lead="lead" suggestions={[suggestion]} />);
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No room for another thread.");
  });

  it("does not show an old refusal on the next suggestion", async () => {
    vi.mocked(api.startSuggested).mockRejectedValueOnce("No room for another thread.");
    const { rerender } = render(<SuggestedTab lead="lead" suggestions={[suggestion]} />);
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await screen.findByRole("alert");
    // Answered somewhere else: the row folds away.
    rerender(<SuggestedTab lead="lead" suggestions={[]} />);
    expect(await screen.findByText("Nothing suggested", {}, { timeout: 2000 })).toBeInTheDocument();
    rerender(<SuggestedTab lead="lead" suggestions={[{ id: "s2", name: "Docs sweep", why: "Three links are dead.", brief: "" }]} />);
    expect(screen.getByText("Docs sweep")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when there is nothing suggested", () => {
    render(<SuggestedTab lead="lead" suggestions={[]} />);
    expect(screen.getByText("Nothing suggested")).toBeInTheDocument();
  });
});
