import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AFTER_COLLAPSE_MS, OPEN_AFTER_MS, Sidebar, SIDEBAR_DEFAULT, SIDEBAR_MAX, sidebarMemory } from "./Sidebar";
import { PROJECT_COLORS } from "../lib/projectColors";
import { usePersistentState } from "../lib/layout";
import type { CloseCheck } from "../types";
import type { ProjectOpen, SidebarChat } from "../lib/sidebar";

const LANTERN = "/work/lantern";
const MONITOR = "/work/network-monitor";
const IOS = "/work/lumiform-ios";

const chat = (slot: string, title: string, over: Partial<SidebarChat> = {}): SidebarChat => ({ slot, title, state: "done", unread: false, background: 0, sessionId: null, active: false, pinned: false, ...over });

const lanternOpen: ProjectOpen = {
  items: [
    { kind: "chat", ...chat("s2", "Fix restore mode", { state: "waiting" }) },
    { kind: "team", ...chat("lead", "audit sweep", { state: "running" }), agents: [chat("a1", "security pass", { state: "running" }), chat("a2", "ui pass", { unread: true })] },
    { kind: "chat", ...chat("s1", "Network tab polish", { state: "running", active: true }) },
    { kind: "chat", ...chat("s3", "Done chat") },
    { kind: "chat", ...chat("s5", "Typing a draft", { state: "draft" }) },
  ],
  sessionIds: ["x"],
  needs: 1,
  target: { slot: "s2", team: null },
};
const monitorOpen: ProjectOpen = { items: [{ kind: "chat", ...chat("m1", "Retry the proxy", { state: "waiting" }) }, { kind: "chat", ...chat("m2", "Second ask", { state: "waiting" }) }], sessionIds: [], needs: 2, target: { slot: "m1", team: null } };
const iosOpen: ProjectOpen = { items: [{ kind: "chat", ...chat("i1", "Build the app") }], sessionIds: [], needs: 0, target: null };
const ALL_OPEN = { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen, [IOS]: iosOpen };

const noLoss: CloseCheck = { worktree: true, branch: "lantern/x", uncommitted: 0, unmerged_commits: 0 };

type Props = Omit<React.ComponentProps<typeof Sidebar>, "single" | "onSingle">;

/** The sidebar with its One project kept as the app keeps it: saved, and handed back down. */
function Kept(props: Props) {
  const [single, setSingle] = usePersistentState<string | null>("sidebar.single", null);
  return <Sidebar {...props} single={single} onSingle={setSingle} />;
}

function setup(over: Partial<Props> = {}) {
  const h = {
    onChat: vi.fn(),
    onCloseChats: vi.fn(),
    onRename: vi.fn(),
    closeCheck: vi.fn(async () => noLoss),
    closeWorker: vi.fn(async () => {}),
    onHistory: vi.fn(),
    onNewChatIn: vi.fn(),
    onBringOld: vi.fn(),
    onProjectNotes: vi.fn(),
    onSetup: vi.fn(),
    onReveal: vi.fn(),
    onPrChecks: vi.fn(),
    onRemove: vi.fn(),
    onOpenFolder: vi.fn(),
    onNewChat: vi.fn(),
    onNewThread: vi.fn(),
    onReviewPr: vi.fn(),
    onToggle: vi.fn(),
    onWidth: vi.fn(),
    onRelocate: vi.fn(),
    onDismissMoved: vi.fn(),
    onColors: vi.fn(),
  };
  const props: Props = {
    ...h,
    mode: "pinned",
    width: SIDEBAR_DEFAULT,
    open: { [LANTERN]: lanternOpen },
    currentFolder: LANTERN,
    branch: "main",
    canNew: true,
    loadRecent: async () => [{ path: MONITOR, updated_ms: 3 }, { path: LANTERN, updated_ms: 2 }, { path: IOS, updated_ms: 1 }],
    hidden: [],
    moved: [],
    colors: {},
    ...over,
  };
  const view = render(<Kept {...props} />);
  return { h, props, ...view };
}

const project = (name: string) => screen.getByRole("region", { name });
const regions = () => screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));
const toggleOf = (name: string) => within(project(name)).getByRole("button", { name: new RegExp(`^${name}`) });
const rowOf = (name: RegExp | string) => {
  // Not the × at the row's end, whose name has the title in it too.
  const rows = screen.getAllByRole("button", { name }).filter((b) => !b.classList.contains("sb-close"));
  expect(rows).toHaveLength(1);
  return rows[0];
};
/** The line under a chat that opens the list of its threads (they are folded until it is pressed). */
const showAgents = (team = "audit sweep") => fireEvent.click(screen.getByRole("button", { name: new RegExp(`threads? in ${team}`) }));
/** The × at the end of an open chat's row. */
const closeOf = (title: string) => screen.getByRole("button", { name: `Close ${title}` });

// jsdom has no PointerEvent, so pointer events would carry no coordinates: one on top of MouseEvent, for these tests.
const had = window.PointerEvent;
beforeAll(() => {
  window.PointerEvent ??= class extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  } as unknown as typeof PointerEvent;
});
afterAll(() => {
  window.PointerEvent = had;
});

beforeEach(() => localStorage.clear());

