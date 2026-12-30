import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import type { MergeProposal } from "../store";
import { MergeCard } from "./MergeCard";
import { visibleProposals } from "../lib/threads";

const proposal: MergeProposal = {
  worker: "w1",
  thread: "uuid-login",
  name: "Login form",
  branch: "lantern/login-form",
  into: "main",
  summary: "Adds the form. 6 tests pass.",
  commits: 3,
  files: [
    { path: "src/LoginForm.tsx", added: 84, removed: 0 },
    { path: "src/LoginForm.test.tsx", added: 61, removed: 0 },
    { path: "src/App.tsx", added: 2, removed: 1 },
  ],
  uncommitted: 0,
  loose: [],
  status: "open",
  problem: null,
  attempts: 0,
};

const actions = (over: Partial<NodeActions> = {}): NodeActions => ({
  send: vi.fn(), clear: vi.fn(), stop: vi.fn(), queue: vi.fn(), decide: vi.fn(), openFile: vi.fn(), openTestRun: vi.fn(), stopShell: vi.fn(), answerSetup: vi.fn(() => Promise.resolve()), run: vi.fn(), stopRun: vi.fn(), closeRun: vi.fn(), shellInput: vi.fn(), restart: vi.fn(),
  approveMerge: vi.fn(), declineMerge: vi.fn(() => Promise.resolve()), reviewMerge: vi.fn(), removeWorktree: vi.fn(() => Promise.resolve()), removeMergedWorktree: vi.fn(() => Promise.resolve()), spawn: vi.fn(() => Promise.resolve()), closeCheck: vi.fn(() => Promise.resolve({ worktree: true, branch: null, uncommitted: 0, unmerged_commits: 0 })), closeWorker: vi.fn(() => Promise.resolve()), tidyCheck: vi.fn(() => Promise.resolve({ worker: "w1", worktree: true, branch: null, uncommitted: 0, unmerged_commits: 0, working: false })), tidy: vi.fn(() => Promise.resolve(true)), setPermissions: vi.fn(), setWorkflow: vi.fn(), setReview: vi.fn(), draft: vi.fn(() => ""), setDraft: vi.fn(),
  ...over,
});

const show = (p: MergeProposal, a = actions()) => {
  const ui = (pp: MergeProposal) => (
    <NodeActionsContext.Provider value={a}>
      <MergeCard proposal={pp} />
    </NodeActionsContext.Provider>
  );
  const r = render(ui(p));
  return { a, update: (pp: MergeProposal) => r.rerender(ui(pp)) };
};

