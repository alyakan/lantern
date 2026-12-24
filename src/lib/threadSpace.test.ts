import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { Chats } from "../sessions";
import type { ThreadSpace } from "../types";
import { openFolders, spaceText, useThreadSpace } from "./threadSpace";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const cleared: ThreadSpace = { cleared: 16_200_000_000, offer: null, aside: null };

describe("what a thread's worktree takes, in words", () => {
  it("says what was cleared, what can go, or both", () => {
    expect(spaceText(cleared)).toBe("Cleared 16 GB of build files");
    expect(spaceText({ cleared: 0, offer: { bytes: 1_240_000_000, ignored: [] }, aside: null })).toBe("Merged, its worktree takes 1.2 GB");
    expect(spaceText({ cleared: 640_000_000, offer: { bytes: 26_000_000, ignored: [] }, aside: null })).toBe("Cleared 640 MB of build files · Merged, its worktree takes 26 MB");
  });
});

it("knows the places of every open chat, the sleeping ones too: its folder, and the worktree it was put in", () => {
  const entered = [{ type: "tool", name: "mcp__lantern__enter_worktree", status: "done", summary: "login-form-w1" }];
  const slots = {
    s1: { folder: "/p", status: "idle", sessionId: "a", items: [] },
    u1: { folder: "/wt", status: "asleep", sessionId: null, items: [] },
    n1: { folder: null, status: "idle", sessionId: null, items: [] },
    // Asleep, its slot in the backend is gone: what Lantern saved for its session says where it was, else its transcript does.
    u2: { folder: "/p", status: "asleep", sessionId: "b", items: [] },
    u3: { folder: "/p", status: "asleep", sessionId: "c", items: entered },
    // The user took it out again.
    u4: { folder: "/p", status: "asleep", sessionId: "d", items: entered },
  };
  expect(openFolders({ slots } as unknown as Chats, { b: "/wt", d: "" })).toEqual({ s1: ["/p"], u1: ["/wt"], u2: ["/p", "/wt"], u3: ["/p", "login-form-w1"], u4: ["/p"] });
});

describe("useThreadSpace", () => {
  it("asks for the chat's threads, again when the backend says so or a thread changes, and never shows another chat's", async () => {
    let changed = () => {};
    vi.spyOn(api, "onRestsChanged").mockImplementation((cb) => ((changed = cb), Promise.resolve(() => {})));
    const ask = vi.spyOn(api, "threadSpace").mockResolvedValue({ w1: cleared });
    const { result, rerender } = renderHook(({ lead, key, folders }) => useThreadSpace(lead, key, folders), { initialProps: { lead: "s1", key: "w1:asleep", folders: { s1: ["/p"] } as Record<string, string[]> } });
    await waitFor(() => expect(result.current).toEqual({ w1: cleared }));
    ask.mockResolvedValue({});
    await act(async () => changed());
    expect(result.current).toEqual({});
    ask.mockReturnValue(new Promise(() => {}));
    rerender({ lead: "s1", key: "w1:busy", folders: { s1: ["/p"] } });
    expect(ask).toHaveBeenCalledTimes(3);
    // A chat opened in some folder: maybe one of these worktrees.
    rerender({ lead: "s1", key: "w1:busy", folders: { s1: ["/p"], u1: ["/wt"] } });
    expect(ask).toHaveBeenLastCalledWith("s1", { s1: ["/p"], u1: ["/wt"] });
    rerender({ lead: "s2", key: "w7:idle", folders: {} });
    expect(ask).toHaveBeenLastCalledWith("s2", {});
    expect(ask).toHaveBeenCalledTimes(5);
    expect(result.current).toEqual({});
  });

  it("asks nothing for a chat with no threads, and says nothing when it can't be read", async () => {
    vi.spyOn(api, "onRestsChanged").mockResolvedValue(() => {});
    const ask = vi.spyOn(api, "threadSpace").mockRejectedValue("no");
    const { result, rerender } = renderHook(({ key }) => useThreadSpace("s1", key, {}), { initialProps: { key: "" } });
    expect(ask).not.toHaveBeenCalled();
    rerender({ key: "w1:idle" });
    await act(async () => {});
    expect(result.current).toEqual({});
  });
});
