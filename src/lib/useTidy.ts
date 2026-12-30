import { useState } from "react";
import type { MergeProposal } from "../store";
import type { CloseAgreed } from "../types";
import { useNodeActions } from "./canvasContext";
import { lostText } from "./orchestraView";

const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "That didn't work.");

type Step =
  | { step: "idle" | "checking" | "closing" | "done" | "gone" }
  /** Asked about first: it is at work, or has work that would go with it. `agreed`: that work, as the question says it. */
  | { step: "asking"; working: boolean; lost: string | null; agreed: CloseAgreed }
  | { step: "failed"; why: string };

/**
 * "Tidy up" on a merged branch: closes the thread the merge was for, with its worktree and branch. The thread is looked for when the
 * user presses, by its lasting id and the branch, and again as it is closed: never by its short id, which another thread may have by
 * now. When it is gone there is nothing to tidy, and the card says so (`gone`).
 */
export function useTidy(proposal: MergeProposal) {
  const actions = useNodeActions();
  const [tidy, setTidy] = useState<Step>({ step: "idle" });
  const failed = (e: unknown) => setTidy({ step: "failed", why: errText(e) });
  const close = (agreed?: CloseAgreed) => {
    setTidy({ step: "closing" });
    actions.tidy(proposal, agreed).then((found) => setTidy({ step: found ? "done" : "gone" }), failed);
  };
  const tidyUp = () => {
    setTidy({ step: "checking" });
    actions.tidyCheck(proposal).then((found) => {
      if (!found) return setTidy({ step: "gone" });
      const lost = lostText(found);
      // Nothing to lose closes at once; work that is still there (or a thread still at it) is asked about first.
      if (lost || found.working) setTidy({ step: "asking", working: found.working, lost, agreed: { uncommitted: found.uncommitted, unmerged_commits: found.unmerged_commits } });
      else close();
    }, failed);
  };
  return {
    tidy,
    tidyUp,
    close,
    keep: () => setTidy({ step: "idle" }),
    busy: tidy.step === "checking" || tidy.step === "closing",
    tidied: !!proposal.tidied || tidy.step === "done",
    // A merge from before threads had a lasting id can't say which thread it was, so it offers nothing.
    gone: !proposal.thread || tidy.step === "gone",
  };
}
