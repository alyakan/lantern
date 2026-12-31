import { useCallback, useSyncExternalStore } from "react";
import { api, type LiveViewEvent } from "../api";
import { MAX_DRAWING, spanAt } from "./liveViewPlace";

/**
 * The live views of the window's replies. A view is a page Claude wrote, so none of it is ever in this page: the app draws it
 * in a sealed web view of its own (src-tauri/src/live_view) and hands over a picture, which is all the chat holds. While the
 * pointer is on the picture the web view itself is put over it, to be used; as soon as the chat moves, or something of
 * Lantern's comes over it, it is taken away again and the picture stands, as it was left.
 */

export interface ViewPicture {
  url: string;
  width: number;
  height: number;
}

/** What is drawn: anything here that changes draws it afresh. */
export interface ViewAsk {
  source: string;
  style: string;
  width: number;
}

export interface ViewState {
  picture?: ViewPicture;
  /** `waiting`: not asked for yet, or in line. `words`: it can't be drawn here at all, so its words are shown. */
  status: "waiting" | "drawing" | "drawn" | "stopped" | "words";
  /** Its script threw. */
  failed?: boolean;
}

interface Entry {
  id: string;
  state: ViewState;
  ask?: ViewAsk;
  /** Which drawing this is: what an older one still says is not heard. */
  nth: number;
  cards: number;
  heard: Set<() => void>;
  /** Lets its web view go a while after the last card of it went. */
  letGo?: ReturnType<typeof setTimeout>;
}

const WAITING: ViewState = { status: "waiting" };
/** How long the web view of a chat that isn't shown is kept, as it was left. */
const KEPT_MS = 60_000;
/** The most views remembered; past it the pictures of those not shown go. */
const REMEMBERED = 60;

const entries = new Map<string, Entry>();
let line: Entry[] = [];
const drawing = new Map<Entry, number>();

function entryOf(id: string): Entry {
  let entry = entries.get(id);
  if (!entry) {
    entry = { id, state: WAITING, nth: 0, cards: 0, heard: new Set() };
    entries.set(id, entry);
    if (entries.size > REMEMBERED) for (const old of entries.values()) if (old.cards === 0 && old !== entry && !drawing.has(old)) return (forget(old), entry);
  }
  return entry;
}

function forget(entry: Entry) {
  clearTimeout(entry.letGo);
  entry.nth++;
  line = line.filter((e) => e !== entry);
  drawing.delete(entry);
  entries.delete(entry.id);
  void api.liveViewDrop(entry.id).catch(() => {});
}

function set(entry: Entry, state: ViewState) {
  entry.state = state;
  entry.heard.forEach((h) => h());
}

function next() {
  while (drawing.size < MAX_DRAWING) {
    const entry = line.shift();
    if (!entry) return;
    draw(entry);
  }
}

function draw(entry: Entry) {
  const nth = ++entry.nth;
  const { source, style, width } = entry.ask!;
  drawing.set(entry, nth);
  // Its picture stays while it is drawn again (another theme, another width): it never blinks away.
  set(entry, { ...entry.state, status: "drawing", failed: false });
  const finish = () => {
    if (drawing.get(entry) === nth) drawing.delete(entry);
    next();
  };
  const hear = (event: LiveViewEvent) => {
    if (entry.nth !== nth) return finish();
    switch (event.kind) {
      case "picture":
        // Only ever drawn as an <img>: nothing in it can run or load.
        set(entry, { ...entry.state, status: "drawn", picture: { url: `data:image/png;base64,${event.png}`, width: event.width, height: event.height } });
        finish();
        if (hovered === entry) settle();
        return;
      case "failed":
        return set(entry, { ...entry.state, failed: true });
      case "stopped":
        set(entry, { status: "stopped" });
        return finish();
      case "unsealed":
        set(entry, { status: "words" });
        return finish();
      case "gone":
        // Let go to make room before it had drawn: in line again. Otherwise its picture still stands.
        if (entry.state.status === "drawing") line.push(entry);
        if (placed === entry) placed = null;
        return finish();
    }
  };
  api.liveViewDraw(entry.id, source, style, width, hear).catch(() => {
    if (entry.nth === nth) set(entry, { status: "words" });
    finish();
  });
}

function askFor(entry: Entry) {
  if (!line.includes(entry)) line.push(entry);
  next();
}

/** A card near what can be seen shows `id` as `ask` says. Nothing is done when that is what it shows already. */
export function showView(id: string, ask: ViewAsk): void {
  const entry = entryOf(id);
  const was = entry.ask;
  if (was && was.source === ask.source && was.style === ask.style && was.width === ask.width) return;
  entry.ask = ask;
  if (entry.state.status === "words") return;
  if (hovered === entry) takeAway();
  askFor(entry);
}

