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
  counts: { total: (["waiting", "ready", "working", "idle"] as const).reduce((n, k) => n + (groups[k]?.length ?? 0), 0), waiting: groups.waiting?.length ?? 0, ready: groups.ready?.length ?? 0, working: groups.working?.length ?? 0, resolved: groups.resolved?.length ?? 0 },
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

describe("looking for a thread", () => {
  const names = () => screen.queryAllByRole("article").map((a) => a.getAttribute("aria-label"));
  const box = () => screen.getByRole("searchbox", { name: "Search threads" });
  const filter = (to: string) => {
    fireEvent.click(screen.getByRole("button", { name: /^Filter threads/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: to }));
  };

  it("finds threads by their words, a resolved one too, and Escape gives the list back", () => {
    show();
    fireEvent.change(box(), { target: { value: "spike" } });
    expect(names()).toEqual(["Old spike"]);
    fireEvent.change(box(), { target: { value: "chart built" } });
    expect(names()).toEqual(["Insights tab"]);
    fireEvent.change(box(), { target: { value: "nothing like it" } });
    expect(screen.getByRole("status")).toHaveTextContent("No threads match “nothing like it”.");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(names()).toEqual(["Login form", "API docs", "Sync layer", "Insights tab"]);
  });

  it("shows one kind of thread, says which, and all of them again", () => {
    show({ unread: { w3: 1 } });
    filter("Resolved");
    expect(names()).toEqual(["Old spike"]);
    expect(screen.getByRole("button", { name: "Filter threads: Resolved" })).toBeInTheDocument();
    filter("Unread");
    expect(names()).toEqual(["Insights tab"]);
    filter("Waiting on you");
    expect(names()).toEqual(["Login form", "API docs"]);
    filter("All threads");
    expect(names()).toHaveLength(4);
  });

  it("folds any section, and keeps saying how many are in it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Waiting on you · 2" }));
    expect(names()).toEqual(["Sync layer", "Insights tab"]);
    expect(screen.getByRole("button", { name: "Waiting on you · 2" })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("the pictures of what was made", () => {
  const page = (name: string, over = {}) => ({ name, path: `/p/.lantern/artifacts/${name}`, kind: "html" as const, modified: Date.now() - 9 * 3_600_000, size: 900, ...over });
  const listing = (items: ReturnType<typeof page>[]) => vi.spyOn(api, "artifactsList").mockResolvedValue({ key: "k", scripts: true, items });
  beforeEach(() => {
    vi.spyOn(api, "artifactsTheme").mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("are a strip of the newest two, which open, with View all after them", async () => {
    listing([page("home.html"), page("maps/auth.html"), page("c.html"), page("d.html")]);
    const onArtifact = vi.fn();
    show({ folder: "/p", onArtifact });
    fireEvent.click(await screen.findByRole("button", { name: "Open Auth" }));
    expect(onArtifact).toHaveBeenLastCalledWith("maps/auth.html");
    expect(screen.queryByRole("button", { name: "Open D" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View all" }));
    expect(onArtifact).toHaveBeenLastCalledWith(null);
    // Only looked at: a page's scripts never run in its picture, whatever the Artifacts tab allows.
    for (const f of document.querySelectorAll("iframe")) expect(f).toHaveAttribute("sandbox", "");
    fireEvent.click(screen.getByRole("button", { name: "Artifacts" }));
    expect(screen.queryByRole("button", { name: "View all" })).toBeNull();
  });

  it("aren't there without any artifacts, nor for a page too big to draw", async () => {
    const list = listing([]);
    show({ folder: "/p", onArtifact: vi.fn() });
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Artifacts" })).toBeNull();
    cleanup();
    list.mockResolvedValue({ key: "k", scripts: true, items: [page("huge.html", { size: 11_000_000 })] });
    show({ folder: "/p", onArtifact: vi.fn() });
    expect(await screen.findByText("No preview")).toBeInTheDocument();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("sit under the row of the thread that made them, only while the file is there", async () => {
    const list = listing([page("home.html")]);
    const made = { ...insights, artifact: { folder: "/w/insights", name: "home.html" } };
    show({ view: viewOf({ idle: [made], working: [sync] }) });
    expect(await within(card("Insights tab")).findByRole("img", { name: "Preview of Home" })).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith("/w/insights");
    expect(card("Sync layer").querySelector(".tp-thumb")).toBeNull();
    cleanup();
    list.mockResolvedValue({ key: "k", scripts: true, items: [] });
    show({ view: viewOf({ idle: [made] }) });
    await act(async () => {});
    expect(card("Insights tab").querySelector(".tp-thumb")).toBeNull();
  });

  describe("many at once", () => {
    const here = (slot: string, name: string, over = {}) => row(slot, name, { status: "working", dot: "working", artifact: { folder: "/p", name: "home.html" }, artifactEdit: "t1:done", active: 1, ...over });
    const pane = (rows: ReturnType<typeof row>[]) => (
      <NodeActionsContext.Provider value={actions()}>
        <ThreadsTab lead="main" view={viewOf({ working: rows })} folder="/p" onArtifact={vi.fn()} onOpen={vi.fn()} onResolve={vi.fn()} />
      </NodeActionsContext.Provider>
    );
    const settle = () => act(async () => {});

    it("read a folder once for the strip and every thread in it, on opening and when the window comes back", async () => {
      const list = listing([page("home.html")]);
      const listens = vi.spyOn(window, "addEventListener");
      const { unmount } = render(pane([here("w1", "One"), here("w2", "Two"), here("w3", "Three"), here("w4", "Other", { artifact: { folder: "/w/other", name: "home.html" } })]));
      await waitFor(() => expect(screen.getAllByRole("img", { name: "Preview of Home" })).toHaveLength(4));
      expect(list.mock.calls.map(([f]) => f).sort()).toEqual(["/p", "/w/other"]);
      expect(listens.mock.calls.filter(([type, fn]) => type === "focus" && (fn as () => void).name === "loadAll")).toHaveLength(1);
      expect(api.artifactsTheme).toHaveBeenCalledTimes(1);
      list.mockClear();
      fireEvent.focus(window);
      await settle();
      expect(list).toHaveBeenCalledTimes(2);
      // Nothing is left behind once the pane is gone.
      unmount();
      list.mockClear();
      fireEvent.focus(window);
      await settle();
      expect(list).not.toHaveBeenCalled();
    });

    it("don't read it again at each step a thread takes, only when it changes an artifact or its turn ends", async () => {
      const list = listing([page("home.html", { modified: 5 })]);
      const { rerender } = render(pane([here("w1", "One")]));
      await screen.findByRole("img", { name: "Preview of Home" });
      await settle();
      const frame = card("One").querySelector("iframe");
      const src = frame!.getAttribute("src");
      list.mockClear();
      for (const active of [2, 3, 4]) {
        rerender(pane([here("w1", "One", { active })]));
        await settle();
      }
      expect(list).not.toHaveBeenCalled();
      expect(card("One").querySelector("iframe")).toBe(frame);
      expect(frame).toHaveAttribute("src", src);
      list.mockResolvedValue({ key: "k", scripts: true, items: [page("home.html", { modified: 6 })] });
      rerender(pane([here("w1", "One", { active: 5, artifactEdit: "t2:done" })]));
      await settle();
      expect(list).toHaveBeenCalledTimes(1);
      expect(frame).not.toHaveAttribute("src", src);
      rerender(pane([here("w1", "One", { active: 5, artifactEdit: "t2:done", status: "idle" })]));
      await settle();
      expect(list).toHaveBeenCalledTimes(2);
    });
  });
});

describe("a coordinator's Threads tab", () => {
  it("has the threads in sections by what they need, each with its words and where it stands", () => {
    show();
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Waiting on you · 2", "Working · 1", "Finished · 1", "Resolved · 1"]);
    expect(screen.getAllByRole("article").map((a) => a.getAttribute("aria-label"))).toEqual(["Login form", "API docs", "Sync layer", "Insights tab"]);
    expect(card("Login form")).toHaveTextContent("Remember the email?");
    expect(card("Sync layer")).toHaveTextContent("Editing store.ts");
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
    for (const [name, line] of [["Release notes", "Stopped on an error"], ["Webhooks", "Waiting on a background job"], ["Sync layer", "Editing store.ts"]]) {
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

  it("marks every thread by how it stands, with a ring that fills as its checklist does", () => {
    const counted = row("w8", "Search", { status: "working", dot: "working", step: { text: "Adding tests", count: 9 }, progress: { done: 1, total: 4, current: "Adding tests" } });
    show({ view: viewOf({ waiting: [login], ready: [docs], working: [sync, counted], idle: [insights] }) });
    for (const [name, mark] of [["Login form", "needs"], ["API docs", "needs"], ["Sync layer", "work"], ["Insights tab", "done"]]) expect(card(name).querySelector(".tp-ring")).toHaveClass(mark);
    expect(card("Search")).toHaveTextContent("Adding tests · 2 of 4");
    cleanup();
    // Its own words say it is at work; "Working" is for a thread that has said nothing yet.
    const quiet = { ...counted, step: null };
    show({ view: viewOf({ working: [{ ...quiet, said: "The index is built." }, { ...quiet, slot: "w9", name: "Silent", said: "" }] }) });
    expect(card("Search")).toHaveTextContent("The index is built.");
    expect(within(card("Search")).getByText("2 of 4")).toBeInTheDocument();
    expect(card("Search")).not.toHaveTextContent("Working ·");
    expect(card("Silent")).toHaveTextContent("Working · 2 of 4");
    cleanup();
    show({ view: viewOf({ waiting: [login], ready: [docs], working: [sync, counted], idle: [insights] }) });
    expect(card("Search").querySelector(".tp-ring .part")).toHaveAttribute("stroke-dasharray", "0.375 1");
    expect(card("Search").querySelector(".tp-ring")).not.toHaveClass("turning");
    expect(card("Sync layer").querySelector(".tp-ring")).toHaveClass("turning");
  });

  it("shows the newest finished threads and keeps the rest behind Show more", () => {
    const at = (n: number) => Date.now() - n * 60 * 60_000;
    // The list has them in the order they started; the last one is the newest.
    const many = [7, 6, 5, 4, 3, 2, 1].map((n) => row(`f${n}`, `Done ${n}`, { since: at(n) }));
    const { update } = show({ view: viewOf({ idle: many }) });
    const names = () => screen.getAllByRole("article").map((a) => a.getAttribute("aria-label"));
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Finished · 7"]);
    expect(names()).toEqual(["Done 1", "Done 2", "Done 3", "Done 4", "Done 5"]);
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(names()).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(names()).toHaveLength(5);
    // One more is a row, not a button that shows one row.
    update({ view: viewOf({ idle: many.slice(1) }) });
    expect(names()).toHaveLength(6);
    expect(screen.queryByRole("button", { name: /Show/ })).toBeNull();
  });

  it("comes back from a thread with the same rows open, and starts afresh otherwise", () => {
    const many = [1, 2, 3, 4, 5, 6, 7].map((n) => row(`f${n}`, `Done ${n}`));
    const v = viewOf({ idle: many, resolved: [spike] });
    show({ view: v });
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    fireEvent.click(screen.getByRole("button", { name: /Resolved/ }));
    cleanup();
    show({ view: v, popped: true });
    expect(screen.getAllByRole("article")).toHaveLength(8);
    cleanup();
    show({ view: v });
    expect(screen.getAllByRole("article")).toHaveLength(5);
  });

  it("puts the thread that finished last first, however long ago it was asked", () => {
    const now = Date.now();
    const long = row("w1", "Long job", { since: now - 3 * 60 * 60_000, active: now - 60_000 });
    const short = row("w2", "Short job", { since: now - 30 * 60_000, active: now - 20 * 60_000 });
    show({ view: viewOf({ idle: [short, long] }) });
    expect(screen.getAllByRole("article").map((a) => a.getAttribute("aria-label"))).toEqual(["Long job", "Short job"]);
    expect(card("Long job").querySelector(".tp-age")).toHaveTextContent("1m");
  });

  it("says a branch waiting to merge is from a thread that stopped on an error", () => {
    show({ view: viewOf({ ready: [{ ...docs, status: "failed" }] }) });
    expect(card("API docs")).toHaveTextContent("Stopped on an error · 2 commits");
    expect(shown("API docs")).toEqual(["Merge into main"]);
  });

  it("never folds a thread with a problem behind Show more: it waits on you, over what is at work", () => {
    const old = Date.now() - 90 * 24 * 60 * 60_000;
    const quiet = [1, 2, 3, 4, 5, 6, 7].map((n) => row(`f${n}`, `Done ${n}`, { since: Date.now() }));
    const broke = row("w6", "Release notes", { status: "failed", since: old });
    const stuck = row("w7", "Webhooks", { since: old, account: { text: "Still on Work: the move failed.", failed: true } });
    const lost = row("w8", "Imports", { since: old, space: { cleared: 0, offer: null, aside: "/w/.removing/1" } });
    show({ view: viewOf({ working: [sync], idle: [...quiet, broke, stuck, lost] }) });
    expect(screen.getAllByRole("article").map((a) => a.getAttribute("aria-label")).slice(0, 4)).toEqual(["Release notes", "Webhooks", "Imports", "Sync layer"]);
    expect(screen.getAllByRole("heading")[0]).toHaveTextContent(/^Waiting on you · 3$/);
  });

  it("says when, on a row with a button too, and a dot in its place on one not looked at yet", () => {
    const since = Date.now() - 6 * 60_000;
    show({ view: viewOf({ waiting: [{ ...login, since }], ready: [{ ...docs, since }], idle: [{ ...insights, since }] }), unread: { w3: since } });
    expect(card("Login form").querySelector(".tp-age")).toHaveTextContent("6m");
    expect(card("API docs").querySelector(".tp-age")).toHaveTextContent("6m");
    expect(card("Insights tab").querySelector(".tp-age")).toBeNull();
    expect(within(card("Insights tab")).getByRole("img", { name: "Unread" })).toBeInTheDocument();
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
