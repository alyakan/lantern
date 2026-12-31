import { useEffect, useId, useRef, useState } from "react";
import type { RemoteThreadStory } from "../../shared/protocol/generated/RemoteThreadStory";
import { useNodeActions } from "../lib/canvasContext";
import { REVEAL_CARD } from "../lib/inlineCards";
import { mergeSheet } from "../lib/story";
import type { MergeProposal } from "../store";
import { useTidy } from "../lib/useTidy";
import { AgentText } from "./AgentText";
import { MERGE_ASK, useMergeApproval } from "./MergeCard";
import { Thumbnails, useThreadStory } from "./ThreadStory";

/** The proposals the user put off ("Later") or sent back, by the proposal: folded to a line, also when their chat is come back to. */
const putOff = new Map<string, "later" | "sent">();

/** The card for a proposal on its own: it reads the thread's story itself. */
export function ReadyToMergeHost({ proposal, onClose }: { proposal: MergeProposal; onClose?: () => void }) {
  const story = useThreadStory(proposal.worker, `${proposal.status}:${proposal.commits}:${proposal.files.length}`);
  return <ReadyToMerge proposal={proposal} story={story} onClose={onClose} />;
}

/**
 * A thread's branch that waits on the user, as a card of the conversation where it was proposed: whose it is, what it says it did and
 * how much it changes, with Merge, Send back (writes to the thread) and Later (folds it to a line). Details adds the files, the tests
 * it reported, the pictures it made as proof, and what the coordinator's reviewer found. Merge goes the way the Threads pane's own
 * button does (the same test checks, still the user's own approval). Once answered it is a line in the same place, and a merged one
 * offers to remove the thread's worktree, branch and build folders. `onClose`: opened from a list, with its details, until closed.
 */
