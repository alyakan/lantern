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

/** Where code came from: a file's path (from the chat's folder) and the lines of it, 1-based and inclusive. */
export interface CodeFrom {
  path: string;
  start: number;
  end: number;
}

/**
 * Code as the fenced block it is sent as: a fence longer than any run of backticks in it, so nothing in it closes it early. Code
 * from a file names it and its lines after the language ("```ts mobile/src/net/connection.ts:84-87"), which the chat's code
 * card shows as its header.
 */
export function fenced(code: string, lang: string, from?: CodeFrom): string {
  const body = code.replace(/^\n+|\s+$/g, "");
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  const where = from ? ` ${from.path}:${from.start}-${from.end}` : "";
  return `${fence}${lang || (from ? "text" : "")}${where}\n${body}\n${fence}`;
}

/** A fenced block taken apart again (for its card): its language, its lines, and the file and lines it is from; null when the text isn't one. */
export function unfenced(text: string): { lang: string; code: string; path?: string; start?: number; end?: number } | null {
  const m = /^(`{3,})([^\n`]*)\n([\s\S]*)\n\1$/.exec(text);
  if (!m) return null;
  const [lang, ...rest] = m[2].trim().split(/\s+/);
  const at = /^(.+?):(\d+)-(\d+)$/.exec(rest.join(" "));
  return at ? { lang: lang === "text" ? "" : lang, code: m[3], path: at[1], start: Number(at[2]), end: Number(at[3]) } : { lang: lang ?? "", code: m[3] };
}

/** A file's name and the folder it is in, from its path: "connection.ts", "mobile/src/net". */
export function nameAndDir(path: string): { name: string; dir: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { name: path, dir: "" } : { name: path.slice(i + 1), dir: path.slice(0, i) };
}

/** The fence word for a file, from its extension; "" when it isn't known. */
export function langOfPath(path: string): string {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  const known: Record<string, string> = { ts: "ts", tsx: "tsx", js: "js", jsx: "jsx", mjs: "js", swift: "swift", rs: "rust", py: "py", sh: "sh", zsh: "sh", bash: "sh", json: "json", md: "md", css: "css", html: "html", kt: "kotlin", java: "java", go: "go", rb: "ruby", yml: "yaml", yaml: "yaml", toml: "toml", sql: "sql", c: "c", h: "c", cpp: "cpp", m: "objc", mm: "objc" };
  return known[ext] ?? "";
}

/** The label a language goes by on a card ("TS"), or "Code" for plain text. */
export const langTag = (lang: string): string => (lang ? lang.toUpperCase() : "Code");
