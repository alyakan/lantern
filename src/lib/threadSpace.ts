import { useEffect, useState } from "react";
import { api } from "../api";
import type { Chats } from "../sessions";
import type { ThreadSpace } from "../types";
import { bytesText } from "./story";

/** "Cleared 16 GB of build files · Merged, its worktree takes 1.2 GB": the line on a sleeping thread's row. */
export function spaceText({ cleared, offer }: ThreadSpace): string {
  return [cleared > 0 ? `Cleared ${bytesText(cleared)} of build files` : null, offer ? `Merged, its worktree takes ${bytesText(offer.bytes)}` : null].filter(Boolean).join(" · ");
}

/** The folder of every open chat, asleep or not: a worktree another chat is in can't go. */
export function openFolders(chats: Chats): Record<string, string> {
  return Object.fromEntries(Object.entries(chats.slots).flatMap(([slot, s]) => (s.folder ? [[slot, s.folder]] : [])));
}

/**
 * What to say of the worktrees of chat `lead`'s threads, by thread. Asked again when the backend says it changed, and when
 * `key` (which threads there are, and whether they sleep) or `folders` (see `openFolders`) does. Empty while it isn't known, or
 * when it can't be read.
 */
export function useThreadSpace(lead: string, key: string, folders: Record<string, string>): Record<string, ThreadSpace> {
  const [found, setFound] = useState<{ lead: string; space: Record<string, ThreadSpace> }>({ lead, space: {} });
  const open = key ? JSON.stringify(folders) : "";
  useEffect(() => {
    if (!key) return;
    let gone = false;
    const load = () => {
      api.threadSpace(lead, JSON.parse(open)).then(
        (space) => !gone && setFound({ lead, space: space ?? {} }),
        () => {},
      );
    };
    load();
    const unlisten = api.onRestsChanged(load).catch(() => null);
    return () => {
      gone = true;
      void unlisten.then((off) => off?.());
    };
  }, [lead, key, open]);
  return found.lead === lead && key ? found.space : {};
}
