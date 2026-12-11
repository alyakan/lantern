/**
 * Claude's words as styled paragraphs for the native text view (modules/lantern-text): one view holds a run of paragraphs,
 * headings, lists and quotes, so a finger can select across them as it does in Notes, and the system's own Copy, Look Up
 * and Share work on what it picked. Code blocks and tables keep their own boxes.
 */
import type { Block, Span } from "./markdown";

/** A stretch of words in one style. `link` is a web address, or a file on the Mac as `FILE_LINK` + its path. */
export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  mono?: boolean;
  strike?: boolean;
  /** "#rrggbb" or "#rrggbbaa"; the paragraph's colour when left out. */
  color?: string;
  background?: string;
  link?: string;
}

/** One paragraph: its words, its type, and how far in it sits (`hanging`: where its second line starts, past a list's mark). */
export interface TextParagraph {
  runs: TextRun[];
  /** A font's name ("Georgia", "Menlo"); the system font when left out. */
  family?: string;
  size: number;
  lineHeight: number;
  color: string;
  indent: number;
  hanging: number;
  /** Room above it: none for the first. */
  spacingBefore: number;
}

/** What a link to a file on the Mac starts with: a tap on one opens its change, not a web page. */
export const FILE_LINK = "lantern-file:";

/** How Claude's words look: the serif body, a bold heading, the colours of the words, code and links. */
export interface ProseLook {
  family?: string;
  size: number;
  lineHeight: number;
  headingSize: number;
  color: string;
  /** A quote's words, and a ticked task's. */
  quiet: string;
  done: string;
  /** Behind code in the words. */
  codeBackground: string;
  accent: string;
  mono: string;
  monoSize: number;
  /** A summary's look (Saffron & Ink): its first paragraph as the lead, its headings as eyebrows, its bullets in this colour. */
  summary?: {
    leadSize: number;
    leadLineHeight: number;
    eyebrowSize: number;
    eyebrowLineHeight: number;
    eyebrowColor: string;
    bullet: string;
    /** The words after the lead, quieter than it (what is bold stays in the ink, as the board sets "**A dead link is noticed.** resume() checks…"). */
    rest?: string;
    /** A bullet under a heading of what wasn't done ("Not done"): grey, not saffron. */
    quietBullet?: string;
    /** A bullet's words (all of them, led or not), as the board sets them: 16 on 24, in a soft grey, what is bold or code in the ink. */
    bulletInk?: string;
    bulletSize?: number;
    bulletLineHeight?: number;
  };
}

/** The blocks one native view holds: everything but code, tables and rules, which keep boxes of their own. */
export type Prose = Extract<Block, { kind: "heading" | "paragraph" | "list" | "quote" }>;
export const isProse = (b: Block): b is Prose => b.kind === "heading" || b.kind === "paragraph" || b.kind === "list" || b.kind === "quote";

/** How the room between blocks is set elsewhere in a message (Markdown's gap of 8, 4 between a list's items, a heading's 4 more). */
const BLOCK_GAP = 8;
const ITEM_GAP = 4;
/** A summary's bullets sit 8 apart, as its board has them. */
const SUMMARY_ITEM_GAP = 8;
const HEADING_EXTRA = 4;
/** A list's mark and the gap after it, as Markdown sets them: a bullet in 10, a number in 22, a task box in 22, then 6 (8 for a box). */
const DEPTH = 18;

/**
 * The runs of a line of words. `fileOf` says which file a bit of code names (null: none); code in a link's own words is not a
 * second link. Bold, italic and strikethrough carry into what they hold.
 */
/** A path named in the words, as its chip says it: the file's name and the line it points at ("src/net/connection.ts:112" is "connection.ts:112"). */
export function shortFile(code: string): string {
  const name = code.trim();
  const line = /:\d+(?:[:-]\d+)?$/.exec(name);
  const path = line ? name.slice(0, line.index) : name;
  return `${path.slice(path.lastIndexOf("/") + 1)}${line ? line[0] : ""}`;
}

export function spanRuns(spans: Span[], look: ProseLook, fileOf: ((code: string) => string | null) | null, carried: Omit<TextRun, "text"> = {}): TextRun[] {
  const out: TextRun[] = [];
  for (const s of spans) {
    switch (s.kind) {
      case "code": {
        const file = fileOf && !carried.link ? fileOf(s.text) : null;
        // As the board sets them: code on its own colour, and a file by its name and line alone ("connection.ts:112"), in the
        // ink, opening its change.
        out.push({ ...carried, text: file && look.summary ? shortFile(s.text) : s.text, mono: true, background: look.codeBackground, ...(file ? { link: FILE_LINK + file, ...(look.summary ? {} : { color: look.accent }) } : {}) });
        break;
      }
      case "bold":
      case "italic":
      case "strike": {
        const style = { ...carried, [s.kind]: true };
        if (s.spans) out.push(...spanRuns(s.spans, look, fileOf, style));
        else out.push({ ...style, text: s.text });
        break;
      }
      case "link": {
        const style = { ...carried, link: s.url, color: look.accent };
        if (s.spans) out.push(...spanRuns(s.spans, look, fileOf, style));
        else out.push({ ...style, text: s.text });
        break;
      }
      case "file": {
        // Opens its change where the message can show one; elsewhere it is just its words.
        const style = fileOf ? { ...carried, link: FILE_LINK + (fileOf(s.path) ?? s.path), color: look.accent } : carried;
        if (s.spans) out.push(...spanRuns(s.spans, look, fileOf, style));
        else out.push({ ...style, text: s.text });
        break;
      }
      default:
        out.push({ ...carried, text: s.text });
    }
  }
  return out;
}

