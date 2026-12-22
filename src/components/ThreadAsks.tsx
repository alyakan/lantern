import { useEffect, useState } from "react";
import type { AskCard } from "../lib/threads";
import { ReadyToMergeHost } from "./ThreadHeader";

/** Who asks, in a few words: "Ship card asks", "Ship card · Ready to merge", "Ship card · Stopped". */
export function askKicker(card: AskCard): string {
  switch (card.kind) {
    case "question":
      return `${card.name} asks`;
    case "approval":
      return `${card.name} needs you`;
    case "merge":
      return `${card.name} · Ready to merge`;
    case "failed":
      return `${card.name} · Stopped`;
  }
}

/**
 * The cards over the box for what needs the user: one at a time, its words and the button that does the thing (Answer opens the
 * question, Merge… the Ready to merge sheet, Look the thread's chat). With several they stack, a hint of the next behind the
 * first, "1 of 2" and small arrows to go through them. Nothing else ever gets a card, so there is no "+N".
 */
export function ThreadAsks({ cards, onAnswer, onOpen }: { cards: AskCard[]; onAnswer: (slot: string) => void; onOpen: (slot: string) => void }) {
  const [at, setAt] = useState(0);
  const [merging, setMerging] = useState<AskCard | null>(null);
  // Cards come and go as threads are answered: stay on one that is still there.
  useEffect(() => {
    if (at >= cards.length) setAt(Math.max(0, cards.length - 1));
  }, [at, cards.length]);
  const card = cards[Math.min(at, cards.length - 1)];
  if (!card) return null;
  const many = cards.length > 1;
  const act = () => {
    if (card.action === "Answer") onAnswer(card.slot);
    else if (card.action === "Merge…" && card.proposal) setMerging(card);
    else onOpen(card.slot);
  };
  return (
    <section className={`asks${many ? " stacked" : ""} ${card.kind}`} aria-label={many ? `${cards.length} threads need you` : "A thread needs you"}>
      <div className="ask">
        <div className="ask-text" role="group" aria-live="polite">
          <span className="ask-kicker">{askKicker(card)}</span>
          <span className="ask-words">{card.text}</span>
        </div>
        {many && (
          <span className="ask-pager" role="group" aria-label="Threads that need you">
            <button type="button" className="ask-arrow" aria-label="Previous" disabled={at === 0} onClick={() => setAt(at - 1)}>
              <span className="ask-chev back" aria-hidden />
            </button>
            <span className="ask-count">{at + 1} of {cards.length}</span>
            <button type="button" className="ask-arrow" aria-label="Next" disabled={at >= cards.length - 1} onClick={() => setAt(at + 1)}>
              <span className="ask-chev" aria-hidden />
            </button>
          </span>
        )}
        <button type="button" className="ask-action" onClick={act}>
          {card.action}
        </button>
      </div>
      {merging?.proposal && <ReadyToMergeHost proposal={merging.proposal} onClose={() => setMerging(null)} />}
    </section>
  );
}
