import { useEffect, useId, useRef, useState } from "react";
import type { RemoteThreadStory } from "../../shared/protocol/generated/RemoteThreadStory";
import { useNodeActions } from "../lib/canvasContext";
import { mergeSheet } from "../lib/story";
import type { MergeProposal } from "../store";
import { useTidy } from "../lib/useTidy";
import { AgentText } from "./AgentText";
import { MERGE_ASK, useMergeApproval } from "./MergeCard";
import { Thumbnails } from "./ThreadStory";

/**
 * What the user needs to decide on a thread's branch, in one place: what changed against main, the tests it reported, the pictures
 * it made as proof, and what the coordinator's reviewer found (when it said). Merge to main goes the way the Threads pane's own button
 * does (the same test checks, still the user's own approval); Send back writes to the thread; Later closes it. Once merged it offers
 * to remove the thread's worktree, branch and build folders, and says what that frees.
 */
export function ReadyToMerge({ proposal, story, onClose }: { proposal: MergeProposal; story: RemoteThreadStory | null; onClose: () => void }) {
  const title = useId();
  const m = useMergeApproval(proposal);
  const actions = useNodeActions();
  const [sendingBack, setSendingBack] = useState(false);
  const [note, setNote] = useState("");
  const { tidy, tidyUp, close, keep, busy: tidyBusy, tidied, gone } = useTidy(proposal);
  const sheet = story ? mergeSheet(story) : null;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => from?.focus?.();
  }, []);
  const open = proposal.status === "open";
  const added = proposal.files.reduce((n, f) => n + f.added, 0);
  const removed = proposal.files.reduce((n, f) => n + f.removed, 0);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const summary = proposal.summary || sheet?.summary;
  const verdict = proposal.verdict ?? sheet?.verdict ?? null;
  const testsFailed = sheet?.testsFailed ?? false;
  const FILES_SHOWN = 6;

  const sendBack = () => {
    const text = note.trim();
    if (!text) return;
    actions.send(proposal.worker, text);
    onClose();
  };

  return (
    <div
      className="rtm-overlay"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          if (sendingBack) setSendingBack(false);
          else if (!m.confirming) onClose();
          else m.setConfirming(null);
        }
      }}
    >
      <div className="rtm" role="dialog" aria-modal="true" aria-labelledby={title} ref={box} tabIndex={-1}>
        <h2 id={title}>Ready to merge</h2>
        <div className="rtm-name">{proposal.name}</div>
        {summary && (
          <div className="rtm-summary">
            <AgentText>{summary}</AgentText>
          </div>
        )}

        <section className="rtm-card" aria-label="What changed">
          <h3>What changed</h3>
          <div className="rtm-facts">
            {plural(proposal.commits, "commit")} · {plural(proposal.files.length, "file")} <span className="merge-add">+{added}</span> <span className="merge-del">−{removed}</span> · into {proposal.into}
          </div>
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
          <section className="rtm-card" aria-label="Tests">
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
              <section className="rtm-card" aria-label="Proof">
                <h3>Proof</h3>
                {row}
              </section>
            )}
          />
        )}

        {verdict && (
          <section className="rtm-card" aria-label="The reviewer">
            <h3>The reviewer</h3>
            <div className="rtm-verdict">
              <AgentText>{verdict}</AgentText>
            </div>
          </section>
        )}

        {proposal.problem && (
          <p className="merge-problem" role="alert">
            {proposal.problem}
          </p>
        )}

        {open && sendingBack ? (
          <div className="rtm-back">
            <label htmlFor={`${title}-note`}>What should it change?</label>
            <textarea id={`${title}-note`} autoFocus rows={3} value={note} placeholder="A word or two is enough." onChange={(e) => setNote(e.target.value)} />
            <div className="tp-actions">
              <button type="button" className="tp-primary" disabled={!note.trim()} onClick={sendBack}>
                Send
              </button>
              <button type="button" className="tp-quiet" onClick={() => setSendingBack(false)}>
                Back
              </button>
            </div>
          </div>
        ) : open && m.confirming ? (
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
        ) : open ? (
          <div className="tp-actions rtm-actions">
            <button type="button" className="tp-primary" disabled={m.busy || m.checking} onClick={m.onApprove} title={testsFailed ? "Some tests it reported failed: you will be asked once more" : undefined}>
              {m.busy ? "Merging…" : proposal.problem ? "Try again" : "Merge to main"}
            </button>
            <button type="button" className="tp-quiet" disabled={m.checking} onClick={() => setSendingBack(true)}>
              Send back…
            </button>
            <button type="button" className="tp-quiet" onClick={onClose}>
              Later
            </button>
          </div>
        ) : proposal.status === "merged" ? (
          <div className="rtm-done" role="status">
            <div className="rtm-merged">
              <span className="merge-check" aria-hidden>
                ✓
              </span>{" "}
              Merged into {proposal.into}.
            </div>
            {tidied ? (
              <p>Tidied up: {proposal.name} is closed and its worktree and branch are gone.</p>
            ) : gone ? (
              <p>There is nothing to tidy up: the thread this was for is gone.</p>
            ) : tidy.step === "asking" ? (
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
            ) : (
              <>
                {sheet?.tidy && <p>{sheet.tidy}</p>}
                <div className="tp-actions">
                  <button type="button" className="tp-primary" disabled={tidyBusy} onClick={tidyUp}>
                    {tidyBusy ? "Tidying up…" : "Tidy up"}
                  </button>
                  <button type="button" className="tp-quiet" onClick={onClose}>
                    Keep it
                  </button>
                </div>
              </>
            )}
            {tidy.step === "failed" && <p className="merge-problem">{tidy.why}</p>}
          </div>
        ) : (
          <div className="rtm-done">
            <p>You said not yet; the coordinator was told.</p>
            <div className="tp-actions">
              <button type="button" className="tp-quiet" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
