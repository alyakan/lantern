/** A commit's id, with the words that lead to it: "(4a21dedb)", " as 4a21dedb", " in commit 4a21dedb". Seven to forty
 * hex digits, at least one of them a number and one a letter, so a word or a plain number isn't taken for one. */
const COMMIT = /\s*(?:\((?:commits?\s+)?ID(?:(?:,|\s+and|\.\.\.?)\s*ID)*\)|(?:\b(?:as|at|in|to|from)\s+)?(?:\bcommits?\s+)?ID(?:(?:,|\s+and|\.\.\.?)\s*ID)*)/.source;
const ID = "`?\\b(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\\b`?";
const COMMITS = new RegExp(COMMIT.replace(/ID/g, () => ID), "g");

/** What a line says without the commits it names; they are in its details. */
export const withoutCommits = (text: string) => text.replace(COMMITS, "").replace(/\s+([.,;:])/g, "$1").trim();

/** The first sentence of a longer text, in plain words: no Markdown marks, no commits. */
export function leadOf(text: string): string {
  const first = text.split("\n").map((l) => l.replace(/^\s*(?:#{1,6}|[-*>]|\d+\.)\s+/, "").trim()).find((l) => /[\p{L}\p{N}]/u.test(l)) ?? "";
  const plain = withoutCommits(first).replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  return plain.match(/^.*?[.!?](?=\s+[\p{Lu}\p{N}])/u)?.[0] ?? plain;
}
