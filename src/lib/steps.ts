import type { ChatItem } from "../store";
import type { Flavour } from "./flavour";
import { EXPLAINING, flavourWord, FLAVOUR_WORDS } from "./flavourWord";
import { isVerdictNext } from "./review";
import { parsePlanStep } from "./markdown";
import { deckHeading, isDeckAnswers } from "./deck";

/** What a Cards (once Step-by-step) message says it is, from the heading it starts with (see STEPS_PROMPT in args.rs). */
export interface Heading {
  kind: "deck" | "frame" | "plan" | "plan-complete" | "plan-update" | "step" | "done" | "file" | "summary" | "evidence" | "fix" | "switch" | "overview" | "part";
  /** The step's number, and for implementation steps (and Architecture's parts) the plan's length. */
  n: number | null;
  total: number | null;
  title: string;
  /** A switch page: the flavour Claude suggests, and whether it suggests Explain as you go with it. */
  flavour?: Flavour;
  explain?: boolean;
  /** A lettered step ("Step 6b"): the letter, which tells it from step 6a. */
  sub?: string;
  /** A Review page that covers a group of files: the paths of its `Files:` line (the title is then the group's, not a path). */
  files?: string[];
  /** A deck: its name as Claude wrote it ("Plan", "Built", "Findings", …). */
  deck?: string;
}

type UserItem = Extract<ChatItem, { type: "user" }>;

/**
 * A heading's words, after what can come before them: a "#" heading's marks, or a line that is all bold (Claude writes
 * `**Plan step 1: …**` too), and a flavour's name Claude puts in front ("## Review · File 2 of 9"). Then the words:
 * a step may have a letter ("Step 6b") and an "of" that isn't a count ("Step 24 of LUM-2614"), and the title may follow a
 * dash, a colon, "·" or "|".
 */
