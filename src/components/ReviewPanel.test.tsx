import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import { ReviewPanel, migrateTab } from "./ReviewPanel";
import { forgetChatTabs } from "../lib/reviewTabs";
import { api } from "../api";
import type { TestRunItem } from "../store";
import { NetworkEmpty } from "./NetworkTab";
import type { RevertControls } from "../lib/revert";
import type { CommentControls, DiffComment } from "../lib/diffComments";
import { freshLoop, type LoopState } from "../lib/prChecks";
import type { PrView } from "../lib/usePrChecks";
import type { CaptureStatus, PrCheck } from "../types";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

vi.mock("./FullDiff", () => ({ default: ({ path }: { path: string }) => <div>diff of {path}</div> }));

const files = [
  { path: "/p/src/a.ts", created: false, added: 3, removed: 1 },
  { path: "/p/src/b.ts", created: true, added: 9, removed: 0 },
];
const base = { folder: "/p", ready: false, files, refreshKey: 0, onSelect: () => {}, onFollow: () => {} };

// Reverting: the controls the App hands the panel. The dialog reads files through the api, which fails outside Tauri;
// these tests only look at what the panel offers.
const controls = (over: Partial<RevertControls> = {}): RevertControls => ({ slot: "s1", blocked: null, latestTurn: null, undo: null, onUndo: vi.fn(), onReverted: vi.fn(), ...over });

describe("ReviewPanel's Ship it", () => {
  it("is in the Changes header when there are changes and a chat to ask, and opens Ship it", () => {
    const onShip = vi.fn();
    render(<ReviewPanel {...base} selected={null} follow onShip={onShip} />);
    fireEvent.click(screen.getByRole("button", { name: "Ship it…" }));
    expect(onShip).toHaveBeenCalledTimes(1);
  });

  it("is absent without a chat to ask, and without changes", () => {
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow />);
    expect(screen.queryByRole("button", { name: "Ship it…" })).toBeNull();
    rerender(<ReviewPanel {...base} selected={null} follow files={[]} onShip={() => {}} />);
    expect(screen.queryByRole("button", { name: "Ship it…" })).toBeNull();
  });
});

describe("ReviewPanel's header", () => {
  const tabRow = () => screen.getByRole("tablist").parentElement!;
  const toolbar = () => screen.queryByRole("group", { name: "Changes controls" });
  const props = { selected: null, follow: true, onShip: () => {}, onScope: () => {}, scope: "session" as const, revert: controls(), worktrees: { list: [{ path: "/p/.claude/worktrees/spike", name: "spike", branch: null }], current: null, pinned: false, onPick: () => {} } };

  it("keeps the tabs on a line of their own, with Changes' controls on the line under it", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} {...props} />);
    for (const name of [/^Show changes from/, /^Current worktree/, "Ship it…", "Revert all"]) {
      const control = screen.getByRole("button", { name });
      expect(tabRow().contains(control)).toBe(false);
      expect(toolbar()!.contains(control)).toBe(true);
    }
  });

  it("shows that line on Changes only, and the tab row is the same on every tab", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} {...props} />);
    const row = () => screen.getAllByRole("tab").map((t) => t.textContent);
    const before = row();
    expect(toolbar()).not.toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(toolbar()).toBeNull();
    expect(row()).toEqual(before);
    expect(tabRow().querySelectorAll("button:not([role='tab'])")).toHaveLength(1);
  });

  it("puts tabs that don't fit into the ⋯ menu, whole, and keeps the picked one on show", () => {
    localStorage.clear();
    const widths = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "tab" ? 80 : 28;
    });
    const room = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(220);
    try {
      // A coordinator's Threads tab has the chat's thread settings, which act through these.
      render(
        <NodeActionsContext.Provider value={{} as NodeActions}>
          <ReviewPanel {...base} {...props} coordinator={{ lead: "lead", view: null, suggestions: [], onOpen: () => {}, onResolve: () => {} }} />
        </NodeActionsContext.Provider>,
      );
      const away = () => [...screen.getByRole("tablist").querySelectorAll(".overflowed")].map((t) => t.textContent);
      // Room for two: the coordinator opens on Threads, and Suggested stays beside it.
      expect(away()).toEqual(["Changes2", "Files", "Plan", "Pull requests"]);
      fireEvent.click(screen.getByRole("button", { name: /^More tabs/ }));
      fireEvent.click(within(screen.getByRole("menu", { name: "Side panel tabs" })).getByRole("menuitem", { name: /^Pull requests/ }));
      expect(away()).toEqual(["Suggested", "Changes2", "Files", "Plan"]);
      // Back on a tab that shows beside it, it stays: only opening one that is away moves anything.
      fireEvent.click(screen.getByRole("tab", { name: "Threads" }));
      expect(away()).toEqual(["Suggested", "Changes2", "Files", "Plan"]);
      // One of the coordinator's own tabs that went away is in the menu too.
      fireEvent.click(screen.getByRole("button", { name: /^More tabs/ }));
      fireEvent.click(within(screen.getByRole("menu", { name: "Side panel tabs" })).getByRole("menuitem", { name: "Suggested" }));
      expect(screen.getByRole("tab", { name: "Suggested" })).toHaveAttribute("aria-selected", "true");
    } finally {
      widths.mockRestore();
      room.mockRestore();
    }
  });
});

describe("ReviewPanel's tabs in a coordinator", () => {
  it("are its own two, then the pinned ones, and a pinned tab stays when another is opened", () => {
    localStorage.clear();
    localStorage.setItem("review.tabs", JSON.stringify(["changes", "artifacts"]));
    render(
      <NodeActionsContext.Provider value={{} as NodeActions}>
        <ReviewPanel {...base} selected={null} follow coordinator={{ lead: "lead", view: null, suggestions: [], onOpen: () => {}, onResolve: () => {} }} />
      </NodeActionsContext.Provider>,
    );
    const row = () => screen.getAllByRole("tab").map((t) => t.textContent);
    expect(row()).toEqual(["Threads", "Suggested", "Changes2", "Artifacts"]);
    fireEvent.click(screen.getByRole("tab", { name: "Artifacts" }));
    fireEvent.click(screen.getByRole("tab", { name: /^Changes/ }));
    expect(row()).toEqual(["Threads", "Suggested", "Changes2", "Artifacts"]);
    localStorage.clear();
  });
});