/** A summary's heading for what is left ("Not done", "Still to do", "Left"): its bullets are grey. */
const LEFT_HEADING = /^(not done|not done yet|still to do|left to do|left|to do|todo|open questions?)$/i;

/** In a summary, past the lead: the words quiet, what is bold and code in the ink. */
const quieted = (runs: TextRun[], look: ProseLook): TextRun[] => (look.summary?.rest ? runs.map((r) => ((r.bold || r.mono) && !r.color ? { ...r, color: look.color } : r)) : runs);

/** Claude's prose blocks as paragraphs, spaced as the drawn-in-React message spaces them. */
export function proseParagraphs(blocks: Prose[], look: ProseLook, fileOf: ((code: string) => string | null) | null): TextParagraph[] {
  const out: TextParagraph[] = [];
  const body = (runs: TextRun[], extra: Partial<TextParagraph> = {}): TextParagraph => ({
    runs,
    family: look.family,
    size: look.size,
    lineHeight: look.lineHeight,
    color: look.color,
    indent: 0,
    hanging: 0,
    spacingBefore: out.length ? BLOCK_GAP : 0,
    ...extra,
  });
  // Under a heading of what is left, a summary's bullets are grey.
  let left = false;
  const rest = look.summary?.rest;
  for (const b of blocks) {
    switch (b.kind) {
      case "heading": {
        left = LEFT_HEADING.test(b.spans.map((s) => s.text).join("").trim().replace(/[:.]$/, ""));
        if (look.summary) {
          // An eyebrow: small grey capitals, the system's sans, set a little apart from what was before.
          const e = look.summary;
          const runs = spanRuns(b.spans, look, fileOf, { bold: true }).map((r) => ({ ...r, text: r.text.toUpperCase() }));
          out.push(body(runs, { family: undefined, size: e.eyebrowSize, lineHeight: e.eyebrowLineHeight, color: e.eyebrowColor, spacingBefore: out.length ? BLOCK_GAP + 6 : 0 }));
          break;
        }
        const runs = spanRuns(b.spans, look, fileOf, { bold: true });
        const big = b.level <= 2;
        out.push(body(runs, { size: big ? look.headingSize : look.size, spacingBefore: out.length ? BLOCK_GAP + (big ? HEADING_EXTRA : 2) : 0 }));
        break;
      }
      case "paragraph":
        // A summary's first words are its lead: what the turn came to, bigger and bolder than the rest.
        if (look.summary && out.length === 0) out.push(body(spanRuns(b.spans, look, fileOf, { bold: true }), { size: look.summary.leadSize, lineHeight: look.summary.leadLineHeight }));
        else out.push(body(quieted(spanRuns(b.spans, look, fileOf), look), rest ? { color: rest } : {}));
        break;
      case "quote":
        // Its bar and the room after it are drawn around the view (see Markdown).
        out.push(body(spanRuns(b.spans, look, fileOf), { color: look.quiet }));
        break;
      case "list":
        b.items.forEach((item, j) => {
          const m = b.meta[j];
          const task = m.checked !== null;
          const at = m.depth * DEPTH;
          const mark = task ? (m.checked ? "☑" : "☐") : m.marker;
          const room = (task ? 22 + 8 : b.ordered ? 22 : 10) + 6;
          // A bullet that starts with its point in bold has the rest of its words quiet; one that is all one thing stays in the ink.
          const led = !!rest && item[0]?.kind === "bold";
          const sm = look.summary;
          const raw = spanRuns(item, look, fileOf, m.checked ? { strike: true } : {});
          // A summary's bullets, as the board sets them: every word in the soft grey, but what is bold or code in the ink.
          const runs = sm?.bulletInk ? raw.map((r) => ((r.bold || r.mono) && !r.color ? { ...r, color: look.color } : r)) : led ? quieted(raw, look) : raw;
          const bullet = look.summary && left && look.summary.quietBullet ? look.summary.quietBullet : look.summary?.bullet;
          out.push(body([{ text: `${mark}\t`, ...(look.summary && !task ? { color: bullet, bold: true } : {}) }, ...runs], { indent: at, hanging: at + room, color: m.checked ? look.done : sm?.bulletInk ? sm.bulletInk : led ? rest : look.color, ...(sm?.bulletSize ? { size: sm.bulletSize, lineHeight: sm.bulletLineHeight ?? sm.bulletSize + 8 } : {}), spacingBefore: out.length ? (j === 0 ? BLOCK_GAP : sm ? SUMMARY_ITEM_GAP : ITEM_GAP) : 0 }));
        });
        break;
    }
  }
  return out;
}

/**
 * What one native view holds, in order: a run of prose blocks, or one block that keeps its own box. A quote is a run of its
 * own, drawn inside its bar (the text view can't draw a bar beside a paragraph).
 */
export type Piece = { kind: "prose"; blocks: Prose[]; at: number; quote: boolean } | { kind: "block"; block: Block; at: number };

/** A message's blocks with each run of prose put together, so it reads (and selects) as one. `at` is where the piece starts. */
export function pieces(blocks: Block[]): Piece[] {
  const out: Piece[] = [];
  blocks.forEach((b, i) => {
    const last = out[out.length - 1];
    const quote = b.kind === "quote";
    if (isProse(b) && last?.kind === "prose" && last.quote === quote) last.blocks.push(b);
    else if (isProse(b)) out.push({ kind: "prose", blocks: [b], at: i, quote });
    else out.push({ kind: "block", block: b, at: i });
  });
  return out;
}
