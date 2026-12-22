import { useEffect, useState } from "react";
import type { Chats } from "../sessions";
import { threadQuestion, type ThreadQuestion } from "./threads";

/**
 * A thread's question docked where chat `active`'s box is, once the user pressed Answer on its card over the box (`answer`).
 * It docks that very question until it is answered: a second question of the same thread is a card of its own again, and
 * waits for its own Answer. `threadAsk`: the docked question, or null (also while `docked`: the chat's own prompt holds the box).
 */
export function useThreadAnswering(chats: Chats, active: string, docked: boolean): { threadAsk: ThreadQuestion | null; answer: (slot: string) => void } {
  const [answering, setAnswering] = useState<{ slot: string; id: string } | null>(null);
  const answer = (slot: string) => {
    const id = threadQuestion(chats, active, slot)?.item.id;
    if (id) setAnswering({ slot, id });
  };
  useEffect(() => {
    if (answering && threadQuestion(chats, active, answering.slot)?.item.id !== answering.id) setAnswering(null);
  }, [chats, active, answering]);
  const asked = docked || !answering ? null : threadQuestion(chats, active, answering.slot);
  return { threadAsk: asked && asked.item.id === answering?.id ? asked : null, answer };
}
