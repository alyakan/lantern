import { describe, expect, it } from "vitest";
import { isHex } from "./color";
import { CLAUDE_DARK_PICKS, CLAUDE_LIGHT_PICKS, DARK_PICKS, DARK_SHADES, DEEP_PICKS, LIGHT_PICKS, NEUTRAL_DARK_PICKS, NEUTRAL_LIGHT_PICKS, PALETTES, THEMES, isDarkShade, isPalette, isThemeId, schemeOf } from "./themes";

describe("the themes", () => {
  it("lists Follow macOS, Light and Dark, and nothing else", () => {
    expect(THEMES.map((t) => t.id)).toEqual(["system", "light", "dark"]);
    expect(THEMES.every((t) => t.label)).toBe(true);
  });

  it("says which is dark and which light", () => {
    const scheme = Object.fromEntries(THEMES.map((t) => [t.id, t.scheme]));
    expect(scheme).toEqual({ system: null, light: "light", dark: "dark" });
  });

  it("takes a theme that has gone (a preset or Custom) for no theme at all", () => {
    expect(isThemeId("dark")).toBe(true);
    for (const gone of ["nord", "terminal", "fallout", "posthog", "paper", "custom", "neon", undefined, null, 7]) expect(isThemeId(gone), String(gone)).toBe(false);
  });

  it("has two darks, warm charcoal first", () => {
    expect(DARK_SHADES.map((s) => s.id)).toEqual(["warm", "deep"]);
    expect(isDarkShade("deep")).toBe(true);
    for (const no of ["black", "dark", null, 3]) expect(isDarkShade(no), String(no)).toBe(false);
  });

  it("has three sets of colours, Lantern's own first", () => {
    expect(PALETTES.map((p) => p.label)).toEqual(["Paper & Clay", "Claude (warm)", "Claude (neutral)"]);
    expect(isPalette("claude")).toBe(true);
    for (const no of ["nord", "deep", null, 3]) expect(isPalette(no), String(no)).toBe(false);
  });

  it("resolves a theme to light or dark, system by macOS", () => {
    expect(schemeOf("system", true)).toBe("dark");
    expect(schemeOf("system", false)).toBe("light");
    expect(schemeOf("light", true)).toBe("light");
    expect(schemeOf("dark", false)).toBe("dark");
  });

  it("gives each swatch hex colours, clay for both", () => {
    for (const picks of [LIGHT_PICKS, DARK_PICKS, DEEP_PICKS]) {
      for (const [name, value] of Object.entries(picks)) expect(isHex(value), name).toBe(true);
      expect(picks.accent).toBe("#bb5a38");
    }
    // The Claude app's clay is a brighter one.
    for (const picks of [CLAUDE_LIGHT_PICKS, CLAUDE_DARK_PICKS]) {
      for (const [name, value] of Object.entries(picks)) expect(isHex(value), name).toBe(true);
      expect(picks.accent).toBe("#c6613f");
    }
    // Its neutral look has the blue of its badges instead.
    for (const picks of [NEUTRAL_LIGHT_PICKS, NEUTRAL_DARK_PICKS]) {
      for (const [name, value] of Object.entries(picks)) expect(isHex(value), name).toBe(true);
      expect(picks.accent).toBe("#257de0");
    }
  });
});
