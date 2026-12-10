import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import type { Token, TokenKind } from "../view/highlight";
import { Segmented, Txt } from "./components";
import { PressScale } from "./motion";
import { Sheet, SheetPill } from "./Sheet";
import { fonts, radius, useColors, type Palette } from "./theme";
import { ToolIcon } from "./ToolIcon";

/**
 * A code block in full, as the CodeSheet board draws it: Close, the file's name with its language and length, Scroll or Wrap, a
 * saffron Copy, and the code on its dark ground with a number by each line (wrapped lines keep theirs at the top).
 */
export function CodeSheet({ lang, title, start = 1, text, lines, ground, ink, colourOf, onClose }: {
  lang: string;
  title?: string;
  /** The number of the first line. */
  start?: number;
  text: string;
  lines: Token[][];
  ground: string;
  ink: string;
  colourOf: (kind: TokenKind, colors: Palette) => string | undefined;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<"scroll" | "wrap">("wrap");
  const [copied, setCopied] = useState(false);
  const last = start + lines.length - 1;
  const gutter = Math.max(2, String(last).length) * 9 + 8;
  const copy = () => {
    void Promise.resolve(Clipboard.setStringAsync(text)).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const body = (
    <View>
      {lines.map((line, i) => (
        <View key={i} accessible accessibilityLabel={`Line ${start + i}: ${line.map((t) => t.text).join("")}`} style={{ flexDirection: "row", gap: 10 }}>
          <Text accessibilityElementsHidden style={{ width: gutter, textAlign: "right", fontFamily: fonts.mono, fontSize: 14, lineHeight: 21, color: colors.ink3 }}>
            {start + i}
          </Text>
          <Text selectable style={[{ fontFamily: fonts.mono, fontSize: 14, lineHeight: 21, color: ink }, mode === "wrap" ? { flex: 1 } : null]}>
            {line.length === 0 ? " " : null}
            {line.map((t, j) => {
              const c = colourOf(t.kind, colors);
              const bold = t.kind === "call";
              return c ? (
                <Text key={j} style={{ color: c, fontWeight: bold ? "700" : undefined, fontStyle: t.kind === "comment" ? "italic" : "normal" }}>
                  {t.text}
                </Text>
              ) : (
                t.text
              );
            })}
          </Text>
        </View>
      ))}
    </View>
  );
  return (
    <Sheet size="large" onClose={onClose}>
      {(close, scroll) => (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12, paddingHorizontal: 18, paddingTop: 14 }}>
            <SheetPill label="Close" onPress={close} />
            <View style={{ flexShrink: 1, alignItems: "flex-end" }}>
              <Txt variant="body" accessibilityRole="header" numberOfLines={1} style={{ fontSize: 19, lineHeight: 24, fontWeight: "700" }}>
                {title ?? (lang ? `${lang} code` : "Code")}
              </Txt>
              <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20 }}>
                {lang ? <Txt variant="small" style={{ fontSize: 15, lineHeight: 20, fontWeight: "700", color: colors.hi }}>{lang.toUpperCase()}</Txt> : null}
                {lang ? " · " : ""}
                {lines.length === 1 ? "1 line" : `${lines.length} lines`}
              </Txt>
            </View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 14 }}>
            <Segmented label="Long lines" value={mode} options={[{ id: "scroll", label: "Scroll" }, { id: "wrap", label: "Wrap" }]} onChange={setMode} style={{ width: 150 }} />
            <PressScale accessibilityRole="button" accessibilityLabel={copied ? "Copied" : "Copy"} onPress={copy} haptic="light" scaleTo={0.95} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: copied ? `${colors.go}33` : colors.hi, borderWidth: 1, borderColor: copied ? "transparent" : "#ffffff59" }}>
              {!copied && <ToolIcon name="copy" color="#1a1712" />}
              <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "700", color: copied ? colors.go : "#1a1712" }}>
                {copied ? "Copied" : "Copy"}
              </Txt>
            </PressScale>
          </View>
          <View style={{ flex: 1, marginHorizontal: 8, marginBottom: Math.max(insets.bottom, 8), borderRadius: 28, backgroundColor: ground, overflow: "hidden" }}>
            <ScrollView ref={scroll} testID="code-sheet-lines" contentContainerStyle={{ paddingVertical: 14, paddingLeft: 6, paddingRight: 16 }}>
              {mode === "wrap" ? (
                body
              ) : (
                <ScrollView horizontal directionalLockEnabled nestedScrollEnabled showsHorizontalScrollIndicator={false}>
                  {body}
                </ScrollView>
              )}
            </ScrollView>
          </View>
        </View>
      )}
    </Sheet>
  );
}
