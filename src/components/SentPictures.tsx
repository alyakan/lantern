import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fetchSent, holdSent, NotThere, peekSent, type SentPicture } from "../lib/sentPictures";
import { useSlot } from "../lib/slot";
import { PictureMenu, type MenuAt } from "./PictureMenu";
import { PictureViewer } from "./PictureViewer";

/** The waits between tries: a message sent while Claude works is in the transcript only once Claude has read it. */
const AGAIN = [1000, 3000, 8000, 20000];

/** The sizes pictures came out at, so one let go off screen keeps its room. */
const sizes = new Map<string, { width: number; height: number }>();

/** Whether `ref` is on screen or close to it. */
function useNear(ref: React.RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    // The margin counts around the root only: around the window, the chat's own scroller would clip it away.
    const observer = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), { root: el.closest(".chat"), rootMargin: "800px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return near;
}

/** The line about pictures there is nothing to draw of. */
export function SentNote({ count }: { count: number }) {
  return (
    <div className="msg-note picture-note" role="note">
      {count === 1 ? "1 picture sent with it" : `${count} pictures sent with it`}
    </div>
  );
}

/**
 * The pictures of the message `record`, read while `near`, held while drawn. `waiting`: its turn still runs, so claude may
 * not have written it down yet (one sent mid-turn is written only when it's read).
 */
function useSent(record: string, near: boolean, windowOnly: boolean, waiting: boolean) {
  // The chat on screen: they are read from its transcript.
  const slot = useSlot();
  const [pictures, setPictures] = useState<SentPicture[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  // There is nothing to draw and never will be: only the window had them, or the transcript has no such message.
  const [dropped, setDropped] = useState(false);
  useEffect(() => {
    if (!near) {
      // Off screen: the pictures are let go of, so the web view can free them.
      setPictures(null);
      return;
    }
    const release = holdSent(record);
    let stopped = false;
    let timer = 0;
    const show = (got: SentPicture[]) => {
      setDropped(false);
      setPictures(got);
    };
    const read = (tries: number) => {
      const here = peekSent(record);
      if (here) return show(here);
      if (windowOnly) return setDropped(true);
      const again = () => (timer = window.setTimeout(() => read(tries + 1), AGAIN[Math.min(tries, AGAIN.length - 1)]));
      fetchSent(slot, record).then(
        (got) => !stopped && show(got),
        (error) => {
          if (stopped) return;
          if (error instanceof NotThere) {
            // Asked again for as long as its turn runs. After it the line says one was sent, and a few more looks, with
            // the line in place, catch one claude writes just after.
            if (!waiting) setDropped(true);
            if (waiting || tries < AGAIN.length) again();
          } else if (tries >= AGAIN.length) setFailed(true);
          else again();
        },
      );
    };
    setFailed(false);
    read(0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      release();
    };
  }, [slot, record, near, asked, windowOnly, waiting]);
  return { pictures, failed, dropped: dropped || (windowOnly && !pictures && !peekSent(record)), retry: useCallback(() => setAsked((n) => n + 1), []) };
}

/** A sent message's pictures, above its words: one as it is, more as an even grid. A click opens one large. */
export function SentPictures({ record, count, windowOnly = false, waiting = false }: { record: string; count: number; windowOnly?: boolean; waiting?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  // One open large stays, however far a growing reply pushes its message.
  const near = useNear(root) || open !== null;
  const { pictures, failed, dropped, retry } = useSent(record, near, windowOnly, waiting);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // What couldn't be done with one of them, said under them.
  const [said, setSaid] = useState<string | null>(null);
  const [, measured] = useState(0);
  // A record that holds more (two messages claude joined into one) has this message's last.
  const own = pictures?.slice(-count);
  const many = count > 1;
  if (dropped)
    return (
      <div ref={root} className="picture-gone">
        <SentNote count={count} />
      </div>
    );
  return (
    <>
      <div ref={root} className={`msg-pictures${many ? ` grid of-${Math.min(count, 4)}` : ""}`} role="group" aria-label={many ? `${count} pictures you sent` : "1 picture you sent"}>
        {Array.from({ length: count }, (_, i) => {
          const size = many ? undefined : sizes.get(record);
          const picture = own?.[i];
          const style = size ? { width: size.width, aspectRatio: `${size.width} / ${size.height}` } : undefined;
          if (picture)
            return (
              <button
                key={i}
                type="button"
                className="msg-picture"
                style={style}
                aria-label={`Open picture ${i + 1} of ${count}`}
                onClick={() => setOpen(i)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSaid(null);
                  setMenu({ x: e.clientX, y: e.clientY, picture });
                }}
              >
                <img
                  src={picture.url}
                  alt=""
                  draggable={false}
                  decoding="async"
                  onLoad={(e) => {
                    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                    if (many || !w || !h || sizes.has(record)) return;
                    const scale = Math.min(1, 260 / Math.max(w, h));
                    sizes.set(record, { width: Math.round(w * scale), height: Math.round(h * scale) });
                    measured((n) => n + 1);
                  }}
                />
              </button>
            );
          // Not there yet, not fit to show, or not to be had.
          const gone = own && picture === null;
          return (
            <div key={i} className={`msg-picture tile${gone || failed ? " said" : ""}`} style={style} {...(!gone && !failed ? { role: "img", "aria-label": `Picture ${i + 1} of ${count}, loading` } : {})}>
              {gone ? (
                <span>Can’t show this picture</span>
              ) : failed ? (
                <>
                  <span>Couldn’t load</span>
                  <button type="button" className="link-button" onClick={retry}>
                    Try again
                  </button>
                </>
              ) : null}
            </div>
          );
        })}
      </div>
      {/* Outside the grid, which clips what is in it. */}
      {open !== null && own && createPortal(<PictureViewer pictures={own} start={open} origin={(i) => root.current?.querySelectorAll<HTMLElement>(".msg-picture")[i] ?? null} onClose={() => setOpen(null)} />, document.body)}
      {said && (
        <div className="msg-note picture-note" role="alert">
          {said}
        </div>
      )}
      {menu && createPortal(<PictureMenu at={menu} onClose={() => setMenu(null)} onFail={setSaid} />, document.body)}
    </>
  );
}
