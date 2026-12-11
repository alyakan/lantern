import { useMemo, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { Button, Txt, MAX_TEXT_SCALE } from "../ui/components";
import { tokenColour } from "../ui/Markdown";
import { fonts, space, type as scale, useColors, type Palette } from "../ui/theme";
import { isMarkdown, languageOf, markdownOf, parseUnifiedDiff, tokensOf, type DiffRow, type MdLine, type RowKind } from "../view/fileDiff";
import type { TokenKind } from "../view/highlight";
import { parseInline, type Span } from "../view/markdown";

/** A token's colour in a diff: the chat's, but strings are not green (an added line already is), so none of them sinks into its row. */
const codeColour = (kind: TokenKind, colors: Palette) => (kind === "string" ? (colors.isDark ? "#c792ea" : "#8a3fbf") : tokenColour(kind, colors));

/** A row's wash by what it is: green for an added line, red for a removed one, none for the rest (the board's deep ones on the night). */
const washOf = (kind: RowKind, colors: Palette) => (kind === "add" ? (colors.isDark ? "#0f3a1a" : `${colors.go}26`) : kind === "del" ? (colors.isDark ? "#3d1810" : `${colors.stop}26`) : "transparent");

const KIND_WORDS: Partial<Record<RowKind, string>> = { add: "Added", del: "Removed", ctx: "Unchanged" };

/** How many rows are drawn at first: the Mac sends up to 512 KB, and a lock file's change would be thousands of native views. The rest waits behind a button. */
export const MAX_ROWS = 300;

/** A markdown line's words with their marks (bold, code, links…) drawn rather than written. Links are only coloured: the words are a file's, not a message's. */
function Inline({ spans, colors }: { spans: Span[]; colors: Palette }): ReactNode {
  return spans.map((s, i) => {
    const inner = "spans" in s && s.spans ? <Inline spans={s.spans} colors={colors} /> : s.text;
    switch (s.kind) {
      case "code":
        return (
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} key={i} style={{ fontFamily: fonts.mono, fontSize: 13, backgroundColor: colors.wash }}>
            {s.text}
          </Text>
        );
      case "bold":
        return (
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} key={i} style={{ fontWeight: "700" }}>
            {inner}
          </Text>
        );
      case "italic":
        return (
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} key={i} style={{ fontStyle: "italic" }}>
            {inner}
          </Text>
        );
      case "strike":
        return (
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} key={i} style={{ textDecorationLine: "line-through", opacity: 0.7 }}>
            {inner}
          </Text>
        );
      case "link":
      case "file":
        return (
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} key={i} style={{ color: colors.cobalt, textDecorationLine: "underline" }}>
            {inner}
          </Text>
        );
      default:
        return s.text;
    }
  });
}

/** One line of a markdown file, drawn as what it is: a heading bold, a list item with its bullet, a quote with its bar, code as code. */
function MdText({ line, colors }: { line: MdLine; colors: Palette }) {
  const words = line.text === "" ? " " : null;
  const ink = { color: colors.ink, flexShrink: 1 } as const;
  switch (line.kind) {
    case "heading":
      return (
        <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} selectable style={[scale.body, ink, { fontWeight: "700" }]}>
          {words ?? <Inline spans={parseInline(line.text)} colors={colors} />}
        </Text>
      );
    case "list":
      return (
        <View style={{ flexDirection: "row", gap: 6, paddingLeft: line.depth * 16 }}>
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} style={[scale.body, { color: colors.ink3 }]}>{line.marker}</Text>
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} selectable style={[scale.body, ink, { flex: 1 }]}>
            {words ?? <Inline spans={parseInline(line.text)} colors={colors} />}
          </Text>
        </View>
      );
    case "quote":
      return (
        <View style={{ borderLeftWidth: 3, borderLeftColor: colors.rule, paddingLeft: 8 }}>
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} selectable style={[scale.body, { color: colors.ink2, fontStyle: "italic" }]}>
            {words ?? <Inline spans={parseInline(line.text)} colors={colors} />}
          </Text>
        </View>
      );
    case "rule":
      return <View style={{ height: 1, backgroundColor: colors.rule, marginVertical: 9 }} />;
    case "fence":
      return <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} style={[scale.mono, { color: colors.ink3 }]}>{line.text || " "}</Text>;
    case "code":
    case "table":
      return (
        <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} selectable style={[scale.mono, { color: line.kind === "code" ? colors.ink : colors.ink2 }]}>
          {line.text || " "}
        </Text>
      );
    default:
      return (
        <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} selectable style={[scale.body, ink]}>
          {words ?? <Inline spans={parseInline(line.text)} colors={colors} />}
        </Text>
      );
  }
}

/**
 * A file's change, drawn as the file: each line with its number in the old and new file, a green wash behind what was added and a
 * red one behind what was removed (no "+" or "-"), code coloured as its language and a markdown file's lines as markdown. Code
 * scrolls sideways; markdown wraps, as prose should. Read-only.
 *
 * Inside a page that is itself swiped sideways (a Review's cards) it is drawn with `wrap`: long lines wrap instead of scrolling,
 * so a swipe on the card still turns the page. `rows`, in place of `text`, draws a few rows of a diff (a finding's lines) and
 * `named` marks the new-file lines among them with a bar.
 */
