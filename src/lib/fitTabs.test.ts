import { describe, expect, it } from "vitest";
import { fitTabs } from "./fitTabs";

// Threads, Suggested, Changes, Pull requests, with 2px between them.
const widths = [76, 92, 85, 113];

describe("which tabs don't fit", () => {
  it("keeps them all when there is room", () => {
    expect(fitTabs(widths, 0, 400, 2)).toEqual([]);
  });

  it("puts the ones at the end away when there isn't, whole, never cut", () => {
    expect(fitTabs(widths, 0, 300, 2)).toEqual([3]);
    expect(fitTabs(widths, 0, 180, 2)).toEqual([2, 3]);
  });

  it("leaves the others where they are when another tab that fits is picked", () => {
    for (const selected of [0, 1, 2]) expect(fitTabs(widths, selected, 300, 2)).toEqual([3]);
  });

  it("always keeps the picked tab, taking the place of the last one that fitted", () => {
    expect(fitTabs(widths, 3, 300, 2)).toEqual([2]);
    expect(fitTabs(widths, 3, 120, 2)).toEqual([0, 1, 2]);
  });

  it("keeps a tab that was brought in when one beside it is picked, and gives its place to the next one brought in", () => {
    expect(fitTabs(widths, 0, 300, 2, 3)).toEqual([2]);
    expect(fitTabs(widths, 2, 300, 2, 3)).toEqual([3]);
    // Room for them all again: it changes nothing.
    expect(fitTabs(widths, 0, 400, 2, 3)).toEqual([]);
  });

  it("hides nothing before the window has laid it out", () => {
    expect(fitTabs([0, 0, 0], 0, 300, 2)).toEqual([]);
    expect(fitTabs(widths, 0, 0, 2)).toEqual([]);
  });
});
