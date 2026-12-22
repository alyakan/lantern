import type { MergeProposal } from "../store";
import { ThreadStory, useThreadStory } from "./ThreadStory";

/** A thread's story header: where it belongs, what it is for, how far it has got, and what it has made. */
export function ThreadHeader({ slot, parent, onOpenParent, proposal, refreshKey }: { slot: string; parent: { slot: string; title: string }; onOpenParent: (slot: string) => void; proposal?: MergeProposal; refreshKey: string }) {
  void proposal;
  const story = useThreadStory(slot, refreshKey);
  return <ThreadStory slot={slot} parent={parent} onOpenParent={onOpenParent} story={story} />;
}
