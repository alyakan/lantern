/**
 * The phone's tab bar: the tabs in one capsule of Liquid Glass floating over the page (a solid card with a shadow before iOS 26),
 * and beside it a round saffron button that starts a chat, set beside the tabs as iOS 26 sets its search. It lives on the screen at the bottom of
 * the stack, so a chat pushed over it covers it: there is no tab bar in a chat.
 */
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Tab } from "../prefs";
import { useAccent } from "./accent";
import { Txt } from "./components";
import { Glass } from "./Glass";
import { PressScale, skips } from "./motion";
import { radius, useColors } from "./theme";

/** How tall the bar is, and how far it sits above the home indicator: a page keeps its last row clear of both. */
export const TAB_BAR_HEIGHT = 62;
export const TAB_BAR_GAP = 6;
/** The room a page under the bar leaves at its bottom. */
export const tabBarRoom = (bottomInset: number) => bottomInset + TAB_BAR_GAP + TAB_BAR_HEIGHT + 24;

export interface TabChoice {
  id: Tab;
  label: string;
  /** How many wait on the user there (none: no badge). */
  badge?: number;
}

/** A tab's picture as Saffron & Ink draws it, filled: the chats as a speech bubble, Work as four tiles, Insights as a bar chart. */
function Glyph({ id, color }: { id: Tab; color: string }) {
  return (
    <Svg accessibilityElementsHidden width={24} height={24} viewBox="0 0 24 24">
      {id === "chats" ? (
        <Path d="M4 6.5A3.5 3.5 0 0 1 7.5 3h9A3.5 3.5 0 0 1 20 6.5v6a3.5 3.5 0 0 1-3.5 3.5H11l-4.6 3.6c-.5.4-1.2 0-1.2-.6V16A3.5 3.5 0 0 1 4 12.5z" fill={color} />
      ) : id === "work" ? (
        <>
          <Rect x={3} y={4} width={8} height={7} rx={2} fill={color} />
          <Rect x={13} y={4} width={8} height={7} rx={2} fill={color} />
          <Rect x={3} y={13} width={8} height={7} rx={2} fill={color} />
          <Rect x={13} y={13} width={8} height={7} rx={2} fill={color} />
        </>
      ) : (
        <>
          <Rect x={4} y={12} width={4} height={8} rx={1.5} fill={color} />
          <Rect x={10} y={7} width={4} height={13} rx={1.5} fill={color} />
          <Rect x={16} y={3} width={4} height={17} rx={1.5} fill={color} />
        </>
      )}
    </Svg>
  );
}

/** The room around the chosen tab's round, inside the bar, and between the tabs. */
const LENS_INSET = 4;
/** How the round glides to a tab: quick off the mark, a long settle, never past it (the sheets' curve). */
const LENS_MS = 360;
const LENS_EASING = Easing.bezier(0.32, 0.72, 0, 1);

/** Starting a chat: a plus, on every tab. */
function Compose({ color }: { color: string }) {
  return (
    <Svg accessibilityElementsHidden width={22} height={22} viewBox="0 0 20 20">
      <Path d="M10 3v14M3 10h14" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
    </Svg>
  );
}

