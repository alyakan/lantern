/**
 * What you sent, as its words and its fenced blocks of code, so the chat can draw the code as code (the phone's
 * MessageParts.swift does the same). Only a closed fence is code; anything else stays as the words you wrote, and a
 * message with no code is one piece, untouched. A code piece is its fence as written, for the replies' code block, and
 * what the fence says after its language (the file and lines it was quoted from).
 */
export type MessagePart = { kind: "prose"; text: string } | { kind: "code"; source: string; from?: string };

/** Spaces before a fence (more than three and it is just indented text, as markdown has it), then its backticks. */
const FENCE = /^ {0,3}(`{3,})(.*)$/;

const fenceLine = (line: string) => {
  const m = FENCE.exec(line);
  return m ? { ticks: m[1].length, info: m[2].trim() } : null;
};

/** Whether what follows a fence's language names a file: `title="…"`, "path:3-9", or one word with a folder or an extension. */
function namesFile(rest: string): boolean {
  if (rest.startsWith("title=")) return true;
  const range = /^(.+):\d+(?:-\d+)?$/.exec(rest);
  // Words that happen to end in a number ("npm run build:2") are not a file.
  if (range) return !/\s/.test(range[1]) || /[/.]/.test(range[1]);
  return !/\s/.test(rest) && (rest.includes("/") || rest.startsWith(".") || /^[^.].*\.[\p{L}\p{N}]{1,8}$/u.test(rest));
}

/** A code piece: the fence as written, with what it says after its language above it. A fence line that says more than a
 * language and a file (words typed after the backticks) is shown whole above the block: none of it goes unseen. */
function codePart(fence: string[], info: string): MessagePart {
  const word = /^[\w+#.-]*/.exec(info)![0];
  const lang = word === info || /^[\s:]/.test(info.slice(word.length)) ? word : "";
  const rest = info.slice(lang.length).replace(/^[\s:]+/, "");
  if (!rest) return { kind: "code", source: fence.join("\n") };
  const file = namesFile(rest);
  const opening = file && lang ? fence[0] : /^ *`+/.exec(fence[0])![0];
  return { kind: "code", source: [opening, ...fence.slice(1)].join("\n"), from: file ? rest : info };
}

export function messageParts(text: string): MessagePart[] {
  const untouched: MessagePart[] = [{ kind: "prose", text }];
  if (!text.includes("```")) return untouched;
  // A lone carriage return ends a line in markdown too, so it must here: the block drawn is the block found.
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const parts: MessagePart[] = [];
  let words: string[] = [];
  // The blank lines around a block are only what kept it apart from the words.
  const endWords = () => {
    let from = 0;
    let to = words.length;
    while (from < to && !words[from].trim()) from++;
    while (to > from && !words[to - 1].trim()) to--;
    if (to > from) parts.push({ kind: "prose", text: words.slice(from, to).join("\n") });
    words = [];
  };
  // The longest fence that could still close: one look from the end, so many unclosed fences don't each read to the end.
  const closers = new Array<number>(lines.length + 1).fill(0);
  for (let i = lines.length - 1; i >= 0; i--) {
    const f = fenceLine(lines[i]);
    closers[i] = Math.max(closers[i + 1], f && !f.info ? f.ticks : 0);
  }
  for (let i = 0; i < lines.length; i++) {
    const open = fenceLine(lines[i]);
    if (open && !open.info.includes("`") && closers[i + 1] >= open.ticks) {
      let end = i + 1;
      for (; end < lines.length; end++) {
        const close = fenceLine(lines[end]);
        if (close && !close.info && close.ticks >= open.ticks) break;
      }
      if (end < lines.length) {
        if (lines.slice(i + 1, end).some((l) => l.trim())) {
          endWords();
          parts.push(codePart(lines.slice(i, end + 1), open.info));
        } else words.push(...lines.slice(i, end + 1));
        i = end;
        continue;
      }
    }
    words.push(lines[i]);
  }
  if (!parts.some((p) => p.kind === "code")) return untouched;
  endWords();
  return parts;
}

/** A line of a message you sent, as your bubble draws it: words as typed, or an item of a list. `marker` is drawn; `indent`
 * and `typed` are what was written before the item's words, so copying gives them back. */
export type BubbleLine = { kind: "words"; text: string } | { kind: "item"; marker: string; words: string; indent: string; typed: string; depth: number };

