/** The plan's five-hour window, in seconds. */
export const SESSION_SECS = 5 * 3600;

/** Where an even pace would have a window of `windowSecs` ending at `resetsAt` by `now` (0 to 1), or null when the reset isn't known. */
export function evenPace(resetsAt: number | null, windowSecs: number, now = Date.now()): number | null {
  if (resetsAt === null) return null;
  const gone = now / 1000 - (resetsAt - windowSecs);
  return Math.min(1, Math.max(0, gone / windowSecs));
}
