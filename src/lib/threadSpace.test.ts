import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { ThreadSpace } from "../types";
import { spaceText, useThreadSpace } from "./threadSpace";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const cleared: ThreadSpace = { cleared: 16_200_000_000 };

it("says what was cleared, in words", () => {
  expect(spaceText(cleared)).toBe("Cleared 16 GB of build files");
  expect(spaceText({ cleared: 640_000_000 })).toBe("Cleared 640 MB of build files");
});

describe("useThreadSpace", () => {
  it("asks for the chat's threads, again when the backend says so or a thread changes, and never shows another chat's", async () => {
    let changed = () => {};
    vi.spyOn(api, "onRestsChanged").mockImplementation((cb) => ((changed = cb), Promise.resolve(() => {})));
    const ask = vi.spyOn(api, "threadSpace").mockResolvedValue({ w1: cleared });
    const { result, rerender } = renderHook(({ lead, key }) => useThreadSpace(lead, key), { initialProps: { lead: "s1", key: "w1:asleep" } });
    await waitFor(() => expect(result.current).toEqual({ w1: cleared }));
    ask.mockResolvedValue({});
    await act(async () => changed());
    expect(result.current).toEqual({});
    ask.mockReturnValue(new Promise(() => {}));
    rerender({ lead: "s1", key: "w1:busy" });
    expect(ask).toHaveBeenCalledTimes(3);
    rerender({ lead: "s2", key: "w7:idle" });
    expect(ask).toHaveBeenLastCalledWith("s2");
    expect(result.current).toEqual({});
  });

  it("asks nothing for a chat with no threads, and says nothing when it can't be read", async () => {
    vi.spyOn(api, "onRestsChanged").mockResolvedValue(() => {});
    const ask = vi.spyOn(api, "threadSpace").mockRejectedValue("no");
    const { result, rerender } = renderHook(({ key }) => useThreadSpace("s1", key), { initialProps: { key: "" } });
    expect(ask).not.toHaveBeenCalled();
    rerender({ key: "w1:idle" });
    await act(async () => {});
    expect(result.current).toEqual({});
  });
});