describe("the open sidebar's projects", () => {
  it("shown again (as each peek is), starts from the recents it read last, so the projects keep their order", async () => {
    const memory = sidebarMemory();
    const first = setup({ memory, open: { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen } });
    await waitFor(() => expect(regions()).toEqual(["network-monitor", "lantern"]));
    first.unmount();
    // The read of the second one never finishes, so what it shows can only be what the first listed.
    setup({ memory, loadRecent: () => new Promise<never>(() => {}), open: { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen } });
    expect(regions()).toEqual(["network-monitor", "lantern"]);
  });

  it.each([
    ["answers", 0],
    ["fails", 1],
  ])("ignores a read of the recent folders that %s after it's gone", (_, outcome) => {
    let late: [(recent: []) => void, (why: unknown) => void] | undefined;
    // (A thenable, so the answer lands exactly when the test says.)
    const { unmount } = setup({ loadRecent: () => ({ then: (ok: (recent: []) => void, no: (why: unknown) => void) => (late = [ok, no]) }) as unknown as Promise<[]> });
    unmount();
    // As once the test environment has been torn down: setting state then reads `window`, and throws.
    vi.stubGlobal("window", undefined);
    try {
      expect(() => late![outcome]([])).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("has one group for each project with something open, and none for the other recent folders", async () => {
    setup({ open: { [LANTERN]: lanternOpen, [IOS]: iosOpen } });
    await waitFor(() => expect(regions()).toEqual(["lantern", "lumiform-ios"]));
    expect(toggleOf("lantern")).toHaveAttribute("aria-expanded", "true");
    // The project on screen shows its branch.
    expect(within(project("lantern")).getByText("main")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "network-monitor" })).toBeNull();
  });

  describe("a project's coordinator", () => {
    const coordinated = (agents: SidebarChat[] = [chat("a1", "Fix login", { state: "waiting" }), chat("a2", "API docs", { ready: true }), chat("a3", "Old spike", { resolved: true })]): ProjectOpen => ({
      items: [
        { kind: "team", ...chat("lead", "Coordinator", { coordinator: true, state: "waiting" }), agents },
        { kind: "chat", ...chat("r1", "Routine: nightly") },
      ],
      sessionIds: [],
      needs: 1,
      target: null,
    });
    const chevron = (title = "Coordinator", folder = "lantern") => within(project(folder)).getByRole("button", { name: new RegExp(`^(Show|Fold) the threads of ${title}$`) });

    it("comes first, its threads folded until its chevron shows them, and choosing the project opens it", async () => {
      const { h } = setup({ open: { [LANTERN]: coordinated() } });
      await waitFor(() => expect(regions()).toEqual(["lantern"]));
      // Folded, it still says how many threads it has and how many need you; the routine's chat stays beside it.
      expect(rowOf(/^Coordinator/)).toHaveTextContent("2 threads · 1 needs you");
      expect(rowOf(/^Routine: nightly/)).toBeInTheDocument();
      expect(chevron()).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("list", { name: "Threads in Coordinator" })).toBeNull();
      expect(screen.queryByText("Fix login")).toBeNull();
      // The chevron is drawn, not a character, and only folds: it doesn't open the chat.
      expect(chevron().querySelector("svg")).not.toBeNull();
      expect(chevron()).toHaveTextContent("");
      fireEvent.click(chevron());
      expect(h.onChat).not.toHaveBeenCalled();
      expect(chevron()).toHaveAttribute("aria-expanded", "true");
      // Each thread says what it needs; the resolved one folds away.
      const threads = screen.getByRole("list", { name: "Threads in Coordinator" });
      expect(within(threads).getByRole("button", { name: /^Fix login/ })).toHaveTextContent("Waiting on you");
      expect(within(threads).getByRole("button", { name: /^API docs/ })).toHaveTextContent("Ready to merge");
      expect(screen.queryByText("Old spike")).toBeNull();
      fireEvent.click(within(threads).getByRole("button", { name: /Resolved · 1/ }));
      expect(screen.getByText("Old spike")).toBeInTheDocument();
      fireEvent.click(within(threads).getByRole("button", { name: /^Fix login/ }));
      expect(h.onChat).toHaveBeenCalledWith("a1");
      // Choosing the project goes to the coordinator.
      fireEvent.click(within(project("lantern")).getByRole("button", { name: /^lantern/ }));
      expect(h.onChat).toHaveBeenCalledWith("lead");
      fireEvent.click(chevron());
      expect(screen.queryByRole("list", { name: "Threads in Coordinator" })).toBeNull();
    });

    it("remembers for each project whether its threads are shown", async () => {
      const open = { [LANTERN]: coordinated(), [MONITOR]: coordinated([chat("b1", "Proxy retries")]) };
      const first = setup({ open });
      await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(2));
      fireEvent.click(chevron());
      expect(chevron("Coordinator", "network-monitor")).toHaveAttribute("aria-expanded", "false");
      first.unmount();
      // As after a restart: the one shown still is, the other is still folded.
      const second = setup({ open });
      await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(2));
      expect(chevron()).toHaveAttribute("aria-expanded", "true");
      expect(within(project("lantern")).getByText("Fix login")).toBeInTheDocument();
      expect(chevron("Coordinator", "network-monitor")).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(chevron());
      second.unmount();
      setup({ open });
      await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(2));
      expect(chevron()).toHaveAttribute("aria-expanded", "false");
    });

    it("shows the thread on screen alone while folded, a resolved one too", async () => {
      const first = setup({ open: { [LANTERN]: coordinated([chat("a1", "Fix login", { state: "waiting" }), chat("a2", "API docs", { active: true })]) } });
      await waitFor(() => expect(regions()).toEqual(["lantern"]));
      expect(chevron()).toHaveAttribute("aria-expanded", "false");
      const peek = screen.getByRole("list", { name: "Thread on screen in Coordinator" });
      expect(within(peek).getByRole("button", { name: /^API docs/ })).toHaveAttribute("aria-current", "true");
      expect(screen.queryByText("Fix login")).toBeNull();
      // Unfolded, it is one of the list, not shown twice.
      fireEvent.click(chevron());
      expect(screen.queryByRole("list", { name: "Thread on screen in Coordinator" })).toBeNull();
      expect(screen.getAllByText("API docs")).toHaveLength(1);
      first.unmount();
      localStorage.clear();
      setup({ open: { [LANTERN]: coordinated([chat("a1", "Fix login"), chat("a3", "Old spike", { resolved: true, active: true })]) } });
      await waitFor(() => expect(regions()).toEqual(["lantern"]));
      expect(within(screen.getByRole("list", { name: "Thread on screen in Coordinator" })).getByText("Old spike")).toBeInTheDocument();
    });

    it("has no chevron without threads", async () => {
      setup({ open: { [LANTERN]: coordinated([]) } });
      await waitFor(() => expect(regions()).toEqual(["lantern"]));
      expect(rowOf(/^Coordinator/)).toHaveTextContent("No threads yet");
      expect(screen.queryByRole("button", { name: /the threads of/ })).toBeNull();
    });
  });

  it("has no past chats and no Show all: History has them", async () => {
    setup();
    await act(async () => {});
    expect(screen.queryByText(/Show all/)).toBeNull();
    expect(project("lantern").querySelector(".sb-past-list")).toBeNull();
  });

  it("heads each project with a chevron and its name, in a colour of its own", async () => {
    setup({ open: ALL_OPEN, colors: { [LANTERN]: 2, [MONITOR]: 5 } });
    await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(3));
    const toggle = project("lantern").querySelector(".sb-header-toggle")!;
    expect([...toggle.children].slice(0, 2).map((c) => c.className.split(" ")[0])).toEqual(["sb-fold", "sb-name"]);
    expect(toggle.querySelector(".sb-project-initials")).toBeNull();
    expect(project("lantern").style.getPropertyValue("--pc")).toBe(PROJECT_COLORS[2]);
    expect(project("network-monitor").style.getPropertyValue("--pc")).toBe(PROJECT_COLORS[5]);
  });

  it("lists open chats as squares with their state", () => {
    setup();
    expect(rowOf("Fix restore mode, Claude, lantern, Needs you")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /, lantern, Working$/ }).length).toBeGreaterThanOrEqual(2);
    const row = rowOf(/Network tab polish/);
    expect(row).toHaveAttribute("aria-current", "true");
    expect(row.querySelector(".sb-initials")).toHaveTextContent("NT");
    expect(row.querySelector(".sb-chip")).toHaveClass("current");
    expect(row.querySelector(".sb-status")).toHaveTextContent("Working");
  });

  it("shows each chat's provider beside its title", () => {
    const open = { [LANTERN]: { ...lanternOpen, items: [{ kind: "chat" as const, ...chat("cx", "Code review", { provider: "Codex" }) }] } };
    setup({ open });
    const row = rowOf("Code review, Codex, lantern, Done");
    expect(row.querySelector(".sb-provider")).toHaveTextContent("Codex");
  });

  it("names the provider only when it isn't Claude", () => {
    setup();
    expect(rowOf("Fix restore mode, Claude, lantern, Needs you").querySelector(".sb-provider")).toBeNull();
  });

  it("says since when a chat works or finished, and only the day once that is more than a day back", () => {
    const now = Date.now();
    const open = { [LANTERN]: { ...lanternOpen, items: [
      { kind: "chat" as const, ...chat("w1", "Working one", { state: "running", at: now - 125_000 }) },
      { kind: "chat" as const, ...chat("d1", "Done one", { at: now - 3_700_000 }) },
      { kind: "chat" as const, ...chat("o1", "Old one", { at: now - 3 * 86_400_000 }) },
    ] } };
    setup({ open });
    expect(rowOf(/^Working one/).querySelector(".sb-status")).toHaveTextContent("Working · 2m");
    expect(rowOf(/^Done one/).querySelector(".sb-status")).toHaveTextContent("Done · 1h");
    expect(rowOf(/^Old one/).querySelector(".sb-status")?.textContent).toMatch(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/);
  });

  it("says when a chat is pinned or has tasks in the background", () => {
    const open = { [LANTERN]: { ...lanternOpen, items: [{ kind: "chat" as const, ...chat("s9", "Long task", { pinned: true, background: 2 }) }] } };
    setup({ open });
    const row = rowOf(/Long task/);
    expect(row).toHaveAccessibleName("Long task, Claude, lantern, Done, pinned, 2 running in the background");
    expect(row.querySelector(".sb-pin")).not.toBeNull();
    expect(row.querySelector(".spinner")).not.toBeNull();
  });

  it("folds a chat's threads under a line that says how many and what they do, and opens them on a press", () => {
    setup();
    expect(screen.queryByRole("list", { name: "Threads in audit sweep" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^ui pass/ })).toBeNull();
    const line = screen.getByRole("button", { name: "2 threads in audit sweep, 1 working" });
    expect(line).toHaveAttribute("aria-expanded", "false");
    expect(line).toHaveTextContent("2 threads");
    expect(line).toHaveTextContent("1 working");
    fireEvent.click(line);
    expect(line).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("list", { name: "Threads in audit sweep" })).toBeInTheDocument();
    fireEvent.click(line);
    expect(screen.queryByRole("list", { name: "Threads in audit sweep" })).toBeNull();
  });

  it("names a thread by its name in its row and to VoiceOver, with no role", () => {
    const team = { kind: "team" as const, ...chat("lead", "audit sweep", { state: "running" }), agents: [chat("a1", "Login form", { state: "running" }), chat("a2", "ui pass")] };
    setup({ open: { [LANTERN]: { ...lanternOpen, items: [team] } } });
    showAgents();
    expect(screen.getByRole("button", { name: "Login form, Claude, lantern, Working" }).querySelector(".sb-status")?.textContent).toBe("Working");
    expect(screen.getByRole("button", { name: "ui pass, Claude, lantern, Done" }).querySelector(".sb-status")?.textContent).toBe("Done");
  });

  it("says who needs you on the line that folds a chat's threads", () => {
    const team = { kind: "team" as const, ...chat("lead", "audit sweep", { state: "waiting" }), agents: [chat("a1", "security pass", { state: "waiting" }), chat("a2", "ui pass", { state: "waiting" })] };
    setup({ open: { [LANTERN]: { ...lanternOpen, items: [team] } } });
    const line = screen.getByRole("button", { name: "2 threads in audit sweep, 2 need you" });
    expect(line.querySelector(".sb-agents-sum")).toHaveClass("waiting");
  });

  it("keeps a chat's threads open while one of them is the chat on screen", () => {
    const team = { kind: "team" as const, ...chat("lead", "audit sweep", { state: "running" }), agents: [chat("a1", "security pass", { state: "running", active: true }), chat("a2", "ui pass")] };
    setup({ open: { [LANTERN]: { ...lanternOpen, items: [team] } } });
    expect(screen.getByRole("list", { name: "Threads in audit sweep" })).toBeInTheDocument();
  });

  it("shows a chat with its threads nested under it, and marks an unread thread", () => {
    setup();
    showAgents();
    const agents = screen.getByRole("list", { name: "Threads in audit sweep" });
    expect(within(agents).getAllByRole("button", { name: /, lantern,/ }).map((b) => b.getAttribute("title"))).toEqual(["security pass", "ui pass"]);
    expect(within(agents).getByRole("button", { name: "ui pass, Claude, lantern, Unread" })).toBeInTheDocument();
    // The chat's own row is a chat's: its title, no badge.
    const lead = rowOf(/^audit sweep/);
    expect(lead.querySelector(".sb-title")).toHaveTextContent(/^audit sweep$/);
    expect(lead.querySelector(".sb-team")).toBeNull();
  });

  it("marks what works, what needs you and what finished unread; a plain finished chat has no mark", () => {
    setup();
    showAgents();
    const marks = (name: RegExp) => Array.from(rowOf(name).querySelectorAll(".sb-mark")).map((m) => m.className);
    expect(marks(/Network tab polish/)).toEqual(["sb-mark running"]);
    expect(marks(/Fix restore mode/)).toEqual(["sb-mark waiting"]);
    expect(marks(/ui pass/)).toEqual(["sb-mark unread"]);
    expect(marks(/^Done chat/)).toEqual([]);
  });

  it("remembers a project you folded by hand", () => {
    const first = setup();
    fireEvent.click(toggleOf("lantern"));
    expect(toggleOf("lantern")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Fix restore mode/ })).toBeNull();
    first.unmount();
    setup();
    expect(toggleOf("lantern")).toHaveAttribute("aria-expanded", "false");
  });

  it("shows what needs you as a badge on a folded project, and lists it again when expanded", () => {
    setup({ open: { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen } });
    fireEvent.click(toggleOf("network-monitor"));
    expect(toggleOf("network-monitor")).toHaveAttribute("aria-expanded", "false");
    expect(within(project("network-monitor")).getByRole("img", { name: "2 need you" })).toHaveTextContent("2");
    fireEvent.click(toggleOf("network-monitor"));
    expect(within(project("network-monitor")).queryByRole("img", { name: "2 need you" })).toBeNull();
    expect(within(project("network-monitor")).getByText("Retry the proxy")).toBeInTheDocument();
  });

  it("says where to go when nothing is open", async () => {
    setup({ open: {}, loadRecent: async () => [] });
    expect(await screen.findByText("Nothing open. Start a chat with New, or find an old one in History.")).toBeInTheDocument();
  });

  it("gives each project a colour of its own: a saved one stays, a new project gets one no other has, to save", async () => {
    const onColors = vi.fn();
    const color = (name: string) => project(name).style.getPropertyValue("--pc");
    const { rerender, props } = setup({ open: { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen }, colors: { [MONITOR]: 0 }, onColors });
    await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(2));
    expect(color("network-monitor")).toBe(PROJECT_COLORS[0]);
    expect(color("lantern")).toBe(PROJECT_COLORS[1]);
    // The ones with something open get theirs first, then the other recent projects.
    await waitFor(() => expect(onColors).toHaveBeenCalledWith({ [MONITOR]: 0, [LANTERN]: 1, [IOS]: 2 }));
    // Once saved (and after a restart, read back), nothing new is saved and the colours stay.
    const saved = { [MONITOR]: 0, [LANTERN]: 1, [IOS]: 2 };
    rerender(<Kept {...props} colors={saved} />);
    await act(async () => {});
    onColors.mockClear();
    rerender(<Kept {...props} colors={saved} />);
    await act(async () => {});
    expect(color("lantern")).toBe(PROJECT_COLORS[1]);
    expect(onColors).not.toHaveBeenCalled();
  });
});