describe("ReviewPanel's group page", () => {
  it("offers all the changed files back when a page shows only its own, and says how many each is", () => {
    const onToggle = vi.fn();
    const only = { pageCount: 1, total: 2, all: false, onToggle };
    const { rerender } = render(<ReviewPanel {...base} files={[files[0]]} selected="/p/src/a.ts" follow scope="pr" pr={548} pageFocus={only} />);
    fireEvent.click(screen.getByRole("button", { name: "All 2" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 / 1")).toBeInTheDocument();
    rerender(<ReviewPanel {...base} selected="/p/src/a.ts" follow scope="pr" pr={548} pageFocus={{ ...only, all: true }} />);
    expect(screen.getByRole("button", { name: "This page's 1" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    // A page of one file has no such button.
    rerender(<ReviewPanel {...base} selected="/p/src/a.ts" follow scope="pr" pr={548} />);
    expect(screen.queryByRole("button", { name: /^All \d+$|^This page's/ })).toBeNull();
  });
});

describe("ReviewPanel's worktree switcher", () => {
  const retryFix = { path: "/p/.claude/worktrees/retry-fix", name: "retry-fix", branch: "worktree-retry-fix" };

  it("names the worktree shown, and switches to the chat's own folder and back from its menu", () => {
    const onToggle = vi.fn();
    const worktree = { ...retryFix, main: false, onToggle };
    const worktrees = { list: [retryFix], current: retryFix.path, pinned: false, onPick: vi.fn() };
    const { rerender } = render(<ReviewPanel {...base} folder="/p" selected={null} follow onScope={() => {}} worktree={worktree} worktrees={worktrees} />);
    fireEvent.click(screen.getByRole("button", { name: "Current worktree: retry-fix" }));
    const menu = screen.getByRole("menu", { name: "Choose a worktree" });
    expect(within(menu).getByRole("menuitemradio", { name: /^p/ })).toHaveAttribute("aria-checked", "false");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /^p/ }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    // The folder shown instead: the worktree the chat works in is one click back, and it is the folder that is checked.
    const inFolder = { ...worktrees, current: null };
    rerender(<ReviewPanel {...base} folder="/p" selected={null} follow onScope={() => {}} worktree={{ ...worktree, main: true }} worktrees={inFolder} />);
    fireEvent.click(screen.getByRole("button", { name: "Current worktree: p" }));
    const again = screen.getByRole("menu", { name: "Choose a worktree" });
    expect(within(again).getByRole("menuitemradio", { name: /^p/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(again).getByRole("menuitemradio", { name: /retry-fix/ }));
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(inFolder.onPick).not.toHaveBeenCalled();
  });

  it("is absent when the project has no other worktree and the chat works in its own folder", () => {
    render(<ReviewPanel {...base} selected={null} follow onScope={() => {}} />);
    expect(screen.queryByRole("button", { name: /Current worktree/ })).toBeNull();
  });
});

describe("ReviewPanel's worktree picker", () => {
  const list = [
    { path: "/p/.claude/worktrees/retry-fix", name: "retry-fix", branch: "worktree-retry-fix" },
    { path: "/p/.claude/worktrees/spike", name: "spike", branch: null },
  ];

  it("lists the project's worktrees, marks the one shown and hands back the one picked", () => {
    const onPick = vi.fn();
    render(<ReviewPanel {...base} selected={null} follow onScope={() => {}} worktrees={{ list, current: list[0].path, pinned: false, onPick }} />);
    fireEvent.click(screen.getByRole("button", { name: "Current worktree: retry-fix" }));
    const menu = screen.getByRole("menu", { name: "Choose a worktree" });
    // Two sections, like GitHub Desktop: the chat's own folder, then the linked worktrees.
    expect(within(menu).getByText("Main worktree")).toBeInTheDocument();
    expect(within(menu).getByText("Linked worktrees")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { name: /retry-fix/ })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).getByRole("menuitemradio", { name: /spike/ })).toHaveAttribute("aria-checked", "false");
    expect(within(menu).getByText("No branch checked out")).toBeInTheDocument();
    // Not put in one, so there is nothing to follow edits back from.
    expect(within(menu).queryByRole("menuitem", { name: /Follow my edits/ })).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /spike/ }));
    expect(onPick).toHaveBeenCalledWith(list[1].path);
    expect(screen.queryByRole("menu", { name: "Choose a worktree" })).toBeNull();
  });

  it("offers to follow the chat's edits again once it was put in one", () => {
    const onPick = vi.fn();
    render(<ReviewPanel {...base} selected={null} follow onScope={() => {}} worktrees={{ list, current: list[0].path, pinned: true, onPick }} />);
    fireEvent.click(screen.getByRole("button", { name: /^Current worktree/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Follow my edits/ }));
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it("filters a long list by name or branch", () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ path: `/p/.claude/worktrees/w${i}`, name: `w${i}`, branch: i === 4 ? "fix/lum-9" : `feat/${i}` }));
    render(<ReviewPanel {...base} selected={null} follow onScope={() => {}} worktrees={{ list: many, current: null, pinned: false, onPick: vi.fn() }} />);
    fireEvent.click(screen.getByRole("button", { name: /^Current worktree/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Filter worktrees" }), { target: { value: "lum-9" } });
    const menu = screen.getByRole("menu", { name: "Choose a worktree" });
    expect(within(menu).getAllByRole("menuitemradio").map((r) => r.textContent)).toEqual(["w4fix/lum-9"]);
  });
});

describe("ReviewPanel's file list", () => {
  it("marks a moved file as moved, with where it was, once rather than as one new and one deleted", () => {
    const moved = [{ path: "/p/Kit/a.swift", created: false, added: 1, removed: 0, moved_from: "/p/a.swift" }];
    render(<ReviewPanel {...base} files={moved} selected="/p/Kit/a.swift" follow />);
    expect(screen.getByTitle("Moved from a.swift")).toHaveTextContent("moved");
    expect(screen.queryByText("new")).toBeNull();
  });
});

describe("ReviewPanel reverts", () => {
  // A file's own Revert is in the file bar's ⋯ menu.
  const fileRevert = () => {
    fireEvent.click(screen.getByRole("button", { name: "File actions" }));
    return screen.queryByRole("menuitem", { name: "Revert this file" });
  };
  it("a file's Revert opens a dialog for that file", () => {
    render(<ReviewPanel {...base} scope="session" selected="/p/src/a.ts" follow revert={controls()} />);
    fireEvent.click(fileRevert()!);
    expect(screen.getByRole("dialog", { name: "Revert a.ts?" })).toBeInTheDocument();
  });

  it("Revert all is offered for the whole chat and for the last message, not for a step", () => {
    const { rerender } = render(<ReviewPanel {...base} scope="session" selected="/p/src/a.ts" follow revert={controls()} />);
    fireEvent.click(screen.getByRole("button", { name: "Revert all" }));
    expect(screen.getByRole("dialog", { name: "Revert all of this chat's changes?" })).toHaveTextContent("2 files go back to how they were before this chat began.");
    rerender(<ReviewPanel {...base} scope="turn" selected="/p/src/a.ts" follow revert={controls()} />);
    expect(screen.getByRole("button", { name: "Revert all" })).toBeEnabled();
    rerender(<ReviewPanel {...base} scope="turn" stepRange={{ from: 1, to: 2 }} selected="/p/src/a.ts" follow revert={controls()} />);
    expect(screen.queryByRole("button", { name: "Revert all" })).toBeNull();
    expect(fileRevert()).not.toHaveAttribute("aria-disabled", "true");
  });

  it("is off while Claude works, with the reason on the buttons", () => {
    render(<ReviewPanel {...base} scope="session" selected="/p/src/a.ts" follow revert={controls({ blocked: "Wait for Claude to finish before reverting." })} />);
    const revert = fileRevert();
    expect(revert).toHaveAttribute("aria-disabled", "true");
    expect(revert).toHaveAttribute("title", "Wait for Claude to finish before reverting.");
    expect(screen.getByRole("button", { name: "Revert all" })).toBeDisabled();
  });

  it("is off for a step whose turns aren't known, and absent for a git view", () => {
    const { rerender } = render(<ReviewPanel {...base} scope="turn" stepRange={null} selected="/p/src/a.ts" follow revert={controls()} />);
    const revert = fileRevert();
    expect(revert).toHaveAttribute("aria-disabled", "true");
    expect(revert).toHaveAttribute("title", "This step's changes aren't known: the chat was reopened after it.");
    rerender(<ReviewPanel {...base} scope="git" selected="/p/src/a.ts" follow revert={controls()} />);
    expect(screen.queryByRole("menuitem", { name: "Revert this file" })).toBeNull();
  });

  it("shows what the last revert did, with Undo, on every tab", () => {
    const onUndo = vi.fn();
    render(<ReviewPanel {...base} scope="session" selected="/p/src/a.ts" follow revert={controls({ undo: { id: 1, files: [], summary: "Reverted 2 files." }, onUndo })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Reverted 2 files.");
    expect(screen.getByText(/Undo lasts until your next message/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});

describe("ReviewPanel", () => {
  it("shows an empty state", () => {
    render(<ReviewPanel {...base} files={[]} selected={null} follow />);
    expect(screen.getByText("No changes yet")).toBeInTheDocument();
  });

  it("shows the selected file with position and navigates", async () => {
    const onSelect = vi.fn();
    render(<ReviewPanel {...base} selected="/p/src/a.ts" follow onSelect={onSelect} />);
    expect(await screen.findByText("diff of /p/src/a.ts")).toBeInTheDocument();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous file" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next file" }));
    expect(onSelect).toHaveBeenCalledWith("/p/src/b.ts");
    expect(screen.queryByText("↓ Latest")).toBeNull();
  });

  // The filter is a menu: its button names the current choice; the options say what each one means.
  const filterButton = () => screen.getByRole("button", { name: /^Show changes from/ });
  const openFilter = () => fireEvent.click(filterButton());
  const option = (name: string | RegExp) => screen.getByRole("menuitemradio", { name });

  it("filters between the last turn's changes and the whole session's", () => {
    const onScope = vi.fn();
    const { rerender } = render(<ReviewPanel {...base} scope="session" onScope={onScope} scopeCounts={{ turn: 1, session: 2, git: null }} selected="/p/src/a.ts" follow />);
    expect(filterButton()).toHaveTextContent("This chat2");
    openFilter();
    expect(option(/^This chat/)).toHaveAttribute("aria-checked", "true");
    expect(option(/^Last turn/)).toHaveAttribute("aria-checked", "false");
    expect(option(/^Last turn/)).toHaveTextContent("What changed since your last message");
    fireEvent.click(option(/^Last turn/));
    expect(onScope).toHaveBeenCalledWith("turn");
    expect(screen.queryByRole("menu")).toBeNull();
    rerender(<ReviewPanel {...base} files={[]} scope="turn" onScope={onScope} selected={null} follow />);
    expect(screen.getByText("No changes in the last turn")).toBeInTheDocument();
    expect(filterButton()).toHaveTextContent("Last turn");
  });

  it("offers what's uncommitted, and says why when there's none to show", () => {
    const onScope = vi.fn();
    const { rerender } = render(<ReviewPanel {...base} scope="session" onScope={onScope} scopeCounts={{ turn: 0, session: 2, git: 5 }} selected="/p/src/a.ts" follow />);
    openFilter();
    expect(option(/^Uncommitted/)).toHaveTextContent("Uncommitted5Everything not committed yet");
    fireEvent.click(option(/^Uncommitted/));
    expect(onScope).toHaveBeenCalledWith("git");
    rerender(<ReviewPanel {...base} files={[]} scope="git" onScope={onScope} gitError="This folder isn't in a git repository." selected={null} follow />);
    expect(screen.getByText("This folder isn't in a git repository.")).toBeInTheDocument();
    rerender(<ReviewPanel {...base} files={[]} scope="git" onScope={onScope} selected={null} follow />);
    expect(screen.getByText("Nothing uncommitted")).toBeInTheDocument();
  });

  it("offers a reviewed PR's files, first among the filters, and says while it's fetching", () => {
    const onScope = vi.fn();
    const { rerender } = render(<ReviewPanel {...base} scope="session" onScope={onScope} pr={128} scopeCounts={{ pr: 2 }} selected="/p/src/a.ts" follow />);
    openFilter();
    expect(screen.getAllByRole("menuitemradio")[0]).toHaveTextContent(/^PR #1282/);
    fireEvent.click(option(/^PR #128/));
    expect(onScope).toHaveBeenCalledWith("pr");
    rerender(<ReviewPanel {...base} files={[]} scope="pr" onScope={onScope} pr={128} selected={null} follow />);
    expect(screen.getByText("Fetching pull request #128…")).toBeInTheDocument();
    rerender(<ReviewPanel {...base} files={[]} scope="pr" onScope={onScope} pr={128} gitError="gh pr view: no pull requests found" selected={null} follow />);
    expect(screen.getByText("gh pr view: no pull requests found")).toBeInTheDocument();
    rerender(<ReviewPanel {...base} scope="session" onScope={onScope} selected="/p/src/a.ts" follow />);
    openFilter();
    expect(screen.queryByRole("menuitemradio", { name: /PR/ })).toBeNull();
  });

  it("offers a local branch's files, with its commits above the diff", () => {
    const branch = { branch: "feat/x", base: "origin/main", commits: [{ sha: "a41c9e2", subject: "test: retries", author: "Sam", at: Date.now() - 60_000 }] };
    render(<ReviewPanel {...base} scope="branch" onScope={() => {}} branch={branch} scopeCounts={{ branch: 2 }} selected="/p/src/a.ts" follow />);
    expect(filterButton()).toHaveTextContent("This branch2");
    openFilter();
    expect(screen.getAllByRole("menuitemradio")[0]).toHaveTextContent("Committed on feat/x since it left origin/main");
    expect(screen.getByText(/1 commit on/)).toHaveTextContent("1 commit on feat/x since origin/main");
    expect(screen.getByText("test: retries")).toBeInTheDocument();
  });

  it("offers the branch's Commits, and a picked commit shows only its files", () => {
    const onScope = vi.fn();
    const onSelect = vi.fn();
    const commits = [
      { sha: "a41c9e2", subject: "test: retries", author: "Sam", at: Date.now() - 60_000 },
      { sha: "7d03b1f", subject: "feat: retry", author: "Sam", at: Date.now() - 3 * 3_600_000 },
    ];
    const history = { commits, selected: "7d03b1f", onSelect };
    // Only offered where the folder is a repository to read: no `history` prop, no option.
    const { rerender } = render(<ReviewPanel {...base} scope="session" onScope={onScope} selected="/p/src/a.ts" follow />);
    openFilter();
    expect(screen.queryByRole("menuitemradio", { name: /^Commits/ })).toBeNull();
    rerender(<ReviewPanel {...base} scope="session" onScope={onScope} history={history} selected="/p/src/a.ts" follow />);
    expect(option(/^Commits/)).toHaveTextContent("pick one to see what it changed");
    fireEvent.click(option(/^Commits/));
    expect(onScope).toHaveBeenCalledWith("commit");

    rerender(<ReviewPanel {...base} scope="commit" onScope={onScope} history={history} scopeCounts={{ commit: 2 }} selected="/p/src/a.ts" follow />);
    expect(filterButton()).toHaveTextContent("Commits2");
    expect(screen.getByRole("button", { name: /feat: retry/ })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: /test: retries/ })).toHaveAttribute("aria-current", "false");
    fireEvent.click(screen.getByRole("button", { name: /test: retries/ }));
    expect(onSelect).toHaveBeenCalledWith("a41c9e2");

    // A commit with no files still shows the list, so another can be picked; an error is said in its place.
    rerender(<ReviewPanel {...base} files={[]} scope="commit" onScope={onScope} history={history} selected={null} follow />);
    expect(screen.getByRole("button", { name: /test: retries/ })).toBeInTheDocument();
    expect(screen.getByText("Reading this commit…")).toBeInTheDocument();
    rerender(<ReviewPanel {...base} files={[]} scope="commit" onScope={onScope} history={{ commits: [], selected: null, onSelect }} gitError="This branch has no commits yet." selected={null} follow />);
    expect(screen.getByText("This branch has no commits yet.")).toBeInTheDocument();
  });

  it("picks a file from the dropdown", () => {
    const onSelect = vi.fn();
    render(<ReviewPanel {...base} selected="/p/src/a.ts" follow={false} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /src\/a\.ts/ }));
    fireEvent.click(screen.getByRole("option", { name: /b\.ts/ }));
    expect(onSelect).toHaveBeenCalledWith("/p/src/b.ts");
    expect(screen.queryByRole("listbox", { name: "Changed files" })).toBeNull();
  });

  it("offers to follow again after a manual selection", () => {
    const onFollow = vi.fn();
    render(<ReviewPanel {...base} selected="/p/src/a.ts" follow={false} onFollow={onFollow} />);
    fireEvent.click(screen.getByText("↓ Latest"));
    expect(onFollow).toHaveBeenCalled();
  });
});

vi.mock("./SummaryTab", () => ({ SummaryTab: ({ summary, onOpenPage }: { summary: { headline: string | null; rows: { page: string }[] }; onOpenPage: (page: string) => void }) => <button onClick={() => onOpenPage(summary.rows[0].page)}>summary: {summary.headline}</button> }));
vi.mock("./ArchitectureTab", () => ({ ArchitectureTab: () => <div>the map</div> }));

const summary = (onOpenPage = vi.fn()) => ({ slot: "s1", data: { headline: "Plan: 2 steps · 1 built", rows: [{ page: "p1" }] } as never, changed: [], running: false, onOpenPage });
const architecture = (openKey = 0) => ({ map: {} as never, current: [], pageNames: {}, onOpenPage: vi.fn(), openKey });
const check = (name: string, bucket: PrCheck["bucket"]): PrCheck => ({ name, state: bucket.toUpperCase(), bucket, link: `https://github.com/o/r/actions/runs/1/job/${name}`, workflow: "CI", run_id: "1" });
const MIXED = [check("build", "pass"), check("lint", "pass"), check("test", "fail"), check("e2e", "pending")];
const prView = (checks: PrCheck[], over: { setting?: PrView["setting"]; state?: "OPEN" | "MERGED"; loop?: Partial<LoopState> } = {}): PrView => ({
  folder: "/p",
  place: "/p",
  setting: over.setting ?? { mode: "tell", tries: 3 },
  snap: { pr: { number: 57, url: "https://github.com/o/r/pull/57", state: over.state ?? "OPEN", branch: "feat/x", base: "main", head_sha: "aaa" }, checks },
  access: "ok",
  loop: { ...freshLoop(), ...over.loop },
  needsYou: false,
});
const checksProps = (view: PrView) => ({ view, busy: false, onSend: vi.fn(() => Promise.resolve()), onStop: vi.fn() });
const tabs = () => screen.getAllByRole("tab").map((t) => t.textContent);
const selected = () => screen.getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
// Tabs that aren't pinned are opened from the ⋯ menu, which closes when one is picked.
const openMenu = () => fireEvent.click(screen.getByRole("button", { name: /^More tabs/ }));
const openTab = (name: string) => {
  openMenu();
  fireEvent.click(within(screen.getByRole("menu", { name: "Side panel tabs" })).getByRole("menuitem", { name: new RegExp(`^${name}`) }));
};
const failedRun = (failed: number): TestRunItem => ({ id: "r1", command: "npm test", run: { framework: "vitest", outcome: "failed", passed: 3, failed, skipped: 0, duration_ms: 10, cases: [], tail: "" } });
const SAVED = "review.tabs";
const saved = () => JSON.parse(localStorage.getItem(SAVED)!);

describe("ReviewPanel's tabs", () => {
  it("pins Changes, Files, Plan and Pull requests by default, with the rest in the ⋯ menu", () => {
    localStorage.clear();
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow />);
    expect(tabs()).toEqual(["Changes2", "Files", "Plan", "Pull requests"]);
    rerender(<ReviewPanel {...base} selected={null} follow summary={summary()} architecture={architecture()} />);
    expect(tabs()).toEqual(["Changes2", "Files", "Plan", "Pull requests"]);
    expect(screen.queryByRole("tab", { name: /Activity|Storage/ })).toBeNull();
    openMenu();
    const menu = screen.getByRole("menu", { name: "Side panel tabs" });
    expect(within(menu).getAllByRole("menuitem").filter((i) => i.classList.contains("menu-row")).map((i) => i.textContent)).toEqual(["Changes2", "Files", "Plan", "Pull requests", "Tests", "Checks", "Network", "Dashboard", "Artifacts", "Todos", "Reset to default"]);
    expect(within(menu).getAllByRole("menuitemcheckbox").map((c) => [c.getAttribute("aria-label"), c.getAttribute("aria-checked")])).toEqual([
      ["Pin Changes", "true"], ["Pin Files", "true"], ["Pin Plan", "true"], ["Pin Pull requests", "true"], ["Pin Tests", "false"], ["Pin Checks", "false"], ["Pin Network", "false"], ["Pin Dashboard", "false"], ["Pin Artifacts", "false"], ["Pin Todos", "false"],
    ]);
    localStorage.clear();
  });

  it("Plan shows the plan and opens a row's page; it takes a click, so it doesn't take the pane over", () => {
    localStorage.clear();
    const onOpenPage = vi.fn();
    render(<ReviewPanel {...base} selected={null} follow summary={summary(onOpenPage)} />);
    expect(screen.queryByText(/Plan: 2 steps/)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    fireEvent.click(screen.getByText(/Plan: 2 steps/));
    expect(onOpenPage).toHaveBeenCalledWith("p1");
    // No toggle without a map too.
    expect(screen.queryByRole("group", { name: "Plan view" })).toBeNull();
  });

  it("Plan in a Design chat shows the map first, with a toggle to the plan", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} selected={null} follow summary={summary()} architecture={architecture()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    expect(screen.getByText("the map")).toBeInTheDocument();
    expect(screen.queryByText(/Plan: 2 steps/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    expect(screen.getByText(/Plan: 2 steps/)).toBeInTheDocument();
    expect(screen.queryByText("the map")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(screen.getByText("the map")).toBeInTheDocument();
    localStorage.clear();
  });

  it("opening the map brings Plan up on the map", () => {
    localStorage.clear();
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow summary={summary()} architecture={architecture(0)} />);
    expect(selected()).toBe("Changes2");
    rerender(<ReviewPanel {...base} selected={null} follow summary={summary()} architecture={architecture(1)} />);
    expect(selected()).toBe("Plan");
    expect(screen.getByText("the map")).toBeInTheDocument();
    localStorage.clear();
  });

  it("Plan in a chat with no plan says that Cards chats show theirs here", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} selected={null} follow />);
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    expect(screen.getByText(/Cards chats show their plan here/)).toBeInTheDocument();
    localStorage.clear();
  });

  it("Tests and Network each say what will show there instead of going away", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} selected={null} follow />);
    openTab("Tests");
    expect(screen.getByText("Test runs show here when Claude runs your tests.")).toBeInTheDocument();
    openTab("Network");
    expect(screen.getByText(/Lantern can capture a phone's HTTP and HTTPS traffic/)).toBeInTheDocument();
    localStorage.clear();
  });

  it("moves between the tabs with the arrow keys, and each tab's panel is labelled by it", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} selected={null} follow summary={summary()} />);
    const [changes, files, plan, pulls] = screen.getAllByRole("tab");
    expect(changes).toHaveAttribute("tabindex", "0");
    expect(files).toHaveAttribute("tabindex", "-1");
    changes.focus();
    fireEvent.keyDown(changes, { key: "ArrowRight" });
    expect(files).toHaveFocus();
    expect(files).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Files" })).toBeInTheDocument();
    fireEvent.keyDown(files, { key: "ArrowRight" });
    expect(plan).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Plan" })).toBeInTheDocument();
    fireEvent.keyDown(plan, { key: "End" });
    expect(pulls).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Pull requests" })).toBeInTheDocument();
    localStorage.clear();
  });

  it("Checks says what will show there until a pull request has checks, and why not when it is off", () => {
    localStorage.clear();
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow />);
    openTab("Checks");
    expect(screen.getByText(/show here, once it has one/)).toBeInTheDocument();
    rerender(<ReviewPanel {...base} selected={null} follow prChecks={checksProps(prView(MIXED, { setting: { mode: "off", tries: 3 } }))} />);
    expect(screen.getByText(/Checks are off for this project/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Checks" })).toHaveTextContent(/^Checks$/);
    localStorage.clear();
  });

  it("Checks lists the checks and sends the failure to Claude from its button", () => {
    localStorage.clear();
    const props = checksProps(prView(MIXED));
    render(<ReviewPanel {...base} selected={null} follow prChecks={props} />);
    openTab("Checks");
    const panel = screen.getByRole("tabpanel", { name: /^Checks/ });
    expect(within(panel).getAllByRole("listitem")).toHaveLength(4);
    expect(within(panel).getByRole("link", { name: "Pull request #57" })).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Send the failure to Claude" }));
    expect(props.onSend).toHaveBeenCalledTimes(1);
    localStorage.clear();
  });

  it("Checks shows how many failed on its tab, a plain count when none did, and nothing when the pull request is closed", () => {
    localStorage.setItem(SAVED, JSON.stringify(["changes", "checks"]));
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow prChecks={checksProps(prView(MIXED))} />);
    expect(screen.getByRole("tab", { name: /Checks/ })).toHaveTextContent("Checks1");
    expect(screen.getByRole("tab", { name: /Checks/ }).querySelector(".tab-count")).toHaveClass("failed");
    rerender(<ReviewPanel {...base} selected={null} follow prChecks={checksProps(prView([check("build", "pass"), check("lint", "pass")]))} />);
    expect(screen.getByRole("tab", { name: /Checks/ })).toHaveTextContent("Checks2");
    expect(screen.getByRole("tab", { name: /Checks/ }).querySelector(".tab-count")).not.toHaveClass("failed");
    rerender(<ReviewPanel {...base} selected={null} follow prChecks={checksProps(prView(MIXED, { state: "MERGED" }))} />);
    expect(screen.getByRole("tab", { name: /Checks/ })).toHaveTextContent(/^Checks$/);
    localStorage.clear();
  });

  it("a failed check doesn't bring the Checks tab up on its own", () => {
    localStorage.clear();
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow prChecks={checksProps(prView([check("build", "pass")]))} />);
    rerender(<ReviewPanel {...base} selected={null} follow prChecks={checksProps(prView(MIXED))} />);
    expect(selected()).toBe("Changes2");
    localStorage.clear();
  });

  it("a chat's tab saved under an old name moves to its new one: Summary and Map to Plan; Activity, Agents and Storage to Changes", () => {
    for (const [old, now] of [["summary", "Plan"], ["map", "Plan"], ["agents", "Changes2"], ["activity", "Changes2"], ["storage", "Changes2"], ["tests", "Tests"], ["gone", "Changes2"]]) {
      localStorage.setItem("review.chatTabs", JSON.stringify({ "sess-old": old }));
      const { unmount } = render(<ReviewPanel {...base} chat={{ slot: "s-old", session: "sess-old" }} selected={null} follow />);
      expect(selected()).toBe(now);
      unmount();
    }
    localStorage.clear();
  });

  it("keeps each chat's own tab, across switching and, by its session, a restart", () => {
    forgetChatTabs();
    const one = { slot: "s1", session: "sess-1" };
    const two = { slot: "s2", session: null };
    const { rerender, unmount } = render(<ReviewPanel {...base} chat={one} selected={null} follow />);
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    // Another chat opens on its own tab (Changes, never picked there), not the first chat's.
    rerender(<ReviewPanel {...base} chat={two} selected={null} follow />);
    expect(selected()).toBe("Changes2");
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    rerender(<ReviewPanel {...base} chat={one} selected={null} follow />);
    expect(selected()).toBe("Files");
    rerender(<ReviewPanel {...base} chat={two} selected={null} follow />);
    expect(selected()).toBe("Plan");
    unmount();
    // After a restart slots are numbered afresh: the chat with a session finds its tab, the one without starts on Changes.
    forgetChatTabs();
    const again = render(<ReviewPanel {...base} chat={{ slot: "s9", session: "sess-1" }} selected={null} follow />);
    expect(selected()).toBe("Files");
    again.unmount();
    render(<ReviewPanel {...base} chat={{ slot: "s2", session: null }} selected={null} follow />);
    expect(selected()).toBe("Changes2");
    localStorage.clear();
  });

  it("finds a put-back chat's tab when its session comes after it shows, and keeps a new chat's under the session it gets", () => {
    forgetChatTabs();
    localStorage.setItem("review.chatTabs", JSON.stringify({ "sess-1": "files" }));
    const { rerender, unmount } = render(<ReviewPanel {...base} chat={{ slot: "s9", session: null }} selected={null} follow />);
    expect(selected()).toBe("Changes2");
    rerender(<ReviewPanel {...base} chat={{ slot: "s9", session: "sess-1" }} selected={null} follow />);
    expect(selected()).toBe("Files");
    // A new chat: Plan picked before its first message, then it gets a session.
    rerender(<ReviewPanel {...base} chat={{ slot: "s10", session: null }} selected={null} follow />);
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    rerender(<ReviewPanel {...base} chat={{ slot: "s10", session: "sess-2" }} selected={null} follow />);
    expect(selected()).toBe("Plan");
    unmount();
    forgetChatTabs();
    render(<ReviewPanel {...base} chat={{ slot: "s3", session: "sess-2" }} selected={null} follow />);
    expect(selected()).toBe("Plan");
    localStorage.clear();
  });

  it("migrateTab sends every tab that left the pane to Changes", () => {
    expect(["activity", "agents", "storage", "nonsense"].map(migrateTab)).toEqual(["changes", "changes", "changes", "changes"]);
    expect(["summary", "map"].map(migrateTab)).toEqual(["plan", "plan"]);
    expect(["changes", "files", "plan", "tests", "checks", "network"].map(migrateTab)).toEqual(["changes", "files", "plan", "tests", "checks", "network"]);
  });
});

describe("ReviewPanel's pinned tabs", () => {
  it("pinning a tab puts it in the strip, unpinning takes it out, and both persist for the next panel", () => {
    localStorage.clear();
    const { unmount } = render(<ReviewPanel {...base} selected={null} follow />);
    openMenu();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Pin Tests" }));
    expect(screen.getByRole("menuitemcheckbox", { name: "Pin Tests" })).toHaveAttribute("aria-checked", "true");
    // The menu stays open to pin more.
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Pin Files" }));
    expect(tabs()).toEqual(["Changes2", "Plan", "Pull requests", "Tests"]);
    expect(saved()).toEqual(["changes", "plan", "pulls", "tests"]);
    unmount();
    render(<ReviewPanel {...base} selected={null} follow />);
    expect(tabs()).toEqual(["Changes2", "Plan", "Pull requests", "Tests"]);
    localStorage.clear();
  });

  it("keeps at least one tab pinned", () => {
    localStorage.setItem(SAVED, JSON.stringify(["files"]));
    render(<ReviewPanel {...base} selected={null} follow />);
    openMenu();
    const pin = screen.getByRole("menuitemcheckbox", { name: "Pin Files" });
    expect(pin).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pin);
    // (The open tab, Changes, is shown after it.)
    expect(tabs()).toEqual(["Files", "Changes2"]);
    localStorage.clear();
  });

  it("moves a pinned tab up and down, and the strip follows", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} selected={null} follow />);
    openMenu();
    expect(screen.getByRole("menuitem", { name: "Move Changes up" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Move Pull requests down" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Move Plan up" }));
    expect(tabs()).toEqual(["Changes2", "Plan", "Files", "Pull requests"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move Changes down" }));
    expect(tabs()).toEqual(["Plan", "Changes2", "Files", "Pull requests"]);
    expect(saved()).toEqual(["plan", "changes", "files", "pulls"]);
    // A tab that isn't pinned has no arrows.
    expect(screen.queryByRole("menuitem", { name: "Move Tests up" })).toBeNull();
    localStorage.clear();
  });

  it("Reset to default puts back Changes, Files, Plan and Pull requests in that order", () => {
    localStorage.setItem(SAVED, JSON.stringify(["network", "plan"]));
    render(<ReviewPanel {...base} selected={null} follow />);
    expect(tabs()).toEqual(["Network", "Plan", "Changes2"]);
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Reset to default" }));
    expect(tabs()).toEqual(["Changes2", "Files", "Plan", "Pull requests"]);
    localStorage.clear();
  });

  it("falls back to the default when what was saved isn't usable, and drops unknown names and repeats", () => {
    for (const bad of [null, "files", 3, [], ["storage", "activity"], {}]) {
      localStorage.setItem(SAVED, JSON.stringify(bad));
      const { unmount } = render(<ReviewPanel {...base} selected={null} follow />);
      expect(tabs()).toEqual(["Changes2", "Files", "Plan", "Pull requests"]);
      unmount();
    }
    localStorage.setItem(SAVED, JSON.stringify(["tests", "activity", "files", "tests", 7, "files"]));
    render(<ReviewPanel {...base} selected={null} follow />);
    // What is open (Changes, the default) isn't pinned any more, so it shows at the end.
    expect(tabs()).toEqual(["Tests", "Files", "Changes2"]);
    localStorage.clear();
  });

  it("a tab opened from the menu without being pinned shows in the strip until another is opened", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} selected={null} follow />);
    openTab("Tests");
    expect(tabs()).toEqual(["Changes2", "Files", "Plan", "Pull requests", "Tests"]);
    expect(selected()).toBe("Tests");
    // It was not pinned by being opened.
    expect(saved()).toEqual(["changes", "files", "plan", "pulls"]);
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(tabs()).toEqual(["Changes2", "Files", "Plan", "Pull requests"]);
    localStorage.clear();
  });

  it("a tab the app opens (a test run) shows in the strip while it is the one open, and unpinning the open tab keeps it there", () => {
    localStorage.clear();
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow testRuns={[failedRun(2)]} />);
    rerender(<ReviewPanel {...base} selected={null} follow testRuns={[failedRun(2)]} focusRun={{ id: "r1", key: 1 }} />);
    expect(selected()).toBe("Tests2");
    expect(tabs()).toEqual(["Changes2", "Files", "Plan", "Pull requests", "Tests2"]);
    openMenu();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Pin Plan" }));
    expect(tabs()).toEqual(["Changes2", "Files", "Pull requests", "Tests2"]);
    localStorage.clear();
  });

  it("a request the pane already acted on doesn't act again when the pane is shown again (another project's pane was open in between)", () => {
    localStorage.clear();
    const search = { mode: "files" as const, key: 9001 };
    const first = render(<ReviewPanel {...base} selected={null} follow searchKey={search} />);
    // A request made as the pane opens is acted on.
    expect(selected()).toBe("Files");
    fireEvent.click(screen.getByRole("tab", { name: /^Changes/ }));
    first.unmount();
    // The pane comes back (the app still holds the old request): the tab the user left stays.
    render(<ReviewPanel {...base} selected={null} follow searchKey={search} />);
    expect(selected()).toMatch(/^Changes/);
    localStorage.clear();
  });

  it("the ⋯ carries a red count for a failed test run in a tab that isn't pinned, and the menu row shows it too", () => {
    localStorage.clear();
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow />);
    expect(screen.getByRole("button", { name: "More tabs" })).toHaveTextContent(/^⋯$/);
    rerender(<ReviewPanel {...base} selected={null} follow testRuns={[failedRun(2)]} />);
    const more = screen.getByRole("button", { name: "More tabs, 2 failed" });
    expect(more.querySelector(".tab-count")).toHaveClass("failed");
    expect(more).toHaveTextContent("⋯2");
    openMenu();
    expect(within(screen.getByRole("menu", { name: "Side panel tabs" })).getByRole("menuitem", { name: /^Tests/ }).querySelector(".tab-count")).toHaveClass("failed");
    // Pinned, the tab has the count itself and the ⋯ has none.
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Pin Tests" }));
    expect(screen.getByRole("button", { name: "More tabs" })).toHaveTextContent(/^⋯$/);
    expect(screen.getByRole("tab", { name: /Tests/ })).toHaveTextContent("Tests2");
    localStorage.clear();
  });

  it("the ⋯ doesn't count the tab that is open, which is in the strip already", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} selected={null} follow testRuns={[failedRun(2)]} />);
    openTab("Tests");
    expect(screen.getByRole("button", { name: "More tabs" })).toHaveTextContent(/^⋯$/);
    localStorage.clear();
  });

  it("the ⋯ counts failed checks that are in an unpinned tab, but not checks that merely passed", () => {
    localStorage.clear();
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow prChecks={checksProps(prView([check("build", "pass")]))} />);
    expect(screen.getByRole("button", { name: "More tabs" })).toBeInTheDocument();
    rerender(<ReviewPanel {...base} selected={null} follow prChecks={checksProps(prView(MIXED))} />);
    expect(screen.getByRole("button", { name: "More tabs, 1 failed" })).toHaveTextContent("⋯1");
    localStorage.clear();
  });

  it("the ⋯ counts the requests in an unpinned Network tab, plainly", async () => {
    localStorage.clear();
    const view = { link: { status: "connected" }, watches: [], items: [{ id: "a" }, { id: "b" }, { id: "c" }] } as never;
    const spy = vi.spyOn(api, "networkState").mockResolvedValue(view);
    render(<ReviewPanel {...base} selected={null} follow />);
    const more = await screen.findByRole("button", { name: "More tabs, 3 new" });
    expect(more.querySelector(".tab-count")).not.toHaveClass("failed");
    spy.mockRestore();
    localStorage.clear();
  });

  it("Escape closes the menu", () => {
    localStorage.clear();
    render(<ReviewPanel {...base} selected={null} follow />);
    openMenu();
    expect(screen.getByRole("menu", { name: "Side panel tabs" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Side panel tabs" })).toBeNull();
    localStorage.clear();
  });
});

describe("ReviewPanel review comments", () => {
  const note = (over: Partial<DiffComment> = {}): DiffComment => ({ id: "c1", path: "/p/src/a.ts", side: "new", line: 4, lineText: "const a = 1;", kind: "added", text: "Why 1?", ...over });
  const withComments = (items: DiffComment[], over: Partial<CommentControls> = {}): CommentControls => ({ items, update: vi.fn(), send: vi.fn(), ...over });

  it("shows no bar until there is a comment", () => {
    render(<ReviewPanel {...base} selected="/p/src/a.ts" follow comments={withComments([])} />);
    expect(screen.queryByRole("group", { name: "Review comments" })).toBeNull();
  });

  it("counts every comment, and Send to Claude sends them as one message and clears them", () => {
    const comments = withComments([note(), note({ id: "c2", path: "/p/src/b.ts", line: 9, lineText: "x", kind: "context", text: "Fine." })]);
    render(<ReviewPanel {...base} selected="/p/src/a.ts" follow comments={comments} />);
    expect(screen.getByRole("status")).toHaveTextContent("2 comments");
    fireEvent.click(screen.getByRole("button", { name: "Send to Claude" }));
    expect(comments.send).toHaveBeenCalledTimes(1);
    expect(comments.send).toHaveBeenCalledWith("Please address these review comments:\n\n1. src/a.ts line 4 (added line: `const a = 1;`): Why 1?\n2. src/b.ts line 9 (unchanged line: `x`): Fine.");
    const change = vi.mocked(comments.update).mock.calls[0][0];
    expect(change(comments.items)).toEqual([]);
  });

  it("Discard asks first, and Keep leaves the comments alone", () => {
    const comments = withComments([note()]);
    render(<ReviewPanel {...base} selected="/p/src/a.ts" follow comments={comments} />);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByText("Discard this comment?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(comments.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(vi.mocked(comments.update).mock.calls[0][0](comments.items)).toEqual([]);
    expect(comments.send).not.toHaveBeenCalled();
  });

  it("is off, with the reason, when the chat can't take a message", () => {
    render(<ReviewPanel {...base} selected="/p/src/a.ts" follow comments={withComments([note()], { send: undefined })} />);
    const send = screen.getByRole("button", { name: "Send to Claude" });
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute("title", "Claude can't take a message right now.");
  });

  it("says Claude will get them after its turn when it is working", () => {
    render(<ReviewPanel {...base} selected="/p/src/a.ts" follow chatBusy comments={withComments([note()])} />);
    expect(screen.getByRole("button", { name: "Send to Claude" })).toHaveAttribute("title", "Claude is working: this goes in as soon as it's done");
  });

  it("stays in view when the file shown has no changes (comments on other files, another filter)", () => {
    render(<ReviewPanel {...base} files={[]} selected={null} follow comments={withComments([note()])} />);
    expect(screen.getByRole("status")).toHaveTextContent("1 comment");
    expect(screen.getByText("No changes yet")).toBeInTheDocument();
  });
});

describe("NetworkEmpty", () => {
  const capture = (running: boolean): CaptureStatus => ({
    running,
    proxy: running ? "192.168.1.20:8888" : null,
    setupUrl: running ? "http://192.168.1.20:8888/" : null,
    wireguardConfig: running ? "[Interface]\n" : null,
    wireguardQr: running ? "<svg/>" : null,
    error: null,
    captured: 0,
  });

  it("offers to start the capture when it's off, and starts it", async () => {
    vi.spyOn(api, "captureStatus").mockResolvedValue(capture(false));
    const start = vi.spyOn(api, "captureStart").mockResolvedValue(capture(true));
    render(<NetworkEmpty />);
    expect(screen.getByText(/Lantern can capture a phone's HTTP and HTTPS traffic/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Start capturing" }));
    expect(start).toHaveBeenCalled();
    expect(await screen.findByText("Capturing")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "WireGuard tunnel for the phone" })).toBeInTheDocument();
    expect(screen.getByText(/Configure Proxy → Manual/)).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it("says how to add a watch while capturing with nothing watched", async () => {
    vi.spyOn(api, "captureStatus").mockResolvedValue(capture(true));
    render(<NetworkEmpty />);
    expect(await screen.findByText(/Lantern is capturing\. Tell Claude which requests matter/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it("shows why the capture couldn't start", async () => {
    vi.spyOn(api, "captureStatus").mockResolvedValue({ ...capture(false), error: "Couldn't listen on port 8888." });
    render(<NetworkEmpty />);
    expect(await screen.findByText("Couldn't listen on port 8888.")).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});

describe("the side panel's tabs from the keyboard", () => {
  it("opens the strip's tabs in order with ⌘1, ⌘2, ⌘3, as a browser's tabs", () => {
    render(<ReviewPanel {...base} selected={null} follow />);
    const selected = () => screen.getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
    expect(selected()).toMatch(/^Changes/);
    fireEvent.keyDown(window, { key: "2", metaKey: true });
    expect(selected()).toMatch(/^Files/);
    fireEvent.keyDown(window, { key: "3", metaKey: true });
    expect(selected()).toMatch(/^Plan/);
    fireEvent.keyDown(window, { key: "1", metaKey: true });
    expect(selected()).toMatch(/^Changes/);
    // A number past the strip's end does nothing.
    fireEvent.keyDown(window, { key: "9", metaKey: true });
    expect(selected()).toMatch(/^Changes/);
  });

  it("shows the panel put away with the tab, and does nothing while it is behind the Desk", () => {
    const onReveal = vi.fn();
    const { rerender } = render(<ReviewPanel {...base} selected={null} follow onReveal={onReveal} />);
    fireEvent.keyDown(window, { key: "2", metaKey: true });
    expect(onReveal).toHaveBeenCalledTimes(1);
    rerender(<ReviewPanel {...base} selected={null} follow onReveal={onReveal} keys={false} />);
    fireEvent.keyDown(window, { key: "1", metaKey: true });
    expect(onReveal).toHaveBeenCalledTimes(1);
    const selected = screen.getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
    expect(selected).toMatch(/^Files/);
  });
});
