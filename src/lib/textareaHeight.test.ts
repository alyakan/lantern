import { describe, expect, it } from "vitest";
import { textareaHeight } from "./textareaHeight";

describe("textareaHeight", () => {
  it("rounds WebKit's whole-pixel scrollHeight up to whole lines, at every text size", () => {
    // Small, Default and Large: 12.15, 13.5 and 15.525px at line-height 1.5. WebKit reports the floor of each.
    for (const lh of [18.225, 20.25, 23.2875]) {
      for (const lines of [1, 2, 3, 5]) expect(textareaHeight(Math.floor(lines * lh), lh, 200)).toBeCloseTo(lines * lh, 6);
    }
  });

  it("keeps a height that is already whole", () => {
    expect(textareaHeight(60, 20, 200)).toBe(60);
  });

  it("never goes past the most it may grow, where the text scrolls", () => {
    expect(textareaHeight(450, 20.25, 200)).toBe(200);
  });

  it("falls back to scrollHeight when the line height isn't a number (line-height: normal)", () => {
    expect(textareaHeight(37, NaN, 200)).toBe(37);
    expect(textareaHeight(37, 0, 200)).toBe(37);
  });
});