/** A list marker at the start of a line: the phone's rules (ListEditing.swift). Three digits at most: "2026. " is a year. The
 * wider space is the one the phone's box writes after its own markers. */
const MARKER = /^([ \t]*)([•*-]|[0-9]{1,3}[.)])[ \u2004]/;
const BULLETS = ["•", "◦", "▪"];

/** How far in a line's words start, a tab reaching the next fourth column. */
const columns = (line: string) => [...(/^[ \t]*/.exec(line) as RegExpExecArray)[0]].reduce((n, c) => (c === "\t" ? (Math.floor(n / 4) + 1) * 4 : n + 1), 0);

/** Which lines are code, so none is drawn as a list: a fence (of backticks or tildes) and what it holds up to one of its own
 * kind at least as long, and a line indented four or more that isn't under a list item. */
function codeLines(lines: string[]): boolean[] {
  let fence: { mark: string; count: number; indent: number } | null = null;
  let underItem = false;
  return lines.map((line) => {
    const indent = columns(line);
    const rest = line.replace(/^[ \t]+/, "");
    const run = /^(?:`+|~+)/.exec(rest)?.[0] ?? "";
    if (fence) {
      if (run[0] === fence.mark && run.length >= fence.count && indent <= fence.indent + 3 && !rest.slice(run.length).trim()) fence = null;
      return true;
    }
    if (!rest) return false;
    // An inline span that opens a line ("```x``` is") is not a fence.
    if (run.length >= 3 && (indent <= 3 || underItem) && !(run[0] === "`" && rest.slice(run.length).includes("`"))) {
      fence = { mark: run[0], count: run.length, indent };
      return true;
    }
    if (indent >= 4 && !underItem) return true;
    if (MARKER.test(line)) underItem = true;
    else if (indent === 0) underItem = false;
    return false;
  });
}

/** The lines in a numbered run of two or more that counts up: a list wherever it starts. A run is numbered lines at one indent,
 * with what is indented under them. */
function countingLines(lines: string[], code: boolean[]): Set<number> {
  const counting = new Set<number>();
  const open = new Map<number, { line: number; number: number }[]>();
  const close = (from: number) => {
    for (const [indent, run] of open) {
      if (indent < from) continue;
      if (run.length >= 2 && run.every((r, i) => !i || r.number === run[i - 1].number + 1)) for (const r of run) counting.add(r.line);
      open.delete(indent);
    }
  };
  lines.forEach((line, i) => {
    const marker = code[i] ? null : MARKER.exec(line);
    const indent = /^[ \t]*/.exec(line)![0].length;
    if (marker && /^[0-9]/.test(marker[2])) {
      close(indent + 1);
      const item = { line: i, number: parseInt(marker[2], 10) };
      const run = open.get(indent);
      // Added in place: a copy of the run for each of its lines takes seconds in a very long list.
      if (run) run.push(item);
      else open.set(indent, [item]);
    } else close(!line.trim() || code[i] ? 0 : indent);
  });
  close(0);
  return counting;
}

/** The lines of a message that holds a list; null when it holds none (and is shown as plain words). */
export function bubbleLines(text: string): BubbleLine[] | null {
  /** The number each depth of numbered list is at, so one that goes on after some words is still a list. */
  const at = new Map<number, number>();
  let found = false;
  const source = text.replace(/\r\n/g, "\n").split("\n");
  const code = codeLines(source);
  const counting = countingLines(source, code);
  const lines = source.map((line, i): BubbleLine => {
    const words: BubbleLine = { kind: "words", text: line };
    const marker = code[i] ? null : MARKER.exec(line);
    // "* * *" and "- - -" are a line across, not an item.
    if (!marker || /^\s*([-*])(\s*\1){2,}\s*$/.test(line)) return words;
    const [start, indent, typed] = marker;
    const content = line.slice(start.length);
    if (!content.trim()) return words;
    const number = /^[0-9]/.test(typed) ? parseInt(typed, 10) : null;
    if (number !== null) {
      const last = at.get(indent.length);
      if (number !== 1 && !counting.has(i) && (last === undefined || number !== last + 1)) return words;
      at.set(indent.length, number);
    }
    found = true;
    const depth = Math.min(Math.floor(indent.length / 2), 3);
    return { kind: "item", marker: number === null ? BULLETS[Math.min(depth, BULLETS.length - 1)] : typed, words: content, indent, typed, depth };
  });
  return found ? lines : null;
}
