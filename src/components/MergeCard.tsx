import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useNodeActions } from "../lib/canvasContext";
import { useTidyMode } from "../lib/tidySetting";
import { useTidy } from "../lib/useTidy";
import { testsHeadline } from "../lib/mergeTests";
import { SlotContext } from "../lib/slot";
import { useMergeTests } from "../lib/useMergeTests";
import { AgentText } from "./AgentText";
import type { MergeProposal } from "../store";
import { MergeTestsBar } from "./MergeTestsBar";

const FullDiff = lazy(() => import("./FullDiff"));

const FILES_SHOWN = 6;
/** A card drawn within this long of arriving is a new one: it rings, and is scrolled to. */
const NEW_MS = 2000;

type Confirming = "failed" | "running" | "unread" | null;

/** What is asked once more before merging, by why it is asked. */
export const MERGE_ASK: Record<NonNullable<Confirming>, string> = {
  failed: "Tests failed: merge anyway?",
  running: "Tests are still running: merge anyway?",
  unread: "The tests' result couldn't be read: merge anyway?",
};

/**
 * Approving a proposal: `approve` merges; `onApprove` first lets tests that passed, never ran, or are out of date (the branch
 * changed since) through, and asks once more (`setConfirming`) over ones still going or that failed on this very branch, or
 * whose result can't be read at all: what hasn't loaded is never taken to mean they never ran.
 * A yes is only ever to the proposal as it was on screen: one that changes takes the question with it.
 */
function useApproval(proposal: MergeProposal, tests: ReturnType<typeof useMergeTests>, actions: ReturnType<typeof useNodeActions>) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<Confirming>(null);
  // The tests are being looked at again: a second press, or another answer, says nothing until that is back.
  const [checking, setChecking] = useState(false);
  const looking = useRef(false);
  const alive = useRef(true);
  const shown = JSON.stringify([proposal.status, proposal.problem, proposal.attempts, proposal.commits, proposal.files.length, proposal.uncommitted]);
  const latest = useRef(shown);
  latest.current = shown;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Whatever came of an approval (merged, conflicts, a checkout with changes), the buttons come back to answer again.
  useEffect(() => setBusy(false), [proposal.status, proposal.problem, proposal.attempts]);
  useEffect(() => setConfirming(null), [shown]);
  // The result turned up after all: that question is over, and the card shows what it says.
  useEffect(() => {
    if (confirming === "unread" && tests.info) setConfirming(null);
  }, [confirming, tests.info]);
  const approve = () => {
    setBusy(true);
    actions.approveMerge(proposal.worker);
  };
  const onApprove = () => {
    if (looking.current) return;
    const last = tests.info?.last;
    if (tests.going) return setConfirming("running");
    if (tests.info && (!last || last.stale || last.result === "passed")) return approve();
    looking.current = true;
    setChecking(true);
    // Looked at again first: a thread may have fixed the branch since the user last looked at the card.
    void tests.refresh().then((fresh) => {
      looking.current = false;
      // Gone from the screen: nothing is merged behind the user's back.
      if (!alive.current) return;
      setChecking(false);
      if (latest.current !== shown) return;
      const now = fresh ?? tests.info;
      if (!now) setConfirming("unread");
      else if (now.running) setConfirming("running");
      else if (now.last && !now.last.stale && now.last.result !== "passed") setConfirming("failed");
      else approve();
    });
  };
  return { busy, checking, confirming, setConfirming, approve, onApprove };
}

/**
 * What the Threads pane's Ready-to-merge card needs to merge a thread's branch: the same checks the merge card makes (tests
 * first, asked once more over failing or running ones), its state, and what to say about the tests.
 */
export function useMergeApproval(proposal: MergeProposal) {
  const actions = useNodeActions();
  const tests = useMergeTests(proposal.worker, proposal.status === "open", [proposal.commits, proposal.files.length, proposal.uncommitted, proposal.attempts, proposal.problem]);
  return { ...useApproval(proposal, tests, actions), tests, review: () => actions.reviewMerge(proposal.worker), decline: () => actions.declineMerge(proposal.worker) };
}

