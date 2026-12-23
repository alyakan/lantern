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
          const from = open.info.replace(/^[\w+#.-]*[\s:]*/, "");
          parts.push({ kind: "code", source: lines.slice(i, end + 1).join("\n"), ...(from ? { from } : {}) });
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
