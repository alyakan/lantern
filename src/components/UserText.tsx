import type { CSSProperties, ReactNode } from "react";
import { bubbleLines, messageParts, type BubbleLine } from "../lib/messageParts";
import { CollapsibleText } from "./CollapsibleText";
import { Md } from "./Md";

type Item = Extract<BubbleLine, { kind: "item" }>;

/** Your words, their list lines drawn as a list and every other character as you wrote it. */
function words(text: string): ReactNode {
  const lines = bubbleLines(text);
  if (!lines) return text;
  // One column for all the markers, as wide as the widest of them.
  const widest = Math.max(1, ...lines.map((l) => (l.kind === "item" ? l.marker.length : 0)));
  // Lines in a row of one kind go together: words as one stretch, items as one list.
  const runs: BubbleLine[][] = [];
  for (const line of lines) {
    const run = runs[runs.length - 1];
    if (run && run[0].kind === line.kind) run.push(line);
    else runs.push([line]);
  }
  return (
    <div className="msg-lines" style={{ "--mark-chars": widest } as CSSProperties}>
      {runs.map((run, i) => {
        if (run[0].kind === "words") {
          const said = run.map((l) => (l as { text: string }).text);
          // A blank line at the end of a block takes no room of its own, so it is said twice.
          return <div key={i}>{said.join("\n") + (said[said.length - 1] ? "" : "\n")}</div>;
        }
        return (
          <ul key={i}>
            {(run as Item[]).map((item, j) => (
              <li key={j} style={{ "--depth": item.depth } as CSSProperties}>
                <span className="msg-mark" data-mark={item.marker}>
                  {/* What was typed, not seen but copied with a selection. */}
                  <span className="msg-typed" aria-hidden="true">{`${item.indent}${item.typed} `}</span>
                </span>
                <span className="msg-item-words">{item.words}</span>
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}

/** What you sent: your words as you wrote them, with any list drawn as a list and any fenced code as a reply's code is. */
export function UserText({ text }: { text: string }) {
  const parts = messageParts(text);
  if (parts.length === 1 && parts[0].kind === "prose") return <CollapsibleText>{words(text)}</CollapsibleText>;
  return (
    <div className="msg-parts">
      {parts.map((part, i) =>
        part.kind === "prose" ? (
          <CollapsibleText key={i}>{words(part.text)}</CollapsibleText>
        ) : (
          <div key={i}>
            {part.from && <div className="msg-code-from">{part.from}</div>}
            <Md asTyped>{part.source}</Md>
          </div>
        ),
      )}
    </div>
  );
}