const HEADING = /^(Frame|Plan step\s+(\d+)([a-z])?|Plan complete|Plan update|Step\s+(\d+)([a-z])?(?:\s+of\s+(\d+|[\w.#-]+))?|File\s+(\d+)\s+of\s+(\d+)|Summary|Done|Evidence(?:\s+(\d+))?|Fix|Switch to\s+(Build|Learn|Review|Debug|Design|Architecture)(?:,\s*explaining as you go)?|Overview|Part\s+(\d+)\s+of\s+(\d+))\b\s*(?:[—–:·|-]+\s*(.*))?$/i;

/** The words of a message's first line when it is set as a heading ("#" marks, or all bold); null when it isn't one. */
export function headingWords(first: string): string | null {
  const line = first.trim();
  const bold = /^\*\*([^*]+?)\*\*:?$/.exec(line);
  const words = /^#{1,3}\s/.test(line) ? line.replace(/^#{1,3}\s*/, "").replace(/^\*\*([^*]+)\*\*$/, "$1") : bold ? bold[1] : null;
  return words === null ? null : words.trim().replace(/^(?:Build|Learn|Review|Debug|Design|Architecture)\s*[·|:—–-]\s*/i, "");
}

/**
 * incremental-pr-review's own file line, when Claude writes the skill's format rather than a "# File N of M" heading:
 * `**nodejs/src/index.ts** (+2 −0)`. And its closing line, when it names itself: `**Summary**`, `Summary: …`.
 */
const FILE_LINE = /^\*\*\s*`?([^*`\n]+?)`?\s*\*\*\s*\(\s*(\+\d+\s*[−–-]\s*\d+)\s*\)\s*$/;
const SUMMARY_LINE = /^(?:\*\*Summary\*\*|Summary:)\s*[—–:-]?\s*(.*)$/i;

const fileTitle = (file: RegExpExecArray) => `${file[1].trim()} (${file[2].replace(/\s+/g, " ")})`;

/** The line after the heading, if it's the skill's file line. */
const fileLineUnder = (text: string) => FILE_LINE.exec((text.split("\n").filter((l) => l.trim())[1] ?? "").trim());

/** A group page's first line under its heading: `Files: a/b.ts, c/d.ts` (also bold, or with the paths in backticks). */
const FILES_LINE = /^(?:\*\*)?Files:?(?:\*\*)?:?[ \t]*(.+)$/i;

/** The paths of the `Files:` line right under the heading, when the page has one (a Review page for a group of files). */
export function filesUnder(text: string): string[] | null {
  const m = FILES_LINE.exec((text.split("\n").filter((l) => l.trim())[1] ?? "").trim());
  const files = (m?.[1] ?? "").split(",").map((f) => f.replace(/\*\*/g, "").trim().replace(/^`+|`+$/g, "").trim()).filter(Boolean);
  return files.length ? files : null;
}

const filesOf = (text: string) => {
  const files = filesUnder(text);
  return files ? { files } : {};
};

/** The heading a message's first line is, if it is one. */
function parseHeadingLine(text: string): Heading | null {
  const deck = deckHeading(text);
  if (deck) return { kind: "deck", n: null, total: null, title: deck.title, deck: deck.name };
  const first = (text.split("\n").find((l) => l.trim()) ?? "").trim();
  const file = FILE_LINE.exec(first);
  if (file) return { kind: "file", n: null, total: null, title: fileTitle(file) };
  const summary = SUMMARY_LINE.exec(first);
  if (summary) return { kind: "summary", n: null, total: null, title: summary[1].replace(/\*\*/g, "").trim() };
  const words = headingWords(first);
  const m = words === null ? null : HEADING.exec(words);
  if (!m) return null;
  const word = m[1].toLowerCase();
  const title = (m[13] ?? "").replace(/\*\*/g, "").trim();
  const sub = (letter: string | undefined) => (letter ? { sub: letter.toLowerCase() } : {});
  if (word.startsWith("switch to")) {
    const { flavour, explain } = flavourWord(m[10]);
    return { kind: "switch", n: null, total: null, title, flavour, ...(explain || new RegExp(EXPLAINING, "i").test(words ?? "") ? { explain: true } : {}) };
  }
  if (word.startsWith("evidence")) return { kind: "evidence", n: m[9] ? Number(m[9]) : null, total: null, title };
  if (word === "fix") return { kind: "fix", n: null, total: null, title };
  if (word.startsWith("file")) return { kind: "file", n: Number(m[7]), total: Number(m[8]), title, ...filesOf(text) };
  if (word === "summary") return { kind: "summary", n: null, total: null, title };
  if (word === "frame") return { kind: "frame", n: null, total: null, title };
  if (word === "overview") return { kind: "overview", n: null, total: null, title };
  if (word.startsWith("part")) return { kind: "part", n: Number(m[11]), total: Number(m[12]), title };
  if (word.startsWith("plan step")) return { kind: "plan", n: Number(m[2]), total: null, title, ...sub(m[3]) };
  if (word === "plan update") return { kind: "plan-update", n: null, total: null, title };
  if (word === "plan complete") return { kind: "plan-complete", n: null, total: Number(/(\d+)\s*steps?\b/i.exec(title)?.[1] ?? /(\d+)/.exec(title)?.[1] ?? NaN) || null, title };
  if (word.startsWith("step")) {
    // "of 5" is the plan's length; "of LUM-2614" is a ticket, not a count.
    const total = m[6] && /^\d+$/.test(m[6]) ? Number(m[6]) : null;
    // A review written under Build's headings (the chat was switched to Review and Claude kept the old format): a
    // "Step N of M" whose first line is the skill's file line is that file.
    const under = fileLineUnder(text);
    if (under) return { kind: "file", n: Number(m[4]), total, title: fileTitle(under) };
    return { kind: "step", n: Number(m[4]), total, title, ...sub(m[5]) };
  }
  return { kind: "done", n: null, total: null, title };
}

/** How many lines of its own Claude may write before a page's heading, and still have the page read. */
const LEAD_IN_LINES = 2;

/**
 * The line a message's heading is on: its first line, or, when Claude opened with a sentence or two of its own ("Feature
 * flags are … so here is the map."), the "#" heading after that lead-in. 0 when the first line is the heading, or when
 * there is no heading to be found in the first few lines: a message that goes on in prose is no page.
 */
function headingAt(text: string): number {
  const lines = text.split("\n");
  const firstAt = lines.findIndex((l) => l.trim());
  // A first line that is a heading of any kind, a fence, a list or a table isn't a lead-in to one.
  if (firstAt < 0 || /^(#|\*\*|```|~~~|[-*+>|]\s|\d+[.)]\s)/.test(lines[firstAt].trim())) return 0;
  let prose = 0;
  for (let i = firstAt + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/^```|^~~~/.test(line)) return 0;
    if (/^#{1,3}\s/.test(line)) return parseHeadingLine(lines.slice(i).join("\n")) ? i : 0;
    if (++prose >= LEAD_IN_LINES) return 0;
  }
  return 0;
}

/** The heading a page's message opens with (see `headingAt`), or null when it has none. */
export function parseHeading(text: string): Heading | null {
  const at = headingAt(text);
  return parseHeadingLine(at > 0 ? text.split("\n").slice(at).join("\n") : text);
}

/** One exchange on a page: what you sent, and Claude's reply to it. */
export interface StepTurn {
  prompt: UserItem;
  /** The reply's items, with the heading line taken out of the message it opens (it's the page's title). */
  items: ChatItem[];
  heading: Heading | null;
  /** The backend's turn number, for its changes; null when unknown (earlier turns of a reopened session). */
  turn: number | null;
  /** The message the heading opened (the step itself), if the reply had one. */
  messageId: string | null;
  /**
   * The reply repeats the step's heading but answers a question: it belongs in the discussion, and the step stays as
   * it was (Claude often keeps the heading on an answer).
   */
  answer?: boolean;
}

/**
 * One step, however many exchanges it took: the one that brought it, then questions about it and revisions of it
 * (replies under the same heading, or with none).
 */
export interface StepPage {
  key: string;
  /** The latest heading: the step's current title. */
  heading: Heading | null;
  turns: StepTurn[];
  /** Which turn holds the version the page shows: the latest with a heading. */
  main: number;
  /** The turns whose changes are this step's (null: some aren't known). */
  range: { from: number; to: number } | null;
}

// The heading line comes out of the message (it's the page's title): a "#" heading, a bold one, or the skill's bold file
// or summary line. A file line or a group's `Files:` line right under a heading says the same as the heading (the page
// shows the files itself), so it goes too.
const withoutHeadingLine = (text: string) => {
  const first = (text.split("\n").find((l) => l.trim()) ?? "").trim();
  const rest = text.replace(/^\s*[^\n]*\n?/, "").replace(/^\s+/, "");
  const sayingTheSame = !FILE_LINE.test(first) && (fileLineUnder(text) || parseHeadingLine(text)?.files);
  return sayingTheSame ? rest.replace(/^[^\n]*\n?/, "").replace(/^\s+/, "") : rest;
};
// A sentence Claude wrote before the heading stays, above what follows it.
const withoutHeading = (text: string) => {
  const at = headingAt(text);
  if (at === 0) return withoutHeadingLine(text);
  const lines = text.split("\n");
  const lead = lines.slice(0, at).join("\n").trim();
  const rest = withoutHeadingLine(lines.slice(at).join("\n"));
  return lead ? `${lead}\n\n${rest}` : rest;
};

// Files the skill's way (and Evidence pages without a number) are told apart by title; suggestions by flavour.
// A deck is told apart by its name, and a Built deck of one step (a card after each step) by its step too.
const deckKey = (h: Heading) => `deck:${(h.deck ?? "").toLowerCase()}${/^step\s+\d+/i.exec(h.title)?.[0].toLowerCase() ?? ""}`;
const headingKey = (h: Heading | null) => (h?.kind === "deck" ? deckKey(h) : h ? `${h.kind}:${h.n ?? (h.kind === "file" || h.kind === "evidence" || h.kind === "plan-update" ? h.title : (h.flavour ?? ""))}${h.sub ?? ""}` : null);

/** Added to a message sent with ⌘Enter on a Step-by-step page: do this, and count the step as approved. */
export const NEXT_SUFFIX = "Once that's done, this step is approved: go on to the next step.";
export const andNext = (text: string) => `${text.trim()}\n\n${NEXT_SUFFIX}`;
/**
 * A Build step's two buttons: approve it and say whether to commit it, in one answer. Claude's own "Commit step N?"
 * would otherwise be a page of its own after every Next (STEPS_PROMPT tells it the buttons answer it).
 */
export const COMMIT_NEXT = "Next. Commit this step first.";
export const SKIP_COMMIT_NEXT = "Next. Don't commit this step.";
export const isCommitAnswer = (text: string) => text.trim() === COMMIT_NEXT || text.trim() === SKIP_COMMIT_NEXT;
/** Asks for the map again from any flavour: one new Overview, then back to the flavour the chat is in (see STEPS_PROMPT). */
export const UPDATE_MAP = "Update the architecture map.";
/** A prompt that moves on to the next step: an approval, a flavour started, or a message sent with ⌘Enter. */
export const movesOn = (text: string) => isDeckAnswers(text) || isApproval(text) || isCommitAnswer(text) || isVerdictNext(text) || startedFlavour(text) !== null || stayedIn(text) || continuedIn(text) || text.trimEnd().endsWith(NEXT_SUFFIX);

/** The answers to a switch page: start a flavour, or stay in the one you're in. */
export const startText = (label: string, explain = false) => `Start ${label}${explain ? ", explaining as you go" : ""}.`;
export const stayText = (label: string) => `Stay in ${label}.`;
/** The flavour a "Start Debug." answer starts, if that's what the prompt is. */
export function startedFlavour(text: string): Flavour | null {
  return startedChoice(text)?.flavour ?? null;
}

/** "Start Debug." or "Start Build, explaining as you go.": the flavour, and whether Explain as you go is on with it. */
export function startedChoice(text: string): { flavour: Flavour; explain: boolean } | null {
  const m = new RegExp(`^start\\s+(${FLAVOUR_WORDS})\\b(${EXPLAINING})?[.!]*$`, "i").exec(text.trim());
  if (!m) return null;
  const { flavour, explain } = flavourWord(m[1]);
  return { flavour, explain: explain || !!m[2] };
}
/** What a flavour picked from the badge mid-chat sends at once, with the note that switches it: "Continue in Review." */
export const continueText = (label: string, explain = false) => `Continue in ${label}${explain ? ", explaining as you go" : ""}.`;
export const continuedIn = (text: string) => new RegExp(`^continue in\\s+(${FLAVOUR_WORDS})\\b(${EXPLAINING})?[.!]*$`, "i").test(text.trim());
/** A "Stay in Build." answer: carry on as before. */
export const stayedIn = (text: string) => new RegExp(`^stay in\\s+(${FLAVOUR_WORDS})\\b(${EXPLAINING})?[.!]*$`, "i").test(text.trim());
/** What to show of a prompt: without the ⌘Enter suffix. */
export const promptText = (text: string) => text.trimEnd().replace(NEXT_SUFFIX, "").trimEnd();

function turnsOf(items: ChatItem[]): StepTurn[] {
  const turns: StepTurn[] = [];
  for (const it of items) {
    if (it.type === "user") turns.push({ prompt: it, items: [], heading: null, turn: it.turn ?? null, messageId: null });
    else turns[turns.length - 1]?.items.push(it);
  }
  for (const t of turns) {
    const at = t.items.map((it) => it.type === "assistant" && parseHeading(it.text) !== null).lastIndexOf(true);
    if (at < 0) continue;
    const msg = t.items[at] as Extract<ChatItem, { type: "assistant" }>;
    t.heading = parseHeading(msg.text);
    t.messageId = msg.id;
    t.items = t.items.map((it, i) => (i === at ? { ...msg, text: withoutHeading(msg.text) } : it));
  }
  return turns;
}

/**
 * The conversation as pages, one per step. A reply under a new heading starts a page, and so does a prompt that moves
 * on (so the next step's page is there while it streams); a question or change request whose reply keeps the heading,
 * or has none, stays on its step's page.
 */
export function pagesOf(items: ChatItem[]): StepPage[] {
  const pages: StepPage[] = [];
  for (const t of turnsOf(items)) {
    const last = pages[pages.length - 1];
    const key = headingKey(t.heading);
    const lastKey = last ? headingKey(last.heading) : null;
    // The same step only when both have the same heading: two replies without one (Claude didn't write them) aren't
    // the same step, so a prompt that moves on still gets a new page.
    // A deck sent back with nothing to change moves on, even to a deck of the same name (another round of Evidence); one
    // sent back with changes comes back as the same deck, rewritten.
    const nextDeck = t.heading?.kind === "deck" && isDeckAnswers(t.prompt.text) && !/^Card\s+\d+:\s*Change:/im.test(t.prompt.text);
    // A message sent mid-turn, before the reply had its heading: that reply is still this page's, so its heading names it.
    const joins = t.prompt.midTurn && lastKey === null && !movesOn(t.prompt.text);
    const stays = last && !nextDeck && (joins || (key !== null && key === lastKey) || (key === null && !movesOn(t.prompt.text)));
    if (stays) {
      // A reply under the step's heading replaces the step only if it is the step, rewritten: not an answer to a
      // question, and not a reply that drops the step's plan (File / Change / Verify) for a discussion of it.
      if (t.heading && last.heading && (isQuestion(t.prompt.text) || (planShaped(stepText(last)) && !planShaped(stepText(t))))) t.answer = true;
      last.turns.push(t);
      if (t.heading && !t.answer) {
        last.heading = t.heading;
        last.main = last.turns.length - 1;
      }
    } else pages.push({ key: t.prompt.id, heading: t.heading, turns: [t], main: 0, range: null });
  }
  // Files written the skill's way are numbered in the order they came.
  let files = 0;
  for (const page of pages) {
    if (page.heading?.kind !== "file") continue;
    files++;
    if (page.heading.n === null) page.heading = { ...page.heading, n: files };
  }
  for (const page of pages) {
    const numbers = page.turns.map((t) => t.turn);
    page.range = numbers.every((n): n is number => n !== null) ? { from: numbers[0], to: numbers[numbers.length - 1] } : null;
  }
  return pages;
}

/**
 * A page's title: its heading's, or, when Claude didn't write one, the first line of the step's message (markdown
 * taken out, cut to a readable length).
 */
export function pageTitle(page: StepPage): string | null {
  if (page.heading?.title) return page.heading.title;
  const text = page.turns[page.main].items.find((it) => it.type === "assistant" && it.text.trim());
  if (text?.type !== "assistant") return null;
  const line = text.text.trim().split("\n")[0].replace(/^#+\s*/, "").replace(/[*_`]/g, "").trim();
  return line.length > 90 ? `${line.slice(0, 88).trimEnd()}…` : line;
}

