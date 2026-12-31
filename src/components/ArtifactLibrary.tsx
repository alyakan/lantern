import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { KINDS, matchesArtifact, titleOf, type Artifact, type ArtifactKind, type ArtifactListing } from "../lib/artifacts";
import { registerFindable } from "../lib/editorFind";
import { usePersistentState } from "../lib/layout";
import { clockTime, dayHeading, relativeTime } from "../lib/time";
import { AgentMenu } from "./AgentMenu";
import { Mini } from "./ArtifactThumb";
import { ChevronIcon, DiagramKindIcon, GridIcon, ListIcon, NoteKindIcon, PageKindIcon, PictureKindIcon, SearchIcon } from "./icons";

/** What the library was left on: kept while an artifact is open or the tab is away, so coming back is to the same place. */
export interface LibraryLook {
  query: string;
  kind: ArtifactKind | null;
  scroll: number;
}
export const FRESH: LibraryLook = { query: "", kind: null, scroll: 0 };

type View = "grid" | "list";
/** Narrower than this the library is a list until one is chosen: a title reads better beside a small picture than under a big one. */
const NARROW = 560;
/** How far outside the view a picture is drawn already, and how long it has to stay near: one flown past is never loaded. */
const NEAR = "300px 0px";
const SETTLED = 90;
const TYPE_MENU = 180;

const ICONS: Record<ArtifactKind, () => React.JSX.Element> = { html: PageKindIcon, svg: PictureKindIcon, mermaid: DiagramKindIcon, markdown: NoteKindIcon };

/**
 * The folder's artifacts, newest first, laid out as the Claude app's library: large cards, or a list by day. A picture is a
 * whole page drawn small, so only those near the view are drawn, and they go again when they leave it.
 */
