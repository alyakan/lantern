import { parseMarkdown } from "./markdown";
import { FILE_LINK, isProse, pieces, proseParagraphs, spanRuns, type ProseLook } from "./nativeText";

const look: ProseLook = { family: "Georgia", size: 18, lineHeight: 28, headingSize: 20, color: "#111111", quiet: "#555555", done: "#999999", codeBackground: "#eeeeee", accent: "#2f5bff", mono: "Menlo", monoSize: 13 };
const prose = (md: string) => parseMarkdown(md).filter(isProse);

describe("native text", () => {
  it("puts each run of prose together, and keeps a code block in a box of its own", () => {
    const p = pieces(parseMarkdown("One.\n\nTwo.\n\n```ts\nx\n```\n\n- a\n- b"));
    expect(p.map((x) => x.kind)).toEqual(["prose", "block", "prose"]);
    expect(p[0].kind === "prose" && p[0].blocks.length).toBe(2);
  });

  it("carries bold and italic into what they hold, and sets code in the mono on its wash", () => {
    const [b] = parseMarkdown("**bold `x`** and *it*");
    const runs = b.kind === "paragraph" ? spanRuns(b.spans, look, null) : [];
    expect(runs).toEqual([
      { bold: true, text: "bold " },
      { bold: true, text: "x", mono: true, background: "#eeeeee" },
      { text: " and " },
      { italic: true, text: "it" },
    ]);
  });

  it("makes code naming a file of the turn a link to its change in the code's own colour, but not code inside a link", () => {
    const fileOf = (code: string) => (code.endsWith(".ts") ? `src/${code}` : null);
    const [p] = proseParagraphs(prose("See `a.ts` and [`b.ts`](https://x.dev)."), look, fileOf);
    const a = p.runs.find((r) => r.text === "a.ts");
    expect(a).toMatchObject({ link: `${FILE_LINK}src/a.ts`, mono: true });
    expect(a?.color).toBeUndefined();
    expect(p.runs.find((r) => r.text === "b.ts")).toMatchObject({ link: "https://x.dev" });
  });

  it("hangs a list item's lines past its mark, and spaces items closer than paragraphs", () => {
    const ps = proseParagraphs(prose("Intro.\n\n- one\n  - deeper\n1. first"), look, null);
    expect(ps.map((p) => p.runs[0].text)).toEqual(["Intro.", "•\t", "◦\t", "1.\t"]);
    expect(ps[1]).toMatchObject({ indent: 0, hanging: 16, spacingBefore: 8 });
    expect(ps[2]).toMatchObject({ indent: 18, hanging: 34, spacingBefore: 4 });
    expect(ps[3]).toMatchObject({ hanging: 28, spacingBefore: 8 });
  });

  it("strikes a ticked task through in the quiet colour, and sets a heading bold and bigger", () => {
    const ps = proseParagraphs(prose("## Done\n\n- [x] shipped\n- [ ] not yet"), look, null);
    expect(ps[0]).toMatchObject({ size: 20, spacingBefore: 0 });
    expect(ps[0].runs[0]).toMatchObject({ bold: true, text: "Done" });
    expect(ps[1]).toMatchObject({ color: look.done });
    expect(ps[1].runs).toEqual([{ text: "☑\t" }, { strike: true, text: "shipped" }]);
    expect(ps[2].runs[0].text).toBe("☐\t");
  });

  it("sets a quote in the quiet colour, as a run of its own so it can sit in its bar", () => {
    const [q] = proseParagraphs(prose("> careful"), look, null);
    expect(q).toMatchObject({ color: look.quiet, indent: 0 });
    const p = pieces(parseMarkdown("Before.\n\n> careful\n\nAfter."));
    expect(p.map((x) => x.kind === "prose" && x.quote)).toEqual([false, true, false]);
  });

  it("sets a summary's first words as its lead, its headings as grey capitals, and its bullets in saffron", () => {
    const summary = { leadSize: 20, leadLineHeight: 27, eyebrowSize: 13, eyebrowLineHeight: 18, eyebrowColor: "#9a9aa1", bullet: "#f2b705" };
    const ps = proseParagraphs(prose("It works now.\n\n## What changed\n\n- a fix\n\nMore."), { ...look, summary }, null);
    expect(ps[0]).toMatchObject({ size: 20, lineHeight: 27 });
    expect(ps[0].runs[0]).toMatchObject({ bold: true, text: "It works now." });
    expect(ps[1]).toMatchObject({ size: 13, color: "#9a9aa1", family: undefined });
    expect(ps[1].runs[0].text).toBe("WHAT CHANGED");
    expect(ps[2].runs[0]).toMatchObject({ text: "•\t", color: "#f2b705" });
    expect(ps[3]).toMatchObject({ size: 18 });
  });

  it("quiets a summary's bullet after its bold point, keeps a plain one in the ink, and greys the bullets of what is not done", () => {
    const summary = { leadSize: 20, leadLineHeight: 27, eyebrowSize: 13, eyebrowLineHeight: 18, eyebrowColor: "#9a9aa1", bullet: "#f2b705", rest: "#aaaaaa", quietBullet: "#666666" };
    const ps = proseParagraphs(prose("Done.\n\n## What changed\n\n- **A fix.** It checks.\n\n## Not done\n\n- Not on a phone."), { ...look, summary }, null);
    const [, , led, , left] = ps;
    expect(led).toMatchObject({ color: "#aaaaaa" });
    expect(led.runs.find((r) => r.text === "A fix.")).toMatchObject({ bold: true, color: look.color });
    expect(led.runs[0]).toMatchObject({ color: "#f2b705" });
    expect(left).toMatchObject({ color: look.color });
    expect(left.runs[0]).toMatchObject({ text: "•\t", color: "#666666" });
  });
});
