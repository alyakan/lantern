import { useQuestionLayout, type QuestionLayout } from "../questionLayout";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Svg, { Path } from "react-native-svg";
import { releaseNotes } from "../whatsNew";
import { Alert, Animated, Easing, ScrollView, StyleSheet, Switch, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isTailnetHost, type ConnectionState } from "../net/connection";
import { ageText, loadLastKnown, type LastKnown } from "../lastKnown";
import { ControllerContext } from "../shell/hooks";
import { useAppLock, useLockState } from "../shell/lockContext";
import { EMBER, useRegular } from "../ui/accent";
import { Button, Eyebrow, Num, Txt } from "../ui/components";
import { AboveKeyboard } from "../ui/keyboard";
import { DarkLantern } from "../ui/lanterns";
import { FadeSlideIn, PressScale, skips } from "../ui/motion";
import { Sheet, SheetPill } from "../ui/Sheet";
import { Dots } from "../ui/skeleton";
import { TOP_BAR_GAP, TOP_BAR_HEIGHT } from "../ui/TopBar";
import { MenuRow, SettingsRow, SettingsSection } from "../ui/Settings";
import { setWorkBadge, useWorkBadge, type WorkBadge } from "../workBadge";
import { depth, radius, setThemeChoice, space, THEME_CHOICES, useBody, useColors, useThemeChoice, type ThemeChoice } from "../ui/theme";
import { loadVoiceEngine, saveTheme, type VoiceEngine } from "../prefs";

/** A lantern being lit: its glow swells and settles, over and over, while the phone finds the Mac. */
function LitLantern() {
  const colors = useColors();
  // The flame is Ember for a regular.
  const regular = useRegular();
  const flame = regular ? EMBER : colors.hi;
  const glow = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (skips()) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [glow]);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignItems: "center", justifyContent: "center", width: 150, height: 150, marginBottom: 8 }}>
      <Animated.View style={{ position: "absolute", width: 130, height: 130, borderRadius: 65, backgroundColor: flame, opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.08, 0.28] }), transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.12] }) }] }} />
      <View style={{ width: 16, height: 10, borderWidth: 2, borderBottomWidth: 0, borderColor: colors.ink2, borderTopLeftRadius: 8, borderTopRightRadius: 8 }} />
      <View style={{ width: 44, height: 64, borderWidth: 2, borderColor: colors.ink2, borderTopLeftRadius: 22, borderTopRightRadius: 22, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, alignItems: "center", justifyContent: "center" }}>
        <Animated.View style={{ width: 16, height: 24, borderRadius: 9, backgroundColor: flame, opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) }} />
      </View>
    </View>
  );
}

/**
 * The Mac's address typed in, behind a button: for a phone that can't find its Mac on its own, such as one away from home
 * that never learned the Mac's Tailscale address. `onAddress` resolves to why one was refused, or null.
 */
function AddressField({ onAddress }: { onAddress: (text: string) => Promise<string | null> }) {
  const colors = useColors();
  const body = useBody();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <PressScale accessibilityRole="button" accessibilityLabel="Enter the Mac's address" onPress={() => setOpen(true)} haptic="select" scaleTo={0.97} style={{ alignSelf: "stretch", minHeight: 50, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.isDark ? "#ffffff29" : colors.shapeStrong, backgroundColor: colors.isDark ? "#2c2c2e8c" : "transparent" }}>
        <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
          Enter the Mac's address
        </Txt>
      </PressScale>
    );
  const connect = async () => {
    setBusy(true);
    try {
      setProblem(await onAddress(text));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ alignSelf: "stretch", gap: 8 }}>
      <Txt variant="small" tone="ink2">
        Away from home, use the Mac's Tailscale address: the Tailscale app on the Mac shows it, and it starts with 100.
      </Txt>
      <TextInput
        accessibilityLabel="Your Mac's address"
        value={text}
        onChangeText={setText}
        placeholder="100.x.y.z"
        placeholderTextColor={colors.ink3}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        keyboardType="numbers-and-punctuation"
        // Done closes the keyboard (a one-line field does that on its own); Connect is the button under it.
        returnKeyType="done"
        style={{ backgroundColor: colors.card, borderRadius: radius.inner, padding: 12, color: colors.ink, fontSize: body.fontSize }}
      />
      {problem && (
        <Txt variant="small" tone="stop" accessibilityRole="alert">
          {problem}
        </Txt>
      )}
      <Button label="Connect" disabled={busy || !text.trim()} onPress={() => void connect()} />
    </View>
  );
}

