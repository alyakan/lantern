import { useEffect, useRef, useState } from "react";
import { Md } from "./Md";
import { ChatStream, type StreamHandlers } from "./ChatStream";
import type { ChatItem } from "../store";
import { allMarked, changesOf, isFinding, tally, type BuildPace, type Deck, type DeckCard, type Mark, type Marks } from "../lib/deck";

/** A question asked about one card and Claude's answer, shown on that card's back. */
export interface CardAsk {
  id: string;
  question: string;
  items: ChatItem[];
  live: boolean;
}

/** The quick changes a card's Change offers before you write your own. */
export const QUICK_CHANGES = ["Split it in two", "Do it first", "Leave it out", "Make it simpler"];

interface Props extends StreamHandlers {
  deck: Deck;
  /** The card on the stage: 0 … cards.length − 1, and cards.length for the end of the deck. */
  at: number;
  onAt: (i: number) => void;
  marks: Marks;
  /** The deck went back to Claude: its marks are the ones it was sent with, and nothing can change. */
  sent: boolean;
  /** Marks can be given (the newest deck, unsent, while Claude isn't working). */
  canMark: boolean;
  onMark: (key: string, mark: Mark | null) => void;
  /** The card whose back is showing. */
  flipped: string | null;
  onFlip: (key: string | null) => void;
  /** The card whose change you are writing. */
  editing: string | null;
  onEditing: (key: string | null) => void;
  asks: Record<string, CardAsk[]>;
  /** Ask Claude about a card (only while marks can be given). */
  onAsk?: (card: DeckCard, question: string) => void;
  pace: BuildPace;
  onPace: (pace: BuildPace) => void;
  note: string;
  onNote: (note: string) => void;
  /** The task this deck answers, when it is the chat's first. */
  task?: ReactTask | null;
  /** Claude is still writing this deck. */
  live: boolean;
  folder: string | null;
}

type ReactTask = { text: string };

const markWord = (m: Mark | undefined, card: DeckCard) => {
  if (!m) return null;
  switch (m.kind) {
    case "got":
      return "Got it";
    case "change":
      return "Change";
    case "agree":
      return "Agreed";
    case "reject":
      return "Rejected";
    case "pick":
      return card.answers.find((a) => a.letter === m.letter)?.right ? "Right" : "Wrong";
  }
};

/** The mark a card has, as the strip and the progress bar draw it. */
export const markTone = (m: Mark | undefined, card: DeckCard): "got" | "change" | "reject" | "wrong" | null => {
  if (!m) return null;
  if (m.kind === "got" || m.kind === "agree") return "got";
  if (m.kind === "change") return "change";
  if (m.kind === "reject") return "reject";
  return card.answers.find((a) => a.letter === m.letter)?.right ? "got" : "wrong";
};

/**
 * A deck on screen: its cards beside it with their marks, the card on the stage with the rest stacked behind, its back a
 * flip away, and at the end the deck's recap. The buttons that mark a card and send the deck sit in the steps bar.
 */
