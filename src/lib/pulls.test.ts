import { describe, expect, it } from "vitest";
import type { ProjectPulls, PullInfo } from "../types";
import { actFor, board, chatBranch, phonePulls, pullMessage, pullState, pullTarget, stacksOf, stackTitle, updatedAgo, type StackRow } from "./pulls";

const NOW = Date.parse("2026-12-08T12:00:00Z");

function pr(number: number, over: Partial<PullInfo> = {}): PullInfo {
  return {
    number,
    title: `LUM-1: Pull ${number}`,
    url: `https://github.com/o/r/pull/${number}`,
    author: "aly",
    branch: `feat/${number}`,
    base: "main",
    fork: false,
    draft: false,
    updated_at: "2026-12-08T10:00:00Z",
    checks: "pass",
    review: null,
    mergeable: "MERGEABLE",
    merge_state: "BLOCKED",
    comments: 0,
    review_asked: false,
    threads_open: 0,
    threads_waiting: 0,
    behind: 0,
    ...over,
  };
}

function data(pulls: PullInfo[], over: Partial<ProjectPulls> = {}): ProjectPulls {
  return { github: "o/r", gh: "ready", error: null, viewer: "Aly", default_branch: "main", pulls, checkouts: [], ...over };
}

const mine = { github: "o/r", mine: true, stacked: false };

describe("pullState", () => {
  it("says the most pressing thing first", () => {
    expect(pullState(pr(1, { mergeable: "CONFLICTING", threads_waiting: 2, checks: "fail" }), mine).word).toBe("Conflicts");
    expect(pullState(pr(1, { threads_waiting: 2, checks: "fail" }), mine).word).toBe("2 threads waiting on you");
    expect(pullState(pr(1, { threads_waiting: 1 }), mine).act?.button).toBe("Address threads");
    expect(pullState(pr(1, { checks: "fail" }), mine)).toMatchObject({ word: "Checks failing", tone: "bad" });
    expect(pullState(pr(1, { checks: "pending" }), mine)).toMatchObject({ word: "Checks running", act: null });
    expect(pullState(pr(1, { review: "CHANGES_REQUESTED" }), mine).word).toBe("Changes requested");
    expect(pullState(pr(1, { draft: true, checks: "fail" }), mine).word).toBe("Draft");
    expect(pullState(pr(1), mine)).toMatchObject({ word: "Waiting for review", tone: "wait" });
    expect(pullState(pr(1, { review: "APPROVED" }), mine).word).toBe("Approved · blocked");
  });

  it("is ready to merge when GitHub says it can, with a Merge button unless it is stacked", () => {
    const ready = pullState(pr(1, { merge_state: "CLEAN" }), mine);
    expect(ready).toMatchObject({ word: "Ready to merge", tone: "ready" });
    expect(ready.act).toMatchObject({ kind: "merge", button: "Merge…", onBranch: false });
    expect(ready.act!.text).toContain("request_approval");
    expect(pullState(pr(1, { merge_state: "CLEAN" }), { ...mine, stacked: true })).toMatchObject({ word: "Ready", act: null });
  });

  it("needs rebasing when stacked and behind its base, but not for being behind main", () => {
    expect(pullState(pr(2, { base: "feat/1", behind: 3 }), { ...mine, stacked: true })).toMatchObject({ word: "Needs rebase", tone: "bad" });
    expect(pullState(pr(2, { base: "feat/1", behind: 3 }), { ...mine, stacked: true }).act!.text).toContain("by 3 commits");
    expect(pullState(pr(1, { behind: 40 }), mine).word).toBe("Waiting for review");
    expect(pullState(pr(1, { merge_state: "BEHIND" }), mine).word).toBe("Needs rebase");
  });

  it("only offers a review on someone else's", () => {
    const s = pullState(pr(1, { author: "bob", review_asked: true, checks: "fail" }), { ...mine, mine: false });
    expect(s).toMatchObject({ word: "Your review is asked", tone: "you" });
    expect(s.act).toMatchObject({ kind: "review", onBranch: false });
    expect(s.act!.text).toContain("only read it");
  });
});

