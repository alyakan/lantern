import { ScrollView, StyleSheet, Text, View } from "react-native";
import { PressScale } from "../ui/motion";
import { Sheet, SheetBar } from "../ui/Sheet";
import { Num, Txt } from "../ui/components";
import { tokenStyle } from "../ui/Markdown";
import { highlight } from "../view/highlight";
import { depth, fonts, space, useColors } from "../ui/theme";
import { langTag, nameAndDir, unfenced } from "../view/addCode";
import { linesOf, previewOf } from "../view/paste";

/** What a long paste is called on its card. */
const sizeOf = (text: string) => {
  const n = linesOf(text);
  return n > 1 ? `${n} lines` : `${text.length} characters`;
};

/**
 * A long paste, held above the message box instead of in it, as the Claude app does: its first lines, a PASTED tag, a small ×
 * to take it off, and a tap to read all of it.
 */
/** The pill on top of a code card: the language in saffron, then the file and its lines ("TS connection.ts · 84–87"), or how long it is. */
export function CodePill({ lang, path, start, end, size, tint = true }: { lang: string; path?: string; start?: number; end?: number; size: string; /** On a saffron wash (the message box's card), or the card's own dark. */ tint?: boolean }) {
  const colors = useColors();
  return (
    <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 999, backgroundColor: tint ? (colors.isDark ? "#f2b70526" : colors.hiSoft) : colors.isDark ? "#00000066" : colors.wash }}>
      <Text style={{ color: colors.isDark ? colors.hi : colors.ink, fontSize: 12, lineHeight: 12, fontWeight: "700" }}>{langTag(lang).toUpperCase()}</Text>
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.ink, fontSize: 12, lineHeight: 12 }}>
        {path ? nameAndDir(path).name : size}
        {path && start !== undefined ? (
          <Text>
            {" · "}
            <Num size={12}>{end !== undefined && end !== start ? `${start}–${end}` : String(start)}</Num>
          </Text>
        ) : null}
      </Text>
    </View>
  );
}

/** Code in a few lines, coloured as its language: the first lines of a card. */
function CodeLines({ code, lang, lines }: { code: string; lang: string; lines: number }) {
  const colors = useColors();
  const shown = highlight(code.split("\n").slice(0, lines).join("\n"), lang);
  return (
    <Text numberOfLines={lines} style={{ color: colors.isDark ? "#d1d1d6" : colors.ink2, fontFamily: fonts.mono, fontSize: 12, lineHeight: 18 }}>
      {shown.map((line, i) => (
        <Text key={i}>
          {i > 0 ? "\n" : ""}
          {line.map((t, j) => {
            const c = tokenStyle(t.kind, colors);
            return c ? (
              <Text key={j} style={c}>
                {t.text}
              </Text>
            ) : (
              t.text
            );
          })}
        </Text>
      ))}
    </Text>
  );
}

