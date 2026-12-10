import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Animated, PanResponder, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { GlassView } from "expo-glass-effect";
import { useGlass } from "../ui/Glass";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useController, useSyncState } from "../shell/hooks";
import { Button, Txt } from "../ui/components";
import { AboveKeyboard, useKeyboardUp } from "../ui/keyboard";
import { buzz, FadeSlideIn, PressScale } from "../ui/motion";
import { Chevron } from "../ui/Chevron";
import { SwipeToAllow } from "../ui/SwipeToAllow";
import { Dots } from "../ui/skeleton";
import { control, radius, space, useBody, useColors } from "../ui/theme";
import { diffPreviewOf } from "../view/diffPreview";
import { approvalOf, fieldsOf, promptView, type PromptView } from "../view/prompts";
import { QuestionAsk } from "../ui/QuestionAsk";
import { ago, projectColorOf, projectTint } from "../view/home";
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

/** One part of the decision, under a small label, on a raised panel. */
function Section({ label, children }: { label: string; children: ReactNode }) {
  const colors = useColors();
  return (
    <View style={{ gap: 8, marginTop: 4 }}>
      <Txt variant="eyebrow" tone="night">
        {label.toUpperCase()}
      </Txt>
      {/* A well sunk into the sheet on a dark theme (Saffron & Ink's black), a raised panel on the others' night. */}
      <View style={{ backgroundColor: colors.isDark ? "#0000008c" : colors.nightRaised, borderRadius: radius.block, paddingHorizontal: 16, paddingVertical: 14, gap: 10 }}>{children}</View>
    </View>
  );
}

/** The decision on its own, full screen: what is asked, where it runs, and a swipe to allow or a tap to deny. */
/** How long a decision opened before the phone knows what waits gives the Mac to say, before it is taken as gone. */
const LOAD_WAIT_MS = 8000;
/** How far its top is dragged down before it is put away when let go. */
const PULL_AWAY = 120;
/** The page fading out under the buttons' tray: strips from clear to the page's own colour. */
const TRAY_FADE = [0, 0.35, 0.7, 0.9, 1];