/** "Plan step 2", "Step 3 of 5", …: the page's place in the flow. */
export function pageLabel(h: Heading | null): string {
  if (!h) return "Step";
  switch (h.kind) {
    case "deck":
      return `${h.deck ?? ""} deck`.trim();
    case "frame":
      return "Frame";
    case "plan":
      return `Plan step ${h.n}${h.sub ?? ""}`;
    case "plan-complete":
      return "Plan complete";
    case "plan-update":
      return "Plan update";
    case "step":
      return h.total ? `Step ${h.n}${h.sub ?? ""} of ${h.total}` : `Step ${h.n}${h.sub ?? ""}`;
    case "done":
      return "Done";
    case "file":
      return h.total ? `File ${h.n} of ${h.total}` : h.n ? `File ${h.n}` : "File";
    case "summary":
      return "Summary";
    case "evidence":
      return h.n ? `Evidence ${h.n}` : "Evidence";
    case "fix":
      return "Fix";
    case "switch":
      return "Suggestion";
    case "overview":
      return "Overview";
    case "part":
      return `Part ${h.n} of ${h.total}`;
  }
}

/** The text of the step a turn wrote (its heading's message). */
function stepText(p: StepPage | StepTurn): string {
  const t = "turns" in p ? p.turns[p.main] : p;
  const msg = t.items.find((it) => it.id === t.messageId);
  return msg?.type === "assistant" ? msg.text : "";
}

