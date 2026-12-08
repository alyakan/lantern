import { describe, expect, it } from "vitest";
import { DEFAULT_PINNED, migratePinnedTabs, migrateTab, pinNewTabs, validPinned } from "./reviewTabs";

describe("migrateTab", () => {
  it("sends Summary and Map to Plan, and the tabs that left the pane (and anything unknown) to Changes", () => {
    expect(["summary", "map"].map(migrateTab)).toEqual(["plan", "plan"]);
    expect(["activity", "agents", "storage", "x", ""].map(migrateTab)).toEqual(["changes", "changes", "changes", "changes", "changes"]);
    expect(["files", "tests", "checks", "network", "dashboard"].map(migrateTab)).toEqual(["files", "tests", "checks", "network", "dashboard"]);
  });
});

describe("validPinned", () => {
  it("keeps the saved order, dropping unknown names and repeats", () => {
    expect(validPinned(["network", "storage", "plan", "network", 4, null, "changes"])).toEqual(["network", "plan", "changes"]);
  });

  it("is the default when nothing usable was saved", () => {
    for (const bad of [undefined, null, "plan", 1, {}, [], ["activity"], [1, 2]]) expect(validPinned(bad)).toEqual(DEFAULT_PINNED);
    expect(DEFAULT_PINNED).toEqual(["changes", "files", "plan", "pulls"]);
  });
});

describe("tabs added since the pins were saved", () => {
  it("are pinned once, and stay unpinned after that", () => {
    expect(pinNewTabs(["network", "plan"], [])).toEqual({ pinned: ["network", "plan", "pulls"], seen: ["pulls"] });
    expect(pinNewTabs(["network", "pulls"], [])).toEqual({ pinned: ["network", "pulls"], seen: ["pulls"] });
    expect(pinNewTabs(["network"], ["pulls"])).toBeNull();
  });

  it("are pinned in what was saved at start, and a first start just notes them", () => {
    localStorage.clear();
    migratePinnedTabs();
    expect(localStorage.getItem("review.tabs")).toBeNull();
    expect(JSON.parse(localStorage.getItem("review.tabs.seen")!)).toEqual(["pulls"]);
    localStorage.clear();
    localStorage.setItem("review.tabs", JSON.stringify(["files"]));
    migratePinnedTabs();
    expect(JSON.parse(localStorage.getItem("review.tabs")!)).toEqual(["files", "pulls"]);
    localStorage.setItem("review.tabs", JSON.stringify(["files"]));
    migratePinnedTabs();
    expect(JSON.parse(localStorage.getItem("review.tabs")!)).toEqual(["files"]);
    localStorage.clear();
  });
});
