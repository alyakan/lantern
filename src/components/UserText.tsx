import { messageParts } from "../lib/messageParts";
import { CollapsibleText } from "./CollapsibleText";
import { Md } from "./Md";

/** What you sent: your words as you wrote them, and any fenced code drawn as a reply's code is. */
export function UserText({ text }: { text: string }) {
  const parts = messageParts(text);
  if (parts.length === 1 && parts[0].kind === "prose") return <CollapsibleText>{text}</CollapsibleText>;
  return (
    <div className="msg-parts">
      {parts.map((part, i) =>
        part.kind === "prose" ? (
          <CollapsibleText key={i}>{part.text}</CollapsibleText>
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
