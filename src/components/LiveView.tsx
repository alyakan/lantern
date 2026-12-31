import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Widget } from "../../shared/protocol/generated/Widget";
import type { ChatItem } from "../store";
import { liveViewStyle } from "../lib/liveViewStyle";
import { overView, reloadView, showView, useLiveView } from "../lib/liveViews";
import { replySegments } from "../lib/replyParts";
import { useSlot } from "../lib/slot";
import { useThemeVersion } from "../lib/theme";
import { MdStream } from "./Md";

/** A reply's words, with its live views where they stand in it. `viewsOnly`: the views alone (the words are shown elsewhere). */
export function ReplyViews({ row, streaming, viewsOnly = false }: { row: Extract<ChatItem, { type: "assistant" }>; streaming: boolean; viewsOnly?: boolean }) {
  const slot = useSlot();
  const segments = replySegments(row.text, row.parts, streaming);
  if (!segments) return viewsOnly ? null : <MdStream>{row.text}</MdStream>;
  return (
    <>
      {segments.map((part, n) =>
        part.widget ? (
          // A block's id is only the chat's own.
          <LiveView key={n} id={`${slot}/${row.id}#${n}`} widget={part.widget} words={part.text} />
        ) : viewsOnly || !part.text.trim() ? null : (
          <MdStream key={n}>{part.text}</MdStream>
        ),
      )}
    </>
  );
}

/** How long a view is waited for before it is said. */
const LATE_MS = 500;
/** How long the pane has to have kept its width before a view is drawn at it. */
const WIDTH_MS = 200;

/**
 * The frame Lantern draws round a view: what it is, and its picture, or why there is none. The view itself is never in this
 * page (see lib/liveViews.ts). The phone's is WidgetCard.swift.
 */
export function LiveView({ id, widget, words }: { id: string; widget: Widget; words: string }) {
  const view = useLiveView(id);
  const theme = useThemeVersion();
  const style = useMemo(() => liveViewStyle(), [theme]);
  const stage = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  const [late, setLate] = useState(false);
  const [copied, setCopied] = useState(false);
  const inWords = view.status === "words" || (view.status === "stopped" && !!words);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, WIDTH_MS);
    });
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [inWords]);
  // A long chat opened at its end doesn't draw every view it ever had.
  useEffect(() => {
    const el = stage.current;
    if (near || !el) return;
    const seen = new IntersectionObserver((all) => all.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "600px 0px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, [near]);
  useEffect(() => {
    if (near && widget.done && width >= 40) showView(id, { source: widget.source, style, width });
  }, [id, near, widget.done, widget.source, style, width]);

  const coming = !view.picture && !inWords && view.status !== "stopped";
  useEffect(() => {
    if (!coming) return setLate(false);
    const timer = setTimeout(() => setLate(true), LATE_MS);
    return () => clearTimeout(timer);
  }, [coming]);

  // Nothing is drawn that couldn't be sealed: its words say it.
  if (view.status === "words") return <MdStream>{words}</MdStream>;
  const title = widget.title.trim();
  const { picture } = view;
  const copy = () =>
    navigator.clipboard?.writeText(widget.source).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  return (
    <figure className="live-view" aria-label={title ? `Live view: ${title}` : "Live view"}>
      {/* Lantern's word comes first and is never the view's to leave out: with the rail down its side, a view can't pass for
          one of Lantern's own cards. */}
      <figcaption className="live-view-head">
        <WindowIcon />
        <span className="live-view-title">
          <b>Live view</b>
          {title && ` · ${title}`}
        </span>
        <span className="live-view-actions">
          <button type="button" className="msg-action" title="Copy the view's HTML" onClick={copy} disabled={!widget.done}>
            {copied ? "Copied" : "Copy source"}
          </button>
          <button type="button" className="msg-action" title="Draw it again from the start" onClick={() => reloadView(id)} disabled={!widget.done}>
            Reload
          </button>
        </span>
      </figcaption>
      {!inWords && (
        <div
          ref={stage}
          className="live-view-stage"
          aria-busy={coming}
          onMouseEnter={(e) => overView(id, e.currentTarget, e.clientX, e.clientY)}
        >
          {picture ? (
            <img src={picture.url} width={picture.width} height={picture.height} alt={words || title || "Picture of the view"} draggable={false} />
          ) : (
            <span className="live-view-wait" role="status">
              {view.status === "stopped" ? "" : late ? "Drawing…" : ""}
            </span>
          )}
        </div>
      )}
      {view.failed && words && (
        <div className="live-view-words">
          <p className="live-view-note">Its controls don't work. In words:</p>
          <MdStream>{words}</MdStream>
        </div>
      )}
      {view.status === "stopped" && (
        <div className="live-view-words">
          <p className="live-view-note">This view stopped.{words && " In words:"}</p>
          {words && <MdStream>{words}</MdStream>}
        </div>
      )}
    </figure>
  );
}

function WindowIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
      <path d="M1.7 6h12.6" />
    </svg>
  );
}
