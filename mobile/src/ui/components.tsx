import { Children, Fragment, isValidElement, useEffect, useRef, type ReactNode } from "react";
import { Host, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { accessibilityLabel as axLabel, controlSize, disabled as swiftOff, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { ActivityIndicator, Animated, Easing, Platform, StyleSheet, Text, View, type StyleProp, type TextProps, type ViewStyle } from "react-native";
import { EMBER, useAccent, useRegular } from "./accent";
import { Chevron } from "./Chevron";
import { Glass } from "./Glass";
import { PressScale, skips } from "./motion";
import { projectTint } from "../view/home";
import { depth, MIN_TARGET, radius, shadow, space, type as scale, useBody, useColors, type Variant } from "./theme";

/** Text in the type scale. Ink by default; `tone` picks another of the palette's. "white" is always white (on night, go and stop); "on-ink" is what is written on an ink fill. */
/**
 * How far larger than normal the phone's text size may make Lantern's text. Apple's largest accessibility size is 3.1 times;
 * 2.5 is short of that but well past the everyday sizes, and the few things that can't grow with it (a tile's letter, a swipe
 * button, a badge) say their own smaller cap where they are drawn.
 */
export const MAX_TEXT_SCALE = 2.5;

/**
 * The cap for words in a capsule of glass (a title bar, a page's name): the bar grows to hold them (`minHeight`, not `height`), but
 * a bar that took the whole 2.5 would cover the page it is the head of.
 */
export const BAR_TEXT_SCALE = 1.8;

export function Txt({ variant = "body", tone = "ink", style, ...rest }: TextProps & { variant?: Variant; tone?: "ink" | "ink2" | "ink3" | "white" | "on-ink" | "on-hi" | "on-go" | "night" | "go" | "stop" | "cobalt" | "night-stop" }) {
  // "cobalt" is the accent: another colour for someone who is a regular.
  const accent = useAccent();
  const colors = useColors();
  // The body is the one size the device decides: 16 on a phone, 17 on a tablet.
  const body = useBody();
  const color = { ink: colors.ink, ink2: colors.ink2, ink3: colors.ink3, white: colors.white, "on-ink": colors.onInk, "on-hi": colors.onHi, "on-go": colors.onGo, night: colors.nightText, go: colors.go, stop: colors.stop, cobalt: accent, "night-stop": colors.nightStop }[tone];
  // The phone's text size is followed (Dynamic Type), up to a limit past which fixed-size things (a swipe bar, a tile) would break.
  return <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} {...rest} style={[variant === "body" ? body : scale[variant], { color }, style]} />;
}

type ButtonKind = "ink" | "ghost" | "go" | "hi" | "night-stop" | "night-ghost";

/**
 * A pill at least as tall as a touch target; the label says what happens. `link`: the second of two stacked, as
 * underlined words in the kind's colour with no pill around them, so the main one is plainly the one to press.
 */
export function Button({ label, onPress, kind = "ink", link = false, disabled, style, accessibilityHint, accessibilityLabel }: { label: string; onPress: () => void; kind?: ButtonKind; link?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; accessibilityHint?: string; /** What VoiceOver reads when the words alone say too little (the recap's "Send" is "Send answers"). */ accessibilityLabel?: string }) {
  // "hi" is the highlighter: dark words on yellow (white ones can't be read on it).
  // A regular's main buttons are Ember too.
  const regular = useRegular();
  const colors = useColors();
  // A filled button that can't be pressed yet is a solid grey with grey words, not the button faded: faded, it all but vanished over
  // what scrolls under a floating one (the decision's Send answer).
  const off = !!disabled && !link;
  // On the night screens a button that can't be pressed is the night's raised grey with dim words: the day's grey glared there.
  const night = kind.startsWith("night");
  const bg = link ? "transparent" : off ? (night ? colors.nightRaised : colors.shapeStrong) : { ink: regular ? EMBER : colors.ink, ghost: colors.wash, go: colors.go, hi: colors.hi, "night-stop": colors.nightRaised, "night-ghost": colors.nightRaised }[kind];
  // On "hi" the words are dark in either appearance: they are on yellow. A link has no fill, so its words are the page's.
  const fg = off ? (night ? "night" : "ink2") : link ? (kind === "night-stop" ? "night-stop" : night ? "white" : "ink") : kind === "go" ? "on-go" : kind === "ink" && regular ? "white" : kind === "ink" ? "on-ink" : kind === "night-stop" ? "night-stop" : kind === "night-ghost" ? "white" : kind === "hi" ? "on-hi" : "ink";
  // The board's highlighter button has a pale rim and sits lifted off the page (not when it is a link or can't be pressed).
  const hiLift: ViewStyle | null = kind === "hi" && !link && !off ? { borderWidth: 1, borderColor: "#ffffff59", shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } } : null;
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      opacity={disabled && (link || night) ? 0.45 : 1}
      style={[{ minHeight: MIN_TARGET, borderRadius: radius.pill, paddingHorizontal: space.lg, alignItems: "center", justifyContent: "center", backgroundColor: bg }, hiLift, style]}
    >
      <Txt variant="body" tone={fg} style={link ? { fontWeight: "600", textDecorationLine: "underline" } : kind === "hi" ? { fontSize: 17, lineHeight: 22, fontWeight: "600" } : { fontWeight: "700" }}>
        {label}
      </Txt>
    </PressScale>
  );
}

