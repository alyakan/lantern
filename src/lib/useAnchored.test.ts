import { describe, expect, it } from "vitest";
import { placeMenu, type Anchor } from "./useAnchored";

const VIEW = { width: 1000, height: 800 };
const at = (left: number, top: number, width = 24, height = 24): Anchor => ({ left, top, right: left + width, bottom: top + height });

describe("where a sidebar menu goes", () => {
  it("is under what it opened from, from the same left edge", () => {
    expect(placeMenu(at(260, 100), { width: 200, height: 120 }, VIEW, "below")).toMatchObject({ left: 260, top: 128 });
  });

  it("goes over it when there is no room under it", () => {
    expect(placeMenu(at(260, 740), { width: 200, height: 120 }, VIEW, "below")).toMatchObject({ left: 260, top: 616 });
  });

  it("stays inside the window, and says how high it may be when neither side has room", () => {
    expect(placeMenu(at(950, 100), { width: 200, height: 120 }, VIEW, "below").left).toBe(792);
    const cut = placeMenu(at(20, 300), { width: 200, height: 900 }, VIEW, "below");
    expect(cut.top).toBe(328);
    expect(cut.top + cut.maxHeight).toBeLessThanOrEqual(VIEW.height);
  });

  it("opens beside a row, level with it, and moves up when it would leave the window", () => {
    expect(placeMenu(at(16, 150, 270, 32), { width: 460, height: 300 }, VIEW, "beside")).toMatchObject({ left: 282, top: 150 });
    expect(placeMenu(at(16, 700, 270, 32), { width: 460, height: 300 }, VIEW, "beside").top).toBe(492);
  });
});
