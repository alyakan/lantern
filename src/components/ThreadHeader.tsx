import { revealMerge } from "../lib/inlineCards";
import type { MergeProposal } from "../store";
import { ThreadStory, useThreadStory } from "./ThreadStory";

/** A thread's story header, with the way to its Ready to merge card in the chat under it when the coordinator has proposed its branch. */
export function ThreadHeader({ slot, parent, onOpenParent, proposal, refreshKey }: { slot: string; parent: { slot: string; title: string }; onOpenParent: (slot: string) => void; proposal?: MergeProposal; refreshKey: string }) {
  const story = useThreadStory(slot, refreshKey);
  const ready = proposal && proposal.status !== "declined" ? { label: proposal.status === "merged" ? "Merged: tidy up" : "Ready to merge", onClick: () => void revealMerge(proposal.worker) } : undefined;
  return <ThreadStory slot={slot} parent={parent} onOpenParent={onOpenParent} story={story} ready={ready} />;
}
