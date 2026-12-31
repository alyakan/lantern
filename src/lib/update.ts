import type { HighlightCard } from "../types";

/** A line of a coordinator's update: `thread` is the thread it is about, when it starts with an open one's name. */
export interface UpdateLine {
  kind: "ask" | "todo" | "problem" | "point";
  thread: { name: string; slot: string } | null;
  text: string;
}

/** "Login form: merged" as the thread Login form and what is said of it; any other line is only its words. */
function named(line: string, find?: (name: string) => string | null): Pick<UpdateLine, "thread" | "text"> {
  // The longest name first: a thread's own name may have a colon in it.
  const cuts = [...line.matchAll(/\s*[:\u2013\u2014]\s*/g)].reverse();
  for (const cut of cuts) {
    const name = line.slice(0, cut.index).trim();
    const text = line.slice(cut.index + cut[0].length).trim();
    const slot = name && text ? find?.(name) : null;
    if (slot) return { thread: { name, slot }, text };
  }
  return { thread: null, text: line };
}

/**
 * Whether a question or a to-do only says there is none ("none", "n/a", a dash, "none — all merged"): nothing then needs the
 * user, and it is as if the card had no such line. The phone has the same rule (`saysNothing` in Updates.swift).
 */
export function saysNothing(text: string): boolean {
  const said = text.toLowerCase().replace(/^[\s.!]+|[\s.!]+$/g, "");
  // A hyphen only with a space each side, so that "none-interactive mode" stays a question.
  return ["", "none", "n/a", "-", "\u2013", "\u2014"].includes(said) || /^(none|n\/a)(\s*[\u2013\u2014]|\s+-\s)/.test(said);
}

/** What a coordinator's update shows: what is done, and what needs the user (problems among it). */
export function updateLines(card: HighlightCard, find?: (name: string) => string | null): { done: UpdateLine[]; needs: UpdateLine[] } {
  const lines = (card.lines ?? []).map((l): UpdateLine => ({ kind: l.kind, ...named(l.text, find) }));
  return { done: lines.filter((l) => l.kind === "point"), needs: lines.filter((l) => l.kind === "problem" || (l.kind !== "point" && !saysNothing(l.text))) };
}
