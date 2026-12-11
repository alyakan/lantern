/** The files a chat has changed, for a tablet's Changes pane: what its steps edited, one row per file, as the chat's own steps said. */
import type { RemoteChangedFile } from "../protocol/generated/RemoteChangedFile";
import type { RemoteChangeScope } from "../protocol/generated/RemoteChangeScope";
import type { Item } from "../sync/reducer";

export interface ChangedFile {
  path: string;
  /** The last part of the path. */
  name: string;
  /** The folder the file is in, up to three deep ("mobile/src/net", as the boards show it; empty for a bare name). */
  folder: string;
  added: number;
  removed: number;
  created: boolean;
  /** Removed by the change: the row strikes its name through. */
  deleted?: boolean;
  /** A file a link in the chat named that isn't one of the list's: shown, with no counts. */
  linked?: boolean;
}

const nameOf = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
const folderOf = (path: string) => path.split("/").filter(Boolean).slice(-4, -1).join("/");

/** One row per file the chat's steps edited, the most recently edited first; a file edited twice counts both, and counts as created if it was created. */
export function changedFiles(items: Item[]): ChangedFile[] {
  const byPath = new Map<string, ChangedFile>();
  for (const it of items) {
    if (it.kind !== "step") continue;
    for (const e of it.edits) {
      const was = byPath.get(e.path);
      // Moved to the end of the map, so the order is the order of the last edit.
      byPath.delete(e.path);
      byPath.set(e.path, { path: e.path, name: nameOf(e.path), folder: folderOf(e.path), added: (was?.added ?? 0) + e.added, removed: (was?.removed ?? 0) + e.removed, created: was?.created || e.created });
    }
  }
  return [...byPath.values()].reverse();
}

/** "3 files · +40 −12", or null when nothing was changed. */
export function changesLine(files: ChangedFile[]): string | null {
  if (files.length === 0) return null;
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  return `${files.length === 1 ? "1 file" : `${files.length} files`} · +${added} −${removed}`;
}

/**
 * The changed file a link in the chat names, or null when it names none of them. A link may give the path whole or from the
 * project's folder, so either may end the other (at a "/").
 */
export function changedFileOf(files: ChangedFile[], path: string): string | null {
  const ends = (long: string, short: string) => long === short || long.endsWith("/" + short.replace(/^\.?\//, ""));
  return files.find((f) => ends(f.path, path) || ends(path, f.path))?.path ?? null;
}

/** The Changes pane's views, as the Mac's Changes tab names them. */
export const SCOPES: { value: RemoteChangeScope; label: string }[] = [
  { value: "chat", label: "This chat" },
  { value: "uncommitted", label: "Uncommitted" },
  { value: "branch", label: "This branch" },
];

/** What a view says when it lists nothing. */
export const EMPTY_SCOPE: Record<RemoteChangeScope, string> = {
  chat: "Nothing changed in this chat yet.",
  uncommitted: "Nothing uncommitted.",
  branch: "This branch has no changes of its own yet.",
};

/** The Mac's list of a view, as the pane's rows: by path, as its Changes tab lists them. */
export function fromMac(files: RemoteChangedFile[]): ChangedFile[] {
  return files.map((f) => ({ path: f.path, name: nameOf(f.path), folder: folderOf(f.path), added: f.added, removed: f.removed, created: f.created, ...(f.deleted ? { deleted: true } : {}) }));
}

/** The rows, with a file a link named first when it isn't one of them (by the path it names in the list, if it is). */
export function withLinked(files: ChangedFile[], linked: string | null): ChangedFile[] {
  if (!linked || changedFileOf(files, linked)) return files;
  return [{ path: linked, name: nameOf(linked), folder: folderOf(linked), added: 0, removed: 0, created: false, linked: true }, ...files];
}

/** The Mac's list of what the chat changed (by path) in the order of the chat's own edits, newest first; what it adds (a script's edits) after them. */
export function inEditOrder(files: ChangedFile[], edits: ChangedFile[]): ChangedFile[] {
  const at = new Map(edits.map((f, i) => [f.path, i]));
  return [...files].sort((a, b) => (at.get(a.path) ?? edits.length) - (at.get(b.path) ?? edits.length));
}
