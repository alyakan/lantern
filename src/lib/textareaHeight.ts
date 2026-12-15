/**
 * How tall a growing textarea should be for its text. WebKit gives scrollHeight in whole pixels, rounded down, so a 20.25px
 * line (13.5px at line-height 1.5) measures 20 and three measure 60, not 60.75: set as the height, that leaves the text a
 * fraction taller than its box, which then scrolls by it. Rounded up to whole lines (the composer's textarea has no padding,
 * so its text is a whole number of lines), it fits. Never more than `max`, where the box scrolls on purpose.
 */
export function textareaHeight(scrollHeight: number, lineHeight: number, max: number): number {
  const lines = lineHeight > 0 ? Math.round(scrollHeight / lineHeight) * lineHeight : 0;
  return Math.min(Math.max(scrollHeight, lines), max);
}
