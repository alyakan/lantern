import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { chat, connectedWith, makeController, NOW, renderWith } from "../test/render";
import { attachSession } from "../test/fakeSession";
import { resetSeen } from "../seen";
import { resetPins, setPinned } from "../pins";
import { HomeScreen } from "./HomeScreen";

// What Home remembers: nothing, here (it is not in the Keychain on Node).
jest.mock("../prefs", () => ({
  // Home as the Desk or the chats: the Desk, as on a phone that never chose (only a Mac that has one shows it).
  loadHomeMode: jest.fn(async () => "desk"),
  saveHomeMode: jest.fn(async () => {}),
  loadGrouping: jest.fn(async () => "recent"),
  saveGrouping: jest.fn(async () => {}),
  loadFolded: jest.fn(async () => []),
  saveFolded: jest.fn(async () => {}),
  loadSeen: jest.fn(async () => null),
  saveSeen: jest.fn(async () => {}),
}));

beforeEach(() => {
  resetSeen();
  resetPins();
  jest.spyOn(Date, "now").mockReturnValue(NOW);
});
afterEach(() => jest.restoreAllMocks());

const handlers = () => ({ onOpenChat: jest.fn(), onReview: jest.fn(), onOpenMac: jest.fn(), onCompose: jest.fn(), onNewChat: jest.fn(), onSupport: jest.fn() });

describe("a chat's row on Home", () => {
  it("labels Codex chats and preserves a named provider", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [chat({ slot: "c", title: "Code review", provider: "Codex" }), chat({ slot: "g", title: "Local chat", provider: "my endpoint" })] });
    expect(screen.getByText(/^lantern · Codex · /)).toBeTruthy();
    expect(screen.getByText(/^lantern · my endpoint · /)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Code review, Codex, lantern" })).toBeTruthy();
  });
  it("shows what a working chat is doing under its title", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [chat({ slot: "w", title: "Build", status: "working", preview: "running tests" })] });
    expect(screen.getByText("lantern · running tests")).toBeTruthy();
  });

  it("shows when a finished chat was done, and says the Mac's line to a screen reader", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [chat({ title: "Storage audit", preview: "Want me to open a PR?" })] });
    expect(screen.getByText(/^lantern · done /)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Storage audit, Claude, lantern, Want me to open a PR?" })).toBeTruthy();
  });

  it("is as it was for a Mac that sends no line", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [chat({ title: "Storage audit" })] });
    expect(screen.getByRole("button", { name: "Storage audit, Claude, lantern" })).toBeTruthy();
  });

  it("says how long a working chat has been at it", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [chat({ title: "Build", status: "working", active_at: NOW - 7 * 60_000, preview: "Bash npm test" })] });
    // In the fewest letters, in cyan, as the board has it; said in full.
    expect(screen.getByLabelText("Working, 7 min")).toBeTruthy();
    expect(screen.getByText("7m")).toBeTruthy();
    expect(screen.getByText("lantern · Bash npm test")).toBeTruthy();
  });

  it("marks a pinned chat with a pin, not an emoji, says so, and sets it first under its own label", async () => {
    setPinned("p", true);
    await renderWith(<HomeScreen {...handlers()} />, { chats: [chat({ slot: "q", title: "Other", active_at: NOW - 1000 }), chat({ slot: "p", title: "Pinned one", active_at: 5 })] });
    expect(screen.getByRole("button", { name: /^Pinned one.*, pinned$/ })).toBeTruthy();
    expect(screen.queryByText(/📌/)).toBeNull();
    expect(screen.getByText("Pinned")).toBeTruthy();
    const names = screen.getAllByRole("button").map((b) => b.props.accessibilityLabel as string).filter((l) => /Pinned one|Other/.test(l));
    expect(names[0]).toContain("Pinned one");
  });
});

describe("the labelled stretches of the list", () => {
  it("are Working (what waits on you among it) and Earlier, as the Chats board has them", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [chat({ slot: "n", title: "Asks", status: "needs_you" }), chat({ slot: "i", title: "Idle", active_at: 5 })] });
    expect(within(screen.getByTestId("section-working")).getByRole("button", { name: /^Asks/ })).toBeTruthy();
    expect(screen.getByText("Earlier")).toBeTruthy();
  });

  it("are titled even when every chat is in one", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [chat({ slot: "a", title: "One" }), chat({ slot: "b", title: "Two", active_at: 5 })] });
    expect(screen.getByText("Earlier")).toBeTruthy();
  });
});

