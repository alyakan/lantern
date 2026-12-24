// A two-finger swipe on a trackpad reaches the page as a run of wheel events, and goes on as momentum for up to a second or
// more after the fingers lift. One swipe is one step.

/** A pause this long ends a swipe and its momentum. */
const QUIET_MS = 150;
/** Sideways travel that counts as a swipe. */
const TRAVEL = 40;

/** Reads wheel events as they come (`now` in ms): 1 or -1 on the one that makes a swipe (next or previous), else 0. */
export function swipeReader() {
  let at = -Infinity;
  let sum = 0;
  // The way the swipe under way went (0: none has), and how it is dying away.
  let went = 0;
  let peak = 0;
  let last = 0;
  let faded = false;
  return (dx: number, dy: number, now: number): -1 | 0 | 1 => {
    if (now - at > QUIET_MS) sum = went = 0;
    at = now;
    const size = Math.abs(dx);
    if (went) {
      // Momentum only dies away: a fresh push shows as a rise after that, or as going the other way.
      const again = size > 10 && ((faded && size > last * 2) || Math.sign(dx) !== went);
      if (!again) {
        peak = Math.max(peak, size);
        faded ||= size < peak / 3;
        last = size;
        return 0;
      }
      went = sum = 0;
    }
    // Up and down is no swipe.
    if (Math.abs(dy) >= size) {
      sum = 0;
      return 0;
    }
    sum += dx;
    if (Math.abs(sum) < TRAVEL) return 0;
    const way = sum > 0 ? 1 : -1;
    went = way;
    peak = last = size;
    faded = false;
    sum = 0;
    return way;
  };
}
