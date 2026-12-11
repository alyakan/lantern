import "@shopify/flash-list/jestSetup";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import type { RemotePullRow } from "../protocol/generated/RemotePullRow";
import type { RemotePulls } from "../protocol/generated/RemotePulls";
import { attachSession } from "../test/fakeSession";
import { chat, makeController, renderWith } from "../test/render";
import { forgetKeptPulls, keepPulls } from "../view/pullsKept";
import { PullsPane } from "./PullsPane";

const row = (over: Partial<RemotePullRow>): RemotePullRow => ({ key: "pull:9", title: "Lonely", name: null, url: "https://github.com/o/r/pull/9", meta: ["#9", "updated 1h ago"], word: "Checks failing", tone: "bad", comments: 0, step: null, headline: null, steps: [], rungs: [], base: null, ...over });

const BOARD: RemotePulls = {
  github: "o/r",
  empty: null,
  sections: [
    {
      title: "Yours",
      folded: false,
      rows: [
        row({
          key: "stack:1",
          title: "LUM-1",
          name: "Number limits",
          url: null,
          meta: ["#1 → #2", "Stack of 2"],
          word: "Needs rebase",
          headline: { ready: false, text: "Not ready to merge as a stack · 2 of 2 not ready" },
          steps: [{ key: "stack:1|rebase|1,2", label: "Rebase stack" }],
          rungs: [
            { number: 2, title: "Messages", url: "https://github.com/o/r/pull/2", branch: "feat/2", word: "Needs rebase", tone: "bad", waiting: null },
            { number: 1, title: "Rules", url: "https://github.com/o/r/pull/1", branch: "feat/1", word: "Waiting for review", tone: "wait", waiting: "2 threads waiting on you" },
          ],
          base: "main",
        }),
        row({ step: { key: "pull:9|checks|9", label: "Fix checks" }, comments: 3 }),
      ],
    },
    { title: "Quiet for over a month", folded: true, rows: [row({ key: "pull:4", title: "Old one", word: "Draft", tone: "quiet" })] },
  ],
};

async function pane(answers: Parameters<typeof attachSession>[1] = {}) {
  const { controller } = makeController();
  const session = attachSession(controller, { pulls: BOARD, pull_step: "Sent to “Fix checks” on feat/9.", ...answers }, ["pulls"]);
  const onHide = jest.fn();
  await renderWith(<PullsPane slot="a" onHide={onHide} />, { chats: [chat()], events: { a: [] } }, controller);
  return { ...session, onHide };
}

beforeEach(() => forgetKeptPulls());

