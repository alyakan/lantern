import { describe, expect, it } from "vitest";
import type { ChatItem } from "../store";
import { timeBreaks } from "./timeBreaks";

const MIN = 60_000;
const start = new Date(2026, 8, 29, 12, 0).getTime();
const you = (id: string, min?: number, more = {}): ChatItem => ({ type: "user", id, text: id, ...(min !== undefined && { at: start + min * MIN }), ...more });
const said = (id: string, min?: number): ChatItem => ({ type: "assistant", id, text: id, ...(min !== undefined && { at: start + min * MIN }) });
const over = (...items: ChatItem[]) => [...timeBreaks(items).keys()];

describe("which messages have the time over them", () => {
  it("is the first, and one after a quarter of an hour's rest", () => {
    expect(over(you("a", 0), said("r", 1), you("b", 15), said("s", 16), you("c", 31))).toEqual(["a", "c"]);
  });

  it("counts the rest from Claude's last words, so a long turn is none", () => {
    expect(over(you("a", 0), said("r", 50), you("b", 52))).toEqual(["a"]);
  });

  it("is the first of a new day, however soon it comes", () => {
    expect(over(you("a", 11 * 60 + 58), you("b", 12 * 60 + 1))).toEqual(["a", "b"]);
  });

  it("is not a message sent before the words it is listed under", () => {
    expect(over(you("a", 0), said("r", 12 * 60 + 5), you("b", 11 * 60))).toEqual(["a"]);
  });

  it("is not guessed where no time is known", () => {
    expect(over(you("a"), said("r"), you("b", 3), you("c", 90, { from: "lead" }))).toEqual(["b"]);
  });
});
