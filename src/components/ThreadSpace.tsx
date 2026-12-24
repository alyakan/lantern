import { useState } from "react";
import { useNodeActions } from "../lib/canvasContext";
import { spaceText } from "../lib/threadSpace";
import { bytesText } from "../lib/story";
import type { ThreadRow } from "../lib/threads";
import type { ThreadSpace as Space } from "../types";

/**
 * What a sleeping thread's worktree takes on the disk, in one quiet line on its row: the build files cleared as it slept, and
 * once its branch is merged, that the worktree can go too. Nothing is removed until the user confirms it here.
 */
export function ThreadSpace({ row }: { row: ThreadRow }) {
  const [asking, setAsking] = useState(false);
  // Kept here: a worktree that couldn't be removed may not be offered any more.
  const [problem, setProblem] = useState<string | null>(null);
  const offer = row.space?.offer ?? null;
  const said = row.space ? spaceText(row.space) : "";
  return (
    <>
      {said && (
        <div className="thread-account">
          <span>{said}</span>
          {offer && !asking && (
            <button type="button" aria-label={`Remove ${row.name}'s worktree…`} onClick={() => (setProblem(null), setAsking(true))}>
              Remove…
            </button>
          )}
        </div>
      )}
      {row.space?.aside && <p className="tp-problem">Its worktree couldn't be put back in its place. It is whole, in {row.space.aside}.</p>}
      {offer && asking && <Confirm row={row} offer={offer} onClose={() => setAsking(false)} onProblem={setProblem} />}
      {problem && row.status === "idle" && (
        <p className="tp-problem" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

function Confirm({ row, offer, onClose, onProblem }: { row: ThreadRow; offer: NonNullable<Space["offer"]>; onClose(): void; onProblem(why: string): void }) {
  const actions = useNodeActions();
  const [removing, setRemoving] = useState(false);
  // As it was when this was opened: a name that comes later wasn't read, and the backend refuses over it.
  const [named] = useState(offer.ignored);
  const remove = () => {
    setRemoving(true);
    // Done, the thread goes from the list, and this with it.
    actions.removeMergedWorktree(row.slot, named).catch((e) => {
      onProblem(String(e));
      onClose();
    });
  };
  return (
    <div className="tp-confirm" role="alertdialog" aria-label={`Remove ${row.name}'s worktree?`}>
      <span className="tp-confirm-text">
        This frees {bytesText(offer.bytes)} and closes the thread. {row.branch ? `Its branch ${row.branch} stays.` : "Its branch stays."}
        {named.length > 0 && " These aren't in git and are deleted with it:"}
      </span>
      {/* All of them: what isn't named isn't agreed to, and the backend offers nothing when there are too many to read. */}
      {named.length > 0 && (
        <ul className="tp-confirm-files">
          {named.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      )}
      <div className="tp-actions">
        <button type="button" className="tp-quiet" autoFocus disabled={removing} onClick={onClose}>
          Keep it
        </button>
        <button type="button" className="tp-primary" disabled={removing} onClick={remove}>
          {removing ? "Removing…" : "Remove worktree"}
        </button>
      </div>
    </div>
  );
}
