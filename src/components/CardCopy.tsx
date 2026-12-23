import { useEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { cardText } from "../lib/cardText";
import { AgentMenu, type AgentMenuItem } from "./AgentMenu";

// Copying from a question or approval card: its words can be selected like any text; a quiet Copy in its head, and a
// right-click, give the whole card as plain text (lib/cardText.ts). All of it only reads: nothing here answers a card.

const write = (text: string) => navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"));

/** The quiet Copy in a card's head; it says Copied for a moment. */
export function CopyButton({ text, label }: { text: () => string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="msg-action card-copy"
      aria-label={copied ? "Copied" : label}
      title={`${label} as plain text`}
      onClick={() =>
        write(text()).then(
          () => {
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 1500);
          },
          () => {},
        )
      }
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

const selectedIn = (box: Element) => {
  const s = window.getSelection();
  return !!s && !s.isCollapsed && s.toString() !== "" && [s.anchorNode, s.focusNode].some((n) => !!n && box.contains(n));
};

/**
 * A card's right-click menu: `items` says what to offer for the spot pressed. The system's own menu is left alone in a note
 * field and over words the user has selected, where its Copy and Paste are what is wanted.
 */
export function useCardMenu(name: string, items: (on: Element) => [label: string, text: () => string][]) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: AgentMenuItem[] } | null>(null);
  // Whether words were selected when the right button went down: WebKit selects the word under it before asking for the menu.
  const had = useRef<boolean | null>(null);
  const handlers = {
    onMouseDownCapture(e: MouseEvent) {
      if (e.button === 2 || (e.button === 0 && e.ctrlKey)) had.current = selectedIn(e.currentTarget);
    },
    onContextMenu(e: MouseEvent) {
      const selected = had.current ?? selectedIn(e.currentTarget);
      had.current = null;
      const on = e.target as Element;
      if (e.defaultPrevented || selected || on.closest("input, textarea, [contenteditable]:not([contenteditable=false])")) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      setMenu({ x: e.clientX, y: e.clientY, items: items(on).map(([label, text]) => ({ key: label, label, run: () => (setMenu(null), void write(text()).catch(() => {})) })) });
    },
  };
  const node = menu && createPortal(<AgentMenu name={name} className="card-menu" fit x={menu.x} y={menu.y} items={menu.items} onDismiss={() => setMenu(null)} />, document.body);
  return { handlers, node };
}

/** An approval card's Copy: its head's button and its right-click both give the request in full, and answer nothing. */
export function useRequestCopy(item: { toolName: string; input: unknown; provider?: string }) {
  const text = () => cardText(item.toolName, item.input, item.provider);
  const { handlers, node } = useCardMenu("Request", () => [["Copy request", text]]);
  return { handlers, node, button: <CopyButton text={text} label="Copy request" /> };
}