export function DeckView({ deck, at, onAt, marks, sent, canMark, onMark, flipped, onFlip, editing, onEditing, asks, onAsk, pace, onPace, note, onNote, task, live, folder, ...handlers }: Props) {
  const total = deck.cards.length;
  const atEnd = at >= total;
  const card = atEnd ? null : deck.cards[at];
  const t = tally(deck, marks);
  const findings = deck.cards.some(isFinding);
  return (
    <div className="deck">
      <nav className="deck-strip" aria-label={`${deck.name} deck`}>
        <div className="deck-strip-head">
          <span className="deck-strip-name">{deck.name} deck</span>
          <span className="deck-strip-count">
            {sent ? "Sent" : `${t.marked} of ${total}`}
          </span>
        </div>
        <ol className="deck-strip-cards">
          {deck.cards.map((c, i) => {
            const tone = markTone(marks[c.key], c);
            return (
              <li key={c.key}>
                <button className={`deck-row${i === at ? " current" : ""}${tone ? "" : " unmarked"}`} aria-current={i === at ? "true" : undefined} title={c.title} onClick={() => onAt(i)}>
                  <span className={`deck-mark${tone ? ` ${tone}` : ""}`} aria-label={markWord(marks[c.key], c) ?? "Not marked yet"}>
                    <MarkGlyph tone={tone} n={c.kind === "check" ? "?" : String(c.n)} />
                  </span>
                  <span className="deck-row-title">{c.title}</span>
                  {c.severity && <span className={`deck-sev ${c.severity}`}>{c.severity}</span>}
                  {c.changed && <span className="deck-changed">changed</span>}
                </button>
              </li>
            );
          })}
          <li>
            <button className={`deck-row end${atEnd ? " current" : ""}`} aria-current={atEnd ? "true" : undefined} onClick={() => onAt(total)} disabled={total === 0}>
              <span className="deck-mark end" aria-hidden>
                <svg width="10" height="10" viewBox="0 0 10 10">
                  <path d="M1 5h7M5.5 2 8.5 5l-3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="deck-row-title">{sent ? "What you sent" : "The end of the deck"}</span>
            </button>
          </li>
        </ol>
        <div className="deck-keys" aria-hidden>
          <span><kbd>←</kbd><kbd>→</kbd> cards</span>
          <span><kbd>Space</kbd> flip</span>
          {canMark && <span><kbd>{findings ? "A" : "Y"}</kbd> {findings ? "agree" : "got it"}</span>}
        </div>
      </nav>

      <div className="deck-stage">
        {task && (
          <div className="deck-task">
            <span className="deck-task-tag">Task</span>
            <span className="deck-task-text">{task.text}</span>
          </div>
        )}
        <div className="deck-progress" role="img" aria-label={`${deck.name} deck: ${t.marked} of ${total} cards marked`}>
          {deck.cards.map((c, i) => (
            <button key={c.key} className={`deck-seg${i === at ? " current" : ""} ${markTone(marks[c.key], c) ?? ""}`} aria-label={`Card ${i + 1}`} tabIndex={-1} onClick={() => onAt(i)} />
          ))}
        </div>
        {deck.lead && at === 0 && <p className="deck-lead">{deck.lead}</p>}
        <div className="deck-stack">
          {!atEnd && at < total - 1 && <div className="deck-behind one" aria-hidden />}
          {!atEnd && at < total - 2 && <div className="deck-behind two" aria-hidden />}
          {card ? (
            <CardFace
              key={card.key}
              deck={deck}
              card={card}
              mark={marks[card.key]}
              canMark={canMark}
              onMark={(m) => onMark(card.key, m)}
              back={flipped === card.key}
              onFlip={() => onFlip(flipped === card.key ? null : card.key)}
              editing={editing === card.key}
              onEditing={(on) => onEditing(on ? card.key : null)}
              asks={asks[card.key] ?? []}
              onAsk={onAsk ? (q) => onAsk(card, q) : undefined}
              folder={folder}
              {...handlers}
            />
          ) : total === 0 ? (
            <article className="deck-card">
              <p className="deck-gist">{live ? "Claude is dealing the cards…" : "This deck has no cards."}</p>
            </article>
          ) : (
            <Recap deck={deck} marks={marks} sent={sent} canMark={canMark} pace={pace} onPace={onPace} note={note} onNote={onNote} onAt={onAt} />
          )}
        </div>
      </div>
    </div>
  );
}

