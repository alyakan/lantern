import { autoPausedLine } from "../lib/autoTurns";

/**
 * Over the chat's box while it is paused after its cap of automatic turns (lib/autoTurns.ts): what happened, how many of its
 * threads' notes wait, and Continue, which sends them. Writing to the chat does the same.
 */
export function AutoPausedBar({ waiting, onContinue }: { waiting: number; onContinue: () => void }) {
  return (
    <div className="todo-done-bar" role="status">
      <span className="todo-done-bar-text">{autoPausedLine(waiting)}</span>
      <button className="primary" onClick={onContinue}>
        Continue
      </button>
    </div>
  );
}
