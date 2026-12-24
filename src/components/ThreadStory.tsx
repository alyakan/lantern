import { useEffect, useId, useState } from "react";
import type { RemoteThreadStory } from "../../shared/protocol/generated/RemoteThreadStory";
import { api } from "../api";
import { storyHeader } from "../lib/story";

/**
 * What a thread's header and Ready to merge sheet read of it (the backend's `orchestra_thread_story`): fetched when the thread opens
 * and again when `refreshKey` changes (its status, its checklist, a test run, its merge proposal), never on every line it writes.
 */
export function useThreadStory(slot: string, refreshKey: string): RemoteThreadStory | null {
  const [story, setStory] = useState<RemoteThreadStory | null>(null);
  useEffect(() => {
    let live = true;
    api.threadStory(slot).then(
      (s) => live && setStory(s),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [slot, refreshKey]);
  return story;
}

/** Pictures already fetched, so scrolling back to a thread doesn't ask for them again. */
const pictures = new Map<string, string>();

/** A picture a thread made, as a data address (null while it loads), and whether it turned out not to be there to be had. */
export function usePicture(slot: string, id: string): { src: string | null; missing: boolean } {
  const key = `${slot}:${id}`;
  const [src, setSrc] = useState<string | null>(pictures.get(key) ?? null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (pictures.has(key)) return setSrc(pictures.get(key)!);
    let live = true;
    api.threadPicture(slot, id).then(
      (img) => {
        const url = `data:${img.media_type};base64,${img.data}`;
        pictures.set(key, url);
        if (live) setSrc(url);
      },
      () => live && setMissing(true),
    );
    return () => {
      live = false;
    };
  }, [key, slot, id]);
  return { src, missing };
}

/** The pictures a thread made, as small squares; one opens full size. */
export function Thumbnails({ slot, images, size = 64 }: { slot: string; images: RemoteThreadStory["images"]; size?: number }) {
  const [open, setOpen] = useState<RemoteThreadStory["images"][number] | null>(null);
  // Pictures the machine no longer has are left out, so the row never holds an empty box.
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const shown = images.filter((img) => !missing.has(img.id));
  if (shown.length === 0) return null;
  return (
    <>
      <ul className="story-shots" aria-label="Pictures it made">
        {shown.map((img) => (
          <li key={img.id}>
            <Shot slot={slot} id={img.id} name={img.name} size={size} onOpen={() => setOpen(img)} onMissing={() => setMissing((m) => new Set(m).add(img.id))} />
          </li>
        ))}
      </ul>
      {open && <FullPicture slot={slot} id={open.id} name={open.name} onClose={() => setOpen(null)} />}
    </>
  );
}

function Shot({ slot, id, name, size, onOpen, onMissing }: { slot: string; id: string; name: string; size: number; onOpen: () => void; onMissing: () => void }) {
  const { src, missing } = usePicture(slot, id);
  useEffect(() => {
    if (missing) onMissing();
  }, [missing, onMissing]);
  return (
    <button type="button" className="story-shot" style={{ width: size, height: size }} aria-label={src ? `Open ${name} full size` : `${name}, loading`} aria-busy={!src} disabled={!src} title={name} onClick={onOpen}>
      {src ? <img src={src} alt={name} /> : <span className="story-shot-wait" aria-hidden />}
    </button>
  );
}

function FullPicture({ slot, id, name, onClose }: { slot: string; id: string; name: string; onClose: () => void }) {
  const { src, missing } = usePicture(slot, id);
  const title = useId();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  return (
    <div className="rtm-overlay story-full" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="story-full-box" role="dialog" aria-modal="true" aria-labelledby={title}>
        <div className="story-full-top">
          <span id={title}>{name}</span>
          <button type="button" className="tp-quiet" autoFocus onClick={onClose}>
            Close
          </button>
        </div>
        {src ? <img src={src} alt={name} /> : <div className="empty">{missing ? "That picture isn't there any more." : "Loading…"}</div>}
      </div>
    </div>
  );
}

/**
 * The top of a thread's chat: who started it (a way back), what it is for, how long it has run and on what, where it is in its
 * checklist, the facts it reported, and the pictures it made. The raw conversation is below.
 */
export function ThreadStory({ slot, parent, onOpenParent, story, ready }: { slot: string; /** Left out where the way back is already on screen (the side panel). */ parent?: { slot: string; title: string }; onOpenParent?: (slot: string) => void; story: RemoteThreadStory | null; ready?: { label: string; onClick: () => void } }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  if (!story) return null;
  const h = storyHeader(story, now);
  const meta = [h.started, h.model].filter(Boolean).join(" · ");
  return (
    <section className="story" aria-label={`${story.name}: what it is doing`}>
      {parent && (
        <nav className="story-crumb" aria-label="Where this thread belongs">
          <button type="button" className="story-up" onClick={() => onOpenParent?.(parent.slot)} title="Back to the coordinator">
            {parent.title}
          </button>
          <span className="story-chev" aria-hidden />
          <span className="story-here" aria-current="page">
            {story.name}
          </span>
        </nav>
      )}
      <h2 className="story-goal">{h.goal}</h2>
      {(meta || h.branch) && (
        <div className="story-meta">
          {meta && <span>{meta}</span>}
          {h.branch && <code>{h.branch}</code>}
        </div>
      )}
      {h.steps.length > 0 && (
        <div className="story-steps">
          <div className="story-steps-line">{h.stepsLine}</div>
          <ol>
            {h.steps.map((s, i) => (
              <li key={i} className={`story-step ${s.state}`} aria-current={s.state === "current" ? "step" : undefined}>
                <span className="story-step-mark" aria-hidden />
                <span>{s.text}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {(h.tests.length > 0 || h.changes) && (
        <ul className="story-chips" aria-label="Facts it reported">
          {h.tests.map((t) => (
            <li key={t.text} className={`story-chip${t.failed ? " bad" : ""}`}>
              {t.text}
            </li>
          ))}
          {h.changes && <li className="story-chip">{h.changes}</li>}
        </ul>
      )}
      <Thumbnails slot={slot} images={story.images} />
      {ready && (
        <button type="button" className="tp-primary story-ready" onClick={ready.onClick}>
          {ready.label}
        </button>
      )}
    </section>
  );
}
