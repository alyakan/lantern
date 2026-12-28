import type { ChatItem } from "../store";

type Reply = Extract<ChatItem, { type: "assistant" }>;

/**
 * Which replies say when they finished, and when: the last reply of each turn that is over (the phone's rule, see
 * Timeline.swift). A turn ends at its end, at your next message (a chat read back has no turn ends) or where a post-hook
 * takes over, whose own words aren't dated. `live`: the chat still works, so its last turn isn't over.
 */
export function finishedReplies(items: ChatItem[], live: boolean): Map<string, number> {
  const times = new Map<string, number>();
  const lastEnd = items.reduce((end, it, i) => (it.type === "turn" ? i : end), -1);
  let last: Reply | null = null;
  // Work came after that reply.
  let worked = false;
  let hook = false;
  const close = (say = true) => {
    if (say && last?.at !== undefined) times.set(last.id, last.at);
    last = null;
    worked = false;
  };
  items.forEach((it, i) => {
    if (it.type === "assistant") {
      if (!hook) {
        last = it;
        worked = false;
      }
    } else if (it.type === "tool") worked = true;
    else if (it.type === "user") {
      // Sent into the turn that still works: what was said before it was a remark on the way.
      close(!(live && worked && i > lastEnd));
      hook = false;
    } else if (it.type === "turn" || it.type === "hook") {
      close();
      hook = it.type === "hook";
    }
  });
  if (!live) close();
  return times;
}
