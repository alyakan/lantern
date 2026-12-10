import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Path, Rect, Circle } from "react-native-svg";
import { Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { useColors } from "../ui/theme";

/** What a row of the + menu draws beside its words. */
export type AddIcon = "photo" | "code" | "file" | "search" | "tool";

export interface AddItem {
  label: string;
  icon: AddIcon;
  /** A saffron NEW pill at the end of the row. */
  fresh?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

/** Where the + is on the screen, to open the menu over it. */
export interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

function Icon({ name, color }: { name: AddIcon; color: string }) {
  const stroke = { fill: "none", stroke: color, strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18" accessibilityElementsHidden>
      {name === "photo" && (
        <>
          <Rect x={2} y={3} width={14} height={12} rx={3} {...stroke} />
          <Circle cx={6.5} cy={7.5} r={1.4} {...stroke} />
          <Path d="M2.5 13l4-3.5 3 2.5 2.5-2 3.5 3" {...stroke} />
        </>
      )}
      {name === "code" && <Path d="M6.5 4.5 2 9l4.5 4.5M11.5 4.5 16 9l-4.5 4.5" {...stroke} />}
      {name === "file" && <Path d="M4 2.5h6l4 4v9H4zM10 2.5v4h4" {...stroke} />}
      {name === "search" && <Path d="M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3zM11.6 11.6 15.5 15.5" {...stroke} />}
      {name === "tool" && <Path d="M3 9h12M9 3v12" {...stroke} />}
    </Svg>
  );
}

/**
 * The +'s menu, as the AddMenu board draws it: a card over the chat, opening up from the +, with a row for each thing to add
 * (a tinted disc with its mark, its name, and a saffron NEW on what is new), and the + turned into a saffron × that closes it.
 */
export function AddMenu({ anchor, items, onClose }: { anchor: Anchor; items: AddItem[]; onClose: () => void }) {
  const colors = useColors();
  const { height } = useWindowDimensions();
  const tint: Record<AddIcon, string> = { photo: colors.working, code: colors.hi, file: colors.go, search: colors.ink2, tool: colors.ink2 };
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close the menu" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: colors.isDark ? "#000000c7" : "#00000073" }]} />
      <View accessibilityRole="menu" accessibilityLabel="Add" style={{ position: "absolute", left: anchor.x, bottom: height - anchor.y + 12, width: 260, borderRadius: 26, overflow: "hidden", backgroundColor: colors.isDark ? colors.raised : colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.shapeStrong }}>
        {items.map((it, i) => (
          <View key={it.label}>
            {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.shapeStrong }} />}
            <PressScale
              accessibilityRole="menuitem"
              accessibilityLabel={it.label}
              accessibilityState={{ disabled: !!it.disabled }}
              disabled={it.disabled}
              opacity={it.disabled ? 0.4 : 1}
              onPress={() => {
                onClose();
                it.onPress();
              }}
              haptic="select"
              scaleTo={0.98}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16 }}
            >
              <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: `${tint[it.icon]}33` }}>
                <Icon name={it.icon} color={tint[it.icon]} />
              </View>
              <Txt variant="body" style={{ flex: 1, fontSize: 19, lineHeight: 24 }}>
                {it.label}
              </Txt>
              {it.fresh && (
                <View style={{ paddingHorizontal: 9, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.hi }}>
                  <Txt variant="small" style={{ fontSize: 12, lineHeight: 16, fontWeight: "800", letterSpacing: 0.6, color: "#1a1712" }}>
                    NEW
                  </Txt>
                </View>
              )}
            </PressScale>
          </View>
        ))}
      </View>
      {/* The + itself, turned into a saffron × over where it is. */}
      <PressScale accessibilityRole="button" accessibilityLabel="Close the menu" onPress={onClose} haptic="light" scaleTo={0.9} style={{ position: "absolute", left: anchor.x, top: anchor.y, width: anchor.width, height: anchor.height, borderRadius: anchor.width / 2, alignItems: "center", justifyContent: "center", backgroundColor: colors.hi }}>
        <View accessibilityElementsHidden style={{ position: "absolute", width: 18, height: 2.6, borderRadius: 1.3, backgroundColor: "#1a1712", transform: [{ rotate: "45deg" }] }} />
        <View accessibilityElementsHidden style={{ position: "absolute", width: 18, height: 2.6, borderRadius: 1.3, backgroundColor: "#1a1712", transform: [{ rotate: "-45deg" }] }} />
      </PressScale>
    </Modal>
  );
}
