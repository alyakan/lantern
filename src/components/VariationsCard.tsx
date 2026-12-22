import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useSlot } from "../lib/slot";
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
  const [broken, setBroken] = useState(false);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const open = item.decision === null;
  const count = view?.variations.length ?? 0;

  useEffect(() => {
    if (!open || count === 0) return;
    let live = true;
    setPictures(Array(count).fill(null));
    for (let i = 0; i < count; i++) {
      api
        .permissionImage(slot, item.id, i)
        .then((p) => live && setPictures((now) => now.map((x, j) => (j === i ? `data:${p.media_type};base64,${p.data}` : x))))
        .catch(() => live && setBroken(true));
    }
    return () => {
      live = false;
    };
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
      <div className={`permission-done ${item.withdrawn ? "withdrawn" : item.decision}`}>
        <span className="decision">{item.withdrawn ? "Not answered:" : `${item.decision === "allowed" ? answerWords(item.note, labels) : "You closed it"}:`}</span> <span>{view.title}</span>
      </div>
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
  return (
    <div className="permission plan-card variations-card">
      <div className="permission-title">Pick a version</div>
      <div className="approval-action">{view.title}</div>
      <div className="variations-row" role="listbox" aria-label="Versions">
        {view.variations.map((v, i) => (
          <figure key={i} className={`variation${i === shown ? " on" : ""}`} role="option" aria-selected={i === shown}>
            <div className="variation-frame">
              {pictures[i] ? (
                <img src={pictures[i] as string} alt={`${v.label}${v.note ? `: ${v.note}` : ""}`} draggable={false} onClick={(e) => tap(i, e)} style={v.width && v.height ? { aspectRatio: `${v.width} / ${v.height}` } : undefined} />
              ) : (
                <div className="variation-wait" style={v.width && v.height ? { aspectRatio: `${v.width} / ${v.height}` } : undefined}>{broken ? "Couldn't load" : "Loading…"}</div>
              )}
              {point?.variation === i && <span className="variation-pin" style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} aria-label="The spot you pointed at" />}
            </div>
            <figcaption>
              <b>{v.label}</b>
              {v.note && <span> · {v.note}</span>}
            </figcaption>
          </figure>
        ))}
      </div>
      <div className="variations-help">
        {point ? (
          <>
            You pointed at {labels[point.variation]}. <button className="link" onClick={() => setPoint(null)}>Clear the spot</button>
          </>
        ) : (
          "Tap a spot on a picture to point at it."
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
          Use {label}
        </button>
        <button onClick={() => answer("mix")}>Mix…</button>
        <button onClick={() => answer("none")}>Not these</button>
      </div>
    </div>
  );
}
