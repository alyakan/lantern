import type { ReplyPart } from "../../shared/protocol/generated/ReplyPart";

/**
 * A reply in the order it is read, its words and its live views; null when it has no view to draw, so it is all words. The
 * phone's is replySegments (Widgets.swift). `parts` are laid out as far as the last view: what the text has after them is the
 * end of it.
 */
export function replySegments(text: string, parts: ReplyPart[] | undefined, streaming: boolean): ReplyPart[] | null {
  if (!parts) return null;
  // One that was never finished isn't drawn once the reply is over.
  const drawn = parts.filter((p) => !p.widget || p.widget.done || streaming);
  if (!drawn.some((p) => p.widget)) return null;
  const said = parts.map((p) => p.text).join("");
  if (!text.startsWith(said)) return said.startsWith(text) ? drawn : null;
  const tail = text.slice(said.length);
  if (!tail) return drawn;
  const last = drawn[drawn.length - 1];
  return last.widget ? [...drawn, { text: tail }] : [...drawn.slice(0, -1), { ...last, text: last.text + tail }];
}
