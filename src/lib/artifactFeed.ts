import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "../api";
import { themeVars, type ArtifactListing } from "./artifacts";
import { pageIsDark, usePrefersDark } from "./theme";

/**
 * What the page knows of each folder's artifacts, read once for everyone who shows them: the Threads pane has a picture on
 * every row that made something, and most of those rows share a folder.
 */
interface Feed {
  data: ArtifactListing | null;
  watchers: Set<() => void>;
  /** The newest read, so a slower, older one never lands over it. */
  latest: number;
  /** A read is about to go out; whoever asks before it does shares it. */
  asked: boolean;
}

const feeds = new Map<string, Feed>();

function load(folder: string): void {
  const feed = feeds.get(folder);
  if (!feed || feed.asked) return;
  feed.asked = true;
  queueMicrotask(() => {
    feed.asked = false;
    if (!feed.watchers.size) return;
    const mine = ++feed.latest;
    api.artifactsList(folder).then(
      (listing) => {
        if (feed.latest !== mine) return;
        feed.data = listing;
        feed.watchers.forEach((tell) => tell());
      },
      () => {},
    );
  });
}

// One listener for the window, however many pictures are up.
const loadAll = () => feeds.forEach((_, folder) => load(folder));

function watch(folder: string, tell: () => void): () => void {
  let feed = feeds.get(folder);
  if (!feed) {
    if (!feeds.size) window.addEventListener("focus", loadAll);
    feeds.set(folder, (feed = { data: null, watchers: new Set(), latest: 0, asked: false }));
  }
  const mine = feed;
  mine.watchers.add(tell);
  return () => {
    mine.watchers.delete(tell);
    if (mine.watchers.size || feeds.get(folder) !== mine) return;
    feeds.delete(folder);
    if (!feeds.size) window.removeEventListener("focus", loadAll);
  };
}

/**
 * The folder's artifacts, read when something that shows them opens, when the window comes back to the front (a file may have
 * been written meanwhile) and when `refreshKey` changes (Claude edited a file). Everyone showing the same folder shares one
 * read, and sees what the last one found at once.
 */
export function useArtifacts(folder: string, refreshKey: number | string) {
  const subscribe = useCallback((tell: () => void) => watch(folder, tell), [folder]);
  const data = useSyncExternalStore(subscribe, () => feeds.get(folder)?.data ?? null);
  const reload = useCallback(() => load(folder), [folder]);
  useEffect(reload, [reload, refreshKey]);
  return { data, reload };
}

// The theme as the backend last had it, sent once for everyone who draws an artifact.
const drawers = new Set<(stamp: number) => void>();
let stamp = 0;
let sent = "";
let watcher: MutationObserver | null = null;

function sendTheme(dark: boolean): void {
  const vars = themeVars(dark);
  const text = JSON.stringify(vars);
  // Only a real change loads the frames again (and loses what a page was showing).
  if (text === sent) return;
  sent = text;
  api.artifactsTheme(vars).then(
    () => {
      stamp++;
      drawers.forEach((tell) => tell(stamp));
    },
    () => {},
  );
}

/**
 * Sends the app's theme to the backend for `lantern.css`, now and whenever it changes, and counts the changes so the frames
 * load again with the new one.
 */
export function useArtifactTheme(): number {
  const dark = usePrefersDark();
  const [seen, setSeen] = useState(stamp);
  const first = useRef(true);
  useEffect(() => {
    drawers.add(setSeen);
    if (!watcher) {
      // The theme is data-theme, data-dark and data-palette on <html>, and the text size is in its style.
      watcher = new MutationObserver(() => sendTheme(pageIsDark()));
      watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-theme", "data-dark", "data-palette"] });
    }
    return () => {
      drawers.delete(setSeen);
      if (drawers.size) return;
      watcher?.disconnect();
      watcher = null;
      // Whoever draws next sends it again: it may have changed while nobody watched.
      sent = "";
    };
  }, []);
  useEffect(() => {
    sendTheme(dark);
    // It may have been counted between this one's first draw and now.
    if (first.current) setSeen(stamp);
    first.current = false;
  }, [dark]);
  return seen;
}
