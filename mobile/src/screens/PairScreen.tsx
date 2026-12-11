import { type ReactElement, useRef, useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useController } from "../shell/hooks";
import { useLayout } from "../shell/useLayout";
import { NARROW_MAX } from "../view/layout";
import { Button, Txt } from "../ui/components";
import { AboveKeyboard } from "../ui/keyboard";
import { Dots } from "../ui/skeleton";
import { PressScale } from "../ui/motion";
import Svg, { Defs, G, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { radius, space, useBody, useColors } from "../ui/theme";

/** How long a code the camera has seen and refused is ignored, so one bad code isn't refused thirty times a second. */
const IGNORE_MS = 3000;

/** How big the frame to point at the code is: a tablet's camera is bigger than a phone's, so the frame is bigger to match. */
const FRAME_PHONE = 220;
const FRAME_TABLET = 300;

/** The frame's four corners as the board draws them: one 220-wide drawing, round caps, scaled to the frame's size. */
function Corners({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 220 220">
      <Path d="M4 48V16A12 12 0 0 1 16 4h32M172 4h32a12 12 0 0 1 12 12v32M216 172v32a12 12 0 0 1-12 12h-32M48 216H16A12 12 0 0 1 4 204v-32" fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" />
    </Svg>
  );
}

/** Where the code will be before the camera is on: a soft checkerboard the size of a code, its two far corners rounded. */
function CodeShadow({ size }: { size: number }) {
  const cells = 12;
  const cell = size / cells;
  const squares: ReactElement[] = [];
  for (let r = 0; r < cells; r++) for (let c = 0; c < cells; c++) if ((r + c) % 2 === 1) squares.push(<Rect key={`${r}:${c}`} x={c * cell} y={r * cell} width={cell} height={cell} />);
  return (
    <View testID="pair-placeholder" style={{ width: size, height: size, borderTopRightRadius: 12, borderBottomLeftRadius: 12, overflow: "hidden" }}>
      <Svg width={size} height={size} accessibilityElementsHidden>
        <Rect x={0} y={0} width={size} height={size} fill="#ffffff" opacity={0.04} />
        <G fill="#ffffff" opacity={0.1}>
          {squares}
        </G>
      </Svg>
    </View>
  );
}

/** The night behind the frame, as the board has it: a faint light high up (30% down), darkening to nearly black. */
function Ground() {
  return (
    <Svg style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} width="100%" height="100%" preserveAspectRatio="none" accessibilityElementsHidden pointerEvents="none">
      <Defs>
        <RadialGradient id="glow" cx="50%" cy="30%" rx="120%" ry="70%" fx="50%" fy="30%">
          <Stop offset="0" stopColor="#2a2a2e" />
          <Stop offset="0.7" stopColor="#0d0d0f" />
          <Stop offset="1" stopColor="#0d0d0f" />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#glow)" />
    </Svg>
  );
}

/** A step of the way on the Mac, on a pill: "Settings", "Remote control", and the last, lit, "Scan this code". */
function Step({ text, lit = false }: { text: string; lit?: boolean }) {
  const colors = useColors();
  return (
    <View style={{ height: 34, paddingHorizontal: 12, borderRadius: radius.pill, justifyContent: "center", backgroundColor: lit ? (colors.isDark ? "#3a2e05" : colors.hiSoft) : colors.isDark ? colors.raised : colors.wash }}>
      <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: lit ? (colors.isDark ? colors.hi : colors.ink) : colors.ink }}>
        {text}
      </Txt>
    </View>
  );
}

