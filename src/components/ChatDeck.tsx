import { useEffect, useMemo, useRef, useState } from "react";
import { useSlot } from "../lib/slot";
import { askText, deckAnswers, deckHeading, isDeckAnswers, marksFromAnswers, parseDeck, recallMarks, rememberMarks, type BuildPace, type Deck, type DeckCard, type Mark, type Marks } from "../lib/deck";
import { DeckButtons, DeckView, deckSendLabel } from "./DeckView";
import type { StreamHandlers } from "./ChatStream";

/**
 * A chat that isn't on the Cards workflow can still get a deck: a coordinator or a thread asked for flash cards writes one
 * (the phone draws a deck in any chat). The chat answers it here, where Claude wrote it: `onSend` sends the answers or a
 * question about a card as the chat's next message, and `idle` says Claude isn't working, so marks can be given.
 */
export interface ChatDecks {
  onSend: (text: string) => void;
  idle: boolean;
}

/** Whether a message is a deck Lantern can draw. */
export const isDeckMessage = (text: string) => deckHeading(text) !== null;

/** A rewritten deck (the answers asked for changes) keeps the marks of the cards that didn't change. */
function carriedMarks(prompt: string | null, deck: Deck): Marks {
  if (!prompt || !isDeckAnswers(prompt) || !/^Card\s+\d+:\s*Change:/im.test(prompt)) return {};
  if (!new RegExp(`^Deck answers\\s*[—–:-]+\\s*${deck.name}\\s+deck\\b`, "i").test(prompt.trim())) return {};
  return Object.fromEntries(Object.entries(marksFromAnswers(prompt)).filter(([key, m]) => m.kind !== "change" && deck.cards.some((c) => c.key === key && !c.changed)));
}

interface Props extends StreamHandlers {
  /** The message's id: where its unsent marks are kept. */
  id: string;
  text: string;
  /** The prompt this deck answers (a rewrite's answers carry the unchanged cards' marks). */
  prompt: string | null;
  /** The answers that sent it, once sent. */
  sent: string | null;
  /** The newest deck, unsent, while Claude isn't working. */
  canMark: boolean;
  /** Claude is still writing it. */
  live: boolean;
  onSend: (text: string) => void;
  folder: string | null;
}

/** A deck in the chat: the deck as Cards draws it, with the buttons that mark a card and send the deck under it. */
export function ChatDeck({ id, text, prompt, sent, canMark, live, onSend, folder, ...handlers }: Props) {
  const slot = useSlot();
  const store = `chat:${slot}`;
  const deck = useMemo(() => parseDeck(text), [text]);
  const [draft, setDraft] = useState<Marks | null>(() => recallMarks(store)[id] ?? null);
  useEffect(() => {
    if (draft) rememberMarks(store, { ...recallMarks(store), [id]: draft });
  }, [store, id, draft]);
  // A rewrite opens on its first changed card, which may arrive while it streams: followed until you move.
  const firstChanged = Math.max(0, deck?.cards.findIndex((c) => c.changed) ?? 0);
  const [at, setAt] = useState(firstChanged);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) setAt(firstChanged);
  }, [firstChanged]);
  const [flipped, setFlipped] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [pace, setPace] = useState<BuildPace>("through");
  const [note, setNote] = useState("");
  if (!deck) return null;
  const marks: Marks = sent ? marksFromAnswers(sent) : (draft ?? carriedMarks(prompt, deck));
  const card: DeckCard | null = at < deck.cards.length ? deck.cards[at] : null;
  const goTo = (n: number) => {
    moved.current = true;
    setAt(Math.max(0, Math.min(deck.cards.length, n)));
    setFlipped(null);
    setEditing(null);
  };
  const setMark = (key: string, mark: Mark | null) => {
    const next = { ...marks };
    if (mark) next[key] = mark;
    else delete next[key];
    setDraft(next);
    return next;
  };
  // A mark moves on to the next card that has none, or to the end of the deck.
  const mark = (c: DeckCard, m: Mark) => {
    const after = setMark(c.key, m);
    const ahead = deck.cards.findIndex((x, n) => n > at && !after[x.key]);
    const anywhere = deck.cards.findIndex((x) => !after[x.key]);
    goTo(ahead >= 0 ? ahead : anywhere >= 0 ? anywhere : deck.cards.length);
  };
  return (
    <div className="chat-deck">
      <DeckView
        deck={deck}
        at={at}
        onAt={goTo}
        marks={marks}
        sent={sent !== null}
        canMark={canMark}
        onMark={(key, m) => {
          // A change kept on the card moves on, like Got it; a check's pick stays to show whether it was right.
          const c = deck.cards.find((x) => x.key === key);
          if (m?.kind === "change" && c) mark(c, m);
          else setMark(key, m);
        }}
        flipped={flipped}
        onFlip={setFlipped}
        editing={editing}
        onEditing={setEditing}
        asks={{}}
        onAsk={canMark ? (c, q) => onSend(askText(c, q)) : undefined}
        pace={pace}
        onPace={setPace}
        note={note}
        onNote={setNote}
        live={live}
        folder={folder}
        {...handlers}
      />
      <div className="chat-deck-bar">
        <button className="ghost" disabled={at === 0} onClick={() => goTo(at - 1)}>
          ← Previous
        </button>
        <span className="chat-deck-spacer" />
        {canMark ? (
          <DeckButtons deck={deck} card={card} marks={marks} onMark={mark} onChange={(c) => { setEditing(c.key); setFlipped(null); }} onNextCard={() => goTo(at + 1)} onSend={() => onSend(deckAnswers(deck, marks, { pace, note }))} sendLabel={deckSendLabel(deck, marks)} />
        ) : (
          <>
            {live && <span className="steps-hint">Claude is dealing the cards…</span>}
            <button className="ghost" disabled={at >= deck.cards.length} onClick={() => goTo(at + 1)}>
              Next →
            </button>
          </>
        )}
      </div>
    </div>
  );
}
