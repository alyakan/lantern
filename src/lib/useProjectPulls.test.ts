import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { api } from "../api";
import type { ProjectPulls } from "../types";
import { forgetKeptPulls, useProjectPulls } from "./useProjectPulls";

vi.mock("../api", () => ({ api: { projectPulls: vi.fn() } }));
const projectPulls = vi.mocked(api.projectPulls);

const list = (title: string): ProjectPulls => ({ github: "o/r", gh: "ready", error: null, viewer: "ada", default_branch: "main", checkouts: [], pulls: [{ number: 1, title, url: "https://github.com/o/r/pull/1", author: "ada", branch: "feat/1", base: "main", fork: false, draft: false, updated_at: "2026-12-08T10:00:00Z", checks: "pass", review: null, mergeable: "MERGEABLE", merge_state: "BLOCKED", comments: 0, review_asked: false, threads_open: 0, threads_waiting: 0, behind: 0 }] });

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(10)));

beforeEach(() => {
  vi.useFakeTimers();
  forgetKeptPulls();
  projectPulls.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useProjectPulls", () => {
  it("shows a project's last list at once when it comes back to it, while it is asked again", async () => {
    projectPulls.mockResolvedValueOnce(list("First"));
    const first = renderHook(() => useProjectPulls("/a"));
    await settle();
    expect(first.result.current.data?.pulls[0].title).toBe("First");
    first.unmount();
    // Back later (the panel was closed, another project's chat was open): the old list shows while GitHub is asked.
    let answer: (d: ProjectPulls) => void = () => {};
    projectPulls.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const again = renderHook(() => useProjectPulls("/a"));
    expect(again.result.current.data?.pulls[0].title).toBe("First");
    expect(again.result.current.loading).toBe(true);
    await act(async () => answer(list("Second")));
    expect(again.result.current.data?.pulls[0].title).toBe("Second");
    expect(again.result.current.loading).toBe(false);
  });

  it("keeps the list when an ask fails, and says why beside it", async () => {
    projectPulls.mockResolvedValueOnce(list("First"));
    const hook = renderHook(() => useProjectPulls("/a"));
    await settle();
    projectPulls.mockRejectedValueOnce("network down");
    act(() => hook.result.current.refresh());
    await settle();
    expect(hook.result.current.data?.pulls[0].title).toBe("First");
    expect(hook.result.current.error).toBe("network down");
  });

  it("says the failure in place of a list only when there was none", async () => {
    projectPulls.mockRejectedValueOnce("network down");
    const hook = renderHook(() => useProjectPulls("/b"));
    await settle();
    expect(hook.result.current.data?.gh).toBe("failed");
    expect(hook.result.current.error).toBeNull();
  });

  it("never keeps a gh that is missing or logged out", async () => {
    projectPulls.mockResolvedValueOnce({ ...list("x"), gh: "logged_out", pulls: [] });
    const first = renderHook(() => useProjectPulls("/c"));
    await settle();
    first.unmount();
    projectPulls.mockReturnValueOnce(new Promise(() => {}));
    expect(renderHook(() => useProjectPulls("/c")).result.current.data).toBeNull();
  });
});
