import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { api } from "../api";
import { artifactUrl, BIG_TEXT, canAskAbout, plainParts, textParts, type Artifact, type ArtifactListing, type TextPart } from "../lib/artifacts";
import { useArtifacts, useArtifactTheme } from "../lib/artifactFeed";
import { ArtifactHead } from "./ArtifactHead";
import { ArtifactLibrary, FRESH, type LibraryLook } from "./ArtifactLibrary";
import { Md } from "./Md";
import { TabEmpty } from "./TabEmpty";

/** The artifact each folder was left on (none: its library), and what its library was left on, kept while the tab is away. */
const chosen = new Map<string, string>();
const looks = new Map<string, LibraryLook>();
/** The last request to bring one up: acted on once, however often the tab is opened again after it. */
let brought = 0;

/**
 * The folder's artifacts as a library, and the one picked from it full size. `open`: an artifact to bring up (Claude just wrote
 * it), or the library (null); `key` changes for every request. `busy`: Claude is in a turn in this chat. `onRefresh`: asks
 * Claude to gather an artifact's data again (absent: Claude isn't free to ask).
 */
export function ArtifactsTab({ folder, refreshKey, open, busy = false, onRefresh }: { folder: string; refreshKey: number; open?: { name: string | null; key: number } | null; busy?: boolean; onRefresh?: (name: string) => void }) {
  const { data, reload } = useArtifacts(folder, refreshKey);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const theme = useArtifactTheme();
  // The artifact Claude was asked to refresh, until the turn that does it ends.
  const [refreshing, setRefreshing] = useState<string | null>(null);
  // Who opened or closed it by hand has the focus follow; one Claude opens leaves it where it is.
  const byHand = useRef(false);
  const cameFrom = useRef<string | null>(null);
  // What was known of the folder when one was asked for: it may not have been written yet when that was read.
  const before = useRef<ArtifactListing | null>(null);
  const show = (name: string | null) => {
    if (name === null) chosen.delete(folder);
    else chosen.set(folder, name);
    before.current = data;
    redraw();
    // Its file may have changed, or gone, since the folder was read.
    if (name !== null) reload();
  };
  useLayoutEffect(() => {
    if (!open || open.key === brought) return;
    brought = open.key;
    byHand.current = false;
    cameFrom.current = null;
    if (open.name === null) looks.delete(folder);
    show(open.name);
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
  const name = chosen.get(folder) ?? null;
  if (name === null) {
    return (
      <ArtifactLibrary
        key={folder}
        folder={folder}
        listing={data}
        theme={theme}
        look={looks.get(folder) ?? FRESH}
        onLook={(look) => {
          const was = looks.get(folder) ?? FRESH;
          looks.set(folder, look);
          // Where it is scrolled to is only remembered: nothing drawn changes with it.
          if (was.query !== look.query || was.kind !== look.kind) redraw();
        }}
        back={cameFrom.current}
        onOpen={(picked) => {
          byHand.current = true;
          show(picked);
        }}
      />
    );
  }
  const current = data.items.find((a) => a.name === name) ?? null;
  return (
    <>
      <ArtifactHead
        key={folder}
        name={name}
        artifact={current}
        all={data.items}
        takeFocus={byHand.current}
        onBack={() => {
          cameFrom.current = name;
          show(null);
        }}
        onPick={show}
        refreshing={refreshing === name}
        onRefresh={
          onRefresh && current && canAskAbout(name)
            ? () => {
                setRefreshing(name);
                onRefresh(name);
              }
            : undefined
        }
        onReload={reload}
      />
      {current ? (
        <Viewer key={`${folder}\n${name}`} folder={folder} artifactKey={data.key} scripts={data.scripts} artifact={current} theme={theme} />
      ) : (
        <div className="artifact-body">{data === before.current ? <div className="tests-note dash-loading">Loading…</div> : <TabEmpty title="This artifact is gone">{`${name} isn't in this folder's artifacts any more. It may have been deleted or renamed.`}</TabEmpty>}</div>
      )}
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
  if (!text.ok) return <div className="artifact-body tests-note dash-loading">{text.text}</div>;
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
