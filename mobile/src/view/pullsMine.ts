/**
 * The PanePulls board puts the chat's own pull request first, in a card of its own ("This chat's branch"), and gives each other one
 * its place in its stack ("2/3"). The Mac's list doesn't say which chat a pull request is from; Your work does (an item's chat is
 * the one open on its branch), so the two are matched here by the pull request's number.
 */
import type { RemotePullRow } from "../protocol/generated/RemotePullRow";
import type { RemotePullSection } from "../protocol/generated/RemotePullSection";
import type { RemoteWork } from "../protocol/generated/RemoteWork";
import type { RemoteWorkStack } from "../protocol/generated/RemoteWorkStack";

/** A row's pull request number, from its meta ("#531") or its GitHub page; null for a stack's row or one that names none. */
export function pullNumber(r: RemotePullRow): number | null {
  if (r.rungs.length > 0) return null;
  for (const m of r.meta) {
    const hit = /^#(\d+)$/.exec(m.trim());
    if (hit) return Number(hit[1]);
  }
  const fromUrl = r.url ? /\/pull\/(\d+)(?:[/?#]|$)/.exec(r.url) : null;
  return fromUrl ? Number(fromUrl[1]) : null;
}

/** Where pull request `n` sits in its stack, when Your work knows it is in one. */
export function stackPlace(work: RemoteWork | null, n: number | null): RemoteWorkStack | null {
  if (!work || n === null) return null;
  return work.items.find((i) => i.number === n && i.stack)?.stack ?? null;
}

/** The pull request of the chat in `slot` (by Your work), found in the list: its row, its branch and its stack. */
export function thisChatsPull(sections: RemotePullSection[], work: RemoteWork | null, slot: string): { row: RemotePullRow; branch: string | null; stack: RemoteWorkStack | null } | null {
  const item = work?.items.find((i) => i.chat?.slot === slot && i.number !== null);
  if (!item) return null;
  for (const s of sections)
    for (const r of s.rows)
      if (pullNumber(r) === item.number) return { row: r, branch: item.branch, stack: item.stack };
  return null;
}

/** The list without the chat's own pull request (shown in its card), and without a section that is left empty by it. */
export function withoutRow(sections: RemotePullSection[], key: string | null): RemotePullSection[] {
  if (key === null) return sections;
  return sections.map((s) => ({ ...s, rows: s.rows.filter((r) => r.key !== key) })).filter((s) => s.rows.length > 0);
}
