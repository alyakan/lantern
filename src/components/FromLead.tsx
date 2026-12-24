import { createContext, useId, useState } from "react";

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
  return (
    <div className="from-lead">
      <button type="button" className="from-lead-line" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        From coordinator
        <span className="from-lead-chev" aria-hidden />
      </button>
      <div id={id} className="from-lead-text" hidden={!open}>
        {open && text}
      </div>
    </div>
  );
}