function MarkGlyph({ tone, n }: { tone: ReturnType<typeof markTone>; n: string }) {
  if (tone === "got")
    return (
      <svg width="10" height="8" viewBox="0 0 10 8" aria-hidden>
        <path d="m1.5 4 2.4 2.4 4.6-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  if (tone === "change")
    return (
      <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden>
        <path d="M2 10l.6-2.6L8.4 1.6a1.2 1.2 0 0 1 1.7 0l.3.3a1.2 1.2 0 0 1 0 1.7L4.6 9.4z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  if (tone === "reject" || tone === "wrong")
    return (
      <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden>
        <path d="M2 2l6 6M8 2 2 8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  return <span aria-hidden>{n}</span>;
}

interface FaceProps extends StreamHandlers {
  deck: Deck;
  card: DeckCard;
  mark: Mark | undefined;
  canMark: boolean;
  onMark: (m: Mark | null) => void;
  back: boolean;
  onFlip: () => void;
  editing: boolean;
  onEditing: (on: boolean) => void;
  asks: CardAsk[];
  onAsk?: (question: string) => void;
  folder: string | null;
}

function CardFace({ deck, card, mark, canMark, onMark, back, onFlip, editing, onEditing, asks, onAsk, folder, ...handlers }: FaceProps) {
  const check = card.kind === "check";
  const hasBack = !!card.back || asks.length > 0 || !!onAsk;
  const eyebrow = check ? `Quick check ${card.n}` : `${deck.name} · card ${card.n} of ${deck.cards.filter((c) => c.kind === "card").length}`;
  return (
    <article className={`deck-card${back ? " flipped" : ""}`} aria-label={`${check ? "Check" : "Card"} ${card.n}: ${card.title}${back ? ", its back" : ""}`}>
      <div className="deck-card-head">
        <span className="deck-eyebrow">{back ? "Why this way" : eyebrow}</span>
        {card.severity && <span className={`deck-sev ${card.severity}`}>{card.severity}</span>}
        {card.changed && <span className="deck-changed">Changed</span>}
        <span className="spacer" />
        {hasBack && !check && (
          <button className="ghost deck-flip" onClick={onFlip} title="Flip the card (Space)">
            <FlipIcon />
            {back ? "Front" : "Why this way"}
          </button>
        )}
      </div>
      {!back ? (
        <>
          <h2 className="deck-title">{card.title}</h2>
          {card.gist && (
            <div className="deck-gist">
              <Md inline>{card.gist}</Md>
            </div>
          )}
          {card.front && !check && (
            <div className="deck-front msg assistant">
              <Md>{card.front}</Md>
            </div>
          )}
          {check && <CheckAnswers card={card} mark={mark} canMark={canMark} onMark={onMark} />}
          {card.files.length > 0 && (
            <div className="deck-files">
              <Md inline>{card.files.map((f) => `\`${f}\``).join(" ")}</Md>
            </div>
          )}
          {mark?.kind === "change" && !editing && (
            <div className="deck-note">
              <span className="deck-note-label">Your change</span>
              <span className="deck-note-text">{mark.note}</span>
              {canMark && (
                <button className="ghost" onClick={() => onEditing(true)}>
                  Edit
                </button>
              )}
            </div>
          )}
          {editing && canMark && <ChangeEditor initial={mark?.kind === "change" ? mark.note : ""} onSave={(note) => (onMark({ kind: "change", note }), onEditing(false))} onCancel={() => onEditing(false)} />}
        </>
      ) : (
        <>
          <h2 className="deck-title small">{card.title}</h2>
          {card.back ? (
            <div className="deck-back msg assistant">
              <Md>{card.back}</Md>
            </div>
          ) : (
            <p className="deck-gist">Claude wrote no back for this card. Ask about it below.</p>
          )}
          {asks.length > 0 && (
            <section className="deck-asks" aria-label="You asked">
              <div className="deck-asks-head">You asked</div>
              {asks.map((a) => (
                <div key={a.id} className="deck-ask">
                  <div className="deck-ask-q">{a.question}</div>
                  <ChatStream items={a.items} folder={folder} live={a.live} {...handlers} />
                </div>
              ))}
            </section>
          )}
          {onAsk && <AskBox onAsk={onAsk} />}
        </>
      )}
    </article>
  );
}

function FlipIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
      <path d="M2.5 6.5a5.5 5.5 0 0 1 10-2.5M13.5 9.5a5.5 5.5 0 0 1-10 2.5M12.5 1.5v2.5H10M3.5 14.5V12H6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A check's answers: pick one, then see whether it was right and why. */
function CheckAnswers({ card, mark, canMark, onMark }: { card: DeckCard; mark: Mark | undefined; canMark: boolean; onMark: (m: Mark | null) => void }) {
  const picked = mark?.kind === "pick" ? mark.letter : null;
  const right = card.answers.find((a) => a.right)?.letter ?? null;
  return (
    <>
      <div className="deck-answers" role="radiogroup" aria-label="Answers">
        {card.answers.map((a) => {
          const chosen = picked === a.letter;
          const state = picked ? (a.letter === right ? "right" : chosen ? "wrong" : "") : "";
          return (
            <button key={a.letter} role="radio" aria-checked={chosen} className={`deck-answer${chosen ? " chosen" : ""}${state ? ` ${state}` : ""}`} disabled={!canMark && !chosen} onClick={() => canMark && onMark({ kind: "pick", letter: a.letter })}>
              <span className="deck-answer-key">{a.letter}</span>
              <span>{a.text}</span>
            </button>
          );
        })}
      </div>
      {picked && (
        <div className={`deck-verdict ${picked === right ? "right" : "wrong"}`}>
          <strong>{picked === right ? "Right." : `Not quite: it's ${right}.`}</strong>
          {card.back && (
            <div className="msg assistant">
              <Md>{card.back}</Md>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function ChangeEditor({ initial, onSave, onCancel }: { initial: string; onSave: (note: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div className="deck-editor" role="group" aria-label="What should change">
      <div className="deck-picks">
        {QUICK_CHANGES.map((p) => (
          <button key={p} className={`deck-pick${text === p ? " chosen" : ""}`} onClick={() => setText(p)}>
            {p}
          </button>
        ))}
      </div>
      <textarea
        ref={box}
        value={text}
        rows={2}
        placeholder="Or say what should change"
        aria-label="What should change"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.shiftKey && text.trim()) {
            e.preventDefault();
            onSave(text.trim());
          }
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="deck-editor-actions">
        <span className="deck-hint">Kept on the card, sent with the deck</span>
        <button className="ghost" onClick={onCancel}>
          Cancel
        </button>
        <button className="primary" disabled={!text.trim()} onClick={() => onSave(text.trim())}>
          Keep it on the card
        </button>
      </div>
    </div>
  );
}

function AskBox({ onAsk }: { onAsk: (q: string) => void }) {
  const [q, setQ] = useState("");
  const send = () => {
    if (!q.trim()) return;
    onAsk(q.trim());
    setQ("");
  };
  return (
    <div className="deck-askbox">
      <input
        value={q}
        placeholder="Go deeper: ask about this card"
        aria-label="Ask about this card"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") send();
        }}
      />
      <button className="ghost" disabled={!q.trim()} onClick={send}>
        Ask
      </button>
    </div>
  );
}

/** The end of the deck: the marks added up, what goes back to Claude, how to build, and your own note. */
function Recap({ deck, marks, sent, canMark, pace, onPace, note, onNote, onAt }: { deck: Deck; marks: Marks; sent: boolean; canMark: boolean; pace: BuildPace; onPace: (p: BuildPace) => void; note: string; onNote: (n: string) => void; onAt: (i: number) => void }) {
  const t = tally(deck, marks);
  const changes = changesOf(deck, marks);
  const rejected = deck.cards.filter((c) => marks[c.key]?.kind === "reject");
  const wrong = deck.cards.filter((c) => markTone(marks[c.key], c) === "wrong");
  const left = t.total - t.marked;
  const plan = deck.name.toLowerCase() === "plan";
  const parts = [t.got && `${t.got} got it`, t.agree && `${t.agree} agreed`, t.change && `${t.change} to change`, t.reject && `${t.reject} rejected`, t.right + t.wrong > 0 && `${t.right} of ${t.right + t.wrong} checks right`].filter(Boolean) as string[];
  return (
    <article className="deck-card recap" aria-label="The end of the deck">
      <span className="deck-eyebrow">{sent ? "Sent to Claude" : "The end of the deck"}</span>
      <h2 className="deck-title">{left > 0 && !sent ? `${left} card${left === 1 ? "" : "s"} still to mark` : parts.join(", ") || "Nothing marked"}</h2>
      <div className="deck-pills">
        {t.got + t.agree > 0 && <span className="deck-pill got">{t.got + t.agree} {t.agree ? "agreed" : "got it"}</span>}
        {t.change > 0 && <span className="deck-pill change">{t.change} change</span>}
        {t.reject > 0 && <span className="deck-pill reject">{t.reject} rejected</span>}
        {t.right + t.wrong > 0 && <span className="deck-pill">{t.right}/{t.right + t.wrong} checks</span>}
        {left > 0 && !sent && (
          <button className="deck-pill unmarked" onClick={() => onAt(deck.cards.findIndex((c) => !marks[c.key]))}>
            {left} to mark →
          </button>
        )}
      </div>
      {(changes.length > 0 || rejected.length > 0 || wrong.length > 0) && (
        <section className="deck-goes" aria-label="Goes back to Claude">
          <span className="deck-eyebrow">{sent ? "Went back to Claude" : "Goes back to Claude"}</span>
          <ul>
            {[...changes, ...rejected, ...wrong].map((c) => {
              const m = marks[c.key];
              return (
                <li key={c.key}>
                  <button className="deck-goes-row" onClick={() => onAt(deck.cards.indexOf(c))}>
                    <span className={`deck-mark ${markTone(m, c)}`}>{c.kind === "check" ? "?" : c.n}</span>
                    <span className="deck-goes-text">
                      <span className="deck-goes-title">{c.title}</span>
                      <span className="deck-goes-note">{m?.kind === "change" ? m.note : m?.kind === "reject" ? "Rejected: dropped for good" : "A wrong pick: Claude clears it up"}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {changes.length > 0 && !sent && <span className="deck-hint">Claude rewrites the cards you changed and deals the deck again.</span>}
        </section>
      )}
      {plan && changes.length === 0 && (
        <section className="deck-pace" aria-label="Once the plan is locked">
          <span className="deck-eyebrow">Once it's locked, build</span>
          <div className="deck-pace-options" role="radiogroup">
            {(
              [
                ["through", "Straight through", "Then a Built deck, a card a step"],
                ["each", "A card after each step", "Stops for your mark after every step"],
              ] as const
            ).map(([value, label, hint]) => (
              <button key={value} role="radio" aria-checked={pace === value} className={`deck-pace-option${pace === value ? " chosen" : ""}`} disabled={!canMark} onClick={() => onPace(value)}>
                <span className="deck-pace-label">{label}</span>
                <span className="deck-pace-hint">{hint}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {canMark && (
        <textarea className="deck-recap-note" rows={2} value={note} placeholder="Anything else for Claude with this deck? (optional)" aria-label="A note with the deck" onChange={(e) => onNote(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      )}
    </article>
  );
}

/** What the button that sends a deck says: the changes asked for, a plan to lock, or the deck. */
export const deckSendLabel = (deck: Deck, marks: Marks) => {
  const n = changesOf(deck, marks).length;
  return n ? `Send ${n} change${n === 1 ? "" : "s"} →` : deck.name.toLowerCase() === "plan" ? "Lock plan & build →" : "Send the deck →";
};

/** The steps bar's buttons on a deck you can mark: the card's marks, or at the end of the deck, sending it. */
export function DeckButtons({ deck, card, marks, onMark, onChange, onNextCard, onSend, sendLabel }: { deck: Deck; card: DeckCard | null; marks: Marks; onMark: (card: DeckCard, mark: Mark) => void; onChange: (card: DeckCard) => void; onNextCard: () => void; onSend: () => void; sendLabel: string }) {
  if (!card) {
    const left = deck.cards.filter((c) => !marks[c.key]).length;
    return (
      <>
        {left > 0 && (
          <span className="steps-answered" aria-live="polite">
            {left} card{left === 1 ? "" : "s"} still to mark
          </span>
        )}
        <button className="primary" disabled={!allMarked(deck, marks) || deck.cards.length === 0} title="Send your marks back to Claude in one message" onClick={onSend}>
          {sendLabel}
        </button>
      </>
    );
  }
  const m = marks[card.key];
  if (card.kind === "check")
    return (
      <>
        {!m && <span className="steps-hint">Pick an answer</span>}
        <button className={m ? "primary" : "ghost"} onClick={onNextCard}>
          Next card →
        </button>
      </>
    );
  if (isFinding(card))
    return (
      <>
        <button className={`ghost${m?.kind === "reject" ? " chosen" : ""}`} title="Drop this finding (R)" onClick={() => onMark(card, { kind: "reject" })}>
          Reject
        </button>
        <button className="primary" title="Agree: Claude fixes it (A)" onClick={() => onMark(card, { kind: "agree" })}>
          Agree →
        </button>
      </>
    );
  return (
    <>
      <button className={`ghost${m?.kind === "change" ? " chosen" : ""}`} title="Say what should change (C)" onClick={() => onChange(card)}>
        Change…
      </button>
      <button className="primary" title="This card is right (Y)" onClick={() => onMark(card, { kind: "got" })}>
        Got it →
      </button>
    </>
  );
}
