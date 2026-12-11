import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Animated, PanResponder, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useController, useSyncState } from "../shell/hooks";
import { Button, Eyebrow, Num, Txt } from "../ui/components";
import { AboveKeyboard, useKeyboardUp } from "../ui/keyboard";
import { buzz, FadeSlideIn, PressScale, settleDrawer, useRising } from "../ui/motion";
import { Dots } from "../ui/skeleton";
import { radius, useBody, useColors } from "../ui/theme";
import { diffPreviewOf } from "../view/diffPreview";
import { approvalOf, fieldsOf, promptView, type PromptView } from "../view/prompts";
import { QuestionAsk } from "../ui/QuestionAsk";
import { ago } from "../view/home";
import { DiffPreviewCard } from "./DiffPreviewCard";
import type { Waiting } from "../protocol/generated/Waiting";

export interface DecideProps {
  slot: string;
  requestId: string;
  onClose: () => void;
}

/** How long "Answered on your Mac" (what someone else did) stays before the screen closes by itself: it is news, so it is read. */
export const CLOSE_AFTER_MS = 1500;

/** How long what this phone just did ("Answer sent", "Denied") stays: it is what was just pressed, so there is little to read. */
export const DONE_CLOSE_MS = 800;

/** An approval, swiped, closes sooner: the bar closing in to a check says it, and there is nothing to read. */
export const APPROVED_CLOSE_MS = 1000;

/** `elsewhere`: it left the Mac's list without this screen's answer coming back (`ours`: this phone had sent one, and it went through even though the reply didn't). */
type Outcome = { kind: "none" } | { kind: "sending" } | { kind: "done"; allowed: boolean; /** Approved with a swipe (not a question's answers): it closes sooner, in green. */ swiped: boolean } | { kind: "elsewhere"; ours: boolean } | { kind: "failed"; why: string };

export { answersFrom, LEAVE_MS, PICK_BEAT_MS } from "../ui/QuestionAsk";

/** What the box with a prompt's detail is called, by the prompt's tag. */
const DETAIL_LABEL: Record<string, string> = { "Run a command": "Command", "Write a file": "File", "Change a file": "File", "Read a file": "File", "Open a web page": "Address", "Search the web": "Search" };

/** The box with what runs, as the board draws it: black, rounded, the command in mono (or Claude's words, for an approval). */
function Well({ label, children }: { label: string; children: ReactNode }) {
  const colors = useColors();
  return (
    <View accessibilityLabel={label} style={{ backgroundColor: colors.isDark ? "#000000" : colors.paper, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, gap: 10 }}>
      {children}
    </View>
  );
}

/** One fact about it (Tool, Folder, Waiting) as a row of the board's raised card: the name quiet at the left, the value at the right. */
function Fact({ name, value, first, strong = false }: { name: string; value: string; first: boolean; strong?: boolean }) {
  const colors = useColors();
  return (
    <View accessible accessibilityLabel={`${name}: ${value}`}>
      {!first && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: 16 }} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16, paddingVertical: 12, paddingHorizontal: 16 }}>
        <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, color: "#9a9aa1" }}>
          {name}
        </Txt>
        {strong ? (
          <Num size={15} numberOfLines={2} style={{ flex: 1, textAlign: "right" }}>
            {value}
          </Num>
        ) : (
          <Txt variant="body" numberOfLines={2} style={{ flex: 1, textAlign: "right", fontSize: 15, lineHeight: 20 }}>
            {value}
          </Txt>
        )}
      </View>
    </View>
  );
}

/** How far down the card is dragged before the dimming around it has faded to its least. */
const FADE_BY_PULL = 400;

/**
 * What a decision sits in, as the Approve board draws it: the chat left dimmed above (a tap there puts it away, and it keeps
 * waiting), and a sheet from the bottom with its grabber, as tall as what is in it.
 *
 * Risen by the stack (`useRising`), only the card moves: the dimming stays over the chat and fades as the card comes and goes,
 * and lightens as the card is dragged down or aside, as iOS's own sheets do. It never slides down the screen with the card.
 */
