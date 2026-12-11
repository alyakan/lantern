import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, LayoutAnimation, Pressable, View, type Insets, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import * as Haptics from "expo-haptics";
import { MIN_TARGET } from "./theme";

/**
 * Whether to skip animations: always in tests (they run on Node, with no frames to draw), and for people who asked the
 * phone for less motion.
 */
export const motion = {
  instant: typeof process !== "undefined" && process.env.JEST_WORKER_ID !== undefined,
  reduced: false,
};

try {
  void AccessibilityInfo.isReduceMotionEnabled()
    .then((on) => {
      motion.reduced = on;
    })
    .catch(() => {});
} catch {
  // No accessibility module (a test): motion stays as it is.
}

export const skips = () => motion.instant || motion.reduced;

/** Moves `value` to `to`, easing out, after `delay`; `done` is called once it got there (at once when motion is skipped). */
export function run(value: Animated.Value, to: number, ms: number, done?: () => void, delay = 0) {
  if (skips()) {
    value.setValue(to);
    done?.();
    return;
  }
  Animated.timing(value, { toValue: to, duration: ms, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(({ finished }) => {
    if (finished) done?.();
  });
}

/** How a sheet or a screen that rises (a decision) comes in: quick off the mark and a long, gentle settle, as iOS's own sheets (and the Mac's panes, cubic-bezier(0.32, 0.72, 0, 1)) move. */
const SHEET_IN = Easing.bezier(0.32, 0.72, 0, 1);
/** How it goes: easing in and out, so it neither jumps away nor stops dead. */
const SHEET_OUT = Easing.bezier(0.4, 0, 0.2, 1);
export const SHEET_IN_MS = 440;
export const SHEET_OUT_MS = 320;

/** Moves a sheet's or a rising screen's place (`value`, 0 away and 1 in) to `to`, on the curve for its direction; `done` once it is there. */
export function runSheet(value: Animated.Value, to: number, done?: () => void) {
  if (skips()) {
    value.setValue(to);
    done?.();
    return;
  }
  const coming = to === 1;
  Animated.timing(value, { toValue: to, duration: coming ? SHEET_IN_MS : SHEET_OUT_MS, easing: coming ? SHEET_IN : SHEET_OUT, useNativeDriver: true }).start(({ finished }) => {
    if (finished) done?.();
  });
}

/**
 * A screen that rises over another (a decision): how far it has come in (`shown`, 0 off screen and 1 in place) and how far it
 * has been taken off to the side (`away`, in points). The screen moves only its card by them and fades its own dimmed backdrop
 * by `shown`, so the dimming stays where it is and fades as the card goes, rather than sliding off the screen with it.
 */
export interface Rising {
  shown: Animated.Value;
  away: Animated.Value;
}
export const RisingContext = createContext<Rising | null>(null);
export const useRising = () => useContext(RisingContext);

/** A spring to `to`, settling with the least of a bounce (for things that land): a lively one reads as a toy's. */
export function bounce(value: Animated.Value, to: number, o: { delay?: number; bounciness?: number; speed?: number } = {}) {
  if (skips()) {
    value.setValue(to);
    return;
  }
  Animated.sequence([Animated.delay(o.delay ?? 0), Animated.spring(value, { toValue: to, useNativeDriver: true, speed: o.speed ?? 12, bounciness: o.bounciness ?? 4 })]).start();
}

/**
 * A spring for what layout draws (a width, a margin, a scale that follows them): the native driver can't move those, so this one
 * runs in JavaScript. It doesn't pass where it is going unless asked to: a layout that overshoots looks unsure of its size.
 */
export function springLayout(value: Animated.Value, to: number, o: { bounciness?: number; speed?: number } = {}) {
  if (skips()) {
    value.setValue(to);
    return;
  }
  Animated.spring(value, { toValue: to, useNativeDriver: false, speed: o.speed ?? 12, bounciness: o.bounciness ?? 0 }).start();
}

/**
 * An eased move for what layout draws (a width, a margin), with no spring: it slows into place and never passes it. For a long
 * way across the screen, where a spring's overshoot, however small, is seen.
 */
export function easeLayout(value: Animated.Value, to: number, ms = 300) {
  if (skips()) {
    value.setValue(to);
    return;
  }
  Animated.timing(value, { toValue: to, duration: ms, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
}

/**
 * How long a tablet's panes take to move when one is shown, hidden or pinned: the chats' column, the chat beside it and the
 * Changes pane go together, on one curve, so the screen moves as one thing and no edge of a pane parts from the next.
 */
export const PANE_MS = 300;
/** The curve they share: what React Native's layout animation calls "easeOut" (1 - (1 - t)²), so a pane moved here and the chat laid out beside it by `movePanes` stay in step. */
const paneEasing = Easing.out(Easing.quad);

/** Moves a pane (`value`, on the native driver) to `to` on the panes' curve; `done` once it is there. */
export function runPane(value: Animated.Value, to: number, done?: () => void) {
  if (skips()) {
    value.setValue(to);
    done?.();
    return;
  }
  Animated.timing(value, { toValue: to, duration: PANE_MS, easing: paneEasing, useNativeDriver: true }).start(({ finished }) => {
    if (finished) done?.();
  });
}

/**
 * `runPane` for a value that sets a size or a place (the Changes pane's frame as it floats), which the native driver can't move.
 * The same curve and time, so it keeps in step with what `movePanes` lays out beside it.
 */
export function runPaneFrame(value: Animated.Value, to: number, done?: () => void) {
  if (skips()) {
    value.setValue(to);
    done?.();
    return;
  }
  Animated.timing(value, { toValue: to, duration: PANE_MS, easing: paneEasing, useNativeDriver: false }).start(({ finished }) => {
    if (finished) done?.();
  });
}

/**
 * Lets the next render's changes of place and size glide there on the panes' curve, instead of jumping: the chat narrowing as
 * the chats are pinned beside it, its title moving over as its chats button goes. Only for what a person did (a tap), never
 * for a turned tablet, which iOS animates itself. Nothing is faded in or out by it (Liquid Glass does not fade in, see
 * `opacityOf`): what appears or goes plays its own entrance.
 */
export function movePanes() {
  if (skips()) return;
  LayoutAnimation.configureNext({ duration: PANE_MS, update: { type: LayoutAnimation.Types.easeOut } });
}

/**
 * A drawer let go of: it springs the rest of the way to `to` from the speed the finger had (`velocity`, in the value's units per
 * second), slowing into place without passing it, as iOS's own sheets and sidebars do.
 */
export function settleDrawer(value: Animated.Value, to: number, velocity = 0, done?: () => void) {
  if (skips()) {
    value.setValue(to);
    done?.();
    return;
  }
  Animated.spring(value, { toValue: to, velocity, stiffness: 280, damping: 34, mass: 1, overshootClamping: true, restDisplacementThreshold: 0.001, restSpeedThreshold: 0.01, useNativeDriver: true }).start(({ finished }) => {
    if (finished) done?.();
  });
}

/** A small tap on the phone: "light" for a press, "select" for a choice, "success" and "warning" for what a decision came to. */
export function buzz(kind: "light" | "select" | "success" | "warning" = "light") {
  if (motion.instant) return;
  const p =
    kind === "select"
      ? Haptics.selectionAsync()
      : kind === "success"
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : kind === "warning"
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  void p.catch(() => {});
}

/**
 * Opacity that rises from nothing over Liquid Glass leaves the glass clear: not only glass there as it fades in, but glass that
 * comes inside it later (a chat opened a minute after the app faded in had a clear header and message box). Seen on the
 * simulator with the fade run natively and in JavaScript alike; glass that was already drawn and then faded out and back was
 * fine, and so was glass that only moved in. So what holds glass moves in and doesn't fade (`glass`).
 */
const opacityOf = (p: Animated.Value, glass: boolean) => (glass ? 1 : p);

/**
 * Fades its content in, and up from `from` points below, when it appears (after `delay`). A new `key` is a new arrival.
 * `animate={false}` is for things that were there from the start: they just are. `glass`: it holds Liquid Glass, so it only
 * moves up, without the fade (see `opacityOf`).
 */
export function FadeSlideIn({ children, from = 10, ms = 300, delay = 0, animate = true, glass = false, style, id }: { children: ReactNode; from?: number; ms?: number; delay?: number; animate?: boolean; glass?: boolean; style?: StyleProp<ViewStyle>; /** What it holds, in a list cell that is reused: another one there plays it as it appears, if `animate` says it is new. */ id?: string }) {
  const p = useRef(new Animated.Value(skips() || !animate ? 1 : 0)).current;
  const shown = useRef(id);
  useEffect(() => {
    if (animate) run(p, 1, ms, undefined, delay);
    // Only when it appears: a list's recycled cell holding another item must not play it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A reused cell given another item: new, it comes in as a first one would; one seen before (scrolled back to) is just there.
  useEffect(() => {
    if (id === shown.current) return;
    shown.current = id;
    if (animate && !skips()) {
      p.setValue(0);
      run(p, 1, ms, undefined, delay);
    } else p.setValue(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return <Animated.View style={[style, { opacity: opacityOf(p, glass), transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }] }]}>{children}</Animated.View>;
}

/** Grows its content in from smaller, settling with the least of a bounce (a check mark, a badge). `glass`: it only grows, without the fade. `animate={false}`: it was there from the start, and just is. */
export function PopIn({ children, delay = 0, glass = false, animate = true, style }: { children: ReactNode; delay?: number; glass?: boolean; animate?: boolean; style?: StyleProp<ViewStyle> }) {
  const p = useRef(new Animated.Value(skips() || !animate ? 1 : 0)).current;
  useEffect(() => {
    if (animate) bounce(p, 1, { delay, bounciness: 5, speed: 10 });
    // Only when it appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <Animated.View style={[style, { opacity: glass ? 1 : p.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }), transform: [{ scale: p.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }]}>{children}</Animated.View>;
}

const APressable = Animated.createAnimatedComponent(Pressable);
/** How long a press takes to go down under the finger, and to come back up once let go. */
const PRESS_DOWN_MS = 110;
const PRESS_UP_MS = 240;

/** The reach a pressable was given, each side made at least what it needs to be a finger's size. */
export function widen(given: PressableProps["hitSlop"], needed: Insets | undefined): PressableProps["hitSlop"] {
  if (!needed) return given;
  if (given == null) return needed;
  const g = typeof given === "number" ? { top: given, bottom: given, left: given, right: given } : given;
  return { top: Math.max(g.top ?? 0, needed.top ?? 0), bottom: Math.max(g.bottom ?? 0, needed.bottom ?? 0), left: Math.max(g.left ?? 0, needed.left ?? 0), right: Math.max(g.right ?? 0, needed.right ?? 0) };
}

/**
 * A pressable that gives under the finger: it eases down a little while pressed and eases back when let go (never past its
 * size: a button that wobbles on release feels snappy, not settled), with a tap on the phone.
 * `opacity` is the resting opacity (a disabled one is dimmer); it dims a touch more while pressed.
 */
export function PressScale({ children, style, scaleTo = 0.96, haptic = "light", opacity = 1, disabled, onPressIn, onPressOut, hitSlop, onLayout, reach: reaches = true, ...rest }: Omit<PressableProps, "style" | "children"> & { children: ReactNode; style?: StyleProp<ViewStyle>; scaleTo?: number; haptic?: "light" | "select" | "none"; opacity?: number; /** False for cells packed edge to edge (a calendar's days), where reaching past itself would take a neighbour's taps. */ reach?: boolean }) {
  const s = useRef(new Animated.Value(1)).current;
  // Smaller than a finger (44 points): it reaches as far around itself as it lacks (or as it was given, if that is more), so a
  // small chip or link is as easy to hit as a full button. Measured, so it is only ever what is missing.
  const [reach, setReach] = useState<Insets | undefined>(undefined);
  const to = (v: number) => {
    if (skips()) return s.setValue(v);
    Animated.timing(s, { toValue: v, duration: v === 1 ? PRESS_UP_MS : PRESS_DOWN_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  };
  return (
    <APressable
      {...rest}
      hitSlop={reaches ? widen(hitSlop, reach) : hitSlop}
      onLayout={(e) => {
        onLayout?.(e);
        if (!reaches) return;
        const { width, height } = e.nativeEvent.layout;
        const v = Math.max(0, Math.ceil((MIN_TARGET - height) / 2));
        const h = Math.max(0, Math.ceil((MIN_TARGET - width) / 2));
        setReach((r) => (r?.top === v && r?.left === h ? r : v || h ? { top: v, bottom: v, left: h, right: h } : undefined));
      }}
      disabled={disabled}
      onPressIn={(e) => {
        to(scaleTo);
        if (haptic !== "none") buzz(haptic);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        to(1);
        onPressOut?.(e);
      }}
      style={[style, { opacity: s.interpolate({ inputRange: [scaleTo, 1], outputRange: [opacity * 0.86, opacity], extrapolate: "clamp" }), transform: [{ scale: s }] }]}
    >
      {children}
    </APressable>
  );
}

/** A dot with a ring that swells out of it and fades, over and over: something alive, or something that wants you. */
export function PulseDot({ color, size = 8, ms = 1800 }: { color: string; size?: number; ms?: number }) {
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (skips()) return;
    const loop = Animated.loop(Animated.timing(p, { toValue: 1, duration: ms, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [p, ms]);
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={{ position: "absolute", top: 0, left: 0, width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity: p.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }), transform: [{ scale: p.interpolate({ inputRange: [0, 1], outputRange: [1, 2.9] }) }] }} />
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}
