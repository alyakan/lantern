import { describe, expect, it } from "vitest";
import { contrast } from "./color";
import { FALLBACK_TOKENS, monacoTheme, syntaxFor } from "./monacoTheme";

const dark = FALLBACK_TOKENS.dark;
const light = FALLBACK_TOKENS.light;

describe("monacoTheme", () => {
  it("takes the editor's background, gutter and line numbers from the page's tokens", () => {
    const t = monacoTheme(dark, true, syntaxFor(true));
    expect(t.base).toBe("vs-dark");
    expect(t.colors["editor.background"]).toBe(dark.pane);
    expect(t.colors["editorGutter.background"]).toBe(dark.pane);
    expect(t.colors["editorLineNumber.foreground"]).toBe(dark.faint);
    expect(t.colors["editorLineNumber.activeForeground"]).toBe(dark.muted);
    expect(monacoTheme(light, false, syntaxFor(false)).base).toBe("vs");
  });

  it("tints the diff with the theme's own green and red, faintly", () => {
    const t = monacoTheme({ ...dark, add: "#00ff00", del: "#ff0000" }, true, syntaxFor(true));
    expect(t.colors["diffEditor.insertedTextBackground"]).toMatch(/^#00ff00[0-9a-f]{2}$/);
    expect(t.colors["diffEditor.removedTextBackground"]).toMatch(/^#ff0000[0-9a-f]{2}$/);
    // Faint: well under a quarter opacity.
    expect(parseInt(t.colors["diffEditor.insertedLineBackground"].slice(7), 16)).toBeLessThan(64);
  });

  it("makes the selection a wash of the text colour, and find clay", () => {
    const t = monacoTheme({ ...dark, text: "#abcdef" }, true, syntaxFor(true));
    expect(t.colors["editor.selectionBackground"]).toMatch(/^#abcdef/);
    expect(t.colors["editor.findMatchBorder"]).toBe("#bb5a38");
  });

  it("puts the foreground on the page's text colour", () => {
    const t = monacoTheme({ ...dark, text: "#2adb5f" }, true, syntaxFor(true));
    expect(t.rules.find((r) => r.token === "")?.foreground).toBe("2adb5f");
  });

  it("keeps every source colour readable on the editor's background, in Light and Dark", () => {
    for (const [name, tokens, isDark] of [["light", light, false], ["dark", dark, true]] as const) {
      const t = monacoTheme(tokens, isDark, syntaxFor(isDark));
      for (const rule of t.rules) expect(contrast(`#${rule.foreground}`, tokens.pane), `${name}: ${rule.token || "plain"}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("draws code in warm inks: clay keywords, a paler clay in Dark", () => {
    expect(syntaxFor(true)).not.toBe(syntaxFor(false));
    expect(syntaxFor(true).keyword).toBe("#e39a7b");
    expect(syntaxFor(false).keyword).toBe("#a2492a");
    expect(syntaxFor(true, "claude")).toBe(syntaxFor(true));
    // Claude's neutral look has no clay, in code either.
    expect([syntaxFor(false, "neutral").keyword, syntaxFor(true, "neutral").keyword]).toEqual(["#1757ac", "#84b9f3"]);
  });

  it("falls back to Paper & Clay's own ground, warm charcoal in Dark and paper in Light", () => {
    expect(monacoTheme(dark, true, syntaxFor(true)).colors["editor.background"]).toBe("#262624");
    expect(monacoTheme(light, false, syntaxFor(false)).colors["editor.background"]).toBe("#faf9f5");
  });
});
