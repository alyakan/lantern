import { useContext, useSyncExternalStore } from "react";
import { ChatStoreContext } from "../lib/canvasContext";
import { useSlot } from "../lib/slot";
import { LINE_WORDS, lineState, type LineState } from "../lib/threads";

/** The dot beside the name: green only for a branch waiting to be merged, and quiet once there is nothing to do. */
const DOT: Record<LineState, string> = { working: "working", starting: "working", asks: "waiting", needs: "waiting", ready: "idle", failed: "failed", parked: "ended", stopped: "ended", done: "ended" };

/**
 * A thread the chat started, as one line under the reply: the whole of it opens the thread beside the chat. It follows the
 * thread itself (a row of the chat isn't drawn again for another chat), and is drawn again only as its state changes.
 */
export function StartedLine({ name, where, find, onOpen }: { name: string; where: string; find?: (name: string) => string | null; onOpen?: (slot: string) => void }) {
  const store = useContext(ChatStoreContext);
  const lead = useSlot();
  const seen = useSyncExternalStore(store.subscribe, () => {
    const slot = find?.(name);
    const thread = slot ? store.get(slot) : undefined;
    if (!slot || !thread) return "";
    const ready = !!store.get(lead)?.proposals?.some((p) => p.worker === slot && p.status === "open");
    return `${lineState(thread, ready)} ${slot}`;
  });
  const [state, slot] = (seen ? seen.split(" ") : []) as [LineState?, string?];
  const busy = state === "working" || state === "starting";
  const word = !state ? "Closed" : busy || state === "done" ? "" : LINE_WORDS[state];
  const inside = (
    <>
      <svg className="thread-line-joint" width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
        <path d="M1.5 0v4.5a3 3 0 0 0 3 3H9" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
      <span className={`node-dot thread-line-dot ${state ? DOT[state] : "ended"}`} aria-hidden />
      <span className="thread-line-name">{name}</span>
      {busy && (
        <span className="thread-line-dots" aria-hidden>
          <i />
          <i />
          <i />
        </span>
      )}
      {word && <span className="thread-line-word">{word}</span>}
    </>
  );
  if (!slot || !onOpen) return <div className="thread-line gone">{inside}</div>;
  return (
    <button type="button" data-thread={slot} className={`thread-line is-${state}`} title={`Open beside this chat · ${where}`} aria-label={`${name}, ${LINE_WORDS[state!].toLowerCase()}. Open thread`} onClick={() => onOpen(slot)}>
      {inside}
    </button>
  );
}
