import { Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useDismiss } from "../lib/useDismiss";

interface Option {
  value: string;
  label: string;
  disabled: boolean;
  title?: string;
}

/** A longer list than this gets a search box. */
export const SEARCH_FROM = 12;
/** Letters typed within this of each other are one word to jump to. */
const TYPING_MS = 700;
const MARGIN = 8;
const GAP = 6;

const textOf = (node: ReactNode): string => Children.toArray(node).map((n) => (typeof n === "string" || typeof n === "number" ? String(n) : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : "")).join("");

/** The <option>s among the children, as a <select> reads them: one with no value of its own is its text. */
function optionsOf(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap((n): Option[] => {
    if (!isValidElement<{ value?: string | number; disabled?: boolean; title?: string; children?: ReactNode }>(n)) return [];
    if (n.type === Fragment) return optionsOf(n.props.children);
    const label = textOf(n.props.children);
    return [{ value: String(n.props.value ?? label), label, disabled: !!n.props.disabled, title: n.props.title }];
  });
}

const Check = () => (
  <svg className="select-check" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 6.5 4.8 9.2 10 3.2" />
  </svg>
);

interface Props {
  value: string | number;
  onChange: (value: string) => void;
  /** Its <option>s. */
  children: ReactNode;
  disabled?: boolean;
  id?: string;
  className?: string;
  title?: string;
  "aria-label"?: string;
}

/**
 * A choice from a list, in the place of a <select>: macOS draws that one's list itself, in its own colours and as tall as the
 * screen. It works the same from the keyboard. Closed, the up and down arrows, Return and Space open it, and typing chooses.
 * Open, the arrows, Home, End and typing move, Return and Tab choose, Escape leaves it as it was. A long list has a search
 * box. The list floats over everything (the top layer), so a page or dialog that scrolls doesn't cut it off, while it stays
 * inside the control in the document, so a popover around it doesn't take a press on it for one outside.
 */
