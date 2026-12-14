/**
 * Cards: a deck is one message of Claude's holding a stage of the work as short flash cards (see docs/cards-format.md and
 * STEPS_PROMPT in args.rs). This reads a deck, keeps the user's marks on its cards until it is sent, writes the one
 * "Deck answers" message that sends it, and reads that message back to show a sent deck's marks. The phone's
 * Deck.swift reads and writes the same text.
 */

/** A deck's heading: `# Plan deck — Phone reconnect after sleep`. */
const DECK_HEADING = /^#\s+(?:\*\*)?([A-Za-z][\w-]*(?:\s+[A-Za-z][\w-]*)?)\s+deck(?:\*\*)?\s*[—–:-]+\s*(.*)$/i;
/** A card's or a check's heading: `## Card 3 — Check the link on wake`. */
const CARD_HEADING = /^##\s+(Card|Check)\s+(\d+)\s*[—–:-]+\s*(.*)$/i;
const BACK = /^###\s+(why|back)\b.*$/i;
const META = /^(?:\*\*)?(Files|Severity|Covers|Base)(?:\*\*)?\s*:(?:\*\*)?\s*(.*)$/i;
const ANSWER = /^([A-F])[.)]\s+(.*)$/;
const RIGHT = /\s*\(right\)\s*$/i;
const CHANGED = /\s*\(changed\)\s*$/i;

export type Severity = "blocker" | "should-fix" | "nit";

export interface CheckAnswer {
  letter: string;
  text: string;
  right: boolean;
}

export interface DeckCard {
  /** "card" or "check" with its number: "card-3", "check-1". Unique in a deck. */
  key: string;
  kind: "card" | "check";
  n: number;
  title: string;
  /** Claude rewrote it after the user asked for a change. */
  changed: boolean;
  /** One sentence under the title (a check has none). */
  gist: string;
  /** The rest of the front, as markdown (a check's answers are taken out). */
  front: string;
  /** The back: the why, as markdown ("" when the card has none). */
  back: string;
  files: string[];
  severity: Severity | null;
  covers: string[];
  base: string | null;
  /** A check's answers, A to F; empty for a card. */
  answers: CheckAnswer[];
}

export interface Deck {
  /** "Plan", "Built", "Findings", … as Claude wrote it. */
  name: string;
  title: string;
  /** What Claude wrote between the heading and the first card. */
  lead: string;
  cards: DeckCard[];
}

/** The deck's heading, if `text` opens with one: its name and title. */
export function deckHeading(text: string): { name: string; title: string } | null {
  const first = (text.split("\n").find((l) => l.trim()) ?? "").trim();
  const m = DECK_HEADING.exec(first);
  if (!m) return null;
  return { name: titleCase(m[1]), title: m[2].replace(/\*\*/g, "").trim() };
}

