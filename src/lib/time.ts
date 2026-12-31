const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** How long something has run: "12s", "3m", "1h 5m". */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  const m = Math.floor((s % 3600) / 60);
  return `${Math.floor(s / 3600)}h${m ? ` ${m}m` : ""}`;
}

/** How long ago in one unit, for a list's edge: "now", "6m", "3h", "2d", then "Dec 3". */
export function shortAgo(ms: number, now = Date.now()): string {
  const d = now - ms;
  if (d < MIN) return "now";
  if (d < HOUR) return `${Math.floor(d / MIN)}m`;
  if (d < DAY) return `${Math.floor(d / HOUR)}h`;
  if (d < 7 * DAY) return `${Math.floor(d / DAY)}d`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A time by the clock, as this Mac writes it (12 or 24 hours). */
export const clockTime = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** How many midnights ago that was, by the calendar. */
function daysAgo(at: Date, now: number): number {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((day(new Date(now)) - day(at)) / DAY);
}

/** When a message was sent: "14:02" today, "Yesterday 14:02", then "Sep 28, 14:02". */
export function messageTime(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const clock = clockTime(ms);
  const days = daysAgo(at, now);
  if (days === 0) return clock;
  if (days === 1) return `Yesterday ${clock}`;
  const date = at.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(at.getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });
  return `${date}, ${clock}`;
}

/** The day a time break names: "Today", "Yesterday", then "Mon, Sep 28" (and the year, for another year's). */
export function breakDay(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const days = daysAgo(at, now);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(at.getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });
}

/** The day over a list's rows, written out: "Today", "Yesterday", then "Tuesday 29 Dec" (and the year, for another year's). */
export function dayHeading(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const days = daysAgo(at, now);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const part = (options: Intl.DateTimeFormatOptions) => at.toLocaleDateString(undefined, options);
  const year = at.getFullYear() !== new Date(now).getFullYear() ? ` ${at.getFullYear()}` : "";
  return `${part({ weekday: "long" })} ${at.getDate()} ${part({ month: "short" })}${year}`;
}

/** Compact "how long ago" for session lists: just now, 5m ago, 3h ago, yesterday, 4d ago, then a short date. */
export function relativeTime(ms: number, now = Date.now()): string {
  const d = now - ms;
  if (d < MIN) return "just now";
  if (d < HOUR) return `${Math.floor(d / MIN)}m ago`;
  if (d < DAY) return `${Math.floor(d / HOUR)}h ago`;
  if (d < 2 * DAY) return "yesterday";
  if (d < 7 * DAY) return `${Math.floor(d / DAY)}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
