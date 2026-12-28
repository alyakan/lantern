import { useEffect, useRef, useState } from "react";
import { messageTime } from "../lib/time";
import { useToday } from "../lib/today";

export interface MessageAction {
  label: string;
  title: string;
  onClick: () => void;
  /** Shown but not usable now: the title says why. */
  disabled?: boolean;
}

/**
 * The row under a message: Copy (its markdown as written), then whatever else the message offers. Hidden until the
 * message is hovered or one of the buttons has keyboard focus, so a chat reads clean. `at`, when the message was sent or
 * the reply finished, is the part that always shows.
 */
export function MessageActions({ text, align, actions = [], at }: { text: string; align: "start" | "end"; actions?: MessageAction[]; at?: number }) {
  const [copied, setCopied] = useState(false);
  useToday();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () =>
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  const time = at !== undefined && (
    <time className="msg-time" dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}>
      <span className="sr-only">{align === "end" ? "Sent " : "Finished "}</span>
      {messageTime(at)}
    </time>
  );
  return (
    <div className={`msg-actions ${align}${time ? " timed" : ""}`} role="group" aria-label="Message actions">
      {/* At the outer edge: the buttons come and go beside it, and it doesn't move. */}
      {align === "start" && time}
      {/* A message of pictures alone has no words to copy. */}
      {text && (
        <button className="msg-action" title="Copy the message as markdown" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      )}
      {actions.map((a) => (
        <button key={a.label} className="msg-action" title={a.title} onClick={a.onClick} disabled={a.disabled}>
          {a.label}
        </button>
      ))}
      {align === "end" && time}
    </div>
  );
}
