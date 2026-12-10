/**
 * The markdown Claude writes in a chat, as blocks and spans a screen can draw: headings, paragraphs, lists (nested, loose,
 * with task boxes), tables, rules, code blocks and quotes; code, bold, italic, strikethrough and links inside text. Not a
 * full markdown: what isn't understood is shown as the text it is.
 */

/** Bold, italic and strikethrough hold what is marked in `text`, and in `spans` too when it has marks of its own (`**`code`**`). */
export type Span =
  | { kind: "text" | "code"; text: string }
  | { kind: "bold" | "italic" | "strike"; text: string; spans?: Span[] }
  | { kind: "link"; text: string; url: string; spans?: Span[] }
  /** A link to a file on the Mac (`[a.ts:35](/repo/src/a.ts#L35)`): its path, and the line it points at (null: none). */
  | { kind: "file"; text: string; path: string; line: number | null; spans?: Span[] };

export type Align = "left" | "center" | "right";

/** One item of a list: how deep it sits, the mark before it, and whether it is a task box (null: not one). */
export interface ListMeta {
  depth: number;
  marker: string;
  checked: boolean | null;
}

export type Block =
  | { kind: "heading"; level: number; spans: Span[] }
  | { kind: "paragraph"; spans: Span[] }
  | { kind: "code"; lang: string; text: string; /** The file it is from, when the fence names one ("```rust lib.rs"). */ title?: string; /** The number of its first line, when the fence says it ("```rust lib.rs:94"). */ start?: number; /** Its last line's, when the fence gives a range ("lib.rs:94-97"). */ end?: number }
  | { kind: "list"; ordered: boolean; items: Span[][]; meta: ListMeta[] }
  | { kind: "quote"; spans: Span[] }
  | { kind: "table"; align: Align[]; head: Span[][]; rows: Span[][][] }
  | { kind: "rule" };

/** What a run of spans reads as, without its marks (for measuring it). */
export function plainText(spans: Span[]): string {
  return spans.map((s) => s.text).join("");
}

function marked(kind: "bold" | "italic" | "strike", inner: string): Span {
  const spans = parseInline(inner);
  return spans.length === 1 && spans[0].kind === "text" ? { kind, text: inner } : { kind, text: inner, spans };
}

/** A link's words, with their marks only when they have some (`[`a.ts`](…)`). */
function labelled(label: string): { text: string; spans?: Span[] } {
  const spans = parseInline(label);
  return spans.length === 1 && spans[0].kind === "text" ? { text: label } : { text: plainText(spans), spans };
}

/** A link's target as a file on the Mac: a path (absolute, or relative with no scheme; a folder or a dot in it), maybe with a `#L35` line. */
function fileTarget(url: string): { path: string; line: number | null } | null {
  const [raw, anchor = ""] = url.split("#", 2);
  if (!raw || raw.includes(":") || !/[/.]/.test(raw)) return null;
  let path = raw;
  try {
    path = decodeURI(raw);
  } catch {
    // Not escaped as a URL: the path is as written.
  }
  const line = /^L(\d+)/.exec(anchor);
  return { path, line: line ? Number(line[1]) : null };
}

// The marks parseInline looks for, matched where it stands in the text (sticky) rather than on a copy of the rest of it:
// copying the rest at every character made a long paragraph cost its length squared, for every word a reply streamed.
const LINK = /\[((?:`[^`\n]*`|[^\]`\n])+)\]\((https?:\/\/[^)\s]+)\)/y;
const FILE_LINK = /\[((?:`[^`\n]*`|[^\]`\n])+)\]\(([^)\s]+)\)/y;
const CODE = /`([^`\n]+)`/y;
const BOLD = /(?:\*\*([^*\n]+)\*\*|__([^_\n]+)__)/y;
const STRIKE = /~~([^~\n]+)~~/y;
const ITALIC = /(?:\*([^*\s][^*\n]*)\*|_([^_\s][^_\n]*)_)/y;
const BARE = /https?:\/\/[^\s<>]+/y;
/** Where a mark can start: anything else is plain text, taken a run at a time. */
const MARK_START = /[[`*_~h]/g;

const at = (re: RegExp, s: string, i: number) => {
  re.lastIndex = i;
  return re.exec(s);
};

