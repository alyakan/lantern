import { describe, expect, it } from "vitest";
import { initialState, type State } from "../store";
import { CLAUDE_CAPABILITIES } from "./provider";
import { contextShare, windowOf, withEndpointWindows } from "./contextShare";

const chat = (over: Partial<State>): State => ({ ...initialState, ...over });

describe("windowOf: what a chat's context window is, and when nothing says", () => {
  it("is the window the CLI reported for the chat", () => {
    expect(windowOf(chat({ model: "claude-sonnet-5-5", contextWindow: 200_000, contextUsed: 10_000 }))).toBe(200_000);
  });

  it("is not guessed: no report, no known model window, no 1M name means null", () => {
    expect(windowOf(chat({ model: "claude-sonnet-5-5", contextWindow: null, contextUsed: 10_000 }))).toBeNull();
    expect(windowOf(chat({ model: null, contextWindow: null, contextUsed: 10_000 }))).toBeNull();
  });

  it("uses what another chat on the same model has said, before this one's first turn ends", () => {
    expect(windowOf(chat({ model: "claude-opus-5-5[1m]", contextWindow: null, contextUsed: 300_000 }), { "claude-opus-5-5[1m]": 1_000_000 })).toBe(1_000_000);
    // Not another model's.
    expect(windowOf(chat({ model: "claude-sonnet-5-5", contextWindow: null, contextUsed: 10_000 }), { "claude-opus-5-5[1m]": 1_000_000 })).toBeNull();
  });

  it("takes the model's own 1M name as saying so", () => {
    expect(windowOf(chat({ model: "claude-opus-5-5[1m]", contextWindow: null, contextUsed: 300_000 }))).toBe(1_000_000);
  });

  it("prefers the model's window to an older chat-wide one (the model changed since)", () => {
    expect(windowOf(chat({ model: "claude-opus-5-5[1m]", contextWindow: 200_000, contextUsed: 10_000 }), { "claude-opus-5-5[1m]": 1_000_000 })).toBe(1_000_000);
  });

  it("doesn't say a window the chat already holds more than: that one is wrong", () => {
    expect(windowOf(chat({ model: "m", contextWindow: 200_000, contextUsed: 312_000 }))).toBeNull();
  });
});

describe("contextShare", () => {
  it("is null before the first reply", () => {
    expect(contextShare(chat({ contextUsed: null, contextWindow: 200_000 }))).toBeNull();
    expect(contextShare(undefined)).toBeNull();
  });

  it("has a percent and a warning level when the window is known", () => {
    expect(contextShare(chat({ contextUsed: 100_000, contextWindow: 200_000 }))).toEqual({ used: 100_000, window: 200_000, percent: 50, level: null });
    expect(contextShare(chat({ contextUsed: 160_000, contextWindow: 200_000 }))).toMatchObject({ percent: 80, level: "warn" });
    expect(contextShare(chat({ contextUsed: 190_000, contextWindow: 200_000 }))).toMatchObject({ percent: 95, level: "full" });
  });

  it("has only the tokens, no percent and no warning, when nothing says what the window is", () => {
    expect(contextShare(chat({ model: "claude-sonnet-5-5", contextUsed: 312_000, contextWindow: null }))).toEqual({ used: 312_000, window: null, percent: null, level: null });
  });
});

describe("withEndpointWindows", () => {
  const pc = { models: ["qwen4"], endpoint: { id: "pc", name: "PC", context_tokens: 98_304 } };
  const on = (id: string, model: string) => chat({ model, contextUsed: 10_000, provider: { id, capabilities: CLAUDE_CAPABILITIES } });

  it("has an endpoint's models at the size the user gave it, in place of what was known for that endpoint", () => {
    const known = withEndpointWindows({ "gateway:pc qwen4": 1_000_000, "claude-opus-5-5": 1_000_000 }, [pc]);
    expect(windowOf(on("gateway:pc", "qwen4"), known)).toBe(98_304);
    expect(windowOf(on("claude", "claude-opus-5-5"), known)).toBe(1_000_000);
  });

  it("keeps apart a name that Claude or another endpoint has too", () => {
    const known = withEndpointWindows({ "claude-opus-5-5": 1_000_000 }, [{ ...pc, models: ["claude-opus-5-5"] }, { models: ["claude-opus-5-5"], endpoint: { id: "other", name: "Other", context_tokens: 200_000 } }]);
    expect(windowOf(on("gateway:pc", "claude-opus-5-5"), known)).toBe(98_304);
    expect(windowOf(on("gateway:other", "claude-opus-5-5"), known)).toBe(200_000);
    expect(windowOf(on("claude", "claude-opus-5-5"), known)).toBe(1_000_000);
    expect(windowOf(chat({ model: "claude-opus-5-5", contextUsed: 10_000 }), known)).toBe(1_000_000);
  });

  it("is the same object when there is nothing to say", () => {
    const known = { "gateway:pc qwen4": 98_304 };
    expect(withEndpointWindows(known, [pc, { models: ["claude-opus-5-5"] }, { models: ["gpt-5"], endpoint: { id: "o", name: "O", context_tokens: null } }])).toBe(known);
  });
});
