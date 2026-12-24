import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useSlot } from "../lib/slot";
import { useRequestCopy } from "./CardCopy";
import { answerWords, changedCount, choicesFor, chosenNow, keepWords, KEEP_ANSWER, knobShown, knobsOf, knobStep, looseKnobs, type Knob, type KnobAnimation } from "../lib/shape";
import type { ChatItem } from "../store";

type PermissionItem = Extract<ChatItem, { type: "permission" }>;
type Decide = (id: string, allow: boolean, note?: string) => void;

/** The least time between two turns of the same app's knobs while one is dragged (the latest value always goes). */
const GAP_MS = 40;

/**
 * Claude names a running app (show_knobs). The card is for someone who has never heard of a spring: each animation is one step with
 * its name and what to watch, plain choices ("Snappier", "As is", "Softer") that turn the real app and play it as they are picked,
 * the app's own screen beside them, and the raw sliders behind Fine-tune. Keep hands the values to Claude and Put it back closes the
 * card with the app as it was. The values Keep returns are asked of the app by Lantern, never taken from this card (see tweaks.rs).
 */
export function KnobsCard({ item, onDecide }: { item: PermissionItem; onDecide: Decide }) {
  const slot = useSlot();
  const view = knobsOf(item.input);
  const open = item.decision === null;
  const copy = useRequestCopy(item);
  const [values, setValues] = useState<Record<string, number>>(() => Object.fromEntries((view?.tweaks ?? []).map((k) => [k.id, k.value])));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  // What the app looks like: the picture on show, and whether a replay is being filmed.
  const [shown, setShown] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const looks = useRef(0);
  const reels = useRef<ReturnType<typeof setTimeout>[]>([]);
  const refreshing = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      if (refreshing.current) clearTimeout(refreshing.current);
      reels.current.forEach(clearTimeout);
    };
  }, []);

  /** The app's screen as it is now (after what was turned has landed). A newer look cancels an older one still on its way. */
  const look = useCallback(() => {
    const mine = ++looks.current;
    api
      .tweakPreview(slot, item.id, false)
      .then((p) => {
        if (alive.current && mine === looks.current && p.frames[0]) {
          reels.current.forEach(clearTimeout);
          setWatching(false);
          setShown(p.frames[0].data);
          setPreviewError("");
        }
      })
      .catch((e) => alive.current && mine === looks.current && setPreviewError(String(e)));
  }, [slot, item.id]);

  /** Plays the app's animation again and the pictures of it, as they were taken. */
  const film = useCallback(() => {
    const mine = ++looks.current;
    reels.current.forEach(clearTimeout);
    setWatching(true);
    api
      .tweakPreview(slot, item.id, true)
      .then((p) => {
        if (!alive.current || mine !== looks.current || !p.frames.length) return;
        const t0 = p.frames[0].at_ms;
        reels.current = p.frames.map((f, i) =>
          setTimeout(() => {
            setShown(f.data);
            if (i === p.frames.length - 1) setWatching(false);
          }, Math.max(0, f.at_ms - t0)),
        );
        setPreviewError("");
      })
      .catch((e) => {
        if (alive.current && mine === looks.current) {
          setWatching(false);
          setPreviewError(String(e));
        }
      });
  }, [slot, item.id]);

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

  // The first look at the app, once the card is on screen.
  const wantsLook = Boolean(view?.preview) && open;
  useEffect(() => {
    if (wantsLook) look();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!view) {
    return (
      <div className="permission-done denied">
        <span className="decision">Knobs:</span> this card couldn't be read.
      </div>
    );
  }
  if (!open) {
    return (
      <>
        <div className={`permission-done ${item.withdrawn ? "withdrawn" : item.decision}`} {...copy.handlers}>
          <span className="decision">{item.withdrawn ? "Not answered:" : `${item.decision === "allowed" ? answerWords(item.note, []) : "You put it back"}:`}</span> <span>{view.title}</span>
        </div>
        {copy.node}
      </>
    );
  }

  /** A slider moved: it goes to the app, and once it has settled the card looks at the app again. */
  const turn = (id: string, value: number) => {
    setValues((v) => ({ ...v, [id]: value }));
    pending.current[id] = value;
    pump();
    if (view.preview) {
      if (refreshing.current) clearTimeout(refreshing.current);
      refreshing.current = setTimeout(() => void landed().then(() => alive.current && look()), 300);
    }
  };
  /** A choice picked: every knob it sets goes to the app, and then the animation plays, in the picture if there is one. */
  const choose = (target: Record<string, number>) => {
    if (refreshing.current) clearTimeout(refreshing.current);
    for (const [id, value] of Object.entries(target)) {
      setValues((v) => ({ ...v, [id]: value }));
      pending.current[id] = value;
    }
    pump();
    void landed().then(() => alive.current && !failed.current && play());
  };
  const play = () => {
    if (view.preview) film();
    else api.tweakReplay(slot, item.id).catch((e) => setError(String(e)));
  };
  const replay = async () => {
    await landed();
    play();
  };
  const keep = async () => {
    setBusy(true);
    await landed();
    setBusy(false);
    if (failed.current) return;
    onDecide(item.id, true, KEEP_ANSWER);
  };

  // The animations as steps. Knobs no animation owns are one more step of sliders; with no animations given, the knobs are one step.
  const loose = looseKnobs(view);
  const steps: KnobAnimation[] = [...view.animations];
  if (loose.length) steps.push({ name: view.animations.length ? "Other settings" : "", watch: "", knobs: loose.map((k) => k.id), choices: [] });
  const at = Math.min(step, steps.length - 1);
  const current = steps[at];
  const ownKnobs = (a: KnobAnimation): Knob[] => a.knobs.map((id) => view.tweaks.find((k) => k.id === id)).filter((k): k is Knob => Boolean(k));
  const choices = current.choices.length ? choicesFor(current, view.tweaks) : [];
  const picked = choices.length ? chosenNow(choices, values, view.tweaks) : -1;
  const changed = changedCount(view.tweaks, values);
  const sliders = (a: KnobAnimation) => (
    <div className="knobs-list">
      {ownKnobs(a).map((k) => (
        <div key={k.id} className="knob">
          <span className="knob-name">
            {k.id}
            {view.hints[k.id] && <span className="knob-hint">{view.hints[k.id]}</span>}
          </span>
          <input type="range" aria-label={k.id} min={k.min} max={k.max} step={knobStep(k)} value={values[k.id] ?? k.value} onChange={(e) => turn(k.id, Number(e.target.value))} />
          <output className="knob-value">{knobShown(k, values[k.id] ?? k.value)}</output>
        </div>
      ))}
    </div>
  );

  return (
    <>
    <div className="permission plan-card knobs-card" {...copy.handlers}>
      <div className="card-head">
        <div className="permission-title">Tune {view.app}</div>
        {copy.button}
      </div>
      <div className="approval-action">{view.title}</div>
      {view.instructions && (
        <p className="kn-do">
          <span className="kn-do-k">Try it</span> {view.instructions}
        </p>
      )}
      <div className={`kn-body${view.preview ? " with-shot" : ""}`}>
        {view.preview && (
          <div className="kn-shot">
            <div className={`kn-screen${watching ? " playing" : ""}`}>
              {shown ? <img src={`data:image/jpeg;base64,${shown}`} alt={`${view.app}, as it looks now`} /> : <div className="va-wait kn-wait">{previewError ? "The app's screen didn't come." : "Looking at the app…"}</div>}
            </div>
            {previewError && shown && <div className="variations-hint">{previewError}</div>}
          </div>
        )}
        <div className="kn-controls">
          {steps.length > 1 && (
            <div className="va-nav kn-nav" role="group" aria-label="Animations">
              <button type="button" className="va-step" aria-label="Previous animation" disabled={at === 0} onClick={() => setStep(at - 1)}>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 2.5 4.5 7 9 11.5" />
                </svg>
              </button>
              <span>
                {at + 1} of {steps.length}
              </span>
              <button type="button" className="va-step" aria-label="Next animation" disabled={at === steps.length - 1} onClick={() => setStep(at + 1)}>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 2.5 9.5 7 5 11.5" />
                </svg>
              </button>
            </div>
          )}
          {current.name && <h4 className="kn-name">{current.name}</h4>}
          {current.watch && (
            <p className="kn-watch">
              <span className="kn-do-k">Watch</span> {current.watch.replace(/[.\s]+$/, "")}.
            </p>
          )}
          {choices.length > 0 ? (
            <>
              <div className="kn-choices" role="radiogroup" aria-label={current.name || "Choices"}>
                {choices.map((c, i) => (
                  <button key={c.label} type="button" role="radio" aria-checked={i === picked} className={`kn-choice${i === picked ? " on" : ""}`} onClick={() => choose(c.values)}>
                    {c.label}
                  </button>
                ))}
              </div>
              {picked < 0 && <p className="kn-custom">Set by hand below.</p>}
              <details className="kn-fine" open={picked < 0}>
                <summary>Fine-tune</summary>
                {sliders(current)}
              </details>
            </>
          ) : (
            sliders(current)
          )}
          <button type="button" className="kn-replay" onClick={replay} disabled={watching}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 7a4.5 4.5 0 1 0 1.4-3.3" />
              <path d="M2.2 1.8v2.6h2.6" />
            </svg>
            Replay
          </button>
        </div>
      </div>
      {error && <div className="variations-hint">{error}</div>}
      <div className="permission-actions">
        <button className="primary" disabled={busy} onClick={keep}>
          {keepWords(changed)}
        </button>
        <button onClick={() => onDecide(item.id, false)}>Put it back as it was</button>
      </div>
    </div>
    {copy.node}
    </>
  );
}
