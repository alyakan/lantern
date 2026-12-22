import { useState } from "react";
import type { MergeProposal } from "../store";
import { ReadyToMerge } from "./ReadyToMerge";
import { ThreadStory, useThreadStory } from "./ThreadStory";

/** A thread's story header, with its Ready to merge sheet opened from it when the coordinator has proposed its branch. */
export function ThreadHeader({ slot, parent, onOpenParent, proposal, refreshKey }: { slot: string; parent: { slot: string; title: string }; onOpenParent: (slot: string) => void; proposal?: MergeProposal; refreshKey: string }) {
  const story = useThreadStory(slot, refreshKey);
  const [open, setOpen] = useState(false);
  const ready = proposal && proposal.status !== "declined" ? { label: proposal.status === "merged" ? "Merged: tidy up" : "Ready to merge", onClick: () => setOpen(true) } : undefined;
  return (
    <>
      <ThreadStory slot={slot} parent={parent} onOpenParent={onOpenParent} story={story} ready={ready} />
      {open && proposal && <ReadyToMerge proposal={proposal} story={story} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The sheet for a proposal on its own (the Threads pane's Ready card opens it): it reads the thread's story itself. */
export function ReadyToMergeHost({ proposal, onClose }: { proposal: MergeProposal; onClose: () => void }) {
  const story = useThreadStory(proposal.worker, `${proposal.status}:${proposal.commits}:${proposal.files.length}`);
  return <ReadyToMerge proposal={proposal} story={story} onClose={onClose} />;
}
