import { createContext, useEffect, useId, useRef, useState } from "react";

/** Set in a thread open beside its chat, where what the coordinator wrote folds to a line. `briefId` is the message that
 * started the thread, for a conversation read back from disk, which no longer says who sent it. */
export const LeadContext = createContext<{ briefId: string | null } | null>(null);

// The mark the backend puts on a coordinator's message (orchestra.rs), which is all a conversation read back keeps of it.
const MARK = /^\[From the (?:lead|main agent)(?::[^\]]*)?\]\s*/;

/** The coordinator's words in this message, or null when it isn't the coordinator's. What it allowed is never folded away. */
export function leadWords(row: { id: string; text: string; from?: string }, briefId: string | null): string | null {
  const marked = MARK.test(row.text);
  if (!row.from && !marked && row.id !== briefId) return null;
  const words = row.text.replace(MARK, "");
  return words.startsWith("Allowed by the coordinator:") ? null : words;
}

export function FromLead({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const line = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // A chat following its end goes to the end of whatever grows, so a brief opened there would show its last line first.
  // Its start is brought back into view: a scroll the chat takes for the reader's, which stops the following. In an
  // observer of its own: those run in the order they were made, so this one follows the chat's, in the same frame.
  useEffect(() => {
    if (!open || !body.current || typeof ResizeObserver === "undefined") return;
    const sized = new ResizeObserver(() => {
      sized.disconnect();
      const chat = line.current?.closest<HTMLElement>(".chat");
      if (!chat || !line.current) return;
      const above = line.current.getBoundingClientRect().top - chat.getBoundingClientRect().top;
      if (above < 0) chat.scrollTop += above - 8;
    });
    sized.observe(body.current);
    return () => sized.disconnect();
  }, [open]);
  return (
    <div className="from-lead">
      <button ref={line} type="button" className="from-lead-line" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        From coordinator
        <span className="from-lead-chev" aria-hidden />
      </button>
      <div ref={body} id={id} className="from-lead-text" hidden={!open}>
        {open && text}
      </div>
    </div>
  );
}