/** Whether a message holds incremental-dev's plan block (File / Change / Verify in a code block). */
function planShaped(text: string): boolean {
  for (const m of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) if (parsePlanStep(m[1])) return true;
  return false;
}

// "Can you also handle the empty list?" ends with "?" but asks for a change: a modal or "you" with an action verb.
const CHANGE_VERBS = "add|change|fix|handle|rename|update|make|remove|delete|use|move|include|drop|split|merge|replace|rewrite|reword|implement|support|skip|keep";
const CHANGE_ASK = new RegExp(`^(?:(?:please|also|and|ok|okay|so|then)[,]?\\s+)*(?:(?:can|could|would|will)\\s+)?you\\s+(?:(?:also|just|now|please|first|still)\\s+)*(?:${CHANGE_VERBS})\\b`, "i");
// "Could add a test for the empty case" / "Should rename it to X": no "you", no "?", and an action verb right after the modal.
const BARE_CHANGE_ASK = new RegExp(`^(?:(?:please|also|and|ok|okay|so|then)[,]?\\s+)*(?:could|should)\\s+(?:(?:also|just|now|please|first|still)\\s+)*(?:${CHANGE_VERBS})\\b`, "i");

/**
 * A prompt that asks about the step rather than asking to change it: it ends with "?", or opens like a question or a
 * request to explain ("why…", "what is…", "can you explain…", "tell me more…").
 */
export const isQuestion = (text: string) => {
  const t = promptText(text).trim();
  if (movesOn(text) || CHANGE_ASK.test(t) || (BARE_CHANGE_ASK.test(t) && !/\?\s*$/.test(t))) return false;
  return /\?\s*$/.test(t) || /^(why|what|what's|whats|how|when|where|which|who|whose|is|are|was|were|does|do|did|should|would|could|can|will|explain|elaborate|clarify|tell me|walk me through|help me understand|i don'?t (get|understand)|remind me)\b/i.test(t);
};

/** A prompt that just moves on ("Next", "ok", "yes"), rather than asking for a change. */
export const isApproval = (text: string) => /^(next|ok(ay)?|yes|y|go( on| ahead)?|continue|approved?|lgtm|👍)[.!]*$/i.test(text.trim());