export function DecideScreen({ slot, requestId, onClose }: DecideProps) {
  const colors = useColors();
  const body = useBody();
  const controller = useController();
  const { waiting, waitingLoaded, chats } = useSyncState();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardUp();
  const [outcome, setOutcome] = useState<Outcome>({ kind: "none" });
  const [note, setNote] = useState("");
  // Answering already: a pick that moves on, and Send pressed meanwhile, send once.
  const answering = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // How tall the buttons are: they float over the end of the decision, which keeps that much room so its last words can be
  // scrolled up clear of them.
  const [footHeight, setFootHeight] = useState(0);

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

  const glass = useGlass();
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
        else Animated.spring(pulled, { toValue: 0, useNativeDriver: true }).start();
      },
      onPanResponderTerminate: () => Animated.spring(pulled, { toValue: 0, useNativeDriver: true }).start(),
    }),
  ).current;

  // Opened from a notification as the app starts, what waits isn't known yet: that isn't "answered already". The Mac gets a few
  // seconds to say; then it is taken as gone (which has its Close), and it can be closed meanwhile.
  if (!asked && !waitingLoaded && !gaveUp) {
    return (
      <View accessibilityLabel="Loading the decision" style={{ flex: 1, backgroundColor: colors.night, padding: space.xl, paddingTop: insets.top + 60, gap: 16 }}>
        <StatusBar style="light" />
        <Dots color={colors.nightText} />
        <Button label="Close" kind="night-ghost" onPress={onClose} />
      </View>
    );
  }
  if (!asked) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.night, padding: space.xl, paddingTop: insets.top + 60, gap: 16 }}>
        <StatusBar style="light" />
        <Txt variant="title" tone="white">
          This was answered already
        </Txt>
        <Txt variant="body" tone="night">
          It isn't waiting on you any more.
        </Txt>
        <Button label="Close" kind="night-ghost" onPress={onClose} />
      </View>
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
  const dot = project ? projectTint(projectColorOf(chat?.project_color), colors.plainTint).fg : null;
  const when = ago(asked.at, Date.now());
  // A file change is shown as the diff it would make, read from the prompt's own input, so what is approved is what is seen.
  const preview = view.kind === "allow" && !approval ? diffPreviewOf(asked.tool_name, asked.input) : null;
  const busy = outcome.kind === "sending";

  const answer = async (allow: boolean, withAnswers: Record<string, string> | null = null) => {
    if (answering.current) return;
    answering.current = true;
    setOutcome({ kind: "sending" });
    try {
      // An approval's note goes with the answer, either way, as on the Mac's card.
      await controller.sync.answer(slot, requestId, allow, withAnswers, approval && note.trim() ? note.trim() : null);
      // A reply that comes late, after the Mac stopped listing it, doesn't undo that.
      setOutcome((o) => (o.kind === "elsewhere" ? o : { kind: "done", allowed: allow, swiped: allow && !withAnswers }));
      // The swipe buzzes for itself; the rest say what it came to.
      if (!allow) buzz("warning");
      else if (withAnswers) buzz("success");
    } catch (e) {
      answering.current = false;
      buzz("warning");
      setOutcome((o) => (o.kind === "elsewhere" ? o : { kind: "failed", why: (e as Error).message }));
    }
  };


  return (
    // The keyboard (for "Something else") pushes the buttons up with it, and the list above gets shorter.
    // It rises like a sheet and is put away like one: dragged down by its top (or the circle at its top left).
    <Animated.View style={{ flex: 1, transform: [{ translateY: pulled }] }}>
    <AboveKeyboard style={{ backgroundColor: colors.night, overflow: "hidden", paddingTop: insets.top + 60, paddingBottom: keyboard ? 12 : Math.max(insets.bottom, 20), paddingHorizontal: space.lg }}>
      <StatusBar style="light" />
      {/* The decision can be put away at any point (it keeps waiting, in the chat and on Home) and come back to with Review. */}
      <View testID="decide-top" {...pullDown.panHandlers} style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top + 60 }}>
        <View accessibilityElementsHidden style={{ position: "absolute", top: insets.top - 2, alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: colors.nightLine }} />
        <PressScale accessibilityRole="button" accessibilityLabel="Minimize" accessibilityHint="Back to the chat. The decision keeps waiting." onPress={onClose} haptic="select" scaleTo={0.88} style={{ position: "absolute", top: insets.top + 8, left: space.lg }}>
          <View style={{ width: control, height: control, borderRadius: control / 2, alignItems: "center", justifyContent: "center", backgroundColor: colors.nightRaised, borderWidth: 1, borderColor: colors.nightLine }}>
            <Chevron open color={colors.white} />
          </View>
        </PressScale>
      </View>
      {/* The decision runs to the bottom, under its buttons, with nothing laid behind them. */}
      <View style={{ flex: 1 }}>
      <ScrollView ref={scroll} testID="decide-scroll" style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: footHeight + 16 }}>
        {/* The parts of the decision arrive one after another as the screen rises. */}
        {/* What sort of thing it is, as a saffron eyebrow, then what is asked, as the one big line. */}
        <FadeSlideIn from={10} delay={80} style={{ alignSelf: "flex-start" }}>
          <Txt variant="eyebrow" style={{ color: colors.hi }}>
            {view.tag}
          </Txt>
        </FadeSlideIn>
        <FadeSlideIn from={14} delay={130}>
          <Txt variant="heading" tone="white" accessibilityRole="header">
            {view.title}
          </Txt>
        </FadeSlideIn>
        {/* Where it is asked from, and since when: the project (in its sidebar colour), the chat, how long it has waited. */}
        <FadeSlideIn from={12} delay={180}>
          <View testID="decide-where" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: -4 }}>
            {dot && <View accessibilityElementsHidden style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />}
            {project && (
              <Txt variant="small" tone="white" style={{ fontWeight: "600", fontSize: 15 }}>
                {project}
              </Txt>
            )}
            <Txt variant="small" tone="night" numberOfLines={1} style={{ flexShrink: 1, fontSize: 15 }}>
              {chat?.title ?? asked.chat_title ?? "A chat on your Mac"}
            </Txt>
            <Txt variant="small" tone="night" style={{ marginLeft: "auto", fontSize: 15 }}>
              {when === "now" ? "just now" : `${when} ago`}
            </Txt>
          </View>
        </FadeSlideIn>

        {view.kind === "allow" && fields.length === 0 && (view.detail || approval) && (
          <FadeSlideIn from={14} delay={240}>
            <Section label={approval ? "What Claude says" : plan ? "The plan" : DETAIL_LABEL[view.tag] ?? "Details"}>
              {view.detail ? (
                <Txt variant={approval || plan ? "body" : "mono"} tone="white" selectable>
                  {view.detail}
                </Txt>
              ) : (
                <Txt variant="body" tone="night">
                  Claude gave no details. Ask in the chat if you need to know more first.
                </Txt>
              )}
            </Section>
          </FadeSlideIn>
        )}
        {fields.length > 0 && (
          <FadeSlideIn from={14} delay={240}>
            <Section label="What it is given">
              {fields.map((f) => (
                <View key={f.label} style={{ gap: 2 }}>
                  <Txt variant="tiny" tone="night" style={{ fontWeight: "700" }}>
                    {f.label}
                  </Txt>
                  <Txt variant="mono" tone="white" selectable>
                    {f.value}
                  </Txt>
                </View>
              ))}
            </Section>
          </FadeSlideIn>
        )}
        {preview && (
          <FadeSlideIn from={14} delay={270}>
            <DiffPreviewCard preview={preview} file={null} />
          </FadeSlideIn>
        )}
        {approval && outcome.kind !== "done" && (
          <FadeSlideIn from={10} delay={290}>
            <TextInput
              accessibilityLabel="A note for Claude"
              value={note}
              onChangeText={setNote}
              editable={!busy}
              multiline
              placeholder="Add a note for Claude (optional)"
              placeholderTextColor={colors.nightText}
              style={{ borderRadius: radius.inner, borderWidth: 1.5, borderColor: note.trim() ? colors.hi : colors.nightLine, color: colors.white, padding: 12, minHeight: 48, maxHeight: 120, fontSize: body.fontSize }}
            />
          </FadeSlideIn>
        )}
        {view.kind === "allow" && (
          <FadeSlideIn from={10} delay={300}>
            <Txt variant="small" tone="night">
              {approval ? (
                "Claude waits for your answer, and a yes covers this one action, nothing more."
              ) : plan ? (
                "Approving lets Claude start on it. Deny and it keeps planning."
              ) : (
                <>
                  This runs on <Txt variant="small" style={{ color: colors.hi, fontWeight: "700" }}>your Mac</Txt>, not this phone.
                </>
              )}
            </Txt>
          </FadeSlideIn>
        )}
        {/* The questions, one at a time, as the Claude app asks them (the same as where the chat's message box was). */}
        {view.kind === "question" && (
          <FadeSlideIn from={12} delay={220}>
            <QuestionAsk
              tone="night"
              kicker={false}
              questions={view.questions}
              busy={busy || outcome.kind === "done" || outcome.kind === "elsewhere"}
              onSend={(all) => void answer(true, all)}
              onSkip={() => void answer(false)}
              onStepped={() => scroll.current?.scrollTo({ y: 0, animated: false })}
            />
          </FadeSlideIn>
        )}
      </ScrollView>

      {/* Its buttons float over the end of the decision on a tray of glass, the page fading out under it, so they stand apart
          from what scrolls beneath them. */}
      {!(view.kind === "question" && (outcome.kind === "none" || outcome.kind === "sending")) && (
      <View testID="decide-buttons" pointerEvents="box-none" onLayout={(e) => setFootHeight(e.nativeEvent.layout.height)} style={{ position: "absolute", left: -4, right: -4, bottom: 0 }}>
      <View pointerEvents="none" style={{ position: "absolute", left: -space.lg, right: -space.lg, top: -28, bottom: -40 }}>
        {TRAY_FADE.map((a, i) => (
          <View key={i} style={{ flex: i === TRAY_FADE.length - 1 ? 6 : 1, backgroundColor: `${colors.night}${Math.round(a * 255).toString(16).padStart(2, "0")}` }} />
        ))}
      </View>
      <View testID="decide-tray" style={{ borderRadius: 30, padding: 10, gap: 6, backgroundColor: `${colors.night}e6`, borderWidth: 1, borderColor: colors.nightLine, overflow: "hidden" }}>
      {glass && <GlassView colorScheme="dark" glassEffectStyle="regular" pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 30 }]} />}
      {outcome.kind === "failed" && (
        <Txt variant="small" tone="white" style={{ backgroundColor: `${colors.stop}55`, padding: 10, borderRadius: radius.inner, marginBottom: 10 }} accessibilityRole="alert">
          {outcome.why}
        </Txt>
      )}
      {outcome.kind === "elsewhere" && (
        <Txt variant="small" tone="night" style={{ marginBottom: 12 }} accessibilityRole="alert">
          {outcome.ours ? "It isn't waiting any more." : "Answered on your Mac."}
        </Txt>
      )}
      {/* An allowed permission says so under its circle instead (below), where Deny was. */}
      {outcome.kind === "done" && !(outcome.allowed && view.kind !== "question") && (
        <FadeSlideIn from={8}>
          <Txt variant="small" tone="night" style={{ marginBottom: 12 }} accessibilityRole="alert">
            {outcome.allowed ? (view.kind === "question" ? "Answer sent." : "Allowed.") : view.kind === "question" ? "Skipped." : "Denied."}
          </Txt>
        </FadeSlideIn>
      )}

      {outcome.kind === "none" || outcome.kind === "sending" || outcome.kind === "failed" ? (
        view.kind === "question" ? null : (
          <View style={{ gap: 8 }}>
            {/* It stays up while the answer goes, and shows it was allowed (it can't be dragged again). */}
            {/* A failed answer brings a fresh one back (the key), not the one that looks allowed. */}
            <SwipeToAllow settle="center" key={outcome.kind === "failed" ? "again" : "first"} label={approval ? "Swipe to approve" : "Swipe to allow"} doneLabel={approval ? "Approved" : "Allowed"} onAllow={() => answer(true)} />
            <Button label={approval ? "Don't approve" : "Deny"} kind="night-stop" disabled={busy} onPress={() => answer(false)} />
          </View>
        )
      ) : outcome.kind === "done" && outcome.allowed && view.kind !== "question" ? (
        <View testID="approved" style={{ gap: 8 }}>
          {/* The same bar, now closed in to a circle with the check: it closes this by itself, and a tap on it does so at once. */}
          {/* The same bar, closed in to a circle in the middle of the tray. */}
          <SwipeToAllow settle="center" key="first" label={approval ? "Swipe to approve" : "Swipe to allow"} doneLabel={approval ? "Approved" : "Allowed"} onAllow={() => {}} onDone={onClose} />
          {/* Deny's place is kept, so the circle isn't pushed down and the tray doesn't shrink under it; what it came to is said
              there, under the circle, instead of in a corner over it. */}
          <View>
            <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ opacity: 0 }}>
              <Button label={approval ? "Don't approve" : "Deny"} kind="night-stop" disabled onPress={() => {}} />
            </View>
            <FadeSlideIn from={6} delay={260} style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
              <Txt variant="small" tone="night" style={{ textAlign: "center" }} accessibilityRole="alert">
                {approval ? "Approved." : "Allowed."}
              </Txt>
            </FadeSlideIn>
          </View>
        </View>
      ) : (
        <Button label="Done" kind="night-ghost" onPress={onClose} />
      )}
      </View>
      </View>
      )}
      </View>
    </AboveKeyboard>
    </Animated.View>
  );
}