describe("searching the chats", () => {
  const many = () => [chat({ slot: "a", title: "Storage audit" }), chat({ slot: "b", title: "Network tab filters", project: "network-monitor", active_at: 5 }), chat({ slot: "c", title: "Release 0.1.71", active_at: 4, preview: "Tagged and drafted" }), chat({ slot: "d", title: "Mobile gateway", active_at: 3 })];

  it("has no search circle while a few chats are all in view", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: many().slice(0, 3) });
    expect(screen.queryByRole("button", { name: "Search chats" })).toBeNull();
  });

  it("narrows the list by what is typed (title, project or preview) and steps the rest of Home aside", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: many() });
    await fireEvent.press(screen.getByRole("button", { name: "Search chats" }));
    await fireEvent.changeText(screen.getByLabelText("Search chats"), "monitor");
    expect(screen.getByText("Network tab filters")).toBeTruthy();
    expect(screen.queryByText("Storage audit")).toBeNull();
    expect(screen.getByText("Results")).toBeTruthy();
    expect(screen.queryByText("Nothing")).toBeNull();
    expect(screen.getByText("1 chat")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Search chats"), "tagged");
    expect(screen.getByText("Release 0.1.71")).toBeTruthy();
  });

  it("says when nothing answers, and gives the list back when the search is cancelled", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: many() });
    await fireEvent.press(screen.getByRole("button", { name: "Search chats" }));
    await fireEvent.changeText(screen.getByLabelText("Search chats"), "zebra");
    expect(screen.getByText("No chat says that")).toBeTruthy();
    expect(screen.getByText("No match")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel search" }));
    expect(screen.queryByText("No chat says that")).toBeNull();
    expect(screen.getByText("Storage audit")).toBeTruthy();
    expect(screen.getByText("Nothing")).toBeTruthy();
  });

  it("opens the chat that was found", async () => {
    const h = handlers();
    await renderWith(<HomeScreen {...h} />, { chats: many() });
    await fireEvent.press(screen.getByRole("button", { name: "Search chats" }));
    await fireEvent.changeText(screen.getByLabelText("Search chats"), "gateway");
    await fireEvent.press(screen.getByRole("button", { name: /Mobile gateway/ }));
    expect(h.onOpenChat).toHaveBeenCalledWith("d");
  });
});

describe("the empty list", () => {
  it("is a quiet picture with the same words as before", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [] });
    expect(screen.getByText("Quiet in here")).toBeTruthy();
    expect(screen.getByText(/No chats are open on your Mac/)).toBeTruthy();
  });
});

describe("a team on Home", () => {
  const team = () => [
    chat({ slot: "lead", title: "Number gate", workflow: "team", status: "working" }),
    chat({ slot: "w1", title: "reviewer-submit-gate", lead: "lead", role: "Reviewer", preview: "RESULT: issues 3", active_at: NOW - 5000 }),
    chat({ slot: "w2", title: "builder-limits-ui", lead: "lead", role: "Builder", status: "needs_you" }),
  ];

  it("is the Lead's row, with its agents folded to a line that unfolds them, each opening its chat", async () => {
    const h = handlers();
    await renderWith(<HomeScreen {...h} />, { chats: team() });
    expect(screen.getByRole("button", { name: /^Team: Number gate, Claude, lantern, needs you/ })).toBeTruthy();
    expect(screen.queryByText("submit-gate")).toBeNull();
    const fold = screen.getByRole("button", { name: "Number gate's agents: 2 agents · 1 needs you" });
    await fireEvent.press(fold);
    expect(screen.getByText("submit-gate")).toBeTruthy();
    expect(screen.getByText(/^Reviewer · /)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: /^limits-ui, Builder/ }));
    expect(h.onOpenChat).toHaveBeenCalledWith("w2");
    await fireEvent.press(fold);
    expect(screen.queryByText("submit-gate")).toBeNull();
  });

  it("opens by itself on a search that finds one of its agents", async () => {
    await renderWith(<HomeScreen {...handlers()} />, { chats: [...team(), chat({ slot: "x", title: "Other", active_at: 5 }), chat({ slot: "y", title: "Another", active_at: 4 }), chat({ slot: "z", title: "Third", active_at: 3 })] });
    await fireEvent.press(screen.getByRole("button", { name: "Search chats" }));
    await fireEvent.changeText(screen.getByLabelText("Search chats"), "issues");
    expect(screen.getByText("submit-gate")).toBeTruthy();
    expect(screen.queryByText("Other")).toBeNull();
  });
});

describe("closing a team's agent from Home", () => {
  it("is held down under its Lead, says what it throws away, and closes with exactly that agreed", async () => {
    const { controller } = makeController();
    const check = { agents: [{ slot: "w1", uncommitted: 0, unmerged_commits: 1, worktree: true }] };
    const { lastOf } = attachSession(controller, { close_check: check }, ["controls", "close", "teamclose"]);
    const chats = [chat({ slot: "lead", title: "Number gate", workflow: "team" }), chat({ slot: "w1", title: "builder-submit-gate", lead: "lead", role: "Builder", status: "working" })];
    await renderWith(<HomeScreen {...handlers()} />, { chats, connection: connectedWith(["controls", "close", "teamclose"]) }, controller);
    await fireEvent.press(screen.getByRole("button", { name: /^Number gate's agents/ }));
    await fireEvent(screen.getByRole("button", { name: /^submit-gate, Builder/ }), "longPress");
    expect(screen.queryByText("Pin to the top")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Close agent…" }));
    await waitFor(() => expect(screen.getByText("It has 1 commit that isn't merged. Closing it throws that away for good.")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Discard work and close" }));
    await waitFor(() => expect(lastOf("close")).toEqual({ op: "close", slot: "w1", agreed: { w1: { uncommitted: 0, unmerged_commits: 1 } } }));
  });
});
