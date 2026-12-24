import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { fitTabs } from "./fitTabs";

const px = (value: string) => parseFloat(value) || 0;

/**
 * Measures the side panel's tab row and says which tabs (their ids, from `data-tab`) don't fit beside the ⋯ button. Each tab
 * keeps its own width while away (it is taken out of the flow, not out of the page), so it can be measured again.
 */
export function useTabOverflow(row: RefObject<HTMLElement | null>, selected: string | null): Set<string> {
  const [away, setAway] = useState("");
  // The last tab picked while it was away: it stays in the row when another is picked.
  const brought = useRef<string | null>(null);
  const measure = useRef(() => {});
  measure.current = () => {
    const bar = row.current;
    const track = bar?.querySelector<HTMLElement>('[role="tablist"]');
    if (!bar || !track) return;
    const tabs = [...track.querySelectorAll<HTMLElement>('[role="tab"]')];
    const pad = getComputedStyle(bar);
    const chrome = getComputedStyle(track);
    const more = bar.lastElementChild === track ? 0 : (bar.lastElementChild as HTMLElement).offsetWidth + px(pad.columnGap);
    const room = bar.clientWidth - px(pad.paddingLeft) - px(pad.paddingRight) - more - px(chrome.paddingLeft) - px(chrome.paddingRight) - px(chrome.borderLeftWidth) - px(chrome.borderRightWidth);
    const at = (id: string | null) => tabs.findIndex((t) => t.dataset.tab === id);
    const fit = (picked: number) => fitTabs(tabs.map((t) => t.offsetWidth), picked, room, px(chrome.columnGap), at(brought.current));
    if (fit(-1).includes(at(selected))) brought.current = selected;
    const gone = fit(at(selected));
    setAway(gone.map((i) => tabs[i].dataset.tab).join(" "));
  };
  // After every render (a count or a tab added), and when the panel or a tab changes size (a drag, the text size setting).
  useLayoutEffect(() => measure.current());
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !row.current) return;
    const watch = new ResizeObserver(() => measure.current());
    watch.observe(row.current);
    for (const tab of row.current.querySelectorAll('[role="tab"]')) watch.observe(tab);
    return () => watch.disconnect();
  });
  return new Set(away ? away.split(" ") : []);
}