function Frame({ onClose, pull, children }: { onClose: () => void; pull: { panHandlers: object; pulled: Animated.Value }; children: ReactNode }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardUp();
  const { width, height } = useWindowDimensions();
  const rising = useRising();
  const byPull = pull.pulled.interpolate({ inputRange: [0, FADE_BY_PULL], outputRange: [1, 0.35], extrapolate: "clamp" });
  const byAway = rising ? rising.away.interpolate({ inputRange: [0, width], outputRange: [1, 0], extrapolate: "clamp" }) : 1;
  const dim = rising ? Animated.multiply(Animated.multiply(rising.shown, byPull), byAway) : byPull;
  const moved = rising ? Animated.add(rising.shown.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }), pull.pulled) : pull.pulled;
  return (
    <View style={{ flex: 1 }}>
      <Animated.View testID="decide-dim" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: "#00000099", opacity: dim }]} />
      <AboveKeyboard style={{ flex: 1 }}>
      <StatusBar style={colors.isDark ? "light" : "dark"} />
      <PressScale accessibilityRole="button" accessibilityLabel="Minimize" accessibilityHint="Back to the chat. The decision keeps waiting." onPress={onClose} scaleTo={1} style={{ flex: 1, minHeight: insets.top + 40 }}>
        <View />
      </PressScale>
      <Animated.View testID="decide-sheet" style={{ maxHeight: "92%", backgroundColor: colors.card, borderRadius: 40, marginHorizontal: 8, marginBottom: 8, paddingBottom: keyboard ? 12 : Math.max(insets.bottom, 20), transform: [{ translateY: moved }, { translateX: rising ? rising.away : 0 }] }}>
        <View testID="decide-top" {...pull.panHandlers} style={{ height: 30, alignItems: "center", paddingTop: 10 }}>
          <View accessibilityElementsHidden style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: colors.shapeStrong }} />
        </View>
        {children}
      </Animated.View>
      </AboveKeyboard>
    </View>
  );
}

/** The decision on its own, full screen: what is asked, where it runs, and a swipe to allow or a tap to deny. */
/** How long a decision opened before the phone knows what waits gives the Mac to say, before it is taken as gone. */
const LOAD_WAIT_MS = 8000;
/** How far its top is dragged down before it is put away when let go. */
const PULL_AWAY = 120;
/** The sheet's side margins, as the board's. */
const SIDE = 20;

