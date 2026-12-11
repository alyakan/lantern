import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing } from "react-native";
import { FadeSlideIn, skips } from "./motion";

/** How long an answered dock stays as it was left (what was pressed, lit) before it goes: long enough to see what was chosen. */
export const DOCK_HOLD_MS = 450;
/** How long it takes to go: easing in, down and out, toward where it is going. */
export const DOCK_OUT_MS = 240;
/** How long the message box takes to come back up in its place. */
const BOX_IN_MS = 320;

/**
 * The chat's foot: the message box, or in its place what docks there (a question, an approval). A dock comes in at once (it rises
 * by itself). One that is answered isn't dropped in a frame: it stays as it was left for a beat, then eases down and away, and
 * only then does the next dock or the message box rise in its place. The box holds Liquid Glass, so it only moves in, never fades.
 *
 * `dock` is what docks now (`key` says which one), or null for the box. Its last element is kept while it leaves, in the same
 * place in the tree, so what it showed (the choice lit) stays on it as it goes.
 */
export function DockSwap({ dock, children }: { dock: { key: string; node: ReactNode } | null; children: ReactNode }) {
  const [shown, setShown] = useState<string | null>(dock?.key ?? null);
  const nodes = useRef(new Map<string, ReactNode>());
  if (dock) nodes.current.set(dock.key, dock.node);
  const going = useRef(new Animated.Value(0)).current;
  const leaving = useRef<string | null>(null);
  // The box came back after a dock (not there from the start): it rises in.
  const boxRises = useRef(false);

  const wanted = dock?.key ?? null;
  // What is wanted by the time the leaving one is gone (it may have changed while it left).
  const latest = useRef(wanted);
  latest.current = wanted;
  // Nothing docked: a new one comes in at once, in this very render (the box is never drawn for a frame first).
  if (shown === null && wanted !== null) setShown(wanted);
  useEffect(() => {
    if (wanted === shown || shown === null) return;
    if (leaving.current === shown) return;
    leaving.current = shown;
    const done = () => {
      nodes.current.delete(shown);
      leaving.current = null;
      going.setValue(0);
      boxRises.current = true;
      setShown(latest.current);
    };
    if (skips()) return done();
    Animated.sequence([Animated.delay(DOCK_HOLD_MS), Animated.timing(going, { toValue: 1, duration: DOCK_OUT_MS, easing: Easing.in(Easing.cubic), useNativeDriver: true })]).start(done);
  }, [wanted, shown, going]);

  if (shown === null) {
    if (!boxRises.current) return <>{children}</>;
    return (
      <FadeSlideIn glass from={18} ms={BOX_IN_MS}>
        {children}
      </FadeSlideIn>
    );
  }
  return (
    <Animated.View key={shown} style={{ opacity: going.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), transform: [{ translateY: going.interpolate({ inputRange: [0, 1], outputRange: [0, 28] }) }] }}>
      {nodes.current.get(shown)}
    </Animated.View>
  );
}
