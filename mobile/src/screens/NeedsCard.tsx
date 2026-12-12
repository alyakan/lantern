import { View } from "react-native";
import { Button, Txt } from "../ui/components";
import { FadeSlideIn, PulseDot } from "../ui/motion";
import { depth, radius, space, useColors } from "../ui/theme";
import { needsSummary, type Card } from "../view/home";

/**
 * At the top of Chats, one row: a saffron dot, how many chats wait on you, a grey line of what they are and where, and a saffron
 * Review that opens the oldest (the one action on the page). With nothing waiting it is a quiet line instead. The detail of each
 * is behind Review, not on the card.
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
  // The board counts chats: a chat that asks two things in a row still waits as one.
  const chats = new Set(list.map((c) => c.waiting.slot)).size;
  const words = chats === 1 ? "chat waiting" : "chats waiting";
  return (
    <FadeSlideIn from={10} style={[{ marginHorizontal: gutter, backgroundColor: colors.card, borderRadius: radius.card, paddingVertical: 14, paddingLeft: space.lg, paddingRight: 14 }, depth(colors.isDark)]}>
      <View testID="needs-card" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <PulseDot color={colors.hi} size={9} />
        <View accessible accessibilityLabel={`${chats} ${words} on you`} style={{ flex: 1, minWidth: 0 }}>
          <Txt variant="body" numberOfLines={1} style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
            {chats === 1 ? "1 chat needs you" : `${chats} chats need you`}
          </Txt>
          <Txt variant="small" tone="ink2" numberOfLines={2} style={{ fontSize: 15, lineHeight: 20 }}>
            {needsSummary(list)}
          </Txt>
        </View>
        <Button label="Review" kind="hi" accessibilityHint={`${front.view.title}, ${front.from}`} onPress={() => onReview(front.waiting.slot, front.waiting.request_id)} style={{ paddingHorizontal: 18 }} />
      </View>
    </FadeSlideIn>
  );
}