describe("the merge card", () => {
  it("says what would be merged and what it adds, in words", () => {
    show(proposal);
    expect(screen.getByText(/into/).textContent).toContain("Merge lantern/login-form into main?");
    expect(screen.getByText(/3 commits · 3 files/)).toBeTruthy();
    expect(screen.getByText("+147")).toBeTruthy();
    expect(screen.getByText("−1")).toBeTruthy();
    expect(screen.getByText(/The Lead says:/).parentElement!.textContent).toContain("Adds the form. 6 tests pass.");
  });

  it("lists the files only on request, and a few of many", () => {
    show({ ...proposal, files: Array.from({ length: 9 }, (_, i) => ({ path: `f${i}.ts`, added: 1, removed: 0 })) });
    expect(screen.queryByText("f0.ts")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show files" }));
    expect(screen.getByText("f5.ts")).toBeTruthy();
    expect(screen.queryByText("f6.ts")).toBeNull();
    expect(screen.getByText("and 3 more")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide files" }));
    expect(screen.queryByText("f0.ts")).toBeNull();
  });

  it("formats what the Lead says, and leaves the branch and files as they are", () => {
    const container = document.body;
    show({ ...proposal, summary: "Adds **retries** to `fetch`.\n\nRenames __init__.py too." });
    const summary = container.querySelector(".merge-summary")!;
    expect([...summary.querySelectorAll(".agent-p")].map((p) => p.textContent)).toEqual(["Adds retries to fetch.", "Renames __init__.py too."]);
    expect(summary.querySelector("code")?.textContent).toBe("fetch");
    expect(container.querySelector(".merge-title .agent-p, .merge-files .agent-p")).toBeNull();
  });

  it("approves, which waits for the outcome, and says no", async () => {
    vi.spyOn(api, "mergeTestsInfo").mockResolvedValue({ project: "/repo", detected: null, running: null, last: null });
    const { a, update } = show(proposal);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Approve merge" }));
    expect(a.approveMerge).toHaveBeenCalledWith("w1");
    expect((screen.getByRole("button", { name: "Merging…" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Not yet" }) as HTMLButtonElement).disabled).toBe(true);
    // It conflicted: the buttons come back, with the reason, to try again.
    update({ ...proposal, problem: "Conflicts with main in a.ts.", attempts: 1 });
    expect(screen.getByRole("alert").textContent).toBe("Conflicts with main in a.ts.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(a.approveMerge).toHaveBeenCalledTimes(2);
    // It failed the very same way: still an answer, so the buttons come back.
    expect((screen.getByRole("button", { name: "Merging…" }) as HTMLButtonElement).disabled).toBe(true);
    update({ ...proposal, problem: "Conflicts with main in a.ts.", attempts: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Not yet" }));
    expect(a.declineMerge).toHaveBeenCalledWith("w1");
  });

  it("names the loose work that will be committed first", () => {
    show({ ...proposal, uncommitted: 2, loose: ["notes/todo.md", "src/extra.ts"] });
    expect(screen.getByText(/2 files of loose work in its worktree will be committed first/)).toBeTruthy();
    expect(screen.getByText("notes/todo.md")).toBeTruthy();
    expect(screen.getByText("src/extra.ts")).toBeTruthy();
    show({ ...proposal, uncommitted: 1, loose: ["a.ts"] });
    expect(screen.getAllByText(/1 file of loose work/).length).toBe(1);
    const many = Array.from({ length: 9 }, (_, i) => `f${i}.ts`);
    show({ ...proposal, uncommitted: 9, loose: many });
    expect(screen.getByText("and 3 more")).toBeTruthy();
  });

  it("says why a proposal that changed under the user is gone", () => {
    show({ ...proposal, status: "declined", problem: "lantern/login-form has commits it didn't have when the merge was proposed." });
    expect(screen.getByRole("status").textContent).toBe("Not merged: lantern/login-form. lantern/login-form has commits it didn't have when the merge was proposed. The Lead can ask again.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("rings a card that has just arrived, and not one drawn again later", () => {
    const { container } = render(
      <NodeActionsContext.Provider value={actions()}>
        <MergeCard proposal={{ ...proposal, at: Date.now() }} />
      </NodeActionsContext.Provider>,
    );
    expect(container.querySelector(".merge-card")).toHaveClass("arrive");
    cleanup();
    const old = render(
      <NodeActionsContext.Provider value={actions()}>
        <MergeCard proposal={{ ...proposal, at: Date.now() - 60_000 }} />
      </NodeActionsContext.Provider>,
    );
    expect(old.container.querySelector(".merge-card")).not.toHaveClass("arrive");
  });

  it("says the user's own not-yet as a quiet line", () => {
    show({ ...proposal, status: "declined" });
    expect(screen.getByRole("status").textContent).toBe("You said not yet; the lead was told.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows Not yet as busy while the answer is sent, then lets go", async () => {
    let sent!: () => void;
    const declineMerge = vi.fn(() => new Promise<void>((resolve) => (sent = resolve)));
    const { a } = show(proposal, actions({ declineMerge }));
    fireEvent.click(screen.getByRole("button", { name: "Not yet" }));
    expect(a.declineMerge).toHaveBeenCalledWith("w1");
    expect((screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Approve merge" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => sent());
    expect((screen.getByRole("button", { name: "Not yet" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("opens the branch's diff in the side panel, whole or at one file", () => {
    const { a } = show(proposal);
    fireEvent.click(screen.getByRole("button", { name: "Review diff" }));
    expect(a.reviewMerge).toHaveBeenLastCalledWith("w1");
    fireEvent.click(screen.getByRole("button", { name: "Show files" }));
    fireEvent.click(screen.getByRole("button", { name: "src/App.tsx" }));
    expect(a.reviewMerge).toHaveBeenLastCalledWith("w1", "src/App.tsx");
  });

  describe("once merged", () => {
    const merged: MergeProposal = { ...proposal, status: "merged" };
    const lost = (uncommitted: number, unmerged_commits: number) => ({ worker: "w1", worktree: true, branch: "lantern/login-form", uncommitted, unmerged_commits, working: false });
    afterEach(() => localStorage.clear());

    it("shows one button, Tidy up, that closes the agent with nothing asked when nothing is left to lose", async () => {
      const { a } = show(merged);
      expect(screen.getByRole("status").textContent).toContain("Merged lantern/login-form into main.");
      expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Tidy up"]);
      expect(screen.queryByText(/Tidy up Login form\?/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      await waitFor(() => expect(screen.getByText(/Tidied up: Login form is closed/)).toBeTruthy());
      expect(a.tidyCheck).toHaveBeenCalledWith(merged);
      expect(a.tidy).toHaveBeenCalledWith(merged, undefined);
      // Never by the short id, which another thread may have by now.
      expect(a.closeCheck).not.toHaveBeenCalled();
      expect(a.closeWorker).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Tidy up" })).toBeNull();
    });

    it("says it is tidied when the proposal already is (the agent was closed another way)", () => {
      show({ ...merged, tidied: true });
      expect(screen.getByText(/Tidied up: Login form is closed/)).toBeTruthy();
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("asks first, naming what would be lost, when the check finds something; closing agrees to exactly that", async () => {
      const { a } = show(merged, actions({ tidyCheck: vi.fn(() => Promise.resolve(lost(2, 1))) }));
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      const ask = await screen.findByRole("alertdialog", { name: "Tidy up Login form?" });
      expect(ask.textContent).toContain("It has 2 uncommitted files and 1 commit that isn't merged.");
      expect(a.tidy).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(a.tidy).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      fireEvent.click(await screen.findByRole("button", { name: "Tidy up anyway" }));
      await waitFor(() => expect(a.tidy).toHaveBeenCalledWith(merged, { uncommitted: 2, unmerged_commits: 1 }));
    });

    it("shows why it couldn't be tidied, and the button is there to try again", async () => {
      const tidy = vi.fn().mockRejectedValueOnce("Its branch is being merged.").mockResolvedValueOnce(true);
      show(merged, actions({ tidy }));
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      await waitFor(() => expect(screen.getByText("Its branch is being merged.")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      await waitFor(() => expect(screen.getByText(/Tidied up: Login form is closed/)).toBeTruthy());
    });

    it("tidies nothing when its thread or branch is gone, though another thread has its short id", async () => {
      const { a } = show(merged, actions({ tidyCheck: vi.fn(() => Promise.resolve(null)) }));
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      await waitFor(() => expect(screen.getByText("Nothing was tidied up: the thread this was for is gone.")).toBeTruthy());
      expect(screen.queryByRole("button")).toBeNull();
      for (const f of [a.tidy, a.closeCheck, a.closeWorker]) expect(f).not.toHaveBeenCalled();
    });

    it("tidies nothing when it goes while the question is read", async () => {
      show(merged, actions({ tidyCheck: vi.fn(() => Promise.resolve(lost(2, 1))), tidy: vi.fn(() => Promise.resolve(false)) }));
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      fireEvent.click(await screen.findByRole("button", { name: "Tidy up anyway" }));
      await waitFor(() => expect(screen.getByText("Nothing was tidied up: the thread this was for is gone.")).toBeTruthy());
    });

    it("offers nothing for a merge that can't say which thread it was", () => {
      show({ ...merged, thread: null });
      expect(screen.getByRole("status").textContent).toContain("Merged lantern/login-form into main.");
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("asks before closing a thread that is still at work", async () => {
      show(merged, actions({ tidyCheck: vi.fn(() => Promise.resolve({ ...lost(0, 0), working: true })) }));
      fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
      expect((await screen.findByRole("alertdialog")).textContent).toContain("Login form is still at work.");
    });

    it("with Ask me, puts the question on the card; with Off it stays a quiet button", () => {
      localStorage.setItem("lantern.tidyAfterMerge", "ask");
      show(merged);
      expect(screen.getByText("Tidy up Login form? It closes the agent and removes its worktree and branch.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Tidy up" }).className).toContain("merge-approve");
      cleanup();
      localStorage.setItem("lantern.tidyAfterMerge", "off");
      show(merged);
      expect(screen.queryByText(/Tidy up Login form\?/)).toBeNull();
      expect(screen.getByRole("button", { name: "Tidy up" }).className).not.toContain("merge-approve");
    });
  });
});

describe("which merges an agent shows", () => {
  const p = (over: Partial<MergeProposal>): MergeProposal => ({ ...proposal, ...over });

  it("shows open ones, and the latest merged one per worker", () => {
    const all = [p({ worker: "w1", status: "merged", branch: "a" }), p({ worker: "w1", status: "merged", branch: "b" }), p({ worker: "w2", status: "open", branch: "c" })];
    expect(visibleProposals(all, null).map((x) => x.branch)).toEqual(["b", "c"]);
  });

  it("leaves out an old merge in a reopened chat once nothing of it is left to tidy, or it can't say whose it was", () => {
    const all = [p({ worker: "past:w1", thread: null, status: "merged", branch: "a" }), p({ worker: "past:b", thread: "b", status: "merged", branch: "b", tidied: true }), p({ worker: "past:c", thread: "c", status: "merged", branch: "c" })];
    expect(visibleProposals(all, null).map((x) => x.branch)).toEqual(["c"]);
  });

  it("keeps the user's not-yet until the lead proposes again, and drops a proposal that changed under them", () => {
    const all = [p({ worker: "w1", status: "declined" }), p({ worker: "w2", status: "open", branch: "c" }), p({ worker: "w3", status: "declined", problem: "It changed.", branch: "d" })];
    expect(visibleProposals(all, null).map((x) => x.worker)).toEqual(["w1", "w2"]);
    expect(visibleProposals(all, "w1").map((x) => x.worker)).toEqual(["w1"]);
    expect(visibleProposals(all, "w3")).toEqual([]);
  });

  it("brings a worker's merge back when the main agent asks again", () => {
    const all = [p({ status: "declined" }), p({ status: "open", branch: "again" })];
    expect(visibleProposals(all, "w1").map((x) => x.branch)).toEqual(["again"]);
  });
});
