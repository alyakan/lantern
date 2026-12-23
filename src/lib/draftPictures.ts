/**
 * The pictures of each chat's unsent text, kept so a restart of Lantern doesn't lose them. A sent picture is in Claude
 * Code's transcript; one that hasn't gone is nowhere else. They are too big for localStorage, so IndexedDB holds them.
 */
import { picturesIn, type PastedImage } from "./images";
import type { SavedChat } from "./restore";

/** By chat (see draftKey), then by the `[Image #n]` in its text. */
export type KeptPictures = Record<string, Record<number, PastedImage>>;

/** What a saved chat's pictures are kept under: its conversation, or for one that has none yet, the id it was saved with
 * (one saved before there were such ids: its folder and text). */
export const draftKey = (c: SavedChat): string => c.sessionId ?? c.draftId ?? `${c.folder}\n${c.draft}`;

/** What to keep: for each chat saved with text that names pictures it has (`known`), those pictures. */
export function picturesToKeep(chats: { saved: SavedChat; known: Record<number, PastedImage> }[]): KeptPictures {
  const kept: KeptPictures = {};
  for (const { saved, known } of chats) {
    const named = picturesIn(saved.draft, known);
    if (Object.keys(named).length > 0) kept[draftKey(saved)] = named;
  }
  return kept;
}

/** Changes whenever what is kept does, without comparing megabytes: a picture's length and its last bytes tell it apart. */
export function picturesSignature(kept: KeptPictures): string {
  return Object.entries(kept)
    .map(([key, pictures]) => `${key}\u0000${Object.entries(pictures).map(([n, p]) => `${n}:${p.data.length}:${p.data.slice(-24)}`).join(",")}`)
    .sort()
    .join("\u0001");
}

const STORE = "kept";
const KEY = "draftPictures";

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    const request = indexedDB.open("lantern", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    const transaction = db.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => resolve(null);
  }).finally(() => db.close()) as Promise<T | null>;
}

/** What was kept at the last save. Nothing, if it can't be read: the box then says which pictures are missing. */
export async function loadKeptPictures(): Promise<KeptPictures> {
  return ((await run("readonly", (store) => store.get(KEY))) as KeptPictures | undefined) ?? {};
}

export async function saveKeptPictures(kept: KeptPictures): Promise<void> {
  await run("readwrite", (store) => store.put(kept, KEY));
}