/** Draws it again from the start. */
export function reloadView(id: string): void {
  const entry = entries.get(id);
  if (!entry?.ask) return;
  takeAway();
  askFor(entry);
}

export function useLiveView(id: string): ViewState {
  // One function while the id is the same: a new one each render would leave the view, and come back to it, for every picture.
  const hear = useCallback(
    (heard: () => void) => {
      const entry = entryOf(id);
      clearTimeout(entry.letGo);
      entry.cards++;
      entry.heard.add(heard);
      return () => {
        entry.cards--;
        entry.heard.delete(heard);
        if (entry.cards > 0) return;
        if (hovered === entry) leave();
        entry.letGo = setTimeout(() => void api.liveViewDrop(id).catch(() => {}), KEPT_MS);
      };
    },
    [id],
  );
  return useSyncExternalStore(hear, () => entries.get(id)?.state ?? WAITING);
}

// ---- Over its picture ---------------------------------------------------------------------------------------------------

/** The view the pointer is on, and the element its picture stands in. */
let hovered: Entry | null = null;
let stage: HTMLElement | null = null;
let pointer = { x: 0, y: 0 };
/** The one whose web view stands over its picture now, or is on its way there. */
let placed: Entry | null = null;
let at = "";
let look: ReturnType<typeof setInterval> | undefined;
let still: ReturnType<typeof setTimeout> | undefined;

/** How often what is over a view is looked for: a menu, a dialog or a card of Lantern's must not stand under it. */
const LOOK_MS = 120;
/** How long the chat has to have stood still. */
const STILL_MS = 140;

function takeAway() {
  clearInterval(look);
  look = undefined;
  at = "";
  if (!placed) return;
  const { id } = placed;
  placed = null;
  void api.liveViewAway(id).catch(() => {});
}

function leave() {
  clearTimeout(still);
  still = undefined;
  takeAway();
  hovered = stage = null;
  for (const [type, hear] of HEARD) window.removeEventListener(type, hear, true);
}

/** Puts the view over its picture where nothing of Lantern's covers it, or takes it away when it is covered at the pointer. */
function settle() {
  const entry = hovered;
  if (!entry || !stage || entry.state.status !== "drawn") return;
  const box = stage.getBoundingClientRect();
  const span = stage.isConnected && document.visibilityState !== "hidden" ? spanAt(stage, box, pointer) : null;
  if (!span) return takeAway();
  const place = { x: box.x, y: box.y, width: box.width, height: box.height, ...span };
  look ??= setInterval(settle, LOOK_MS);
  const now = JSON.stringify(place);
  if (placed === entry && now === at) return;
  placed = entry;
  at = now;
  api.liveViewPlace(entry.id, place).then(
    (there) => {
      if (there) {
        // Left while it was on its way: it would stand there with nobody on it.
        if (placed !== entry) void api.liveViewAway(entry.id).catch(() => {});
        return;
      }
      if (placed === entry) takeAway();
      // Its web view was let go: drawn again, and put over once its picture comes.
      if (hovered === entry) askFor(entry);
    },
    () => placed === entry && takeAway(),
  );
}

function moved() {
  takeAway();
  clearTimeout(still);
  still = setTimeout(() => {
    still = undefined;
    settle();
  }, STILL_MS);
}

const HEARD: [string, (e: Event) => void][] = [
  [
    "mousemove",
    (e) => {
      const { clientX: x, clientY: y } = e as MouseEvent;
      const box = stage?.getBoundingClientRect();
      if (!box || x < box.left || x >= box.right || y < box.top || y >= box.bottom) return leave();
      pointer = { x, y };
      // What covered it has gone, and the chat stands still.
      if (!placed && still === undefined) settle();
    },
  ],
  ["scroll", moved],
  ["resize", moved],
  ["wheel", moved],
  // A shortcut can open something over it: looked for as soon as it is there.
  ["keydown", () => requestAnimationFrame(settle)],
];

/** The pointer came onto a view's picture. */
export function overView(id: string, element: HTMLElement, x: number, y: number): void {
  const entry = entries.get(id);
  if (!entry) return;
  if (hovered !== entry) {
    leave();
    for (const [type, hear] of HEARD) window.addEventListener(type, hear, true);
  }
  hovered = entry;
  stage = element;
  pointer = { x, y };
  settle();
}

/** The window's page has just loaded: what an earlier one of it had drawn is let go. */
export function startLiveViews(): void {
  void api.liveViewDrop(null).catch(() => {});
}

/** For the tests: as a page that has just loaded. */
export function resetLiveViews(): void {
  leave();
  for (const entry of entries.values()) clearTimeout(entry.letGo);
  entries.clear();
  drawing.clear();
  line = [];
  placed = null;
}
