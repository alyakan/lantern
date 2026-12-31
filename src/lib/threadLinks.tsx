import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import type { Chats } from "../sessions";
import { namedAfter, onceEach, splitThreadIds, threadIdsOf, withThreadTitles, type Piece, type ThreadIds, type ThreadRef } from "./threadIds";

interface ThreadLinks {
  ids: ThreadIds;
  open: (slot: string) => void;
}

const Ctx = createContext<ThreadLinks | null>(null);
const NONE: ThreadIds = new Map();

/** The ids of the chat being drawn; the same map until one of them, or a title, changes. */
export function useThreadIds(chats: Chats, slot: string): ThreadIds | null {
  const ids = threadIdsOf(chats, slot);
  const kept = useRef<{ key: string; ids: ThreadIds | null }>({ key: "", ids: null });
  const key = ids ? JSON.stringify([...ids].map(([id, t]) => [id, t.slot, t.name])) : "";
  if (kept.current.key !== key) kept.current = { key, ids };
  return kept.current.ids;
}

/** Around a chat with threads (or a thread): the ids in what its agents say are links to them. `open` goes to one. */
export function ThreadLinksProvider({ ids, open, children }: { ids: ThreadIds | null; open: (slot: string) => void; children: ReactNode }) {
  const latest = useRef(open);
  latest.current = open;
  const value = useMemo(() => (ids ? { ids, open: (slot: string) => latest.current(slot) } : null), [ids]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** A thread's title, in place of its id: pressing it opens the thread. */
function ThreadLink({ slot, name }: ThreadRef) {
  const links = useContext(Ctx);
  if (!links) return <>{name}</>;
  // Not a button: one can't run on from one line to the next, and a title is part of the sentence.
  return (
    <span
      role="link"
      tabIndex={0}
      className="thread-link"
      title={`Open ${name}`}
      onClick={() => links.open(slot)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.target !== e.currentTarget) return;
        e.preventDefault();
        links.open(slot);
      }}
    >
      {name}
    </span>
  );
}

/** What tells the words of a message what its ids mean, for text that is drawn without links (inside a button). */
export function useThreadTitles(): (text: string) => string {
  const ids = useContext(Ctx)?.ids ?? NONE;
  return (text) => withThreadTitles(text, ids);
}

/** Plain words with their threads as links. `about`: the thread a note names by its title, linked where it is first said. */
export function ThreadText({ children, about }: { children: string; about?: { id: string; name: string } }) {
  const ids = useContext(Ctx)?.ids ?? NONE;
  const thread = about && ids.get(about.id);
  const at = thread ? children.indexOf(about.name) : -1;
  const pieces: Piece[] = thread && at >= 0 ? [children.slice(0, at), { id: about.id, ...thread }, ...splitThreadIds(children.slice(at + about.name.length), ids)] : splitThreadIds(children, ids);
  return <>{onceEach(pieces).map((p, i) => (typeof p === "string" ? p : <ThreadLink key={i} slot={p.slot} name={p.name} />))}</>;
}

/** A hast node, as much of it as the plugin reads. */
interface HNode {
  type: string;
  tagName?: string;
  value?: string;
  children?: HNode[];
  properties?: Record<string, unknown>;
}

const LINK = "thread-link";
const node = (p: Piece): HNode => (typeof p === "string" ? { type: "text", value: p } : { type: "element", tagName: LINK, properties: { slot: p.slot, name: p.name }, children: [{ type: "text", value: p.name }] });
const textOf = (n: HNode): string => (n.type === "text" ? (n.value ?? "") : (n.children ?? []).map(textOf).join(""));
const nameIn = (n: HNode | undefined): string | null => (n?.tagName === LINK ? String(n.properties!.name) : n?.children?.length === 1 ? nameIn(n.children[0]) : null);

/** Puts a link where a message names a thread by its id, in its words or as `code`; never in a code block or another link. */
function rehypeThreadIds(ids: ThreadIds) {
  const walk = (parent: HNode) => {
    if (!parent.children) return;
    // Text and ids first, as one row, so a title said on one side of an id in `code` is seen too.
    const row: (Piece | HNode)[] = parent.children.flatMap((c): (Piece | HNode)[] => {
      if (c.type === "text") return splitThreadIds(c.value ?? "", ids);
      if (c.tagName === "code") {
        const inside = splitThreadIds(textOf(c), ids);
        return inside.some((p) => typeof p === "string" && p !== "/") ? [c] : inside;
      }
      if (c.type === "element" && c.tagName !== "a" && c.tagName !== "pre") walk(c);
      return [c];
    });
    const once = (onceEach(row as Piece[]) as (Piece | HNode)[]).map((p) => (typeof p === "string" || "id" in p ? node(p as Piece) : p));
    // The title in bold beside its id: `**Login form** (w1)`, `**w1** (Login form)`.
    for (let i = 0; i < once.length; i++) {
      const name = nameIn(once[i]);
      if (!name) continue;
      const [title, open, close] = [once[i - 2], once[i - 1], once[i + 1]];
      if (once[i].tagName === LINK && title?.type === "element" && /^\s*\($/.test(open?.value ?? "") && close?.value?.startsWith(")") && textOf(title).replace(/^["“]|["”]$/g, "") === name) {
        title.children = [once[i]];
        close.value = close.value.slice(1);
        once.splice(i - 1, 2);
        i -= 2;
      } else if (once[i].tagName !== LINK && close?.type === "text") {
        close.value = close.value!.slice(namedAfter(close.value!, name));
      }
    }
    parent.children = once;
  };
  return walk;
}

/** For Md: the plugin that marks the ids, null where there are none to mark. */
export function useThreadMarks(): (() => (tree: HNode) => void) | null {
  const ids = useContext(Ctx)?.ids;
  return useMemo(() => (ids ? () => rehypeThreadIds(ids) : null), [ids]);
}
/** What draws what it marked. */
export const threadComponents = { [LINK]: ({ slot, name }: Partial<ThreadRef>) => (slot && name ? <ThreadLink slot={slot} name={name} /> : null) };
