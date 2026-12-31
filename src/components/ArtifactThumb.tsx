import { useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import { ARTIFACTS_DIR, artifactUrl, titleOf, type Artifact, type ArtifactListing } from "../lib/artifacts";
import { useArtifacts, useArtifactTheme } from "../lib/artifactFeed";
import { usePersistentState } from "../lib/layout";
import { shortAgo } from "../lib/time";
import type { ThreadRow } from "../lib/threads";
import { Md } from "./Md";
import { FoldHead } from "./FoldHead";

/** A page bigger than this gets no preview: the whole of it would be read and held for a picture the size of a stamp. */
const BIG_PAGE = 4_000_000;
/** The most of a Markdown artifact that is drawn: more than a preview has room for. */
const TEXT = 1_200;
/** How many artifacts the strip shows before View all. */
const STRIP = 2;

/** The start of a text artifact, cut at the end of a line; a diagram whole, since half of one doesn't draw. */
const opening = (text: string, whole: boolean) => (whole || text.length <= TEXT ? text : text.slice(0, Math.max(text.lastIndexOf("\n", TEXT), 0) || TEXT));

/**
 * A small picture of an artifact: the page itself, drawn small. It is only looked at: its scripts never run here, so a page a
 * script draws shows what it holds without it. `none` is shown where there is no picture (too big, or its file is gone). `lazy`:
 * the browser waits until it is on screen; without it, whoever draws it decides when. Until there is something to see, it has the class `coming`.
 */
export function Mini({ folder, artifactKey, artifact, theme, none = <span className="thumb-none">No preview</span>, lazy = true }: { folder: string; artifactKey: string; artifact: Artifact; theme: number; none?: ReactNode; lazy?: boolean }) {
  const page = artifact.kind === "html" || artifact.kind === "svg";
  const [text, setText] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const big = artifact.size > (page ? BIG_PAGE : artifact.kind === "mermaid" ? 20_000 : 500_000);
  useEffect(() => {
    if (page || big) return;
    let live = true;
    api.artifactsRead(folder, artifact.name).then((t) => live && (setText(t), setGone(false)), () => live && setGone(true));
    return () => {
      live = false;
    };
  }, [folder, artifact.name, artifact.modified, page, big]);
  if (big || gone) return none;
  if (page) return <iframe className={`thumb-page${loaded ? "" : " coming"}`} title="" tabIndex={-1} loading={lazy ? "lazy" : undefined} sandbox="" referrerPolicy="no-referrer" onLoad={() => setLoaded(true)} src={artifactUrl(artifactKey, artifact.name, artifact.modified * 1000 + theme)} />;
  if (text === null) return null;
  const start = opening(text, artifact.kind === "mermaid");
  return (
    <div className="thumb-page thumb-text msg assistant">
      <Md>{artifact.kind === "mermaid" ? "```mermaid\n" + start + "\n```" : start}</Md>
    </div>
  );
}

/** The chat's artifacts, newest first, as a strip of small pictures that open them; nothing until there is one. */
export function ArtifactStrip({ folder, refreshKey, now, onOpen }: { folder: string; refreshKey: number; now: number; onOpen: (name: string | null) => void }) {
  const { data } = useArtifacts(folder, refreshKey);
  const theme = useArtifactTheme();
  const [open, setOpen] = usePersistentState("threads.artifacts", true);
  if (!data?.items.length) return null;
  return (
    <section className="tp-group" aria-label="Artifacts">
      <FoldHead open={open} onToggle={() => setOpen(!open)}>
        Artifacts
      </FoldHead>
      {open && (
        <div className="tp-strip">
          {data.items.slice(0, STRIP).map((a) => (
            <div key={a.name} className="tp-artifact">
              <div className="thumb" aria-hidden="true" inert>
                <Mini folder={folder} artifactKey={data.key} artifact={a} theme={theme} />
              </div>
              <div className="tp-artifact-foot">
                <span className="tp-artifact-name">{titleOf(a)}</span>
                <span className="tp-age">{shortAgo(a.modified, now)}</span>
              </div>
              {/* Over the picture rather than round it: a page has buttons of its own. */}
              <button type="button" className="tp-artifact-open" aria-label={`Open ${titleOf(a)}`} title={a.name} onClick={() => onOpen(a.name)} />
            </div>
          ))}
          <button type="button" className="tp-artifact all" onClick={() => onOpen(null)}>
            View all
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Under a thread's row, what it made last: the first of the pictures it asks about, else its newest artifact. Nothing at all
 * when it made none, or when the file is gone. The folder is read again when the thread changes an artifact, and when its turn
 * begins or ends (a script it ran may have written one), not at each of its steps.
 */
export function ThreadThumb({ row }: { row: ThreadRow }) {
  if (row.picture) return <PictureThumb slot={row.slot} id={row.picture} name={row.name} />;
  if (!row.artifact) return null;
  const busy = row.status === "working" || row.status === "starting";
  return <PageThumb folder={row.artifact.folder} name={row.artifact.name} refreshKey={`${row.artifactEdit ?? ""} ${busy}`} />;
}

function PageThumb({ folder, name, refreshKey }: { folder: string; name: string; refreshKey: string }) {
  const { data } = useArtifacts(folder, refreshKey);
  const theme = useArtifactTheme();
  const artifact = data?.items.find((a) => a.name === name);
  return artifact ? <Page folder={folder} listing={data!} artifact={artifact} theme={theme} /> : null;
}

function Page({ folder, listing, artifact, theme }: { folder: string; listing: ArtifactListing; artifact: Artifact; theme: number }) {
  return (
    <div className="tp-thumb" role="img" aria-label={`Preview of ${titleOf(artifact)}`} title={`${ARTIFACTS_DIR}/${artifact.name}`}>
      <div className="thumb" inert>
        <Mini folder={folder} artifactKey={listing.key} artifact={artifact} theme={theme} />
      </div>
    </div>
  );
}

function PictureThumb({ slot, id, name }: { slot: string; id: string; name: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    api.permissionImage(slot, id, 0).then((p) => live && setSrc(`data:${p.media_type};base64,${p.data}`), () => {});
    return () => {
      live = false;
    };
  }, [slot, id]);
  return src ? (
    <div className="tp-thumb">
      <img className="thumb" src={src} alt={`The first picture ${name} asks about`} />
    </div>
  ) : null;
}
