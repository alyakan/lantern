import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useSlot } from "../lib/slot";
import { useRequestCopy } from "./CardCopy";
import { answerWords, tapPoint, variationsAnswer, variationsOf, type TapPoint } from "../lib/shape";
import type { ChatItem } from "../store";

type PermissionItem = Extract<ChatItem, { type: "permission" }>;
type Decide = (id: string, allow: boolean, note?: string) => void;

/**
 * Claude shows 2 to 4 pictures of one screen (show_variations): swipe or scroll through them, tap a spot on any picture to point
 * at it, then Use one, ask for a Mix, or say Not these. The pictures are fetched one at a time (they are not in the event), and
 * the answer goes back as words Lantern's helper reads: see lib/shape.ts.
 */
export function VariationsCard({ item, onDecide }: { item: PermissionItem; onDecide: Decide }) {
  const slot = useSlot();
  const view = variationsOf(item.input);
  const [shown, setShown] = useState(0);
  const [point, setPoint] = useState<TapPoint | null>(null);
  const [note, setNote] = useState("");
  const [hint, setHint] = useState("");
  const [pictures, setPictures] = useState<(string | null)[]>([]);
  // Per picture: one that fails says so for itself and can be asked for again; the others carry on.
  const [failed, setFailed] = useState<boolean[]>([]);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const copy = useRequestCopy(item);
  const open = item.decision === null;
  const count = view?.variations.length ?? 0;

  // One picture, asked for on its own: a failure marks only that one, and Retry asks again for just it.
  const alive = useRef(false);
  const fetchOne = (i: number) => {
    setFailed((now) => now.map((x, j) => (j === i ? false : x)));
    api
      .permissionImage(slot, item.id, i)
      .then((p) => alive.current && setPictures((now) => now.map((x, j) => (j === i ? `data:${p.media_type};base64,${p.data}` : x))))
      .catch(() => alive.current && setFailed((now) => now.map((x, j) => (j === i ? true : x))));
  };
  useEffect(() => {
    if (!open || count === 0) return;
    alive.current = true;
    setPictures(Array(count).fill(null));
    setFailed(Array(count).fill(false));
    for (let i = 0; i < count; i++) fetchOne(i);
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, count, slot, item.id]);

  if (!view) {
    return (
      <div className="permission-done denied">
        <span className="decision">Variations:</span> this card couldn't be read.
      </div>
    );
  }
  const labels = view.variations.map((v) => v.label);
  if (!open) {
    return (
      <>
        <div className={`permission-done ${item.withdrawn ? "withdrawn" : item.decision}`} {...copy.handlers}>
          <span className="decision">{item.withdrawn ? "Not answered:" : `${item.decision === "allowed" ? answerWords(item.note, labels) : "You closed it"}:`}</span> <span>{view.title}</span>
        </div>
        {copy.node}
      </>
    );
  }
  const label = view.variations[shown]?.label ?? "";
  const answer = (choice: "use" | "mix" | "none") => {
    if (choice === "mix" && !note.trim()) {
      setHint("Say what to mix, like “B's rows with C's corners”.");
      noteBox.current?.focus();
      return;
    }
    onDecide(item.id, true, variationsAnswer(choice, choice === "use" ? shown : null, note, point));
  };
  const tap = (i: number, e: React.MouseEvent<HTMLImageElement>) => {
    setShown(i);
    const spot = tapPoint(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
    if (spot) setPoint({ variation: i, ...spot });
  };
  const at = view.variations[shown];
  const many = count > 1;
  const go = (to: number) => setShown((to + count) % count);
  return (
    <>
    <div className="permission plan-card variations-card" style={{ "--n": count } as React.CSSProperties} {...copy.handlers}>
      <div className="card-head">
        <div className="permission-title">Pick a version</div>
        {copy.button}
      </div>
      <div className="approval-action">{view.title}</div>
      <div className="va-strip" role="listbox" aria-label="Versions" onKeyDown={(e) => { if (e.key === "ArrowRight") go(shown + 1); else if (e.key === "ArrowLeft") go(shown - 1); }}>
        {view.variations.map((v, i) => {
          const ratio = v.width && v.height ? v.width / v.height : 0.46;
          return (
            <figure key={i} className={`va${i === shown ? " on" : ""}`} role="option" aria-selected={i === shown} tabIndex={i === shown ? 0 : -1} onClick={() => setShown(i)}>
              <div className="va-frame">
                <div className="va-pic" style={{ "--ar": ratio } as React.CSSProperties}>
                  {pictures[i] ? (
                    <img src={pictures[i] as string} alt={`${v.label}${v.note ? `: ${v.note}` : ""}`} draggable={false} onClick={(e) => tap(i, e)} />
                  ) : (
                    <div className={`va-wait${failed[i] ? " failed" : ""}`}>
                      {failed[i] ? (
                        <>
                          <span>This picture didn’t load.</span>
                          <button className="va-retry" onClick={(e) => { e.stopPropagation(); fetchOne(i); }}>Retry</button>
                        </>
                      ) : (
                        <span className="sr-only">Loading</span>
                      )}
                    </div>
                  )}
                  {point?.variation === i && <span className="variation-pin" style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} aria-label="The spot you pointed at" />}
                </div>
              </div>
              <figcaption>
                <b>{v.label}</b>
                {v.note && <span>{v.note}</span>}
              </figcaption>
            </figure>
          );
        })}
      </div>
      {many && (
        <div className="va-nav">
          <button className="va-step" aria-label="Previous version" onClick={() => go(shown - 1)}>
            <svg width="8" height="13" viewBox="0 0 8 13" aria-hidden="true"><path d="M6.5 1.5 2 6.5l4.5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <span className="va-count">{shown + 1} of {count}</span>
          <button className="va-step" aria-label="Next version" onClick={() => go(shown + 1)}>
            <svg width="8" height="13" viewBox="0 0 8 13" aria-hidden="true"><path d="M1.5 1.5 6 6.5l-4.5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      )}
      <div className="variations-help">
        {point ? (
          <>
            You pointed at {labels[point.variation]}. <button className="link" onClick={() => setPoint(null)}>Clear the spot</button>
          </>
        ) : (
          "Click a spot on a picture to point at it."
        )}
      </div>
      <textarea
        ref={noteBox}
        className="repro-input"
        rows={2}
        autoCapitalize="off"
        autoCorrect="off"
        placeholder="Add a note for Claude (optional)"
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
          setHint("");
        }}
      />
      {hint && <div className="variations-hint">{hint}</div>}
      <div className="permission-actions">
        <button className="primary" onClick={() => answer("use")}>
          Use {at?.label ?? label}
        </button>
        <button onClick={() => answer("mix")}>Mix…</button>
        <button onClick={() => answer("none")}>Not these</button>
      </div>
    </div>
    {copy.node}
    </>
  );
}
