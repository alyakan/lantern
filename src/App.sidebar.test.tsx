import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";

// These render the whole app against the mock backend, which a loaded CI runner can take longer than
// vitest's default 5 s to do.
vi.setConfig({ testTimeout: 60_000 });
// Their finds and waits take as long on such a runner: the default 1 s is for a component, not the whole app.
configure({ asyncUtilTimeout: 20_000 });

// The editor isn't needed here, and doesn't load in jsdom.
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));

const FOLDER = "/Users/you/projects/acme-api";
const OTHER = "/Users/you/projects/web-dashboard";

type Call = [string, Record<string, unknown> | undefined];

/** Opens the app on a project with an empty chat, recording every command it sends to the backend. */
async function launch(): Promise<Call[]> {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend();
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: Call[] = [];
  const answer = internals.invoke;
  internals.invoke = (cmd, args, options) => {
    calls.push([cmd, args]);
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByRole("button", { name: /^Permissions: / });
  return calls;
}

const project = (name: string) => screen.findByRole("region", { name });
/** A sidebar row by its chat's title: the tooltip has it on its first line, and what the chat is doing after it. */
const titled = (title: string | RegExp) => (_: string, el: Element | null) => {
  const first = el?.getAttribute("title")?.split("\n")[0] ?? "";
  return typeof title === "string" ? first === title : title.test(first);
};

const calledWith = (calls: Call[], cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  window.history.replaceState({}, "", "/");
});