/** [links](url) first (their words may hold code), then code, **bold**, *italic*, ~~strikethrough~~ and bare links; unmatched marks stay as text. */
export function parseInline(s: string): Span[] {
  const out: Span[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ kind: "text", text });
    text = "";
  };
  for (let i = 0; i < s.length; ) {
    // Plain text up to where the next mark could start.
    MARK_START.lastIndex = i;
    const next = MARK_START.exec(s);
    const to = next ? next.index : s.length;
    if (to > i) {
      text += s.slice(i, to);
      i = to;
      continue;
    }
    const before = s[i - 1] ?? "";
    let m: RegExpExecArray | null;
    let file: ReturnType<typeof fileTarget> = null;
    if ((m = at(LINK, s, i))) {
      flush();
      out.push({ kind: "link", ...labelled(m[1]), url: m[2] });
    } else if ((m = at(FILE_LINK, s, i)) && (file = fileTarget(m[2]))) {
      flush();
      out.push({ kind: "file", ...labelled(m[1]), ...file });
    } else if ((m = at(CODE, s, i))) {
      flush();
      out.push({ kind: "code", text: m[1] });
    } else if ((m = at(BOLD, s, i)) && (m[1] !== undefined || !/\w/.test(before))) {
      flush();
      out.push(marked("bold", m[1] ?? m[2]));
    } else if ((m = at(STRIKE, s, i))) {
      flush();
      out.push(marked("strike", m[1]));
    } else if ((m = at(ITALIC, s, i)) && !/\w/.test(before)) {
      flush();
      out.push(marked("italic", m[1] ?? m[2]));
    } else if ((m = at(BARE, s, i)) && !/\w/.test(before)) {
      // A bare link: what ends the sentence around it (a full stop, a closing bracket) is not part of it.
      const url = m[0].replace(/[.,;:!?)\]'"]+$/, "");
      if (url.length <= "https://".length) {
        text += s[i];
        i += 1;
        continue;
      }
      flush();
      out.push({ kind: "link", text: url, url });
      i += url.length;
      continue;
    } else {
      text += s[i];
      i += 1;
      continue;
    }
    i += m[0].length;
  }
  flush();
  return out;
}

/** The cells of a table row: split at the bars that aren't escaped or inside `code`, the outer bars dropped. */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (c === "`") {
      inCode = !inCode;
      cell += c;
    } else if (c === "|" && !inCode) {
      cells.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const alignOf = (cell: string): Align => (/^:-*:$/.test(cell) ? "center" : /-:$/.test(cell) ? "right" : "left");

const LIST_ITEM = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/;
const BULLETS = ["•", "◦", "▪"];
/** How far a line is indented (a tab counts as two spaces). */
const indentOf = (s: string) => /^[ \t]*/.exec(s)![0].replace(/\t/g, "  ").length;

/** A fence's opening line: its language, then what else it says (a file's name, and where in it the code starts). */
const FENCE = /^```\s*([\w+-]*)(?:[\s:]+([^`]*?))?\s*$/;

