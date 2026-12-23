import { useState } from "react";
import { useChatState, useNodeActions } from "../lib/canvasContext";
import { usePopover } from "../lib/usePopover";

/** What the setting does, as its row and the button's tooltip say it. */
export const REVIEW_LINE = "Before it proposes a merge, the chat has a short-lived subagent review the thread's branch and passes on what it finds. No extra threads start.";

/** The chat's "Review a thread's work before merging" setting, beside the threads list: "Review: On" or "Review: Off". */
export function ReviewMenu({ main }: { main: string }) {
  const [open, setOpen] = useState(false);
  const lead = useChatState(main);
  const actions = useNodeActions();
  const { box, button, list, id } = usePopover(open, () => setOpen(false));
  if (!lead) return null;
  const { review } = lead;
  return (
    <div className="canvas-team" ref={box}>
      <button ref={button} className="canvas-fit" aria-expanded={open} aria-haspopup="menu" aria-controls={open ? id : undefined} title={REVIEW_LINE} aria-label={`Review before merging: ${review.on ? "On" : "Off"}`} onClick={() => setOpen(!open)}>
        <span className="setting-label">Review before merging</span>
        <span className="setting-sep">: </span>
        <span className="setting-value">{review.on ? "On" : "Off"}</span>
      </button>
      {open && (
        <div id={id} ref={list} className="canvas-team-list subagents-list" role="menu" aria-label="Review before merging">
          <button role="menuitemcheckbox" aria-checked={review.on} className={review.on ? "current" : undefined} onClick={() => actions.setReview(main, { ...review, on: !review.on })}>
            <span className="team-text">
              <span className="team-name">Review a thread's work before merging</span>
              <span className="team-line">{REVIEW_LINE}</span>
            </span>
            <span className="switch-state" aria-hidden>
              {review.on ? "On" : "Off"}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