export function PastedCards({ items, onOpen, onRemove }: { items: { id: string; text: string }[]; onOpen: (id: string) => void; onRemove: (id: string) => void }) {
  const colors = useColors();
  const codes = items.map((p, i) => ({ p, i, code: unfenced(p.text) })).filter((c) => c.code);
  const texts = items.map((p, i) => ({ p, i })).filter(({ p }) => !unfenced(p.text));
  return (
    <View>
      {/* Code added from the +, as the ComposeCode board draws it: a card across the box, its pill (language, file and lines), a
          round × to take it off, and its first two lines in colour. */}
      {codes.map(({ p, i, code }) => (
        <View key={p.id} style={{ marginBottom: 6 }}>
          <PressScale accessibilityRole="button" accessibilityLabel={`Code ${i + 1}, ${langTag(code!.lang)}${code!.path ? `, ${code!.path}, lines ${code!.start} to ${code!.end}` : `, ${sizeOf(code!.code)}`}`} accessibilityHint="Opens all of it" onPress={() => onOpen(p.id)} haptic="select" scaleTo={0.98} reach={false} style={{ borderRadius: 18, backgroundColor: colors.isDark ? "#0e0e10" : colors.card, borderWidth: colors.isDark ? 0 : StyleSheet.hairlineWidth, borderColor: colors.rule, paddingVertical: 8, paddingHorizontal: 10, paddingRight: 46, gap: 6, overflow: "hidden" }}>
            <CodePill lang={code!.lang} path={code!.path} start={code!.start} end={code!.end} size={sizeOf(code!.code)} />
            <View style={{ height: 36, overflow: "hidden" }}>
              <CodeLines code={code!.code} lang={code!.lang} lines={2} />
              {/* The second line fades out, as the board draws it (a mask on the web, steps of the card's own colour here). */}
              <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 18 }}>
                {[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((a) => (
                  <View key={a} style={{ flex: 1, backgroundColor: `${colors.isDark ? "#0e0e10" : "#ffffff"}${Math.round(a * 255).toString(16).padStart(2, "0")}` }} />
                ))}
              </View>
            </View>
          </PressScale>
          <PressScale accessibilityRole="button" accessibilityLabel={`Remove code ${i + 1}`} onPress={() => onRemove(p.id)} hitSlop={8} haptic="light" scaleTo={0.85} reach={false} style={{ position: "absolute", top: 8, right: 10, width: 26, height: 26, borderRadius: 13, backgroundColor: colors.isDark ? "#48484a" : colors.wash, alignItems: "center", justifyContent: "center" }}>
            <View accessibilityElementsHidden style={{ position: "absolute", width: 10, height: 1.8, borderRadius: 1, backgroundColor: colors.isDark ? "#ffffff" : colors.ink, transform: [{ rotate: "45deg" }] }} />
            <View accessibilityElementsHidden style={{ position: "absolute", width: 10, height: 1.8, borderRadius: 1, backgroundColor: colors.isDark ? "#ffffff" : colors.ink, transform: [{ rotate: "-45deg" }] }} />
          </PressScale>
        </View>
      ))}
      {texts.length > 0 && (
    <ScrollView horizontal accessibilityLabel="Pasted text" showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 2 }} style={{ flexGrow: 0 }}>
      {texts.map(({ p, i }) => {
        return (
        <View key={p.id} style={{ width: 150, height: 88 }}>
          <PressScale accessibilityRole="button" accessibilityLabel={`Pasted text ${i + 1}, ${sizeOf(p.text)}`} accessibilityHint="Opens all of it" onPress={() => onOpen(p.id)} haptic="select" scaleTo={0.96} reach={false} style={[{ flex: 1, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.rule, backgroundColor: colors.card, padding: 10, justifyContent: "space-between" }, depth(colors.isDark)]}>
            <Text numberOfLines={3} style={{ color: colors.ink2, fontSize: 12, lineHeight: 16 }}>
              {previewOf(p.text)}
            </Text>
            <View style={{ alignSelf: "flex-start", borderRadius: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.rule, paddingHorizontal: 6, paddingVertical: 1 }}>
              <Text style={{ color: colors.ink3, fontSize: 10, letterSpacing: 0.6, fontWeight: "600" }}>PASTED</Text>
            </View>
          </PressScale>
          <PressScale accessibilityRole="button" accessibilityLabel={`Remove pasted text ${i + 1}`} onPress={() => onRemove(p.id)} hitSlop={12} haptic="light" scaleTo={0.85} reach={false} style={{ position: "absolute", top: 5, right: 5, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}>
            <View accessibilityElementsHidden style={{ position: "absolute", width: 9, height: 1.5, borderRadius: 1, backgroundColor: "#ffffff", transform: [{ rotate: "45deg" }] }} />
            <View accessibilityElementsHidden style={{ position: "absolute", width: 9, height: 1.5, borderRadius: 1, backgroundColor: "#ffffff", transform: [{ rotate: "-45deg" }] }} />
          </PressScale>
        </View>
        );
      })}
    </ScrollView>
      )}
    </View>
  );
}

/** All of a long paste or a long message, to read and select. */
export function PastedSheet({ text, onClose }: { text: string; onClose: () => void }) {
  const colors = useColors();
  return (
    <Sheet size="large" onClose={onClose}>
      {(close, scroll) => (
        <View style={{ flex: 1 }}>
          <SheetBar title="Pasted text" close={{ label: "Close", onPress: close }} />
          <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 6, paddingBottom: space.lg }}>
            {/* In the page's ink: a Text with no colour is black, which can't be read on the dark sheet. */}
            <Text selectable testID="pasted-sheet-text" style={{ color: colors.ink, fontFamily: fonts.mono, fontSize: 13, lineHeight: 19 }}>
              {text}
            </Text>
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}

/**
 * A long message of yours in the chat: its first lines in the bubble, fading out, and what it holds, which opens all of it.
 * (The Claude app does not print a page of pasted text into the conversation.)
 */
export function LongMessage({ text, onOpen }: { text: string; onOpen: () => void }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={`Long message, ${sizeOf(text)}`} accessibilityHint="Opens all of it" onPress={onOpen} haptic="select" scaleTo={0.98} reach={false}>
      <View testID="long-message" style={{ gap: 6 }}>
        <Text numberOfLines={5} style={{ color: colors.ink, fontSize: 15, lineHeight: 21 }}>
          {previewOf(text, 5)}
        </Text>
        <Txt variant="tiny" tone="ink3">
          Pasted text · {sizeOf(text)}
        </Txt>
      </View>
    </PressScale>
  );
}