describe("stacks", () => {
  it("groups pull requests based on each other, bottom first, and leaves the rest alone", () => {
    const pulls = [pr(3, { base: "feat/2" }), pr(9), pr(1), pr(2, { base: "feat/1" }), pr(4, { base: "feat/2" })];
    expect(stacksOf(pulls).map((g) => g.map((p) => p.number))).toEqual([[1, 2, 3, 4], [9]]);
  });

  it("never stacks a fork's pull request, even on a branch named like one here", () => {
    const pulls = [pr(1), pr(2, { base: "feat/1" }), pr(3, { branch: "feat/1", fork: true }), pr(4, { base: "feat/3", fork: true })];
    expect(stacksOf(pulls).map((g) => g.map((p) => p.number))).toEqual([[1, 2], [3], [4]]);
  });

  it("survives a loop of bases", () => {
    const pulls = [pr(1, { base: "feat/2" }), pr(2, { base: "feat/1" })];
    expect(stacksOf(pulls).flat().length).toBe(2);
  });

  it("names a stack by the ticket its titles share", () => {
    expect(stackTitle([pr(1, { title: "LUM-2679: Rules" }), pr(2, { title: "LUM-2679: Messages" })])).toBe("LUM-2679");
    expect(stackTitle([pr(1, { title: "Rules" }), pr(2, { title: "LUM-2: Messages" })])).toBe("Rules");
  });
});

describe("board", () => {
  const stack = [pr(630), pr(631, { base: "feat/630", threads_waiting: 2 }), pr(632, { base: "feat/631", checks: "fail" }), pr(633, { base: "feat/632", behind: 1 })];

  it("shows a stack as one row that opens to its pull requests, with steps for the stack", () => {
    const b = board(data([...stack, pr(572, { checks: "fail", updated_at: "2026-12-08T11:00:00Z" })]), NOW);
    expect(b.mine.map((r) => r.key)).toEqual(["stack:630", "pull:572"]);
    const row = b.mine[0] as StackRow;
    expect(row.pulls.map((m) => m.pull.number)).toEqual([630, 631, 632, 633]);
    expect(row.state.word).toBe("Needs rebase");
    expect(row.threads).toBe(2);
    expect(row.acts.map((a) => a.button)).toEqual(["Rebase stack", "Address 2 threads", "Fix checks"]);
    expect(row.acts[0].text).toContain("#633 is 1 commit behind its base");
    expect(row.headline).toEqual({ ready: false, text: "Not ready to merge as a stack · 4 of 4 not ready" });
    expect(b.needs).toBe(2);
  });

  it("offers Merge stack once every pull request in it is ready and yours", () => {
    const ready = stack.map((p) => ({ ...p, threads_waiting: 0, checks: "pass" as const, behind: 0, merge_state: "CLEAN" }));
    const row = board(data(ready), NOW).mine[0] as StackRow;
    expect(row.headline.ready).toBe(true);
    expect(row.acts.map((a) => a.button)).toEqual(["Merge stack…"]);
    const theirs = board(data(ready.map((p, i) => (i === 0 ? { ...p, author: "bob" } : p))), NOW).mine[0] as StackRow;
    expect(theirs.headline.text).toBe("Can't merge as a stack: #630 is @bob's");
    expect(theirs.acts).toEqual([]);
  });

  it("never points a chat at someone else's branch in a stack: no Rebase stack, and threads only on your own", () => {
    const mixed = stack.map((p, i) => (i === 0 ? { ...p, author: "bob" } : { ...p, behind: 1 }));
    const row = board(data(mixed), NOW).mine[0] as StackRow;
    expect(row.kind).toBe("stack");
    expect(row.acts.map((a) => a.kind)).toEqual(["threads"]);
    for (const act of row.acts) expect(act.branches).not.toContain("feat/630");
  });

  it("puts pull requests quiet for a month apart, and lists the reviews asked of you", () => {
    const b = board(data([pr(1, { updated_at: "2026-09-01T00:00:00Z" }), pr(2), pr(3, { author: "bob", review_asked: true }), pr(4, { author: "bob" })]), NOW);
    expect(b.mine.map((r) => r.key)).toEqual(["pull:2"]);
    expect(b.quiet.map((r) => r.key)).toEqual(["pull:1"]);
    expect(b.reviews.map((r) => r.key)).toEqual(["pull:3"]);
  });

  it("puts the chat's own first, a whole stack when its branch is in one, and doesn't list it again", () => {
    const pulls = [pr(1), pr(2, { base: "feat/1" }), pr(9), pr(5, { author: "bob", review_asked: true })];
    const b = board(data(pulls), NOW, "feat/2");
    expect(b.chat.map((r) => r.key)).toEqual(["stack:1"]);
    expect(b.mine.map((r) => r.key)).toEqual(["pull:9"]);
    const review = board(data(pulls), NOW, "feat/5");
    expect(review.chat.map((r) => r.key)).toEqual(["pull:5"]);
    expect(review.reviews).toEqual([]);
    expect(board(data(pulls), NOW, "feat/77").chat).toEqual([]);
  });

  it("knows a chat's branch from the worktree it went into, else its folder's checkout, never the default branch", () => {
    const d = data([], { checkouts: [{ path: "/r", branch: "main" }, { path: "/r-wt/x", branch: "feat/7" }] });
    expect(chatBranch(d, "/r-wt/x")).toBe("feat/7");
    expect(chatBranch(d, "/r", "feat/8")).toBe("feat/8");
    expect(chatBranch(d, "/r")).toBeNull();
    expect(chatBranch(d, "/elsewhere")).toBeNull();
  });

  it("never takes the main checkout's branch as a chat's own: every chat opened on the project shares it", () => {
    const d = data([], { checkouts: [{ path: "/r", branch: "feat/2679" }, { path: "/r-wt/x", branch: "feat/7" }] });
    expect(chatBranch(d, "/r")).toBeNull();
    expect(chatBranch(d, "/r", "feat/7")).toBe("feat/7");
    expect(chatBranch(d, "/r-wt/x")).toBe("feat/7");
  });

  it("calls nothing yours without knowing who you are", () => {
    expect(board(data([pr(1)], { viewer: null }), NOW).mine).toEqual([]);
    expect(board(null, NOW).mine).toEqual([]);
  });
});