export function ArtifactLibrary({ folder, listing, theme, look, onLook, back, onOpen }: { folder: string; listing: ArtifactListing; theme: number; look: LibraryLook; onLook: (look: LibraryLook) => void; /** The artifact just come back from: it has the focus. */ back: string | null; onOpen: (name: string) => void }) {
  const [chosen, setView] = usePersistentState<View | null>("artifacts.view", null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const width = useWidth(scroller);
  const view: View = chosen === "grid" || chosen === "list" ? chosen : width && width < NARROW ? "list" : "grid";
  const now = useNow();
  const { query, kind } = look;
  const words = query.trim();
  const kinds = (Object.keys(KINDS) as ArtifactKind[]).filter((k) => listing.items.some((a) => a.kind === k));
  // A type whose last artifact went is no filter any more.
  const type = kind && kinds.includes(kind) ? kind : null;
  const found = listing.items.filter((a) => (!type || a.kind === type) && (!words || matchesArtifact(a, words)));
  // One of them is in the Tab order: the one last on, or the first.
  const [at, setAt] = useState<string | null>(back);
  const stop = found.some((a) => a.name === at) ? at : (found[0]?.name ?? null);
  const change = (next: Partial<LibraryLook>) => {
    if (scroller.current) scroller.current.scrollTop = 0;
    onLook({ ...look, scroll: 0, ...next });
  };

  // Once it is laid out: back where it was, and on the one it was left by.
  const placed = useRef(false);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (width === null || placed.current || !box) return;
    placed.current = true;
    box.scrollTop = look.scroll;
    if (back) items(box).find((el) => el.dataset.name === back)?.focus();
  }, [width]);
  // ⌘F looks here while the library is what the pane shows.
  useEffect(() => {
    let drop = () => {};
    registerFindable({ focus: () => input.current?.focus(), getDomNode: () => input.current, getAction: () => null, onDidDispose: (gone) => (drop = gone) });
    return () => drop();
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const box = scroller.current;
    if (!box || e.metaKey || e.ctrlKey || e.altKey) return;
    const all = items(box);
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const across = view === "list" ? 1 : columns(all);
    const last = all.length - 1;
    if (e.key === "ArrowUp" && i < across) {
      e.preventDefault();
      box.scrollTop = 0;
      input.current?.focus();
      return;
    }
    // Down from over a last row that ends short goes to its end.
    const down = i + across <= last ? i + across : Math.floor(i / across) < Math.floor(last / across) ? last : i;
    const to = { ArrowRight: Math.min(i + 1, last), ArrowLeft: Math.max(i - 1, 0), ArrowDown: down, ArrowUp: i - across, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to].focus();
  };

  const item = (a: Artifact) => (
    <Item
      key={a.name}
      artifact={a}
      folder={folder}
      artifactKey={listing.key}
      theme={theme}
      scroller={scroller}
      meta={view === "list" ? `${KINDS[a.kind].one} · ${clockTime(a.modified)}` : `Updated ${relativeTime(a.modified, now)}`}
      stop={a.name === stop}
      onFocus={setAt}
      onOpen={onOpen}
    />
  );
  return (
    <div className="lib">
      <div className="lib-scroll" ref={scroller} onScroll={(e) => onLook({ ...look, scroll: e.currentTarget.scrollTop })}>
        <div className="lib-page">
          <header className="lib-head">
            <h2 className="lib-name">Artifacts</h2>
            <label className="lib-search">
              <SearchIcon />
              <input
                ref={input}
                type="search"
                aria-label="Search artifacts"
                placeholder="Search"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={query}
                onChange={(e) => change({ query: e.target.value })}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape" && query) {
                    // Escape empties it first, and only then is anyone else's.
                    e.preventDefault();
                    e.stopPropagation();
                    change({ query: "" });
                  } else if (e.key === "ArrowDown" && scroller.current) {
                    e.preventDefault();
                    items(scroller.current)[0]?.focus();
                  } else if (e.key === "Enter" && words && found[0]) {
                    onOpen(found[0].name);
                  }
                }}
              />
              {!query && (
                <span className="lib-keys" aria-hidden="true">
                  <kbd>⌘</kbd>
                  <kbd>F</kbd>
                </span>
              )}
            </label>
          </header>
          <div className="lib-tools">
            {kinds.length > 1 && <TypeFilter kinds={kinds} kind={type} onKind={(k) => change({ kind: k })} />}
            <div className="lib-views" role="group" aria-label="Show as">
              {(["grid", "list"] as const).map((v) => (
                <button key={v} type="button" aria-label={v === "grid" ? "Cards" : "List"} title={v === "grid" ? "Cards" : "List"} aria-pressed={view === v} onClick={() => setView(v)}>
                  {v === "grid" ? <GridIcon /> : <ListIcon />}
                </button>
              ))}
            </div>
          </div>
          <div role="status" className={found.length ? "lib-count" : "lib-none"}>
            {found.length ? (
              (words || type) && `${found.length} of ${listing.items.length} artifacts`
            ) : (
              <>
                <p>{words ? `Nothing here matches “${words}”.` : "Nothing here."}</p>
                <button type="button" className="ghost" onClick={() => (change({ query: "", kind: null }), input.current?.focus())}>
                  Show all artifacts
                </button>
              </>
            )}
          </div>
          {width !== null && found.length > 0 && (
            <div onKeyDown={onKeyDown}>
              {view === "grid" ? (
                <ul className="lib-grid">{found.map(item)}</ul>
              ) : (
                byDay(found, now).map(([day, those]) => (
                  <section key={day} aria-label={day}>
                    <h3 className="lib-day">{day}</h3>
                    <ul className="lib-list">{those.map(item)}</ul>
                  </section>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const items = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(".lib-open")];

/** How many cards are in a row: those as high up as the first. */
function columns(all: HTMLElement[]): number {
  const top = (el: HTMLElement) => el.parentElement!.offsetTop;
  const n = all.findIndex((el) => top(el) !== top(all[0]));
  return n < 0 ? all.length : n;
}

/** Newest first already, so a day's are together. */
function byDay(all: Artifact[], now: number): [string, Artifact[]][] {
  const days: [string, Artifact[]][] = [];
  for (const a of all) {
    const day = dayHeading(a.modified, now);
    if (days[days.length - 1]?.[0] === day) days[days.length - 1][1].push(a);
    else days.push([day, [a]]);
  }
  return days;
}

const Item = memo(function Item({ artifact, folder, artifactKey, theme, scroller, meta, stop, onFocus, onOpen }: { artifact: Artifact; folder: string; artifactKey: string; theme: number; scroller: RefObject<HTMLDivElement | null>; meta: string; stop: boolean; onFocus: (name: string) => void; onOpen: (name: string) => void }) {
  const box = useRef<HTMLLIElement>(null);
  const near = useNear(box, scroller);
  const Icon = ICONS[artifact.kind];
  const title = titleOf(artifact);
  return (
    <li className="lib-item" ref={box}>
      <div className="thumb lib-tile" aria-hidden="true" inert>
        <div className={`lib-sheet ${artifact.kind}`}>
          {near && (
            <Mini
              folder={folder}
              artifactKey={artifactKey}
              artifact={artifact}
              theme={theme}
              lazy={false}
              none={
                <span className={`lib-kind ${artifact.kind}`}>
                  <Icon />
                </span>
              }
            />
          )}
        </div>
      </div>
      <div className="lib-words" aria-hidden="true">
        <span className="lib-title">{title}</span>
        <span className="lib-meta">{meta}</span>
      </div>
      {/* Over the whole of it rather than round it: a page has buttons of its own. */}
      <button type="button" className="lib-open" data-name={artifact.name} aria-label={`${title}, ${meta}`} title={artifact.name} tabIndex={stop ? 0 : -1} onFocus={() => onFocus(artifact.name)} onClick={() => onOpen(artifact.name)} />
    </li>
  );
});

/** Which kinds are shown, as a plain word that opens a menu. */
function TypeFilter({ kinds, kind, onKind }: { kinds: ArtifactKind[]; kind: ArtifactKind | null; onKind: (kind: ArtifactKind | null) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const pick = (k: ArtifactKind | null) => ({ key: k ?? "all", label: k ? KINDS[k].many : "All types", checked: k === kind, run: () => (setAt(null), onKind(k)) });
  return (
    <>
      <button
        type="button"
        className={`lib-type${kind ? " on" : ""}`}
        aria-label={kind ? `Type: ${KINDS[kind].many}` : "Type"}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onPointerDown={at ? (e) => e.stopPropagation() : undefined}
        onClick={(e) => {
          if (at) return setAt(null);
          const box = e.currentTarget.getBoundingClientRect();
          setAt({ x: box.right - TYPE_MENU, y: box.bottom + 4 });
        }}
      >
        {kind ? KINDS[kind].many : "Type"}
        <ChevronIcon />
      </button>
      {at && createPortal(<AgentMenu name="Type" className="tp-menu" fit x={at.x} y={at.y} items={[pick(null), ...kinds.map(pick)]} onDismiss={() => setAt(null)} />, document.body)}
    </>
  );
}

/** Whether it is near enough to the view to be drawn. Always, where the page can't tell. */
function useNear(el: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !el.current) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const watch = new IntersectionObserver(
      (seen) => {
        clearTimeout(wait);
        if (seen[seen.length - 1].isIntersecting) wait = setTimeout(() => setNear(true), SETTLED);
        else setNear(false);
      },
      { root: scroller.current, rootMargin: NEAR },
    );
    watch.observe(el.current);
    return () => {
      clearTimeout(wait);
      watch.disconnect();
    };
  }, [el, scroller]);
  return near;
}

/** The box's width, known before the first paint; the cards' pictures are scaled by --lib-tile, the width of one. */
function useWidth(box: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const tile = el.querySelector<HTMLElement>(".lib-grid .lib-tile");
    if (tile) el.style.setProperty("--lib-tile", String(tile.offsetWidth));
  }, [box]);
  // Every time it is drawn, since the first card may only now be there; the same width changes nothing.
  useLayoutEffect(measure);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !box.current) return;
    const watch = new ResizeObserver(measure);
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [box, measure]);
  return width;
}

/** The time, a minute at a time, for the ages. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}
