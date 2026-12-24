import { useRef, useState } from "react";
import { stackIndex, type AskCard } from "../lib/threads";
import type { MergeProposal } from "../store";
import { AgentText } from "./AgentText";
import { useCardMenu } from "./CardCopy";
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

/** The way the card on show came in: from the next (+1) or the previous (−1) one in the stack; "rise" for any other change. */
export function shownWay(before: number, at: number, count: number): "next" | "prev" | "rise" {
  if (count < 2 || before === at) return "rise";
  return at > before ? "next" : "prev";
}

/**
 * The cards over the box for what needs the user: one at a time, its words and the button that does the thing (Answer opens the
 * question, Merge… the Ready to merge sheet, Look the thread's chat). With several they stack, a hint of the next behind the
 * first, "1 of 2" and small arrows to go through them. Nothing else ever gets a card, so there is no "+N".
 */
export function ThreadAsks({ cards, proposals = [], onAnswer, onOpen }: { cards: AskCard[]; proposals?: MergeProposal[]; onAnswer: (slot: string) => void; onOpen: (slot: string) => void }) {
  // The card on show is remembered by its key, not its place: when an earlier one is answered or a new one arrives, this one stays.
  const [key, setKey] = useState<string | null>(null);
  // The sheet a Merge… opened stays until the user closes it, even once its card is gone (a merged proposal is no longer open).
  const [merging, setMerging] = useState<MergeProposal | null>(null);
  const last = useRef(0);
  const keys = cards.map((c) => c.key);
  const at = stackIndex(keys, key, last.current);
  // Which way the user went through the stack: the words that come in slide from that side. Kept while the same card stays on
  // show, or a redraw would play the slide again.
  const came = useRef<{ key: string | null; way: "next" | "prev" | "rise" }>({ key: null, way: "rise" });
  const shownKey = cards[at]?.key ?? null;
  if (came.current.key !== shownKey) came.current = { key: shownKey, way: shownWay(last.current, at, cards.length) };
  const way = came.current.way;
  last.current = at;
  const card = cards[at];
  // Whatever card is on show is the one the user is on, whether or not an arrow was pressed: a later removal keeps it.
  const shown = card?.key ?? null;
  if (shown !== key && shown !== null) setKey(shown);
  // The sheet reads the proposal as it is now (merged, a problem), the one it was opened with only if the lead dropped it.
  const live = merging && ([...proposals].reverse().find((p) => p.worker === merging.worker) ?? merging);
  const sheet = live && <ReadyToMergeHost proposal={live} onClose={() => setMerging(null)} />;
  // Who asks and what, in full (the card shows two lines of it).
  const copy = useCardMenu("Thread card", () => (card ? [[card.kind === "question" ? "Copy question" : "Copy", () => `${askKicker(card)}\n${card.text}`]] : []));
  if (!card) return <>{sheet}</>;
  const many = cards.length > 1;
  const act = () => {
    if (card.action === "Answer") onAnswer(card.slot);
    else if (card.action === "Merge…" && card.proposal) setMerging(card.proposal);
    else onOpen(card.slot);
  };
  return (
    <>
      <section className={`asks${many ? " stacked" : ""} ${card.kind}`} aria-label={many ? `${cards.length} threads need you` : "A thread needs you"}>
        <div className="ask">
          <div className={`ask-text ${way}`} key={card.key} role="group" aria-live="polite" {...copy.handlers}>
            <span className="ask-kicker">{askKicker(card)}</span>
            {/* Only a question is prose to format: a tool's name, an error or a branch's words stay as written. */}
            <span className="ask-words">{card.kind === "question" ? <AgentText>{card.text}</AgentText> : card.text}</span>
          </div>
          {many && (
            <span className="ask-pager" role="group" aria-label="Threads that need you">
              <button type="button" className="ask-arrow" aria-label="Previous" disabled={at === 0} onClick={() => setKey(cards[at - 1].key)}>
                <span className="ask-chev back" aria-hidden />
              </button>
              <span className="ask-count">{at + 1} of {cards.length}</span>
              <button type="button" className="ask-arrow" aria-label="Next" disabled={at >= cards.length - 1} onClick={() => setKey(cards[at + 1].key)}>
                <span className="ask-chev" aria-hidden />
              </button>
            </span>
          )}
          <button type="button" className="ask-action" onClick={act}>
            {card.action}
          </button>
        </div>
      </section>
      {copy.node}
      {sheet}
    </>
  );
}