describe("targets", () => {
  const act = pullState(pr(7, { checks: "fail" }), mine).act!;
  const d = data([], { checkouts: [{ path: "/r", branch: "main" }, { path: "/r-wt/x", branch: "feat/7" }] });

  it("goes to an idle chat on the branch, else a working one (queued), else a new chat told to use a worktree", () => {
    const chats = [
      { slot: "a", title: "A", work: "/r", state: "idle" as const },
      { slot: "b", title: "B", work: "/r-wt/x", state: "running" as const },
    ];
    expect(pullTarget(act, d, chats, "/r")).toEqual({ kind: "chat", slot: "b", title: "B", queued: true });
    expect(pullTarget(act, d, [...chats, { slot: "c", title: "C", work: "/r-wt/x", state: "idle" }], "/r")).toEqual({ kind: "chat", slot: "c", title: "C", queued: false });
    const fresh = pullTarget(act, d, chats.slice(0, 1), "/r");
    expect(fresh).toEqual({ kind: "new", folder: "/r" });
    expect(pullMessage(act, fresh)).toContain("in a git worktree of your own");
    expect(pullMessage(act, { kind: "chat", slot: "c", title: "C", queued: false })).toBe(act.text);
  });
});

it("says when a pull request was updated", () => {
  expect(updatedAgo("2026-12-08T06:00:00Z", NOW)).toBe("6h ago");
  expect(updatedAgo("2026-12-07T06:00:00Z", NOW)).toBe("yesterday");
  expect(updatedAgo("nope", NOW)).toBe("");
});

describe("for a phone", () => {
  it("lays the board out as the Mac's tab does, a stack with its steps and rungs top first", () => {
    const pulls = [pr(1, { threads_waiting: 2 }), pr(2, { base: "feat/1", behind: 1 }), pr(9, { checks: "fail", title: "Lonely" }), pr(5, { author: "grace", review_asked: true })];
    const out = phonePulls(data(pulls), NOW, { "LUM-1": "Number limits" });
    expect(out.empty).toBeNull();
    expect(out.sections.map((s) => s.title)).toEqual(["Yours", "Review requested"]);
    const [stack, lonely] = out.sections[0].rows;
    expect(stack).toMatchObject({ title: "LUM-1", name: "Number limits", url: null, base: "main" });
    expect(stack.meta).toEqual(["#1 → #2", "Stack of 2", expect.stringMatching(/^updated /)]);
    expect(stack.rungs.map((r) => r.number)).toEqual([2, 1]);
    expect(stack.steps.map((s) => s.label)).toEqual(["Rebase stack", "Address 2 threads"]);
    expect(lonely).toMatchObject({ title: "Lonely", tone: "bad", step: { label: "Fix checks" } });
    expect(out.sections[1].rows[0].meta).toContain("by @grace");
  });

  it("finds a step again by the key the phone was shown, and not once it is gone", () => {
    const d = data([pr(9, { checks: "fail" })]);
    const key = phonePulls(d, NOW).sections[0].rows[0].step!.key;
    expect(actFor(d, NOW, key)?.kind).toBe("checks");
    expect(actFor(data([pr(9)]), NOW, key)).toBeNull();
    expect(actFor(d, NOW, "pull:9|merge|9")).toBeNull();
  });

  it("gives the chat's own a card of its own first, saying who someone else's is by", () => {
    const out = phonePulls(data([pr(9), pr(5, { author: "grace", review_asked: true })]), NOW, {}, "feat/5");
    expect(out.sections.map((s) => s.title)).toEqual(["This chat", "Yours"]);
    expect(out.sections[0].rows[0].meta).toContain("by @grace");
  });

  it("says why there is no list", () => {
    expect(phonePulls(data([], { gh: "logged_out" }), NOW)).toMatchObject({ empty: expect.stringContaining("isn't logged in"), sections: [] });
  });
});
