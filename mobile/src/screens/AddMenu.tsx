import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Path, Rect, Circle } from "react-native-svg";
import { Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { useColors } from "../ui/theme";
import { ToolIcon, type ToolIconName } from "../ui/ToolIcon";

/** What a row (or tile) of the + menu draws beside its words. */
export type AddIcon = "photo" | "camera" | "code" | "file" | "search" | "tool";

export interface AddItem {
  label: string;
  icon: AddIcon;
  /** A tool's own picture (Compact's arrows, Clear's bin…), drawn for `icon: "tool"`. */
  tool?: ToolIconName;
  /** One of the tiles across the top (what is added to the message: Camera, Photos, Code), not a row. */
  tile?: boolean;
  /** A saffron NEW pill at the end of the row (in the corner of a tile). */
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

/** Tiles read as tiles two or more side by side: a lone one is a row like the rest. */
const MIN_TILES = 2;
/** The menu's room from the screen's sides, as the message box has. */
const SIDE = 16;

function Icon({ name, color, big = false }: { name: AddIcon; color: string; /** A tile's mark, bigger than a row's. */ big?: boolean }) {
  const stroke = { fill: "none", stroke: color, strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const k = big ? 1.4 : 1;
  // The board draws each mark in its own box: a photo 16 by 14, code 16 by 12, a file 12 by 14, a camera 18 by 18.
  if (name === "photo")
    return (
      <Svg width={16 * k} height={14 * k} viewBox="0 0 16 14" accessibilityElementsHidden>
        <Rect x={1} y={1} width={14} height={12} rx={2.5} {...stroke} strokeWidth={1.6} />
        <Circle cx={5.5} cy={5} r={1.4} fill={color} />
        <Path d="m2 12 4-4 3 3 2-2 3 3" {...stroke} strokeWidth={1.6} />
      </Svg>
    );
  if (name === "camera")
    return (
      <Svg width={17 * k} height={17 * k} viewBox="0 0 18 18" accessibilityElementsHidden>
        <Path d="M2 6.2A1.7 1.7 0 0 1 3.7 4.5h2l1.3-2h4l1.3 2h2A1.7 1.7 0 0 1 16 6.2v7.1A1.7 1.7 0 0 1 14.3 15H3.7A1.7 1.7 0 0 1 2 13.3z" {...stroke} strokeWidth={1.6} />
        <Circle cx={9} cy={9.6} r={2.8} {...stroke} strokeWidth={1.6} />
      </Svg>
    );
  if (name === "code")
    return (
      <Svg width={16 * k} height={12 * k} viewBox="0 0 16 12" accessibilityElementsHidden>
        <Path d="M5 2 1 6l4 4M11 2l4 4-4 4" {...stroke} />
      </Svg>
    );
  if (name === "file")
    return (
      <Svg width={12 * k} height={14 * k} viewBox="0 0 12 14" accessibilityElementsHidden>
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

/** The saffron NEW pill. */
function Fresh({ small = false }: { small?: boolean }) {
  const colors = useColors();
  return (
    <View style={{ height: small ? 16 : 20, paddingHorizontal: small ? 6 : 8, justifyContent: "center", borderRadius: 999, backgroundColor: colors.hi }}>
      <Txt variant="small" style={{ fontSize: small ? 10 : 11, lineHeight: small ? 12 : 14, fontWeight: "700", letterSpacing: 0, color: "#1a1712" }}>
        NEW
      </Txt>
    </View>
  );
}

/**
 * The +'s menu, as the AddMenuTiles board draws it: a card over the chat, opening up from the +. What is added to the message
 * (Camera, Photos, Code) is a row of tiles across its top; under them a row for each thing to do in the chat (search it, a file's
 * lines, the chat's tools), each with its own mark; and the + turned into a saffron × that closes it.
 */
export function AddMenu({ anchor, items, onClose }: { anchor: Anchor; items: AddItem[]; onClose: () => void }) {
  const colors = useColors();
  const { width, height } = useWindowDimensions();
  const tint: Record<AddIcon, string> = { photo: colors.working, camera: colors.working, code: colors.hi, file: colors.go, search: colors.ink2, tool: colors.ink2 };
  const tiles = items.filter((it) => it.tile);
  const asTiles = tiles.length >= MIN_TILES;
  const rows = asTiles ? items.filter((it) => !it.tile) : items;
  const choose = (it: AddItem) => () => {
    onClose();
    it.onPress();
  };
  const rule = colors.isDark ? "#ffffff14" : colors.shapeStrong;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close the menu" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: colors.isDark ? "#00000080" : "#00000073" }]} />
      <View
        accessibilityRole="menu"
        accessibilityLabel="Add"
        style={{
          position: "absolute",
          // With tiles it spans the screen as the message box does; a menu of rows alone keeps to the +'s side.
          left: asTiles ? SIDE : anchor.x,
          width: asTiles ? width - SIDE * 2 : 250,
          bottom: height - anchor.y + 12,
          borderRadius: 22,
          overflow: "hidden",
          backgroundColor: colors.isDark ? "#2c2c2ee6" : colors.card,
          borderWidth: 1,
          borderColor: colors.isDark ? "#ffffff29" : colors.shapeStrong,
          shadowColor: "#000000",
          shadowOpacity: 0.5,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 8 },
        }}
      >
        {asTiles && (
          <View testID="add-tiles" style={{ flexDirection: "row", gap: 8, padding: 10, borderBottomWidth: rows.length ? StyleSheet.hairlineWidth : 0, borderColor: rule }}>
            {tiles.map((it) => (
              <PressScale
                key={it.label}
                accessibilityRole="menuitem"
                accessibilityLabel={it.label}
                accessibilityState={{ disabled: !!it.disabled }}
                disabled={it.disabled}
                opacity={it.disabled ? 0.4 : 1}
                onPress={choose(it)}
                haptic="select"
                scaleTo={0.96}
                style={{ flex: 1, height: 84, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: colors.isDark ? "#3a3a3c" : colors.wash }}
              >
                {it.fresh && (
                  <View style={{ position: "absolute", top: 7, right: 7 }}>
                    <Fresh small />
                  </View>
                )}
                <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: `${tint[it.icon]}26` }}>
                  <Icon name={it.icon} color={tint[it.icon]} big />
                </View>
                <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
                  {it.label}
                </Txt>
              </PressScale>
            ))}
          </View>
        )}
        {rows.map((it, i) => (
          <View key={it.label}>
            {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: rule }} />}
            <PressScale
              accessibilityRole="menuitem"
              accessibilityLabel={it.label}
              accessibilityState={{ disabled: !!it.disabled }}
              disabled={it.disabled}
              opacity={it.disabled ? 0.4 : 1}
              onPress={choose(it)}
              haptic="select"
              scaleTo={0.98}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, height: 50, paddingHorizontal: 16 }}
            >
              {/* A tool's own mark on a quiet disc; what is added to the message keeps its tinted one. */}
              <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: it.icon === "tool" || it.icon === "search" ? `${colors.ink}1F` : `${tint[it.icon]}26` }}>
                {it.icon === "tool" && it.tool ? (
                  <View style={{ transform: [{ scale: 0.8 }] }}>
                    <ToolIcon name={it.tool} color={colors.ink} />
                  </View>
                ) : (
                  <Icon name={it.icon} color={it.icon === "search" ? colors.ink : tint[it.icon]} />
                )}
              </View>
              <Txt variant="body" style={{ flex: 1, fontSize: 17, lineHeight: 22 }}>
                {it.label}
              </Txt>
              {it.fresh && <Fresh />}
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
