import { getCurrentWebview } from "@tauri-apps/api/webview";
import { shrinkImage, TOO_MANY, type PastedImage } from "./images";
import { blobOf } from "./sentPictures";

/**
 * Files dropped on the window: their paths go into the box, as dropping them into a terminal running Claude Code does,
 * and Claude reads them (its Read tool takes images and PDFs as well as text).
 */

/** A path as the box puts it: as it is, or in single quotes when it has a space or a character a shell would read. */
export function quotePath(path: string): string {
  return /^[\w@%+=:,./~-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}

/**
 * `text` with `paths` put in place of the selection `from`..`to`, separated from each other and from the words around
 * them by a space, and where the caret goes after them.
 */
export function insertPaths(text: string, from: number, to: number, paths: string[]): { text: string; caret: number } {
  const before = text.slice(0, from);
  const after = text.slice(to);
  const lead = before === "" || /\s$/.test(before) ? "" : " ";
  const inserted = lead + paths.map(quotePath).join(" ") + (/^\s/.test(after) ? "" : " ");
  return { text: before + inserted + after, caret: before.length + inserted.length };
}

/** Where in the window a drag is, in the page's own pixels. */
export interface DropPoint {
  x: number;
  y: number;
}

/** Whether a dropped path is meant as a picture, by its name: the backend then reads it (see src-tauri/src/pictures.rs). */
export const isPicturePath = (path: string) => /\.(png|jpe?g|gif|webp|heic|heif|avif|tiff?)$/i.test(path);

/** A dropped file the backend looked at: a picture (its bytes, as they are), one it couldn't read, or any other file. */
export type DroppedFile = { path: string; name: string } & ({ kind: "picture"; media_type: string; data: string } | { kind: "unreadable" } | { kind: "file" } | { kind: "over_limit" });

/**
 * What was dropped or pasted on a box that had gone by the time it was read: the box now on screen for that chat takes
 * it, or the chat's draft when there is none.
 */
export interface LateDrop {
  paths: string[];
  pictures: PastedImage[];
  /** The line about what couldn't be added, for a box to show. */
  note?: string;
}

/** What to say of a late drop: its own line, and that there were too many when `leftOut` of its pictures found no room. */
export const lateNote = ({ note = "" }: LateDrop, leftOut: number): string => (leftOut > 0 && !note.includes(TOO_MANY) ? [note, TOO_MANY].filter(Boolean).join(" ") : note);

/** The line about pictures that couldn't be added: those that couldn't be read, and whether some found no room. */
export const notAdded = (unreadable: string[], over: boolean): string => [unreadable.length > 0 ? `Couldn’t read ${unreadable.join(" and ")}.` : "", over ? TOO_MANY : ""].filter(Boolean).join(" ");

/**
 * What a drop comes to when there is no box to take it: its pictures read and made ready to send, anything else by its
 * path. `take` asks the Mac for what was dropped, and is called at once: the next drop replaces what it holds.
 */
export async function readDrop(paths: string[], takesPictures: boolean, take: () => Promise<DroppedFile[]>): Promise<LateDrop> {
  const asPaths = { paths, pictures: [] };
  if (!takesPictures || !paths.some(isPicturePath)) return asPaths;
  const files = await take().catch(() => []);
  if (files.length === 0) return asPaths;
  const found = files.flatMap((f) => (f.kind === "picture" ? [f] : []));
  const ready = await Promise.all(found.map((f) => shrinkImage(blobOf(f)).catch(() => null)));
  const unreadable = [...files.filter((f) => f.kind === "unreadable"), ...found.filter((_, i) => !ready[i])].map((f) => f.name);
  const note = notAdded(unreadable, files.some((f) => f.kind === "over_limit"));
  return { paths: files.filter((f) => f.kind === "file").map((f) => f.path), pictures: ready.filter((p): p is PastedImage => !!p), ...(note ? { note } : {}) };
}

export interface FileDrop {
  /** Files are being dragged over the window (true), or left it (false). */
  over: (on: boolean, at?: DropPoint) => void;
  drop: (paths: string[], at?: DropPoint) => void;
}

/**
 * Listens for files dropped on the window. The app's web view hands drops to Tauri, which gives their paths (a page's
 * own drop event has no path); outside the app (the dev mock, tests) there is nothing to listen to. Returns a stop.
 */
export function onFileDrop(handler: FileDrop): () => void {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return () => {};
  let stop: (() => void) | null = null;
  let stopped = false;
  getCurrentWebview()
    .onDragDropEvent(({ payload }) => {
      // (On macOS the position is in points, the page's own pixels, whatever its type says.)
      if (payload.type === "enter" || payload.type === "over") handler.over(true, payload.position);
      else if (payload.type === "leave") handler.over(false);
      else {
        handler.over(false);
        if (payload.paths.length > 0) handler.drop(payload.paths, payload.position);
      }
    })
    .then(
      (unlisten) => (stopped ? unlisten() : (stop = unlisten)),
      () => {},
    );
  return () => {
    stopped = true;
    stop?.();
  };
}
