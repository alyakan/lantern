import { useMemo, useRef, useState, type ReactNode } from "react";
import { LayoutAnimation, PanResponder, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Item } from "../sync/reducer";
import { Chevron } from "../ui/Chevron";
import { Txt } from "../ui/components";
import { buzz, FadeSlideIn, PressScale, skips } from "../ui/motion";
import { QuestionAsk } from "../ui/QuestionAsk";
import { useColors } from "../ui/theme";
import { questionsOf } from "../view/prompts";

/** How much of the screen's height the question and its options may take before they scroll, so the end of the chat stays in view above them. */
const LIST_SHARE = 0.5;
/** How far the grabber is pulled down before the panel is minimized. */
const PULL_SMALL = 28;
/** How long a dock takes to rise into the message box's place: unhurried, as a sheet comes. */
const DOCK_IN_MS = 380;
/** Minimizing and opening the dock: its height and corners glide, what comes or goes fades (a spring that doesn't bounce). */
const FOLD = { duration: 340, update: { type: LayoutAnimation.Types.spring, springDamping: 0.92 }, create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity, duration: 220 }, delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity, duration: 140 } };

/**
 * Claude's question where the chat's message box was, as the Claude app asks: the box comes back once it is answered (or
 * skipped). The question in the chat itself is only a line pointing down here. Its grabber (a tap, or a pull down) minimizes it
 * to one line, so the chat above can be read; a tap on that line brings it back with what was picked kept. `onAnswer` rejects
 * when the answer did not go: the panel then takes presses again.
 */
export function QuestionDock({ item, onAnswer }: { item: Extract<Item, { kind: "prompt" }>; onAnswer: (allow: boolean, answers: Record<string, string> | null) => Promise<void> }) {
  const { height } = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  const [small, setSmall] = useState(false);
  // A pick that moves on, and Send pressed meanwhile, answer once.
  const answering = useRef(false);
  const questions = questionsOf(item.input);
  const go = (allow: boolean, answers: Record<string, string> | null) => {
    if (answering.current) return;
    answering.current = true;
    setBusy(true);
    onAnswer(allow, answers).then(
      () => buzz(allow ? "success" : "warning"),
      () => {
        answering.current = false;
        setBusy(false);
      },
    );
  };
  const first = questions[0];
  const what = first ? first.header || first.question : "A question";
  return (
    <DockShell small={small} onSmall={setSmall} testID="question-dock" asking={questions.length > 1 ? `Claude is asking · ${questions.length} questions` : "Claude is asking"} spoken={questions.length > 1 ? `Claude is asking ${questions.length} questions` : "Claude is asking"} what={what} minimizeLabel="Minimize the question" hint="Shows the question again">
      <QuestionAsk tone="paper" questions={questions} busy={busy} maxListHeight={Math.round(height * LIST_SHARE)} onSend={(answers) => go(true, answers)} onSkip={() => go(false, null)} />
    </DockShell>
  );
}

/**
 * What a question or an approval sits in where the chat's message box was, as the Question boards draw it: a card of the sheet's
 * grey, rounded as the screen's corners are, just off the screen's edges. Its grabber (a tap, or a pull down) minimizes it to one
 * line (`asking`, and `what` is asked), so the chat above can be read; a tap on that line brings it back with what is in it kept.
 */
export function DockShell({ small, onSmall, testID, asking, spoken = asking, what, minimizeLabel, hint, children }: { small: boolean; onSmall: (small: boolean) => void; testID: string; asking: string; /** `asking` as VoiceOver reads it, when it differs. */ spoken?: string; what: string; minimizeLabel: string; hint: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  // Minimized or opened, it glides there (the chat above grows or gives way with it) instead of jumping; at once with Reduce Motion.
  const fold = (to: boolean) => {
    if (!skips()) LayoutAnimation.configureNext(FOLD);
    onSmall(to);
  };
  // The grabber pulled down far enough minimizes the panel.
  const pull = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderRelease: (_e, g) => {
          if (g.dy > PULL_SMALL) fold(true);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onSmall],
  );
  return (
    <FadeSlideIn from={24} ms={DOCK_IN_MS}>
      <View testID={testID} style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: Math.max(8, insets.bottom - 26) }}>
        <View style={{ borderRadius: small ? 28 : 36, paddingHorizontal: 16, paddingTop: small ? 0 : 6, paddingBottom: small ? 0 : 16, backgroundColor: colors.card, shadowColor: "#000000", shadowOpacity: 0.8, shadowRadius: 20, shadowOffset: { width: 0, height: -12 } }}>
          {small ? (
            // Minimized: one line saying what is asked, and a tap to answer it.
            <PressScale accessibilityRole="button" accessibilityLabel={`${spoken}: ${what}`} accessibilityHint={hint} onPress={() => fold(false)} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.hi }} />
              <View style={{ flex: 1 }}>
                <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 16, fontWeight: "600" }}>
                  {asking}
                </Txt>
                <Txt variant="body" numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
                  {what}
                </Txt>
              </View>
              <Txt variant="small" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.hi }}>
                Answer
              </Txt>
              {/* Pointing up: it opens back up from here. */}
              <Chevron open down color={colors.hi} size={8} />
            </PressScale>
          ) : (
            // The grabber: a tap or a pull down minimizes the panel.
            <View {...pull.panHandlers} style={{ alignItems: "center", marginBottom: 6 }}>
              <PressScale accessibilityRole="button" accessibilityLabel={minimizeLabel} accessibilityHint="It keeps waiting below the chat" onPress={() => fold(true)} haptic="light" scaleTo={1} style={{ height: 24, width: 120, alignItems: "center", justifyContent: "center" }}>
                <View accessibilityElementsHidden style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: colors.shapeStrong }} />
              </PressScale>
            </View>
          )}
          {/* Kept while minimized (out of sight), so what was picked and typed is still there when it comes back. */}
          <View style={{ display: small ? "none" : "flex" }}>{children}</View>
        </View>
      </View>
    </FadeSlideIn>
  );
}
