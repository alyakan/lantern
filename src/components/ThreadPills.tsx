import type { ThreadsView } from "../lib/threads";

/**
 * One pill per open thread, in a row that scrolls over the message box: a dot for how it stands (working, parked on a job,
 * needs you, ready or done), what it is doing now, and a thin bar for how far its own checklist has got. A thread with no
 * checklist has no bar. A pill opens its thread.
 */
export function ThreadPills({ view, onOpen }: { view: ThreadsView; onOpen: (slot: string) => void }) {
  const rows = view.groups.filter((g) => g.key !== "resolved").flatMap((g) => g.rows);
  if (!rows.length) return null;
  return (
    <ul className="tpills" aria-label="Threads">
      {rows.map((r) => (
        <li key={r.slot}>
          <button type="button" className={`tpill ${r.dot}`} onClick={() => onOpen(r.slot)} aria-label={`${r.name}: ${r.pill}`}>
            <span className="tpill-top">
              <span className={`tpill-dot ${r.dot}`} aria-hidden />
              <span className="tpill-name">{r.name}</span>
            </span>
            <span className="tpill-step">{r.pill}</span>
            {r.progress && (
              <span className="tpill-bar" role="progressbar" aria-label={`${r.progress.done} of ${r.progress.total} steps done`} aria-valuemin={0} aria-valuemax={r.progress.total} aria-valuenow={r.progress.done}>
                <b style={{ width: `${Math.round((r.progress.done / r.progress.total) * 100)}%` }} />
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