export function Select({ value, onChange, children, disabled, id, className, title, "aria-label": given }: Props) {
  const options = useMemo(() => optionsOf(children), [children]);
  const chosen = options.findIndex((o) => o.value === String(value));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState<string | null>(null);
  // Open, the list is inside the <label> around the control too, so its words would be part of the control's name.
  const [named, setNamed] = useState("");
  const label = given ?? (open && named ? named : undefined);
  const [place, setPlace] = useState<CSSProperties>({});
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", time: 0 });
  const listId = useId();

  const searching = options.length > SEARCH_FROM;
  const words = query.trim().toLowerCase();
  const shown = words ? options.filter((o) => o.label.toLowerCase().includes(words)) : options;
  const usable = shown.filter((o) => !o.disabled);
  const active = usable.find((o) => o.value === at) ?? (words ? usable[0] : undefined);
  const rowId = (o: Option) => `${listId}-${options.indexOf(o)}`;

  const show = () => {
    if (disabled) return;
    setQuery("");
    typed.current.text = "";
    setNamed([...(button.current?.labels?.[0]?.childNodes ?? [])].filter((n) => !n.contains(button.current)).map((n) => n.textContent).join(" ").trim());
    setAt(options[chosen]?.value ?? options.find((o) => !o.disabled)?.value ?? null);
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    typed.current.text = "";
    if (refocus) button.current?.focus();
  };
  const pick = (o: Option | undefined) => {
    if (!o || o.disabled) return;
    close();
    if (o.value !== String(value)) onChange(o.value);
  };
  useDismiss(open, root, () => close(root.current?.contains(document.activeElement) ?? false));
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // Under the button, as wide as it at least; over it when there is more room there, and never past the window's edges.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!open || !el || !button.current) return;
    el.showPopover?.();
    const b = button.current.getBoundingClientRect();
    const under = window.innerHeight - b.bottom - GAP - MARGIN;
    const over = b.top - GAP - MARGIN;
    const up = under < Math.min(el.scrollHeight, 320) && over > under;
    const width = Math.min(Math.max(el.offsetWidth, b.width), window.innerWidth - 2 * MARGIN);
    setPlace({
      minWidth: Math.max(b.width, 140),
      left: Math.max(MARGIN, Math.min(b.left, window.innerWidth - width - MARGIN)),
      maxHeight: Math.max(120, Math.min(320, up ? over : under)),
      ...(up ? { bottom: window.innerHeight - b.top + GAP } : { top: b.bottom + GAP }),
    });
    if (searching) el.querySelector("input")?.focus();
    // What it hangs from moved: it goes, as a native one does.
    const moved = (e: Event) => !(e.target instanceof Node && el.contains(e.target)) && setOpen(false);
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    return () => {
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", moved);
    };
  }, [open]);
  useEffect(() => {
    if (open && active) document.getElementById(rowId(active))?.scrollIntoView?.({ block: "nearest" });
  }, [open, active?.value, place]);

  /** The option a typed word starts, looking on from the one after `from` when it is one letter again and again. */
  const typeTo = (key: string, from: string | null): Option | undefined => {
    const now = Date.now();
    const t = typed.current;
    t.text = (now - t.time < TYPING_MS ? t.text : "") + key.toLowerCase();
    t.time = now;
    const same = [...t.text].every((c) => c === t.text[0]);
    const word = same ? t.text[0] : t.text;
    const i = usable.findIndex((o) => o.value === from);
    const start = same ? i + 1 : Math.max(i, 0);
    return [...usable.slice(start), ...usable.slice(0, start)].find((o) => o.label.toLowerCase().startsWith(word));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled || e.metaKey || e.ctrlKey) return;
    const letter = e.key.length === 1 && !e.altKey;
    const inSearch = e.target instanceof HTMLInputElement;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) show();
      else if (letter) pickQuietly(typeTo(e.key, String(value)));
      else return;
      return e.preventDefault();
    }
    // Its own Escape: a popover it stands in stays.
    if (e.key === "Escape") {
      close();
      e.preventDefault();
      return e.stopPropagation();
    }
    const i = active ? usable.indexOf(active) : -1;
    const last = usable.length - 1;
    const to = e.key === "ArrowDown" ? Math.min(i + 1, last) : e.key === "ArrowUp" ? Math.max(i - 1, 0) : e.key === "PageDown" ? Math.min(i + 8, last) : e.key === "PageUp" ? Math.max(i - 8, 0) : e.key === "Home" && !inSearch ? 0 : e.key === "End" && !inSearch ? last : null;
    if (to !== null) setAt(usable[to]?.value ?? null);
    else if (e.key === "Enter" || e.key === "Tab" || (e.key === " " && !inSearch)) {
      // Tab goes on to the next control, from the button the list belongs to.
      pick(active);
      if (e.key === "Tab") return;
    } else if (letter && !inSearch) setAt((typeTo(e.key, at) ?? active)?.value ?? null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const pickQuietly = (o: Option | undefined) => o && o.value !== String(value) && onChange(o.value);

  return (
    <span className={`select-wrap${className ? ` ${className}` : ""}`} ref={root} onKeyDown={onKeyDown}>
      <button
        ref={button}
        type="button"
        id={id}
        className={`select${open ? " open" : ""}`}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && !searching && active ? rowId(active) : undefined}
        aria-label={label}
        title={title}
        value={value}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
      >
        <span className="select-value">{options[chosen]?.label ?? ""}</span>
        <svg className="select-chevrons" width="8" height="12" viewBox="0 0 8 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M1.5 4.5 4 2l2.5 2.5M1.5 7.5 4 10l2.5-2.5" />
        </svg>
      </button>
      {open && (
        // A press in the list isn't one on the <label> around the control, which would press the button again.
        <div ref={menu} popover="manual" className="menu select-menu" style={place} onClick={(e) => e.preventDefault()}>
          {searching && (
            <input
              className="menu-search"
              type="text"
              role="combobox"
              aria-label={label ? `Search ${label}` : "Search"}
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={active ? rowId(active) : undefined}
              placeholder="Search"
              value={query}
              onChange={(e) => {
                e.stopPropagation();
                setQuery(e.target.value);
                setAt(null);
              }}
            />
          )}
          <div id={listId} role="listbox" aria-label={label} className="menu-list">
            {shown.map((o) => (
              <div
                key={o.value}
                id={rowId(o)}
                role="option"
                data-value={o.value}
                aria-selected={o === options[chosen]}
                aria-disabled={o.disabled || undefined}
                className={`menu-row select-row${o === active ? " at" : ""}`}
                title={o.title}
                onPointerMove={() => !o.disabled && o.value !== at && setAt(o.value)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
              >
                {o === options[chosen] ? <Check /> : <span className="select-check" />}
                <span className="menu-row-title">{o.label}</span>
              </div>
            ))}
          </div>
          {shown.length === 0 && <div className="menu-empty">Nothing found</div>}
        </div>
      )}
    </span>
  );
}