/** The last-known list, loaded once: what the Mac listed last time, and when. */
function useLastKnown(): LastKnown | null {
  const [known, setKnown] = useState<LastKnown | null>(null);
  useEffect(() => {
    let live = true;
    void loadLastKnown().then((k) => {
      if (live) setKnown(k);
    });
    return () => {
      live = false;
    };
  }, []);
  return known;
}

/** What the Mac listed last time, greyed and not to be pressed, under "When it was last here": so "can't reach" still says what is waiting there. */
export function LastKnownList({ known }: { known: LastKnown | null }) {
  const colors = useColors();
  if (!known || known.chats.length === 0) return null;
  // Three, as the board has them: Unpair stays on the screen under them.
  const shown = known.chats.slice(0, 3);
  return (
    <View testID="last-known" accessible accessibilityLabel={`Last time your Mac was here, ${ageText(known.at, Date.now())}: ${shown.map((c) => c.title).join(", ")}. Read only.`} style={{ alignSelf: "stretch", marginTop: 26, gap: 8 }}>
      <Eyebrow color={colors.ink3} style={{ marginLeft: 4 }}>When it was last here</Eyebrow>
      <View style={{ borderRadius: 18, backgroundColor: colors.card, overflow: "hidden" }}>
        {shown.map((c, i) => (
          <View key={i}>
            {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, marginLeft: 14, backgroundColor: colors.isDark ? colors.shapeStrong : colors.rule }} />}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingHorizontal: 14 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.shapeStrong }} />
              <Txt variant="body" tone="ink2" numberOfLines={1} style={{ flex: 1, fontSize: 15, lineHeight: 20 }}>
                {c.title}
              </Txt>
              {!!c.project && (
                <Txt variant="small" tone="ink2" numberOfLines={1} style={{ maxWidth: 120, fontSize: 13, lineHeight: 18 }}>
                  {c.project}
                </Txt>
              )}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

/** One of the things to check, on a pill with a dot: the phone's Wi-Fi, Tailscale, the Mac being asleep. */
function CheckPill({ text }: { text: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: colors.isDark ? colors.raised : colors.wash }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ink3 }} />
      <Txt variant="small" style={{ fontSize: 14, lineHeight: 18, fontWeight: "600" }}>
        {text}
      </Txt>
    </View>
  );
}

/** Unpairing forgets the Mac on this phone, and only a new code from the Mac undoes it: it is asked first. */
export function askUnpair(onUnpair: () => void) {
  Alert.alert("Unpair this phone?", "This phone forgets your Mac, and what it kept of its chats. To use it again, pair it with a new code from your Mac.", [
    { text: "Cancel", style: "cancel" },
    { text: "Unpair", style: "destructive", onPress: onUnpair },
  ]);
}

/**
 * Not connected yet: connecting (a moment), or why not and what to check. Once a try has failed it stays on why, through
 * the tries that follow on their own, so the address being typed in isn't swept away by each one.
 */
