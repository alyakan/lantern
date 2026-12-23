/**
 * The pictures of sent messages, for drawing them. One just sent from this window is here already; any other is read from
 * the chat's transcript by its message's id (see src-tauri/src/pictures.rs). Held up to a budget: past it, the ones that
 * are off screen are let go, and read again when they come back.
 */
import { api } from "../api";
import type { PastedImage } from "./images";

/** A picture that can be drawn (`url`), with its bytes for copying and saving. Null: it isn't fit to show. */
export type SentPicture = (PastedImage & { url: string }) | null;

/** The most that is held, in base64 characters (about 36 MB of picture files). */
export const BUDGET = 48 * 1024 * 1024;

type Get = (slot: string, record: string) => Promise<(PastedImage | null)[] | null>;

/** The transcript was read and has no such message (not yet written, or joined into a later one). */
export class NotThere extends Error {}

/** By message id, the least recently used first. */
const kept = new Map<string, SentPicture[]>();
/** How many tiles on screen are drawing each. */
const held = new Map<string, number>();
const reading = new Map<string, Promise<SentPicture[]>>();

const size = (pictures: SentPicture[]) => pictures.reduce((all, p) => all + (p?.data.length ?? 0), 0);

/** A picture's bytes as a file. Throws on what isn't base64. */
export function blobOf({ media_type, data }: PastedImage): Blob {
  const raw = atob(data);
  // A plain loop: a callback per byte takes a second over a few megabytes.
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: media_type });
}

/** A blob URL, which the web view can let go of; a data URL where there are none (tests). */
function urlOf(picture: PastedImage): string {
  const { media_type, data } = picture;
  if (typeof URL.createObjectURL === "function") {
    try {
      return URL.createObjectURL(blobOf(picture));
    } catch {
      // Not base64: the image element says it can't draw it.
    }
  }
  return `data:${media_type};base64,${data}`;
}

function free(pictures: SentPicture[]) {
  for (const p of pictures) if (p?.url.startsWith("blob:")) URL.revokeObjectURL(p.url);
}

function trim() {
  let total = [...kept.values()].reduce((all, p) => all + size(p), 0);
  // The newest one stays, whatever its size: it is being asked for.
  for (const [record, pictures] of [...kept].slice(0, -1)) {
    if (total <= BUDGET) return;
    if (held.get(record)) continue;
    kept.delete(record);
    free(pictures);
    total -= size(pictures);
  }
}

function put(record: string, images: (PastedImage | null)[]): SentPicture[] {
  const pictures = images.map((image) => (image ? { media_type: image.media_type, data: image.data, url: urlOf(image) } : null));
  free(kept.get(record) ?? []);
  kept.delete(record);
  kept.set(record, pictures);
  trim();
  return pictures;
}

/** The pictures this window has just sent with the message `record`. */
export function keepSent(record: string, images: PastedImage[]): void {
  put(record, images);
}

export function peekSent(record: string): SentPicture[] | undefined {
  const pictures = kept.get(record);
  if (pictures) {
    kept.delete(record);
    kept.set(record, pictures);
  }
  return pictures;
}

export function fetchSent(slot: string, record: string, get: Get = api.messagePictures): Promise<SentPicture[]> {
  const have = peekSent(record);
  if (have) return Promise.resolve(have);
  let pending = reading.get(record);
  if (!pending) {
    pending = get(slot, record)
      .then((images) => {
        if (!images) throw new NotThere();
        return put(record, images);
      })
      .finally(() => reading.delete(record));
    reading.set(record, pending);
  }
  return pending;
}

/** Keeps the pictures of `record` while something draws them. Returns the release. */
export function holdSent(record: string): () => void {
  held.set(record, (held.get(record) ?? 0) + 1);
  return () => {
    const left = (held.get(record) ?? 1) - 1;
    if (left > 0) held.set(record, left);
    else held.delete(record);
  };
}

/** Everything let go (tests). */
export function forgetSent(): void {
  for (const pictures of kept.values()) free(pictures);
  kept.clear();
  held.clear();
  reading.clear();
}
