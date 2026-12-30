import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { artifactTitle, artifactUrl, BIG_TEXT, canAskAbout, plainParts, textParts, themeVars, type Artifact, type ArtifactListing, type TextPart } from "../lib/artifacts";
import { usePrefersDark } from "../lib/theme";
import { relativeTime } from "../lib/time";
import { Md } from "./Md";
import { TabEmpty } from "./TabEmpty";

/**
 * The folder's artifacts, read when the tab opens, when the window comes back to the front (a file may have been written
 * meanwhile) and when `refreshKey` changes (Claude edited a file).
 */
export function useArtifacts(folder: string, refreshKey: number | string) {
  const [data, setData] = useState<(ArtifactListing & { folder: string }) | null>(null);
  const latest = useRef(0);
  const load = useCallback(() => {
    const mine = ++latest.current;
    // A slower, older read never lands over a newer one.
    api.artifactsList(folder).then(
      (listing) => latest.current === mine && setData({ ...listing, folder }),
      () => {},
    );
  }, [folder]);
  useEffect(() => {
    load();
  }, [load, refreshKey]);
  useEffect(() => {
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  return { data: data?.folder === folder ? data : null, reload: load };
}

/**
 * Sends the app's theme to the backend for `lantern.css`, now and whenever it changes, and counts the changes so the frame
 * loads again with the new one.
 */
export function useArtifactTheme(): number {
  const dark = usePrefersDark();
  const [stamp, setStamp] = useState(0);
  const sent = useRef("");
  useEffect(() => {
    const send = () => {
      const vars = themeVars(dark);
      const text = JSON.stringify(vars);
      // Only a real change loads the frame again (and loses what the page was showing).
      if (text === sent.current) return;
      sent.current = text;
      api.artifactsTheme(vars).then(() => setStamp((n) => n + 1), () => {});
    };
    send();
    // The theme is data-theme and data-dark on <html>, and the text size is in its style.
    const watch = new MutationObserver(send);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-theme", "data-dark"] });
    return () => watch.disconnect();
  }, [dark]);
  return stamp;
}

/** Which artifact each folder was left on, kept while the tab is away. */
const chosen = new Map<string, string>();
/** The last request to bring one up: acted on once, however often the tab is opened again after it. */
let brought = 0;

/**
 * `open`: an artifact to bring up (Claude just wrote it); `key` changes for every request. `busy`: Claude is in a turn in
 * this chat. `onRefresh`: asks Claude to gather an artifact's data again (absent: Claude isn't free to ask).
 */
export function ArtifactsTab({ folder, refreshKey, open, busy = false, onRefresh }: { folder: string; refreshKey: number; open?: { name: string; key: number } | null; busy?: boolean; onRefresh?: (name: string) => void }) {
  const { data, reload } = useArtifacts(folder, refreshKey);
  const [picked, setPicked] = useState<string | null>(() => chosen.get(folder) ?? null);
  const theme = useArtifactTheme();
  // The artifact Claude was asked to refresh, until the turn that does it ends.
  const [refreshing, setRefreshing] = useState<string | null>(null);
  useEffect(() => {
    if (!open || open.key === brought) return;
    brought = open.key;
    chosen.set(folder, open.name);
    setPicked(open.name);
    reload();
  }, [open?.key]);
  // A turn ended: read again, since Claude may have rewritten an artifact with a script, which isn't an edit the app sees.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) {
      setRefreshing(null);
      reload();
    }
    wasBusy.current = busy;
  }, [busy]);
  if (!data) return <div className="tests-note dash-loading">Loading…</div>;
  if (data.items.length === 0) return <ArtifactsEmpty />;
  const current = data.items.find((a) => a.name === picked) ?? data.items[0];
  const pick = (name: string) => {
    chosen.set(folder, name);
    setPicked(name);
  };
  return (
    <>
      <div className="dash-head">
        <div className="dash-head-text">
          {data.items.length > 1 ? (
            <select className="dash-pick" aria-label="Artifact" value={current.name} onChange={(e) => pick(e.target.value)}>
              {data.items.map((a) => (
                <option key={a.name} value={a.name}>
                  {artifactTitle(a.name)}
                </option>
              ))}
            </select>
          ) : (
            <span className="dash-head-title">{artifactTitle(current.name)}</span>
          )}
          <span className="dash-bar-file">
            {current.name} · {relativeTime(current.modified)}
          </span>
        </div>
        {refreshing === current.name ? (
          <span className="tests-note artifact-refreshing" role="status">
            Refreshing…
          </span>
        ) : (
          onRefresh && canAskAbout(current.name) && (
            <button
              className="ghost artifact-refresh"
              onClick={() => {
                setRefreshing(current.name);
                onRefresh(current.name);
              }}
              title="Ask Claude in this chat to gather this artifact's data again and rewrite it; it shows again when Claude is done"
            >
              Refresh data
            </button>
          )
        )}
        <button className="ghost dash-reload" aria-label="Reload" onClick={reload} title="Read the artifacts folder and this artifact again">
          ↻
        </button>
      </div>
      <Viewer key={`${folder}\n${current.name}`} folder={folder} artifactKey={data.key} scripts={data.scripts} artifact={current} theme={theme} />
    </>
  );
}