export function OfflineScreen({ state, onRetry, onUnpair, onAddress }: { state: ConnectionState; onRetry: () => void; onUnpair: () => void; /** Dials an address typed in; resolves to why it was refused, or null. */ onAddress?: (text: string) => Promise<string | null> }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const connecting = state.kind === "connecting";
  const [lastReason, setLastReason] = useState<string | null>(state.kind === "offline" ? state.reason : null);
  if (state.kind === "offline" && state.reason !== lastReason) setLastReason(state.reason);
  const known = useLastKnown();
  return (
    <AboveKeyboard dismissOnTap style={{ backgroundColor: colors.paper, paddingTop: insets.top }}>
      {/* It scrolls when it is taller than the screen (a small phone, the larger text sizes, the keyboard up for the address), so
          Unpair at its end can always be reached; otherwise it sits in the middle. */}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, alignItems: connecting && lastReason === null ? "center" : undefined, justifyContent: connecting && lastReason === null ? "center" : undefined, paddingHorizontal: 16, paddingTop: connecting && lastReason === null ? 16 : Math.max(24, 120 - insets.top), paddingBottom: Math.max(30, insets.bottom) }}>
      {connecting && lastReason === null ? (
        <View accessibilityLabel="Connecting to your Mac" accessibilityRole="progressbar" accessible style={{ alignItems: "center", gap: 10 }}>
          <LitLantern />
          <Txt variant="heading">Connecting to your Mac</Txt>
          <Dots />
        </View>
      ) : (
        <>
          {/* Top-anchored as the board is (its lantern 120 from the top), and Unpair at the foot, 30 from the bottom. */}
          <View style={{ alignItems: "center", gap: 14 }}>
            <DarkLantern />
            <Txt variant="title" style={{ textAlign: "center", fontSize: 28, lineHeight: 33, fontWeight: "700" }} accessibilityRole="header">
              Can't reach your Mac
            </Txt>
            {known && (
              <Txt variant="body" tone="ink2" style={{ textAlign: "center", fontSize: 15, lineHeight: 20 }}>
                {`${known.mac ?? "Your Mac"} · last seen `}
                {ageText(known.at, Date.now()).endsWith(" ago") ? (
                  <>
                    <Num size={15} color={colors.ink}>{ageText(known.at, Date.now()).slice(0, -4)}</Num>
                    {" ago"}
                  </>
                ) : (
                  ageText(known.at, Date.now())
                )}
              </Txt>
            )}
            <View accessibilityLabel="Things to check: Wi-Fi, Tailscale, whether the Mac is asleep" accessible style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginTop: 4 }}>
              <CheckPill text="Wi-Fi" />
              <CheckPill text="Tailscale" />
              <CheckPill text="Mac asleep?" />
            </View>
          </View>
          <Txt variant="small" tone="ink2" style={{ textAlign: "center", marginTop: 10, fontSize: 13, lineHeight: 18 }}>
            {lastReason ?? "It may be asleep or offline. Away from home, check that Tailscale is on here and on the Mac, and that Remote control is on in Lantern."}
          </Txt>
          <View style={{ marginTop: 18, gap: 10 }}>
            <PressScale accessibilityRole="button" accessibilityLabel="Try again" onPress={onRetry} haptic="select" scaleTo={0.97} style={{ alignSelf: "stretch", minHeight: 52, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.hi, borderWidth: 1, borderColor: "#ffffff59", shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 28, shadowOffset: { width: 0, height: 8 } }}>
              <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600", color: "#1a1712" }}>
                Try again
              </Txt>
            </PressScale>
            {onAddress && <AddressField onAddress={onAddress} />}
            <Txt variant="small" tone="ink3" accessibilityLiveRegion="polite" style={{ textAlign: "center", fontSize: 13, lineHeight: 18 }}>
              {connecting ? "Trying again…" : state.kind === "offline" && state.retryInMs !== null ? <>{"Trying on its own every "}<Num size={13} color={colors.ink3}>{`${Math.max(1, Math.round(state.retryInMs / 1000))} s`}</Num></> : ""}
            </Txt>
          </View>
          <LastKnownList known={known} />
          {/* Takes the room left over, so Unpair sits at the foot, and keeps 24 when the page is long. */}
          <View style={{ flexGrow: 1, minHeight: 24 }} />
          <PressScale accessibilityRole="button" accessibilityLabel="Unpair this phone" onPress={() => askUnpair(onUnpair)} haptic="select" scaleTo={0.97} style={{ alignSelf: "center", minHeight: 40, justifyContent: "center", paddingHorizontal: 12 }}>
            <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.stop }}>
              Unpair this phone
            </Txt>
          </PressScale>
        </>
      )}
      </ScrollView>
    </AboveKeyboard>
  );
}

