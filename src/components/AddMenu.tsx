import { useRef, useState } from "react";
import { useDismiss } from "../lib/useDismiss";
import { useMenuInside } from "../lib/useMenuInside";
import { PlusIcon } from "./icons";
import { useMenuKeys } from "./useMenuKeys";

interface Props {
  disabled?: boolean;
  /** Pictures chosen from the Mac. Absent when the provider takes none. */
  onPictures?: (files: File[]) => void;
  /** Types "@" or "/" in the box, which opens its list. */
  onType: (mark: "@" | "/") => void;
  /** Whether the provider has commands. */
  commands: boolean;
}

/** The message box's +: what can go in a message besides words, for those who don't know the keys for it. */
export function AddMenu({ disabled, onPictures, onType, commands }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const keys = useMenuKeys(open, root);
  const inside = useMenuInside(open);
  useDismiss(open, root, () => setOpen(false));
  const item = (label: string, key: string | null, run: () => void) => (
    <button
      role="menuitem"
      className="menu-row"
      onClick={() => {
        setOpen(false);
        run();
      }}
    >
      <span className="menu-row-title">{label}</span>
      {key && <span className="menu-row-meta">{key}</span>}
    </button>
  );
  return (
    <div className="add-menu-anchor" ref={root}>
      <button type="button" className="ghost add-button" aria-label="Add to the message" aria-haspopup="menu" aria-expanded={open} title="Add pictures, a file or a command" disabled={disabled} onClick={() => setOpen(!open)}>
        <PlusIcon />
      </button>
      {open && (
        <div className="menu add-menu" role="menu" aria-label="Add to the message" ref={inside.ref} style={inside.style} onKeyDown={keys.onKeyDown}>
          {onPictures && item("Add pictures…", null, () => files.current?.click())}
          {item("Mention a file", "@", () => onType("@"))}
          {commands && item("Use a command or skill", "/", () => onType("/"))}
        </div>
      )}
      {onPictures && (
        <input
          ref={files}
          type="file"
          accept="image/*"
          multiple
          hidden
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const chosen = Array.from(e.target.files ?? []);
            // The same picture can be chosen again.
            e.target.value = "";
            if (chosen.length > 0) onPictures(chosen);
          }}
        />
      )}
    </div>
  );
}
