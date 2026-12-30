import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialState, type MergeProposal, type State } from "../store";
import { setTidyMode } from "./tidySetting";
import { useAutoTidy } from "./useAutoTidy";

afterEach(() => localStorage.clear());

const proposal = (worker: string, status: MergeProposal["status"]): MergeProposal => ({ worker, thread: `uuid-${worker}`, name: worker, branch: `lantern/${worker}`, into: "main", summary: "", commits: 1, files: [], uncommitted: 0, loose: [], status, problem: null, attempts: 0 });
const slots = (statuses: Record<string, MergeProposal["status"]>, workers: Record<string, State["status"]> = {}): Record<string, State> => ({
  s1: { ...initialState, orchestrator: true, status: "idle", proposals: Object.entries(statuses).map(([w, s]) => proposal(w, s)) },
  ...Object.fromEntries(Object.keys(statuses).map((w) => [w, { ...initialState, status: workers[w] ?? "idle" }])),
});
const check = (uncommitted: number, unmerged_commits: number, working = false) => ({ worker: "w", worktree: true, branch: "b", uncommitted, unmerged_commits, working });
const actions = (over: { tidyCheck?: (p: MergeProposal) => Promise<ReturnType<typeof check> | null> } = {}) => ({ tidyCheck: vi.fn(over.tidyCheck ?? (() => Promise.resolve(check(0, 0)))), tidy: vi.fn((_p: MergeProposal) => Promise.resolve(true)) });
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

describe("tidying up by itself after a merge", () => {
  it("closes the agent of a merge that just went through, when the setting is Automatically and nothing is left to lose", async () => {
    setTidyMode("auto");
    const a = actions();
    const { rerender } = renderHook(({ s }) => useAutoTidy(s, a), { initialProps: { s: slots({ w1: "open" }) } });
    rerender({ s: slots({ w1: "merged" }) });
    await settle();
    expect(a.tidyCheck).toHaveBeenCalledWith(proposal("w1", "merged"));
    expect(a.tidy).toHaveBeenCalledWith(proposal("w1", "merged"));
  });

  it("does nothing on Off or Ask me", async () => {
    for (const mode of ["off", "ask"] as const) {
      setTidyMode(mode);
      const a = actions();
      const { rerender } = renderHook(({ s }) => useAutoTidy(s, a), { initialProps: { s: slots({ w1: "open" }) } });
      rerender({ s: slots({ w1: "merged" }) });
      await settle();
      expect(a.tidyCheck).not.toHaveBeenCalled();
    }
  });

  it("leaves an agent that still has work to lose, and one that is still at work", async () => {
    setTidyMode("auto");
    const a = actions({ tidyCheck: (p) => Promise.resolve(p.worker === "w1" ? check(0, 2) : check(0, 0, true)) });
    const { rerender } = renderHook(({ s }) => useAutoTidy(s, a), { initialProps: { s: slots({ w1: "open", w2: "open" }) } });
    rerender({ s: slots({ w1: "merged", w2: "merged" }, { w2: "running" }) });
    await settle();
    expect(a.tidyCheck).toHaveBeenCalledWith(proposal("w1", "merged"));
    expect(a.tidy).not.toHaveBeenCalled();
  });

  it("doesn't touch merges that were already there when the app started, and acts once per merge", async () => {
    setTidyMode("auto");
    const a = actions();
    const { rerender } = renderHook(({ s }) => useAutoTidy(s, a), { initialProps: { s: slots({ w1: "merged" }) } });
    await settle();
    expect(a.tidyCheck).not.toHaveBeenCalled();
    rerender({ s: slots({ w1: "merged", w2: "merged" }) });
    rerender({ s: slots({ w1: "merged", w2: "merged" }) });
    await settle();
    expect(a.tidyCheck).toHaveBeenCalledTimes(1);
  });

  it("leaves the thread that has the short id of a merge a reopened chat shows again, or whose own thread is gone", async () => {
    setTidyMode("auto");
    const a = actions({ tidyCheck: () => Promise.resolve(null) });
    const { rerender } = renderHook(({ s }) => useAutoTidy(s, a), { initialProps: { s: slots({}) } });
    rerender({ s: slots({ "past:uuid-w1": "merged" }) });
    await settle();
    expect(a.tidyCheck).not.toHaveBeenCalled();
    rerender({ s: slots({ w2: "merged" }) });
    await settle();
    expect(a.tidyCheck).toHaveBeenCalledTimes(1);
    expect(a.tidy).not.toHaveBeenCalled();
  });

  it("stays quiet when the check or the close fails: the card still offers Tidy up", async () => {
    setTidyMode("auto");
    const a = actions({ tidyCheck: () => Promise.reject("gone") });
    const { rerender } = renderHook(({ s }) => useAutoTidy(s, a), { initialProps: { s: slots({ w1: "open" }) } });
    rerender({ s: slots({ w1: "merged" }) });
    await settle();
    expect(a.tidy).not.toHaveBeenCalled();
  });
});
