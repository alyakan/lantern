/**
 * A turn's summary as the board lays it out: its lead and first sections shown, the rest folded into "N more sections", and
 * the pull request it names as a chip under it.
 */

/** How many sections (a heading and what follows it) show before the rest fold away. */
export const SECTIONS_SHOWN = 2;

export interface SummaryParts {
  /** The lead and the first sections, as markdown. */
  shown: string;
  /** The sections after them, as markdown ("" when there are none). */
  rest: string;
  /** How many sections are in `rest`. */
  more: number;
  /** The pull request it names ("PR #530", "pull request #530"), or null. */
  pr: number | null;
}

const HEADING = /^#{1,6}\s+\S/;
const FENCE = /^\s*```/;

export function summaryParts(text: string): SummaryParts {
  const lines = text.split("\n");
  // Where each section starts: a heading line outside a code block.
  const starts: number[] = [];
  let inCode = false;
  lines.forEach((line, i) => {
    if (FENCE.test(line)) inCode = !inCode;
    else if (!inCode && HEADING.test(line)) starts.push(i);
  });
  const pr = /\b(?:PR|pull request)\s*#(\d+)/i.exec(text);
  const cut = starts[SECTIONS_SHOWN];
  if (cut === undefined) return { shown: text, rest: "", more: 0, pr: pr ? Number(pr[1]) : null };
  return { shown: lines.slice(0, cut).join("\n").trimEnd(), rest: lines.slice(cut).join("\n"), more: starts.length - SECTIONS_SHOWN, pr: pr ? Number(pr[1]) : null };
}