export function TabBar({ tabs, value, onChange, onCompose, onComposeVoice }: { tabs: TabChoice[]; value: Tab; onChange: (tab: Tab) => void; /** Starts a chat, typed. */ onCompose: () => void; /** Held down: starts a chat by talking. */ onComposeVoice: () => void }) {
  const colors = useColors();
  // The chosen tab is tinted the way the app tints what is chosen and what is a way on: saffron, cobalt, or a regular's Ember.
  const accent = useAccent();
  // Behind the chosen tab, a lighter round of the glass (white at 14% on the night, the wash on the day).
  const chosen = colors.isDark ? "#ffffff24" : colors.wash;
  const insets = useSafeAreaInsets();
  // The chosen tab's round glides from one tab to the next (as iOS's own tab bar moves its lens), not jumping there.
  const [barWidth, setBarWidth] = useState(0);
  const index = Math.max(0, tabs.findIndex((t) => t.id === value));
  const at = useRef(new Animated.Value(index)).current;
  const placed = useRef(false);
  useEffect(() => {
    if (!placed.current || skips()) at.setValue(index);
    else Animated.timing(at, { toValue: index, duration: LENS_MS, easing: LENS_EASING, useNativeDriver: true }).start();
  }, [index, at]);
  const tabWidth = tabs.length ? (barWidth - 2 * LENS_INSET - LENS_INSET * (tabs.length - 1)) / tabs.length : 0;
  return (
    <View testID="tab-bar" pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom - 8, 0) + TAB_BAR_GAP, flexDirection: "row", alignItems: "center", gap: 10 }}>
      <Glass
        accessibilityRole="tablist"
        testID="tab-list"
        lift={0.12}
        onLayout={(e) => {
          setBarWidth(e.nativeEvent.layout.width);
          placed.current = true;
        }}
        style={{ flex: 1, height: TAB_BAR_HEIGHT, borderRadius: TAB_BAR_HEIGHT / 2, flexDirection: "row", padding: LENS_INSET, gap: LENS_INSET }}
      >
        {tabWidth > 0 && <Animated.View testID="tab-lens" pointerEvents="none" style={{ position: "absolute", top: LENS_INSET, left: LENS_INSET, width: tabWidth, height: TAB_BAR_HEIGHT - 2 * LENS_INSET, borderRadius: radius.pill, backgroundColor: chosen, transform: [{ translateX: Animated.multiply(at, tabWidth + LENS_INSET) }] }} />}
        {tabs.map((t) => {
          const on = t.id === value;
          const tone = on ? accent : colors.ink;
          return (
            <PressScale key={t.id} accessibilityRole="tab" accessibilityLabel={t.badge ? `${t.label}, ${t.badge} waiting` : t.label} accessibilityState={{ selected: on }} onPress={() => onChange(t.id)} haptic="select" scaleTo={0.92} style={{ flex: 1, height: TAB_BAR_HEIGHT - 2 * LENS_INSET, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", gap: 2, backgroundColor: on && tabWidth === 0 ? chosen : "transparent" }}>
              <Glyph id={t.id} color={tone} />
              {/* Its label keeps its size: the bar is one fixed height, so a label that grew with the phone's text size would
                  push its picture out of it. Apple's tab bars leave their labels small too; the tab says its name to a reader. */}
              <Txt variant="tiny" numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ color: tone, fontSize: 10, lineHeight: 12, fontWeight: on ? "600" : "500" }}>
                {t.label}
              </Txt>
              {!!t.badge && (
                <View accessibilityElementsHidden style={{ position: "absolute", top: 3, right: "26%", minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", backgroundColor: colors.hi }}>
                  <Txt variant="tiny" tone="on-hi" maxFontSizeMultiplier={1.2} style={{ fontWeight: "800", fontSize: 10 }}>
                    {t.badge > 99 ? "99+" : t.badge}
                  </Txt>
                </View>
              )}
            </PressScale>
          );
        })}
      </Glass>
      <PressScale accessibilityRole="button" accessibilityLabel="New chat" accessibilityHint="Hold to talk" onPress={onCompose} onLongPress={onComposeVoice} delayLongPress={300} accessibilityActions={[{ name: "longpress", label: "New chat by voice" }]} onAccessibilityAction={(e) => e.nativeEvent.actionName === "longpress" && onComposeVoice()} haptic="light" scaleTo={0.9}>
        {/* As the design system has it: a round saffron New chat beside the bar, on every tab, its rim catching the light as Send's does. */}
        <View testID="new-chat-button" style={{ width: TAB_BAR_HEIGHT, height: TAB_BAR_HEIGHT, borderRadius: TAB_BAR_HEIGHT / 2, alignItems: "center", justifyContent: "center", backgroundColor: colors.hi, borderWidth: 1, borderColor: "#ffffff59", shadowColor: "#000000", shadowOpacity: 0.35, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }}>
          <Compose color={colors.onHi} />
        </View>
      </PressScale>
    </View>
  );
}
