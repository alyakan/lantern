import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { blobOf, type SentPicture } from "../lib/sentPictures";
import { useMenuKeys } from "./useMenuKeys";

export interface MenuAt {
  x: number;
  y: number;
  picture: NonNullable<SentPicture>;
}

/** The clipboard takes PNG only: anything else is redrawn as one. */
async function asPng(picture: NonNullable<SentPicture>): Promise<Blob> {
  const blob = blobOf(picture);
  if (picture.media_type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((png) => (png ? resolve(png) : reject(new Error("The picture couldn't be copied."))), "image/png"));
}

/**
 * Right click on a picture. The web view's own menu has no such items for a picture held in memory. `onFail` takes the
 * line to show where the person is looking when it couldn't be done: the menu has closed by then.
 */
export function PictureMenu({ at, onClose, onFail }: { at: MenuAt; onClose: () => void; onFail: (line: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  // What had the keyboard before the menu took it: it gets it back, so the viewer's keys go on working.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  const keys = useMenuKeys(true, root);
  useEffect(
    () => () => {
      // Only if nothing else has taken it since.
      if (!document.activeElement || document.activeElement === document.body) before?.focus({ preventScroll: true });
    },
    [before],
  );
  useEffect(() => {
    const away = (e: Event) => !root.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  const run = (action: () => void) => () => {
    action();
    onClose();
  };
  // The clipboard only takes a picture asked for in the click itself, so its bytes are promised.
  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(at.picture) })]);
    } catch {
      onFail("Couldn’t copy the picture.");
    }
  };
  const save = async () => {
    try {
      await api.savePicture({ media_type: at.picture.media_type, data: at.picture.data });
    } catch (e) {
      // The Mac's own words, where it says (a full disk, a folder that can't be written).
      onFail(typeof e === "string" ? `Couldn’t save the picture: ${e}` : "Couldn’t save the picture.");
    }
  };
  return (
    <div
      ref={root}
      className="menu picture-menu"
      role="menu"
      aria-label="Picture"
      // Kept inside the window.
      style={{ left: Math.min(at.x, window.innerWidth - 190), top: Math.min(at.y, window.innerHeight - 84) }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          onClose();
        } else keys.onKeyDown(e);
      }}
    >
      <button role="menuitem" className="menu-row" onClick={run(() => void copy())}>
        Copy Image
      </button>
      <button role="menuitem" className="menu-row" onClick={run(() => void save())}>
        Save Image As…
      </button>
    </div>
  );
}