export function ReadyToMerge({ proposal, story, onClose }: { proposal: MergeProposal; story: RemoteThreadStory | null; onClose?: () => void }) {
  const id = useId();
  const m = useMergeApproval(proposal);
  const actions = useNodeActions();
  const [sendingBack, setSendingBack] = useState(false);
  const [note, setNote] = useState("");
  const [details, setDetails] = useState(!!onClose);
  const key = `${proposal.worker}:${proposal.branch}:${proposal.at ?? ""}`;
  const [off, setOff] = useState(() => (onClose ? undefined : putOff.get(key)));
  const fold = (how: "later" | "sent" | null) => {
    if (onClose) return onClose();
    if (how) putOff.set(key, how);
    else putOff.delete(key);
    setOff(how ?? undefined);
  };
  const { tidy, tidyUp, close, keep, busy: tidyBusy, tidied, gone } = useTidy(proposal);
  const sheet = story ? mergeSheet(story) : null;
  // Asked for from elsewhere: it opens (and its chat brings it into view).
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = box.current;
    const open = () => {
      putOff.delete(key);
      setOff(undefined);
      el?.focus({ preventScroll: true });
    };
    el?.addEventListener(REVEAL_CARD, open);
    return () => el?.removeEventListener(REVEAL_CARD, open);
  }, [key]);
  const added = proposal.files.reduce((n, f) => n + f.added, 0);
  const removed = proposal.files.reduce((n, f) => n + f.removed, 0);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const summary = proposal.summary || sheet?.summary;
  const verdict = proposal.verdict ?? sheet?.verdict ?? null;
  const testsFailed = sheet?.testsFailed ?? false;
  const FILES_SHOWN = 6;
  const root = { ref: box, tabIndex: -1, "data-merge": proposal.worker } as const;

  const sendBack = () => {
    const text = note.trim();
    if (!text) return;
    actions.send(proposal.worker, text);
    setSendingBack(false);
    setNote("");
    fold("sent");
  };

  if (proposal.status !== "open")
    return (
      <section {...root} className="rtm-line" aria-label={proposal.status === "merged" ? `Merged: ${proposal.name}` : `Not yet: ${proposal.name}`}>
        {proposal.status === "merged" ? (
          <>
            <span role="status">
              <span className="merge-check" aria-hidden>
                ✓
              </span>{" "}
              Merged {proposal.name} into {proposal.into}
              {tidied ? " and tidied it up." : gone && proposal.thread ? ". Its thread is already gone." : "."}
            </span>
            {!tidied && !gone && tidy.step !== "asking" && (
              <button type="button" className="rtm-link" disabled={tidyBusy} onClick={tidyUp} title={`Closes this thread and removes its worktree and branch, now that its work is merged. ${sheet?.tidy ?? ""}`.trim()}>
                {tidyBusy ? "Tidying up…" : "Tidy up"}
              </button>
            )}
            {onClose && (
              <button type="button" className="rtm-link" onClick={onClose}>
                Close
              </button>
            )}
            {tidy.step === "asking" && (
              <div className="tp-confirm" role="alertdialog" aria-label={`Tidy up ${proposal.name}?`}>
                <span className="tp-problem">
                  {[tidy.working ? `${proposal.name} is still at work.` : null, tidy.lost ? `It has ${tidy.lost}.` : null].filter(Boolean).join(" ")} Tidying up stops it and deletes its worktree and branch{tidy.lost ? ", so that work is gone for good" : ""}.
                </span>
                <div className="tp-actions">
                  <button type="button" className="tp-quiet" autoFocus onClick={keep}>
                    Keep it
                  </button>
                  <button type="button" className="tp-primary" onClick={() => close(tidy.agreed)}>
                    Tidy up anyway
                  </button>
                </div>
              </div>
            )}
            {tidy.step === "failed" && <p className="merge-problem">{tidy.why}</p>}
          </>
        ) : (
          <span>You said not yet to {proposal.name}; the coordinator was told.</span>
        )}
      </section>
    );

  if (off && !proposal.problem)
    return (
      <section {...root} className="rtm-line" aria-label={`Ready to merge: ${proposal.name}`}>
        <span className="rtm-dot" aria-hidden />
        <span>
          {proposal.name} · {off === "sent" ? "Sent back" : "Ready to merge"}
        </span>
        <button type="button" className="rtm-link" onClick={() => fold(null)}>
          Open
        </button>
      </section>
    );

  return (
    <section
      {...root}
      className={`rtm${details ? " full" : ""}`}
      aria-label={`Ready to merge: ${proposal.name}`}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !(sendingBack || m.confirming)) return;
        e.stopPropagation();
        if (sendingBack) setSendingBack(false);
        else m.setConfirming(null);
      }}
    >
      <div className="rtm-head">
        <span className="rtm-dot" aria-hidden />
        <span className="rtm-name">{proposal.name}</span>
        <span className="rtm-says">ready to merge</span>
        <span className="rtm-facts">
          {plural(proposal.commits, "commit")} · {plural(proposal.files.length, "file")} <span className="merge-add">+{added}</span> <span className="merge-del">−{removed}</span>
        </span>
      </div>
      {summary && (
        <div className="rtm-summary">
          <AgentText>{summary}</AgentText>
        </div>
      )}

      {details && (
        <div className="rtm-details" id={`${id}-details`}>
          <section aria-label="What changed">
            <ul className="rtm-files">
              {proposal.files.slice(0, FILES_SHOWN).map((f) => (
                <li key={f.path}>
                  <button type="button" className="rtm-file" title="Open its diff in the side panel" onClick={() => actions.reviewMerge(proposal.worker, f.path)}>
                    {f.path}
                  </button>
                  <span className="merge-add">+{f.added}</span>
                  <span className="merge-del">−{f.removed}</span>
                </li>
              ))}
              {proposal.files.length > FILES_SHOWN && <li className="rtm-more">and {proposal.files.length - FILES_SHOWN} more</li>}
            </ul>
            {proposal.loose.length > 0 && <div className="rtm-more">{plural(proposal.loose.length, "file")} of loose work in its worktree will be committed with it.</div>}
          </section>
          {sheet && sheet.tests.length > 0 && (
            <section aria-label="Tests">
              <h3>Tests</h3>
              <ul className="rtm-tests">
                {sheet.tests.map((t) => (
                  <li key={t.text} className={t.failed ? "bad" : "ok"}>
                    <span className="rtm-mark" aria-hidden>
                      {t.failed ? "✕" : "✓"}
                    </span>
                    {t.text}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {story && (
            <Thumbnails
              slot={proposal.worker}
              images={story.images}
              size={84}
              frame={(row) => (
                <section aria-label="Proof">
                  <h3>Proof</h3>
                  {row}
                </section>
              )}
            />
          )}

          {verdict && (
            <section aria-label="The reviewer">
              <h3>The reviewer</h3>
              <div className="rtm-verdict">
                <AgentText>{verdict}</AgentText>
              </div>
            </section>
          )}
        </div>
      )}

      {proposal.problem && (
        <p className="merge-problem" role="alert">
          {proposal.problem}
        </p>
      )}

      {sendingBack ? (
        <div className="rtm-back">
          <label htmlFor={`${id}-note`}>What should it change?</label>
          <textarea id={`${id}-note`} autoFocus rows={3} value={note} placeholder="A word or two is enough." onChange={(e) => setNote(e.target.value)} />
          <div className="tp-actions">
            <button type="button" className="tp-primary" disabled={!note.trim()} onClick={sendBack}>
              Send
            </button>
            <button type="button" className="tp-quiet" onClick={() => setSendingBack(false)}>
              Back
            </button>
          </div>
        </div>
      ) : m.confirming ? (
        <div className="tp-confirm" role="alertdialog" aria-label={MERGE_ASK[m.confirming]}>
          <span className="tp-problem">{MERGE_ASK[m.confirming]}</span>
          <div className="tp-actions">
            <button type="button" className="tp-quiet" autoFocus onClick={() => m.setConfirming(null)}>
              Go back
            </button>
            <button
              type="button"
              className="tp-primary"
              disabled={m.busy}
              onClick={() => {
                m.setConfirming(null);
                m.approve();
              }}
            >
              Merge anyway
            </button>
          </div>
        </div>
      ) : (
        <div className="tp-actions rtm-actions">
          <button type="button" className="tp-primary" disabled={m.busy || m.checking} onClick={m.onApprove} title={testsFailed ? "Some tests it reported failed: you will be asked once more" : undefined}>
            {m.busy ? "Merging…" : proposal.problem ? "Try again" : `Merge to ${proposal.into}`}
          </button>
          <button type="button" className="tp-quiet" disabled={m.checking} onClick={() => setSendingBack(true)}>
            Send back…
          </button>
          <button type="button" className="tp-quiet" onClick={() => fold("later")}>
            {onClose ? "Close" : "Later"}
          </button>
          {!onClose && (
            <button type="button" className="rtm-link rtm-more-link" aria-expanded={details} aria-controls={details ? `${id}-details` : undefined} onClick={() => setDetails(!details)}>
              {details ? "Hide details" : "Details"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
