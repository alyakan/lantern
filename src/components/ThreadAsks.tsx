import { useLayoutEffect, useRef, useState } from "react";
import { stackIndex, type AskCard } from "../lib/threads";
import { AgentText } from "./AgentText";
import { useCardMenu } from "./CardCopy";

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
 * question, Look the thread's chat). With several, "1 of 2" and small arrows go through
 * them. Nothing else ever gets a card, so there is no "+N". A card is one line, and opens to all of its words.
 */
export function ThreadAsks({ cards, onAnswer, onOpen }: { cards: AskCard[]; onAnswer: (slot: string) => void; onOpen: (slot: string) => void }) {
  // The card on show is remembered by its key, not its place: when an earlier one is answered or a new one arrives, this one stays.
  const [key, setKey] = useState<string | null>(null);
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
  // Opened to all its words, by the card's key: the next one starts as one line again.
  const [open, setOpen] = useState<string | null>(null);
  const opened = shownKey !== null && open === shownKey;
  const words = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = words.current;
    if (!el || opened) return;
    const see = () => setCut(el.scrollHeight > el.clientHeight + 1);
    see();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(see);
    observer.observe(el);
    return () => observer.disconnect();
  }, [shownKey, card?.text, opened]);
  const long = cut || opened;
  const toggle = () => setOpen(opened ? null : shownKey);
  // Who asks and what, in full (the card shows one line of it).
  const copy = useCardMenu("Thread card", () => (card ? [[card.kind === "question" ? "Copy question" : "Copy", () => `${askKicker(card)}\n${card.text}`]] : []));
  if (!card) return null;
  const many = cards.length > 1;
  const act = () => {
    if (card.action === "Answer") onAnswer(card.slot);
    else onOpen(card.slot);
  };
  return (
    <>
      <section className={`asks${many ? " stacked" : ""} ${card.kind}`} aria-label={many ? `${cards.length} threads need you` : "A thread needs you"}>
        <div className={`ask${opened ? " open" : ""}`}>
          {/* A press on the words opens them too, but not one on a link in them, nor the end of selecting some. */}
          <div className={`ask-text ${way}${long ? " long" : ""}`} key={card.key} role="group" aria-live="polite" {...copy.handlers} onClick={(e) => long && !(e.target as Element).closest("a, button") && !window.getSelection()?.toString() && toggle()}>
            <span className="ask-kicker">{askKicker(card)}</span>
            {/* Only a question is prose to format: a tool's name, an error or a branch's words stay as written. */}
            <span className="ask-words" ref={words}>{card.kind === "question" ? <AgentText>{card.text}</AgentText> : card.text}</span>
          </div>
          {long && (
            <button type="button" className="ask-arrow ask-more" aria-label={opened ? "Show less" : "Show all of it"} aria-expanded={opened} onClick={toggle}>
              <span className="ask-chev" aria-hidden />
            </button>
          )}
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
    </>
  );
}
