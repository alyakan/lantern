import { memo, type ReactNode } from "react";
import Markdown from "react-markdown";
import { useThreadTitles } from "../lib/threadLinks";

/** Only what marks up words. Anything else is taken off and its words kept: a link is its text, a picture is dropped. */
const MARKS = ["p", "strong", "em", "code", "br"];

/** A paragraph is a span, so these words can sit inside a line, a button or a heading. */
const components = { p: ({ children }: { children?: ReactNode }) => <span className="agent-p">{children}</span> };

/** What Markdown makes of the start of a line. Left as typed: "> 500 ms" and "# of retries" must not lose their mark. */
function marksOnly(this: { data(): object }) {
  const data = this.data() as { micromarkExtensions?: object[] };
  (data.micromarkExtensions ||= []).push({ disable: { null: ["blockQuote", "codeFenced", "codeIndented", "definition", "headingAtx", "htmlFlow", "list", "setextUnderline", "thematicBreak"] } });
}

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  position?: { start: { offset?: number } };
}

/** `_` is part of a name (`__init__.py`), not a mark: what Markdown made of one is put back as typed. Only `*` marks. */
function putBackUnderscores(node: Node, typed: string) {
  if (!node.children) return;
  node.children = node.children.flatMap((child) => {
    putBackUnderscores(child, typed);
    const start = child.position?.start.offset;
    if ((child.type !== "emphasis" && child.type !== "strong") || start === undefined || typed[start] !== "_") return [child];
    const mark = { type: "text", value: child.type === "strong" ? "__" : "_" };
    return [mark, ...(child.children ?? []), mark];
  });
}
const underscoresAsTyped = () => (tree: Node, file: { value: unknown }) => putBackUnderscores(tree, String(file.value));

const plugins = [marksOnly, underscoresAsTyped];
/** Far more than anyone reads in a card: beyond it, a text made to be slow to parse can't stall the window. */
const READ = 20_000;

/**
 * Words an agent wrote, where they are read in full (a question, its options, why a thread is suggested, what a branch
 * adds): bold, italics and code are drawn as such and everything else stays text. Nothing in it can be pressed or loaded,
 * and HTML shows as typed.
 */
export const AgentText = memo(function AgentText({ children }: { children: string }) {
  // A thread's id reads as its title here, not as a link: these words are often a button's.
  const titled = useThreadTitles();
  const text = children.length > READ ? `${children.slice(0, READ).trimEnd()}…` : children;
  return (
    <Markdown remarkPlugins={plugins} allowedElements={MARKS} unwrapDisallowed components={components}>
      {titled(text)}
    </Markdown>
  );
});