/**
 * A worker's branch the main agent asks the user to merge: what it adds, and the two answers. Only the user can approve
 * it; the main agent can ask. Once merged it offers one "Tidy up": close the agent and remove its worktree and branch.
 */
export function MergeCard({ proposal }: { proposal: MergeProposal }) {
  const actions = useNodeActions();
  const [declining, setDeclining] = useState(false);
  // Not an old one drawn again (the canvas swapping a card for a chat and back).
  const card = useRef<HTMLDivElement>(null);
  const [arrived] = useState(() => proposal.status === "open" && proposal.at !== undefined && Date.now() - proposal.at < NEW_MS);
  useEffect(() => {
    if (arrived) card.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [arrived]);
  const [showFiles, setShowFiles] = useState(false);
  // The files whose changes are opened under their names.
  const [opened, setOpened] = useState<string[]>([]);
  const open = proposal.status === "open";
  const tests = useMergeTests(proposal.worker, open, [proposal.commits, proposal.files.length, proposal.uncommitted, proposal.attempts, proposal.problem]);
  const tidyMode = useTidyMode();
  const { tidy, tidyUp, close, keep, busy: tidyBusy, tidied, gone } = useTidy(proposal);
  // Asked once more before merging over tests that failed (or are still going).
  const { busy, checking, confirming, setConfirming, approve, onApprove } = useApproval(proposal, tests, actions);

  if (proposal.status === "declined") {
    // The user's own "not yet" stays until the lead proposes again; a proposal that changed under them says why it went.
    return (
      <div className="merge-card quiet" role="status">
        {proposal.problem ? `Not merged: ${proposal.branch}. ${proposal.problem} The Lead can ask again.` : "You said not yet; the lead was told."}
      </div>
    );
  }
  if (proposal.status === "merged") {
    return (
      <div className="merge-card quiet" role="status">
        <span>
          <span className="merge-check" aria-hidden>
            ✓
          </span>{" "}
          Merged {proposal.branch} into {proposal.into}.
        </span>
        {tidied ? (
          <span>Tidied up: {proposal.name} is closed and its worktree and branch are gone.</span>
        ) : gone ? (
          tidy.step === "gone" && <span>Nothing was tidied up: the thread this was for is gone.</span>
        ) : tidy.step === "asking" ? (
          <span className="merge-confirm" role="alertdialog" aria-label={`Tidy up ${proposal.name}?`}>
            <span className="merge-problem">
              {[tidy.working ? `${proposal.name} is still at work.` : null, tidy.lost ? `It has ${tidy.lost}.` : null].filter(Boolean).join(" ")} Tidying up stops it and deletes its worktree and branch
              {tidy.lost ? ", so that work is gone for good" : ""}.
            </span>
            <span className="merge-actions">
              <button autoFocus onClick={keep}>
                Keep it
              </button>
              <button onClick={() => close(tidy.agreed)}>Tidy up anyway</button>
            </span>
          </span>
        ) : (
          <>
            {tidyMode === "ask" && !tidyBusy && <span className="merge-ask">Tidy up {proposal.name}? It closes the agent and removes its worktree and branch.</span>}
            <button className={tidyMode === "ask" ? "merge-approve" : undefined} disabled={tidyBusy} onClick={tidyUp} title="Closes this agent and removes its worktree and branch, now that its work is merged">
              {tidyBusy ? "Tidying up…" : "Tidy up"}
            </button>
          </>
        )}
        {tidy.step === "failed" && <span className="merge-problem">{tidy.why}</span>}
      </div>
    );
  }

  const added = proposal.files.reduce((n, f) => n + f.added, 0);
  const removed = proposal.files.reduce((n, f) => n + f.removed, 0);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return (
    <div ref={card} className={`merge-card${arrived ? " arrive" : ""}`} role="group" aria-label={`Merge ${proposal.branch}`}>
      <div className="merge-title">
        Merge <code>{proposal.branch}</code> into <code>{proposal.into}</code>?
      </div>
      <div className="merge-facts">
        {plural(proposal.commits, "commit")} · {plural(proposal.files.length, "file")}
        <span className="merge-add"> +{added}</span>
        <span className="merge-del"> −{removed}</span>
        {proposal.files.length > 0 && (
          <button className="merge-link" aria-expanded={showFiles} onClick={() => setShowFiles(!showFiles)}>
            {showFiles ? "Hide files" : "Show files"}
          </button>
        )}
      </div>
      {showFiles && (
        <ul className="merge-files">
          {proposal.files.slice(0, FILES_SHOWN).map((f) => {
            const shown = opened.includes(f.path);
            return (
              <li key={f.path} className="merge-file-item">
                <button
                  className="merge-fold"
                  aria-expanded={shown}
                  aria-label={`${shown ? "Hide" : "Show"} the changes in ${f.path}`}
                  onClick={() => setOpened(shown ? opened.filter((p) => p !== f.path) : [...opened, f.path])}
                >
                  <span className="chev" aria-hidden />
                </button>
                <button className="merge-file" title={`Open the diff of ${f.path} in the side panel`} onClick={() => actions.reviewMerge(proposal.worker, f.path)}>
                  {f.path}
                </button>
                <span className="merge-add">+{f.added}</span>
                <span className="merge-del">−{f.removed}</span>
                {shown && (
                  <div className="merge-diff">
                    {/* The worker's own chat is the one whose folder is the worktree the branch is in. */}
                    <SlotContext.Provider value={proposal.worker}>
                      <Suspense fallback={<div className="empty">Loading…</div>}>
                        <FullDiff path={f.path} refreshKey={proposal.commits + proposal.files.length} layout="inline" scope="branch" base={proposal.into} />
                      </Suspense>
                    </SlotContext.Provider>
                  </div>
                )}
              </li>
            );
          })}
          {proposal.files.length > FILES_SHOWN && <li className="merge-more">and {proposal.files.length - FILES_SHOWN} more</li>}
        </ul>
      )}
      {proposal.summary && (
        <p className="merge-summary">
          <span className="merge-from">The Lead says:</span> <AgentText>{proposal.summary}</AgentText>
        </p>
      )}
      {proposal.loose.length > 0 && (
        <div className="merge-note">
          {plural(proposal.loose.length, "file")} of loose work in its worktree will be committed first, so nothing is lost:
          <ul className="merge-files merge-loose">
            {proposal.loose.slice(0, FILES_SHOWN).map((name) => (
              <li key={name}>
                <span title={name}>{name}</span>
              </li>
            ))}
            {proposal.loose.length > FILES_SHOWN && <li className="merge-more">and {proposal.loose.length - FILES_SHOWN} more</li>}
          </ul>
        </div>
      )}
      <MergeTestsBar tests={tests} />
      {proposal.problem && <p className="merge-problem" role="alert">{proposal.problem}</p>}
      {confirming ? (
        <div
          className="merge-confirm"
          role="alertdialog"
          aria-label={MERGE_ASK[confirming]}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setConfirming(null);
            }
          }}
        >
          <p className="merge-problem">
            {confirming === "running" ? "The tests are still running: merge anyway?" : MERGE_ASK[confirming]}
          </p>
          <p className="merge-note">
            {confirming === "failed" && tests.info?.last ? `${testsHeadline(tests.info.last)}. ` : ""}
            {confirming === "running" ? "Merging stops them. " : ""}Only merge over this if you know why.
          </p>
          <div className="merge-actions">
            <button autoFocus onClick={() => setConfirming(null)}>
              Go back
            </button>
            <button
              className="merge-approve"
              disabled={busy}
              onClick={() => {
                setConfirming(null);
                approve();
              }}
            >
              Merge anyway
            </button>
          </div>
        </div>
      ) : (
        <div className="merge-actions">
          <button className="merge-review" onClick={() => actions.reviewMerge(proposal.worker)}>
            Review diff
          </button>
          <button className="merge-approve" disabled={busy || checking || declining} onClick={onApprove}>
            {busy ? "Merging…" : proposal.problem ? "Try again" : "Approve merge"}
          </button>
          <button
            disabled={busy || checking || declining}
            onClick={() => {
              setDeclining(true);
              Promise.resolve(actions.declineMerge(proposal.worker)).finally(() => setDeclining(false));
            }}
          >
            {declining ? "Sending…" : "Not yet"}
          </button>
        </div>
      )}
    </div>
  );
}
