import type { RemotePullRow } from "../protocol/generated/RemotePullRow";
import type { RemoteWork } from "../protocol/generated/RemoteWork";
import type { RemoteWorkItem } from "../protocol/generated/RemoteWorkItem";
import { pullNumber, stackPlace, thisChatsPull, withoutRow } from "./pullsMine";

const row = (key: string, meta: string[], over: Partial<RemotePullRow> = {}): RemotePullRow => ({ key, title: key, name: null, url: null, meta, word: "Open", tone: "wait", comments: 0, step: null, headline: null, steps: [], rungs: [], base: null, ...over });
const item = (over: Partial<RemoteWorkItem>): RemoteWorkItem => ({ key: "k", repo: "lantern", title: "t", stage: "checks", tone: "wait", word: "", meta: "", at: null, number: null, feature: null, issue: null, url: null, sig: "s", step_only: false, fold: null, next: null, issue_url: null, branch: null, stack: null, chat: null, ...over }) as RemoteWorkItem;
const work = (items: RemoteWorkItem[]) => ({ items }) as unknown as RemoteWork;

describe("the chat's own pull request", () => {
  it("reads a row's number from its meta, else from its GitHub page, and none from a stack", () => {
    expect(pullNumber(row("a", ["#531", "fix/x"]))).toBe(531);
    expect(pullNumber(row("b", ["updated 2h ago"], { url: "https://github.com/o/r/pull/77" }))).toBe(77);
    expect(pullNumber(row("c", ["#9"], { rungs: [{ number: 9, title: "", url: null, branch: "", word: "", tone: "", waiting: null }] }))).toBeNull();
  });

  it("finds the chat's pull request by the Work item open in it, with its branch and stack", () => {
    const sections = [{ title: "Yours", folded: false, rows: [row("x", ["#530"]), row("y", ["#531"])] }];
    const stack = { id: 531, pos: 1, of: 3, on: null };
    const w = work([item({ number: 531, branch: "fix/phone", stack, chat: { slot: "a", title: "T" } })]);
    expect(thisChatsPull(sections, w, "a")).toEqual({ row: sections[0].rows[1], branch: "fix/phone", stack });
    expect(thisChatsPull(sections, w, "b")).toBeNull();
    expect(thisChatsPull(sections, null, "a")).toBeNull();
  });

  it("gives another pull request its place in its stack", () => {
    const w = work([item({ number: 532, stack: { id: 531, pos: 2, of: 3, on: 531 } })]);
    expect(stackPlace(w, 532)).toEqual({ id: 531, pos: 2, of: 3, on: 531 });
    expect(stackPlace(w, 1)).toBeNull();
  });

  it("takes the chat's row out of the list, and a section it leaves empty", () => {
    const sections = [
      { title: "Yours", folded: false, rows: [row("y", ["#531"])] },
      { title: "Review requested", folded: false, rows: [row("z", ["#600"])] },
    ];
    expect(withoutRow(sections, "y")).toEqual([sections[1]]);
    expect(withoutRow(sections, null)).toBe(sections);
  });
});
