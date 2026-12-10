import { View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { useColors, type Palette } from "./theme";

/** The lines of a lantern gone out: the grey of a shape, a little stronger than a rule. */
const DARK_LINE = (colors: Palette) => (colors.isDark ? "#48484a" : colors.ink3);

/** A lantern gone dark: the empty state's picture. */
export function DarkLantern() {
  const colors = useColors();
  return (
    // As the Offline board draws it: a lantern gone out (its handle, its glass, a grey flame, its foot), in the quiet grey.
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignItems: "center", marginBottom: 22 }}>
      <Svg width={56} height={84} viewBox="0 0 56 84">
        <Path d="M28 1v6M17 8h22M21 80h14" stroke={DARK_LINE(colors)} strokeWidth={4} strokeLinecap="round" fill="none" />
        <Rect x={6} y={14} width={44} height={60} rx={14} stroke={DARK_LINE(colors)} strokeWidth={4} fill={colors.isDark ? colors.card : colors.wash} />
        <Path d="M28 31c-3.6 5-6.5 8.6-6.5 12.4a6.5 6.5 0 0 0 13 0c0-3.8-2.9-7.4-6.5-12.4z" fill={DARK_LINE(colors)} />
      </Svg>
    </View>
  );
}
