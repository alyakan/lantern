import { createContext, Fragment, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Linking, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import * as Clipboard from "expo-clipboard";
import { parseMarkdown, plainText, type Align, type Block, type Span } from "../view/markdown";
import { foldOf, FOLDED_LINES, highlight, type TokenKind } from "../view/highlight";
import { hasMark, markTokens, splitMarked } from "../view/mark";
import { useAccent } from "./accent";
import { fonts, isSaffron, radius, replyHeading, replyLead, replyText, type as scale, useColors, yourText, type Palette } from "./theme";
import { Num, Txt } from "./components";
import { PressScale } from "./motion";
import { Chevron } from "./Chevron";
import { ArchitectureDiagram } from "./ArchitectureDiagram";
import { CodeSheet } from "./CodeSheet";
import Svg, { Path, Rect } from "react-native-svg";
import { NativeProse, nativeTextAvailable } from "./NativeProse";
import { langOfPath } from "../view/addCode";
import { pieces, proseParagraphs, shortFile, type ProseLook, type TextParagraph } from "../view/nativeText";

/** The colour of the words: ink on the page, night or white on a dark background, on-ink on an ink one (your own message). */
type Tone = "ink" | "night" | "white" | "on-ink";

/** What a tone's surroundings look like: a raised box, a faint wash behind code, a hairline, and the colour of code. */
function look_(tone: Tone, colors: Palette) {
  if (tone === "ink") return { raised: colors.paper, wash: colors.wash, line: colors.rule, code: colors.ink, label: "ink3" as const, quote: "ink2" as const, bar: colors.rule };
  // On your own (ink) bubble a raised box is see-through, so there is no one colour for an edge to fade into: it has none.
  if (tone === "on-ink") return { raised: `${colors.onInk}1f`, wash: `${colors.onInk}1f`, line: `${colors.onInk}30`, code: colors.onInk, label: "on-ink" as const, quote: "on-ink" as const, bar: `${colors.onInk}66` };
  return { raised: colors.nightRaised, wash: colors.nightRaised, line: colors.nightLine, code: colors.white, label: "night" as const, quote: "night" as const, bar: colors.nightLine };
}

/** What a chat search looks for, in the soft highlighter wash with ink words on it (a bubble's own words would be lost on it). */
function useHit() {
  const colors = useColors();
  return { backgroundColor: colors.hiSoft, color: colors.ink };
}

/** Plain text with what a chat search looks for marked: just the text when nothing is searched. */
export function Marked({ text, mark }: { text: string; mark?: string }) {
  const hit = useHit();
  if (!mark) return <>{text}</>;
  return (
    <>
      {splitMarked(text, mark).map((p, i) =>
        p.hit ? (
          <Text key={i} style={hit}>
            {p.text}
          </Text>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

const NO_FILES: string[] = [];

/** The files a message's turn edited, and what a tap on one named in its words does (opens its diff). */
const FileLinks = createContext<{ files: string[]; onFile: (path: string) => void; /** A summary names a file by its name and line alone, as the board does (a page or a review keeps the path). */ short?: boolean } | null>(null);

/** The edited file a bit of code in the words names: the whole path, or its end ("home.ts", "view/home.ts", "home.ts:42"). */
export function fileNamed(code: string, files: string[]): string | null {
  const name = code.trim().replace(/:\d+(?::\d+)?$/, "");
  if (!name || /\s/.test(name)) return null;
  return files.find((f) => f === name || f.endsWith(`/${name.replace(/^\.?\//, "")}`)) ?? null;
}

/** What a path to a file in the words ends in; a word like `self.value` or `isOn.toggle` is not one. */
const FILE_EXT = /\.(?:swift|kt|kts|java|mm?|hpp?|cc?|cpp|rs|go|py|rb|tsx?|jsx?|mjs|cjs|json|ya?ml|toml|md|mdx|txt|html|css|scss|sh|zsh|plist|xcconfig|pbxproj|xib|storyboard|strings|stringsdict|xcstrings|gradle|sql|lock|xml|csv|php|cs|vue|svelte|dart|exs?|lua|graphql)$/i;

/** The path a bit of code in the words names, whether or not the chat edited it ("a/b/Home.swift:42" is "a/b/Home.swift"): a folder and a file with a known ending, no more. */
export function pathNamed(code: string): string | null {
  const name = code.trim().replace(/:\d+(?:[:-]\d+)?$/, "");
  if (!name.includes("/") || /\s/.test(name) || name.includes("..") || !FILE_EXT.test(name)) return null;
  return /^(?:\/|\.\/)?(?:[\w@+.-]+\/)+[\w@+-][\w@+.-]*$/.test(name) ? name.replace(/^\.\//, "") : null;
}

/** `inLink`: these are a link's words, so code in them is not a second link. */
function Spans({ spans, tone, mark, inLink = false }: { spans: Span[]; tone: Tone; mark?: string; inLink?: boolean }) {
  const accent = useAccent();
  const colors = useColors();
  const hit = useHit();
  const links = useContext(FileLinks);
  return (
    <>
      {spans.map((s, i) => {
        switch (s.kind) {
          case "code": {
            // An edited file by its end, else a path to any file (the Mac says if it has none): a script's edit or an earlier step's file is not in the list.
            const file = links && !inLink ? (fileNamed(s.text, links.files) ?? pathNamed(s.text)) : null;
            return (
              <Text
                key={i}
                accessibilityRole={file ? "link" : undefined}
                accessibilityHint={file ? "Shows what changed in this file" : undefined}
                onPress={file ? () => links?.onFile(file) : undefined}
                style={[{ fontFamily: fonts.mono, fontSize: 13, backgroundColor: look_(tone, colors).wash }, file && !links?.short ? { color: accent } : null]}
              >
                {file && !mark && links?.short
                  ? shortFile(s.text)
                  : mark
                  ? splitMarked(s.text, mark).map((p, j) => (
                      <Text key={j} style={p.hit ? hit : undefined}>
                        {p.text}
                      </Text>
                    ))
                  : s.text}
              </Text>
            );
          }
          case "bold":
            return (
              <Text key={i} style={{ fontWeight: "700" }}>
                {s.spans ? <Spans spans={s.spans} tone={tone} mark={mark} /> : <Marked text={s.text} mark={mark} />}
              </Text>
            );
          case "italic":
            return (
              <Text key={i} style={{ fontStyle: "italic" }}>
                {s.spans ? <Spans spans={s.spans} tone={tone} mark={mark} /> : <Marked text={s.text} mark={mark} />}
              </Text>
            );
          case "strike":
            return (
              <Text key={i} style={{ textDecorationLine: "line-through", opacity: 0.7 }}>
                {s.spans ? <Spans spans={s.spans} tone={tone} mark={mark} /> : <Marked text={s.text} mark={mark} />}
              </Text>
            );
          case "link":
            return (
              <Text key={i} accessibilityRole="link" style={{ color: accent, textDecorationLine: "underline" }} onPress={() => void Linking.openURL(s.url).catch(() => {})}>
                {s.spans ? <Spans spans={s.spans} tone={tone} mark={mark} inLink /> : <Marked text={s.text} mark={mark} />}
              </Text>
            );
          case "file": {
            // A link to a file on the Mac opens its change where the message can show one; elsewhere it is just its words.
            const words = s.spans ? <Spans spans={s.spans} tone={tone} mark={mark} inLink /> : <Marked text={s.text} mark={mark} />;
            if (!links) return <Fragment key={i}>{words}</Fragment>;
            const file = fileNamed(s.path, links.files) ?? s.path;
            return (
              <Text key={i} accessibilityRole="link" accessibilityHint="Shows what changed in this file" style={{ color: accent, textDecorationLine: "underline" }} onPress={() => links.onFile(file)}>
                {words}
              </Text>
            );
          }
          default:
            return mark ? <Marked key={i} text={s.text} mark={mark} /> : s.text;
        }
      })}
    </>
  );
}

/** A task box in a list: empty, or filled with a check. */
function TaskBox({ checked }: { checked: boolean }) {
  const colors = useColors();
  return (
    <View accessible accessibilityRole="checkbox" accessibilityState={{ checked }} style={{ width: 17, height: 17, marginTop: 2, borderRadius: 5, borderWidth: 1.5, borderColor: checked ? colors.go : colors.ink3, backgroundColor: checked ? colors.go : "transparent", alignItems: "center", justifyContent: "center" }}>
      {checked && <View accessibilityElementsHidden style={{ width: 9, height: 5, marginTop: -2, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: colors.white, transform: [{ rotate: "-45deg" }] }} />}
    </View>
  );
}

/** What each kind of token is coloured, for code on the page (your own message and the night screens keep it plain). */
export function tokenColour(kind: TokenKind, colors: Palette): string | undefined {
  switch (kind) {
    case "keyword":
      // Saffron & Ink's keywords are saffron, as its boards draw code; other themes keep their own blue.
      return isSaffron(colors) ? colors.hi : colors.cobalt;
    case "string":
      // On a dark page a warm peach, as Saffron & Ink colours a string; green on a light one.
      return colors.isDark ? "#ffb68a" : colors.go;
    case "comment":
    case "meta":
      return colors.ink3;
    case "number":
      // Saffron & Ink leaves numbers in the code's own white.
      return isSaffron(colors) ? undefined : colors.isDark ? "#e0a458" : "#a15c00";
    case "type":
      // Types and constants in cyan, as the board colours them.
      return isSaffron(colors) ? "#5ad8ff" : colors.isDark ? "#5ac8fa" : "#0a6dc2";
    case "call":
      return colors.ink;
    case "add":
      return colors.go;
    case "del":
      return colors.stop;
    default:
      return undefined;
  }
}

/** The strips of a side fade, from clear to the surface's own colour. */
const FADE = [0.15, 0.45, 0.75, 0.95];
/** The steps of a folded code block's fade, from nothing to its card's colour. */
const FOLD_FADE = [0, 0.1, 0.22, 0.36, 0.5, 0.64, 0.78, 0.9];

/**
 * What scrolls sideways when it is wider than its box (code, a table): while there is more of it to the right, that edge fades
 * into the surface under it, so it reads as one that scrolls (iOS shows no bar until it moves, and a cut column looked like the
 * end of it).
 */
function SideScroll({ children, surface, style, contentContainerStyle }: { children: ReactNode; /** The colour the edge fades into: what is under the box. */ surface: string; style?: StyleProp<ViewStyle>; contentContainerStyle?: StyleProp<ViewStyle> }) {
  const [box, setBox] = useState(0);
  const [inner, setInner] = useState(0);
  const [x, setX] = useState(0);
  const more = box > 0 && inner - box - x > 4;
  const hex = surface.length === 7 ? surface : null;
  return (
    <View style={style}>
      <ScrollView testID="side-scroll" horizontal directionalLockEnabled nestedScrollEnabled showsHorizontalScrollIndicator={false} onLayout={(e) => setBox(e.nativeEvent.layout.width)} onContentSizeChange={(w) => setInner(w)} onScroll={(e) => setX(e.nativeEvent.contentOffset.x)} scrollEventThrottle={32} contentContainerStyle={contentContainerStyle}>
        {children}
      </ScrollView>
      {more && hex && (
        <View testID="side-fade" pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, right: 0, width: 28, flexDirection: "row" }}>
          {FADE.map((a) => (
            <View key={a} style={{ flex: 1, backgroundColor: `${hex}${Math.round(a * 255).toString(16).padStart(2, "0")}` }} />
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * `top`, a colour with its own see-through-ness ("#rrggbbaa"), laid over `under` ("#rrggbb"), as the one solid colour it comes
 * out as: an edge can only fade into a solid colour. Anything else gives back `top` as it is.
 */
export function laidOver(top: string, under: string): string {
  if (!/^#[0-9a-f]{8}$/i.test(top) || !/^#[0-9a-f]{6}$/i.test(under)) return top;
  const a = parseInt(top.slice(7, 9), 16) / 255;
  const channel = (i: number) => Math.round(parseInt(top.slice(i, i + 2), 16) * a + parseInt(under.slice(i, i + 2), 16) * (1 - a));
  return `#${[1, 3, 5].map((i) => channel(i).toString(16).padStart(2, "0")).join("")}`;
}

/** A code block's lines as one paragraph for the native text view, each token in its colour. */
function codeParagraphs(lines: ReturnType<typeof highlight>, code: string, colors: Palette): TextParagraph[] {
  const runs = lines.flatMap((line, i) => [...(i > 0 ? [{ text: "\n" }] : []), ...line.map((t) => ({ text: t.text, color: tokenColour(t.kind, colors), ...(tokenWeight(t.kind) ? { bold: true } : {}), ...(t.kind === "comment" ? { italic: true } : {}) }))]);
  return [{ runs, family: fonts.mono, size: 13, lineHeight: 20, color: code, indent: 0, hanging: 0, spacingBefore: 0 }];
}

/** How heavy each kind of token is: a name called is bold, as the board draws it. */
export const tokenWeight = (kind: TokenKind): "700" | undefined => (kind === "call" ? "700" : undefined);

/** A token's look: its colour, bold for a call, italic for a comment (nothing for plain words). */
export function tokenStyle(kind: TokenKind, colors: Palette): { color?: string; fontWeight?: "700"; fontStyle?: "italic" } | null {
  const color = tokenColour(kind, colors);
  const weight = tokenWeight(kind);
  if (!color && !weight) return null;
  return { ...(color ? { color } : {}), ...(weight ? { fontWeight: weight } : {}), ...(kind === "comment" ? { fontStyle: "italic" as const } : {}) };
}

/** A code block: the language and a Copy on top, the code below (it scrolls sideways rather than wrapping), a long one folded until opened. */
/** A path's last part: the file's own name. */
const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** A small tick, for Copied: 12 by 10, as the board draws it. */
function Tick({ color }: { color: string }) {
  return (
    <Svg width={12} height={10} viewBox="0 0 12 10" accessibilityElementsHidden>
      <Path d="m1.5 5 3 3 6-6.5" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Two arrows apart, for opening a code block in full: 14 by 14, stroke 1.6. */
function Expand({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 14 14" accessibilityElementsHidden>
      <Path d="M8 1h5v5M6 13H1V8M13 1 8.5 5.5M1 13l4.5-4.5" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Two sheets, for Copy: 14 by 16, stroke 1.6. */
function CopyMark({ color }: { color: string }) {
  return (
    <Svg width={14} height={16} viewBox="0 0 14 16" accessibilityElementsHidden>
      <Rect x={4} y={4} width={9} height={11} rx={2} fill="none" stroke={color} strokeWidth={1.6} />
      <Path d="M10 2.5V2a1 1 0 0 0-1-1H2a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h.5" fill="none" stroke={color} strokeWidth={1.6} />
    </Svg>
  );
}

function CodeBlock({ lang, text, tone, mark, title, start, end, onCard = false, native = false }: { lang: string; text: string; tone: Tone; mark?: string; /** The file it is from, when the fence names one. */ title?: string; /** The number of its first line. */ start?: number; /** And of its last, when the fence gives a range. */ end?: number; /** It sits on a card (your bubble), not on the page. */ onCard?: boolean; /** Drawn by the system's text view, so any part of it can be selected (see NativeProse). */ native?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const copy = () => {
    void Promise.resolve(Clipboard.setStringAsync(text)).catch(() => {});
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  const colors = useColors();
  const base = look_(tone, colors);
  // A tile you can see against what it sits on, as the Claude app sets its code: a card on the page, the page's colour inside a
  // card (your bubble), and a hairline round it either way.
  const l = tone === "ink" ? { ...base, raised: onCard ? colors.paper : colors.card } : base;
  const { lines: total, folds } = useMemo(() => foldOf(text), [text]);
  // Colour only on the page itself: on an ink bubble or the night screens the words stay one colour, as they always were.
  const inner = title && /^(diff|patch)$/i.test(lang) ? langOfPath(title) : "";
  const lines = useMemo(() => highlight(text, tone === "ink" ? lang : "", inner), [text, lang, tone, inner]);
  // A diff of a file goes by the file's language ("RUST lib.rs"), as the board names it.
  const shownLang = inner || lang;
  // What a search looks for in the folded part opens it: a match you can't see is no match to step to.
  const found = !!mark && folds && lines.slice(FOLDED_LINES).some((l) => hasMark(l.map((t) => t.text).join(""), mark));
  const folded = folds && !open && !found;
  // A diff's lines go on a wash each, green for what was added and coral for what went, with its sign in a gutter.
  const diff = tone === "ink" && lines.some((ln) => ln[0]?.kind === "add" || ln[0]?.kind === "del");
  const shown = folded ? lines.slice(0, FOLDED_LINES) : lines;
  const hit = useHit();
  // On a dark page, Saffron & Ink's code card: a ground a shade off black, a faint white edge, the language as a saffron eyebrow.
  const dark = colors.isDark && tone === "ink";
  const ground = dark ? CODE_GROUND : l.raised;
  const edge = dark ? "#ffffff1a" : colors.rule;
  const accent = useAccent();
  // A one-line shell command is a pill to copy: a saffron $, the command, and Copy.
  if (tone === "ink" && SHELL.has(lang.toLowerCase()) && total === 1 && text.trim().length <= 120) {
    return (
      <View testID="command-pill" style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingLeft: 14, paddingRight: 6, borderRadius: radius.pill, backgroundColor: ground, borderWidth: 1, borderColor: edge }}>
        <Text style={{ fontFamily: fonts.mono, fontSize: 14, color: accent }}>$</Text>
        <Text selectable numberOfLines={1} style={{ flex: 1, fontFamily: fonts.mono, fontSize: 14, color: l.code }}>
          {text.trim().replace(/^\$\s*/, "")}
        </Text>
        <PressScale accessibilityRole="button" accessibilityLabel={copied ? "Copied" : "Copy command"} onPress={copy} haptic="light" scaleTo={0.92} style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 34, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: copied ? (dark ? "#0f3a1a" : `${colors.go}26`) : colors.raised }}>
          {copied ? <Tick color={colors.go} /> : <CopyMark color={colors.ink} />}
          <Txt variant="small" style={{ fontWeight: "600", color: copied ? colors.go : colors.ink }}>
            {copied ? "Copied" : "Copy"}
          </Txt>
        </PressScale>
      </View>
    );
  }
  // In your own message, as the ComposeCode board draws it: a dark card with a pill on top (the language, the file and its lines)
  // and the code under it, with no header or Copy (it is what you sent).
  if (onCard && tone === "ink") {
    return (
      // It reaches almost to the bubble's edge (6 points in, where words sit 14 in), so a line of code has room to stay one line.
      <View testID="your-code" style={{ backgroundColor: dark ? "#0e0e10" : colors.paper, borderRadius: 15, paddingTop: 8, paddingHorizontal: 10, paddingBottom: 10, marginHorizontal: -8, marginTop: -4, gap: 6, overflow: "hidden" }}>
        <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 999, backgroundColor: dark ? "#00000066" : colors.wash }}>
          <Text style={{ color: dark ? colors.hi : colors.ink, fontSize: 12, lineHeight: 12, fontWeight: "700" }}>{(lang || "code").toUpperCase()}</Text>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.ink, fontSize: 12, lineHeight: 12 }}>
            {title ? fileName(title) : total === 1 ? "1 line" : `${total} lines`}
            {title && start !== undefined ? (
              <Text>
                {" · "}
                <Num size={12}>{end !== undefined && end !== start ? `${start}–${end}` : String(start)}</Num>
              </Text>
            ) : null}
          </Text>
        </View>
        <Text selectable style={[scale.mono, { fontSize: 12, lineHeight: 18, color: dark ? CODE_INK : l.code, paddingHorizontal: 2 }]}>
          {lines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 ? "\n" : ""}
              {line.map((t, j) => {
                const s = tokenStyle(t.kind, colors);
                return s ? (
                  <Text key={j} style={s}>
                    {t.text}
                  </Text>
                ) : (
                  t.text
                );
              })}
            </Fragment>
          ))}
        </Text>
      </View>
    );
  }
  return (
    <View style={{ backgroundColor: ground, borderRadius: 18, overflow: "hidden", borderWidth: tone === "ink" ? (dark ? 1 : StyleSheet.hairlineWidth) : 0, borderColor: edge }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 14, paddingRight: 6, minHeight: 40, borderBottomWidth: dark ? 1 : 0, borderBottomColor: "#ffffff12" }}>
        {/* The language as an eyebrow (saffron on the dark page), how many lines, and a round copy button. */}
        {!!shownLang && (
          <Txt variant="eyebrow" tone={l.label} style={[{ fontSize: 12, lineHeight: 16 }, dark ? { color: colors.hi } : null]}>
            {shownLang}
          </Txt>
        )}
        <Txt variant="small" tone={l.label} numberOfLines={1} style={{ flex: 1 }}>
          {title ? (start !== undefined && end !== undefined ? `${fileName(title)} · ${start}–${end}` : folds ? fileName(title) : `${fileName(title)} · ${total === 1 ? "1 line" : `${total} lines`}`) : total === 1 ? "1 line" : `${total} lines`}
        </Txt>
        {folds && tone === "ink" && (
          <PressScale accessibilityRole="button" accessibilityLabel="Open the code in full" onPress={() => setFull(true)} hitSlop={6} haptic="select" scaleTo={0.9} style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: dark ? colors.raised : "transparent" }}>
            <Expand color={dark ? colors.ink : colors.ink3} />
          </PressScale>
        )}
        <PressScale accessibilityRole="button" accessibilityLabel={copied ? "Copied" : "Copy code"} onPress={copy} hitSlop={6} haptic="light" scaleTo={0.9} style={{ minWidth: 32, height: 32, paddingHorizontal: copied ? 10 : 0, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: dark ? colors.raised : "transparent" }}>
          {copied ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Tick color={colors.go} />
              <Txt variant="tiny" tone="go" style={{ fontWeight: "600" }}>
                Copied
              </Txt>
            </View>
          ) : (
            <CopyMark color={dark ? colors.ink : colors.ink3} />
          )}
        </PressScale>
      </View>
      {/* Long lines wrap: the sideways scroll could not be dragged on the phone, and a line off the screen cannot be read. */}
      <View style={{ paddingHorizontal: 14, paddingTop: dark ? 10 : 0, paddingBottom: folds ? 6 : diff ? 10 : 12 }}>
        {/* A folded block fades into its card over the last 40 points, the cue that there is more under it. */}
        {folded && ground.length === 7 && (
          <View testID="fold-fade" pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 40, zIndex: 1 }}>
            {FOLD_FADE.map((a) => (
              <View key={a} style={{ flex: 1, backgroundColor: `${ground}${Math.round(a * 255).toString(16).padStart(2, "0")}` }} />
            ))}
          </View>
        )}
        {diff ? (
          <View style={{ marginHorizontal: -14 }}>
            {shown.map((line, i) => {
              const k = line[0]?.kind;
              const whole = line.map((t) => t.text).join("");
              const signed = k === "add" || k === "del";
              const sign = signed ? whole.charAt(0) : " ";
              // A context line carries its own leading space where a changed line carries its sign, so both lose their first character.
              const rest = signed || (k !== "meta" && whole.startsWith(" ")) ? whole.slice(1) : whole;
              // Its code as tokens: those after the sign, or the line less its sign when it came whole.
              const code = signed ? (line.length > 1 ? line.slice(1) : [{ kind: "plain" as const, text: rest }]) : k === "meta" ? [] : whole.startsWith(" ") ? [{ ...line[0], text: line[0].text.slice(1) }, ...line.slice(1)] : line;
              return (
                <View key={i} accessible accessibilityLabel={`${k === "add" ? "Added" : k === "del" ? "Removed" : "Unchanged"}: ${rest}`} style={{ flexDirection: "row", paddingHorizontal: 14, backgroundColor: k === "add" ? (dark ? "#0f3a1a" : `${colors.go}26`) : k === "del" ? (dark ? "#3d1712" : `${colors.stop}26`) : "transparent" }}>
                  <Text accessibilityElementsHidden style={[scale.mono, { width: 16, lineHeight: 20, color: k === "add" ? colors.go : k === "del" ? colors.stop : colors.ink3 }]}>
                    {sign}
                  </Text>
                  <Text selectable style={[scale.mono, { flex: 1, lineHeight: 20, color: k === "meta" ? colors.ink3 : dark ? CODE_INK : l.code }]}>
                    {k === "meta" || !rest
                      ? rest || " "
                      : code.map((t, j) => {
                          const s = tokenStyle(t.kind === "add" || t.kind === "del" ? "plain" : t.kind, colors);
                          return s ? (
                            <Text key={j} style={s}>
                              {t.text}
                            </Text>
                          ) : (
                            t.text
                          );
                        })}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : native ? (
          <NativeProse paragraphs={codeParagraphs(shown, dark ? CODE_INK : l.code, colors)} linkColor={l.code} />
        ) : (
        <Text selectable style={[scale.mono, { lineHeight: 20, color: dark ? CODE_INK : l.code }]}>
          {shown.map((line, i) => (
            <Fragment key={i}>
              {i > 0 ? "\n" : ""}
              {(mark ? markTokens(line, mark) : line.map((t) => ({ ...t, hit: false }))).map((t, j) => {
                const s = tokenStyle(t.kind, colors);
                return s || t.hit ? (
                  <Text key={j} style={t.hit ? hit : s!}>
                    {t.text}
                  </Text>
                ) : (
                  t.text
                );
              })}
            </Fragment>
          ))}
        </Text>
        )}
      </View>
      {folds && (
        <PressScale accessibilityRole="button" accessibilityLabel={folded ? `Show all ${total} lines of code` : "Show less code"} accessibilityState={{ expanded: !folded }} onPress={() => setOpen((o) => !o)} haptic="select" scaleTo={0.97} style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, borderTopWidth: 1, borderTopColor: dark ? "#ffffff12" : l.line }}>
          <Txt variant="small" style={{ fontSize: 15, fontWeight: "600" }}>
            {folded ? "Show all" : "Show less"}
          </Txt>
          {folded && (
            <Txt variant="num" style={{ fontSize: 15, color: colors.ink }}>
              {total}
            </Txt>
          )}
          {folded && (
            <Txt variant="small" style={{ fontSize: 15, fontWeight: "600" }}>
              lines
            </Txt>
          )}
          <Chevron open={!folded} size={6} down />
        </PressScale>
      )}
      {full && <CodeSheet lang={lang} title={title} start={start} text={text} lines={lines} ground={dark ? CODE_GROUND : l.raised} ink={dark ? CODE_INK : l.code} colourOf={tokenColour} onClose={() => setFull(false)} />}
    </View>
  );
}

/** Saffron & Ink's code ground on a dark page, a shade off black, and its words: a soft white, so colour reads in it. */
export const CODE_GROUND = "#0e0e10";
const CODE_INK = "#d1d1d6";
/** The languages a one-line block is a command in. */
const SHELL = new Set(["sh", "bash", "zsh", "shell", "console", "terminal"]);

/** A column no wider than this (a cell wraps past it): on a phone the next column still shows the start of itself. */
const COLUMN_MAX = 180;
/** How wide a heading's letter is, in bold: wider than a cell's, or a heading as long as its column broke mid-word ("Remove / d"). */
const HEAD_CHAR = 8.6;

/** What a column of a table needs, from what is longest in it: wide enough to read, narrow enough to leave room for the next. */
const columnWidth = (head: Span[], cells: Span[][]) => Math.round(Math.min(COLUMN_MAX, Math.max(72, plainText(head).length * HEAD_CHAR + 30, Math.max(0, ...cells.map((c) => plainText(c).length)) * 7.6 + 26)));

/**
 * A table in a box of its own: the header on a tint, a line between rows, columns as wide as their content (up to a
 * limit, past which a cell wraps), aligned as the table says. It scrolls sideways in there when it can't fit, not the page.
 */
function Table({ block, tone, mark, surface }: { block: Extract<Block, { kind: "table" }>; tone: Tone; mark?: string; surface: string }) {
  const widths = block.head.map((h, c) => columnWidth(h, block.rows.map((r) => r[c] ?? [])));
  const textAlign = (a: Align) => a;
  const colors = useColors();
  const { raised, line } = look_(tone, colors);
  const row = (cells: Span[][], key: string, head: boolean, last: boolean) => (
    <View key={key} accessibilityRole={head ? "header" : undefined} style={{ flexDirection: "row", backgroundColor: head ? raised : "transparent", borderBottomWidth: last ? 0 : 1, borderBottomColor: line }}>
      {cells.map((cell, c) => (
        <View key={c} style={{ width: widths[c], paddingHorizontal: 12, paddingVertical: 8, borderLeftWidth: c === 0 ? 0 : 1, borderLeftColor: line, justifyContent: "center" }}>
          <Txt variant="small" tone={tone} selectable style={{ textAlign: textAlign(block.align[c] ?? "left"), fontWeight: head ? "700" : undefined }}>
            <Spans spans={cell} tone={tone} mark={mark} />
          </Txt>
        </View>
      ))}
    </View>
  );
  return (
    <SideScroll surface={surface} style={{ borderWidth: 1, borderColor: line, borderRadius: radius.inner, overflow: "hidden" }}>
      <View>
        {row(block.head, "head", true, block.rows.length === 0)}
        {block.rows.map((r, i) => row(r, `r${i}`, false, i === block.rows.length - 1))}
      </View>
    </SideScroll>
  );
}

/** How wide the room for a bullet is: the dot and a little over, so the words aren't left a gap after it (a number gets room for two digits, and more if it needs it). */
const BULLET_WIDTH = 10;

/** Claude's text: headings, paragraphs, lists, tables, quotes, rules and code blocks. Memoised per text, so only a streaming block redraws. */
export const Markdown = memo(function Markdown({ text, tone = "ink", voice, summary = false, selectable = true, mark, files, onFile, surface, native = false, onQuote }: { text: string; /** A turn's summary: its first paragraph is the lead, its headings eyebrows, its bullets saffron (Saffron & Ink). */ summary?: boolean; tone?: Tone; /** Whose words these are, in a chat: Claude's are set in the serif at 18, yours at 17. Left out, the body type of a card or a page. */ voice?: "reply" | "you"; /** What the words sit on (a table's edge fades into it while it scrolls sideways): the page unless said. */ surface?: string; /** False where a long press means something else (a message's actions); code and tables stay selectable. */ selectable?: boolean; /** What a chat search looks for: marked wherever it is in the text. Leave it out when not searching, so the text is not drawn again. */ mark?: string; /** The files this message's turn edited: a path to one of them in the words is a link to its diff. */ files?: string[]; onFile?: (path: string) => void; /** Claude's words are drawn by the system's text view where this build has it (see NativeProse): holding selects any part of them. Not while searching, whose marks it doesn't draw. */ native?: boolean; /** The selection's menu offers Quote, which hands the picked words here. */ onQuote?: (text: string) => void }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const colors = useColors();
  const accent = useAccent();
  const set = voice === "reply" ? replyText : voice === "you" ? yourText : undefined;
  // Where a tap can open a change: a link to a file always can, and code naming one of the turn's files too.
  const links = useMemo(() => (onFile ? { files: files ?? NO_FILES, onFile, short: !!summary } : null), [files, onFile, summary]);
  const drawnNatively = native && !mark && voice === "reply" && nativeTextAvailable();
  const look = useMemo<ProseLook>(
    () => ({
      family: replyText.fontFamily,
      size: replyText.fontSize ?? 17,
      lineHeight: replyText.lineHeight ?? 25,
      headingSize: replyHeading.fontSize ?? 20,
      color: colors[tone === "on-ink" ? "onInk" : tone === "ink" ? "ink" : "nightText"],
      quiet: colors.ink2,
      done: colors.ink3,
      codeBackground: look_(tone, colors).wash,
      accent,
      mono: fonts.mono,
      monoSize: 13,
      ...(summary ? { summary: { leadSize: replyLead.fontSize ?? 20, leadLineHeight: replyLead.lineHeight ?? 27, eyebrowSize: scale.eyebrow.fontSize ?? 13, eyebrowLineHeight: scale.eyebrow.lineHeight ?? 18, eyebrowColor: colors.ink2, bullet: colors.hi, rest: colors.ink2, quietBullet: colors.isDark ? "#48484a" : colors.ink3, bulletInk: colors.isDark ? "#c7c7cc" : "#48484a", bulletSize: 16, bulletLineHeight: 24 } } : {}),
    }),
    [colors, tone, accent, summary],
  );
  const fileOf = useMemo(() => (links ? (code: string) => fileNamed(code, links.files) ?? pathNamed(code) : null), [links]);
  const block = (b: Block, i: number) => {
    switch (b.kind) {
      case "heading":
        // A summary's headings are eyebrows: small grey capitals over what they head.
        if (summary)
          return (
            <Txt key={i} variant="eyebrow" tone="ink2" selectable={selectable} accessibilityRole="header" style={{ marginTop: i > 0 ? 10 : 0 }}>
              <Spans spans={b.spans} tone={tone} mark={mark} />
            </Txt>
          );
        return b.level <= 2 ? (
          <Txt key={i} variant="heading" tone={tone} selectable={selectable} accessibilityRole="header" style={[voice === "reply" ? replyHeading : null, { marginTop: 4 }]}>
            <Spans spans={b.spans} tone={tone} mark={mark} />
          </Txt>
        ) : (
          <Txt key={i} variant="body" tone={tone} selectable={selectable} accessibilityRole="header" style={[set, { fontWeight: "700", marginTop: 2 }]}>
            <Spans spans={b.spans} tone={tone} mark={mark} />
          </Txt>
        );
      case "paragraph":
        return (
          <Txt key={i} variant="body" tone={tone} selectable={selectable} style={[set, summary && i === 0 ? replyLead : null]}>
            <Spans spans={b.spans} tone={tone} mark={mark} />
          </Txt>
        );
      case "list":
        return (
          <View key={i} style={{ gap: 4 }}>
            {b.items.map((item, j) => {
              const m = b.meta[j];
              return (
                <View key={j} style={{ flexDirection: "row", gap: m.checked !== null ? 8 : 6, paddingLeft: m.depth * 18 }}>
                  {m.checked !== null ? (
                    <View style={{ width: 22, alignItems: "flex-start" }}>
                      <TaskBox checked={m.checked} />
                    </View>
                  ) : (
                    <Txt variant="body" tone={tone} style={[set, { minWidth: b.ordered ? 22 : BULLET_WIDTH }, summary ? { color: colors.hi, fontWeight: "700" } : null]}>
                      {m.marker}
                    </Txt>
                  )}
                  <Txt variant="body" tone={m.checked ? "ink3" : tone} selectable={selectable} style={[set, { flexGrow: 1, flexShrink: 1, textDecorationLine: m.checked ? "line-through" : "none" }]}>
                    <Spans spans={item} tone={tone} mark={mark} />
                  </Txt>
                </View>
              );
            })}
          </View>
        );
      case "quote":
        return (
          // In the quote's own tone: on your ink bubble a grey quote was dark on dark.
          <View key={i} style={{ borderLeftWidth: 3, borderLeftColor: look_(tone, colors).bar, paddingLeft: 10, opacity: tone === "on-ink" ? 0.8 : 1 }}>
            <Txt variant="body" tone={look_(tone, colors).quote} selectable={selectable} style={set}>
              <Spans spans={b.spans} tone={tone} mark={mark} />
            </Txt>
          </View>
        );
      case "table":
        return <Table key={i} block={b} tone={tone} mark={mark} surface={surface ?? (tone === "ink" ? colors.paper : tone === "on-ink" ? "" : colors.night)} />;
      case "rule":
        return <View key={i} accessibilityElementsHidden style={{ height: 1, backgroundColor: look_(tone, colors).line, marginVertical: 6 }} />;
      case "code": {
        const code = <CodeBlock key={i} lang={b.lang} text={b.text} title={b.title} start={b.start} end={b.end} tone={tone} mark={mark} onCard={voice === "you"} native={drawnNatively} />;
        return b.lang.toLowerCase() === "architecture" ? <ArchitectureDiagram key={i} text={b.text} fallback={code} /> : code;
      }
    }
  };
  const body = drawnNatively ? (
    <View style={{ gap: 8 }}>
      {pieces(blocks).map((p, n, all) => {
        // A code card sits 14 from the prose on either side of it (the gap is 8, and 6 more is added).
        const nearCode = (q: (typeof all)[number] | undefined) => q?.kind === "block" && q.block.kind === "code";
        const apart = n > 0 && (nearCode(p) || nearCode(all[n - 1]));
        if (p.kind === "block") return apart ? <View key={p.at} style={{ marginTop: 6 }}>{block(p.block, p.at)}</View> : block(p.block, p.at);
        const words = <NativeProse key={p.at} paragraphs={proseParagraphs(p.blocks, look, fileOf)} linkColor={accent} onFile={links?.onFile} onQuote={onQuote} />;
        // A quote in its bar, as the React one has it.
        return p.quote ? (
          <View key={p.at} style={{ borderLeftWidth: 3, borderLeftColor: look_(tone, colors).bar, paddingLeft: 10, marginTop: apart ? 6 : 0 }}>
            {words}
          </View>
        ) : apart ? (
          <View key={p.at} style={{ marginTop: 6 }}>{words}</View>
        ) : (
          words
        );
      })}
    </View>
  ) : (
    <View style={{ gap: 8 }}>{blocks.map((b, i) => (i > 0 && (b.kind === "code" || blocks[i - 1].kind === "code") ? <View key={i} style={{ marginTop: 6 }}>{block(b, i)}</View> : block(b, i)))}</View>
  );
  return links ? <FileLinks.Provider value={links}>{body}</FileLinks.Provider> : body;
});
