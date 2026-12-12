import type { ReactNode } from "react";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useColors } from "./theme";

/**
 * A thin ring round what it holds (the Mac's dot), filled clockwise from the top to `fill` (0 to 1), drawn like Insights' rings: a
 * track in the ring's own colour at 22%, and the used part over it with round ends. Nothing is drawn round it when `fill` is null.
 * It is grey while there is room (not green: nothing to do), saffron from 80% (time to act: switch account or slow down), and
 * coral at the limit.
 */
export function UsageRing({ fill, tone, children, size = 20, stroke = 2 }: { fill: number | null; tone: "ok" | "warn" | "stop"; children: ReactNode; /** The ring's width (the Mac's dot's is 20), and its line's. */ size?: number; stroke?: number }) {
  const colors = useColors();
  const p = fill === null ? 0 : Math.max(0, Math.min(1, fill));
  const color = tone === "stop" ? colors.stop : tone === "warn" ? colors.hi : colors.ink3;
  const r = (size - stroke) / 2;
  const around = 2 * Math.PI * r;
  const mid = size / 2;
  return (
    <View testID={fill === null ? undefined : "usage-ring"} style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      {fill !== null && (
        <Svg width={size} height={size} style={{ position: "absolute", top: 0, left: 0 }} accessibilityElementsHidden>
          <Circle cx={mid} cy={mid} r={r} fill="none" stroke={`${color}38`} strokeWidth={stroke} />
          {p > 0 && <Circle cx={mid} cy={mid} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${p * around} ${around}`} transform={`rotate(-90 ${mid} ${mid})`} />}
        </Svg>
      )}
      {children}
    </View>
  );
}
