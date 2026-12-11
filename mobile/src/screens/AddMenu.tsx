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
  // The board draws each mark in its own box: a photo 16 by 14, code 16 by 12, a file 12 by 14.
  if (name === "photo")
    return (
      <Svg width={16} height={14} viewBox="0 0 16 14" accessibilityElementsHidden>
        <Rect x={1} y={1} width={14} height={12} rx={2.5} {...stroke} strokeWidth={1.6} />
        <Circle cx={5.5} cy={5} r={1.4} fill={color} />
        <Path d="m2 12 4-4 3 3 2-2 3 3" {...stroke} strokeWidth={1.6} />
      </Svg>
    );
  if (name === "code")
    return (
      <Svg width={16} height={12} viewBox="0 0 16 12" accessibilityElementsHidden>
        <Path d="M5 2 1 6l4 4M11 2l4 4-4 4" {...stroke} />
      </Svg>
    );
  if (name === "file")
    return (
      <Svg width={12} height={14} viewBox="0 0 12 14" accessibilityElementsHidden>
        <Path d="M1 1h6l4 4v8H1z" {...stroke} strokeWidth={1.6} />
      </Svg>
    );
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18" accessibilityElementsHidden>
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
      <Pressable accessibilityLabel="Close the menu" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: colors.isDark ? "#00000080" : "#00000073" }]} />
      <View accessibilityRole="menu" accessibilityLabel="Add" style={{ position: "absolute", left: anchor.x, bottom: height - anchor.y + 12, width: 250, borderRadius: 22, overflow: "hidden", backgroundColor: colors.isDark ? "#2c2c2ee6" : colors.card, borderWidth: 1, borderColor: colors.isDark ? "#ffffff29" : colors.shapeStrong, shadowColor: "#000000", shadowOpacity: 0.5, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } }}>
        {items.map((it, i) => (
          <View key={it.label}>
            {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.isDark ? "#ffffff14" : colors.shapeStrong }} />}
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
              style={{ flexDirection: "row", alignItems: "center", gap: 12, height: 52, paddingHorizontal: 16 }}
            >
              <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: `${tint[it.icon]}26` }}>
                <Icon name={it.icon} color={tint[it.icon]} />
              </View>
              <Txt variant="body" style={{ flex: 1, fontSize: 17, lineHeight: 22 }}>
                {it.label}
              </Txt>
              {it.fresh && (
                <View style={{ height: 20, paddingHorizontal: 8, justifyContent: "center", borderRadius: 999, backgroundColor: colors.hi }}>
                  <Txt variant="small" style={{ fontSize: 11, lineHeight: 14, fontWeight: "700", letterSpacing: 0, color: "#1a1712" }}>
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
        <View accessibilityElementsHidden style={{ position: "absolute", width: 18, height: 2.2, borderRadius: 1.1, backgroundColor: "#1a1712", transform: [{ rotate: "45deg" }] }} />
        <View accessibilityElementsHidden style={{ position: "absolute", width: 18, height: 2.2, borderRadius: 1.1, backgroundColor: "#1a1712", transform: [{ rotate: "-45deg" }] }} />
      </PressScale>
    </Modal>
  );
}