export function DecideScreen({ slot, requestId, onClose }: DecideProps) {
  const colors = useColors();
  const body = useBody();
  const controller = useController();
  const { waiting, waitingLoaded, chats } = useSyncState();
  const [outcome, setOutcome] = useState<Outcome>({ kind: "none" });
  const [note, setNote] = useState("");
  // "Deny and tell Claude why" was tapped: the field for why is open, and Deny sends it.
  const [telling, setTelling] = useState(false);
  const noteRef = useRef<ComponentRef<typeof TextInput>>(null);
  // Answering already: a pick that moves on, and Send pressed meanwhile, send once.
  const answering = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  // What was asked is kept as it was first seen: once answered it leaves the list, and the screen still says what it was.
  const live = waiting.find((w) => w.request_id === requestId);
  const kept = useRef<Waiting | undefined>(live);
  if (live) kept.current = live;
  const asked = kept.current;
  const chat = chats.find((c) => c.slot === slot);

  // Once the Mac no longer lists it, it is answered, whatever this screen last heard: an answer that went through but whose
  // reply was lost (a poor connection) lands in "failed" or stays "sending", and would otherwise keep a swipe up for ever.
  const gone = !live && !!asked;
  useEffect(() => {
    if (!gone) return;
    setOutcome((o) => (o.kind === "done" || o.kind === "elsewhere" ? o : { kind: "elsewhere", ours: o.kind !== "none" }));
  }, [gone, outcome.kind]);
  useEffect(() => {
    if (outcome.kind !== "elsewhere" && outcome.kind !== "done") return;
    const t = setTimeout(onClose, outcome.kind === "done" ? (outcome.swiped ? APPROVED_CLOSE_MS : DONE_CLOSE_MS) : CLOSE_AFTER_MS);
    return () => clearTimeout(t);
  }, [outcome, onClose]);

  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (waitingLoaded) return;
    const t = setTimeout(() => setGaveUp(true), LOAD_WAIT_MS);
    return () => clearTimeout(t);
  }, [waitingLoaded]);
  // Dragged down by its top it follows the finger, and past a little way (or flicked) it is put away; short of that it goes back.
  const pulled = useRef(new Animated.Value(0)).current;
  const close = useRef(onClose);
  close.current = onClose;
  const pullDown = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_, g) => pulled.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => {
        if (g.dy > PULL_AWAY || g.vy > 0.8) close.current();
        else settleDrawer(pulled, 0, g.vy * 1000);
      },
      onPanResponderTerminate: () => settleDrawer(pulled, 0),
    }),
  ).current;

  const pull = { panHandlers: pullDown.panHandlers, pulled };

  // Opened from a notification as the app starts, what waits isn't known yet: that isn't "answered already". The Mac gets a few
  // seconds to say; then it is taken as gone (which has its Close), and it can be closed meanwhile.
  if (!asked && !waitingLoaded && !gaveUp) {
    return (
      <Frame onClose={onClose} pull={pull}>
        <View accessibilityLabel="Loading the decision" style={{ paddingHorizontal: SIDE, paddingTop: 8, gap: 16 }}>
          <Dots color={colors.ink2} />
          <Button label="Close" kind="ghost" onPress={onClose} />
        </View>
      </Frame>
    );
  }
  if (!asked) {
    return (
      <Frame onClose={onClose} pull={pull}>
        <View style={{ paddingHorizontal: SIDE, paddingTop: 8, gap: 12 }}>
          <Txt variant="heading" accessibilityRole="header">
            This was answered already
          </Txt>
          <Txt variant="body" tone="ink2">
            It isn't waiting on you any more.
          </Txt>
          <Button label="Close" kind="ghost" onPress={onClose} />
        </View>
      </Frame>
    );
  }

  const approval = approvalOf(asked.tool_name, asked.input);
  const plan = asked.tool_name === "ExitPlanMode";
  const base: PromptView = promptView(asked.tool_name, asked.input);
  // A question's own words are shown once, above its options; the title only says that Claude asks.
  const view: PromptView = base.kind === "question" ? { ...base, title: base.questions.length > 1 ? "Claude has questions" : "Claude has a question" } : base;
  // A tool with no words of its own (an MCP tool) shows everything it was given, field by field, rather than its first line.
  const fields = view.kind === "allow" && view.tag === "Use a tool" ? fieldsOf(asked.input) : [];
  const project = chat?.project ?? null;
  const waited = ago(asked.at, Date.now());
  // A file change is shown as the diff it would make, read from the prompt's own input, so what is approved is what is seen.
  const preview = view.kind === "allow" && !approval ? diffPreviewOf(asked.tool_name, asked.input) : null;
  const busy = outcome.kind === "sending";
  const tool = asked.tool_name.startsWith("mcp__") ? asked.tool_name.split("__").slice(1).join(" ") : asked.tool_name;
  const open = outcome.kind === "none" || outcome.kind === "sending" || outcome.kind === "failed";

  const answer = async (allow: boolean, withAnswers: Record<string, string> | null = null) => {
    if (answering.current) return;
    answering.current = true;
    setOutcome({ kind: "sending" });
    try {
      // A note goes with a denial (why), and with an approval either way, as on the Mac's card.
      const said = note.trim() && (approval || !allow) ? note.trim() : null;
      await controller.sync.answer(slot, requestId, allow, withAnswers, said);
      // A reply that comes late, after the Mac stopped listing it, doesn't undo that.
      setOutcome((o) => (o.kind === "elsewhere" ? o : { kind: "done", allowed: allow, swiped: allow && !withAnswers }));
      buzz(allow ? "success" : "warning");
    } catch (e) {
      answering.current = false;
      buzz("warning");
      setOutcome((o) => (o.kind === "elsewhere" ? o : { kind: "failed", why: (e as Error).message }));
    }
  };

  const noteField = (
    <TextInput
      ref={noteRef}
      accessibilityLabel={approval ? "A note for Claude" : "Why, for Claude"}
      value={note}
      onChangeText={setNote}
      editable={!busy}
      multiline
      placeholder={approval ? "Add a note for Claude (optional)" : "Tell Claude why"}
      placeholderTextColor={colors.ink3}
      style={{ borderRadius: 18, borderWidth: 1.5, borderColor: note.trim() ? colors.hi : "transparent", backgroundColor: colors.isDark ? colors.raised : colors.paper, color: colors.ink, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48, maxHeight: 120, fontSize: body.fontSize }}
    />
  );

  return (
    <Frame onClose={onClose} pull={pull}>
      <ScrollView ref={scroll} testID="decide-scroll" style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: SIDE, paddingTop: 8, paddingBottom: 8, gap: 18 }}>
        {view.kind === "question" ? (
          // The questions, one at a time, as the Question board asks them.
          <QuestionAsk
            tone="paper"
            questions={view.questions}
            busy={busy || outcome.kind === "done" || outcome.kind === "elsewhere"}
            onSend={(all) => void answer(true, all)}
            onSkip={() => void answer(false)}
            onStepped={() => scroll.current?.scrollTo({ y: 0, animated: false })}
          />
        ) : (
          <>
            {/* What it is, as the board heads it: that it needs your OK, what it does, and the chat and project it is in. */}
            <FadeSlideIn from={10} delay={60} style={{ gap: 6 }}>
              <Eyebrow color={colors.hi}>{plan ? "A plan to approve" : "Needs your OK"}</Eyebrow>
              <Txt variant="heading" accessibilityRole="header" style={{ fontSize: 22, lineHeight: 28, fontWeight: "700" }}>
                {view.title}
              </Txt>
              <Txt testID="decide-where" variant="body" tone="ink2" numberOfLines={2} style={{ fontSize: 15, lineHeight: 20, color: "#9a9aa1" }}>
                {[chat?.title ?? asked.chat_title ?? "A chat on your Mac", project].filter(Boolean).join(" · ")}
              </Txt>
            </FadeSlideIn>
            {fields.length === 0 && (view.detail || approval) && (
              <FadeSlideIn from={12} delay={120}>
                <Well label={approval ? "What Claude says" : plan ? "The plan" : DETAIL_LABEL[view.tag] ?? "Details"}>
                  {view.detail ? (
                    <Txt variant={approval || plan ? "body" : "mono"} selectable style={approval || plan ? undefined : { fontSize: 14, lineHeight: 21 }}>
                      {view.detail}
                    </Txt>
                  ) : (
                    <Txt variant="body" tone="ink2">
                      Claude gave no details. Ask in the chat if you need to know more first.
                    </Txt>
                  )}
                </Well>
              </FadeSlideIn>
            )}
            {fields.length > 0 && (
              <FadeSlideIn from={12} delay={120}>
                <Well label="What it is given">
                  {fields.map((f) => (
                    <View key={f.label} style={{ gap: 2 }}>
                      <Txt variant="tiny" tone="ink2" style={{ fontWeight: "700" }}>
                        {f.label}
                      </Txt>
                      <Txt variant="mono" selectable>
                        {f.value}
                      </Txt>
                    </View>
                  ))}
                </Well>
              </FadeSlideIn>
            )}
            {preview && (
              <FadeSlideIn from={12} delay={150}>
                <DiffPreviewCard preview={preview} file={null} />
              </FadeSlideIn>
            )}
            <FadeSlideIn from={12} delay={180}>
              <View testID="decide-facts" style={{ backgroundColor: colors.isDark ? colors.raised : colors.paper, borderRadius: 18, overflow: "hidden" }}>
                {[
                  { name: "Tool", value: approval ? "Approval" : tool },
                  ...(project ? [{ name: "Folder", value: project }] : []),
                  { name: "Waiting", value: waited === "now" ? "just now" : waited, strong: true },
                ].map((f, i) => (
                  <Fact key={f.name} name={f.name} value={f.value} strong={f.strong} first={i === 0} />
                ))}
              </View>
            </FadeSlideIn>
            {open && (approval || telling) && <FadeSlideIn from={8}>{noteField}</FadeSlideIn>}
          </>
        )}
      </ScrollView>

      <View testID="decide-buttons" style={{ paddingHorizontal: SIDE, paddingTop: 12, gap: 18 }}>
        {outcome.kind === "failed" && (
          <Txt variant="small" tone="stop" accessibilityRole="alert" style={{ fontSize: 15, lineHeight: 20 }}>
            {outcome.why}
          </Txt>
        )}
        {outcome.kind === "elsewhere" && (
          <Txt variant="small" tone="ink2" accessibilityRole="alert" style={{ fontSize: 15, lineHeight: 20 }}>
            {outcome.ours ? "It isn't waiting any more." : "Answered on your Mac."}
          </Txt>
        )}
        {outcome.kind === "done" && (
          <FadeSlideIn from={6}>
            <Txt variant="small" tone={outcome.allowed ? "go" : "ink2"} accessibilityRole="alert" style={{ fontSize: 15, lineHeight: 20, textAlign: "center" }}>
              {outcome.allowed ? (view.kind === "question" ? "Answer sent." : approval ? "Approved." : "Allowed.") : view.kind === "question" ? "Skipped." : "Denied."}
            </Txt>
          </FadeSlideIn>
        )}
        {view.kind === "question" ? (
          !open && <Button label="Done" kind="ghost" onPress={onClose} />
        ) : open ? (
          <>
            {/* As the board has them: Deny and Allow side by side, Allow in saffron. */}
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Choice label={approval ? "Don't approve" : telling && note.trim() ? "Deny and tell" : "Deny"} disabled={busy} onPress={() => void answer(false)} />
              <Choice label={approval ? "Approve" : "Allow"} strong disabled={busy} onPress={() => void answer(true)} />
            </View>
            {!approval && !telling && (
              <PressScale
                accessibilityRole="button"
                accessibilityLabel="Deny and tell Claude why"
                disabled={busy}
                onPress={() => {
                  setTelling(true);
                  setTimeout(() => noteRef.current?.focus(), 50);
                }}
                haptic="select"
                scaleTo={0.97}
                style={{ alignSelf: "center", minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
              >
                <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, color: colors.hi, textDecorationLine: "underline" }}>
                  Deny and tell Claude why
                </Txt>
              </PressScale>
            )}
          </>
        ) : (
          <Button label="Done" kind="ghost" onPress={onClose} />
        )}
      </View>
    </Frame>
  );
}

/**
 * Deny or Allow, as the board draws them: a pill as wide as half the sheet, Allow in saffron with a light rim. `chosen`: it is the
 * one pressed, kept at full strength (and the other dims) while the answer goes, so what was chosen stays in view.
 */
export function Choice({ label, strong = false, disabled, chosen = false, onPress }: { label: string; strong?: boolean; disabled: boolean; chosen?: boolean; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected: chosen }} disabled={disabled} opacity={chosen ? 1 : disabled ? 0.4 : 1} onPress={onPress} haptic="select" scaleTo={0.96} style={{ flex: 1, minHeight: 52, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, backgroundColor: strong ? colors.hi : colors.isDark ? "#7676803d" : colors.wash, borderWidth: strong ? 1 : 0, borderColor: "#ffffff59", ...(strong ? { shadowColor: "#000000", shadowOpacity: 0.5, shadowRadius: 14, shadowOffset: { width: 0, height: 8 } } : null) }}>
      <Txt variant="body" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 17, lineHeight: 22, fontWeight: "600", color: strong ? "#1a1712" : colors.ink }}>
        {label}
      </Txt>
    </PressScale>
  );
}
