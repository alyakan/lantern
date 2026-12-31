import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** Whether the window is full screen, where it has no traffic lights to leave room for. */
export function useFullScreen(): boolean {
  const [full, setFull] = useState(false);
  useEffect(() => {
    let done = false;
    let unlisten: (() => void) | null = null;
    try {
      const win = getCurrentWindow();
      const read = () => void win.isFullscreen().then((f) => done || setFull(!!f), () => {});
      read();
      // Entering and leaving full screen resizes the window.
      win.onResized(read).then((off) => (done ? off() : (unlisten = off)), () => {});
    } catch {
      // Not in the app (a test, a browser): never full screen.
    }
    return () => {
      done = true;
      unlisten?.();
    };
  }, []);
  return full;
}
