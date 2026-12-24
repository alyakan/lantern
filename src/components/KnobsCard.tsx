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
/** The speeds a replay plays at: as it is, and slow enough to judge how a spring settles. */
const SPEEDS = [
  { speed: 1, label: "1×", name: "Normal speed" },
  { speed: 0.25, label: "¼×", name: "Quarter speed" },
];

type Clip = { url: string; still: string };
type Said = Awaited<ReturnType<typeof api.tweakPreview>>;
/** One thing to ask the app for: its screen, or a replay. `turned` is how many changes had been made to the knobs when it was
 * asked, `pressed` whether the person asked for the replay itself (which plays even with motion reduced), and `then` what
 * follows whether or not the app can be shown. */
type Ask = { replay: boolean; turned: number; pressed: boolean; then?: () => void };

const lessMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;

/** A recording the Mac checked (see clip.rs), as something the page can play: a blob of its own, never an address to fetch. */
function clipUrl(data: string): string {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
}

/**
 * Claude names a running app (show_knobs). The card is for someone who has never heard of a spring: each animation is one step with
 * its name and what to watch, plain choices ("Snappier", "As is", "Softer") that turn the real app and play it as they are picked,
 * the app's own screen beside them (its replay as a video, at 1x or slowly), and the raw sliders behind Fine-tune. An app that can't
 * show its screen is said to in the picture's place, with no Replay or speed until there is a picture. With motion reduced a
 * change shows where the animation ends, and only Replay plays it. Keep hands the values to Claude and Put it back closes the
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
  // What the app looks like: the picture on show, the recording playing over it, and whether a replay is being recorded.
  const [shown, setShown] = useState<string | null>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const [playing, setPlaying] = useState("");
  const [recording, setRecording] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [previewError, setPreviewError] = useState("");
  // One look or replay is with the app at a time, and only the newest waits behind it; `turns` counts the changes made to the
  // knobs, so a replay of earlier values is not taken for one of these.
  const out = useRef(false);
  const waiting = useRef<Ask | null>(null);
  const turns = useRef(0);
  // Whether a recording plays as soon as it is on screen.
  const autoplay = useRef(true);
  const isOpen = useRef(open);
  isOpen.current = open;
  const onShow = useRef(shown);
  onShow.current = shown;
  const reels = useRef<ReturnType<typeof setTimeout>[]>([]);
  // The pictures of a replay an app without recording sent, to play again; whether the replay on hand is of the knobs as they
  // are; and the speed, for what plays from a callback.
  const reel = useRef<{ data: string; at_ms: number }[]>([]);
  const fresh = useRef(false);
  const rate = useRef(1);
  const video = useRef<HTMLVideoElement | null>(null);
  const settled = useRef("");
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

  /** Plays the pictures of a replay, as far apart as they were taken (further, slowed down). */
  const playReel = useCallback(() => {
    reels.current.forEach(clearTimeout);
    const frames = reel.current;
    if (!frames.length) return;
    const t0 = frames[0].at_ms;
    reels.current = frames.map((f) => setTimeout(() => setShown(f.data), Math.max(0, f.at_ms - t0) / rate.current));
  }, []);

  /** Plays the animation in the app, and nothing here. */
  const plain = useCallback(() => {
    api.tweakReplay(slot, item.id).catch((e) => setError(String(e)));
  }, [slot, item.id]);

  /** A picture, or a replay (its recording, or pictures of an app that can't record), takes its place. */
  const show = useCallback(
    (a: Ask, p: Said) => {
      if (!a.replay) {
        if (!p.frames[0]) return;
        reels.current.forEach(clearTimeout);
        reel.current = [];
        setClip(null);
        setShown(p.frames[0].data);
        return;
      }
      const last = p.frames[p.frames.length - 1];
      if (!last) return;
      fresh.current = a.turned === turns.current;
      const moves = a.pressed || !lessMotion();
      if (p.video) {
        reel.current = [];
        settled.current = last.data;
        autoplay.current = moves;
        // The video takes over once it is on. With no picture yet (the first look failed), or with nothing to play by itself,
        // the recording's own last one holds its place.
        setShown((now) => (moves ? (now ?? last.data) : last.data));
        setClip({ url: clipUrl(p.video.data), still: last.data });
      } else {
        setClip(null);
        reel.current = p.frames;
        if (moves) playReel();
        else setShown(last.data);
      }
    },
    [playReel],
  );

  const send = useCallback(
    (a: Ask) => {
      out.current = true;
      /** What came back is shown, unless something newer was asked for since (which goes now) or the card is gone. */
      const came = (apply: () => void) => {
        out.current = false;
        if (!alive.current || !isOpen.current) return;
        const next = waiting.current;
        waiting.current = null;
        if (next) return send(next);
        setRecording(false);
        apply();
        a.then?.();
      };
      api.tweakPreview(slot, item.id, a.replay).then(
        (p) => came(() => show(a, p)),
        (e) =>
          came(() => {
            setPreviewError(String(e));
            // With nothing to show here, what was asked for still plays where the card says to watch it.
            if (a.replay && !onShow.current) plain();
          }),
      );
    },
    [slot, item.id, show, plain],
  );

  const ask = useCallback(
    (replay: boolean, pressed = false, then?: () => void) => {
      if (!alive.current || !isOpen.current) return;
      setPreviewError("");
      if (replay) {
        reels.current.forEach(clearTimeout);
        setRecording(true);
      }
      const a = { replay, turned: turns.current, pressed, then };
      if (out.current) waiting.current = a;
      else send(a);
    },
    [send],
  );

  /** The app's screen as it is now (after what was turned has landed). */
  const look = useCallback(() => ask(false), [ask]);

  // An answered card asks nothing more, and lets its replay go.
  useEffect(() => {
    if (open) return;
    waiting.current = null;
    if (refreshing.current) clearTimeout(refreshing.current);
    reels.current.forEach(clearTimeout);
    reel.current = [];
    setRecording(false);
    setClip(null);
  }, [open]);

  // A recording's blob is let go once another takes its place, or the card goes.
  useEffect(() => () => void (clip && URL.revokeObjectURL(clip.url)), [clip]);

  /** Starts a recording as it comes on screen: muted, at the speed chosen. One that won't play leaves its last picture. */
  const start = useCallback((v: HTMLVideoElement) => {
    v.muted = true;
    v.defaultPlaybackRate = rate.current;
    v.playbackRate = rate.current;
    v.play()?.catch(() => alive.current && setShown(settled.current));
  }, []);
  // One function for the life of the card, so a re-render never starts the video again.
  const mount = useCallback(
    (v: HTMLVideoElement | null) => {
      video.current = v;
      if (v && autoplay.current) start(v);
    },
    [start],
  );

  /** The replay on hand, from its start, at once. */
  const restart = () => {
    if (clip && video.current) {
      video.current.currentTime = 0;
      start(video.current);
    } else playReel();
  };

  const pace = (next: number) => {
    rate.current = next;
    setSpeed(next);
    if (!lessMotion()) restart();
    // With motion reduced nothing starts by itself: what is already playing only changes speed.
    else if (video.current) video.current.playbackRate = video.current.defaultPlaybackRate = next;
  };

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
        <span className="decision">Animation:</span> this card couldn't be read.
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
    turns.current++;
    fresh.current = false;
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
    turns.current++;
    fresh.current = false;
    if (refreshing.current) clearTimeout(refreshing.current);
    for (const [id, value] of Object.entries(target)) {
      setValues((v) => ({ ...v, [id]: value }));
      pending.current[id] = value;
    }
    pump();
    void landed().then(() => alive.current && !failed.current && play());
  };
  const play = (pressed = false) => {
    if (view.preview) ask(true, pressed);
    else plain();
  };
  const replay = async () => {
    // Nothing turned since it was recorded: it plays again from here, and in the app beside it.
    if (view.preview && fresh.current && (clip || reel.current.length > 1)) {
      restart();
      plain();
      return;
    }
    await landed();
    play(true);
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
      <div className="kn-body with-shot">
        <div className="kn-shot">
          {view.preview && shown ? (
            <>
              <div className="kn-screen">
                <div className={`kn-frame${recording ? " recording" : ""}`} aria-busy={recording}>
                  <img src={`data:image/jpeg;base64,${shown}`} alt={`${view.app}, as it looks now`} />
                  {clip && (
                    <video
                      key={clip.url}
                      ref={mount}
                      className={playing === clip.url ? "on" : ""}
                      src={clip.url}
                      aria-label={`${view.app}'s animation`}
                      muted
                      playsInline
                      preload="auto"
                      onPlaying={() => {
                        setPlaying(clip.url);
                        setShown(clip.still);
                      }}
                      onError={() => {
                        setShown(clip.still);
                        setClip(null);
                      }}
                    />
                  )}
                </div>
              </div>
              {previewError && <div className="variations-hint">{previewError}</div>}
            </>
          ) : view.preview && !previewError ? (
            <div className="kn-screen">
              <div className="va-wait kn-wait">Looking at the app…</div>
            </div>
          ) : (
            <div className="kn-none">
              <p>This app can't show its screen here. Watch it {view.device ? "on the device running it" : "in the Simulator"}.</p>
              {view.preview && (
                // It may only have failed just now. It plays in the app too: there is no Replay until there is a picture.
                <button type="button" onClick={() => ask(false, false, plain)}>
                  Try again
                </button>
              )}
            </div>
          )}
        </div>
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
          {(!view.preview || shown) && (
            <div className="kn-play">
              <button type="button" className="kn-replay" onClick={replay} disabled={recording}>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2.5 7a4.5 4.5 0 1 0 1.4-3.3" />
                  <path d="M2.2 1.8v2.6h2.6" />
                </svg>
                Replay
              </button>
              {view.preview && (
                <div className="kn-speed" role="radiogroup" aria-label="Replay speed">
                  {SPEEDS.map((s) => (
                    <button key={s.label} type="button" role="radio" aria-checked={speed === s.speed} aria-label={s.name} title={s.name} className={speed === s.speed ? "on" : ""} onClick={() => pace(s.speed)}>
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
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
