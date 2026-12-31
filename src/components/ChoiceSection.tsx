import { useState } from "react";

interface Props {
  /** What is chosen here: "Provider", "Account". */
  name: string;
  options: { id: string; name: string; hint?: string }[];
  chosen: string;
  onPick: (id: string) => void;
  /** What choosing does, said over the options. */
  note?: string;
  /** Why it can't be changed now: the row stays, and says it. */
  off?: string;
}

/**
 * One choice folded into a row of a menu ("Account  Personal"): the row opens its options under it, in the same menu, so the
 * arrow keys go on into them.
 */
export function ChoiceSection({ name, options, chosen, onPick, note, off }: Props) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.id === chosen) ?? options[0];
  return (
    <>
      <button role="menuitem" className="menu-row choice-row" aria-expanded={open && !off} aria-disabled={!!off} title={off} onClick={() => !off && setOpen(!open)}>
        <span className="menu-row-title">{name}</span>
        <span className="menu-row-meta">{off ?? current.name}</span>
        <span className={`chev${open && !off ? " down" : ""}`} aria-hidden />
      </button>
      {open && !off && (
        <div role="group" aria-label={name} className="choice-options">
          {note && <div className="menu-note">{note}</div>}
          {options.map((o) => (
            <button key={o.id || "default"} role="menuitemradio" aria-checked={o.id === current.id} className={`menu-row${o.id === current.id ? " current" : ""}`} onClick={() => onPick(o.id)}>
              <span className="menu-row-title">{o.name}</span>
              {o.hint && <span className="menu-row-meta">{o.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
