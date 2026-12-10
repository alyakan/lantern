/**
 * Code added to a message from the + (Saffron & Ink's "Add code"): held above the box as a code card until it is sent, then sent
 * as a fenced block, so Claude reads it as code and the chat shows it in its own code card.
 */

/** The languages offered, the fence word each is written with; "" is plain text. */
export const CODE_LANGS: { id: string; label: string }[] = [
  { id: "", label: "Plain" },
  { id: "ts", label: "TypeScript" },
  { id: "swift", label: "Swift" },
  { id: "rust", label: "Rust" },
  { id: "py", label: "Python" },
  { id: "sh", label: "Shell" },
  { id: "json", label: "JSON" },
];

/** A guess at the language of what was pasted, from the marks languages leave; plain when nothing says. */
export function guessLang(code: string): string {
  const t = code.trim();
  if (/^[{[]/.test(t) && /[}\]]$/.test(t)) {
    try {
      JSON.parse(t);
      return "json";
    } catch {
      // Not JSON after all.
    }
  }
  if (/^\s*(fn |let mut |use [a-z_]+::|impl |pub (fn|struct|enum) )/m.test(t)) return "rust";
  if (/^\s*(func |guard let |import (SwiftUI|UIKit|Foundation)|@State |struct \w+: View)/m.test(t)) return "swift";
  if (/^\s*(def |from \w+ import |import \w+$|class \w+(\(.*\))?:$)/m.test(t)) return "py";
  if (/^\s*(const |let |export |import .* from |interface |type \w+ =|function )/m.test(t)) return "ts";
  if (/^\s*(\$ |npm |npx |git |cd |brew |cargo |xcrun |sudo )/m.test(t)) return "sh";
  return "";
}

/** Code as the fenced block it is sent as: a fence longer than any run of backticks in it, so nothing in it closes it early. */
export function fenced(code: string, lang: string): string {
  const body = code.replace(/^\n+|\s+$/g, "");
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${body}\n${fence}`;
}

/** A fenced block taken apart again (for its card): its language and its lines; null when the text isn't one. */
export function unfenced(text: string): { lang: string; code: string } | null {
  const m = /^(`{3,})([^\n`]*)\n([\s\S]*)\n\1$/.exec(text);
  return m ? { lang: m[2].trim(), code: m[3] } : null;
}

/** The label a language goes by on a card ("TS"), or "Code" for plain text. */
export const langTag = (lang: string): string => (lang ? lang.toUpperCase() : "Code");
