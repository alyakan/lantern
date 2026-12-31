import phone from "../../apple/LanternKit/Sources/LanternDesign/WidgetStyle.swift?raw";
import { describe, expect, it } from "vitest";
import { liveViewStyle, solid } from "./liveViewStyle";

describe("a live view's style", () => {
  it("can't end its own element, and grows with the window's text", () => {
    expect(liveViewStyle()).not.toContain("<");
    expect(liveViewStyle(1)).toContain("html{font-size:14.00px");
    expect(liveViewStyle(1.15)).toContain("html{font-size:16.10px");
  });
  it("is painted, never see-through: the view stands over its own picture", () => {
    expect(liveViewStyle()).toMatch(/--ground:#[0-9a-f]{6};/);
    expect(solid("#ffffff80", "#000000")).toBe("#808080");
    expect(solid("#123456", "#ffffff")).toBe("#123456");
  });
  // What Claude is told it can use (widgets.rs) is there, whichever screen draws it.
  it("has every class and colour the phone's has", () => {
    const classes = (css: string) => new Set([...css.matchAll(/(?:^|[\s>,(}])\.([a-z]+)(?=[\s{>,:.\[)])/g)].map((m) => m[1]));
    const [theirs, ours] = [classes(phone.slice(phone.indexOf("*,*::before"))), classes(liveViewStyle())];
    for (const name of ["card", "row", "grid", "big", "quiet", "good", "bad", "pick", "chips", "segmented"]) {
      expect(theirs, name).toContain(name);
      expect(ours, name).toContain(name);
    }
    const used = new Set([...liveViewStyle().matchAll(/var\(--([a-z0-9-]+)/g)].map((m) => m[1]));
    expect(used).toContain("accent");
    expect(used).toContain("line");
  });
});
