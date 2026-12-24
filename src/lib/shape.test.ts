import { describe, expect, it } from "vitest";
import { answerWords, KEEP_ANSWER, knobShown, knobsOf, knobStep, tapPoint, variationsAnswer, variationsOf } from "./shape";

const two = { title: "Corners", variations: [{ label: "A", width: 10, height: 20 }, { label: "B", note: "rounder", width: 10, height: 20 }] };

describe("variationsOf", () => {
  it("reads 2 to 4 versions with their labels, notes and sizes", () => {
    expect(variationsOf(two)).toEqual({ title: "Corners", variations: [{ label: "A", note: "", width: 10, height: 20 }, { label: "B", note: "rounder", width: 10, height: 20 }] });
  });
  it("reads a card that also says which running app shows a version (with or without a device's address)", () => {
    const shown = { title: "Corners", variations: [{ label: "A", note: "", width: 10, height: 20 }, { label: "B", note: "rounder", width: 10, height: 20 }] };
    expect(variationsOf({ ...two, running: { app: "com.example.App", variation: 1 } })).toEqual(shown);
    expect(variationsOf({ ...two, running: { app: "com.example.App", variation: 1, host: "192.168.1.5", port: 5000 } })).toEqual(shown);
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

describe("knobsOf", () => {
  const card = { title: "Card", app: "Tweaks Example", tweaks: [{ id: "Card radius", kind: "number", min: 4, max: 32, default: 18, value: 20 }, { id: "Haptic strength", kind: "haptic", min: 0.1, max: 1, default: 0.6, value: 0.6 }] };
  it("reads the app's name and each knob with its range and where it is", () => {
    expect(knobsOf(card)).toMatchObject({ title: "Card", app: "Tweaks Example", tweaks: card.tweaks, instructions: "", hints: {}, animations: [], preview: false });
  });
  it("leaves out a knob that isn't a number or has no range, and is null when none is left", () => {
    const bad = [{ id: "x", kind: "number", min: 0, max: "big", default: 0, value: 0 }, { id: "y", min: 5, max: 5, default: 5, value: 5 }, { id: "z", min: 0, max: 1, default: 0, value: NaN }];
    expect(knobsOf({ ...card, tweaks: [...bad, card.tweaks[0]] })?.tweaks.map((k) => k.id)).toEqual(["Card radius"]);
    for (const input of [null, "x", {}, { title: "t" }, { title: "t", app: "a", tweaks: [] }, { ...card, tweaks: bad }]) {
      expect(knobsOf(input)).toBeNull();
    }
  });
  it("keeps a value inside the range it was shown with", () => {
    expect(knobsOf({ ...card, tweaks: [{ ...card.tweaks[0], value: 99 }] })?.tweaks[0].value).toBe(32);
  });
});

describe("knob display", () => {
  it("steps a whole number for wide ranges and hundredths for narrow ones", () => {
    expect(knobStep({ min: 4, max: 32 })).toBe(1);
    expect(knobStep({ min: 0, max: 0.6 })).toBe(0.01);
    expect(knobStep({ min: 0.1, max: 1 })).toBe(0.01);
  });
  it("shows a value with as many decimals as its step", () => {
    expect(knobShown({ min: 4, max: 32 }, 18)).toBe("18");
    expect(knobShown({ min: 0, max: 0.6 }, 0.25)).toBe("0.25");
    expect(knobShown({ min: 0, max: 0.6 }, 0.3)).toBe("0.30");
  });
});

describe("keeping knobs", () => {
  it("says only that it keeps: the values come from the app, never from the card", () => {
    expect(JSON.parse(KEEP_ANSWER)).toEqual({ choice: "keep" });
  });
  it("words the saved answer", () => {
    expect(answerWords(KEEP_ANSWER, [])).toBe("You kept the animation");
  });
});
