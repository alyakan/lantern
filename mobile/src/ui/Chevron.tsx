import { useEffect, useRef } from "react";
import { Animated, Easing, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { skips } from "./motion";
import { useColors } from "./theme";

/**
 * A small chevron as Saffron & Ink draws it: the path "m2 2 4 4-4 4" in an 8 by 12 box, a 2-point round stroke. It points right
 * when `open` is false and turns down (with a short turn, not a jump) when it is true. `size` is the box's width (8 is the board's;
 * the height keeps the 2:3 shape). Decoration only: what it belongs to says the state.
 */
export function Chevron({ open, color, size = 8, down = false }: { open: boolean; color?: string; size?: number; /** Points down while closed and up once open (a fold that opens in place), not right then down. */ down?: boolean }) {
  const colors = useColors();
  const tint = color ?? colors.ink3;
  const turn = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => {
    if (skips()) turn.setValue(open ? 1 : 0);
    else Animated.timing(turn, { toValue: open ? 1 : 0, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [open, turn]);
  // The drawn box is 8 by 12 at size 8; it sits in a square a little larger than its long side, so it can turn without moving what is beside it.
  const w = size;
  const h = size * 1.5;
  const box = h + 4;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: box, height: box, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: down ? ["90deg", "270deg"] : ["0deg", "90deg"] }) }] }}>
        <Svg width={w} height={h} viewBox="0 0 8 12">
          <Path d="m2 2 4 4-4 4" fill="none" stroke={tint} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Animated.View>
    </View>
  );
}
