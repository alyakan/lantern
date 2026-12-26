import { useEffect, useState } from "react";
import { api } from "../api";

/** How often the chats' places in the line are read. */
const LOOK_EVERY_MS = 1500;

/**
 * The chats (slot ids) with a heavy job waiting its turn: a build, a test or a simulator boot held until another
 * finishes (src-tauri/src/turns/). Read while a chat works, and until the last wait is over.
 */
export function useHeavyWaiting(working: boolean): string[] {
  const [slots, setSlots] = useState<string[]>([]);
  const looking = working || slots.length > 0;
  useEffect(() => {
    if (!looking) return;
    let over = false;
    const look = () =>
      api
        .heavyTurnsWaiting()
        .then((now) => {
          if (!over) setSlots((was) => (same(was, now ?? []) ? was : (now ?? [])));
        })
        .catch(() => {});
    void look();
    const id = setInterval(look, LOOK_EVERY_MS);
    return () => {
      over = true;
      clearInterval(id);
    };
  }, [looking]);
  return slots;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
