/**
 * Pictures pasted into the box, as Claude Code's terminal takes them: each shows in the text as `[Image #1]` and goes to
 * Claude as an image of its own with the message. A picture is shrunk before it goes (the backend takes 3 MB a picture,
 * 4 a message, as from a phone: see remote::protocol::check_images).
 */

export interface PastedImage {
  /** "image/png" or "image/jpeg". */
  media_type: string;
  /** Its bytes in base64, without a data: prefix. */
  data: string;
}

/** How many pictures a message carries at most (remote::protocol::IMAGES_MAX). */
export const IMAGES_MAX = 4;
/** Said when more were added than that. */
export const TOO_MANY = `A message carries ${IMAGES_MAX} pictures at most. The first ${IMAGES_MAX} were added.`;
/** The longest side a picture is sent at: Claude scales anything bigger down to about this anyway. */
export const LONG_SIDE = 1568;
/** Kept under a quarter of the backend's 5 MB a message (which is also under its 3 MB a picture), in base64 characters:
 * a message of IMAGES_MAX pictures is never refused as too big together. */
const DATA_MAX = Math.floor((((5 << 20) / IMAGES_MAX) * 4) / 3) - 1024;

/**
 * A message to send again with `images`: its tokens take them in order under new numbers from `from`, so none takes the
 * place of a picture another message holds, and those with no token (a phone's) are named after the words.
 */
export function renumbered(text: string, images: PastedImage[], from: number): { text: string; pictures: Record<number, PastedImage> } {
  const pictures: Record<number, PastedImage> = {};
  let used = 0;
  const next = () => {
    const n = from + used;
    pictures[n] = images[used++];
    return imageToken(n);
  };
  let named = text.replace(/\[Image #(\d+)\]/g, (_, n) => (used < images.length ? next() : `(Image #${n})`));
  while (used < images.length) named = `${named} ${next()}`.trimStart();
  return { text: named, pictures };
}

/**
 * `text` without the tokens whose pictures are `held`, as the box shows it: those are drawn as pictures. A token with no
 * picture here stays, so the box can say the picture is missing.
 */
export function unpictured(text: string, held: Record<number, PastedImage>): string {
  const left = text.replace(/[ \t]?\[Image #(\d+)\]/g, (token, n) => (held[Number(n)] ? "" : token));
  return left === text ? text : left.replace(/^[ \t\n]+|[ \t\n]+$/g, "");
}

/** `text` naming every picture `held` that it doesn't name yet, after its words: as it is sent, and saved as a draft. */
export function withTokens(text: string, held: Record<number, PastedImage>): string {
  const unnamed = Object.keys(held).map(Number).filter((n) => !text.includes(imageToken(n))).map(imageToken);
  if (unnamed.length === 0) return text;
  return `${text}${text && !/\s$/.test(text) ? " " : ""}${unnamed.join(" ")}`;
}

/** A message's words, without the `[Image #n]` that stand for pictures drawn beside them. */
export const wordsOf = (text: string) => text.replace(/[ \t]?\[Image #\d+\]/g, "").trim();

/** What a picture shows as in the box: `[Image #2]`. */
export const imageToken = (n: number) => `[Image #${n}]`;

/** The next free picture number: one past the highest that's in the box or kept. */
export function nextImage(text: string, kept: Record<number, PastedImage>): number {
  const inText = [...text.matchAll(/\[Image #(\d+)\]/g)].map((m) => Number(m[1]));
  return Math.max(0, ...inText, ...Object.keys(kept).map(Number)) + 1;
}

/** The kept pictures whose token is still in `text`, in the order they appear there (one deleted from the box isn't sent). */
export function imagesIn(text: string, kept: Record<number, PastedImage>): PastedImage[] {
  const seen = new Set<number>();
  const out: PastedImage[] = [];
  for (const m of text.matchAll(/\[Image #(\d+)\]/g)) {
    const n = Number(m[1]);
    if (kept[n] && !seen.has(n)) {
      seen.add(n);
      out.push(kept[n]);
    }
  }
  return out;
}

/** The highest picture number any of `texts` names (0 for none): a new picture is numbered past it, so a token in an old
 * message never comes to name a picture pasted later. */
export function highestImage(texts: string[]): number {
  let highest = 0;
  for (const text of texts) for (const m of text.matchAll(/\[Image #(\d+)\]/g)) highest = Math.max(highest, Number(m[1]));
  return highest;
}

/** The kept pictures `text` names, by their number: what a message that waits takes with it. */
export function picturesIn(text: string, kept: Record<number, PastedImage>): Record<number, PastedImage> {
  const out: Record<number, PastedImage> = {};
  for (const m of text.matchAll(/\[Image #(\d+)\]/g)) {
    const n = Number(m[1]);
    if (kept[n]) out[n] = kept[n];
  }
  return out;
}

/**
 * `text` with each token that isn't one of the message's `own` pictures reworded, so it can never take a picture that
 * another message holds (`held`; left out: whatever is held, as for a message whose pictures were never here).
 */
export function disown(text: string, own: Record<number, PastedImage>, held?: Record<number, PastedImage>): string {
  return text.replace(/\[Image #(\d+)\]/g, (token, n) => (!own[Number(n)] && (!held || held[Number(n)]) ? `(Image #${n})` : token));
}

/** How many of `texts`, from the first, can be joined into one message: as many as their pictures allow, and at least one. */
export function batchOf(texts: string[], kept: Record<number, PastedImage>): number {
  let count = 0;
  let pictures = 0;
  for (const text of texts) {
    pictures += imagesIn(text, kept).length;
    if (count > 0 && pictures > IMAGES_MAX) break;
    count += 1;
  }
  return count;
}

/** The size a picture is drawn at: as it is, or scaled so its long side is `LONG_SIDE`. */
export function fitted(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, LONG_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A pasted picture made ready to send: scaled down, as PNG, or as JPEG when the PNG would be too big. Null if it can't be. */
export async function shrinkImage(blob: Blob): Promise<PastedImage | null> {
  try {
    const bitmap = await createImageBitmap(blob);
    const { width, height } = fitted(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    for (const [type, quality] of [["image/png", undefined], ["image/jpeg", 0.85], ["image/jpeg", 0.6]] as const) {
      const data = canvas.toDataURL(type, quality).split(",")[1] ?? "";
      if (data && data.length <= DATA_MAX) return { media_type: type, data };
    }
    return null;
  } catch {
    return null;
  }
}
