import { ScrollView, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { setPreselectPick, setQuestionLayout, usePreselectPick, useQuestionLayout, type QuestionLayout } from "../questionLayout";
import { Eyebrow, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { Sheet, SheetPill } from "../ui/Sheet";
import { space, useColors } from "../ui/theme";

/** A small picture of a question's answers drawn one way: tiles two across, or rows, the first lit as picked. */
function Picture({ layout, on }: { layout: QuestionLayout; on: boolean }) {
  const colors = useColors();
  const well = on ? (colors.isDark ? "#1a1405" : colors.hiSoft) : colors.isDark ? colors.card : colors.wash;
  const block = colors.isDark ? colors.raised : colors.paper;
  const lit = { backgroundColor: colors.isDark ? "#5c4a0b" : colors.hiSoft, borderWidth: 1.5, borderColor: colors.hi };
  const dashed = { borderWidth: 1, borderStyle: "dashed" as const, borderColor: colors.shapeStrong, backgroundColor: "transparent" };
  return (
    <View accessibilityElementsHidden style={{ borderRadius: 18, padding: 10, gap: 8, backgroundColor: well }}>
      <View style={{ width: "60%", height: 8, borderRadius: 4, backgroundColor: colors.ink3 }} />
      {layout === "tiles" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[{ width: "47%", height: 36, borderRadius: 8, backgroundColor: block }, i === 0 && lit, i === 3 && dashed]} />
          ))}
        </View>
      ) : (
        <View style={{ gap: 5 }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[{ height: 15, borderRadius: 8, backgroundColor: block }, i === 3 && dashed]} />
          ))}
        </View>
      )}
    </View>
  );
}

/** How Claude's answers to pick from are drawn on this phone, as the SettingsQuestions board has it: a picture of each, to pick. */
export function QuestionsSheet({ onClose }: { onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const layout = useQuestionLayout();
  const preselect = usePreselectPick();
  const options: { value: QuestionLayout; label: string }[] = [
    { value: "tiles", label: "Tiles" },
    { value: "rows", label: "Rows" },
  ];
  return (
    <Sheet onClose={onClose}>
      {(close, scroll) => (
        <View style={{ flexShrink: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: space.lg + 4, paddingTop: 14, paddingBottom: 8 }}>
            <Txt variant="title" accessibilityRole="header" style={{ flex: 1, fontSize: 28, lineHeight: 34, fontWeight: "800" }}>
              Questions
            </Txt>
            <SheetPill label="Close" onPress={close} />
          </View>
          <ScrollView ref={scroll} style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 12 }}>
            <Eyebrow style={{ marginLeft: 6 }}>Answers show as</Eyebrow>
            <View accessibilityRole="radiogroup" accessibilityLabel="Answers show as" style={{ flexDirection: "row", gap: 10 }}>
              {options.map((o) => {
                const on = o.value === layout;
                return (
                  <PressScale key={o.value} accessibilityRole="radio" accessibilityLabel={o.label} accessibilityState={{ selected: on, checked: on }} onPress={() => setQuestionLayout(o.value)} haptic="select" scaleTo={0.97} style={{ flex: 1, padding: 14, gap: 14, borderRadius: 22, borderWidth: 1.5, borderColor: on ? colors.hi : "transparent", backgroundColor: on ? (colors.isDark ? `${colors.hi}2e` : colors.hiSoft) : colors.isDark ? colors.raised : colors.paper }}>
                    <Picture layout={o.value} on={on} />
                    <Txt variant="body" style={{ fontSize: 22, lineHeight: 27, fontWeight: "700" }}>
                      {o.label}
                    </Txt>
                  </PressScale>
                );
              })}
            </View>
            <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20, marginHorizontal: 4 }}>
              Questions with more than four answers, or long ones, always show as rows.
            </Txt>
            {/* As the board has it: a row of its own, Claude's pick picked before you tap anything. */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 22, backgroundColor: colors.isDark ? colors.raised : colors.paper }}>
              <Txt variant="body" style={{ flex: 1, fontSize: 19, lineHeight: 24 }}>
                Pre-select Claude's pick
              </Txt>
              <Switch accessibilityLabel="Pre-select Claude's pick" value={preselect} onValueChange={setPreselectPick} trackColor={{ true: colors.go, false: undefined }} />
            </View>
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}
