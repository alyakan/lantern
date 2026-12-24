import { spaceText } from "../lib/threadSpace";
import type { ThreadRow } from "../lib/threads";

/** What became of a sleeping thread's worktree, in one quiet line on its row: the build files cleared as it slept. */
export function ThreadSpace({ row }: { row: ThreadRow }) {
  if (!row.space) return null;
  return (
    <div className="thread-account">
      <span>{spaceText(row.space)}</span>
    </div>
  );
}
