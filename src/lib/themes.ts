/**
 * The themes Settings offers: Saffron & Ink's Light and Dark (token sets in styles.css, picked by data-theme on <html>), or
 * whichever of the two macOS is in.
 */

export type ThemeId = "system" | "light" | "dark";
export type Scheme = "light" | "dark";
/** Which dark the page wears when it is dark: warm charcoal, or deep ink (data-dark on <html>). */
export type DarkShade = "warm" | "deep";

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

export const LIGHT_PICKS = pick("#ffffff", "#f7f6f2", "#1a1712", "#3f3b34", "#f2b705", "#e3e0d8");
export const DARK_PICKS = pick("#1c1c1e", "#262628", "#e8e6e1", "#c1bfba", "#f2b705", "#3c3c3f");
export const DEEP_PICKS = pick("#0f1115", "#1e222a", "#e3e5ea", "#bbbfc8", "#f2b705", "#31363f");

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

export const isDarkShade = (value: unknown): value is DarkShade => DARK_SHADES.some((s) => s.id === value);

export const THEME_IDS = THEMES.map((t) => t.id);

/** Whether a saved theme is one there is. A theme that has gone (Nord, Custom and the rest) is not, and the app follows macOS instead. */
export const isThemeId = (value: unknown): value is ThemeId => THEME_IDS.includes(value as ThemeId);

/** Whether a theme is dark; "system" asks macOS (`macDark`). */
export function schemeOf(theme: ThemeId, macDark: boolean): Scheme {
  if (theme === "system") return macDark ? "dark" : "light";
  return theme;
}
