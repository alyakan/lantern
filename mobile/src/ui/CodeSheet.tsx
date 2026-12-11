import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import type { Token, TokenKind } from "../view/highlight";
import { Num, Segmented, Txt } from "./components";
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
  const gutter = Math.max(2, String(last).length) * 8 + 4;
  const copy = () => {
    void Promise.resolve(Clipboard.setStringAsync(text)).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const body = (
    <View>
      {lines.map((line, i) => (
        <View key={i} accessible accessibilityLabel={`Line ${start + i}: ${line.map((t) => t.text).join("")}`} style={{ flexDirection: "row", gap: 10 }}>
          <Text accessibilityElementsHidden style={{ width: gutter, textAlign: "right", fontFamily: fonts.mono, fontSize: 13, lineHeight: 21, color: "#48484a" }}>
            {start + i}
          </Text>
          <Text selectable style={[{ fontFamily: fonts.mono, fontSize: 13, lineHeight: 21, color: ink }, mode === "wrap" ? { flex: 1 } : null]}>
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
          <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingTop: 14 }}>
            <SheetPill label="Close" onPress={close} />
            <View style={{ flexShrink: 1, alignItems: "flex-end" }}>
              <Txt variant="body" accessibilityRole="header" numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
                {title ?? (lang ? `${lang} code` : "Code")}
              </Txt>
              <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18, color: "#9a9aa1" }}>
                {lang ? <Txt variant="small" style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: colors.hi }}>{lang.toUpperCase()}</Txt> : null}
                {lang ? " · " : ""}
                <Num size={13} color="#9a9aa1">{lines.length}</Num>
                {lines.length === 1 ? " line" : " lines"}
              </Txt>
            </View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingTop: 0, paddingBottom: 14 }}>
            <Segmented label="Long lines" value={mode} options={[{ id: "scroll", label: "Scroll" }, { id: "wrap", label: "Wrap" }]} onChange={setMode} height={30} fontSize={13} muted style={{ width: 150 }} />
            <PressScale accessibilityRole="button" accessibilityLabel={copied ? "Copied" : "Copy"} onPress={copy} haptic="light" scaleTo={0.95} style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 34, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: copied ? "#0f3a1a" : colors.hi }}>
              {!copied && <ToolIcon name="copy" color="#1a1712" />}
              <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: copied ? colors.go : "#1a1712" }}>
                {copied ? "Copied" : "Copy"}
              </Txt>
            </PressScale>
          </View>
          <View style={{ flex: 1, marginHorizontal: 8, marginBottom: Math.max(insets.bottom, 8), borderRadius: 22, backgroundColor: "#000000", overflow: "hidden" }}>
            <ScrollView ref={scroll} testID="code-sheet-lines" contentContainerStyle={{ paddingVertical: 12, paddingLeft: 6, paddingRight: 12 }}>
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
