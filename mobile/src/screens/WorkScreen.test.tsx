import { Linking, StyleSheet } from "react-native";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import type { RemoteWork } from "../protocol/generated/RemoteWork";
import type { RemoteWorkItem } from "../protocol/generated/RemoteWorkItem";
import { attachSession } from "../test/fakeSession";
import { chat, connectedWith, makeController, NOW, renderWith } from "../test/render";
import { PhoneTabs } from "./PhoneTabs";
import { resetWorkBadge, setWorkBadge } from "../workBadge";
import { resetKnown } from "../prefsKnown";
import { WorkScreen } from "./WorkScreen";

let mockTab: "chats" | "work" | "insights" = "work";
jest.mock("../prefs", () => ({
  ...jest.requireActual("../prefs"),
  loadTab: jest.fn(async () => mockTab),
  saveTab: jest.fn(async (t: "chats" | "work" | "insights") => {
    mockTab = t;
  }),
  loadGrouping: jest.fn(async () => "recent"),
  saveGrouping: jest.fn(async () => {}),
  loadFolded: jest.fn(async () => []),
  saveFolded: jest.fn(async () => {}),
  loadSeen: jest.fn(async () => ({})),
  saveSeen: jest.fn(async () => {}),
}));
jest.mock("../deskLog", () => ({ loadDeskLog: jest.fn(async () => []), saveDeskLog: jest.fn(async () => {}), forgetDeskLog: jest.fn(async () => {}) }));

beforeEach(() => {
  mockTab = "work";
  resetWorkBadge();
  resetKnown();
});

const item = (key: string, over: Partial<RemoteWorkItem> = {}): RemoteWorkItem => ({ key, repo: "lantern", title: `Work ${key}`, stage: "checks", tone: "wait", word: "Checks running", meta: "lantern · b", at: null, number: null, feature: null, issue: null, url: null, sig: "s", step_only: false, fold: null, next: null, issue_url: null, branch: null, stack: null, chat: null, ...over });
const step = (what = "Fix failing checks on", over: Partial<NonNullable<RemoteWorkItem["next"]>> = {}) => ({ what, yours: false, button: "Do it", warn: false, ...over });

const work: RemoteWork = {
  issues: true,
  looked: true,
  blind: [],
  items: [
    item("pr7", { number: 7, title: "Retry fetchJson", tone: "bad", word: "Checks failing", feature: "Reliability", issue: "ENG-1", meta: "ENG-1 Retry on 429 · Reliability · lantern", url: "https://github.com/aly/lantern/pull/7", sig: "checks:fail", next: step() }),
    item("pr8", { number: 8, title: "Cache settings", tone: "you", stage: "merge", word: "Ready to merge", feature: "Reliability", issue: "ENG-2", next: step("Merge", { yours: true, button: "Merge…" }) }),
    item("eng5", { title: "ENG-5 Rate limit", tone: "todo", stage: "issue", word: "Todo", feature: "Dashboard", issue: "ENG-5", repo: "web", url: "https://linear.app/a/issue/ENG-5", next: step("Start", { button: "Start" }) }),
    item("pr9", { number: 9, title: "Old merged", tone: "done", stage: "release", word: "Released", repo: "web", meta: "web · merged {ago}", at: NOW - 2 * 3_600_000 }),
  ],
};

async function open(answers: Record<string, unknown> = {}, features = ["desk", "work"], onOpenChat = jest.fn()) {
  const { controller } = makeController();
  const session = attachSession(controller, { work, ...answers }, features);
  await renderWith(<PhoneTabs onOpenChat={onOpenChat} onReview={jest.fn()} onOpenMac={jest.fn()} onCompose={jest.fn()} onNewChat={jest.fn()} onSupport={jest.fn()} onComposeNew={jest.fn()} />, { connection: connectedWith(features), chats: [chat({ slot: "a" })] }, controller);
  await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
  return { session, controller };
}

