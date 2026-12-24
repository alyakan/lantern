/**
 * Where a chat was read to, as a place in it rather than a number of pixels from its top: the turn at the top of the
 * view, which of its rows, and how far down that row. At the same width that is in pixels, so a reply that goes on being
 * written below leaves the reader where they are. The same chat shows at other widths (its card on the canvas, the chat
 * itself, a resized pane), where the words wrap elsewhere: there it is the same fraction of the height.
 */
export interface ChatAnchor {
  /** The turn's id (its section's data-turn). */
  turn: string;
  /** Which of the turn's rows, counted among its children; -1: the turn's top, above its first row. */
  row: number;
  /** How far down the row the view's top is, as a fraction of its height; for the turn's top, pixels. */
  within: number;
  /** The same in pixels, and the row's width they hold at. */
  px?: number;
  width?: number;
  /**
   * What is at the view's top while it is on the page: the row, then each box inside it down to the smallest. What grows
   * above one of these moves it, and what grows below doesn't. A reply streaming in regroups the rows of its turn (what
   * was the reply folds into the work above it when the next step starts), and a turn that ends draws some of it again, so
   * the smallest box still there is the one held on to. Left out where the place is kept for later (see `kept`).
   */
  spots?: Spot[];
}

/** A box at the view's top: how far below its own top that is, in pixels and as a fraction of its height. */
export interface Spot {
  el: HTMLElement;
  px: number;
  part: number;
}

const turnsOf = (scroller: HTMLElement) => Array.from(scroller.children).filter((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.turn);

/** A turn's prompt stays pinned at the top while its reply scrolls, so where it sits says nothing about the place. */
const rowsOf = (turn: HTMLElement) => Array.from(turn.children).filter((el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains("turn-head"));

/** A box that scrolls with the words around it: not one the browser pins or lifts out, nor a piece of a line. */
function inFlow(el: HTMLElement) {
  const style = getComputedStyle(el);
  return style.display !== "inline" && !/^(sticky|absolute|fixed)$/.test(style.position);
}

/** A box with a scroll of its own: what is in it moves without the chat changing. */
const scrolls = (el: HTMLElement) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1;

const spotAt = (el: HTMLElement, rect: DOMRect, y: number): Spot => ({ el, px: y - rect.top, part: rect.height ? (y - rect.top) / rect.height : 0 });

/** The boxes at `y` (in the window), from `row` down to the smallest: in each, the first one that ends below it. */
function spotsAt(row: HTMLElement, y: number): Spot[] {
  const spots: Spot[] = [];
  let el: HTMLElement | undefined = row;
  while (el) {
    spots.push(spotAt(el, el.getBoundingClientRect(), y));
    el = scrolls(el) ? undefined : Array.from(el.children).find((c): c is HTMLElement => c instanceof HTMLElement && c.getBoundingClientRect().bottom > y && inFlow(c));
  }
  return spots;
}

/** The place at the top of `scroller`'s view, or null when it shows no turn. */
export function anchorOf(scroller: HTMLElement): ChatAnchor | null {
  const top = scroller.getBoundingClientRect().top;
  const turn = turnsOf(scroller).find((t) => t.getBoundingClientRect().bottom > top);
  if (!turn?.dataset.turn) return null;
  const rows = rowsOf(turn);
  const row = rows.find((r) => r.getBoundingClientRect().bottom > top);
  const rect = row?.getBoundingClientRect();
  if (!row || !rect || rect.top > top || rect.height === 0) {
    const place = { turn: turn.dataset.turn, row: -1, within: Math.max(0, top - turn.getBoundingClientRect().top) };
    // Between two rows: the one below is held on to, so what grows above it still counts.
    return row && rect?.height && row !== rows[0] ? { ...place, width: rect.width, spots: spotsAt(row, top) } : place;
  }
  return { turn: turn.dataset.turn, row: Array.from(turn.children).indexOf(row), within: (top - rect.top) / rect.height, px: top - rect.top, width: rect.width, spots: spotsAt(row, top) };
}

/** `anchor` as it is kept for coming back: without the page's elements, which are gone by then. */
export const kept = (anchor: ChatAnchor): ChatAnchor => ({ ...anchor, spots: undefined });

/**
 * Scrolls `scroller` so `anchor` is at the top of its view again, and brings `anchor` up to date with the page as it is
 * now. False when the turn isn't there, or isn't drawn (nothing moves).
 */
export function scrollToAnchor(scroller: HTMLElement, anchor: ChatAnchor): boolean {
  const turn = turnsOf(scroller).find((t) => t.dataset.turn === anchor.turn);
  const turnRect = turn?.getBoundingClientRect();
  if (!turn || !turnRect?.height) return false;
  const top = scroller.getBoundingClientRect().top;
  const held = (anchor.spots ?? []).filter((s) => turn.contains(s.el)).map((spot) => ({ spot, rect: spot.el.getBoundingClientRect() })).filter((h) => h.rect.height);
  // Some of what was held on to is gone (drawn again, or folded away): it is taken again from where this lands.
  const lost = held.length < (anchor.spots?.length ?? 0);
  let target: number;
  if (held.length) {
    const { spot, rect } = held[held.length - 1];
    const rewrapped = held[0].rect.width !== anchor.width;
    // In pixels, unless the words wrap elsewhere now or the box got too short (folded).
    target = rect.top + (!rewrapped && spot.px <= rect.height ? spot.px : spot.part * rect.height);
    for (const h of held) Object.assign(h.spot, spotAt(h.spot.el, h.rect, target));
    anchor.width = held[0].rect.width;
    if (anchor.row < 0) anchor.within = target - turnRect.top;
    else if (held[0].spot.el.parentElement === turn) Object.assign(anchor, { row: Array.from(turn.children).indexOf(held[0].spot.el), within: held[0].spot.part, px: held[0].spot.px });
  } else {
    const row = anchor.row >= 0 ? turn.children[anchor.row] : undefined;
    if (row instanceof HTMLElement) {
      const rect = row.getBoundingClientRect();
      const same = anchor.width !== undefined && anchor.width === rect.width && anchor.px !== undefined && anchor.px <= rect.height;
      target = rect.top + (same ? anchor.px! : anchor.within * rect.height);
      // Kept from another width: the fraction finds it once, and from here what is there is held on to.
      if (anchor.width !== undefined && rect.width && anchor.width !== rect.width) Object.assign(anchor, { px: target - rect.top, width: rect.width, spots: spotsAt(row, target) });
    } else target = turnRect.top + anchor.within;
  }
  scroller.scrollTop += target - top;
  // As near as it gets. Left as a fraction of a row that isn't the one read, it would move with every word added to it.
  if (lost) Object.assign(anchor, { spots: undefined, px: undefined, width: undefined }, anchorOf(scroller));
  return true;
}