/** The highlighter pill: what sort of thing is waiting. */
export function Tag({ children }: { children: string }) {
  const colors = useColors();
  return (
    <View style={{ alignSelf: "flex-start", backgroundColor: colors.hi, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3 }}>
      <Txt variant="tiny" tone="on-hi" style={{ fontWeight: "700" }}>
        {children}
      </Txt>
    </View>
  );
}

/** One small fact, as the timeline folds a turn's steps into a row of them. */
export function Chip({ children, tone = "plain", onPress, chevron, busy = false }: { children: ReactNode; tone?: "plain" | "ok" | "bad"; onPress?: () => void; /** A chip that opens something: a small chevron after the words, turned down while it is open. */ chevron?: "open" | "closed"; /** What it stands for is still going: a small spinner before the words. */ busy?: boolean }) {
  const colors = useColors();
  const border = tone === "ok" ? `${colors.go}55` : tone === "bad" ? `${colors.stop}55` : colors.rule;
  const content = (
    <View style={{ backgroundColor: colors.card, borderColor: border, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        {busy && <ActivityIndicator testID="chip-busy" size="small" color={colors.ink3} style={{ transform: [{ scale: 0.7 }], marginLeft: -4, marginRight: -2, height: 14 }} />}
        <Txt variant="small" tone={tone === "ok" ? "go" : tone === "bad" ? "stop" : "ink2"}>
          {children}
        </Txt>
        {chevron && <Chevron open={chevron === "open"} size={6} />}
      </View>
    </View>
  );
  if (!onPress) return content;
  return (
    // A chip is small to look at; its target is Apple's 44 points, reached with the slop around it rather than by making the pill taller.
    <PressScale accessibilityRole="button" accessibilityState={chevron ? { expanded: chevron === "open" } : undefined} onPress={onPress} hitSlop={{ top: 11, bottom: 11, left: 8, right: 8 }} haptic="select" scaleTo={0.93}>
      {content}
    </PressScale>
  );
}

/**
 * A project's name as a tag in its colour (the one the Mac's sidebar gives it): the colour faintly behind, the colour in the
 * words and in a dot, so which project a chat belongs to reads at a glance. A project the Mac gave no colour is a plain grey tag.
 * `live` and `background` are only said, to a screen reader: the chat's title bar glows to show them (`WorkGlow`).
 */
export function ProjectTag({ name, color, live = false, background = [] }: { name: string; color: string | null; live?: boolean; background?: string[] }) {
  const { bg, fg } = projectTint(color, useColors().plainTint);
  const label = [name, live ? "working" : null, background.length ? `${background.length} running in the background: ${background.join(", ")}` : null].filter(Boolean).join(", ");
  return (
    <View accessible accessibilityLabel={label} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2, maxWidth: "100%" }}>
      <View accessibilityElementsHidden style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} />
      <Txt variant="tiny" numberOfLines={1} style={{ color: fg, fontWeight: "700", flexShrink: 1 }}>
        {name}
      </Txt>
    </View>
  );
}

/**
 * A border in `color` laid over what it sits on (give it the same `radius`), glowing out and fading back: work going on. Held
 * still and bright when motion is reduced.
 */
