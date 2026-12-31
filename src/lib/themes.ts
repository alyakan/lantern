/**
 * The themes Settings offers: Paper & Clay's Light and Dark (token sets in styles.css, picked by data-theme on <html>), or
 * whichever of the two macOS is in.
 */

export type ThemeId = "system" | "light" | "dark";
export type Scheme = "light" | "dark";
/** Which dark the page wears when it is dark: warm charcoal, or deep ink (data-dark on <html>). */
export type DarkShade = "warm" | "deep";
/** Whose colours the page wears, light and dark: Lantern's own Paper & Clay, or the Claude app's, its warm theme or its neutral one (data-palette on <html>). */
export type PaletteId = "paper" | "claude" | "neutral";

/** A theme's main colours, for its swatch in Settings. */
export interface Picks {
  /** The ground: window, chat and the review pane. */
  bg: string;
  /** The surface: fields and cards. */
  panel: string;
  text: string;
  text2: string;
  accent: string;
  line: string;
}

export interface ThemeInfo {
  id: ThemeId;
  label: string;
  /** Light or dark; null for "system", which follows macOS. */
  scheme: Scheme | null;
  /** The theme's main colours, for its swatch; null for "system". */
  picks: Picks | null;
}

const pick = (bg: string, panel: string, text: string, text2: string, accent: string, line: string): Picks => ({ bg, panel, text, text2, accent, line });

export const LIGHT_PICKS = pick("#faf9f5", "#ffffff", "#1f1e1b", "#3f3c36", "#bb5a38", "#e8e4da");
export const DARK_PICKS = pick("#262624", "#30302e", "#eeebe4", "#cbc7bd", "#bb5a38", "#3d3c38");
export const DEEP_PICKS = pick("#1b1a18", "#242320", "#ece9e3", "#c4c0b6", "#bb5a38", "#302e2a");

/** Every theme Settings offers, in the order it shows them. styles.test.ts keeps each one's picks equal to its tokens. */
export const THEMES: ThemeInfo[] = [
  { id: "system", label: "Follow macOS", scheme: null, picks: null },
  { id: "light", label: "Light", scheme: "light", picks: LIGHT_PICKS },
  { id: "dark", label: "Dark", scheme: "dark", picks: DARK_PICKS },
];

/** The two darks Settings offers. They differ in their neutrals only. */
export const DARK_SHADES: { id: DarkShade; label: string; picks: Picks }[] = [
  { id: "warm", label: "Warm charcoal", picks: DARK_PICKS },
  { id: "deep", label: "Deep ink", picks: DEEP_PICKS },
];

export const CLAUDE_LIGHT_PICKS = pick("#faf9f5", "#ffffff", "#141413", "#3d3d3a", "#c6613f", "#e8e6dc");
export const CLAUDE_DARK_PICKS = pick("#262624", "#30302e", "#faf9f5", "#c2c0b6", "#c6613f", "#3d3d3a");
export const NEUTRAL_LIGHT_PICKS = pick("#ffffff", "#f9f9f9", "#191919", "#444444", "#257de0", "#ebebeb");
export const NEUTRAL_DARK_PICKS = pick("#191919", "#1f1f1f", "#eeeeee", "#d1d1d1", "#257de0", "#303030");

/** The colours Settings offers, Lantern's own first. Only Paper & Clay comes in two darks. */
export const PALETTES: { id: PaletteId; label: string; light: Picks; dark: Picks }[] = [
  { id: "paper", label: "Paper & Clay", light: LIGHT_PICKS, dark: DARK_PICKS },
  { id: "claude", label: "Claude (warm)", light: CLAUDE_LIGHT_PICKS, dark: CLAUDE_DARK_PICKS },
  { id: "neutral", label: "Claude (neutral)", light: NEUTRAL_LIGHT_PICKS, dark: NEUTRAL_DARK_PICKS },
];

export const isPalette = (value: unknown): value is PaletteId => PALETTES.some((p) => p.id === value);

export const isDarkShade = (value: unknown): value is DarkShade => DARK_SHADES.some((s) => s.id === value);

export const THEME_IDS = THEMES.map((t) => t.id);

/** Whether a saved theme is one there is. A theme that has gone (Nord, Custom and the rest) is not, and the app follows macOS instead. */
export const isThemeId = (value: unknown): value is ThemeId => THEME_IDS.includes(value as ThemeId);

/** Whether a theme is dark; "system" asks macOS (`macDark`). */
export function schemeOf(theme: ThemeId, macDark: boolean): Scheme {
  if (theme === "system") return macDark ? "dark" : "light";
  return theme;
}
