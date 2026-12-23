import { isPlainLine } from "./threadLine";

/**
 * A thread's latest message as the one plain line its row shows: the first sentences of its prose, with Markdown's marks
 * gone, and never a command, a path, an id or a branch hash (a sentence holding one is passed over, not cut up).
 */

/** Stands for a code span or a link that only a command, path or id would be in. */
const TECH = "\u0001";

const BRANCH = /^(lantern|feat|feature|fix|chore|bugfix|hotfix|release|origin|refs|testflight|claude|worktree)\//i;
const FILE = /\.(tsx?|jsx?|mjs|cjs|rs|swift|kt|java|go|rb|py|sh|md|json|toml|ya?ml|css|html|txt|lock|sql|plist|xcodeproj|pbxproj|env)$/i;
const RUNNER = /\b(npm|npx|yarn|pnpm|cargo|git|xcodebuild|xcrun)\s+(run|test|build|ci|install|commit|push|pull|fetch|reset|rebase|merge|checkout|status|diff|log|clippy|vitest|tsc)\b/;

/** Whether a word is one only the machine reads: a path, a branch, a file, a hash, an id. */
function technicalWord(raw: string): boolean {
  const word = raw.replace(/^["'“‘([{<]+|["'”’)\]}>.,;:!?]+$/g, "");
  if (!word) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(word)) return true;
  // A commit: seven or more hex digits, with both letters and digits (so not a count, and not a word).
  if (/^[0-9a-f]{7,40}$/i.test(word) && /\d/.test(word) && /[a-f]/i.test(word)) return true;
  // A thread's or a job's own id ("w12").
  if (/^w\d+$/.test(word)) return true;
  if (BRANCH.test(word) || word.includes("://")) return true;
  if (word.includes("/") && /[\d_]/.test(word) && /[a-z]/i.test(word)) return true;
  // "Node.js" is a name; "store.ts" is a file.
  return FILE.test(word) && !/^[A-Z][a-z]+\.js$/.test(word);
}

function technical(text: string): boolean {
  return text.includes(TECH) || !isPlainLine(text) || RUNNER.test(text) || text.split(/\s+/).some(technicalWord);
}

const readsAsWords = (code: string) => isPlainLine(code) && !technicalWord(code) && !code.includes("/") && !RUNNER.test(code);

/** The line's marks taken off: emphasis, code ticks, links (kept as their words), pictures, tags. Code stays as typed. */
function unmarked(text: string, code: (body: string) => string): string {
  const kept: string[] = [];
  return text
    .replace(/\u0002/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    // Set aside, so nothing below reads a mark inside it ("__init__", "List<T>").
    .replace(/`+([^`]*)`+/g, (_, body: string) => `\u0002${kept.push(code(body.trim())) - 1}\u0002`)
    .replace(/<\/?[a-z][^>]*>/gi, "")
    // Only stars and tildes mark: an underscore is part of a name ("__init__.py", "__dirname").
    .replace(/(\*\*|~~)(?=\S)(.*?\S)\1/g, "$2")
    .replace(/(^|[\s(“"])\*(?=\S)(.*?\S)\*(?=$|[\s).,;:!?”"])/g, "$1$2")
    .replace(/\u0002(\d+)\u0002/g, (_, i) => kept[Number(i)] ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * How much of a text is read at most. The patterns here look ahead for a mark's other half, which over a huge text full of
 * unpaired marks takes seconds, on the thread that draws the window; a row shows one line of it.
 */
const READ_MESSAGE = 6000;
const READ_LINE = 2000;

/** `text` without its marks when it reads as words all through, else "". */
export function plainWords(text: string): string {
  const marked = unmarked(text.slice(0, READ_LINE), (body) => (readsAsWords(body) ? body : TECH));
  return technical(marked) ? "" : marked;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "")}…` : text);

export function gist(markdown: string, max = 200): string {
  const lines = markdown
    .slice(0, READ_MESSAGE)
    .replace(/<!--[\s\S]*?(-->|$)/g, "")
    // Fenced code, and one still being written.
    .replace(/^[ \t]*(```|~~~)[\s\S]*?(^[ \t]*\1[^\n]*$|(?![\s\S]))/gm, "")
    .split("\n");
  // Paragraphs and list items, their wrapped lines joined; a heading is kept aside, for a message that is only that.
  const blocks: string[] = [];
  let heading = "";
  let open = false;
  for (const raw of lines) {
    const line = raw.replace(/^[ \t]*(>[ \t]*)+/, "").trim();
    if (!line || /^\[![A-Z]+\]$/.test(line) || line.startsWith("|") || /^([-*_][ \t]*){3,}$/.test(line)) {
      open = false;
      continue;
    }
    const title = line.match(/^#{1,6}\s+(.*)$/);
    if (title) {
      heading ||= title[1];
      open = false;
      continue;
    }
    const item = line.match(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/);
    if (item || !open) blocks.push(item ? item[3] : line);
    else blocks[blocks.length - 1] += ` ${line}`;
    open = true;
  }
  for (const block of blocks) {
    const sentences = unmarked(block, (body) => (readsAsWords(body) ? body : TECH)).split(/(?<=[.!?])\s+(?=[\p{Lu}\d“"'(\u0001])/u);
    const first = sentences.findIndex((s) => s && !technical(s) && !s.endsWith(":") && /\p{L}/u.test(s));
    if (first < 0) continue;
    // On with the sentences after it, up to one that doesn't read: "Done." alone says too little.
    let said = sentences[first];
    for (const next of sentences.slice(first + 1)) {
      if (technical(next) || next.endsWith(":") || said.length >= max) break;
      said += ` ${next}`;
    }
    return clip(said, max);
  }
  const title = plainWords(heading);
  return title.split(" ").length >= 3 ? clip(title, max) : "";
}