describe("the sidebar in the app", () => {
  const history = () => screen.findByRole("dialog", { name: "Chat history" });

  it("lists only the projects with a chat open, and reads no past chats until History is opened", async () => {
    const calls = await launch();
    const acme = await project("acme-api");
    expect(within(acme).getByRole("button", { name: /^acme-api/ })).toHaveAttribute("aria-expanded", "true");
    // The empty chat on screen is there, as the open chat.
    expect(within(acme).getByTitle(titled("New chat"))).toHaveAttribute("aria-current", "true");
    // The other recent folders and every past chat are in History, not in the pane.
    expect(screen.queryByRole("region", { name: "web-dashboard · projects" })).toBeNull();
    expect(screen.queryByText(/Show all/)).toBeNull();
    await new Promise((r) => setTimeout(r, 300));
    expect(calledWith(calls, "list_sessions")).toEqual([]);
  });

  it("has a History button under New that opens the past chats of every project, grouped by project, and toggles it", async () => {
    const calls = await launch();
    await project("acme-api");
    const button = screen.getByRole("button", { name: "Search" });
    expect(button).toHaveAttribute("title", "Search your past chats (⌘K)");
    fireEvent.click(button);
    const dialog = await history();
    expect(await within(dialog).findByText("Fix the login redirect after OAuth callback")).toBeInTheDocument();
    const names = within(dialog).getAllByRole("region").map((r) => r.getAttribute("aria-label"));
    expect(names).toContain("acme-api");
    expect(names).toContain("web-dashboard · projects");
    await waitFor(() => expect(new Set(calledWith(calls, "list_sessions").map((a) => a?.folder)).has(OTHER)).toBe(true));
    // A press on the button again closes it, and Escape does. The button is looked up each time: the sidebar can draw it
    // again while the app settles, and a press on the one that was replaced does nothing.
    const toggle = () => screen.getByRole("button", { name: "Search" });
    fireEvent.mouseDown(toggle());
    fireEvent.click(toggle());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull());
    fireEvent.click(toggle());
    await history();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull());
  });

  it("leaves an agent's conversation out of the past chats, though it is in the project's folder", async () => {
    // Agents that share the folder run their sessions in it, so Claude Code files them with the project's own.
    localStorage.setItem("session.agentIds", JSON.stringify(["3f1c2a", "c0ffee"]));
    await launch();
    await project("acme-api");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const acme = within(await history());
    expect(await acme.findByText("Add retries with backoff to fetchJson")).toBeInTheDocument();
    expect(acme.queryByText("Fix the login redirect after OAuth callback")).toBeNull();
    expect(acme.queryByText("Refactor the settings screen into smaller components")).toBeNull();
  });

  it("resumes a past chat of another project from History, in that project", async () => {
    const calls = await launch();
    await project("acme-api");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await within(await history()).findByText("Chart tooltips clip at the edge"));
    await waitFor(() => expect(calledWith(calls, "open_session").length).toBe(1));
    expect(calledWith(calls, "open_session")[0]).toMatchObject({ folder: OTHER, sessionId: "d4a501" });
    expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull();
    // It is open now, in its project, and on screen: the pane lists that project too.
    const open = await project("web-dashboard");
    await waitFor(() => expect(open.querySelector('[aria-current="true"]')).not.toBeNull());
  });

  it("starts a chat in a project with nothing open from its header in History", async () => {
    const calls = await launch();
    await project("acme-api");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await within(await history()).findByRole("button", { name: "New chat in web-dashboard · projects" }));
    await waitFor(() => expect(calledWith(calls, "start_session").pop()).toMatchObject({ folder: OTHER }));
    expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull();
    expect(await within(await project("web-dashboard")).findByTitle(titled("New chat"))).toHaveAttribute("aria-current", "true");
  });

  it("has New ▾ in place of the title bar's New chat, and the title bar lost its History clock", async () => {
    await launch();
    await project("acme-api");
    const bar = screen.getByRole("banner");
    expect(within(bar).queryByRole("button", { name: "New chat" })).toBeNull();
    expect(within(bar).queryByRole("button", { name: "Start a team" })).toBeNull();
    expect(within(bar).queryByRole("button", { name: "Chat history" })).toBeNull();
    // The folder and branch stay.
    expect(bar).toHaveTextContent("acme-api");
    expect(await within(bar).findByText("main")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    // Thread starts one of the chat on screen.
    await waitFor(() => expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Chat⌘N", "Thread⇧⌘N", "Review a PR…"]));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Thread/ }));
    expect(await screen.findByRole("dialog", { name: "New thread" })).toBeInTheDocument();
  });

  it("has What needs you, Insights, Storage and Settings while it shows, and hands them to the title bar when it hides", async () => {
    await launch();
    await project("acme-api");
    const names = [/^What needs you/, /^Insights/, /^Storage/, /^Settings/];
    const side = () => within(screen.getByRole("complementary", { name: "Projects" }));
    const bar = () => within(screen.getByRole("banner"));
    for (const name of names) {
      expect(side().getByRole("button", { name })).toBeInTheDocument();
      expect(bar().queryByRole("button", { name })).toBeNull();
    }
    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull());
    for (const name of names) expect(bar().getByRole("button", { name })).toBeInTheDocument();
  });

  it("opens History for every project on ⌘K, and closes it on ⌘K again, with or without a project open", async () => {
    await launch();
    await project("acme-api");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const dialog = await history();
    expect(await within(dialog).findByText("Fix the login redirect after OAuth callback")).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: "Project" })).toHaveValue("");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat history" })).toBeNull());
  });

  it("hides completely with ⌃⌘S, leaving only the Show sidebar button, and brings it back the same way; it is remembered", async () => {
    await launch();
    await project("acme-api");
    expect(screen.queryByRole("button", { name: /^Show sidebar/ })).toBeNull();
    fireEvent.keyDown(window, { key: "s", metaKey: true, ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull());
    expect(screen.queryByRole("region", { name: "acme-api" })).toBeNull();
    expect(localStorage.getItem("sidebar.collapsed")).toBe("true");
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeInTheDocument();
    // A second press within a moment is the same keystroke arriving twice (webview and menu), so it waits.
    await new Promise((r) => setTimeout(r, 200));
    fireEvent.keyDown(window, { key: "s", metaKey: true, ctrlKey: true });
    expect(await screen.findByRole("region", { name: "acme-api" })).toBeInTheDocument();
    expect(localStorage.getItem("sidebar.collapsed")).toBe("false");
    expect(screen.queryByRole("button", { name: /^Show sidebar/ })).toBeNull();
  });

  it("has one button for it, at the window's corner, that hides and shows it, and the menu names what ⌃⌘S does", async () => {
    const calls = await launch();
    await project("acme-api");
    const toggle = screen.getByRole("button", { name: "Hide sidebar" });
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull());
    // The same button, where it was.
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBe(toggle);
    fireEvent.click(toggle);
    expect(await project("acme-api")).toBeInTheDocument();
    expect(toggle).toHaveAccessibleName("Hide sidebar");
    expect(calledWith(calls, "sidebar_menu")).toEqual([{ hidden: false }, { hidden: true }, { hidden: false }]);
  });

  it("leaves nothing behind when hidden: no rail, no reserved width", async () => {
    await launch();
    await project("acme-api");
    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    await waitFor(() => expect(document.querySelector(".sidebar")).toBeNull());
    expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull();
    expect(document.querySelector(".sb-rail")).toBeNull();
  });

  it("has no Collapse sidebar anywhere", async () => {
    await launch();
    await project("acme-api");
    expect(screen.queryByRole("button", { name: /Collapse sidebar|Expand sidebar/ })).toBeNull();
  });

  it("shows the card to someone who had the minimized rail, and forgets that setting", async () => {
    localStorage.setItem("sidebar.compact", "true");
    await launch();
    expect(await project("acme-api")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toBeInTheDocument();
    expect(localStorage.getItem("sidebar.compact")).toBeNull();
    expect(localStorage.getItem("sidebar.collapsed")).not.toBe("true");
  });

  it("keeps it hidden for someone who had hidden it, rail or not", async () => {
    localStorage.setItem("sidebar.collapsed", "true");
    localStorage.setItem("sidebar.compact", "true");
    await launch();
    await screen.findByRole("button", { name: "Show sidebar" });
    expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull();
    expect(localStorage.getItem("sidebar.compact")).toBeNull();
  });

  it("marks the window as full screen, where there are no traffic lights to make room for", async () => {
    const { installMockBackend } = await import("./dev/mockBackend");
    installMockBackend();
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const answer = internals.invoke;
    internals.invoke = (cmd, args, options) => (cmd === "plugin:window|is_fullscreen" ? Promise.resolve(true) : answer(cmd, args, options));
    const { default: App } = await import("./App");
    render(<App />);
    await waitFor(() => expect(document.querySelector(".app")).toHaveClass("fullscreen"));
  });

  it("starts hidden when it was left minimized (the old rail), and reads no past chats at all until History is opened", async () => {
    localStorage.setItem("sidebar.collapsed", "true");
    const calls = await launch();
    const show = await screen.findByRole("button", { name: "Show sidebar" });
    expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull();
    expect(calledWith(calls, "list_sessions")).toEqual([]);
    fireEvent.click(show);
    await project("acme-api");
    await new Promise((r) => setTimeout(r, 300));
    expect(calledWith(calls, "list_sessions")).toEqual([]);
  });

  it("keeps the sidebar's width apart, so showing it again restores it", async () => {
    localStorage.setItem("sidebar.width", "300");
    localStorage.setItem("sidebar.collapsed", "true");
    await launch();
    fireEvent.click(await screen.findByRole("button", { name: "Show sidebar" }));
    await project("acme-api");
    expect(screen.getByRole("complementary", { name: "Projects" })).toHaveStyle({ width: "300px" });
  });

  it("remembers the width it was dragged to", async () => {
    localStorage.setItem("sidebar.width", "300");
    await launch();
    await project("acme-api");
    expect(screen.getByRole("complementary", { name: "Projects" })).toHaveStyle({ width: "300px" });
  });

  it("removes a project from the recents from its ⋯ menu, which only hides it", async () => {
    await launch();
    const acme = await project("acme-api");
    fireEvent.click(within(acme).getByRole("button", { name: "More for acme-api" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove from recents" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("sidebar.hidden") ?? "[]")).toEqual([FOLDER]));
    // It has a chat open, so it stays listed.
    expect(await project("acme-api")).toBeInTheDocument();
  });
});

describe("the hidden sidebar", () => {
  const edge = () => document.querySelector(".sidebar-edge") as HTMLElement;
  // Whole-app tests run in real time: the pointer rests on the edge for the peek's delay.
  const rest = () => new Promise((r) => setTimeout(r, 320));

  beforeEach(() => localStorage.setItem("sidebar.collapsed", "true"));

  it("slides the sidebar in over the chat when the pointer rests on the left edge, and away when it leaves", async () => {
    await launch();
    await screen.findByRole("button", { name: "Show sidebar" });
    fireEvent.pointerEnter(edge());
    expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull();
    await rest();
    const peeked = await screen.findByRole("complementary", { name: "Projects" });
    expect(peeked).toHaveClass("peek");
    // It is over the chat: the app's own layout still has the whole width (hidden is still saved).
    expect(localStorage.getItem("sidebar.collapsed")).toBe("true");
    // Moving from the card up to the button keeps it, as the button belongs to it.
    fireEvent.pointerLeave(peeked.parentElement!, { relatedTarget: screen.getByRole("button", { name: "Keep sidebar open" }) });
    expect(screen.getByRole("complementary", { name: "Projects" })).toBeInTheDocument();
    fireEvent.pointerLeave(peeked.parentElement!);
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull());
  });

  // React works a pointerenter out from the pointerout of what the pointer left, and misses it when that element was redrawn or
  // removed under the pointer (a chat that is streaming, an editor that loads). The real app then never peeked; a pointer that
  // moves on the edge must open it with no enter at all.
  it("opens for a pointer that moves on the edge even when no enter was seen", async () => {
    await launch();
    await screen.findByRole("button", { name: "Show sidebar" });
    fireEvent.pointerMove(edge());
    fireEvent.pointerMove(edge());
    expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull();
    await rest();
    expect(await screen.findByRole("complementary", { name: "Projects" })).toHaveClass("peek");
  });

  it("does not open for a pointer that only crosses the edge", async () => {
    await launch();
    await screen.findByRole("button", { name: "Show sidebar" });
    fireEvent.pointerEnter(edge());
    fireEvent.pointerLeave(edge());
    await rest();
    expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull();
  });

  it("closes on Escape", async () => {
    await launch();
    await screen.findByRole("button", { name: "Show sidebar" });
    fireEvent.pointerEnter(edge());
    await rest();
    await screen.findByRole("complementary", { name: "Projects" });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull());
  });

  it("goes to a chat picked in it, and puts itself away", async () => {
    await launch();
    await screen.findByRole("button", { name: "Show sidebar" });
    fireEvent.pointerEnter(edge());
    await rest();
    const acme = await project("acme-api");
    fireEvent.click(within(acme).getByRole("button", { name: /^New chat, Claude, acme-api/ }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Projects" })).toBeNull());
    // Still hidden: picking is not pinning.
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBeInTheDocument();
    expect(localStorage.getItem("sidebar.collapsed")).toBe("true");
  });

  it("is kept open by the same button: a normal sidebar again", async () => {
    await launch();
    await screen.findByRole("button", { name: "Show sidebar" });
    fireEvent.pointerEnter(edge());
    await rest();
    fireEvent.click(screen.getByRole("button", { name: "Keep sidebar open" }));
    const shown = await screen.findByRole("complementary", { name: "Projects" });
    expect(shown).not.toHaveClass("peek");
    expect(localStorage.getItem("sidebar.collapsed")).toBe("false");
    expect(screen.queryByRole("button", { name: "Show sidebar" })).toBeNull();
  });

  it("badges the title bar's button with what needs you", async () => {
    localStorage.setItem("sidebar.collapsed", "false");
    await launch();
    await project("acme-api");
    expect(screen.queryByRole("button", { name: /^Show sidebar/ })).toBeNull();
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "ask me first" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Where should retries live?");
    // Waiting in the sidebar's list too, so hide it and the count moves to the button.
    fireEvent.keyDown(window, { key: "s", metaKey: true, ctrlKey: true });
    const show = await screen.findByRole("button", { name: "Show sidebar, 1 chat needs you" });
    expect(show).toHaveTextContent("1");
    fireEvent.click(show);
    expect(await project("acme-api")).toBeInTheDocument();
  });
});

describe("a chat with threads in the sidebar", () => {
  const WORKTREE = "/Users/you/Library/Application Support/lantern/worktrees/acme-api/login-form-w1";
  const pair = [
    { sessionId: "aaaa11", folder: WORKTREE, title: "Login form", draft: "", active: false, orchestra: { role: "worker", name: "Login form", parentSession: "bbbb22", branch: "lantern/login-form", base: "main", isolation: "worktree" } },
    { sessionId: "bbbb22", folder: FOLDER, title: "Build the login flow", draft: "", active: true, orchestra: { role: "main" } },
  ];

  it("folds the thread under its chat and nowhere else; a click opens either as a chat, and the thread links back", async () => {
    localStorage.setItem("session.openChats", JSON.stringify(pair));
    await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Restore( all)?$/ }));
    const acme = await project("acme-api");
    const row = await within(acme).findByRole("button", { name: /^Retry transient fetch errors/ });
    // Folded: only a mark on the chat's row says it has a thread, until they are shown.
    expect(within(acme).queryByRole("list", { name: /^Threads in / })).toBeNull();
    fireEvent.click(within(acme).getByRole("button", { name: /^Show the threads of / }));
    const threads = within(acme).getByRole("list", { name: /^Threads in / });
    expect(within(threads).getAllByRole("button", { name: /, acme-api,/ }).map((b) => b.getAttribute("title")?.split("\n")[0])).toEqual(["Login form"]);
    // The thread is under its chat only: one row in the whole sidebar, and its worktree isn't a project.
    expect(within(screen.getByRole("complementary", { name: "Projects" })).getAllByTitle(titled("Login form"))).toHaveLength(1);
    expect(screen.queryByRole("region", { name: /login-form/ })).toBeNull();

    fireEvent.click(row);
    expect(await screen.findByRole("button", { name: /^Threads, .*1 thread/ })).toBeInTheDocument();
    fireEvent.click(within(threads).getByRole("button", { name: /^Login form, Claude, acme-api/ }));
    await waitFor(() => expect(within(threads).getByRole("button", { name: /^Login form, Claude, acme-api/ })).toHaveAttribute("aria-current", "true"));
    const back = await screen.findByRole("button", { name: "Back to Retry transient fetch errors" });
    expect(screen.queryByRole("button", { name: /^Threads,/ })).toBeNull();
    fireEvent.click(back);
    await waitFor(() => expect(row).toHaveAttribute("aria-current", "true"));
  });
});

