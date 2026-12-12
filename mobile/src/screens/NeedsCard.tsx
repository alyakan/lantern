import { View } from "react-native";
import { Button, Eyebrow, Num, Txt } from "../ui/components";
import { FadeSlideIn } from "../ui/motion";
import { depth, radius, space, useColors } from "../ui/theme";
import { needsSummary, type Card } from "../view/home";

/**
 * The one big thing at the top of Chats: how many things wait on you, as a number, with a saffron Review that opens the oldest,
 * and a line of what they are and where. With nothing waiting it is a quiet line instead, so the page leads with what works.
 * The detail of each is behind Review, not on the card.
 */
export function NeedsCard({ list, gutter, onReview }: { list: Card[]; gutter: number; onReview: (slot: string, requestId: string) => void }) {
  const colors = useColors();
  if (list.length === 0) {
    return (
      <View accessible accessibilityLabel="Nothing waiting on you" style={{ marginHorizontal: gutter, flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Txt variant="body" style={{ fontWeight: "600" }}>
          Nothing
        </Txt>
        <Txt variant="body" tone="ink2">
          waiting on you
        </Txt>
      </View>
    );
  }
  const front = list[0];
  // The board counts chats ("2 chats waiting"): a chat that asks two things in a row still waits as one.
  const chats = new Set(list.map((c) => c.waiting.slot)).size;
  const words = chats === 1 ? "chat waiting" : "chats waiting";
  return (
    <FadeSlideIn from={10} style={[{ marginHorizontal: gutter, backgroundColor: colors.card, borderRadius: radius.card, padding: space.lg, gap: 14 }, depth(colors.isDark)]}>
      <View testID="needs-card" style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 12 }}>
        <View style={{ gap: 4, flexShrink: 1 }}>
          <Eyebrow color={colors.hi}>Needs you</Eyebrow>
          <View accessible accessibilityLabel={`${chats} ${words} on you`} style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <Num size={54} style={{ lineHeight: 56 }}>
              {chats}
            </Num>
            <Txt variant="body" tone="ink2" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
              {words}
            </Txt>
          </View>
        </View>
        <Button label="Review" kind="hi" accessibilityHint={`${front.view.title}, ${front.from}`} onPress={() => onReview(front.waiting.slot, front.waiting.request_id)} style={{ paddingHorizontal: 20 }} />
      </View>
      <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20 }}>
        {needsSummary(list)}
      </Txt>
    </FadeSlideIn>
  );
}