export function DiffView({ path, text = "", rows: given, named, wrap = false, gaps = true, plain = false }: { path: string; text?: string; rows?: DiffRow[]; named?: [number, number]; wrap?: boolean; /** The bar that says lines were skipped ("⋯ line 84"); off for a hunk drawn in a card of its own. */ gaps?: boolean; /** As the phone's hunk cards draw code: all in ink, 12 on 20, a fixed 38-wide gutter and no padding above or below the rows. */ plain?: boolean }) {
  const colors = useColors();
  const rows = useMemo(() => (given ?? parseUnifiedDiff(text)).filter((r) => gaps || r.kind !== "gap"), [given, text, gaps]);
  const markdown = isMarkdown(path);
  const lang = languageOf(path);
  const tokens = useMemo(() => (markdown ? null : tokensOf(rows, lang)), [rows, markdown, lang]);
  const lines = useMemo(() => (markdown ? markdownOf(rows) : null), [rows, markdown]);
  const widest = useMemo(() => rows.reduce((n, r) => Math.max(n, r.oldNo ?? 0, r.newNo ?? 0), 0), [rows]);
  // A big diff is drawn a page at a time (every line is a view of its own, and a few thousand of them stalled the sheet).
  const [pages, setPages] = useState(1);
  const shown = rows.slice(0, pages * MAX_ROWS);
  if (rows.length === 0) {
    return (
      <Txt variant="small" tone="ink2" style={{ padding: space.lg }}>
        Nothing to show.
      </Txt>
    );
  }
  // A diff with no numbers in it (see parseUnifiedDiff) gets no gutter.
  const gutter = widest > 0 ? (plain ? 38 : String(widest).length * 8 + 14) : 0;
  const codeFont = plain ? { fontSize: 12, lineHeight: 20 } : null;
  // One column of numbers, as the board has it: the line's in the new file, or in the old one for a line taken out; green or red
  // with the line it numbers.
  const number = (n: number | null, row: DiffRow) => (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: gutter }}>
      <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} style={[scale.mono, codeFont, { textAlign: "right", paddingRight: 8, color: row.kind === "add" ? colors.go : row.kind === "del" ? colors.stop : colors.ink3 }]}>{n ?? ""}</Text>
    </View>
  );
  const body = (
    <View testID="diff-view" style={{ minWidth: "100%", paddingVertical: plain ? 0 : 4 }}>
      {shown.map((row, i) => {
        if (row.kind === "gap") {
          return (
            <View key={i} accessible accessibilityLabel={`Lines skipped, next from line ${row.text}`} style={{ backgroundColor: colors.wash, paddingVertical: 2, paddingLeft: gutter ? 8 : space.lg, marginVertical: 4 }}>
              <Txt variant="tiny" tone="ink3">
                ⋯ line {row.text}
              </Txt>
            </View>
          );
        }
        if (row.kind === "note") {
          return (
            <Txt key={i} variant="small" tone="ink2" style={{ paddingHorizontal: space.lg, paddingVertical: 8 }}>
              {row.text}
            </Txt>
          );
        }
        const no = row.kind === "del" ? row.oldNo : row.newNo;
        const md = lines?.[i];
        const code = tokens?.[i] ?? [];
        const marked = !!named && row.kind !== "del" && row.newNo !== null && row.newNo >= named[0] && row.newNo <= named[1];
        return (
          <View key={i} accessible accessibilityLabel={`${marked ? "Named by the finding. " : ""}${KIND_WORDS[row.kind]}${no ? `, line ${no}` : ""}: ${row.text.trim() ? row.text : "blank"}`} style={[{ flexDirection: "row", backgroundColor: washOf(row.kind, colors) }, named ? { borderLeftWidth: 3, borderLeftColor: marked ? colors.cobalt : "transparent" } : null]}>
            {gutter > 0 && number(no ?? null, row)}
            {md ? (
              <View style={{ flex: 1, paddingLeft: 8, paddingRight: space.lg }}>
                <MdText line={md} colors={colors} />
              </View>
            ) : (
              <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} selectable style={[scale.mono, codeFont, { color: colors.ink, paddingLeft: plain ? 0 : 4, paddingRight: space.lg }, wrap ? { flex: 1 } : null]}>
                {code.length === 0 || row.text === ""
                  ? row.text || " "
                  : code.map((t, j) => {
                      const colour = plain ? undefined : codeColour(t.kind, colors);
                      return colour ? (
                        <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} key={j} style={{ color: colour }}>
                          {t.text}
                        </Text>
                      ) : (
                        t.text
                      );
                    })}
              </Text>
            )}
          </View>
        );
      })}
      {shown.length < rows.length && (
        <View style={{ paddingHorizontal: space.lg, paddingTop: 8 }}>
          <Button label={rows.length - shown.length > MAX_ROWS ? `Show ${MAX_ROWS} more lines (of ${rows.length - shown.length})` : `Show the other ${rows.length - shown.length} lines`} kind="ghost" onPress={() => setPages((n) => n + 1)} />
        </View>
      )}
    </View>
  );
  const scroller = markdown || wrap ? body : <ScrollView horizontal showsHorizontalScrollIndicator={false}>{body}</ScrollView>;
  // A file with no change in it (the Mac shows a named file whole when git has nothing for it) says so before its lines.
  // (Not for rows picked out of a diff: they are a few lines of it, and say nothing about the file.)
  if (given || rows.some((r) => r.kind === "add" || r.kind === "del") || !rows.some((r) => r.kind === "ctx")) return scroller;
  return (
    <>
      <Txt variant="small" tone="ink2" style={{ paddingHorizontal: space.lg, paddingBottom: 8 }}>
        No changes in this file here: it is shown as it is.
      </Txt>
      {scroller}
    </>
  );
}
