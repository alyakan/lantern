/**
 * Monaco's theme (the diff and file editors, and the highlighted code blocks) from the app's colour tokens, so it follows
 * Light or Dark. Kept apart from monaco.ts so it can be tested without loading the editor.
 */
import { alpha, ensureContrast } from "./color";

/** The tokens the editor's colours come from. */
export const EDITOR_TOKENS = ["pane", "sidebar", "field", "text", "muted", "faint", "line", "line-strong", "add", "del", "accent"];

/** Light's and Dark's own values, for a token the page can't be asked for (the editor still needs every colour). */
export const FALLBACK_TOKENS: Record<"light" | "dark", Record<string, string>> = {
  light: { pane: "#faf9f5", sidebar: "#faf9f5", field: "#ffffff", text: "#1f1e1b", muted: "#625e55", faint: "#8b867b", line: "#e8e4da", "line-strong": "#cdc8bb", add: "#2c6e49", del: "#b3261e", accent: "#bb5a38" },
  dark: { pane: "#262624", sidebar: "#262624", field: "#30302e", text: "#eeebe4", muted: "#aca79c", faint: "#87827a", line: "#3d3c38", "line-strong": "#53514b", add: "#86c79a", del: "#f28b80", accent: "#bb5a38" },
};

export interface MonacoRule {
  token: string;
  foreground: string;
  fontStyle?: string;
}

export interface MonacoThemeData {
  base: "vs" | "vs-dark";
  inherit: boolean;
  rules: MonacoRule[];
  colors: Record<string, string>;
}

/** Source colours by role: what a theme's code is drawn in. */
interface Syntax {
  keyword: string;
  string: string;
  number: string;
  comment: string;
  type: string;
  tag: string;
  attrName: string;
  attrValue: string;
  regexp: string;
}

// Warm inks that sit with the paper: clay keywords, olive strings, ochre numbers, a dusty blue for types.
const PAPER_LIGHT: Syntax = { keyword: "#a2492a", string: "#44682f", number: "#7a5208", comment: "#716c61", type: "#2d5f86", tag: "#a2492a", attrName: "#7a5208", attrValue: "#44682f", regexp: "#97385a" };
const PAPER_DARK: Syntax = { keyword: "#e39a7b", string: "#a9c68d", number: "#dfb36a", comment: "#969187", type: "#94bcdb", tag: "#e39a7b", attrName: "#dfb36a", attrValue: "#a9c68d", regexp: "#e59ab2" };
// Cool ones for Claude's neutral look, from the app's own ramps: blue keywords, green strings, violet types.
const NEUTRAL_LIGHT: Syntax = { keyword: "#1757ac", string: "#006c10", number: "#794c02", comment: "#6b6b6b", type: "#5645a1", tag: "#1757ac", attrName: "#794c02", attrValue: "#006c10", regexp: "#a42528" };
const NEUTRAL_DARK: Syntax = { keyword: "#84b9f3", string: "#90da8e", number: "#f2a600", comment: "#959595", type: "#b796ff", tag: "#84b9f3", attrName: "#f2a600", attrValue: "#90da8e", regexp: "#f49090" };
/** The source colours, for Light or Dark, in the colours Lantern wears. */
export const syntaxFor = (dark: boolean, palette?: string): Syntax => (palette === "neutral" ? (dark ? NEUTRAL_DARK : NEUTRAL_LIGHT) : dark ? PAPER_DARK : PAPER_LIGHT);

/** Monaco's theme for these colours (the tokens in EDITOR_TOKENS, as hex): `dark` picks its base. */
export function monacoTheme(c: Record<string, string>, dark: boolean, syntax: Syntax): MonacoThemeData {
  const bg = c.pane;
  // Syntax colours are checked against the editor: a theme's own comment grey may be too faint on its background.
  const fg = (colour: string) => ensureContrast(colour, bg, 4.5).slice(1);
  const text = fg(c.text);
  const ink = (a: number) => alpha(c.text, a);
  const widget = dark ? c.sidebar : c.field;
  const rules: MonacoRule[] = [
    { token: "", foreground: text },
    { token: "keyword", foreground: fg(syntax.keyword) },
    { token: "string", foreground: fg(syntax.string) },
    { token: "number", foreground: fg(syntax.number) },
    { token: "comment", foreground: fg(syntax.comment) },
    { token: "type", foreground: fg(syntax.type) },
    { token: "type.identifier", foreground: fg(syntax.type) },
    { token: "regexp", foreground: fg(syntax.regexp) },
    { token: "tag", foreground: fg(syntax.tag) },
    { token: "attribute.name", foreground: fg(syntax.attrName) },
    { token: "attribute.value", foreground: fg(syntax.attrValue) },
    { token: "delimiter", foreground: text },
  ];
  const none = "#00000000";
  const brackets = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`editorBracketHighlight.foreground${n}`, c.text]));
  // Diff tints stay faint so the code, not the colour, carries the change.
  const [line, wash] = dark ? [0.08, 0.09] : [0.06, 0.08];
  return {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules,
    colors: {
      "editor.background": bg,
      "editor.foreground": c.text,
      "editorGutter.background": bg,
      "editor.lineHighlightBackground": none,
      "editor.lineHighlightBorder": none,
      "editorLineNumber.foreground": c.faint,
      "editorLineNumber.activeForeground": c.muted,
      "diffEditor.insertedLineBackground": alpha(c.add, line),
      "diffEditor.removedLineBackground": alpha(c.del, line * 0.9),
      "diffEditor.insertedTextBackground": alpha(c.add, wash),
      "diffEditor.removedTextBackground": alpha(c.del, wash),
      "diffEditorGutter.insertedLineBackground": none,
      "diffEditorGutter.removedLineBackground": none,
      "diffEditor.border": c.line,
      "diffEditor.unchangedRegionBackground": c.sidebar,
      "diffEditor.unchangedRegionForeground": c.muted,
      "scrollbarSlider.background": ink(0.08),
      "scrollbarSlider.hoverBackground": ink(0.13),
      // Neutral selection/focus instead of Monaco's default blue.
      "editor.selectionBackground": ink(dark ? 0.15 : 0.12),
      "editor.inactiveSelectionBackground": ink(0.08),
      "editor.selectionHighlightBackground": none,
      "editorCursor.foreground": c.text,
      // Brackets take the plain text colour, like Xcode.
      ...brackets,
      focusBorder: none,
      // Find (⌘F): matches in the accent, what you are looking for.
      "editor.findMatchBackground": alpha(c.accent, 0.34),
      "editor.findMatchHighlightBackground": alpha(c.accent, 0.18),
      "editor.findMatchBorder": c.accent,
      "editor.rangeHighlightBackground": ink(0.04),
      // The suggestion list, hover and parameter hints: the app's neutral greys, not Monaco's blue selection.
      "editorWidget.background": widget,
      "editorWidget.border": c["line-strong"],
      "editorSuggestWidget.background": widget,
      "editorSuggestWidget.border": c["line-strong"],
      "editorSuggestWidget.selectedBackground": ink(0.11),
      "editorSuggestWidget.highlightForeground": c.text,
      "editorSuggestWidget.focusHighlightForeground": c.text,
      "editorHoverWidget.background": widget,
      "editorHoverWidget.border": c["line-strong"],
      "list.hoverBackground": ink(0.06),
      "list.activeSelectionBackground": ink(0.11),
      "list.activeSelectionForeground": c.text,
      "list.focusBackground": ink(0.11),
      "list.highlightForeground": c.text,
    },
  };
}