/** What a fence says after its language: `lib.rs`, `title="lib.rs"`, `lib.rs:94` (its first line is line 94), or nothing. */
export function fenceTitle(rest: string | undefined): { title?: string; start?: number; end?: number } {
  if (!rest) return {};
  const named = /(?:title|file|filename)=["']?([^"'\s]+)["']?/.exec(rest);
  const word = named ? named[1] : rest.split(/\s+/)[0];
  if (!word || /[={}]/.test(word)) return {};
  const at = /^(.+?):(\d+)(?:-(\d+))?$/.exec(word);
  return at ? { title: at[1], start: Number(at[2]), ...(at[3] ? { end: Number(at[3]) } : {}) } : { title: word };
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const endParagraph = () => {
    if (para.length) blocks.push({ kind: "paragraph", spans: parseInline(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line.trim());
    if (fence) {
      endParagraph();
      const code: string[] = [];
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i].trim()); i++) code.push(lines[i]);
      blocks.push({ kind: "code", lang: fence[1], text: code.join("\n"), ...fenceTitle(fence[2]) });
      continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      endParagraph();
      blocks.push({ kind: "heading", level: heading[1].length, spans: parseInline(heading[2]) });
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      endParagraph();
      blocks.push({ kind: "rule" });
      continue;
    }
    // A table: a row, then the line of dashes under it that says which columns there are. Until that line has come (a
    // message still streaming in) it is just the text it is.
    if (line.includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && SEPARATOR.test(lines[i + 1])) {
      const head = splitRow(line);
      const seps = splitRow(lines[i + 1]);
      if (head.length === seps.length && head.length > 0) {
        endParagraph();
        const rows: Span[][][] = [];
        let j = i + 2;
        for (; j < lines.length && lines[j].trim() && lines[j].includes("|"); j++) {
          const cells = splitRow(lines[j]);
          rows.push(head.map((_, c) => parseInline(cells[c] ?? "")));
        }
        blocks.push({ kind: "table", align: seps.map(alignOf), head: head.map((h) => parseInline(h)), rows });
        i = j - 1;
        continue;
      }
    }
    const first = LIST_ITEM.exec(line);
    if (first) {
      endParagraph();
      const ordered = !!first[3];
      const items: Span[][] = [];
      const meta: ListMeta[] = [];
      const base = indentOf(first[1]);
      let at = i;
      for (;;) {
        const m = LIST_ITEM.exec(lines[at])!;
        const depth = Math.min(3, Math.floor(Math.max(0, indentOf(m[1]) - base) / 2));
        let body = m[4];
        let checked: boolean | null = null;
        const task = /^\[([ xX])\]\s+(.*)$/.exec(body);
        if (task) {
          checked = task[1] !== " ";
          body = task[2];
        }
        // What is indented under an item, and isn't an item itself, goes on with it.
        while (at + 1 < lines.length && lines[at + 1].trim() && !LIST_ITEM.test(lines[at + 1]) && indentOf(lines[at + 1]) > indentOf(m[1])) {
          body += ` ${lines[++at].trim()}`;
        }
        items.push(parseInline(body));
        meta.push({ depth, marker: m[3] ? `${m[3]}.` : BULLETS[depth % BULLETS.length], checked });
        // The next item may come after blank lines (a loose list); anything else ends the list.
        let next = at + 1;
        while (next < lines.length && !lines[next].trim()) next++;
        const n = next < lines.length ? LIST_ITEM.exec(lines[next]) : null;
        if (!n) break;
        const nDepth = Math.max(0, indentOf(n[1]) - base);
        // A different kind of item at the list's own level starts another list.
        if (nDepth < 2 && !!n[3] !== ordered) break;
        at = next;
      }
      blocks.push({ kind: "list", ordered, items, meta });
      i = at;
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      endParagraph();
      const q = [quote[1]];
      while (i + 1 < lines.length && /^>\s?/.test(lines[i + 1])) q.push(lines[++i].replace(/^>\s?/, ""));
      blocks.push({ kind: "quote", spans: parseInline(q.join(" ")) });
      continue;
    }
    if (!line.trim()) endParagraph();
    else para.push(line.trim());
  }
  endParagraph();
  return blocks;
}

/** A line that carries on a list or code above it, or starts a list: a block boundary isn't safe next to it. */
const LIST_OR_INDENT = /^(?:\s|[-*+] |\d+[.)] )/;

/**
 * Where a message streaming in can be cut into blocks that read as the whole does: at each blank line outside any code
 * fence and away from any list, so each finished block is parsed once and kept, and only the last is parsed again as more
 * arrives (as the Mac does, src/lib/markdown.ts). None for text with a link definition, which reaches back into the blocks before it.
 */
export function settledCuts(text: string): number[] {
  if (/^ {0,3}\[[^\]]+\]:/m.test(text)) return [];
  const cuts: number[] = [];
  let fence: string | null = null;
  let at = 0;
  let prev = "";
  let blank = false;
  for (const line of text.split("\n")) {
    const opens = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (opens && opens[1][0] === fence[0] && opens[1].length >= fence.length && line.trim() === opens[1]) fence = null;
    } else if (line.trim() === "") {
      blank = true;
    } else {
      if (blank && prev && !LIST_OR_INDENT.test(prev) && !LIST_OR_INDENT.test(line)) cuts.push(at);
      blank = false;
      prev = line;
      if (opens) fence = opens[1];
    }
    at += line.length + 1;
  }
  return cuts;
}
