import { describe, expect, it } from "vitest";
import { answerWords, tapPoint, variationsAnswer, variationsOf } from "./shape";

const two = { title: "Corners", variations: [{ label: "A", width: 10, height: 20 }, { label: "B", note: "rounder", width: 10, height: 20 }] };

describe("variationsOf", () => {
  it("reads 2 to 4 versions with their labels, notes and sizes", () => {
    expect(variationsOf(two)).toEqual({ title: "Corners", variations: [{ label: "A", note: "", width: 10, height: 20 }, { label: "B", note: "rounder", width: 10, height: 20 }] });
  });
  it("is null for anything else", () => {
    for (const input of [null, "x", {}, { title: "t" }, { title: "t", variations: [{ label: "A" }] }, { title: "t", variations: [{ label: "A" }, { nope: 1 }] }, { title: "t", variations: Array.from({ length: 5 }, (_, i) => ({ label: `V${i}` })) }, { variations: two.variations }]) {
      expect(variationsOf(input)).toBeNull();
    }
  });
});

describe("tapPoint", () => {
  const rect = { left: 100, top: 50, width: 200, height: 400 };
  it("is where the tap is on the picture, 0 to 1 from its top left", () => {
    expect(tapPoint(rect, 200, 250)).toEqual({ x: 0.5, y: 0.5 });
    expect(tapPoint(rect, 100, 50)).toEqual({ x: 0, y: 0 });
    expect(tapPoint(rect, 300, 450)).toEqual({ x: 1, y: 1 });
    expect(tapPoint(rect, 125, 100)).toEqual({ x: 0.125, y: 0.125 });
  });
  it("is nothing for a tap outside the picture or a picture with no size", () => {
    expect(tapPoint(rect, 99, 250)).toBeNull();
    expect(tapPoint(rect, 200, 451)).toBeNull();
    expect(tapPoint({ ...rect, width: 0 }, 100, 100)).toBeNull();
    expect(tapPoint(rect, NaN, 100)).toBeNull();
  });
});

describe("variationsAnswer", () => {
  it("carries the pick, the trimmed note and the spot, and leaves out what isn't there", () => {
    expect(JSON.parse(variationsAnswer("use", 1, "  rounder  ", { variation: 1, x: 0.25, y: 0.5 }))).toEqual({ choice: "use", index: 1, note: "rounder", point: { variation: 1, x: 0.25, y: 0.5 } });
    expect(JSON.parse(variationsAnswer("mix", 1, "B's rows with C's corners", null))).toEqual({ choice: "mix", note: "B's rows with C's corners" });
    expect(JSON.parse(variationsAnswer("none", null, "  ", null))).toEqual({ choice: "none" });
  });
});

describe("answerWords", () => {
  it("says what was chosen, and only that", () => {
    expect(answerWords(variationsAnswer("use", 1, "", null), ["A", "B"])).toBe("You picked B");
    expect(answerWords(variationsAnswer("mix", null, "x", null), ["A", "B"])).toBe("You asked for a mix");
    expect(answerWords(variationsAnswer("none", null, "", null), ["A", "B"])).toBe("You picked none of these");
    expect(answerWords(undefined, ["A"])).toBe("Answered");
    expect(answerWords("not json", ["A"])).toBe("Answered");
    expect(answerWords(variationsAnswer("use", 7, "", null), ["A"])).toBe("Answered");
  });
});
