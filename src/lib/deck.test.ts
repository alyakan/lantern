import { describe, expect, it } from "vitest";
import { allMarked, askedAbout, askText, changesOf, deckAnswers, deckHeading, isDeckAnswers, marksFromAnswers, paceFromAnswers, parseDeck, tally, type Marks } from "./deck";

const PLAN = `# Plan deck — Phone reconnect after sleep
A short lead-in.
## Card 1 — Socket keeps its pairing
Reopening a socket reuses the pairing.
Files: \`mobile/src/link/socket.ts:40\`, \`mobile/src/link/pairing.ts\`
\`\`\`ts
reopen({ keepPairing: true })
## not a card, inside a fence
\`\`\`
### Why
A fresh pairing would mean scanning the code again.
## Card 2 — Check the link on wake (changed)
Ping the Mac when the app wakes.
### Why
A ping tells a live socket from a dead one.
## Check 1 — What does the phone do when the ping fails?
A. Waits for the keep-alive timer
B. Opens a fresh socket, same pairing (right)
C) Asks you to pair again
### Why
The pairing is kept.`;

describe("reading a deck", () => {
  it("reads the heading, its cards, their fronts and backs, and a check's answers", () => {
    const deck = parseDeck(PLAN)!;
    expect(deck).toMatchObject({ name: "Plan", title: "Phone reconnect after sleep", lead: "A short lead-in." });
    expect(deck.cards.map((c) => c.key)).toEqual(["card-1", "card-2", "check-1"]);
    const [one, two, check] = deck.cards;
    expect(one).toMatchObject({ title: "Socket keeps its pairing", gist: "Reopening a socket reuses the pairing.", files: ["mobile/src/link/socket.ts:40", "mobile/src/link/pairing.ts"], back: "A fresh pairing would mean scanning the code again.", changed: false });
    expect(one.front).toContain("## not a card, inside a fence");
    expect(two).toMatchObject({ title: "Check the link on wake", changed: true, front: "" });
    expect(check.answers).toEqual([
      { letter: "A", text: "Waits for the keep-alive timer", right: false },
      { letter: "B", text: "Opens a fresh socket, same pairing", right: true },
      { letter: "C", text: "Asks you to pair again", right: false },
    ]);
    expect(check.gist).toBe("");
  });

  it("reads a finding's severity and a part's covers, in any case and with bold labels", () => {
    const deck = parseDeck("# findings deck: Fix the wake ping\n## Card 2 — Ping never times out\nThe timeout is never armed.\n**Severity:** Should-fix\nFiles: `mobile/src/link/socket.ts:41`\n### Why\nIt hangs.\n## Card 3 — Gateway\nOne stream per Mac.\nCovers: gateway, hub")!;
    expect(deck.name).toBe("Findings");
    expect(deck.cards[0]).toMatchObject({ severity: "should-fix", files: ["mobile/src/link/socket.ts:41"] });
    expect(deck.cards[1]).toMatchObject({ severity: null, covers: ["gateway", "hub"] });
  });

  it("is not a deck without its heading, and a page heading is not one", () => {
    expect(parseDeck("## Card 1 — no deck")).toBeNull();
    expect(deckHeading("# Step 2 of 4 — Bump the version")).toBeNull();
    expect(deckHeading("# Built deck — Step 2 of 6, Retry with a backoff")).toEqual({ name: "Built", title: "Step 2 of 6, Retry with a backoff" });
  });
});

describe("answering a deck", () => {
  const deck = parseDeck(PLAN)!;

  it("sends a line per card and how to build, and reads it back", () => {
    const marks: Marks = { "card-1": { kind: "got" }, "card-2": { kind: "got" }, "check-1": { kind: "pick", letter: "C" } };
    expect(allMarked(deck, marks)).toBe(true);
    const text = deckAnswers(deck, marks, { pace: "each", note: "Thanks." });
    expect(text).toBe("Deck answers — Plan deck\nCard 1: Got it.\nCard 2: Got it.\nCheck 1: picked C (wrong).\nThen: lock the plan and build, a card after each step.\n\nThanks.");
    expect(isDeckAnswers(text)).toBe(true);
    expect(marksFromAnswers(text)).toEqual(marks);
    expect(paceFromAnswers(text)).toBe("each");
  });

  it("asks for a change on one line, and says nothing of building then", () => {
    const marks: Marks = { "card-1": { kind: "got" }, "card-2": { kind: "change", note: "Also cover\na Mac that sleeps." } };
    expect(allMarked(deck, marks)).toBe(false);
    expect(changesOf(deck, marks).map((c) => c.n)).toEqual([2]);
    const text = deckAnswers(deck, marks);
    expect(text).toBe("Deck answers — Plan deck\nCard 1: Got it.\nCard 2: Change: Also cover a Mac that sleeps.");
    expect(marksFromAnswers(text)["card-2"]).toEqual({ kind: "change", note: "Also cover a Mac that sleeps" });
    expect(tally(deck, marks)).toMatchObject({ got: 1, change: 1, marked: 2, total: 3 });
  });

  it("agrees and rejects findings", () => {
    const marks = marksFromAnswers("Deck answers — Findings deck\nCard 1: Got it.\nCard 2: Agree.\nCard 3: Reject.");
    expect(marks).toEqual({ "card-1": { kind: "got" }, "card-2": { kind: "agree" }, "card-3": { kind: "reject" } });
  });

  it("asks about one card, and knows which card a question was about", () => {
    const text = askText(deck.cards[1], " What if the Mac sleeps too? ");
    expect(text).toBe("About card 2 — Check the link on wake: What if the Mac sleeps too?");
    expect(askedAbout(text)).toEqual({ key: "card-2", question: "What if the Mac sleeps too?" });
    expect(askedAbout("About check 1 — x: why B?")?.key).toBe("check-1");
    expect(askedAbout("What about card 2?")).toBeNull();
  });
});