/** How long a lost connection goes unremarked: waking the phone reconnects in a moment, and a pill for that would only flash. */
export const PILL_DELAY_MS = 700;

/**
 * The Mac not being there while there are chats to look at: a small pill at the top with a blinking dot, over whatever is
 * showing, instead of a screen of its own. It lets touches through to what is under it.
 */
export function ReconnectPill({ state }: { state: ConnectionState }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const regular = useRegular();
  const blink = useRef(new Animated.Value(1)).current;
  const [due, setDue] = useState(false);
  const waiting = state.kind === "connecting" || state.kind === "offline";
  useEffect(() => {
    if (!waiting) return setDue(false);
    const t = setTimeout(() => setDue(true), PILL_DELAY_MS);
    return () => clearTimeout(t);
  }, [waiting]);
  useEffect(() => {
    if (!due || skips()) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(blink, { toValue: 0.25, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(blink, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [due, blink]);
  if (!waiting || !due) return null;
  // A run that gave up for good (the Mac is too new or too old for this phone) says why; the rest are still trying.
  const text = state.kind === "offline" && state.retryInMs === null ? state.reason : "Reconnecting to your Mac…";
  return (
    // Under the screens' top bars (Home's, a chat's back button and title), not over them: it can't be touched, and what it
    // covered could be touched without being seen.
    <View pointerEvents="none" style={{ position: "absolute", top: insets.top + TOP_BAR_GAP + TOP_BAR_HEIGHT + 8, left: 0, right: 0, alignItems: "center" }}>
      <FadeSlideIn from={-8} ms={200}>
        <View accessibilityRole="alert" accessibilityLabel={text} accessible style={{ flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 320, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.rule, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 }}>
          <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: regular ? EMBER : colors.hi, opacity: blink }} />
          <Txt variant="small" tone="ink2" numberOfLines={2}>
            {text}
          </Txt>
        </View>
      </FadeSlideIn>
    </View>
  );
}

/** The lock's switch, as a row of "This phone": Face ID (or the phone's passcode) before Lantern shows anything. It asks first, to turn it on or off. */
function LockRow() {
  const colors = useColors();
  const lock = useAppLock();
  const { enabled, available, authenticating, method, problem } = useLockState();
  return (
    <View>
      <SettingsRow
        title={`${method} lock`}
        detail={available || enabled ? null : "Set a passcode on this phone to use this."}
        right={<Switch accessibilityLabel={`Lock with ${method}`} value={enabled} disabled={authenticating || (!available && !enabled)} onValueChange={(on) => void (on ? lock.enable() : lock.disable())} trackColor={{ true: colors.go, false: colors.rule }} />}
      />
      {problem && (
        <Txt variant="small" tone="stop" accessibilityRole="alert" style={{ paddingHorizontal: 12, paddingBottom: 10 }}>
          {problem}
        </Txt>
      )}
    </View>
  );
}

/** The colours this phone is drawn in, as a row of "This phone" with its list in a menu over it: the change is seen at once, behind the sheet. */
function ThemeRow() {
  const theme = useThemeChoice();
  const choices = THEME_CHOICES.map((t) => ({ value: t.id, label: t.label }));
  const pick = (id: string) => {
    const next = id as ThemeChoice;
    setThemeChoice(next);
    void saveTheme(next);
  };
  return <MenuRow title="Theme" value={THEME_CHOICES.find((t) => t.id === theme)?.label ?? ""} choices={choices} selected={theme} onPick={pick} />;
}

const BADGES: { value: WorkBadge; label: string; hint: string }[] = [
  { value: "opened", label: "Until opened", hint: "Counts the steps that came since you last looked at Work." },
  { value: "always", label: "Always", hint: "Counts every step waiting, looked at or not." },
  { value: "never", label: "Never", hint: "No number on the Work tab." },
];

const LAYOUTS: { value: QuestionLayout; label: string; hint: string }[] = [
  { value: "tiles", label: "Tiles", hint: "Answers two across. Questions with more than four answers, or long ones, always show as rows." },
  { value: "rows", label: "Rows", hint: "One answer under another." },
];

/** How Claude's answers to pick from are drawn, on this phone: a row that opens its sheet (a picture of each way). */
function QuestionsRow({ onPress }: { onPress: () => void }) {
  const layout = useQuestionLayout();
  const chosen = LAYOUTS.find((o) => o.value === layout) ?? LAYOUTS[0];
  return <SettingsRow title="Questions" value={chosen.label} chevron={false} onPress={onPress} accessibilityHint="Picks how Claude's answers to choose from are drawn." />;
}

/** What the Work tab's number counts, on this phone. */
function WorkBadgeRow() {
  const { mode } = useWorkBadge();
  const chosen = BADGES.find((b) => b.value === mode) ?? BADGES[0];
  return <MenuRow title="Work badge" value={chosen.label} choices={BADGES} selected={mode} onPick={(v) => setWorkBadge(v as WorkBadge)} />;
}

/** What turns speech into text on this phone, as a row of "This phone" that opens its sheet. */
function VoiceRow({ onPress }: { onPress: () => void }) {
  const [engine, setEngine] = useState<VoiceEngine | null>(null);
  useEffect(() => {
    let live = true;
    void loadVoiceEngine().then((e) => live && setEngine(e));
    return () => {
      live = false;
    };
  }, []);
  return <SettingsRow title="Voice typing" value={engine === null ? null : engine === "server" ? "Apple's service" : "On the phone"} chevron={false} onPress={onPress} accessibilityHint="Picks what turns your words into text in the message box." />;
}

/** A word on a pill under the Mac's name (Connected, how, which Lantern), as the Settings board has them. */
function Badge({ text, tone = "quiet" }: { text: string; tone?: "go" | "quiet" }) {
  const colors = useColors();
  return (
    <View style={{ height: 24, paddingHorizontal: 9, justifyContent: "center", borderRadius: 999, backgroundColor: tone === "go" ? (colors.isDark ? "#0f3a1a" : `${colors.go}24`) : colors.isDark ? "#7676803d" : colors.wash }}>
      <Txt variant="small" style={{ fontSize: 13, lineHeight: 16, fontWeight: "600", color: tone === "go" ? colors.go : colors.ink2 }}>
        {text}
      </Txt>
    </View>
  );
}

/** One of "On your Mac"'s tiles: a big number (or its mark) at the top, its name at the foot. */
function MacTile({ big, bigTone, mark, label, hint, onPress }: { big?: string | null; bigTone?: string; mark: ReactNode; label: string; hint: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={big ? `${label}, ${big} free` : label} accessibilityHint={hint} onPress={onPress} haptic="select" scaleTo={0.97} style={[{ flex: 1, height: 88, padding: 12, justifyContent: "space-between", borderRadius: 20, backgroundColor: colors.isDark ? colors.raised : colors.paper }, depth(colors.isDark)]}>
      {big ? (
        <Num size={22} color={bigTone ?? colors.ink}>
          {big}
        </Num>
      ) : (
        mark
      )}
      <Txt variant="small" tone="ink2" numberOfLines={2} style={{ fontSize: 13, lineHeight: 16 }}>
        {big ? `free · ${label}` : label}
      </Txt>
    </PressScale>
  );
}

/** Marks for the tiles with no number: a to-do list, a disk, a pairing code. */
function TileMark({ kind }: { kind: "todos" | "storage" | "pair" }) {
  const colors = useColors();
  const c = colors.ink;
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" accessibilityElementsHidden>
      {kind === "pair" && <Path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM19 19h2v2h-2z" fill="none" stroke={c} strokeWidth={2} strokeLinejoin="round" />}
      {kind === "todos" && <Path d="M4 6l2 2 3-3M4 13l2 2 3-3M12 7h8M12 14h8M12 20h8M5 20h1" fill="none" stroke={c} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
      {kind === "storage" && <Path d="M4 7c0-2 16-2 16 0v10c0 2-16 2-16 0zM4 7c0 2 16 2 16 0M4 12c0 2 16 2 16 0" fill="none" stroke={c} strokeWidth={2} strokeLinejoin="round" />}
    </Svg>
  );
}

/** Bytes as the boards say them: "24 GB". */
const gb = (bytes: number) => `${bytes >= 10e9 ? Math.round(bytes / 1e9) : (bytes / 1e9).toFixed(1)} GB`;

/** One of the two tiles at the foot (What's new, Support): a word in bold, a line under it. */
function FootTile({ title, line, lineColor, label, onPress }: { title: string; line: string; lineColor?: string; label: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} haptic="select" scaleTo={0.97} style={[{ flex: 1, height: 64, padding: 12, justifyContent: "space-between", borderRadius: 20, backgroundColor: colors.isDark ? colors.raised : colors.paper }, depth(colors.isDark)]}>
      <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
        {title}
      </Txt>
      <Txt variant="small" style={{ fontSize: 13, lineHeight: 16, color: lineColor ?? colors.ink2 }}>
        {line}
      </Txt>
    </PressScale>
  );
}

/**
 * The Mac, as a sheet, which is the app's settings, as the Settings board draws it: the Mac's name with a green dot and Close, how it
 * is connected; "On your Mac" as tiles (to-dos, its free room, pairing another device); this phone's own settings; What's new and
 * Support as two tiles; and Unpair, in coral, at the foot.
 */
export function MacSheet({ state, onClose, onUnpair, onVoice, onQuestions, onSupport, onPairDevice, onStorage, onTodos, onWhatsNew }: { state: ConnectionState; onClose: () => void; onUnpair: () => void; /** Kept for callers that pass it: usage opens from Chats now. */ onUsage?: () => void; /** Opens this phone's voice typing settings. */ onVoice?: () => void; /** Opens how questions' answers are drawn. */ onQuestions?: () => void; /** Opens the optional tips. */ onSupport?: () => void; /** Shows a pairing code for another device (Face ID first). Offered only to a Mac that lists "pair". */ onPairDevice?: () => void; /** Opens the Mac's storage (its disk, and what is safe to clear). Offered only to a Mac that lists "storage". */ onStorage?: () => void; /** Opens your to-do lists (kept on the Mac). Offered only to a Mac that lists "todos". */ onTodos?: () => void; /** Opens what changed in this build; given only when there is something to say. */ onWhatsNew?: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const regular = useRegular();
  // The controller, when there is one (a sheet drawn on its own has none, and no free room to show).
  const sync = useContext(ControllerContext)?.sync ?? null;
  const connected = state.kind === "connected";
  const canPair = connected && state.welcome.features?.includes("pair") === true && !!onPairDevice;
  const canStorage = connected && state.welcome.features?.includes("storage") === true && !!onStorage;
  const canTodos = connected && state.welcome.features?.includes("todos") === true && !!onTodos;
  const canWork = connected && state.welcome.features?.includes("work") === true;
  // The Mac's free room, for its tile: what the Mac kept from its last look (nothing is scanned for this).
  const [free, setFree] = useState<number | null>(null);
  useEffect(() => {
    if (!canStorage || !sync) return;
    let live = true;
    sync.storage().then(
      (s) => {
        if (live) setFree(s.free_bytes ?? null);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [canStorage, sync]);
  const how = connected ? (isTailnetHost(state.host) ? "Tailscale" : "Wi-Fi") : null;
  // What a button opens comes once this sheet is away: iOS shows no sheet while another is still going.
  const next = useRef<(() => void) | null>(null);
  return (
    <Sheet
      size="large"
      onClose={() => {
        onClose();
        next.current?.();
      }}
    >
      {(close, scroll) => {
        const then = (open?: () => void) => () => {
          next.current = open ?? null;
          close();
        };
        return (
          <View style={{ flex: 1 }}>
            {/* Large, as the board's sheet is, so Unpair can sit at the foot; it still scrolls when the text sizes outgrow it. */}
            <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.lg, paddingTop: 10, paddingBottom: insets.bottom + space.lg, gap: 14 }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8, paddingHorizontal: 4 }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View accessibilityElementsHidden style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: connected ? colors.go : colors.ink3, shadowColor: colors.go, shadowOpacity: connected ? 1 : 0, shadowRadius: 10, shadowOffset: { width: 0, height: 0 } }} />
                    <Txt variant="title" accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ flex: 1, fontSize: 28, lineHeight: 33, fontWeight: "700" }}>
                      {connected ? state.welcome.mac_name : "Your Mac"}
                    </Txt>
                  </View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <Badge text={connected ? "Connected" : state.kind === "offline" ? "Not connected" : state.kind === "connecting" ? "Connecting…" : "Not paired"} tone={connected ? "go" : "quiet"} />
                    {how && <Badge text={how} />}
                    {connected && <Badge text={state.welcome.app_version} />}
                  </View>
                </View>
                <SheetPill label="Close" onPress={close} />
              </View>
              {(canTodos || canStorage || canPair) && (
                <>
                  <Eyebrow style={{ marginLeft: 4 }}>On your Mac</Eyebrow>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    {canTodos && <MacTile mark={<TileMark kind="todos" />} label="To-dos" hint="Shows the to-do list of each project on your Mac." onPress={then(onTodos)} />}
                    {canStorage && <MacTile big={free === null ? null : gb(free)} bigTone={free !== null && free < 30e9 ? colors.stop : colors.ink} mark={<TileMark kind="storage" />} label="Storage" hint="Shows how much room your Mac has, and what is safe to clear." onPress={then(onStorage)} />}
                    {canPair && <MacTile mark={<TileMark kind="pair" />} label="Pair a device" hint="Shows a code for your iPad or another phone to scan. Asks for Face ID first." onPress={then(onPairDevice)} />}
                  </View>
                </>
              )}
              <SettingsSection label="This phone" plain>
                <ThemeRow />
                <LockRow />
                {onVoice && <VoiceRow onPress={then(onVoice)} />}
                {onQuestions && <QuestionsRow onPress={then(onQuestions)} />}
                {canWork && <WorkBadgeRow />}
              </SettingsSection>
              {(onWhatsNew || onSupport) && (
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {onWhatsNew && <FootTile title="What's new" line={releaseNotes.build > 0 ? `Build ${releaseNotes.build}` : "This build"} label="What's new" onPress={then(onWhatsNew)} />}
                  {onSupport && <FootTile title="Support" line={regular ? "🔥 Ember" : "Tips, if you like it"} lineColor={regular ? colors.hi : undefined} label="Support development" onPress={then(onSupport)} />}
                </View>
              )}
              <PressScale accessibilityRole="button" accessibilityLabel="Unpair this phone" accessibilityHint="Forgets this Mac on this phone. To stop it for good, also remove this phone in Lantern's Settings, under Remote control." onPress={() => askUnpair(then(onUnpair))} haptic="select" scaleTo={0.97} style={{ alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 12, marginTop: "auto" }}>
                <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600", color: colors.stop }}>
                  Unpair this phone
                </Txt>
              </PressScale>
            </ScrollView>
          </View>
        );
      }}
    </Sheet>
  );
}
