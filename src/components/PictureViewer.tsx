import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { leftByEscape } from "../lib/pane";
import type { SentPicture } from "../lib/sentPictures";
import { swipeReader } from "../lib/swipe";
import { PictureMenu, type MenuAt } from "./PictureMenu";

interface View {
  zoom: number;
  x: number;
  y: number;
}
const FIT: View = { zoom: 1, x: 0, y: 0 };
const MOST = 8;
const GROW = { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The move that puts `to` where `from` is. */
function onto(from: DOMRect, to: DOMRect): string {
  const scale = Math.max(from.width / to.width, from.height / to.height);
  return `translate(${from.left + from.width / 2 - to.left - to.width / 2}px, ${from.top + from.height / 2 - to.top - to.height / 2}px) scale(${scale})`;
}

/**
 * Pictures of a message or a thread, large over the window: the arrows and a sideways swipe move between them, pinch,
 * ⌘+/⌘− and a double click zoom, and Escape, a click outside or Close shuts it. It grows out of the thumbnail it was opened
 * from and shrinks back into it. A picture still coming is left undefined; `gone` is what is said of one that can't be shown.
 */
export function PictureViewer({ pictures, names, gone = "Can’t show this picture", start, origin, onShow, onClose }: { pictures: (SentPicture | undefined)[]; names?: string[]; gone?: string; start: number; origin: (index: number) => HTMLElement | null; onShow?: (index: number) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [index, setIndex] = useState(start);
  const [view, setView] = useState(FIT);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // What couldn't be done with the picture on screen.
  const [said, setSaid] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const current = useRef(view);
  current.current = view;
  const picture = pictures[index];
  const count = pictures.length;
  const name = names?.[index];
  useEffect(() => onShow?.(index), [index]);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    // jsdom has no showModal: there, the attribute alone opens it.
    if (el.showModal) el.showModal();
    else el.setAttribute("open", "");
    el.focus();
  }, []);

  // Grows out of the thumbnail, once the picture has its size.
  const grown = useRef(false);
  const grow = () => {
    const el = image.current;
    const from = origin(index)?.getBoundingClientRect();
    if (grown.current || !el?.animate || !from?.width || still()) return;
    grown.current = true;
    el.animate([{ transform: onto(from, el.getBoundingClientRect()) }, { transform: "none" }], GROW);
  };

  // Closed, the keyboard goes back to the thumbnail of the picture that was on screen. A modal dialog keeps the rest of
  // the page out of reach until it is shut.
  const shut = () => {
    dialog.current?.close?.();
    origin(index)?.focus({ preventScroll: true });
    onClose();
  };

  const close = () => {
    const el = image.current;
    const to = origin(index)?.getBoundingClientRect();
    if (closing) return;
    if (!el?.animate || !to?.width || still()) return shut();
    setClosing(true);
    setView(FIT);
    // From where it is now, back into the thumbnail.
    const now = el.style.transform;
    el.style.transform = "none";
    const back = onto(to, el.getBoundingClientRect());
    el.animate([{ transform: now || "none" }, { transform: back }], { ...GROW, fill: "forwards" }).onfinish = shut;
  };

  // A second press may already be on its way, and it is no answer to what the chat behind is asking.
  const dismiss = () => {
    leftByEscape();
    close();
  };

  const go = (to: number) => {
    if (to < 0 || to >= count) return;
    // The arrow that brought you to an end goes out of use: the keyboard stays with the viewer, not with the page behind.
    if (to === 0 || to === count - 1) dialog.current?.focus();
    setIndex(to);
    setView(FIT);
    setMenu(null);
    setSaid(null);
  };

  /** Zooms by `factor` keeping the point (`px`, `py`, from the stage's centre) where it is. */
  const zoomBy = useCallback((factor: number, px = 0, py = 0) => {
    const v = current.current;
    const zoom = Math.min(MOST, Math.max(1, v.zoom * factor));
    const k = zoom / v.zoom;
    setView(zoom === 1 ? FIT : { zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
  }, []);

  const fromCentre = (e: { clientX: number; clientY: number }) => {
    const r = dialog.current!.getBoundingClientRect();
    return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2] as const;
  };

  // Kept for the wheel listener, which is set up once.
  const step = useRef((_: number) => {});
  step.current = (way) => go(index + way);
  const swipe = useRef(swipeReader());

  // Native listeners: React's can't stop the page's own zoom. WebKit sends a pinch as gestures, others as ⌃-wheel.
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) return zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.004)), ...fromCentre(e));
      // Read even while zoomed, so the momentum of a pan isn't taken for a swipe once it is zoomed out.
      const way = swipe.current(e.deltaX, e.deltaY, performance.now());
      if (current.current.zoom > 1) setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      else if (way) step.current(way);
    };
    let last = 1;
    const began = (e: Event) => {
      e.preventDefault();
      last = 1;
    };
    const changed = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      zoomBy(g.scale / last, ...fromCentre(g));
      last = g.scale;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", began);
    el.addEventListener("gesturechange", changed);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", began);
      el.removeEventListener("gesturechange", changed);
    };
  }, [zoomBy]);

  const onKeyDown = (e: KeyboardEvent) => {
    // Nothing behind the viewer hears its keys.
    e.stopPropagation();
    const command = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") dismiss();
    else if (e.key === "ArrowLeft") go(index - 1);
    else if (e.key === "ArrowRight") go(index + 1);
    else if (command && (e.key === "=" || e.key === "+")) zoomBy(1.5);
    else if (command && e.key === "-") zoomBy(1 / 1.5);
    else if (command && e.key === "0") setView(FIT);
    else return;
    e.preventDefault();
  };

  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLImageElement>) => {
    if (e.button !== 0 || view.zoom === 1) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLImageElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
    drag.current = { ...d, x: e.clientX, y: e.clientY };
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };

  return (
    <dialog
      ref={dialog}
      className={`picture-viewer${closing ? " closing" : ""}`}
      aria-label={`Picture ${index + 1} of ${count}`}
      aria-describedby={name ? "picture-name" : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      // Escape reaches a modal dialog as "cancel" too: it closes by the same way.
      onCancel={(e) => {
        e.preventDefault();
        if (menu) setMenu(null);
        else dismiss();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("picture-stage")) close();
      }}
    >
      <div className="picture-stage">
        {picture ? (
          <img
            key={index}
            ref={image}
            src={picture.url}
            alt={name ?? `Picture ${index + 1} of ${count}`}
            draggable={false}
            className={view.zoom > 1 ? "zoomed" : undefined}
            style={{ transform: view.zoom === 1 ? undefined : `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
            onLoad={grow}
            onDoubleClick={(e) => (view.zoom > 1 ? setView(FIT) : zoomBy(2.5, ...fromCentre(e)))}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={() => (drag.current = null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setSaid(null);
              setMenu({ x: e.clientX, y: e.clientY, picture });
            }}
          />
        ) : picture === null ? (
          <span className="picture-none">{gone}</span>
        ) : (
          <span className="picture-coming" role="status" aria-label="Loading picture" />
        )}
      </div>
      {name && (
        <span className="picture-name" id="picture-name">
          {name}
        </span>
      )}
      <button className="picture-close" aria-label="Close" title="Close (Esc)" onClick={close}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </button>
      {count > 1 && (
        <div className="picture-nav">
          <button aria-label="Previous picture" disabled={index === 0} onClick={() => go(index - 1)}>
            <svg width="8" height="13" viewBox="0 0 8 13" aria-hidden="true">
              <path d="M6.5 1.5 2 6.5l4.5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <span aria-live="polite">
            {index + 1} of {count}
          </span>
          <button aria-label="Next picture" disabled={index === count - 1} onClick={() => go(index + 1)}>
            <svg width="8" height="13" viewBox="0 0 8 13" aria-hidden="true">
              <path d="M1.5 1.5 6 6.5l-4.5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      )}
      {said && (
        <p className="picture-said" role="alert">
          {said}
        </p>
      )}
      {menu && <PictureMenu at={menu} onClose={() => setMenu(null)} onFail={setSaid} />}
    </dialog>
  );
}
