/**
 * A project's open pull requests (pulls.rs), asked while its chat's side panel is up, and again every two minutes. The last good
 * list of each project is kept (in memory and in this window's storage), so coming back to a project, or to the app, shows it at
 * once while it is asked again; a refresh that fails keeps it, and says so.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { ProjectPulls } from "../types";

/** How often it is asked again (the Mac keeps what GitHub said for 90 s besides). */
const POLL_MS = 120_000;
const STORE = "lantern.pulls.v1";
/** How many projects' lists are kept. */
const KEEP = 12;

export interface PullsView {
  /** null until the Mac has said (or a list was kept from before). */
  data: ProjectPulls | null;
  /** The folder `data` is for: a chat of another project shows nothing of this one's while its own is asked. */
  folder: string | null;
  /** Asking GitHub now (with or without a list on screen). */
  loading: boolean;
  /** When `data` came from GitHub (ms), for "Updated 4 min ago". */
  at: number | null;
  /** Why the last ask failed while a kept list stays on screen; null when it didn't. */
  error: string | null;
  refresh: () => void;
}

type Kept = { data: ProjectPulls; at: number };

function readKept(): Map<string, Kept> {
  try {
    const raw = localStorage.getItem(STORE);
    const list = raw ? (JSON.parse(raw) as [string, Kept][]) : [];
    return new Map(Array.isArray(list) ? list.filter((e) => Array.isArray(e) && typeof e[0] === "string" && e[1]?.data && typeof e[1].at === "number") : []);
  } catch {
    return new Map();
  }
}

const kept = readKept();

function keep(folder: string, data: ProjectPulls, at: number) {
  kept.delete(folder);
  kept.set(folder, { data, at });
  while (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
  try {
    localStorage.setItem(STORE, JSON.stringify([...kept]));
  } catch {
    /* Storage full or off: it is still kept for as long as the window is open. */
  }
}

/** For tests: forget every kept list. */
export function forgetKeptPulls() {
  kept.clear();
  try {
    localStorage.removeItem(STORE);
  } catch {
    /* nothing kept */
  }
}

const failed = (e: unknown): ProjectPulls => ({ github: null, gh: "failed", error: String(e), viewer: null, default_branch: null, pulls: [], checkouts: [] });

export function useProjectPulls(folder: string | null): PullsView {
  const [got, setGot] = useState<{ folder: string; data: ProjectPulls; at: number } | null>(() => {
    const k = folder ? kept.get(folder) : undefined;
    return folder && k ? { folder, ...k } : null;
  });
  const [error, setError] = useState<{ folder: string; why: string } | null>(null);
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
          const at = Date.now();
          // Only a real list is kept: gh missing or logged out is said afresh each time.
          if (data.gh === "ready") keep(folder, data, at);
          setGot({ folder, data, at });
          setError(null);
        },
        (e) => {
          asking = false;
          if (!live) return;
          setLoading(false);
          // A kept list stays up (the Mac just woke, the network isn't back): the failure is said beside it, not in its place.
          const k = kept.get(folder);
          if (k) {
            setGot({ folder, ...k });
            setError({ folder, why: String(e) });
          } else setGot({ folder, data: failed(e), at: Date.now() });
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
  // Another project's chat: its own kept list until its own answer comes.
  const own = got && got.folder === folder ? got : folder && kept.has(folder) ? { folder, ...kept.get(folder)! } : null;
  return { data: own?.data ?? null, folder: own?.folder ?? null, loading, at: own?.at ?? null, error: error && error.folder === folder ? error.why : null, refresh };
}
