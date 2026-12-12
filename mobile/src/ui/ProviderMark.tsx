import Svg, { Circle, Path, Rect } from "react-native-svg";
import { View } from "react-native";
import { Txt } from "./components";

/** Which mark a provider gets: by its id, else by a word in its name (an endpoint's id is the user's own). */
function kindOf(id: string | null, name: string): "mac" | "claude" | "codex" | "gemini" | "antigravity" | "deepseek" | null {
  if (id === null) return "mac";
  const s = `${id} ${name}`.toLowerCase();
  for (const k of ["claude", "codex", "antigravity", "gemini", "deepseek"] as const) if (s.includes(k)) return k;
  return null;
}

const FILL = { mac: "#48484a", claude: "#c96442", codex: "#e5e5ea", gemini: "#3b6fe0", antigravity: "#7a5af0", deepseek: "#2f55d4" };

/**
 * A provider's small mark on a rounded square: drawn shapes in the provider's colour (not their logos), so a tile is told apart
 * before it is read. `id` null is "as on your Mac" (a laptop). A provider it doesn't know gets its first letter on grey.
 */
export function ProviderMark({ id, name, size = 26 }: { id: string | null; name: string; size?: number }) {
  const kind = kindOf(id, name);
  if (!kind) {
    return (
      <View accessibilityElementsHidden style={{ width: size, height: size, borderRadius: size * 0.27, backgroundColor: "#636366", alignItems: "center", justifyContent: "center" }}>
        <Txt variant="small" style={{ color: "#fff", fontSize: size * 0.5, lineHeight: size * 0.62, fontWeight: "700" }}>
          {(name.trim()[0] ?? "?").toUpperCase()}
        </Txt>
      </View>
    );
  }
  const ink = kind === "codex" ? "#1c1c1e" : "#ffffff";
  return (
    <View accessibilityElementsHidden style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 26 26">
        <Rect width={26} height={26} rx={7} fill={FILL[kind]} />
        {kind === "mac" && (
          <>
            <Rect x={6} y={7.5} width={14} height={9} rx={1.5} fill="none" stroke={ink} strokeWidth={1.5} />
            <Path d="M4.5 18.5h17" stroke={ink} strokeWidth={1.5} strokeLinecap="round" />
          </>
        )}
        {kind === "claude" && <Path d="M13 6v14M6 13h14M8.2 8.2l9.6 9.6M17.8 8.2l-9.6 9.6" stroke={ink} strokeWidth={1.7} strokeLinecap="round" />}
        {kind === "codex" && <Path d="M9 10l-3 3 3 3M17 10l3 3-3 3" fill="none" stroke={ink} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />}
        {kind === "gemini" && <Path d="M13 5.5c.6 4 3.5 6.9 7.5 7.5-4 .6-6.9 3.5-7.5 7.5-.6-4-3.5-6.9-7.5-7.5 4-.6 6.9-3.5 7.5-7.5z" fill={ink} />}
        {kind === "antigravity" && <Path d="M8 18l5-11 5 11" fill="none" stroke={ink} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />}
        {kind === "deepseek" && (
          <>
            <Circle cx={13} cy={13} r={5} fill="none" stroke={ink} strokeWidth={1.8} />
            <Circle cx={15} cy={11.5} r={1.2} fill={ink} />
          </>
        )}
      </Svg>
    </View>
  );
}
