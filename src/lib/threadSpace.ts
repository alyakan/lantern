import { useEffect, useState } from "react";
import { api } from "../api";
import type { ThreadSpace } from "../types";
import { bytesText } from "./story";

/** "Cleared 16 GB of build files": the line on a sleeping thread's row. */
export function spaceText({ cleared }: ThreadSpace): string {
  return `Cleared ${bytesText(cleared)} of build files`;
}

/**
 * What to say of the worktrees of chat `lead`'s threads, by thread. Asked again when the backend says it changed, and when
 * `key` does (which threads there are, and whether they rest). Empty while it isn't known, or when it can't be read.
 */
export function useThreadSpace(lead: string, key: string): Record<string, ThreadSpace> {
  const [found, setFound] = useState<{ lead: string; space: Record<string, ThreadSpace> }>({ lead, space: {} });
  useEffect(() => {
    if (!key) return;
    let gone = false;
    const load = () => {
      api.threadSpace(lead).then(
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
  }, [lead, key]);
  return found.lead === lead && key ? found.space : {};
}