export function WorkGlow({ color, radius: corner }: { color: string; radius: number }) {
  const p = useRef(new Animated.Value(skips() ? 0.8 : 0)).current;
  useEffect(() => {
    if (skips()) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(p, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(p, { toValue: 0, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [p]);
  return (
    <Animated.View
      testID="work-glow"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        // The shadow, in the same colour and with no offset, is the glow around the border (iOS; Android has the border alone).
        { borderRadius: corner, borderWidth: 1.5, borderColor: color, shadowColor: color, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 }, opacity: p.interpolate({ inputRange: [0, 1], outputRange: [0.25, 1] }) },
      ]}
    />
  );
}

/**
 * What a chat runs in the background (commands, agents): a filled orange circle, the desktop's background-work colour, with how
 * many when there is more than one.
 */
export function BackgroundDot({ tasks }: { tasks: string[] }) {
  const colors = useColors();
  if (!tasks.length) return null;
  return (
    <View testID="background-dot" accessible accessibilityLabel={`${tasks.length} running in the background: ${tasks.join(", ")}`} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.working }} />
      {tasks.length > 1 && (
        <Txt variant="tiny" style={{ color: colors.working, fontWeight: "700" }}>
          {tasks.length}
        </Txt>
      )}
    </View>
  );
}

/** A coloured tile with the chat's first letter. */
export function Tile({ letter, bg, fg }: { letter: string; bg: string; fg: string }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
      {/* A 40-point tile holds a letter whatever the text size: it is decoration, and its chat says its name beside it. */}
      <Txt variant="body" maxFontSizeMultiplier={1.2} style={{ color: fg, fontWeight: "700" }}>
        {letter}
      </Txt>
    </View>
  );
}

/** The small grey capitals over a card ("NEEDS YOU", "THIS TURN"): `color` for the one that is the point of the page. */
export function Eyebrow({ children, color, style }: { children: ReactNode; color?: string; style?: TextProps["style"] }) {
  return (
    <Txt variant="eyebrow" tone="ink2" maxFontSizeMultiplier={1.6} style={[color ? { color } : null, style]}>
      {children}
    </Txt>
  );
}

/** A number that is the point of a row or a card, in the rounded face: `size` points, in `color` (ink unless said). */
export function Num({ children, size = 17, color, style, ...rest }: TextProps & { children: ReactNode; size?: number; color?: string }) {
  return <Txt variant="num" {...rest} style={[{ fontSize: size, lineHeight: Math.round(size * 1.15) }, color ? { color } : null, style]}>{children}</Txt>;
}

/**
 * A capsule of glass that is a button: the facelift's way of putting a small fact or a way on at the top of a page (the usage
 * ring and its number, New chat's plus). `round` makes it a circle of the same height.
 */
export function GlassPill({ children, onPress, onLongPress, label, hint, round = false, height = 44, testID, padLeft, padRight, gap = 6 }: { children: ReactNode; onPress: () => void; onLongPress?: () => void; label: string; hint?: string; round?: boolean; height?: number; testID?: string; /** Padding before the content (12 unless said): the usage pill's is 9, so its ring sits close to the edge. */ padLeft?: number; /** Padding after the content (12 unless said). */ padRight?: number; /** Space between the children (6 unless said). */ gap?: number }) {
  return (
    <PressScale testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} onPress={onPress} onLongPress={onLongPress} delayLongPress={300} haptic="select" scaleTo={0.92} hitSlop={4}>
      <Glass lift={0.12} style={{ height, minWidth: height, borderRadius: height / 2, paddingLeft: round ? 0 : padLeft ?? 12, paddingRight: round ? 0 : padRight ?? 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap }}>
        {children}
      </Glass>
    </PressScale>
  );
}

/**
 * A section of a page: its title as a small grey label over the card (as the Mac's sidebar and iOS's grouped lists name theirs),
 * with a count beside it (grey, or the section's colour when it says something), then its rows on one card, a hairline between
 * each, held in past the rows' tiles (`inset`).
 */
export function GroupCard({ title, count, countColor, children, inset = 68, style, testID }: { title?: string; count?: number; countColor?: string; children: ReactNode; inset?: number; style?: StyleProp<ViewStyle>; testID?: string }) {
  const colors = useColors();
  const items = Children.toArray(children).filter((c) => isValidElement(c) || typeof c === "string");
  return (
    <View testID={testID} style={[{ gap: 8 }, style]}>
      {!!title && (
        <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "baseline", gap: 6, paddingHorizontal: 16 }}>
          <Eyebrow>{title}</Eyebrow>
          {count !== undefined && <Eyebrow color={countColor ?? colors.ink3}>{count}</Eyebrow>}
        </View>
      )}
      {/* Lifted off the page (the shadow on a wrapper: the card itself clips its rows to its corners). */}
      <View style={[{ backgroundColor: colors.card, borderRadius: radius.card }, depth(colors.isDark)]}>
        <View style={{ borderRadius: radius.card, overflow: "hidden" }}>
          {items.map((c, i) => (
            <Fragment key={isValidElement(c) && c.key !== null ? c.key : i}>
              {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: inset }} />}
              {c}
            </Fragment>
          ))}
        </View>
      </View>
    </View>
  );
}

