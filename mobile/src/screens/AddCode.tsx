import { useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { Button, Eyebrow, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { Sheet, SheetBar } from "../ui/Sheet";
import { CODE_GROUND } from "../ui/Markdown";
import { fonts, radius, space, useColors } from "../ui/theme";
import { CODE_LANGS, fenced, guessLang } from "../view/addCode";

/**
 * Saffron & Ink's "Add code", from the message box's +: paste code (or type it) on the code card's own dark ground, say its
 * language (guessed from the code until one is picked), and Add code puts it above the box as a code card, sent as a fenced block
 * with the message. (Picking lines from a file on the Mac, the board's other tab, needs the Mac to send a file's lines: not yet.)
 */
export function AddCodeSheet({ onAdd, onClose }: { onAdd: (block: string) => void; onClose: () => void }) {
  const colors = useColors();
  const [code, setCode] = useState("");
  // The language picked, or null while it is guessed from the code.
  const [picked, setPicked] = useState<string | null>(null);
  const lang = picked ?? guessLang(code);
  const ready = code.trim().length > 0;
  return (
    <Sheet size="large" onClose={onClose}>
      {(close, scroll) => (
        <View style={{ flex: 1 }}>
          <SheetBar title="Add code" close={{ label: "Close", onPress: close }} />
          <ScrollView ref={scroll} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 6, paddingBottom: space.lg, gap: 14 }}>
            <View style={{ borderRadius: 18, backgroundColor: colors.isDark ? CODE_GROUND : colors.raised, borderWidth: 1, borderColor: colors.rule, padding: 12, gap: 8 }}>
              <Txt variant="eyebrow" style={{ color: colors.hi }}>
                {lang ? CODE_LANGS.find((l) => l.id === lang)?.label ?? lang : "Plain text"}
                {picked === null && lang ? " · guessed" : ""}
              </Txt>
              <TextInput
                accessibilityLabel="Code to add"
                value={code}
                onChangeText={setCode}
                multiline
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                autoComplete="off"
                smartInsertDelete={false}
                placeholder="Paste or type code"
                placeholderTextColor={colors.ink3}
                selectionColor={colors.hi}
                style={{ minHeight: 180, color: colors.isDark ? "#d1d1d6" : colors.ink, fontFamily: fonts.mono, fontSize: 13, lineHeight: 19, textAlignVertical: "top", padding: 0 }}
              />
            </View>
            <View style={{ gap: 8 }}>
              <Eyebrow>Language</Eyebrow>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {CODE_LANGS.map((l) => {
                  const on = l.id === lang;
                  return (
                    <PressScale key={l.id || "plain"} accessibilityRole="radio" accessibilityLabel={l.label} accessibilityState={{ selected: on, checked: on }} onPress={() => setPicked(l.id)} haptic="select" scaleTo={0.94} style={{ minHeight: 36, paddingHorizontal: 14, justifyContent: "center", borderRadius: radius.pill, borderWidth: 1.5, borderColor: on ? colors.hi : "transparent", backgroundColor: on ? (colors.isDark ? `${colors.hi}2e` : colors.hiSoft) : colors.raised }}>
                      <Txt variant="small" style={{ fontWeight: on ? "700" : "500" }}>
                        {l.label}
                      </Txt>
                    </PressScale>
                  );
                })}
              </View>
            </View>
            <Button
              label="Add code"
              kind="hi"
              disabled={!ready}
              onPress={() => {
                onAdd(fenced(code, lang));
                close();
              }}
            />
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}