function Viewer({ folder, artifactKey, scripts, artifact, theme }: { folder: string; artifactKey: string; scripts: boolean; artifact: Artifact; theme: number }) {
  if (artifact.kind === "html" || artifact.kind === "svg") {
    return (
      <div className="artifact-body">
        {!scripts && artifact.kind === "html" && <div className="tests-note">This page's scripts are off: Lantern couldn't switch off the parts of WebKit (WebRTC, preconnect) they could reach the internet through.</div>}
        {/* Scripts run, with an opaque origin: no app, no files, no network (the scheme's own policy), no popups, forms or navigating the app. */}
        <iframe className="artifact-frame" title={artifact.name} sandbox={scripts ? "allow-scripts" : ""} referrerPolicy="no-referrer" src={artifactUrl(artifactKey, artifact.name, artifact.modified * 1000 + theme)} />
      </div>
    );
  }
  return <TextArtifact folder={folder} artifact={artifact} />;
}

/** Markdown and Mermaid are drawn by the app itself, as the chat draws them. */
function TextArtifact({ folder, artifact }: { folder: string; artifact: Artifact }) {
  const [text, setText] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    api.artifactsRead(folder, artifact.name).then(
      (t) => live && setText({ ok: true, text: t }),
      (e) => live && setText({ ok: false, text: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [folder, artifact.name, artifact.modified]);
  // A long one is drawn a part at a time; a long diagram isn't drawn at all, only its source shown.
  const parts = useMemo(() => (text?.ok && text.text.length > BIG_TEXT ? (artifact.kind === "mermaid" ? plainParts(text.text) : textParts(text.text)) : null), [text, artifact.kind]);
  if (!text) return <div className="tests-note dash-loading">Loading…</div>;
  if (!text.ok) return <div className="tests-note">{text.text}</div>;
  if (parts) {
    return (
      <div className="artifact-body artifact-text">
        {artifact.kind === "mermaid" && <div className="tests-note">Too big to draw as a diagram. Here is its source.</div>}
        <div className="msg assistant">
          <Parts parts={parts} />
        </div>
      </div>
    );
  }
  const source = artifact.kind === "mermaid" ? "```mermaid\n" + text.text + "\n```" : text.text;
  // In a message's class, as the Markdown preview is: the chat's Markdown styles are scoped to it, and without them a code block's
  // long lines were cut off by its frame instead of scrolling sideways (and it had no padding or ground of its own).
  return (
    <div className="artifact-body artifact-text">
      <div className="msg assistant">
        <Md>{source}</Md>
      </div>
    </div>
  );
}

/** A long text's parts: more are drawn as the end of what is drawn comes near, or when asked for. */
function Parts({ parts }: { parts: TextPart[] }) {
  const [shown, setShown] = useState(1);
  const end = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const at = end.current;
    if (!at || typeof IntersectionObserver === "undefined") return;
    // Watched from the box that scrolls, so the margin reaches below what is in view.
    const watch = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && setShown((n) => n + 1), { root: at.closest(".artifact-text"), rootMargin: "1200px" });
    watch.observe(at);
    return () => watch.disconnect();
  }, [shown, parts]);
  return (
    <>
      {parts.slice(0, shown).map((part, i) => (
        <div key={i} className="artifact-part">
          {part.plain ? <pre>{part.text}</pre> : <Md>{part.text}</Md>}
        </div>
      ))}
      {shown < parts.length && (
        <button ref={end} className="ghost artifact-more" onClick={() => setShown((n) => n + 1)}>
          Show more
        </button>
      )}
    </>
  );
}

function ArtifactsEmpty() {
  return (
    <TabEmpty title="Artifacts">
      <p>Artifacts are pages Claude makes to show you something: an architecture map, a flow, a chart, a report.</p>
      <p>Ask Claude for one (for example, “draw the auth flow as an artifact”). It is saved in .lantern/artifacts/ in this folder and opens here. Pages run in a sandbox with no network and no access to Lantern or your files.</p>
    </TabEmpty>
  );
}
