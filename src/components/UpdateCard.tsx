import { useId, useState, type ReactNode } from "react";
import { withoutCommits } from "../lib/calm";
import { ThreadText, useThreadTitles } from "../lib/threadLinks";
import { updateLines, type UpdateLine } from "../lib/update";
import type { HighlightCard } from "../types";

/** A coordinator's update: one sentence, what is done, and what needs you, each line opening the thread it is about. All it
 * wrote (`children`), the commits it names among it, is under "Details". The phone's is UpdateCard.swift. */
export function UpdateCard({ card, find, onOpen, children }: { card: HighlightCard; find?: (name: string) => string | null; onOpen?: (slot: string) => void; children?: ReactNode }) {
  const [whole, setWhole] = useState(false);
  const id = useId();
  // Commits are left out of the lines only where the whole text is there to read them in.
  const calm = (lines: UpdateLine[]) => (children ? lines.map((l) => ({ ...l, text: withoutCommits(l.text) || l.text })) : lines);
  // A line is a button already, so its threads are named in it, not linked; "w1: merged" is then a line about that thread.
  const titled = useThreadTitles();
  const all = updateLines({ ...card, lines: card.lines?.map((l) => ({ ...l, text: titled(l.text) })) }, find);
  const done = calm(all.done);
  const needs = calm(all.needs);
  const asks = needs.some((l) => l.kind !== "problem");
  return (
    <div className="update">
      <p className="update-headline"><ThreadText>{card.headline}</ThreadText></p>
      {done.length > 0 && <Group title="Done" look="done" lines={done} onOpen={onOpen} />}
      {needs.length > 0 && <Group title={asks ? "Needs you" : "Still open"} look={asks ? "needs" : "open"} lines={needs} onOpen={onOpen} />}
      {children && (
        <button type="button" className="update-more" aria-expanded={whole} aria-controls={id} onClick={() => setWhole((v) => !v)}>
          {whole ? "Hide details" : card.more ? `Details, ${card.more} more inside` : "Details"}
          <span className="from-lead-chev" aria-hidden />
        </button>
      )}
      <div id={id} className="update-whole" hidden={!whole}>
        {whole && children}
      </div>
    </div>
  );
}

const ICONS = {
  done: <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm3.2 4.9-3.7 4.2a.8.8 0 0 1-1.15.05L4.7 9.1a.8.8 0 0 1 1.1-1.16l1.05 1 3.15-3.6a.8.8 0 0 1 1.2 1.06Z" />,
  needs: <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm0 3a.85.85 0 0 1 .85.85v3a.85.85 0 0 1-1.7 0v-3A.85.85 0 0 1 8 4.5Zm0 7.2a.95.95 0 1 1 0-1.9.95.95 0 0 1 0 1.9Z" />,
  open: <path d="M8.9 2.3a1.05 1.05 0 0 0-1.8 0L1.4 12.2A1.05 1.05 0 0 0 2.3 13.8h11.4a1.05 1.05 0 0 0 .9-1.6L8.9 2.3ZM8 5.6c.45 0 .8.35.8.8v2.9a.8.8 0 0 1-1.6 0V6.4c0-.45.35-.8.8-.8Zm0 6.6a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Z" />,
};

function Icon({ look, label }: { look: keyof typeof ICONS; label?: string }) {
  return (
    <svg className={`update-icon is-${look}`} width="14" height="14" viewBox="0 0 16 16" fill="currentColor" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {ICONS[look]}
    </svg>
  );
}

function Group({ title, look, lines, onOpen }: { title: string; look: keyof typeof ICONS; lines: UpdateLine[]; onOpen?: (slot: string) => void }) {
  return (
    <section className={`update-group is-${look}`} aria-label={title}>
      <h4>
        <Icon look={look} />
        {title}
      </h4>
      <ul>
        {lines.map((line, i) => {
          const { thread } = line;
          const words = (
            <>
              {look === "needs" && line.kind === "problem" && <Icon look="open" label="Still open" />}
              <span>
                {thread && <b>{thread.name}</b>} {line.text}
              </span>
            </>
          );
          return (
            <li key={i}>
              {thread && onOpen ? (
                <button type="button" className="update-line" title="Open beside this chat" onClick={() => onOpen(thread.slot)}>
                  {words}
                  <span className="from-lead-chev" aria-hidden />
                </button>
              ) : (
                <div className="update-line">{words}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
