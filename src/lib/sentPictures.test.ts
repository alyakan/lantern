import { beforeEach, describe, expect, it, vi } from "vitest";
import { BUDGET, fetchSent, forgetSent, holdSent, keepSent, peekSent } from "./sentPictures";

const png = (data: string) => ({ media_type: "image/png", data });
const RECORD = "c9138a94-6e44-4ee3-86a0-3c7248384dae";

beforeEach(() => forgetSent());

describe("the pictures of sent messages", () => {
  it("are there at once for one sent from this window", () => {
    keepSent(RECORD, [png("AAAA"), png("BBBB")]);
    expect(peekSent(RECORD)?.map((p) => p?.data)).toEqual(["AAAA", "BBBB"]);
    expect(peekSent(RECORD)?.[0]?.url).toBeTruthy();
  });

  it("are read once from the chat's transcript, however many ask at once", async () => {
    const get = vi.fn().mockResolvedValue([png("AAAA"), null]);
    const [a, b] = await Promise.all([fetchSent("s1", RECORD, get), fetchSent("s1", RECORD, get)]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("s1", RECORD);
    expect(a).toBe(b);
    expect(a.map((p) => p?.data ?? null)).toEqual(["AAAA", null]);
  });

  it("can be asked for again after a failure", async () => {
    const get = vi.fn().mockRejectedValueOnce(new Error("not written yet")).mockResolvedValue([png("AAAA")]);
    await expect(fetchSent("s1", RECORD, get)).rejects.toThrow();
    await expect(fetchSent("s1", RECORD, get)).resolves.toHaveLength(1);
  });

  it("are let go past a budget, oldest first, but never while one is on screen", () => {
    const big = png("A".repeat(Math.ceil(BUDGET / 3) - 8));
    const has = (record: string) => peekSent(record) !== undefined;
    keepSent("first", [big]);
    const release = holdSent("first");
    for (const record of ["second", "third", "fourth"]) keepSent(record, [big]);
    expect([has("first"), has("second"), has("fourth")]).toEqual([true, false, true]);
    release();
    for (const record of ["fifth", "sixth", "seventh"]) keepSent(record, [big]);
    expect([has("first"), has("seventh")]).toEqual([false, true]);
  });
});