describe("the Pull requests pane", () => {
  it("opens on the list it had, marked as refreshing, until the new one comes", async () => {
    keepPulls("a", { data: BOARD, at: Date.now() - 4 * 60_000 });
    let answer: (d: unknown) => void = () => {};
    await pane({ pulls: () => new Promise((r) => (answer = r)) });
    // At once, before the Mac answers: the old list, and that it is being refreshed.
    expect(screen.getByText("Lonely")).toBeTruthy();
    expect(screen.getByText("o/r  ·  Refreshing…")).toBeTruthy();
    await act(async () => answer({ ...BOARD, sections: [{ title: "Yours", folded: false, rows: [row({ title: "Newer" })] }] }));
    expect(await screen.findByText("Newer")).toBeTruthy();
    expect(screen.queryByText("Lonely")).toBeNull();
    expect(screen.getByText("o/r  ·  Updated just now")).toBeTruthy();
  });

  it("keeps the list when a refresh fails, and says how old it is", async () => {
    keepPulls("a", { data: BOARD, at: Date.now() - 4 * 60_000 });
    await pane({ pulls: new Error("Your Mac didn't answer.") });
    expect(await screen.findByText("Couldn't refresh, so this is the list from 4 min ago. Your Mac didn't answer.")).toBeTruthy();
    expect(screen.getByText("Lonely")).toBeTruthy();
  });

  it("draws the Mac's list: sections as cards, a stack as one row that opens to its pull requests top first", async () => {
    const { lastOf } = await pane();
    expect(await screen.findByText("o/r  ·  Updated just now")).toBeTruthy();
    expect(lastOf("pulls")).toEqual({ op: "pulls", slot: "a", fresh: false });
    // "Stack of N" sits by the chevron, not in the meta line; the meta line ends in where it stands.
    expect(screen.getByText("Stack of 2")).toBeTruthy();
    expect(screen.getByText("#1 → #2  ·  Needs rebase")).toBeTruthy();
    expect(screen.getByLabelText("3 comments")).toBeTruthy();
    expect(screen.queryByText("Messages")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "LUM-1 Number limits, stack of 2, Needs rebase" }));
    expect(screen.getByText("Not ready to merge as a stack · 2 of 2 not ready")).toBeTruthy();
    expect(screen.getByText("Messages")).toBeTruthy();
    expect(screen.getByText("#2  ·  feat/2")).toBeTruthy();
    // Opened, its steps show in it, not under the row.
    expect(screen.getAllByRole("button", { name: "Rebase stack" }).length).toBe(1);
    expect(screen.getByText("Waiting for review  ·  2 threads waiting on you")).toBeTruthy();
    expect(screen.getByText("main")).toBeTruthy();
    // The quiet ones are folded until asked for.
    expect(screen.queryByText("Old one")).toBeNull();
    await fireEvent.press(screen.getByText("Quiet for over a month  1"));
    expect(screen.getByText("Old one")).toBeTruthy();
  });

  it("on a phone, leads with the chat's own pull request in a card, by Your work, and gives the others their place in their stack", async () => {
    const { controller } = makeController();
    const item = (number: number, over: object) => ({ key: `pr${number}`, repo: "r", title: "", stage: "checks", tone: "wait", word: "", meta: "", at: null, number, feature: null, issue: null, url: null, sig: "s", step_only: false, fold: null, next: null, issue_url: null, branch: null, stack: null, chat: null, ...over });
    const work = { items: [item(9, { branch: "fix/lonely", stack: { id: 9, pos: 1, of: 2, on: null }, chat: { slot: "a", title: "T" } }), item(10, { stack: { id: 9, pos: 2, of: 2, on: 9 } })] };
    const pulls = { ...BOARD, sections: [{ title: "Yours", folded: false, rows: [row({}), row({ key: "pull:10", title: "Above it", meta: ["#10"], word: "In review", tone: "wait" })] }] };
    attachSession(controller, { pulls, work }, ["pulls", "work"]);
    await renderWith(<PullsPane slot="a" onHide={jest.fn()} head={<></>} />, { chats: [chat()], events: { a: [] } }, controller);
    expect(await screen.findByText("This chat's branch")).toBeTruthy();
    expect(screen.getByRole("button", { name: "This chat's pull request: Lonely, Checks failing" })).toBeTruthy();
    expect(screen.getByText("#9 · updated 1h ago · fix/lonely · 1 of 2 in a stack")).toBeTruthy();
    // The rest of the list goes on below it, without it, and each one says where it sits in its stack.
    expect(screen.getByText("Yours · 1")).toBeTruthy();
    expect(screen.getByLabelText("2 of 2 in a stack")).toBeTruthy();
  });

  it("sends back only a step's key, and says where the Mac sent it", async () => {
    const { lastOf } = await pane();
    await fireEvent.press(await screen.findByRole("button", { name: "Fix checks" }));
    await waitFor(() => expect(lastOf("pull_step")).toEqual({ op: "pull_step", slot: "a", key: "pull:9|checks|9" }));
    expect(await screen.findByText("Sent to “Fix checks” on feat/9.")).toBeTruthy();
  });

  it("says why a step didn't go", async () => {
    await pane({ pull_step: new Error("That step isn't there any more. Refresh the list.") });
    await fireEvent.press(await screen.findByRole("button", { name: "Fix checks" }));
    expect(await screen.findByText("That step isn't there any more. Refresh the list.")).toBeTruthy();
  });

  it("opens a pull request on GitHub, and nothing that isn't GitHub", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await pane({ pulls: { ...BOARD, sections: [{ title: "Yours", folded: false, rows: [row({}), row({ key: "pull:8", title: "Elsewhere", url: "https://evil.example/x" })] }] } });
    await fireEvent.press(await screen.findByRole("button", { name: "Lonely, Checks failing" }));
    await fireEvent.press(screen.getByRole("button", { name: "Elsewhere, Checks failing" }));
    expect(open.mock.calls).toEqual([["https://github.com/o/r/pull/9"]]);
    open.mockRestore();
  });

  it("asks GitHub again on Refresh", async () => {
    const { lastOf } = await pane();
    await fireEvent.press(await screen.findByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(lastOf("pulls")).toEqual({ op: "pulls", slot: "a", fresh: true }));
  });

  it("says why there is no list", async () => {
    await pane({ pulls: { github: null, empty: "GitHub's gh isn't logged in on your Mac.", sections: [] } });
    expect(await screen.findByText("GitHub's gh isn't logged in on your Mac.")).toBeTruthy();
  });

  it("says why when the list doesn't come", async () => {
    await pane({ pulls: new Error("That chat isn't open on your Mac.") });
    expect(await screen.findByText("That chat isn't open on your Mac.")).toBeTruthy();
  });
});
