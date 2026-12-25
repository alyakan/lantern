import { useChatState, useNodeActions } from "../lib/canvasContext";
import { permissionsOf } from "../lib/workflow";

/** What the switch does, as its tooltip and note say it. */
export const APPROVALS_LINE =
  "The chat may allow ordinary work in a thread's folder: reading any file there (.env too), editing, committing (signed as your Git settings say), builds, tests and the simulator. Builds and tests run the thread's code with this Mac's normal access, and tests may download packages. Anything else stays yours, it never denies, and it works only while this chat is on Auto.";

/** The chat's "Let it answer its threads' approvals" switch, beside the review one: "Answers approvals: On" or "Off". Off until the user turns it on. */
export function ApprovalsSwitch({ main }: { main: string }) {
  const lead = useChatState(main);
  const actions = useNodeActions();
  if (!lead) return null;
  const { review } = lead;
  const on = !!review.answers;
  return (
    <div className="canvas-team">
      <button className="canvas-fit" role="switch" aria-checked={on} title={APPROVALS_LINE} aria-label={`Let it answer its threads' approvals: ${on ? "On" : "Off"}`} onClick={() => actions.setReview(main, { ...review, answers: !on })}>
        <span className="setting-label">Let it answer its threads' approvals</span>
        <span className="setting-sep">: </span>
        <span className="setting-value">{on ? "On" : "Off"}</span>
      </button>
      {on && permissionsOf(lead) !== "auto" && <span className="team-line">Works only while this chat's Permissions are Auto.</span>}
    </div>
  );
}
