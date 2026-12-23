import { describe, expect, it } from "vitest";
import { heldMidTurn, waitsForTurnEnd } from "./midTurn";

describe("heldMidTurn: whether a message for a working chat waits for its turn to end", () => {
  const nothing = { switching: false, planPaused: false, provider: "claude" };

  it("goes at once to Claude Code, on Anthropic or on an endpoint", () => {
    expect(heldMidTurn(nothing)).toBe(false);
    expect(heldMidTurn({ ...nothing, provider: "gateway:deepseek" })).toBe(false);
  });

  it("waits while the chat's settings are to change, or the plan's limit holds it", () => {
    expect(heldMidTurn({ ...nothing, switching: true })).toBe(true);
    expect(heldMidTurn({ ...nothing, planPaused: true })).toBe(true);
  });

  it("waits on Codex and Gemini, which would queue it behind the turn and drop it on Stop", () => {
    for (const provider of ["codex", "gemini", "antigravity"]) expect(heldMidTurn({ ...nothing, provider })).toBe(true);
  });
});

describe("waitsForTurnEnd: a command is a turn of its own", () => {
  it("is true of a slash command", () => {
    for (const t of ["/clear", "/compact", "/model opus", "/superpowers:brainstorming the queue"]) expect(waitsForTurnEnd(t)).toBe(true);
  });

  it("is false of words, and of a path that starts them", () => {
    for (const t of ["add tests", "/Users/you/app/x.ts is wrong", "run /compact later"]) expect(waitsForTurnEnd(t)).toBe(false);
  });
});
