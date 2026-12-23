import { describe, expect, it } from "vitest";
import { modelLabel, optionName, optionNames } from "./models";

describe("modelLabel", () => {
  it("turns model ids into short names", () => {
    expect(modelLabel("claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelLabel("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
    expect(modelLabel("claude-sonnet-5")).toBe("Sonnet 5");
    expect(modelLabel("claude-opus-5-5[1m]")).toBe("Opus 5.5 [1m]");
  });

  it("leaves anything else alone", () => {
    expect(modelLabel("some-proxy-model")).toBe("some-proxy-model");
  });
});

describe("optionName", () => {
  const opt = (value: string, display_name: string, resolved_model = "", description = "") => ({ value, display_name, resolved_model, description });

  it("keeps a display name that carries its version", () => {
    expect(optionName(opt("opus", "Opus 5.6", "claude-opus-5-6"))).toBe("Opus 5.6");
  });

  it("adds the version a bare family name lacks, from the id it resolves to", () => {
    expect(optionName(opt("opus", "Opus", "claude-opus-5-6"))).toBe("Opus 5.6");
    expect(optionName(opt("sonnet", "Sonnet", "claude-sonnet-5-5"))).toBe("Sonnet 5.5");
  });

  it("reads an id given as the value, or as the only name", () => {
    expect(optionName(opt("claude-opus-5-6", "", ""))).toBe("Opus 5.6");
    expect(optionName(opt("claude-opus-5-5", "Opus", ""))).toBe("Opus 5.5");
  });

  it("falls back to the version the description opens with", () => {
    expect(optionName(opt("opus", "Opus", "", "Opus 4.5 · Most capable for complex work"))).toBe("Opus 4.5");
    expect(optionName(opt("opus", "Opus", "", "Most capable"))).toBe("Opus");
  });

  it("doesn't take the context window's size for a version", () => {
    expect(optionName(opt("opus[1m]", "Opus (1M context)", "claude-opus-5-6[1m]"))).toBe("Opus 5.6 [1m]");
  });

  it("leaves another provider's names alone", () => {
    expect(optionName(opt("gpt-6.1-sol", "GPT-6.1-Sol", "gpt-6.1-sol"))).toBe("GPT-6.1-Sol");
  });
});

describe("optionNames", () => {
  it("tells two Opus versions apart", () => {
    const names = optionNames([
      { value: "opus", display_name: "Opus", resolved_model: "claude-opus-5-6" },
      { value: "claude-opus-5-5", display_name: "Opus", resolved_model: "claude-opus-5-5" },
    ]);
    expect(names).toEqual(["Opus 5.6", "Opus 5.5"]);
  });

  it("adds the id when two would still read the same", () => {
    const names = optionNames([
      { value: "opus", display_name: "Opus 5.6", resolved_model: "claude-opus-5-6" },
      { value: "claude-opus-5-6", display_name: "Opus 5.6", resolved_model: "claude-opus-5-6" },
    ]);
    expect(names).toEqual(["Opus 5.6 (opus)", "Opus 5.6 (claude-opus-5-6)"]);
  });
});
