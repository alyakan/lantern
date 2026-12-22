import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useSlot } from "../lib/slot";
import { answerWords, KEEP_ANSWER, knobShown, knobsOf, knobStep } from "../lib/shape";
import type { ChatItem } from "../store";

type PermissionItem = Extract<ChatItem, { type: "permission" }>;
type Decide = (id: string, allow: boolean, note?: string) => void;

/** The least time between two turns of the same app's knobs while one is dragged (the latest value always goes). */
const GAP_MS = 40;

/**
 * Claude names a running app (show_knobs): each knob it has is a slider that turns the real app as it moves. Replay plays the
 * animation again, Keep hands the values to Claude, and Put it back closes the card with the app as it was. The values Keep
 * returns are asked of the app by Lantern, never taken from this card (see tweaks.rs).
 */
export function KnobsCard({ item, onDecide }: { item: PermissionItem; onDecide: Decide }) {
  const slot = useSlot();
  const view = knobsOf(item.input);
  const open = item.decision === null;
  const [values, setValues] = useState<Record<string, number>>(() => Object.fromEntries((view?.tweaks ?? []).map((k) => [k.id, k.value])));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // What is still to send (latest wins), whether a send is out, and who waits for all of it to land.
  const pending = useRef<Record<string, number>>({});
  const inflight = useRef(false);
  const cooling = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waiters = useRef<(() => void)[]>([]);
  const failed = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (cooling.current) clearTimeout(cooling.current);
    };
  }, []);

  const wake = () => {
    if (inflight.current || Object.keys(pending.current).length) return;
    const now = waiters.current;
    waiters.current = [];
    now.forEach((w) => w());
  };

  const pump = useCallback(() => {
    if (inflight.current || cooling.current) return;
    const id = Object.keys(pending.current)[0];
    if (id === undefined) return wake();
    const value = pending.current[id];
    delete pending.current[id];
    inflight.current = true;
    api
      .tweakSet(slot, item.id, id, value)
      .then((now) => {
        failed.current = false;
        // The app may have clamped it; a newer drag is left alone.
        if (alive.current && pending.current[id] === undefined) setValues((v) => ({ ...v, [id]: now.value }));
        if (alive.current) setError("");
      })
      .catch((e) => {
        failed.current = true;
        if (alive.current) setError(String(e));
      })
      .finally(() => {
        inflight.current = false;
        cooling.current = setTimeout(() => {
          cooling.current = null;
          if (Object.keys(pending.current).length) pump();
          else wake();
        }, GAP_MS);
      });
  }, [slot, item.id]);

  /** Resolves once everything turned so far has reached the app. */
  const landed = () =>
    new Promise<void>((resolve) => {
      if (!inflight.current && !cooling.current && !Object.keys(pending.current).length) return resolve();
      waiters.current.push(resolve);
      pump();
    });

  if (!view) {
    return (
      <div className="permission-done denied">
        <span className="decision">Knobs:</span> this card couldn't be read.
      </div>
    );
  }
  if (!open) {
    return (
      <div className={`permission-done ${item.withdrawn ? "withdrawn" : item.decision}`}>
        <span className="decision">{item.withdrawn ? "Not answered:" : `${item.decision === "allowed" ? answerWords(item.note, []) : "You put it back"}:`}</span> <span>{view.title}</span>
      </div>
    );
  }

  const turn = (id: string, value: number) => {
    setValues((v) => ({ ...v, [id]: value }));
    pending.current[id] = value;
    pump();
  };
  const replay = async () => {
    await landed();
    api.tweakReplay(slot, item.id).catch((e) => setError(String(e)));
  };
  const keep = async () => {
    setBusy(true);
    await landed();
    setBusy(false);
    if (failed.current) return;
    onDecide(item.id, true, KEEP_ANSWER);
  };

  return (
    <div className="permission plan-card knobs-card">
      <div className="permission-title">Tune {view.app}</div>
      <div className="approval-action">{view.title}</div>
      <div className="knobs-list">
        {view.tweaks.map((k) => (
          <label key={k.id} className="knob">
            <span className="knob-name">{k.id}</span>
            <input type="range" aria-label={k.id} min={k.min} max={k.max} step={knobStep(k)} value={values[k.id] ?? k.value} onChange={(e) => turn(k.id, Number(e.target.value))} />
            <output className="knob-value">{knobShown(k, values[k.id] ?? k.value)}</output>
          </label>
        ))}
      </div>
      {error && <div className="variations-hint">{error}</div>}
      <div className="permission-actions">
        <button className="primary" disabled={busy} onClick={keep}>
          Keep
        </button>
        <button onClick={replay}>Replay</button>
        <button onClick={() => onDecide(item.id, false)}>Put it back</button>
      </div>
    </div>
  );
}