const titleCase = (s: string) => s.trim().replace(/\s+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const SEVERITIES: Severity[] = ["blocker", "should-fix", "nit"];
const severityOf = (s: string): Severity | null => {
  const word = s.trim().toLowerCase().replace(/[`*.]/g, "").replace(/\s+/g, "-");
  return SEVERITIES.find((v) => word.startsWith(v)) ?? null;
};
const listOf = (s: string) =>
  s
    .split(",")
    .map((p) => p.replace(/\*\*/g, "").trim().replace(/^`+|`+$/g, "").trim())
    .filter(Boolean);

/** A deck message, read: null when it isn't one. A deck still streaming in reads as far as it has come. */
export function parseDeck(text: string): Deck | null {
  const heading = deckHeading(text);
  if (!heading) return null;
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim()) + 1;
  const lead: string[] = [];
  const sections: { head: RegExpExecArray; lines: string[] }[] = [];
  let fence = false;
  for (const line of lines.slice(start)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const head = fence ? null : CARD_HEADING.exec(line.trim());
    if (head) sections.push({ head, lines: [] });
    else if (sections.length) sections[sections.length - 1].lines.push(line);
    else lead.push(line);
  }
  return { ...heading, lead: lead.join("\n").trim(), cards: sections.map((s) => readCard(s.head, s.lines)) };
}

function readCard(head: RegExpExecArray, lines: string[]): DeckCard {
  const kind = head[1].toLowerCase() === "check" ? "check" : "card";
  const n = Number(head[2]);
  const rawTitle = head[3].replace(/\*\*/g, "").trim();
  // The back starts at its own heading, outside a code block.
  let fence = false;
  let backAt = -1;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && backAt < 0 && BACK.test(line.trim())) backAt = i;
  });
  const frontLines = backAt < 0 ? lines : lines.slice(0, backAt);
  const back = backAt < 0 ? "" : lines.slice(backAt + 1).join("\n").trim();
  const card: DeckCard = { key: `${kind}-${n}`, kind, n, title: rawTitle.replace(CHANGED, "").trim(), changed: CHANGED.test(rawTitle), gist: "", front: "", back, files: [], severity: null, covers: [], base: null, answers: [] };
  const rest: string[] = [];
  fence = false;
  for (const line of frontLines) {
    const t = line.trim();
    if (/^(```|~~~)/.test(t)) fence = !fence;
    const meta = fence ? null : META.exec(t);
    const answer = fence || kind !== "check" ? null : ANSWER.exec(t);
    if (meta) {
      const [, label, value] = meta;
      const which = label.toLowerCase();
      if (which === "files") card.files = listOf(value);
      else if (which === "severity") card.severity = severityOf(value);
      else if (which === "covers") card.covers = listOf(value);
      else card.base = value.replace(/[`*]/g, "").trim() || null;
    } else if (answer) {
      card.answers.push({ letter: answer[1], text: answer[2].replace(RIGHT, "").trim(), right: RIGHT.test(answer[2]) });
    } else if (!fence && !card.gist && kind === "card" && t && !/^(```|~~~|[-*+>|]\s|\d+[.)]\s|#)/.test(t) && !rest.some((l) => l.trim())) {
      card.gist = t;
    } else rest.push(line);
  }
  card.front = rest.join("\n").trim();
  return card;
}

/** Whether a card is answered Agree / Reject (a finding or a concern) rather than Got it / Change. */
export const isFinding = (card: DeckCard) => card.severity !== null;

/** What the user gave a card. */
export type Mark = { kind: "got" } | { kind: "change"; note: string } | { kind: "agree" } | { kind: "reject" } | { kind: "pick"; letter: string };
export type Marks = Record<string, Mark>;

/** How a locked plan is built: straight through, or stopping on a card after each step. */
export type BuildPace = "through" | "each";
export const PACE_LINE: Record<BuildPace, string> = { through: "Then: lock the plan and build straight through.", each: "Then: lock the plan and build, a card after each step." };

const ANSWERS = /^Deck answers\b/i;
/** A prompt that sends a deck's answers. */
export const isDeckAnswers = (text: string) => ANSWERS.test(text.trim());

/** Every card of the deck has a mark (a check, a pick). */
export const allMarked = (deck: Deck, marks: Marks) => deck.cards.every((c) => marks[c.key] !== undefined);
/** The cards that ask for a change. */
export const changesOf = (deck: Deck, marks: Marks) => deck.cards.filter((c) => marks[c.key]?.kind === "change");

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");

/** A mark as its answer line says it: "Got it.", "Change: …", "picked B (right)." */
function markLine(card: DeckCard, mark: Mark): string {
  const label = `${card.kind === "check" ? "Check" : "Card"} ${card.n}`;
  switch (mark.kind) {
    case "got":
      return `${label}: Got it.`;
    case "agree":
      return `${label}: Agree.`;
    case "reject":
      return `${label}: Reject.`;
    case "change":
      return `${label}: Change: ${oneLine(mark.note) || "change this card"}.`;
    case "pick": {
      const right = card.answers.find((a) => a.right)?.letter;
      return `${label}: picked ${mark.letter}${right ? (right === mark.letter ? " (right)" : " (wrong)") : ""}.`;
    }
  }
}

/**
 * The message that sends a deck: a line per card, in order, then how to build (a Plan deck with nothing to change), then
 * the user's own note. Cards without a mark are left out (the deck can't be sent until every one has one).
 */
export function deckAnswers(deck: Deck, marks: Marks, { pace = "through", note = "" }: { pace?: BuildPace; note?: string } = {}): string {
  const lines = [`Deck answers — ${deck.name} deck`];
  for (const card of deck.cards) {
    const mark = marks[card.key];
    if (mark) lines.push(markLine(card, mark));
  }
  if (deck.name.toLowerCase() === "plan" && changesOf(deck, marks).length === 0) lines.push(PACE_LINE[pace]);
  const own = note.trim();
  return own ? `${lines.join("\n")}\n\n${own}` : lines.join("\n");
}

/** A sent deck's marks, read back from the answers message that sent it (empty when it isn't one). */
export function marksFromAnswers(text: string): Marks {
  const marks: Marks = {};
  if (!isDeckAnswers(text)) return marks;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const card = /^Card\s+(\d+):\s*(Got it|Agree|Reject|Change:\s*(.*))\.?$/i.exec(line);
    if (card) {
      const word = card[2].toLowerCase();
      const key = `card-${card[1]}`;
      if (word.startsWith("got")) marks[key] = { kind: "got" };
      else if (word === "agree") marks[key] = { kind: "agree" };
      else if (word === "reject") marks[key] = { kind: "reject" };
      else marks[key] = { kind: "change", note: (card[3] ?? "").replace(/\.$/, "").trim() };
      continue;
    }
    const check = /^Check\s+(\d+):\s*picked\s+([A-F])\b/i.exec(line);
    if (check) marks[`check-${check[1]}`] = { kind: "pick", letter: check[2].toUpperCase() };
  }
  return marks;
}

