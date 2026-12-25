/**
 * Which tabs (by index) don't fit in `room` px and go away into the ⋯ menu: whole ones from the end, never a cut one. The
 * picked tab always stays. While it is among the ones that fit anyway, picking it changes nothing, so no tab moves. `brought`
 * is the last tab that was picked while away: it keeps its place until another one that is away is picked.
 */
export function fitTabs(widths: number[], selected: number, room: number, gap: number, brought = -1): number[] {
  // Not laid out yet (or a test with no layout): everything shows.
  if (room <= 0 || widths.some((w) => w <= 0)) return [];
  const fit = (first: number[], taken: number) => {
    const kept = new Set(first);
    let used = taken;
    for (let i = 0; i < widths.length; i++) {
      if (kept.has(i)) continue;
      const next = used + widths[i] + (used > 0 ? gap : 0);
      if (next > room) break;
      used = next;
      kept.add(i);
    }
    return kept;
  };
  let kept = brought >= 0 && brought < widths.length ? fit([brought], widths[brought]) : fit([], 0);
  if (selected >= 0 && !kept.has(selected)) kept = fit([selected], widths[selected]);
  return widths.map((_, i) => i).filter((i) => !kept.has(i));
}