describe("clicking in the open sidebar", () => {
  it("switches to an open chat, to a chat with threads, and to a thread", () => {
    const { h } = setup();
    fireEvent.click(rowOf(/Fix restore mode/));
    expect(h.onChat).toHaveBeenCalledWith("s2");
    fireEvent.click(rowOf(/^audit sweep/));
    expect(h.onChat).toHaveBeenCalledWith("lead");
    showAgents();
    fireEvent.click(rowOf(/ui pass/));
    expect(h.onChat).toHaveBeenCalledWith("a2");
  });

  it("starts a chat in a project with its +", () => {
    const { h } = setup({ open: ALL_OPEN });
    fireEvent.click(screen.getByRole("button", { name: "New chat in lumiform-ios" }));
    expect(h.onNewChatIn).toHaveBeenCalledWith(IOS);
  });

  it("closes a project's ⋯ menu on Escape, with focus back on the ⋯ button", () => {
    setup();
    const more = screen.getByRole("button", { name: "More for lantern" });
    fireEvent.click(more);
    expect(within(screen.getByRole("menu", { name: "lantern actions" })).getAllByRole("menuitem")[0]).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "lantern actions" })).toBeNull();
    expect(more).toHaveFocus();
  });

  it("has a ⋯ menu per project: Only this project, Close finished chats, Project notes…, Project setup…, Bring old chats here…, Reveal in Finder, Remove from recents", () => {
    const { h } = setup({ open: { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen } });
    fireEvent.click(screen.getByRole("button", { name: "More for network-monitor" }));
    const menu = screen.getByRole("menu", { name: "network-monitor actions" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Only this project", "Close finished chats", "Project notes…", "Project setup…", "Bring old chats here…", "Pull request checks…", "Reveal in Finder", "Move up⌥⌘↑", "Move down⌥⌘↓", "Remove from recents"]);
    fireEvent.keyDown(document, { key: "Escape" });
    for (const [label, handler] of [["Project notes…", h.onProjectNotes], ["Project setup…", h.onSetup], ["Bring old chats here…", h.onBringOld], ["Pull request checks…", h.onPrChecks], ["Reveal in Finder", h.onReveal], ["Remove from recents", h.onRemove]] as const) {
      fireEvent.click(screen.getByRole("button", { name: "More for network-monitor" }));
      fireEvent.click(screen.getByRole("menuitem", { name: label }));
      expect(handler).toHaveBeenCalledWith(MONITOR);
    }
  });

  it("opens the project menu on a right-click", () => {
    const { h } = setup({ open: { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen } });
    const header = project("network-monitor").querySelector(".sb-header")!;
    fireEvent.contextMenu(header);
    const menu = screen.getByRole("menu", { name: "network-monitor actions" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Project notes…" }));
    expect(h.onProjectNotes).toHaveBeenCalledWith(MONITOR);
  });

  it("marks a project that has notes on its header, and only that one", () => {
    setup({ open: { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen }, noted: [MONITOR] });
    expect(within(project("network-monitor")).getByRole("img", { name: "Has project notes" })).toBeInTheDocument();
    expect(within(project("lantern")).queryByRole("img", { name: "Has project notes" })).toBeNull();
  });

  it("closes the ⋯ menu on Escape", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "More for lantern" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens a folder from the foot of the list", () => {
    const { h } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Open folder…" }));
    expect(h.onOpenFolder).toHaveBeenCalled();
  });
});

describe("the History button", () => {
  it("sits under New, says History, and opens History, open or collapsed", () => {
    const first = setup();
    const button = screen.getByRole("button", { name: "History" });
    expect(button).toHaveAttribute("title", "History");
    expect(button).toHaveAttribute("data-history-toggle");
    fireEvent.click(button);
    expect(first.h.onHistory).toHaveBeenCalledTimes(1);
    first.unmount();
    const bar = setup({ mode: "collapsed" });
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(bar.h.onHistory).toHaveBeenCalledTimes(1);
  });
});

describe("closing from the sidebar", () => {
  it("closes a finished chat at once from its ×, with no question", () => {
    const { h } = setup();
    fireEvent.click(closeOf("Done chat"));
    expect(h.onCloseChats).toHaveBeenCalledWith(["s3"]);
    expect(screen.queryByRole("group", { name: /^Close / })).toBeNull();
  });

  it("closes a chat with only a draft at once too (the × says it discards the text)", () => {
    const { h } = setup();
    expect(closeOf("Typing a draft")).toHaveAttribute("title", "Close (discards the unsent text)");
    fireEvent.click(closeOf("Typing a draft"));
    expect(h.onCloseChats).toHaveBeenCalledWith(["s5"]);
  });

  it("closes the chat on screen too, when it is done", () => {
    const active = { [LANTERN]: { ...lanternOpen, items: [{ kind: "chat" as const, ...chat("s1", "On screen", { active: true }) }] } };
    const { h } = setup({ open: active });
    fireEvent.click(closeOf("On screen"));
    expect(h.onCloseChats).toHaveBeenCalledWith(["s1"]);
  });

  it("asks \"Stop and close?\" for a chat that is working, inline under it, and closes nothing until yes", () => {
    const { h } = setup();
    fireEvent.click(closeOf("Network tab polish"));
    const ask = screen.getByRole("group", { name: "Close Network tab polish" });
    expect(ask).toHaveTextContent("Stop and close?");
    expect(h.onCloseChats).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Close Network tab polish" })).toBeNull();
    expect(h.onCloseChats).not.toHaveBeenCalled();
    fireEvent.click(closeOf("Network tab polish"));
    fireEvent.click(within(screen.getByRole("group", { name: "Close Network tab polish" })).getByRole("button", { name: "Stop and close" }));
    expect(h.onCloseChats).toHaveBeenCalledWith(["s1"]);
    expect(screen.queryByRole("group", { name: "Close Network tab polish" })).toBeNull();
  });

  it("asks for a chat that is waiting on you too, and Escape cancels the question", () => {
    const { h } = setup();
    fireEvent.click(closeOf("Fix restore mode"));
    expect(screen.getByRole("group", { name: "Close Fix restore mode" })).toHaveTextContent("Stop and close?");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Close Fix restore mode" })).toBeNull();
    expect(h.onCloseChats).not.toHaveBeenCalled();
  });

  it("closes a thread with nothing to lose at once, after checking it", async () => {
    const { h } = setup();
    showAgents();
    fireEvent.click(closeOf("ui pass"));
    await waitFor(() => expect(h.closeWorker).toHaveBeenCalledWith("a2"));
    expect(h.closeCheck).toHaveBeenCalledWith("a2");
    expect(screen.queryByRole("group", { name: "Close ui pass" })).toBeNull();
    expect(h.onCloseChats).not.toHaveBeenCalled();
  });

  it("asks before closing a thread that has uncommitted or unmerged work, and agrees to exactly what it was told", async () => {
    const closeCheck = vi.fn(async () => ({ ...noLoss, uncommitted: 3, unmerged_commits: 2 }));
    const { h } = setup({ closeCheck });
    showAgents();
    fireEvent.click(closeOf("security pass"));
    const ask = await screen.findByRole("group", { name: "Close security pass" });
    expect(ask).toHaveTextContent("3 uncommitted files and 2 commits that aren't merged");
    expect(h.closeWorker).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Discard work and close" }));
    await waitFor(() => expect(h.closeWorker).toHaveBeenCalledWith("a1", { uncommitted: 3, unmerged_commits: 2 }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Close security pass" })).toBeNull());
  });

  it("says so when a thread can't be checked or closed, and offers another try", async () => {
    const closeCheck = vi.fn().mockRejectedValue("The worker is gone");
    setup({ closeCheck });
    showAgents();
    fireEvent.click(closeOf("ui pass"));
    expect(await screen.findByRole("group", { name: "Close ui pass" })).toHaveTextContent("Couldn't close it: The worker is gone");
  });

  it("asks \"Close the chat and its 2 threads?\" before closing a chat with threads, then closes the threads and the chat", async () => {
    const { h } = setup();
    fireEvent.click(closeOf("audit sweep"));
    const ask = await screen.findByRole("group", { name: "Close audit sweep" });
    expect(ask).toHaveTextContent("Close the chat and its 2 threads?");
    expect(h.closeWorker).not.toHaveBeenCalled();
    expect(h.onCloseChats).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Close chat and threads" }));
    await waitFor(() => expect(h.onCloseChats).toHaveBeenCalledWith(["lead"]));
    expect((h.closeWorker.mock.calls as unknown as string[][]).map((c) => c[0])).toEqual(["a1", "a2"]);
  });

  it("says what the threads would lose, and a no leaves them alone", async () => {
    const closeCheck = vi.fn(async (worker: string) => ({ ...noLoss, uncommitted: worker === "a1" ? 2 : 1 }));
    const { h } = setup({ closeCheck });
    fireEvent.click(closeOf("audit sweep"));
    const ask = await screen.findByRole("group", { name: "Close audit sweep" });
    expect(ask).toHaveTextContent("3 uncommitted files would be lost.");
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(h.closeWorker).not.toHaveBeenCalled();
    expect(h.onCloseChats).not.toHaveBeenCalled();
  });

  it("closes every finished chat of a project from its ⋯ menu, not the ones working, drafts or with threads, and says how many", () => {
    const { h } = setup();
    fireEvent.click(screen.getByRole("button", { name: "More for lantern" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close finished chats" }));
    expect(h.onCloseChats).toHaveBeenCalledWith(["s3"]);
    expect(within(project("lantern")).getByRole("status")).toHaveTextContent("Closed 1 finished chat");
  });

  it("says when a project has no finished chat to close", () => {
    const { h } = setup({ open: { [LANTERN]: lanternOpen, [MONITOR]: monitorOpen } });
    fireEvent.click(screen.getByRole("button", { name: "More for network-monitor" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close finished chats" }));
    expect(h.onCloseChats).not.toHaveBeenCalled();
    expect(within(project("network-monitor")).getByRole("status")).toHaveTextContent("No finished chats to close");
  });

  it("counts several finished chats", () => {
    const open = { [LANTERN]: { ...lanternOpen, items: [{ kind: "chat" as const, ...chat("a", "One") }, { kind: "chat" as const, ...chat("b", "Two", { active: true }) }, { kind: "chat" as const, ...chat("c", "Busy", { state: "running" }) }] } };
    const { h } = setup({ open });
    fireEvent.click(screen.getByRole("button", { name: "More for lantern" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close finished chats" }));
    expect(h.onCloseChats).toHaveBeenCalledWith(["a", "b"]);
    expect(within(project("lantern")).getByRole("status")).toHaveTextContent("Closed 2 finished chats");
  });

  describe("naming a chat", () => {
    const menuOf = (row: RegExp) => fireEvent.contextMenu(rowOf(row), { clientX: 30, clientY: 200 });

    it("is in the menu of a right click: its name opens where the user pressed, and Enter keeps what was typed", () => {
      const { h } = setup();
      menuOf(/^Done chat/);
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename chat" }));
      expect(screen.queryByRole("menu", { name: "Chat" })).toBeNull();
      const box = screen.getByRole("group", { name: "Rename Done chat" });
      expect(box).toHaveStyle({ left: "30px", top: "200px" });
      const input = within(box).getByRole("textbox", { name: "Chat name" });
      expect(input).toHaveValue("Done chat");
      fireEvent.change(input, { target: { value: "  Release 0.1.84 " } });
      fireEvent.submit(box);
      expect(h.onRename).toHaveBeenCalledWith("s3", "  Release 0.1.84 ");
      expect(screen.queryByRole("group", { name: "Rename Done chat" })).toBeNull();
    });

    it("keeps nothing on Escape, a press elsewhere, or a name with nothing in it", () => {
      const { h } = setup();
      menuOf(/^Done chat/);
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename chat" }));
      const input = screen.getByRole("textbox", { name: "Chat name" });
      fireEvent.change(input, { target: { value: "   " } });
      expect(within(screen.getByRole("group", { name: "Rename Done chat" })).getByRole("button", { name: "Rename" })).toBeDisabled();
      fireEvent.submit(screen.getByRole("group", { name: "Rename Done chat" }));
      expect(h.onRename).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key: "Escape" });
      expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull();
      menuOf(/^Done chat/);
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename chat" }));
      fireEvent.mouseDown(document.body);
      expect(screen.queryByRole("textbox", { name: "Chat name" })).toBeNull();
      expect(h.onRename).not.toHaveBeenCalled();
    });

    it("is not offered for a draft, which has no conversation to name, or for a thread, which keeps its name", () => {
      setup();
      menuOf(/^Typing a draft/);
      expect(screen.getByRole("menuitem", { name: "Close chat" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Rename chat" })).toBeNull();
      fireEvent.keyDown(document, { key: "Escape" });
      // A chat with threads is a chat: it can be named.
      menuOf(/^audit sweep/);
      expect(screen.getByRole("menuitem", { name: "Rename chat" })).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });
      showAgents();
      menuOf(/^ui pass/);
      expect(screen.queryByRole("menuitem", { name: "Rename chat" })).toBeNull();
      expect(screen.getByRole("menuitem", { name: "Close thread" })).toBeInTheDocument();
    });
  });

  describe("in the collapsed bar", () => {
    const bar = (over: Partial<React.ComponentProps<typeof Sidebar>> = {}) => setup({ mode: "collapsed", ...over });

    it("has \"Close chat\" in the menu of a right click, which closes a finished chat at once", () => {
      const { h } = bar();
      fireEvent.contextMenu(rowOf(/^Done chat/), { clientX: 30, clientY: 200 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Close chat" }));
      expect(h.onCloseChats).toHaveBeenCalledWith(["s3"]);
      expect(screen.queryByRole("menu", { name: "Chat" })).toBeNull();
    });

    it("asks where the user pressed before stopping a working chat", () => {
      const { h } = bar();
      fireEvent.contextMenu(rowOf(/Network tab polish/), { clientX: 30, clientY: 200 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Close chat" }));
      const ask = screen.getByRole("group", { name: "Close Network tab polish" });
      expect(ask).toHaveClass("floating");
      expect(ask).toHaveStyle({ left: "30px", top: "200px" });
      expect(h.onCloseChats).not.toHaveBeenCalled();
      fireEvent.click(within(ask).getByRole("button", { name: "Stop and close" }));
      expect(h.onCloseChats).toHaveBeenCalledWith(["s1"]);
    });

    it("closes a chat with threads as a chat", () => {
      bar();
      fireEvent.contextMenu(rowOf(/^audit sweep/), { clientX: 30, clientY: 200 });
      expect(screen.getByRole("menuitem", { name: "Close chat" })).toBeInTheDocument();
    });

    it("has a small × on a square's corner, for the pointer, which closes the same way", () => {
      const { h } = bar();
      const corner = rowOf(/^Done chat/).parentElement!.querySelector<HTMLElement>(".sb-corner-close")!;
      // Only the pointer uses it: it is out of the way of the keyboard and of screen readers.
      expect(corner).toHaveAttribute("aria-hidden", "true");
      expect(corner).toHaveAttribute("tabindex", "-1");
      fireEvent.click(corner);
      expect(h.onCloseChats).toHaveBeenCalledWith(["s3"]);
    });
  });
});

describe("New ▾", () => {
  it("offers Chat, Thread (of the chat on screen) and Review a PR…, with their shortcuts", () => {
    const { h } = setup();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    const menu = screen.getByRole("menu", { name: "New" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Chat⌘N", "Thread⇧⌘N", "Review a PR…"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /^Thread/ }));
    expect(h.onNewThread).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu", { name: "New" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Chat/ }));
    expect(h.onNewChat).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Review a PR…" }));
    expect(h.onReviewPr).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape, with focus back on the New button", () => {
    setup();
    const button = screen.getByRole("button", { name: "New" });
    fireEvent.click(button);
    expect(within(screen.getByRole("menu", { name: "New" })).getAllByRole("menuitem")[0]).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "New" })).toBeNull();
    expect(button).toHaveFocus();
  });

  it("is off when nothing can be started (no project open, or its chat is starting)", () => {
    setup({ canNew: false });
    expect(screen.getByRole("button", { name: "New" })).toBeDisabled();
  });
});

describe("one project", () => {
  it("picks a project from the button, lists only it under a banner in its colour, and shows every project again", async () => {
    setup({ open: ALL_OPEN, colors: { [LANTERN]: 2, [MONITOR]: 1, [IOS]: 0 } });
    await waitFor(() => expect(regions()).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    const menu = screen.getByRole("menu", { name: "Projects" });
    expect(within(menu).getAllByRole("menuitemradio")).toHaveLength(4);
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "network-monitor" }));
    expect(regions()).toEqual(["network-monitor"]);
    const banner = screen.getByRole("status", { name: "Only network-monitor" });
    expect(banner.style.getPropertyValue("--pc")).toBe(PROJECT_COLORS[1]);
    expect(screen.getByRole("button", { name: "Show all projects" })).toBeInTheDocument();
    fireEvent.click(within(banner).getByRole("button", { name: "Show all projects" }));
    expect(regions()).toHaveLength(3);
    expect(screen.queryByRole("status", { name: /^Only/ })).toBeNull();
  });

  it("is kept across restarts", async () => {
    localStorage.setItem("sidebar.single", JSON.stringify(IOS));
    setup({ open: ALL_OPEN });
    await waitFor(() => expect(regions()).toEqual(["lumiform-ios"]));
    expect(screen.getByRole("status", { name: "Only lumiform-ios" })).toBeInTheDocument();
  });

  it("starts from a project's ⋯ menu, and the banner's + starts a chat there", async () => {
    const { h } = setup({ open: ALL_OPEN });
    await waitFor(() => expect(regions()).toHaveLength(3));
    fireEvent.click(within(project("lantern")).getByRole("button", { name: "More for lantern" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Only this project" }));
    expect(regions()).toEqual(["lantern"]);
    fireEvent.click(within(screen.getByRole("status", { name: "Only lantern" })).getByRole("button", { name: "New chat in lantern" }));
    expect(h.onNewChatIn).toHaveBeenCalledWith(LANTERN);
  });

  it("offers recent projects with nothing open, and picking one leaves only its banner", async () => {
    setup({ open: { [LANTERN]: lanternOpen } });
    await waitFor(() => expect(regions()).toEqual(["lantern"]));
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    const menu = screen.getByRole("menu", { name: "Projects" });
    await waitFor(() => expect(within(menu).getAllByRole("menuitemradio").map((i) => i.textContent)).toEqual(["All projects", "lantern", "network-monitor", "lumiform-ios"]));
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "lumiform-ios" }));
    expect(screen.getByRole("status", { name: "Only lumiform-ios" })).toBeInTheDocument();
    expect(screen.queryAllByRole("region")).toHaveLength(0);
  });

  it("keeps the banner when the chosen project has nothing open", async () => {
    localStorage.setItem("sidebar.single", JSON.stringify(IOS));
    setup({ open: { [LANTERN]: lanternOpen } });
    await waitFor(() => expect(screen.getByText(/Nothing open in lumiform-ios/)).toBeInTheDocument());
    expect(screen.queryAllByRole("region")).toHaveLength(0);
  });

  it("shows only that project's squares in the collapsed bar, under a strip of its colour", async () => {
    localStorage.setItem("sidebar.single", JSON.stringify(MONITOR));
    setup({ mode: "collapsed", open: ALL_OPEN });
    await waitFor(() => expect(screen.getByRole("img", { name: "Only network-monitor" })).toBeInTheDocument());
    expect(screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"))).toEqual(["network-monitor"]);
  });
});

describe("the Moved? notice", () => {
  it("sits on the header of an open project whose folder moved, and brings its chats or is dismissed", () => {
    const moved = [{ old: LANTERN, suggested: "/projects/lantern" }];
    const { h } = setup({ moved });
    const group = project("lantern");
    fireEvent.click(within(group).getByRole("button", { name: "Move chats from " + LANTERN + " to /projects/lantern" }));
    expect(h.onRelocate).toHaveBeenCalledWith(moved[0]);
    fireEvent.click(within(group).getByRole("button", { name: "Not moved: hide the notice for lantern" }));
    expect(h.onDismissMoved).toHaveBeenCalledWith(LANTERN);
  });
});

describe("the pin button", () => {
  it("collapses the pinned sidebar", () => {
    const { h } = setup();
    expect(screen.getByRole("complementary", { name: "Projects" })).toHaveClass("pinned");
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(h.onToggle).toHaveBeenCalledTimes(1);
  });

  it("offers to keep it open while it only peeks in over the chat", () => {
    const { h } = setup({ mode: "peek" });
    expect(screen.getByRole("complementary", { name: "Projects" })).toHaveClass("peek");
    expect(screen.queryByRole("button", { name: "Collapse sidebar" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep sidebar open" }));
    expect(h.onToggle).toHaveBeenCalledTimes(1);
  });

  it("is a button at the top of the collapsed bar that expands it", () => {
    const { h } = setup({ mode: "collapsed" });
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(h.onToggle).toHaveBeenCalledTimes(1);
  });
});

describe("resizing", () => {
  it("moves the edge with the arrow keys, within limits, and tells the app the width", () => {
    const { h, rerender, props } = setup({ width: 300 });
    const edge = screen.getByRole("separator", { name: "Resize the sidebar" });
    expect(edge).toHaveAttribute("aria-valuenow", "300");
    fireEvent.keyDown(edge, { key: "ArrowRight" });
    expect(h.onWidth).toHaveBeenLastCalledWith(316);
    fireEvent.keyDown(edge, { key: "ArrowLeft", shiftKey: true });
    expect(h.onWidth).toHaveBeenLastCalledWith(252);
    rerender(<Kept {...props} width={SIDEBAR_MAX} />);
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize the sidebar" }), { key: "ArrowRight" });
    expect(h.onWidth).toHaveBeenLastCalledWith(SIDEBAR_MAX);
  });

  it("follows the pointer while the edge is dragged, and tells the app the width once, on release", () => {
    const { h } = setup({ width: 300 });
    const edge = screen.getByRole("separator", { name: "Resize the sidebar" });
    fireEvent.pointerDown(edge, { pointerId: 1, clientX: 300 });
    fireEvent.pointerMove(edge, { pointerId: 1, clientX: 340 });
    expect(screen.getByRole("complementary", { name: "Projects" })).toHaveStyle({ width: "340px" });
    expect(h.onWidth).not.toHaveBeenCalled();
    fireEvent.pointerUp(edge, { pointerId: 1, clientX: 340 });
    expect(h.onWidth).toHaveBeenCalledWith(340);
  });

  it("is as wide as it was saved, and has no edge to drag when it is only collapsed or peeking", () => {
    const first = setup({ width: 311 });
    expect(screen.getByRole("complementary", { name: "Projects" })).toHaveStyle({ width: "311px" });
    first.unmount();
    setup({ mode: "peek", width: 311 });
    expect(screen.getByRole("complementary", { name: "Projects" })).toHaveStyle({ width: "311px" });
    expect(screen.queryByRole("separator")).toBeNull();
  });
});

describe("the collapsed sidebar", () => {
  const panel = () => document.querySelector<HTMLElement>(".sb-panel")!;
  const bar = (over: Partial<React.ComponentProps<typeof Sidebar>> = {}) => setup({ mode: "collapsed", loadRecent: async () => [{ path: LANTERN, updated_ms: 3 }, { path: MONITOR, updated_ms: 2 }, { path: IOS, updated_ms: 1 }], open: { [LANTERN]: { ...lanternOpen, items: [...lanternOpen.items, { kind: "chat", ...chat("s4", "Release notes", { unread: true }) }] }, [MONITOR]: { items: [{ kind: "chat", ...chat("m1", "Retry the proxy") }], sessionIds: [], needs: 0, target: null } }, ...over });
  const square = (name: RegExp) => screen.getByRole("button", { name });

  it("has a pill for each open chat, but none for a thread, with the chat's initials, and a hairline and short name above each project", async () => {
    bar();
    await waitFor(() => expect(screen.getAllByRole("list")).toHaveLength(2));
    const lantern = screen.getByRole("list", { name: "lantern" });
    expect(within(lantern).getAllByRole("button")).toHaveLength(6);
    // The title's initials: filler words skipped.
    expect(within(lantern).getAllByRole("button").map((b) => b.querySelector(".sb-initials")?.textContent)).toEqual(["FR", "AS", "NT", "DC", "TD", "RN"]);
    expect(within(screen.getByRole("list", { name: "network-monitor" })).getByText("RP")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /security pass/ })).toBeNull();
    // Above each project's pills, a hairline and its first three letters, with its name as the tooltip.
    const labels = Array.from(document.querySelectorAll(".sb-project"));
    expect(labels.map((l) => [l.querySelector(".sb-short")?.textContent, l.getAttribute("title"), !!l.querySelector(".sb-hairline")])).toEqual([
      ["LAN", "lantern", true],
      ["NET", "network-monitor", true],
    ]);
    expect(screen.getByRole("complementary", { name: "Open chats" })).toHaveClass("collapsed");
  });

  it("tints each project's squares with its colour", async () => {
    bar({ colors: { [MONITOR]: 0 } });
    const color = (name: string) => screen.getByRole("list", { name }).style.getPropertyValue("--pc");
    await screen.findByRole("list", { name: "lantern" });
    expect(color("network-monitor")).toBe(PROJECT_COLORS[0]);
    expect(color("lantern")).toBe(PROJECT_COLORS[1]);
  });

  it("lists projects in the saved order, and saves one new to it at the top", async () => {
    const onOrder = vi.fn();
    bar({ order: [MONITOR], onOrder });
    await waitFor(() => expect(screen.getAllByRole("list")).toHaveLength(2));
    expect(screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"))).toEqual(["lantern", "network-monitor"]);
    await waitFor(() => expect(onOrder).toHaveBeenCalledWith([LANTERN, IOS, MONITOR]));
  });

  it("marks what works, what needs you and what finished unread; a plain finished chat has no mark", async () => {
    bar();
    await screen.findByRole("list", { name: "lantern" });
    const marks = (name: RegExp) => Array.from(square(name).querySelectorAll(".sb-mark")).map((m) => m.className);
    expect(marks(/Network tab polish/)).toEqual(["sb-mark running"]);
    expect(marks(/Fix restore mode/)).toEqual(["sb-mark waiting"]);
    expect(marks(/Release notes/)).toEqual(["sb-mark unread"]);
    expect(marks(/^Done chat/)).toEqual([]);
  });

  it("lights the chat on screen", async () => {
    bar();
    await screen.findByRole("list", { name: "lantern" });
    expect(square(/Network tab polish/)).toHaveAttribute("aria-current", "true");
    expect(square(/Network tab polish/)).toHaveClass("current");
    expect(square(/Fix restore mode/)).not.toHaveAttribute("aria-current");
  });

  describe("a folded project", () => {
    const fold = (...folders: string[]) => localStorage.setItem("sidebar.expanded", JSON.stringify(Object.fromEntries(folders.map((f) => [f, false]))));
    const squares = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("button");

    it("is one square for the project, not one for each chat, and the others keep theirs", async () => {
      fold(LANTERN);
      bar();
      await screen.findByRole("list", { name: "lantern" });
      expect(squares("lantern").map((b) => b.querySelector(".sb-initials")?.textContent)).toEqual(["LA"]);
      expect(squares("network-monitor").map((b) => b.querySelector(".sb-initials")?.textContent)).toEqual(["RP"]);
    });

    it("has no mark and isn't lit when nothing in it works, needs you or is on screen", async () => {
      fold(MONITOR);
      bar();
      await screen.findByRole("list", { name: "network-monitor" });
      const [only] = squares("network-monitor");
      expect(only.querySelectorAll(".sb-mark")).toHaveLength(0);
      expect(only).not.toHaveAttribute("aria-current");
      expect(only).toHaveAccessibleName("network-monitor, folded, 1 open chat");
    });

    it("carries the most pressing mark of its chats (needs you over working over unread), and says how many need you", async () => {
      fold(LANTERN);
      bar();
      await screen.findByRole("list", { name: "lantern" });
      const [only] = squares("lantern");
      expect(Array.from(only.querySelectorAll(".sb-mark")).map((m) => m.className)).toEqual(["sb-mark waiting"]);
      expect(only).toHaveAccessibleName("lantern, folded, 6 open chats, 1 needs you");
    });

    it("is lit while one of its chats is on screen", async () => {
      fold(LANTERN);
      bar();
      await screen.findByRole("list", { name: "lantern" });
      expect(squares("lantern")[0]).toHaveAttribute("aria-current", "true");
      expect(squares("lantern")[0]).toHaveClass("current");
    });

    it("unfolds into its chats when its square is pressed", async () => {
      fold(LANTERN);
      bar();
      await screen.findByRole("list", { name: "lantern" });
      fireEvent.click(squares("lantern")[0]);
      expect(squares("lantern")).toHaveLength(6);
      expect(JSON.parse(localStorage.getItem("sidebar.expanded")!)).toEqual({ [LANTERN]: true });
    });
  });

  it("has the title, the project and the status as each row's name, and keeps the title and status beside the square", async () => {
    bar();
    await screen.findByRole("list", { name: "lantern" });
    const row = square(/Fix restore mode/);
    expect(row).toHaveAccessibleName("Fix restore mode, Claude, lantern, Needs you");
    expect(row.querySelector(".sb-title")).toHaveTextContent("Fix restore mode");
    expect(row.querySelector(".sb-status")).toHaveTextContent("Needs you");
    expect(row.querySelector(".sb-status")).toHaveClass("waiting");
    expect(document.querySelector(".sb-project")).toHaveAttribute("title", "lantern");
  });

  it("switches to a chat on a click, a chat with threads too", async () => {
    const { h } = bar();
    await screen.findByRole("list", { name: "lantern" });
    fireEvent.click(square(/Fix restore mode/));
    expect(h.onChat).toHaveBeenCalledWith("s2");
    fireEvent.click(square(/^audit sweep/));
    expect(h.onChat).toHaveBeenCalledWith("lead");
  });

  it("has a + for a new chat (off when none can start)", () => {
    const first = bar();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(first.h.onNewChat).toHaveBeenCalledTimes(1);
    first.unmount();
    bar({ canNew: false });
    expect(screen.getByRole("button", { name: "New chat" })).toBeDisabled();
  });

  it("shrinks to the bar when it is collapsed, as the open bar does when it closes, instead of being swapped for it at once", async () => {
    vi.useFakeTimers();
    try {
      const { rerender, props } = setup({ mode: "pinned" });
      await act(async () => {});
      expect(panel()).not.toHaveClass("closing");
      rerender(<Kept {...props} mode="collapsed" />);
      // Drawn as the open pane that lets go of its look (the Chats | Timeline switch and the labels fold away with it), then the bar.
      expect(panel()).toHaveClass("closing");
      expect(panel()).not.toHaveClass("expanded");
      expect(screen.getByRole("button", { name: "Keep sidebar open" })).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(500));
      expect(panel()).not.toHaveClass("closing");
      expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't fade its labels in again when the open bar is pinned: the pinned pane is the same on screen", async () => {
    vi.useFakeTimers();
    try {
      const { rerender, props } = setup({ mode: "collapsed" });
      await act(async () => {});
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS + 20));
      expect(panel()).toHaveClass("expanded");
      rerender(<Kept {...props} mode="pinned" />);
      expect(panel()).toHaveClass("carried");
      act(() => vi.advanceTimersByTime(800));
      expect(panel()).not.toHaveClass("carried");
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't open again over the chat when it was collapsed with the pointer on it, only when the pointer comes back to it", async () => {
    vi.useFakeTimers();
    const matches = Element.prototype.matches;
    const hover = vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
      return selector === ":hover" ? true : matches.call(this, selector);
    });
    try {
      const { rerender, props } = setup({ mode: "pinned" });
      await act(async () => {});
      // Collapsed from the button in it: the pointer is still on the bar it became.
      rerender(<Kept {...props} mode="collapsed" />);
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS * 3));
      expect(panel()).not.toHaveClass("expanded");
      // Leaving it and coming back later is asking for it.
      fireEvent.pointerLeave(panel());
      act(() => vi.advanceTimersByTime(AFTER_COLLAPSE_MS));
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS));
      expect(panel()).toHaveClass("expanded");
    } finally {
      hover.mockRestore();
      vi.useRealTimers();
    }
  });

  it("opens over the chat once the pointer rests on it, not as it passes, and closes when it leaves or a chat is picked", async () => {
    vi.useFakeTimers();
    try {
      const { h } = bar();
      await act(async () => {});
      expect(panel().style.getPropertyValue("--sb-open")).toBe(`${SIDEBAR_DEFAULT}px`);
      // Passing over it on the way to the chat.
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS - 50));
      fireEvent.pointerLeave(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS));
      expect(panel()).not.toHaveClass("expanded");
      // Resting on it: the same projects and chats, with the pin button in place of the bar's.
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS));
      expect(panel()).toHaveClass("expanded");
      expect(screen.getByRole("complementary", { name: "Projects" })).toHaveClass("collapsed");
      expect(regions()).toEqual(["lantern", "network-monitor"]);
      expect(screen.getByRole("button", { name: "Keep sidebar open" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "History" })).toBeInTheDocument();
      fireEvent.pointerLeave(panel());
      expect(panel()).not.toHaveClass("expanded");
      // It takes a moment to shut; then the bar is back.
      act(() => vi.advanceTimersByTime(300));
      expect(screen.getByRole("complementary", { name: "Open chats" })).toBeInTheDocument();
      // Picking a chat closes it.
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS));
      fireEvent.click(rowOf(/Fix restore mode/));
      expect(h.onChat).toHaveBeenCalledWith("s2");
      expect(panel()).not.toHaveClass("expanded");
    } finally {
      vi.useRealTimers();
    }
  });

  /** The width transition ending on the panel (jsdom has no TransitionEvent, so the one property React reads is put on a plain event). */
  const widthEnded = () => {
    const ev = new Event("transitionend", { bubbles: true });
    Object.defineProperty(ev, "propertyName", { value: "width" });
    fireEvent(panel(), ev);
  };
  const hover = async () => {
    await act(async () => {});
    fireEvent.pointerEnter(panel());
    act(() => vi.advanceTimersByTime(OPEN_AFTER_MS));
    expect(panel()).toHaveClass("expanded");
  };

  it("keeps drawing the open pane while it narrows, and swaps in the bar when the width transition ends", async () => {
    vi.useFakeTimers();
    try {
      bar();
      await hover();
      fireEvent.pointerLeave(panel());
      // Closing: not "expanded" any more, but still the pane (projects, labels, the foot), fading as the width goes, over the
      // rail (there under it all along, hidden from VoiceOver and the keyboard while the pane is over it).
      expect(panel()).not.toHaveClass("expanded");
      expect(panel()).toHaveClass("closing");
      expect(screen.getByRole("complementary", { name: "Projects" })).toBeInTheDocument();
      expect(regions()).toEqual(["lantern", "network-monitor"]);
      expect(screen.getByRole("button", { name: "Open folder…" })).toBeInTheDocument();
      expect(document.querySelector(".sb-rail")).toHaveAttribute("aria-hidden", "true");
      // Some other property ending (or a part of the pane) isn't the bar's width.
      const other = new Event("transitionend", { bubbles: true });
      Object.defineProperty(other, "propertyName", { value: "opacity" });
      fireEvent(panel(), other);
      expect(panel()).toHaveClass("closing");
      act(() => vi.advanceTimersByTime(100));
      expect(panel()).toHaveClass("closing");
      widthEnded();
      expect(panel()).not.toHaveClass("closing");
      expect(screen.getByRole("complementary", { name: "Open chats" })).toBeInTheDocument();
      expect(document.querySelectorAll(".sb-project")).toHaveLength(2);
      expect(screen.queryByRole("button", { name: "Open folder…" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("swaps in the bar after a moment even when no transition ends", async () => {
    vi.useFakeTimers();
    try {
      bar();
      await hover();
      fireEvent.pointerLeave(panel());
      act(() => vi.advanceTimersByTime(200));
      expect(panel()).toHaveClass("closing");
      act(() => vi.advanceTimersByTime(150));
      expect(panel()).not.toHaveClass("closing");
      expect(screen.getByRole("complementary", { name: "Open chats" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens again from a half-closed pane without swapping in the bar in between", async () => {
    vi.useFakeTimers();
    try {
      bar();
      await hover();
      fireEvent.pointerLeave(panel());
      act(() => vi.advanceTimersByTime(80));
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS));
      expect(panel()).toHaveClass("expanded");
      expect(panel()).not.toHaveClass("closing");
      widthEnded();
      act(() => vi.advanceTimersByTime(400));
      expect(screen.getByRole("complementary", { name: "Projects" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens and closes as two layers: the open pane over the rail, neither changing its layout on the way", async () => {
    vi.useFakeTimers();
    localStorage.setItem("sidebar.expanded", JSON.stringify({ [MONITOR]: false }));
    try {
      bar();
      // The rail alone: its pills, a folded project as one pill.
      expect(document.querySelector(".sb-rail")).not.toHaveAttribute("aria-hidden");
      expect(document.querySelector(".sb-open")).toBeNull();
      await hover();
      act(() => vi.advanceTimersByTime(300));
      // Open over the chat: the pane is over the rail, which is still there but hidden and inert.
      const rail = document.querySelector(".sb-rail")!;
      expect(rail).toHaveAttribute("aria-hidden", "true");
      expect(rail.hasAttribute("inert")).toBe(true);
      expect(document.querySelector(".sb-open")).not.toBeNull();
      expect(within(project("network-monitor")).queryByRole("button", { name: /Retry the proxy/ })).toBeNull();
      // The headers have no rail labels in them, and nothing unfolds or folds away: the layers fade instead.
      expect(document.querySelector(".sb-open .sb-bar-label, .sb-unfold, .sb-away-y, .sb-away-x")).toBeNull();
      fireEvent.pointerLeave(panel());
      expect(document.querySelector(".sb-open")).not.toBeNull();
      widthEnded();
      expect(document.querySelector(".sb-open")).toBeNull();
      expect(document.querySelector(".sb-rail")).not.toHaveAttribute("aria-hidden");
      expect(screen.getByRole("list", { name: "network-monitor" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes an open menu away at once when the pane closes, instead of shrinking it with the pane", async () => {
    vi.useFakeTimers();
    try {
      bar();
      await hover();
      act(() => vi.advanceTimersByTime(300));
      // A project's ⋯ menu.
      fireEvent.click(screen.getByRole("button", { name: /^More for network-monitor/ }));
      expect(screen.getByRole("menu", { name: "network-monitor actions" })).toBeInTheDocument();
      fireEvent.pointerLeave(panel());
      expect(panel()).toHaveClass("closing");
      expect(screen.queryByRole("menu", { name: "network-monitor actions" })).toBeNull();
      widthEnded();
      // It doesn't come back when the pane is the bar, nor when the pane opens again.
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS + 300));
      expect(screen.queryByRole("menu")).toBeNull();
      // New ▾, the same way.
      fireEvent.click(screen.getByRole("button", { name: "New" }));
      expect(screen.getByRole("menu", { name: "New" })).toBeInTheDocument();
      fireEvent.pointerLeave(panel());
      expect(screen.queryByRole("menu", { name: "New" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("swaps at once when motion is reduced: no closing pane is kept", async () => {
    vi.useFakeTimers();
    const was = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
    try {
      bar();
      await hover();
      fireEvent.pointerLeave(panel());
      expect(panel()).not.toHaveClass("expanded");
      expect(panel()).not.toHaveClass("closing");
      expect(screen.getByRole("complementary", { name: "Open chats" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Open folder…" })).toBeNull();
    } finally {
      window.matchMedia = was;
      vi.useRealTimers();
    }
  });

  it("stays open while a question about closing is asked, and shuts once it is answered and the pointer is elsewhere", async () => {
    vi.useFakeTimers();
    try {
      const { h } = bar();
      await act(async () => {});
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS));
      fireEvent.click(screen.getByRole("button", { name: "Close Network tab polish" }));
      fireEvent.pointerLeave(panel());
      expect(panel()).toHaveClass("expanded");
      fireEvent.click(within(screen.getByRole("group", { name: "Close Network tab polish" })).getByRole("button", { name: "Stop and close" }));
      expect(h.onCloseChats).toHaveBeenCalledWith(["s1"]);
      expect(panel()).not.toHaveClass("expanded");
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes on Escape", async () => {
    vi.useFakeTimers();
    try {
      bar();
      await act(async () => {});
      fireEvent.pointerEnter(panel());
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS));
      expect(panel()).toHaveClass("expanded");
      fireEvent.keyDown(document, { key: "Escape" });
      expect(panel()).not.toHaveClass("expanded");
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't open while something is dragged across it", () => {
    vi.useFakeTimers();
    try {
      bar();
      fireEvent.pointerEnter(panel(), { buttons: 1 });
      act(() => vi.advanceTimersByTime(OPEN_AFTER_MS * 2));
      expect(panel()).not.toHaveClass("expanded");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("reordering projects", () => {
  const ORDER = [LANTERN, MONITOR, IOS];
  const header = (name: string) => within(project(name)).getByRole("button", { name: new RegExp(`^${name}`) }).parentElement!;

  /** Lays the projects out by hand (jsdom has none): lantern 200 tall, then the other two 30 each. */
  function layout() {
    const heights: Record<string, number> = { lantern: 200, "network-monitor": 30, "lumiform-ios": 30 };
    let top = 0;
    for (const region of screen.getAllByRole("region")) {
      const name = region.getAttribute("aria-label")!;
      const [t, h] = [top, heights[name]];
      region.getBoundingClientRect = () => ({ top: t, bottom: t + h, height: h }) as DOMRect;
      top += h;
    }
  }

  it("lists projects in the saved order, not with the open one first, and saves a new one at the top", async () => {
    const onOrder = vi.fn();
    setup({ order: [MONITOR, LANTERN], onOrder, open: ALL_OPEN });
    await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(3));
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["lumiform-ios", "network-monitor", "lantern"]);
    await waitFor(() => expect(onOrder).toHaveBeenCalledWith([IOS, MONITOR, LANTERN]));
  });

  it("moves a project up or down from its ⋯ menu, which has no Move up at the top", async () => {
    const onOrder = vi.fn();
    setup({ order: ORDER, onOrder, open: ALL_OPEN });
    fireEvent.click(await screen.findByRole("button", { name: "More for lantern" }));
    expect(screen.getByRole("menuitem", { name: /Move up/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("menuitem", { name: /Move down/ }));
    expect(onOrder).toHaveBeenLastCalledWith([MONITOR, LANTERN, IOS]);
  });

  it("moves the focused project with ⌥⌘↑ and ⌥⌘↓", async () => {
    const onOrder = vi.fn();
    setup({ order: ORDER, onOrder, open: ALL_OPEN });
    const ios = await within(await screen.findByRole("region", { name: "lumiform-ios" })).findByRole("button", { name: /^lumiform-ios/ });
    fireEvent.keyDown(ios, { key: "ArrowUp", altKey: true, metaKey: true });
    expect(onOrder).toHaveBeenLastCalledWith([LANTERN, IOS, MONITOR]);
    fireEvent.keyDown(ios, { key: "ArrowUp", metaKey: true });
    expect(onOrder).toHaveBeenCalledTimes(1);
  });

  it("drags a project by its header to a new place, settling it there before saving, and the release isn't a click", async () => {
    const onOrder = vi.fn();
    setup({ order: ORDER, onOrder, open: ALL_OPEN });
    await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(3));
    layout();
    const row = header("network-monitor");
    fireEvent.pointerDown(row, { pointerId: 1, clientY: 210, button: 0 });
    fireEvent.pointerMove(row, { pointerId: 1, clientY: 200, buttons: 1 });
    // It lifts, and lantern (which it is now over) makes room by moving down.
    expect(project("network-monitor")).toHaveClass("lifted");
    fireEvent.pointerMove(window, { pointerId: 1, clientY: 60, buttons: 1 });
    expect(project("network-monitor").style.transform).toBe("translateY(-150px)");
    expect(project("lantern").style.transform).toBe("translateY(30px)");
    expect(project("lumiform-ios").style.transform).toBe("translateY(0px)");
    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.click(within(row).getByRole("button", { name: /^network-monitor/ }));
    expect(within(project("network-monitor")).getByRole("button", { name: /^network-monitor/ })).toHaveAttribute("aria-expanded", "true");
    expect(onOrder).not.toHaveBeenCalled();
    await waitFor(() => expect(onOrder).toHaveBeenCalledWith([MONITOR, LANTERN, IOS]));
    expect(project("network-monitor")).not.toHaveClass("lifted");
  });

  it("treats a press that barely moves as a click, and puts a dragged project back on Escape", async () => {
    const onOrder = vi.fn();
    setup({ order: ORDER, onOrder, open: ALL_OPEN });
    await waitFor(() => expect(screen.getAllByRole("region")).toHaveLength(3));
    layout();
    const row = header("network-monitor");
    fireEvent.pointerDown(row, { pointerId: 1, clientY: 210, button: 0 });
    fireEvent.pointerMove(row, { pointerId: 1, clientY: 212, buttons: 1 });
    expect(project("network-monitor")).not.toHaveClass("lifted");
    fireEvent.pointerUp(row, { pointerId: 1 });
    fireEvent.pointerDown(row, { pointerId: 1, clientY: 210, button: 0 });
    fireEvent.pointerMove(row, { pointerId: 1, clientY: 150, buttons: 1 });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(project("network-monitor")).not.toHaveClass("lifted"));
    await new Promise((r) => setTimeout(r, 200));
    expect(onOrder).not.toHaveBeenCalled();
  });
});
