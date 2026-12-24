import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { RemoteThreadStory } from "../../shared/protocol/generated/RemoteThreadStory";
import { api } from "../api";
import { storyHeader } from "../lib/story";
import type { SentPicture } from "../lib/sentPictures";
import { PictureViewer } from "./PictureViewer";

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

type Loaded = NonNullable<SentPicture>;

/** Pictures already fetched, so scrolling back to a thread doesn't ask for them again, and those on their way. */
const pictures = new Map<string, Loaded>();
const reading = new Map<string, Promise<Loaded>>();

function fetchPicture(slot: string, id: string): Promise<Loaded> {
  const key = `${slot}:${id}`;
  const have = pictures.get(key);
  if (have) return Promise.resolve(have);
  let pending = reading.get(key);
  if (!pending) {
    pending = api
      .threadPicture(slot, id)
      .then(({ media_type, data }) => {
        const got = { media_type, data, url: `data:${media_type};base64,${data}` };
        pictures.set(key, got);
        return got;
      })
      .finally(() => reading.delete(key));
    reading.set(key, pending);
  }
  return pending;
}

/** A picture a thread made, as a data address (null while it loads), and whether it turned out not to be there to be had. */
export function usePicture(slot: string, id: string): { src: string | null; missing: boolean } {
  const key = `${slot}:${id}`;
  const [src, setSrc] = useState<string | null>(pictures.get(key)?.url ?? null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let live = true;
    fetchPicture(slot, id).then(
      (got) => live && setSrc(got.url),
      () => live && setMissing(true),
    );
    return () => {
      live = false;
    };
  }, [key, slot, id]);
  return { src, missing };
}

/**
 * The pictures a thread made, as small squares; one opens full size, with the rest of the row to move through. `frame` puts
 * something round the row: none of it is drawn without a row, while an open picture stays.
 */
export function Thumbnails({ slot, images, size = 64, frame = (row) => row }: { slot: string; images: RemoteThreadStory["images"]; size?: number; frame?: (row: ReactNode) => ReactNode }) {
  // The row as it was when it was opened: a story that changes meanwhile doesn't move what is on screen.
  const [open, setOpen] = useState<{ slot: string; set: RemoteThreadStory["images"]; at: number } | null>(null);
  // Pictures the machine no longer has are left out, so the row never holds an empty box.
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const row = useRef<HTMLUListElement>(null);
  const shown = images.filter((img) => !missing.has(img.id));
  const viewing = open?.slot === slot ? open : null;
  if (shown.length === 0 && !viewing) return null;
  const thumbnail = (id: string) => Array.from(row.current?.querySelectorAll<HTMLElement>(".story-shot") ?? []).find((el) => el.dataset.shot === id) ?? null;
  return (
    <>
      {shown.length > 0 &&
        frame(
          <ul ref={row} className="story-shots" aria-label="Pictures it made">
            {shown.map((img, i) => (
              <li key={img.id}>
                <Shot slot={slot} id={img.id} name={img.name} size={size} onOpen={() => setOpen({ slot, set: shown, at: i })} onMissing={() => setMissing((m) => new Set(m).add(img.id))} />
              </li>
            ))}
          </ul>,
        )}
      {viewing && createPortal(<Viewing slot={slot} set={viewing.set} start={viewing.at} origin={(i) => thumbnail(viewing.set[i].id)} onClose={() => setOpen(null)} />, document.body)}
    </>
  );
}

/** The viewer over a thread's row: the one on screen and those either side of it are fetched as you go. */
function Viewing({ slot, set, start, origin, onClose }: { slot: string; set: RemoteThreadStory["images"]; start: number; origin: (index: number) => HTMLElement | null; onClose: () => void }) {
  // By id: there (a picture), gone (null). Neither yet: still coming.
  const [got, setGot] = useState<Record<string, SentPicture>>({});
  const load = (index: number) => {
    for (const { id } of set.slice(Math.max(0, index - 1), index + 2)) {
      fetchPicture(slot, id).then(
        (picture) => setGot((g) => ({ ...g, [id]: picture })),
        () => setGot((g) => ({ ...g, [id]: null })),
      );
    }
  };
  const all = set.map(({ id }) => pictures.get(`${slot}:${id}`) ?? got[id]);
  return <PictureViewer pictures={all} names={set.map((img) => img.name)} gone="That picture isn’t there any more." start={start} origin={origin} onShow={load} onClose={onClose} />;
}

function Shot({ slot, id, name, size, onOpen, onMissing }: { slot: string; id: string; name: string; size: number; onOpen: () => void; onMissing: () => void }) {
  const { src, missing } = usePicture(slot, id);
  useEffect(() => {
    if (missing) onMissing();
  }, [missing, onMissing]);
  return (
    <button type="button" className="story-shot" data-shot={id} style={{ width: size, height: size }} aria-label={src ? `Open ${name} full size` : `${name}, loading`} aria-busy={!src} disabled={!src} title={name} onClick={onOpen}>
      {src ? <img src={src} alt={name} /> : <span className="story-shot-wait" aria-hidden />}
    </button>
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
