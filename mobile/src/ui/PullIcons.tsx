import Svg, { Circle, Path } from "react-native-svg";

/** The Mac's Pull requests icons, drawn the same: one 1.3 stroke, rounded, in the colour given. */
const line = (color: string) => ({ fill: "none", stroke: color, strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" }) as const;

/** A pull request: two branch ends, the arrow from one going over to the other. */
export function PullIcon({ color, size = 15 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={(size * 13) / 12} viewBox="0 0 12 13" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Circle cx={2.5} cy={2.5} r={1.5} {...line(color)} />
      <Circle cx={2.5} cy={10.5} r={1.5} {...line(color)} />
      <Circle cx={9.5} cy={10.5} r={1.5} {...line(color)} />
      <Path d="M2.5 4v5M9.5 9V5c0-1.1-.9-2-2-2H5.5M7 1.5 5.5 3 7 4.5" {...line(color)} />
    </Svg>
  );
}

/** A stack: three pull requests, one on another. */
export function StackIcon({ color, size = 15 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={(size * 13) / 12} viewBox="0 0 12 13" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path d="M6 1.5 11 4 6 6.5 1 4Z" {...line(color)} />
      <Path d="M1 6.5 6 9l5-2.5M1 9l5 2.5L11 9" {...line(color)} />
    </Svg>
  );
}

/** A speech bubble: comments. */
export function CommentIcon({ color, size = 15 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={(size * 12) / 13} viewBox="0 0 13 12" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path d="M2.5 1.5h8c.6 0 1 .4 1 1v5c0 .6-.4 1-1 1H6.5L3.5 11V8.5h-1c-.6 0-1-.4-1-1v-5c0-.6.4-1 1-1Z" {...line(color)} />
    </Svg>
  );
}
