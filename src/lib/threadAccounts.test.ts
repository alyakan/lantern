import { describe, expect, it } from "vitest";
import { lineOf, moveWords, type Behind } from "./threadAccounts";

const name = (id: string) => (id === "work" ? "Work" : "the default login");
const threads = [
  { slot: "a", name: "Login form" },
  { slot: "b", name: "API docs" },
  { slot: "c", name: "Tests" },
];
const busy: Behind = { on: "", why: "busy" };
const failed: Behind = { on: "", why: "failed", error: "Not signed in" };
const words = (behind: Record<string, Behind>, moved = true, of = threads) => moveWords({ to: "work", threads: of, behind, moved, name });

describe("what a coordinator says about its threads' account", () => {
  it("says they all moved", () => {
    expect(words({})).toEqual({ text: "Moved to Work, with all 3 of its threads.", failed: false });
    expect(words({}, true, threads.slice(0, 1))).toEqual({ text: "Moved to Work, with its thread.", failed: false });
  });

  it("names the busy ones and when they move", () => {
    expect(words({ a: busy })!.text).toBe("Moved to Work. “Login form” is busy and moves to Work as soon as it's done.");
    expect(words({ a: busy, b: busy })!.text).toBe("Moved to Work. “Login form” and “API docs” are busy and move to Work as soon as they're done.");
  });

  it("names the one that couldn't move, where it still is, and why", () => {
    expect(words({ b: failed })).toEqual({ text: "Moved to Work. “API docs” couldn't move to Work and is still on the default login: Not signed in. Try it again in Threads.", failed: true });
  });

  it("says nothing of a chat that joined a coordinator and followed it at once", () => {
    expect(words({}, false)).toBeNull();
    expect(words({ a: busy }, false)!.text).toBe("“Login form” is busy and moves to Work as soon as it's done.");
  });

  it("says on a thread's row which account it is on", () => {
    expect(lineOf(busy, "work", name)).toEqual({ text: "Still on the default login. It moves to Work as soon as it's done.", failed: false });
    expect(lineOf({ on: "", why: "moving" }, "work", name)).toEqual({ text: "Moving to Work…", failed: false });
    expect(lineOf(failed, "work", name)).toEqual({ text: "Still on the default login. It couldn't move to Work: Not signed in.", failed: true });
  });
});
