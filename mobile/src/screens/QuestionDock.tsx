import { useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Item } from "../sync/reducer";
import { buzz, FadeSlideIn } from "../ui/motion";
import { QuestionAsk } from "../ui/QuestionAsk";
import { useColors } from "../ui/theme";
import { questionsOf } from "../view/prompts";

/** How much of the screen's height the question and its options may take before they scroll, so the end of the chat stays in view above them. */
const LIST_SHARE = 0.5;

/**
 * Claude's question where the chat's message box was, as the Claude app asks: the box comes back once it is answered (or
 * skipped). The question in the chat itself is only a line pointing down here. `onAnswer` rejects when the answer did not go:
 * the panel then takes presses again.
 */
export function QuestionDock({ item, onAnswer }: { item: Extract<Item, { kind: "prompt" }>; onAnswer: (allow: boolean, answers: Record<string, string> | null) => Promise<void> }) {
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const { height } = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  // A pick that moves on, and Send pressed meanwhile, answer once.
  const answering = useRef(false);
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
  return (
    <FadeSlideIn from={16}>
      {/* As the Question boards draw it: a card of the sheet's grey, rounded as the screen's corners are, just off the screen's edges. */}
      <View testID="question-dock" style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: Math.max(8, insets.bottom - 26) }}>
        <View style={{ borderRadius: 36, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 16, backgroundColor: colors.card, shadowColor: "#000000", shadowOpacity: 0.8, shadowRadius: 20, shadowOffset: { width: 0, height: -12 } }}>
          <QuestionAsk tone="paper" questions={questionsOf(item.input)} busy={busy} maxListHeight={Math.round(height * LIST_SHARE)} onSend={(answers) => go(true, answers)} onSkip={() => go(false, null)} />
        </View>
      </View>
    </FadeSlideIn>
  );
}
