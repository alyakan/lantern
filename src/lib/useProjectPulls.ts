/** A project's open pull requests (pulls.rs), asked while its chat's side panel is up, and again every two minutes. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { ProjectPulls } from "../types";

/** How often it is asked again (the Mac keeps what GitHub said for 90 s besides). */
const POLL_MS = 120_000;

export interface PullsView {
  /** null until the Mac has said. */
  data: ProjectPulls | null;
  /** The folder `data` is for: a chat of another project shows nothing of this one's while its own is asked. */
  folder: string | null;
  loading: boolean;
  refresh: () => void;
}

export function useProjectPulls(folder: string | null): PullsView {
  const [got, setGot] = useState<{ folder: string; data: ProjectPulls } | null>(null);
  const [loading, setLoading] = useState(false);
  const [fresh, setFresh] = useState(0);
  const again = useRef(false);
  useEffect(() => {
    if (!folder) return;
    let live = true;
    let asking = false;
    const load = (fresh: boolean) => {
      if (asking) return;
      asking = true;
      setLoading(true);
      api.projectPulls(folder, fresh).then(
        (data) => {
          asking = false;
          if (!live) return;
          setLoading(false);
          setGot({ folder, data });
        },
        (e) => {
          asking = false;
          if (!live) return;
          setLoading(false);
          setGot({ folder, data: { github: null, gh: "failed", error: String(e), viewer: null, default_branch: null, pulls: [], checkouts: [] } });
        },
      );
    };
    load(again.current);
    again.current = false;
    const tick = setInterval(() => load(false), POLL_MS);
    return () => {
      live = false;
      clearInterval(tick);
    };
  }, [folder, fresh]);
  const refresh = useCallback(() => {
    again.current = true;
    setFresh((n) => n + 1);
  }, []);
  const mine = got && got.folder === folder ? got : null;
  return { data: mine?.data ?? null, folder: mine?.folder ?? null, loading, refresh };
}