/**
 * A segmented control (Insights' Today / Week / Month, the chats' Recent / Projects): on iOS the system's own, drawn by SwiftUI
 * (a Picker in the segmented style, so it has iOS 26's glass and motion); elsewhere, and when a choice can't be taken now, a
 * capsule of grey fill with its choices as tabs, the chosen one on a lighter round.
 */
export function Segmented<T extends string>(props: SegmentedProps<T>) {
  const { value, options, onChange, label, style, height = 36, disabled = false } = props;
  if (Platform.OS !== "ios" || options.some((o) => o.off)) return <DrawnSegmented {...props} />;
  // The system's sizes: large (36 points) for a page's own switch, regular (32) and small (28) inside a sheet's bar.
  const size = height >= 36 ? "large" : height >= 32 ? "regular" : "small";
  return (
    <Host style={[{ height: height >= 36 ? 36 : height >= 32 ? 32 : 28 }, style]} matchContents={{ vertical: true }}>
      <Picker<string> selection={value} onSelectionChange={(v) => v !== value && onChange(v as T)} modifiers={[pickerStyle("segmented"), controlSize(size), ...(label ? [axLabel(label)] : []), ...(disabled ? [swiftOff(true)] : [])]}>
        {options.map((o) => (
          <SwiftText key={o.id} modifiers={[tag(o.id)]}>
            {o.label}
          </SwiftText>
        ))}
      </Picker>
    </Host>
  );
}

type SegmentedProps<T extends string> = { value: T; options: { id: T; label: string; /** It can't be chosen now: shown, but faded and not pressable. */ off?: boolean }[]; onChange: (id: T) => void; label?: string; style?: StyleProp<ViewStyle>; /** The capsule's height (36; Add code's is 32, the Code sheet's 30). */ height?: number; /** The labels' size (15; the Code sheet's is 13). */ fontSize?: number; /** The unchosen labels in the softer grey (ink2), as the Code sheet's are. */ muted?: boolean; /** A setting's choices (said as a radio group, each checked or not) rather than views to move between (tabs). */ radio?: boolean; /** Nothing can be chosen now (a switch is going on). */ disabled?: boolean };

/** The segmented control drawn in React Native: Android, and a choice that can't be taken now (the system's can't fade one). */
function DrawnSegmented<T extends string>({ value, options, onChange, label, style, height = 36, fontSize = 15, muted = false, radio = false, disabled = false }: SegmentedProps<T>) {
  const colors = useColors();
  return (
    <View accessibilityRole={radio ? "radiogroup" : "tablist"} accessibilityLabel={label} style={[{ flexDirection: "row", gap: 0, padding: 3, minHeight: height, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#7676803d" : "#7676801f" }, style]}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          // The one chosen sits on a raised neutral capsule, as iOS and the Mac's tabs draw it: saffron is kept for what you act on.
          <PressScale key={o.id} accessibilityRole={radio ? "radio" : "tab"} accessibilityLabel={o.label} accessibilityState={radio ? { checked: on, disabled: disabled || !!o.off } : { selected: on }} disabled={disabled || !!o.off} onPress={() => onChange(o.id)} haptic="select" scaleTo={0.95} hitSlop={{ top: 6, bottom: 6 }} style={{ flex: 1, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, paddingVertical: 0, backgroundColor: on ? (colors.isDark ? "#ffffff38" : "#ffffff") : "transparent", ...(on && !colors.isDark ? depth(false) : null), opacity: (disabled && !on) || o.off ? 0.45 : 1 }}>
            <Txt variant="body" numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ fontSize, lineHeight: Math.round(fontSize * 1.33), fontWeight: on ? "600" : "500" }} tone={!on && muted ? "ink2" : "ink"}>
              {o.label}
            </Txt>
          </PressScale>
        );
      })}
    </View>
  );
}