/** The small chevron between two steps. */
function StepChevron() {
  const colors = useColors();
  return (
    <Svg width={8} height={12} viewBox="0 0 8 12" accessibilityElementsHidden>
      <Path d="M2 2l4 4-4 4" fill="none" stroke={colors.ink3} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/**
 * Pairing: the camera reads the code the Mac shows, or the link is pasted. The code is the user's own act (they pointed the
 * camera at it), so it pairs at once; a link that arrives by itself (a deep link) is confirmed first (see ConfirmLink).
 */
export function PairScreen({ initialPaste = false }: { initialPaste?: boolean }) {
  const colors = useColors();
  const body = useBody();
  const controller = useController();
  const insets = useSafeAreaInsets();
  const tablet = useLayout() !== "phone";
  const frame = tablet ? FRAME_TABLET : FRAME_PHONE;
  const [permission, requestPermission] = useCameraPermissions();
  const [paste, setPaste] = useState(initialPaste);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refused = useRef<{ data: string; at: number } | null>(null);
  const working = useRef(false);

  const pair = async (link: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    const problem = await controller.pair(link);
    working.current = false;
    setBusy(false);
    if (problem) setError(problem);
  };

  const scanned = ({ data }: { data: string }) => {
    const last = refused.current;
    if (working.current || (last && last.data === data && Date.now() - last.at < IGNORE_MS)) return;
    refused.current = { data, at: Date.now() };
    void pair(data);
  };

  const camera = !paste && !!permission?.granted;
  const asking = !!permission && !permission.granted && permission.canAskAgain;

  return (
    // Above the keyboard, so the field being typed in isn't covered by it, and a tap on the background closes it.
    <AboveKeyboard dismissOnTap style={{ backgroundColor: colors.night }}>
      <StatusBar style="light" />
      <Ground />
      {/* The camera has the whole screen; on a tablet the words are a card over its foot, as wide as the other words-on-paper screens. */}
      <View testID="pair-screen" style={{ flex: 1, width: "100%" }}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: tablet ? "center" : "flex-start", paddingTop: tablet ? insets.top : 170 }}>
        {camera ? (
          <CameraView style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={scanned} />
        ) : null}
        {!paste && (
          // The frame is there before the camera is: a tap on it asks for the camera, and the code's shadow waits inside it.
          <PressScale
            testID="pair-frame"
            disabled={camera || !asking}
            accessible={!camera && asking}
            accessibilityRole="button"
            accessibilityLabel="Allow the camera"
            onPress={() => void requestPermission()}
            haptic="select"
            scaleTo={0.98}
            style={{ width: frame, height: frame, alignItems: "center", justifyContent: "center" }}
          >
            <View pointerEvents="none" accessibilityElementsHidden style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
              <Corners size={frame} color={colors.hi} />
            </View>
            {!camera && <CodeShadow size={Math.round(frame * 0.6)} />}
          </PressScale>
        )}
        {!paste && permission && !permission.granted && (
          <Txt variant="small" style={{ color: asking ? colors.hi : "rgba(255,255,255,0.6)", marginTop: 22, maxWidth: 300, textAlign: "center", fontWeight: asking ? "700" : "400" }} accessibilityElementsHidden={asking}>
            {asking ? "Tap to allow the camera" : "The camera is off for Lantern. Turn it on in Settings, or paste the link instead."}
          </Txt>
        )}
      </View>

      <View
        testID="pair-panel"
        style={
          tablet
            ? { backgroundColor: colors.isDark ? colors.card : colors.paper, borderRadius: 24, padding: 24, width: "100%", maxWidth: NARROW_MAX, alignSelf: "center", marginBottom: Math.max(insets.bottom, 24) + 8 }
            : { backgroundColor: colors.isDark ? colors.card : colors.paper, borderRadius: 36, marginHorizontal: 8, marginBottom: Math.max(insets.bottom - 26, 8), paddingHorizontal: 20, paddingTop: 24, paddingBottom: 18, shadowColor: "#000", shadowOpacity: 0.8, shadowRadius: 40, shadowOffset: { width: 0, height: -12 } }
        }
      >
        <View testID="pair-column" style={{ width: "100%", gap: 16 }}>
          <Txt variant="title" accessibilityRole="header" style={{ fontSize: 28, lineHeight: 33, fontWeight: "700" }}>
            Pair with your Mac
          </Txt>
          {paste ? (
            <>
              <Txt variant="body" tone="ink2">
                On your Mac, open Settings, then Remote control, and copy the pairing link. Paste it here.
              </Txt>
              <TextInput accessibilityLabel="Pairing link" value={text} onChangeText={setText} placeholder="lantern://pair?…" placeholderTextColor={colors.ink3} autoCapitalize="none" autoCorrect={false} multiline returnKeyType="done" submitBehavior="blurAndSubmit" style={{ backgroundColor: colors.card, borderRadius: radius.inner, padding: 12, minHeight: 72, color: colors.ink, fontSize: body.fontSize }} />
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button label="Paste" kind="ghost" style={{ flex: 1 }} onPress={() => void Clipboard.getStringAsync().then(setText)} />
                <Button label="Pair" style={{ flex: 1 }} disabled={busy || !text.trim()} onPress={() => void pair(text)} />
              </View>
              <Button label="Use the camera" kind="ghost" onPress={() => setPaste(false)} />
            </>
          ) : (
            <>
              <View accessible accessibilityLabel="In Lantern on your Mac, open Settings, then Remote control, and turn it on. Then point your camera at the code it shows." style={{ gap: 8 }}>
                <Txt variant="body" tone="ink2" style={{ fontSize: 15, lineHeight: 20 }}>
                  In Lantern on your Mac, open
                </Txt>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <Step text="Settings" />
                  <StepChevron />
                  <Step text="Remote control" />
                  <StepChevron />
                  <Step text="Scan this code" lit />
                </View>
              </View>
              <PressScale accessibilityRole="button" accessibilityLabel="Paste the link instead" onPress={() => setPaste(true)} haptic="select" scaleTo={0.97} style={{ minHeight: 50, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.isDark ? "#ffffff29" : colors.shapeStrong, backgroundColor: colors.isDark ? "#2c2c2e8c" : "transparent" }}>
                <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
                  Paste the link instead
                </Txt>
              </PressScale>
            </>
          )}
          {busy && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Dots />
              <Txt variant="small" tone="ink2">
                Pairing…
              </Txt>
            </View>
          )}
          {error && (
            <Txt variant="small" tone="stop" accessibilityRole="alert">
              {error}
            </Txt>
          )}
        </View>
      </View>
      </View>
    </AboveKeyboard>
  );
}