describe("Your work on a tablet, beside its column", () => {
  /** The page beside a tablet's column, on the feature picked there (null: none yet). */
  async function besidePage(feature: string | null = null) {
    const { controller } = makeController();
    const session = attachSession(controller, { work }, ["desk", "work"]);
    await renderWith(<WorkScreen beside={{ feature }} wide onOpenChat={jest.fn()} />, { connection: connectedWith(["desk", "work"]), chats: [chat({ slot: "a" })] }, controller);
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    return { session };
  }

  it("opens on the feature that needs you, its name the page's title, with no cards, no way back and no capsule bar", async () => {
    await besidePage();
    expect(screen.getByRole("header", { name: "Reliability" })).toBeTruthy();
    // The column lists the features: the page has no cards of its own, and nothing to go back to.
    expect(screen.queryByRole("button", { name: /^Dashboard, / })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to Work" })).toBeNull();
    expect(screen.queryByTestId("work-bar")).toBeNull();
    expect(screen.queryByTestId("work-page-bar")).toBeNull();
    // Its tabs and rows are there, with its own numbers: not a count across every feature on one feature's page.
    expect(screen.getByRole("tab", { name: "Needs you, 2" })).toBeTruthy();
    expect(screen.queryByText("2 things need you.")).toBeNull();
    // Every step to take, across the features, is one link beside its count.
    await fireEvent.press(screen.getByRole("button", { name: "Review all 3 steps" }));
    expect(screen.getByLabelText("All next steps")).toBeTruthy();
  });

  it("shows the feature picked in the column", async () => {
    await besidePage("Dashboard");
    expect(screen.getByRole("header", { name: "Dashboard" })).toBeTruthy();
    expect(screen.queryByRole("header", { name: "Reliability" })).toBeNull();
  });

  it("has Refresh as a round button, not a word, and it asks the Mac to look again", async () => {
    const { session } = await besidePage();
    const header = within(screen.getByTestId("work-header"));
    expect(screen.queryByText("Refresh")).toBeNull();
    await fireEvent.press(header.getByRole("button", { name: "Refresh" }));
    expect(session.lastOf("work_refresh")).toEqual({ op: "work_refresh" });
  });

  it("searches every feature from its header, and puts the page back", async () => {
    await besidePage();
    await fireEvent.press(within(screen.getByTestId("work-header")).getByRole("button", { name: "Search your work" }));
    await fireEvent.changeText(screen.getByLabelText("Search"), "ENG-5");
    // What is typed is counted, and the page is just what says it, from any feature (ENG-5 is in Dashboard).
    expect(screen.getByText("1 item")).toBeTruthy();
    expect(screen.getByRole("button", { name: /ENG-5 Rate limit/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Retry fetchJson/ })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel search" }));
    expect(screen.queryByLabelText("Search")).toBeNull();
    expect(screen.getByRole("header", { name: "Reliability" })).toBeTruthy();
  });
});

describe("Your work on the phone", () => {
  it("is a tab beside the chats for a Mac that has it, with how many steps wait until it is looked at", async () => {
    mockTab = "chats";
    await open();
    await waitFor(() => expect(screen.getByRole("tab", { name: "Work, 3 waiting" })).toBeTruthy());
    await fireEvent.press(screen.getByRole("tab", { name: "Work, 3 waiting" }));
    expect(screen.getByRole("tab", { name: "Work" }).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByLabelText("Your work")).toBeTruthy();
    // Seen: going back to the chats, it doesn't count them again.
    await fireEvent.press(screen.getByRole("tab", { name: "Chats" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Work" })).toBeTruthy());
  });

  it("counts every step waiting, looked at or not, when the phone is set to Always, and none when set to Never", async () => {
    setWorkBadge("always");
    await open();
    await waitFor(() => expect(screen.getByRole("tab", { name: "Work, 3 waiting" }).props.accessibilityState).toMatchObject({ selected: true }));
    await act(async () => setWorkBadge("never"));
    expect(screen.getByRole("tab", { name: "Work" })).toBeTruthy();
  });

  it("is its own headline, with no bar over the list", async () => {
    await open();
    expect(screen.getByRole("header", { name: "Work" })).toBeTruthy();
    expect(screen.queryByTestId("work-bar")).toBeNull();
    // The list starts below the clock rather than below a bar.
    const start = StyleSheet.flatten(screen.getByLabelText("Your work").props.contentContainerStyle).paddingTop;
    expect(start).toBeGreaterThan(0);
  });

  it("is not offered by a Mac that lists no work, which opens on the chats", async () => {
    await open({}, ["desk"]);
    expect(screen.queryByRole("tab", { name: /^Work/ })).toBeNull();
    expect(screen.queryByLabelText("Your work")).toBeNull();
    expect(screen.getByRole("tab", { name: /^Chats/ }).props.accessibilityState).toMatchObject({ selected: true });
  });

  it("goes to the chats from the tab bar, and is remembered there", async () => {
    await open();
    await fireEvent.press(screen.getByRole("tab", { name: /^Chats/ }));
    expect(screen.queryByLabelText("Your work")).toBeNull();
    expect(mockTab).toBe("chats");
  });

  it("leaves room under the list for the tab bar floating over it", async () => {
    await open();
    const { paddingBottom } = StyleSheet.flatten(screen.getByLabelText("Your work").props.contentContainerStyle);
    expect(paddingBottom).toBeGreaterThan(40);
  });

  it("is one page, as the Work board draws it: Your move, Waiting and the shipped work, with no project or feature pages", async () => {
    await open();
    const move = within(screen.getByTestId("work-your-move"));
    expect(move.getByText("Your move")).toBeTruthy();
    expect(move.getByText("2")).toBeTruthy();
    expect(move.getByRole("button", { name: /^#7 Retry fetchJson, Checks failing/ })).toBeTruthy();
    expect(move.getByRole("button", { name: /^#8 Cache settings, Ready to merge/ })).toBeTruthy();
    const waiting = within(screen.getByTestId("work-waiting"));
    expect(waiting.getByRole("button", { name: /^ENG-5 Rate limit, Todo/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Shipped, 1" })).toBeTruthy();
    // No pages to go into, and no line of how many need you over a list that says it.
    expect(screen.queryByLabelText("Project features")).toBeNull();
    expect(screen.queryByText("2 things need you.")).toBeNull();
  });

  it("shows a stack as one row led by the pull request that needs you, under Your move, opening to a thin line for each", async () => {
    const stack = (pos: number) => ({ id: 40, pos, of: 3, on: pos > 1 ? 39 + pos : null });
    const stacked: RemoteWork = { ...work, items: [item("s3", { number: 42, title: "Top", tone: "bad", word: "Checks failing", stack: stack(3), next: step() }), item("s1", { number: 40, title: "Bottom", word: "In review", stack: stack(1) }), item("s2", { number: 41, title: "Middle", word: "In review", stack: stack(2) })] };
    await open({ work: stacked });
    const move = within(screen.getByTestId("work-your-move"));
    const block = within(move.getByTestId("work-stack"));
    // One row: the one failing leads, with its step; the others aren't rows of their own.
    expect(block.getByRole("button", { name: /^#42 Top, Checks failing/ })).toBeTruthy();
    expect(block.queryByRole("button", { name: /^#40 Bottom/ })).toBeNull();
    // Your move counts rows: the stack is one.
    expect(move.getByText("1")).toBeTruthy();
    const pill = block.getByRole("button", { name: "3 in a stack, show the others" });
    expect(pill.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(pill);
    const lines = within(block.getByLabelText("The stack, in order"));
    // Bottom first; the one leading says so and opens nothing; the others open their details.
    expect(lines.getByText("this one")).toBeTruthy();
    expect(lines.getAllByRole("button").map((b) => b.props.accessibilityLabel)).toEqual(["1. #40 Bottom, In review", "2. #41 Middle, In review"]);
    await fireEvent.press(block.getByRole("button", { name: "3 in a stack, hide the others" }));
    expect(block.queryByLabelText("The stack, in order")).toBeNull();
    expect(screen.queryByTestId("work-waiting")).toBeNull();
  });

  it("filters the page to one project from its chips, each with how much is open in it", async () => {
    await open();
    const chips = within(screen.getByLabelText("Project"));
    expect(chips.getByRole("tab", { name: "All projects" }).props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(chips.getByRole("tab", { name: "web, 1 open" }));
    expect(screen.queryByTestId("work-your-move")).toBeNull();
    expect(within(screen.getByTestId("work-waiting")).getByRole("button", { name: /^ENG-5 Rate limit/ })).toBeTruthy();
    // Inside a project, its rows don't say it again.
    expect(within(screen.getByTestId("work-waiting")).queryByText(/· web/)).toBeNull();
    await fireEvent.press(chips.getByRole("tab", { name: "All projects" }));
    expect(screen.getByTestId("work-your-move")).toBeTruthy();
  });

  it("lists what just finished on the Mac above the sections, and a line opens its chat; the chats tab doesn't", async () => {
    const onOpenChat = jest.fn();
    const { controller } = await open({}, ["desk", "work"], onOpenChat);
    const deskNow = { desks: [{ id: "home", name: "Desk", slots: ["a"], projects: [] }], cards: [{ key: "a:t1", desk: "home", slot: "a", title: "Release 0.1.53", project: "lantern", at: NOW - 60_000, asked: "Ship it", auto: false, said: "Shipped. All green.", outcome: "done" as const }] };
    await act(async () => controller.sync.apply({ type: "desk", desk: deskNow as never }));
    expect(screen.getByRole("header", { name: "Just finished" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: /^Release 0.1.53: Shipped/ }));
    expect(onOpenChat).toHaveBeenCalledWith("a");
    await fireEvent.press(screen.getByRole("tab", { name: /^Chats/ }));
    expect(screen.queryByRole("header", { name: "Just finished" })).toBeNull();
  });

  it("can be pulled to refresh, which asks the Mac to look again", async () => {
    const { session } = await open();
    const list = screen.getByLabelText("Your work");
    expect(list.props.refreshControl).toBeTruthy();
    await act(async () => list.props.refreshControl.props.onRefresh());
    expect(session.lastOf("work_refresh")).toEqual({ op: "work_refresh" });
  });

  it("puts the merged work waiting for a release under Ready to ship, a line a project with its release step", async () => {
    const ready = (key: string) => item(key, { number: key === "r1" ? 11 : 12, title: `Ready ${key}`, tone: "ready", stage: "release", word: "Ready", feature: "Reliability", fold: "ready" });
    const release = item("rel", { title: "Release lantern", step_only: true, tone: "you", stage: "release", word: "Release", next: step("Release", { yours: true, button: "Release" }) });
    await open({ work: { ...work, items: [...work.items, ready("r1"), ready("r2"), release] } });
    const ship = within(screen.getByTestId("work-ready"));
    expect(ship.getByText("2 merged in lantern")).toBeTruthy();
    expect(ship.getByText("Waiting for a release")).toBeTruthy();
    expect(ship.getByRole("button", { name: /^Release / })).toBeTruthy();
  });

  it("keeps what has shipped folded at the foot, and lists it when opened", async () => {
    const clock = jest.spyOn(Date, "now").mockReturnValue(NOW);
    await open();
    expect(screen.queryByText(/Old merged/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Shipped, 1" }));
    expect(screen.getByText(/Old merged/)).toBeTruthy();
    clock.mockRestore();
  });

  it("shows each item's pipeline as a track, and the stage it is at", async () => {
    await open();
    // Linear is connected, so the pipeline starts at the issue: Checks is where the blocked pull request is.
    expect(screen.getByLabelText("At Checks, blocked")).toBeTruthy();
    expect(screen.getByLabelText("At Merge, your call")).toBeTruthy();
  });

  it("draws a merge that goes around the required review as Bypass & merge, outlined, and says what it does", async () => {
    const bypass = item("pr10", { number: 10, title: "Unreviewed", tone: "you", stage: "review", word: "Not approved", feature: "Reliability", next: step("Bypass review and merge", { yours: true, warn: true, button: "Bypass & merge…" }) });
    await open({ work: { ...work, items: [...work.items, bypass] } });
    const button = screen.getByRole("button", { name: "Bypass review and merge #10" });
    expect(button.props.accessibilityHint).toMatch(/past the required review/);
    expect(StyleSheet.flatten(button.props.style)).toMatchObject({ borderWidth: 1 });
    // A plain merge is saffron, as the board's Merge is.
    const plain = StyleSheet.flatten(screen.getByRole("button", { name: "Merge #8" }).props.style);
    expect(plain.backgroundColor).not.toBe(StyleSheet.flatten(button.props.style).backgroundColor);
  });

  it("asks the Mac to do a step by its key and what it showed, sends no words, and says where it went", async () => {
    const { session } = await open({ work_step: { kind: "sent", to: "Fix the checks" } });
    await fireEvent.press(screen.getByRole("button", { name: "Fix failing checks on #7" }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    expect(session.lastOf("work_step")).toEqual({ op: "work_step", key: "pr7", sig: "checks:fail" });
    expect(session.asked.filter((r) => r.op === "send" || r.op === "new_chat")).toEqual([]);
    expect(screen.getByText("Sent to “Fix the checks”")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Fix failing checks on #7" })).toBeNull();
  });

  it("says a step that gets prepared in a chat asks before anything happens, and where a new chat was started", async () => {
    await open({ work_step: { kind: "started", to: "lantern" } });
    await fireEvent.press(screen.getByRole("button", { name: "Merge #8" }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    expect(screen.getByText("Started a chat in lantern. It asks you before anything happens.")).toBeTruthy();
  });

  it("says why when the Mac refuses a step, and lets it be asked again", async () => {
    await open({ work_step: new Error("That moved on since you looked. Look again.") });
    await fireEvent.press(screen.getByRole("button", { name: "Fix failing checks on #7" }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    expect(screen.getByText("That moved on since you looked. Look again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fix failing checks on #7" })).toBeTruthy();
  });

  it("opens an item's sheet from its row: its stages, and its pages on GitHub and Linear, never a link that isn't one of them", async () => {
    const open_ = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const evil = { ...work, items: [...work.items, item("x", { title: "Sneaky", tone: "bad", feature: "Reliability", url: "https://evil.example/https://github.com/", issue_url: "https://evil.example/", next: step() })] };
    await open({ work: evil });
    await fireEvent.press(screen.getByRole("button", { name: /^#7 Retry fetchJson/ }));
    const details = within(screen.getByLabelText("Details"));
    expect(details.getByRole("header", { name: "Retry fetchJson" })).toBeTruthy();
    expect(details.getByText("Checks")).toBeTruthy();
    await fireEvent.press(details.getByRole("button", { name: "Pull request" }));
    expect(open_).toHaveBeenCalledWith("https://github.com/aly/lantern/pull/7");
    // Its step is the sheet's one big button.
    expect(details.getByRole("button", { name: "Fix failing checks on #7" })).toBeTruthy();
    await fireEvent.press(details.getByRole("button", { name: "Close" }));
    await fireEvent.press(screen.getByRole("button", { name: /^Sneaky/ }));
    const sneaky = within(screen.getByLabelText("Details"));
    expect(sneaky.queryByRole("button", { name: "Pull request" })).toBeNull();
    expect(sneaky.queryByRole("button", { name: "Linear issue" })).toBeNull();
    open_.mockRestore();
  });

  it("opens a stacked pull request's sheet from its line in the opened stack, and the chat on its branch from there", async () => {
    const onOpenChat = jest.fn();
    const stacked = { ...work, issues: false, items: [item("s1", { number: 1, title: "Base", tone: "you", stack: { id: 1, pos: 1, of: 2, on: null } }), item("s2", { number: 2, title: "Top", stack: { id: 1, pos: 2, of: 2, on: 1 }, branch: "aly/top", chat: { slot: "a", title: "Top work" } })] };
    await open({ work: stacked }, ["desk", "work"], onOpenChat);
    await fireEvent.press(screen.getByRole("button", { name: /^2 in a stack/ }));
    await fireEvent.press(screen.getByRole("button", { name: /^2\. #2 Top/ }));
    const details = within(screen.getByLabelText("Details"));
    expect(details.getByText("aly/top")).toBeTruthy();
    expect(details.getByText("Stack")).toBeTruthy();
    await fireEvent.press(details.getByRole("button", { name: "Open chat" }));
    expect(onOpenChat).toHaveBeenCalledWith("a");
  });

  it("says when nothing is open", async () => {
    await open({ work: { issues: false, looked: true, blind: [], items: [] } });
    expect(screen.getByText(/Nothing open/)).toBeTruthy();
  });

  it("doesn't say nothing is open before the Mac has looked, or when it couldn't tell whose pull requests are yours", async () => {
    await open({ work: { issues: false, looked: false, blind: [], items: [] } });
    expect(screen.getByText(/Your Mac hasn't looked yet/)).toBeTruthy();
    expect(screen.queryByText(/Nothing open/)).toBeNull();
  });

  it("says which repositories it couldn't tell the owner of, with the work it could list", async () => {
    await open({ work: { ...work, blind: ["lantern", "web"] } });
    expect(screen.getByText(/Couldn't tell which GitHub account is yours in lantern, web/)).toBeTruthy();
    expect(screen.getByTestId("work-your-move")).toBeTruthy();
  });
});