const close = async (more: HTMLElement) => {
  fireEvent.click(more);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Close chat" }));
};

describe("closing chats from the sidebar", () => {
  const WORKTREE = "/Users/you/Library/Application Support/lantern/worktrees/acme-api/login-form-w1";
  const team = [
    { sessionId: "aaaa11", folder: WORKTREE, title: "Login form", draft: "", active: false, orchestra: { role: "worker", name: "Login form", parentSession: "bbbb22", branch: "lantern/login-form", base: "main", isolation: "worktree" } },
    { sessionId: "bbbb22", folder: FOLDER, title: "Build the login flow", draft: "", active: true, orchestra: { role: "main" } },
  ];

  it("closes the chat on screen from its ⋯: nothing is left open, so the pane says so", async () => {
    const calls = await launch();
    const acme = await project("acme-api");
    await close(within(acme).getByRole("button", { name: "More for New chat" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "acme-api" })).toBeNull());
    expect(calledWith(calls, "close_session").length).toBeGreaterThan(0);
    expect(await screen.findByText("Nothing open. Start a chat with New, or find an old one with Search.")).toBeInTheDocument();
  });

  it("asks \"Stop and close?\" before closing a chat that waits on an answer, and stops it on yes", async () => {
    const calls = await launch();
    await project("acme-api");
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "ask me first" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Where should retries live?");
    const before = calledWith(calls, "close_session").length;
    await close(await screen.findByRole("button", { name: /^More for ask me first/ }));
    const ask = await screen.findByRole("group", { name: /^Close ask me first/ });
    expect(ask).toHaveTextContent("Stop and close?");
    expect(calledWith(calls, "close_session").length).toBe(before);
    fireEvent.click(within(ask).getByRole("button", { name: "Stop and close" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "acme-api" })).toBeNull());
    expect(calledWith(calls, "close_session").length).toBeGreaterThan(before);
  });

  it("asks \"Close the chat and its 1 thread?\" with what would be lost, closes the thread the checked way, then the chat", async () => {
    localStorage.setItem("session.openChats", JSON.stringify(team));
    const calls = await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Restore( all)?$/ }));
    const acme = await project("acme-api");
    const lead = await within(acme).findByRole("button", { name: /^Retry transient fetch errors/ });
    await close(lead.parentElement!.querySelector<HTMLElement>(".sb-more")!);
    const ask = await screen.findByRole("group", { name: /^Close / });
    expect(ask).toHaveTextContent("Close the chat and its 1 thread?");
    expect(ask).toHaveTextContent("2 uncommitted files and 1 commit that isn't merged would be lost.");
    expect(calledWith(calls, "orchestra_close_worker")).toEqual([]);
    fireEvent.click(within(ask).getByRole("button", { name: "Close chat and threads" }));
    await waitFor(() => expect(calledWith(calls, "orchestra_close_worker")).toEqual([{ worker: expect.any(String), agreed: { uncommitted: 2, unmerged_commits: 1 }, thread: null }]));
    await waitFor(() => expect(screen.queryByRole("region", { name: "acme-api" })).toBeNull());
  });

  it("closes a thread for a phone by the lasting id the backend checked, not by its short id alone", async () => {
    localStorage.setItem("session.openChats", JSON.stringify(team));
    const calls = await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Restore( all)?$/ }));
    await waitFor(() => expect(calledWith(calls, "orchestra_adopt_asleep")).toHaveLength(1));
    const slot = String(calledWith(calls, "orchestra_adopt_asleep")[0]?.slot);
    const agreed = { [slot]: { uncommitted: 0, unmerged_commits: 0 } };
    await (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("remote-close-chat", { slot, agreed, threads: { [slot]: "uuid" } });
    await waitFor(() => expect(calledWith(calls, "orchestra_close_worker")).toEqual([{ worker: slot, agreed: agreed[slot], thread: "uuid" }]));
  });
});