/** A pairing link that arrived by itself (tapped somewhere): it names a Mac, and nothing pairs until it is confirmed. */
export function ConfirmLink({ link, onCancel, onDone }: { link: string; onCancel: () => void; onDone: () => void }) {
  const colors = useColors();
  const controller = useController();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = controller.preview(link);
  return (
    // It scrolls: its words and two buttons are taller than a small phone at the larger text sizes.
    <ScrollView style={{ flex: 1, backgroundColor: colors.paper }} contentContainerStyle={{ padding: space.xl, paddingTop: insets.top + 60, paddingBottom: insets.bottom + space.xl, gap: 14 }}>
      {"error" in p ? (
        <>
          <Txt variant="title">{p.error}</Txt>
          <Button label="Close" onPress={onCancel} />
        </>
      ) : (
        <>
          <Txt variant="title" accessibilityRole="header">
            Pair with {p.macName}?
          </Txt>
          <Txt variant="body" tone="ink2">
            {p.host ? `This link points to ${p.host}. ` : ""}Only pair if you opened it from Lantern on your own Mac. A paired phone can read your chats and answer what Claude asks.
          </Txt>
          {error && (
            <Txt variant="small" tone="stop" accessibilityRole="alert">
              {error}
            </Txt>
          )}
          <Button
            label={busy ? "Pairing…" : "Pair"}
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              const problem = await controller.pair(link);
              setBusy(false);
              // Paired: the link is spent, and the confirmation going away is what lets the app show Home.
              if (problem) setError(problem);
              else onDone();
            }}
          />
          <Button label="Cancel" kind="ghost" link onPress={onCancel} />
        </>
      )}
    </ScrollView>
  );
}