/** The build pace an answers message asked for, if it says. */
export function paceFromAnswers(text: string): BuildPace | null {
  if (text.includes(PACE_LINE.each)) return "each";
  if (text.includes(PACE_LINE.through)) return "through";
  return null;
}

/** What a question about one card sends. */
export const askText = (card: DeckCard, question: string) => `About ${card.kind} ${card.n} — ${card.title}: ${question.trim()}`;
/** The card a prompt asks about: `{kind, n}` and the question, or null when it isn't one. */
export function askedAbout(text: string): { key: string; question: string } | null {
  const m = /^About\s+(card|check)\s+(\d+)\b[^:\n]*:\s*([\s\S]*)$/i.exec(text.trim());
  return m ? { key: `${m[1].toLowerCase()}-${m[2]}`, question: m[3].trim() } : null;
}

/** The marks a deck has: the sent ones once it was sent, else the draft. */
export const tally = (deck: Deck, marks: Marks) => {
  let got = 0;
  let change = 0;
  let agree = 0;
  let reject = 0;
  let right = 0;
  let wrong = 0;
  for (const card of deck.cards) {
    const m = marks[card.key];
    if (!m) continue;
    if (m.kind === "got") got++;
    else if (m.kind === "change") change++;
    else if (m.kind === "agree") agree++;
    else if (m.kind === "reject") reject++;
    else if (card.answers.find((a) => a.letter === m.letter)?.right) right++;
    else wrong++;
  }
  return { got, change, agree, reject, right, wrong, marked: Object.keys(marks).filter((k) => deck.cards.some((c) => c.key === k)).length, total: deck.cards.length };
};

/** Marks not yet sent, per chat and deck, kept while the app runs (switching chats redraws the view), like review verdicts. */
const unsent = new Map<string, Record<string, Marks>>();
export const rememberMarks = (slot: string, marks: Record<string, Marks>) => unsent.set(slot, marks);
export const recallMarks = (slot: string) => unsent.get(slot) ?? {};
