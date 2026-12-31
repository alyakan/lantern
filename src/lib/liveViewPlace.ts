/** Fewer than the app keeps (live_view::MOST_KEPT), so one being drawn is never let go to make room for another. */
export const MAX_DRAWING = 3;

/** Where a view stands in the page, and the part of it that shows (live_view::Place). */
export interface ViewPlace {
  x: number;
  y: number;
  width: number;
  height: number;
  from: number;
  to: number;
}

/** How far apart the lines are that are looked at. */
const STEP = 8;

/**
 * The part of a view that can be seen, from its own top, as one stretch around the pointer: the message box, the pinned
 * prompt, a menu or a dialog may cover the rest. Null when it is covered where the pointer is. What stands over the window's
 * page covers anything in it, so the view goes only where the page shows its picture all the way across.
 */
export function spanAt(stage: Element, box: { left: number; top: number; width: number; height: number }, pointer: { y: number }): { from: number; to: number } | null {
  const across = [2, box.width * 0.25, box.width / 2, box.width * 0.75, box.width - 2].map((x) => box.left + x);
  const clear = (y: number) =>
    y >= 0 &&
    y < window.innerHeight &&
    across.every((x) => {
      const top = document.elementFromPoint(x, y);
      return !!top && stage.contains(top);
    });
  const start = Math.min(Math.max(pointer.y - box.top, 1), box.height - 1);
  if (!clear(box.top + start)) return null;
  // Out from the pointer to the last line that is clear, then to the very pixel.
  const reach = (way: 1 | -1, end: number) => {
    let good = start;
    while (good !== end) {
      const next = way > 0 ? Math.min(good + STEP, end) : Math.max(good - STEP, end);
      if (!clear(box.top + next)) {
        for (let one = good + way; one !== next; one += way) {
          if (!clear(box.top + one)) break;
          good = one;
        }
        return good;
      }
      good = next;
    }
    return good;
  };
  const top = reach(-1, 0.5);
  const bottom = reach(1, box.height - 0.5);
  return { from: top <= 1 ? 0 : Math.ceil(top), to: bottom >= box.height - 1 ? box.height : Math.floor(bottom) };
}
