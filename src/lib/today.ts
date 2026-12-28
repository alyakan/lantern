import { useSyncExternalStore } from "react";

/** The day it is, as words that change when the calendar's day does. */
const today = () => new Date().toDateString();

const watching = new Set<() => void>();
let told = "";
let timer: ReturnType<typeof setTimeout> | undefined;

/** Tells the rows when the day has changed, and waits for the next midnight. */
function look() {
  const day = today();
  if (day !== told) {
    told = day;
    for (const tell of watching) tell();
  }
  wait();
}

function wait() {
  clearTimeout(timer);
  const now = new Date();
  // By the calendar, not 24 hours on: a day the clocks change is not that long.
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  timer = setTimeout(look, midnight - now.getTime() + 1000);
}

function watch(tell: () => void) {
  watching.add(tell);
  if (watching.size === 1) {
    told = today();
    wait();
    // A Mac that slept past midnight fires the timer late: looking at the window again checks at once.
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
  }
  return () => {
    watching.delete(tell);
    if (watching.size > 0) return;
    clearTimeout(timer);
    window.removeEventListener("focus", look);
    document.removeEventListener("visibilitychange", look);
  };
}

/**
 * Draws the caller again when the day changes, so a time it says ("14:02") names its day once that is yesterday. One timer
 * for all of them, however many rows there are.
 */
export function useToday(): string {
  return useSyncExternalStore(watch, today);
}
