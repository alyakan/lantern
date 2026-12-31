import { useEffect, useRef, useState } from "react";
import { artifactTitle, matchesArtifact, titleOf, type Artifact } from "../lib/artifacts";
import { relativeTime, shortAgo } from "../lib/time";
import { useDismiss } from "../lib/useDismiss";
import { useMenuInside } from "../lib/useMenuInside";
import { ChevronIcon, DataIcon, DisclosureIcon, RestartIcon } from "./icons";
import { moveFocus } from "./useMenuKeys";

/**
 * Over an open artifact: back to all of them, its title (which opens a menu to switch to another), its age, and what can be
 * done with it. `artifact` is null while its file isn't in the folder: then only its name is known.
 */
export function ArtifactHead({ name, artifact, all, takeFocus, onBack, onPick, refreshing, onRefresh, onReload }: { name: string; artifact: Artifact | null; all: Artifact[]; /** It was opened from the library, whose card had the focus. */ takeFocus: boolean; onBack: () => void; onPick: (name: string) => void; refreshing: boolean; onRefresh?: () => void; onReload: () => void }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (takeFocus) back.current?.focus();
  }, []);
  const title = artifact ? titleOf(artifact) : artifactTitle(name);
  return (
    <div
      className="art-head"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onBack();
      }}
    >
      <button ref={back} type="button" className="icon art-back" aria-label="All artifacts" title="All artifacts" onClick={onBack}>
        <DisclosureIcon />
      </button>
      {all.some((a) => a.name !== name) ? (
        <Switcher title={title} name={name} all={all} onPick={onPick} />
      ) : (
        <span className="art-title alone" title={name}>
          <span className="art-title-words">{title}</span>
        </span>
      )}
      {artifact && (
        <span className="art-age" title={new Date(artifact.modified).toLocaleString()}>
          {relativeTime(artifact.modified)}
        </span>
      )}
      <span className="spacer" />
      {refreshing ? (
        <span className="art-refreshing" role="status">
          <span className="spinner" aria-hidden="true" />
          Refreshing…
        </span>
      ) : (
        onRefresh && (
          <button type="button" className="icon" aria-label="Refresh data" onClick={onRefresh} title="Refresh data: ask Claude in this chat to gather this artifact's data again and rewrite it; it shows again when Claude is done">
            <DataIcon />
          </button>
        )
      )}
      <button type="button" className="icon" aria-label="Reload" onClick={onReload} title="Reload: read the artifacts folder and this artifact again">
        <RestartIcon />
      </button>
    </div>
  );
}

/** The title, and the menu it opens: a search over the folder's artifacts, newest first. */
function Switcher({ title, name, all, onPick }: { title: string; name: string; all: Artifact[]; onPick: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useDismiss(open, root, () => setOpen(false));
  // A press on the page goes to its frame, not to the app: all the app sees is that it lost the focus.
  useEffect(() => {
    if (!open) return;
    const away = () => setOpen(false);
    window.addEventListener("blur", away);
    return () => window.removeEventListener("blur", away);
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <div className="art-switch" ref={root}>
      <button ref={button} type="button" className="art-title" aria-haspopup="dialog" aria-expanded={open} title={name} onClick={() => setOpen(!open)}>
        <span className="art-title-words">{title}</span>
        <ChevronIcon />
      </button>
      {open && <SwitchMenu name={name} all={all} onClose={close} onPick={(next) => (close(), next !== name && onPick(next))} />}
    </div>
  );
}

function SwitchMenu({ name, all, onClose, onPick }: { name: string; all: Artifact[]; onClose: () => void; onPick: (name: string) => void }) {
  const [query, setQuery] = useState("");
  const words = query.trim();
  const found = words ? all.filter((a) => matchesArtifact(a, words)) : all;
  const { ref, style } = useMenuInside(true, [found.length]);
  return (
    <div
      className="menu art-menu"
      role="dialog"
      aria-label="Switch artifact"
      ref={ref}
      style={style}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          // The menu's own: the header's Escape goes back to the library.
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") moveFocus(e, [...e.currentTarget.querySelectorAll<HTMLElement>(".menu-search, .menu-row")]);
      }}
    >
      <input
        className="menu-search"
        aria-label="Search artifacts"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        placeholder="Search artifacts"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && words && found[0]) onPick(found[0].name);
        }}
      />
      {found.length ? (
        <ul className="menu-list">
          {found.map((a) => (
            <li key={a.name}>
              <button type="button" className={`menu-row${a.name === name ? " current" : ""}`} aria-current={a.name === name || undefined} title={a.name} onClick={() => onPick(a.name)}>
                <span className="menu-row-title">{titleOf(a)}</span>
                <span className="menu-row-meta">{shortAgo(a.modified)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="menu-empty" role="status">
          No matching artifacts
        </div>
      )}
    </div>
  );
}
