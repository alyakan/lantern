import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { RemoteCommand } from "../protocol/generated/RemoteCommand";
import type { RemoteTodo } from "../protocol/generated/RemoteTodo";
import type { PlanUsage } from "../sync/reducer";
import type { UsageWindow } from "../protocol/generated/UsageWindow";
import { contextOf, progressOf, shortTokens, usageOf, weekOf, windowOf } from "../view/plan";
import { tightestOf } from "../view/providerUsage";
import { Animated, PanResponder, ScrollView, Share, Text, TextInput, useWindowDimensions, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Num, Txt } from "../ui/components";
import Svg, { Path } from "react-native-svg";
import { Chevron } from "../ui/Chevron";
import { Glass } from "../ui/Glass";
import { useKeyboardUp } from "../ui/keyboard";
import { buzz, easeLayout, FadeSlideIn, PressScale } from "../ui/motion";
import { Sheet, SheetBar } from "../ui/Sheet";
import { SettingsSection, Tile } from "../ui/Settings";
import { Dots } from "../ui/skeleton";
import { depth, fonts, MIN_TARGET, radius, space, useBody, useColors } from "../ui/theme";
import { useAccent } from "../ui/accent";

/** One thing a sheet offers: a row with a quiet symbol and its name; what it does is said to a screen reader. */
function ActionRow({ label, hint, symbol, glyph, onPress, tone = "ink" }: { label: string; hint?: string; symbol: ComponentProps<typeof Tile>["symbol"]; glyph: string; onPress: () => void; tone?: "ink" | "stop" }) {
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} onPress={onPress} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 11, minHeight: 54, paddingHorizontal: 14 }}>
      <Tile symbol={symbol} glyph={glyph} />
      <Txt variant="body" tone={tone} style={{ flex: 1 }}>
        {label}
      </Txt>
    </PressScale>
  );
}

/**
 * What can be done with a message held down: copy it, quote it in a reply, select part of it, and (your own last one) edit
 * it and send it again. Each does it and closes the sheet.
 */
export function MessageActionsSheet({ startSelecting = false, text, onQuote, onEdit, onReadAloud, reading = false, sentAt = null, onClose }: { /** Opens at the words to pick from (chosen in the pop-up menu). */ startSelecting?: boolean; text: string; onQuote: () => void; /** Only for your own last message. */ onEdit?: () => void; /** Reads the message aloud (or stops reading it). */ onReadAloud?: () => void; reading?: boolean; /** When it was sent (your messages): said at the top, since the chat shows a time only now and then. */ sentAt?: number | null; onClose: () => void }) {
  const colors = useColors();
  // The message reads in the chat's own type, which is the device's body size.
  const body = useBody();
  const insets = useSafeAreaInsets();
  const [selecting, setSelecting] = useState(startSelecting);
  return (
    <Sheet onClose={onClose}>
      {(close, scroll) => (
        <View style={[{ padding: space.xl, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 0, maxHeight: "100%" }]}>
          {selecting ? (
            <>
              <SheetBar title="Select text" close={{ label: "Close", onPress: close }} inset={0} />
              {/* iOS's selectable text takes all of it or nothing: a field that can't be edited has the handles that pick just a part
                  (and its own Copy), without a keyboard. */}
              <ScrollView ref={scroll} style={{ maxHeight: 360, marginTop: 8 }}>
                <TextInput testID="select-text" value={text} editable={false} multiline scrollEnabled={false} style={{ fontSize: body.fontSize, lineHeight: body.lineHeight, color: colors.ink, padding: 0 }} />
              </ScrollView>
            </>
          ) : (
            <>
              {sentAt !== null && (
                <Txt variant="small" tone="ink3" style={{ marginBottom: 8, marginLeft: 6 }}>
                  Sent {new Date(sentAt).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </Txt>
              )}
              <SettingsSection>
              <ActionRow
                label="Copy" symbol="doc.on.doc" glyph="⧉"
                onPress={() => {
                  // Copied: a tap you can feel, as iOS gives, since the sheet closing is all you'd see.
                  void Promise.resolve(Clipboard.setStringAsync(text)).then(() => buzz("success"), () => {});
                  close();
                }}
              />
              <ActionRow
                label="Quote in a reply" symbol="arrowshape.turn.up.left" glyph="↩"
                hint="Puts it in the message box, to answer under it"
                onPress={() => {
                  onQuote();
                  close();
                }}
              />
              <ActionRow label="Select text" symbol="text.cursor" glyph="T" hint="Pick just the part you want" onPress={() => setSelecting(true)} />
              <ActionRow
                label="Share" symbol="square.and.arrow.up" glyph="↑"
                hint="Send it to another app"
                onPress={() => {
                  void Share.share({ message: text }).catch(() => {});
                  close();
                }}
              />
              {onReadAloud && (
                <ActionRow
                  label={reading ? "Stop reading" : "Read aloud"}
                  symbol={reading ? "stop.circle" : "speaker.wave.2"}
                  glyph="♪"
                  hint={reading ? undefined : "The phone's voice reads the words, not the code"}
                  onPress={() => {
                    onReadAloud();
                    close();
                  }}
                />
              )}
              {onEdit && (
                <ActionRow
                  label="Edit and send again" symbol="pencil" glyph="✎"
                  hint="Puts it back in the message box"
                  onPress={() => {
                    onEdit();
                    close();
                  }}
                />
              )}
              </SettingsSection>
            </>
          )}
        </View>
      )}
    </Sheet>
  );
}

/** A round button over the chat that takes it to the latest message, with how many came while it was scrolled away. */
export function JumpToBottom({ unseen, onPress, lift = 0 }: { unseen: number; onPress: () => void; /** How far above the bottom of its box it sits, where the message box floats over the list. */ lift?: number }) {
  const colors = useColors();
  return (
    // Centred over the box, as the Claude app has it: only as wide as the button, so the chat beside it still takes touches.
    <FadeSlideIn glass from={8} ms={160} style={{ position: "absolute", left: "50%", marginLeft: -20, width: 40, bottom: 10 + lift, alignItems: "center", gap: 6 }}>
      {unseen > 0 && (
        <View accessibilityElementsHidden style={{ backgroundColor: colors.ink, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3 }}>
          <Txt variant="tiny" tone="on-ink" style={{ fontWeight: "700" }}>
            {unseen} new
          </Txt>
        </View>
      )}
      <PressScale accessibilityRole="button" accessibilityLabel={unseen > 0 ? `Jump to the latest, ${unseen} new` : "Jump to the latest"} onPress={onPress} haptic="light" scaleTo={0.9}>
        <Glass lift={0.16} style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" }}>
          <View style={{ transform: [{ rotate: "90deg" }] }}>
            <Chevron open={false} color={colors.ink} />
          </View>
        </Glass>
      </PressScale>
    </FadeSlideIn>
  );
}

/**
 * What Claude's last message asks for, one press each: Yes and No under a yes-or-no question, or the exact words it asked to
 * be said ("Say "admin merge""). They float over the end of the chat at its right, as a Step by step page's buttons do, in the
 * same glass: the message box keeps its place (they used to sit on top of it, which pushed it and a page's buttons up). They
 * go as a message and are gone; longer ones wrap to a second line.
 */
export function QuickReplies({ replies, onSend, lift = 0, onHeight, hidden = false }: { replies: string[]; onSend: (text: string) => void; /** How far above the bottom of its box it sits, where the message box floats over the chat. */ lift?: number; onHeight?: (h: number) => void; /** Out of sight and reach, keeping its room (the chat is scrolled away from its end). */ hidden?: boolean }) {
  // Gone, they leave no room behind them.
  useEffect(() => () => onHeight?.(0), []);
  return (
    <FadeSlideIn glass from={8} ms={160} style={{ position: "absolute", left: 0, right: 0, bottom: 10 + lift, pointerEvents: "box-none" }}>
      <View pointerEvents={hidden ? "none" : "box-none"} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? "no-hide-descendants" : "auto"} onLayout={(e) => onHeight?.(e.nativeEvent.layout.height)} style={{ opacity: hidden ? 0 : 1 }}>
        <ChipRow label="Quick replies">
          {replies.map((r) => (
            <ReplyChip key={r} label={r} onPress={() => onSend(r)} />
          ))}
        </ChipRow>
      </View>
    </FadeSlideIn>
  );
}

/** How tall a suggestion chip is drawn. Its tap reaches 44 points all the same (PressScale's reach). */
export const CHIP_HEIGHT = 36;

/**
 * A row of suggestion chips over the message box, starting at its left edge as the box's words do, scrolling sideways when
 * they don't fit (never wrapping into a second row of different widths). It is only as wide as its chips: past them, a drag
 * reaches the chat under it.
 */
export function ChipRow({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ScrollView horizontal accessibilityLabel={label} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingVertical: 4 }} style={{ flexGrow: 0, alignSelf: "flex-start", maxWidth: "100%" }}>
      {children}
    </ScrollView>
  );
}

/**
 * One suggestion over the message box: a quick reply, or Cruise. Every chip there is this one, on the same glass at the same
 * height in the same type, so the row reads as one set of choices rather than buttons from different screens.
 */
export function ReplyChip({ label, lead, accessibilityLabel, onPress }: { label: string; /** A small mark before the words (Cruise's ✨). */ lead?: string; accessibilityLabel?: string; onPress: () => void }) {
  const accent = useAccent();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? `Reply: ${label}`} onPress={onPress} haptic="select" scaleTo={0.95}>
      <Glass lift={0.1} style={{ height: CHIP_HEIGHT, borderRadius: radius.pill, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6 }}>
        {lead && (
          <Txt variant="small" accessibilityElementsHidden importantForAccessibility="no">
            {lead}
          </Txt>
        )}
        <Txt variant="small" numberOfLines={1} style={{ fontWeight: "600", color: accent, maxWidth: 260 }}>
          {label}
        </Txt>
      </Glass>
    </PressScale>
  );
}

/** A plan step's place on the plan's rail: a green disc with a tick when done, saffron with its number while it is being done, an outline after. */
function StepDot({ n, status }: { n: number; status: string }) {
  const colors = useColors();
  const done = status === "completed";
  const doing = status === "in_progress";
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: PLAN_DOT, height: PLAN_DOT, borderRadius: PLAN_DOT / 2, alignItems: "center", justifyContent: "center", backgroundColor: done ? colors.go : doing ? colors.hi : colors.isDark ? colors.raised : colors.card, borderWidth: done || doing ? 0 : 1.5, borderColor: colors.ink3 }}>
      {done ? (
        <Svg width={10} height={8} viewBox="0 0 12 10">
          <Path d="m1.5 5 3 3 6-6.5" fill="none" stroke={colors.onGo} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      ) : (
        <Num size={12} color={doing ? colors.onHi : colors.ink2}>
          {n}
        </Num>
      )}
    </View>
  );
}

/** A step's dot on the plan's rail. */
const PLAN_DOT = 20;
/** A step's row in the open plan, when its words fit on one line. */
const PLAN_ROW = 36;

/**
 * The agent's plan peeks out from behind the message box, as the boards draw progress: a bar for each step (green done, saffron
 * now, grey ahead), the step being done, and how far it is. Pull it up to reveal the steps on a rail of numbered dots, or down to
 * tuck them away; tapping does the same without a gesture.
 */
export function PlanCard({ todos }: { todos: RemoteTodo[] }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const { height: screenHeight } = useWindowDimensions();
  const height = useRef(new Animated.Value(0)).current;
  const position = useRef(0);
  const from = useRef(0);
  // The open steps' real height once laid out (a step's words can wrap), else a guess at one line each.
  const [measured, setMeasured] = useState(0);
  const limit = Math.min(300, screenHeight * 0.36, measured || todos.length * PLAN_ROW + 14);
  const settle = (expanded: boolean) => {
    setOpen(expanded);
    easeLayout(height, expanded ? limit : 0, 240);
  };
  const live = useRef({ open, limit, settle });
  live.current = { open, limit, settle };
  useEffect(() => {
    const listener = height.addListener(({ value }) => { position.current = value; });
    return () => height.removeListener(listener);
  }, [height]);
  useEffect(() => {
    easeLayout(height, open ? limit : 0, 240);
  }, [height, open, limit]);
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dy) > 5 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderGrant: () => {
      height.stopAnimation();
      from.current = position.current;
    },
    onPanResponderMove: (_, g) => {
      height.setValue(Math.max(0, Math.min(live.current.limit, from.current - g.dy)));
    },
    onPanResponderRelease: (_, g) => {
      const expanded = Math.abs(g.vy) > 0.35 ? g.vy < 0 : position.current > live.current.limit / 2;
      live.current.settle(expanded);
    },
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: () => live.current.settle(from.current > live.current.limit / 2),
  })).current;
  const p = progressOf(todos);
  if (todos.length === 0 || p.finished) return null;
  const ahead = colors.isDark ? "#39393d" : colors.rule;
  // "3 of 5" names the step being done; with none under way, how many are done.
  const doing = todos.findIndex((t) => t.status === "in_progress");
  const count = `${doing >= 0 ? doing + 1 : p.done} of ${p.total}`;
  return (
    <View testID="plan-sheet" style={{ marginHorizontal: 8, marginBottom: -22, paddingBottom: 28, backgroundColor: colors.isDark ? colors.raised : colors.card, borderColor: colors.rule, borderWidth: colors.isDark ? 0 : 1, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: "hidden" }}>
      <View testID="plan-sheet-handle" {...pan.panHandlers}>
        <PressScale accessibilityRole="button" accessibilityLabel={`Plan, ${p.done} of ${p.total} done${p.current ? `, now: ${p.current}` : ""}`} accessibilityHint={open ? "Tap or drag down to collapse the steps" : "Tap or drag up to show the steps"} accessibilityState={{ expanded: open }} onPress={() => settle(!open)} haptic="select" scaleTo={0.99} style={{ paddingTop: 7, paddingBottom: 12, paddingHorizontal: 16, gap: 10 }}>
          <View style={{ alignSelf: "center", width: 36, height: 5, borderRadius: 3, backgroundColor: colors.isDark ? "#48484a" : colors.shapeStrong }} />
          <View style={{ flexDirection: "row", gap: 3 }}>
            {todos.map((t, i) => (
              <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: t.status === "completed" ? colors.go : t.status === "in_progress" ? colors.hi : ahead }} />
            ))}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Txt variant="body" numberOfLines={1} style={{ flex: 1, fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
              {p.current ?? "Plan"}
            </Txt>
            <Num size={13} color={colors.ink2}>{count}</Num>
            <Chevron open={open} />
          </View>
        </PressScale>
      </View>
      <Animated.View style={{ height, overflow: "hidden" }} accessibilityElementsHidden={!open} importantForAccessibility={open ? "auto" : "no-hide-descendants"} pointerEvents={open ? "auto" : "none"}>
        <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 14 }} onContentSizeChange={(_, h) => setMeasured(Math.ceil(h))}>
          {todos.map((t, i) => {
            const last = i === todos.length - 1;
            return (
              <View key={`${i}-${t.content}`} accessibilityLabel={`${t.status === "completed" ? "Done" : t.status === "in_progress" ? "Doing" : "To do"}: ${t.content}`} style={{ flexDirection: "row", gap: 12, minHeight: PLAN_ROW }}>
                {/* The step's dot, and the rail down to the next one: a row that wraps stretches its own piece of the rail. */}
                <View style={{ width: PLAN_DOT, alignItems: "center", paddingTop: (PLAN_ROW - PLAN_DOT) / 2 }}>
                  <StepDot n={i + 1} status={t.status} />
                  {!last && <View pointerEvents="none" style={{ flex: 1, width: 2, marginBottom: -(PLAN_ROW - PLAN_DOT) / 2, backgroundColor: t.status === "completed" ? colors.go : ahead }} />}
                </View>
                <Txt variant="body" numberOfLines={3} style={{ flex: 1, paddingTop: (PLAN_ROW - 20) / 2, paddingBottom: last ? 0 : 10, fontSize: 15, lineHeight: 20, fontWeight: t.status === "in_progress" ? "600" : "400", color: t.status === "completed" ? colors.ink2 : colors.ink }}>
                  {t.status === "in_progress" ? t.active_form : t.content}
                </Txt>
              </View>
            );
          })}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

/** What can be typed after the "/": the matching commands and skills, one tap puts one in the message box. */
export function SlashPicker({ matches, onPick }: { matches: RemoteCommand[]; onPick: (command: RemoteCommand) => void }) {
  const colors = useColors();
  if (matches.length === 0) return null;
  return (
    <FadeSlideIn from={6} ms={140} style={{ marginHorizontal: 12, marginBottom: 6 }}>
      <Glass solid accessibilityLabel="Commands" lift={0.1} style={{ borderRadius: radius.inner, overflow: "hidden" }}>
        <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 232 }}>
          {matches.map((c, i) => (
            <PressScale key={c.name} accessibilityRole="button" accessibilityLabel={`/${c.name}${c.description ? `, ${c.description}` : ""}`} onPress={() => onPick(c)} haptic="select" scaleTo={0.99} style={{ paddingVertical: 9, paddingHorizontal: 12, gap: 1, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.rule }}>
              <Txt variant="small" style={{ fontWeight: "700" }}>
                /{c.name}
                {c.argument_hint ? (
                  <Txt variant="small" tone="ink3">
                    {" "}
                    {c.argument_hint}
                  </Txt>
                ) : null}
              </Txt>
              {c.description ? (
                <Txt variant="tiny" tone="ink2" numberOfLines={1}>
                  {c.description}
                </Txt>
              ) : null}
            </PressScale>
          ))}
        </ScrollView>
      </Glass>
    </FadeSlideIn>
  );
}

/**
 * A limit, or the chat's context, as the Usage sheet draws one: its name and what to know (when it resets) in quiet words, the
 * percent at the right in the rounded face, and a bar under it, saffron, or coral once it runs low. Several sit in one card.
 */
function Meter({ label, name, note, value, percent, tone }: { label: string; name: string; note?: string; value: string; percent: number | null; tone: string }) {
  const colors = useColors();
  const tight = tone !== "ok";
  return (
    <View accessible accessibilityLabel={label} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <Txt variant="body" numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
          {name}
        </Txt>
        <Num size={15} color={tight ? colors.stop : colors.ink}>
          {value}
        </Num>
      </View>
      {percent !== null && (
        <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.isDark ? "#39393d" : colors.rule, overflow: "hidden" }}>
          <View style={{ width: `${Math.max(percent, 2)}%`, height: 6, borderRadius: 3, backgroundColor: tight ? colors.stop : colors.hi }} />
        </View>
      )}
      {note ? (
        <Txt variant="small" numberOfLines={3} style={{ fontSize: 13, lineHeight: 18, color: tight ? colors.stop : colors.ink2 }}>
          {note}
        </Txt>
      ) : null}
    </View>
  );
}

/** The card the meters sit in, as the Usage sheet's. */
export function MeterCard({ children }: { children: ReactNode }) {
  const colors = useColors();
  return <View style={[{ backgroundColor: colors.isDark ? colors.raised : colors.card, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, gap: 12 }, depth(colors.isDark), colors.isDark ? null : { borderWidth: 1, borderColor: colors.rule }]}>{children}</View>;
}

/** A note under its meter starts as a sentence ("Resets in 2 h"). */
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The subscription's five-hour window: how much is used, and when it resets. */
export function UsageRow({ plan }: { plan: PlanUsage }) {
  const u = usageOf(plan);
  return <Meter label={`Session: ${u.percent} percent of the five-hour window used. ${u.resets}`} name="Session" note={u.resets ? sentence(u.resets) : undefined} value={u.tone === "stop" ? "Limit reached" : `${u.percent}%`} percent={u.percent} tone={u.tone} />;
}

/** The weekly limit, with where the pace so far leads (when it runs out, or where the week ends up). */
export function WeekRow({ week }: { week: { used: number; resetsAt: number | null } }) {
  const w = weekOf(week);
  const pace = w.sentence.replace(/^\d+% of the weekly limit used\. /, "");
  return <Meter label={`Weekly limit: ${w.sentence}`} name="Week" note={pace ? sentence(pace.replace(/\.$/, "")) : undefined} value={w.tone === "stop" ? "Limit reached" : `${w.percent}%`} percent={w.percent} tone={w.tone} />;
}

/** One of a provider's limits (its session, its week, or another it reports), with when it resets. */
export function WindowRow({ window, provider }: { window: UsageWindow; /** Said before the title when the row isn't in its provider's own section. */ provider?: string }) {
  const w = windowOf(window);
  const title = provider ? `${provider} · ${w.title}` : w.title;
  return <Meter label={`${title}: ${w.percent} percent used. ${w.note}`} name={title} note={w.note ? sentence(w.note.replace(/\.$/, "")) : undefined} value={w.tone === "stop" ? "Limit reached" : `${w.percent}%`} percent={w.percent} tone={w.tone} />;
}

/** How full the chat's context is, with the tokens it holds (and, nearly full, what to do). */
export function ContextRow({ context }: { context: { tokens: number; window: number | null } }) {
  const c = contextOf(context);
  const held = c.percent !== null && context.window ? `${shortTokens(context.tokens)} of ${shortTokens(context.window)} tokens` : undefined;
  const note = c.tone === "ok" ? held : [held, "nearly full: ask for a /compact, or start a new chat"].filter(Boolean).join(", ");
  return <Meter label={`Context: ${c.label}. ${note ?? ""}`} name="Context" note={note} value={c.percent !== null ? `${c.percent}%` : c.label} percent={c.percent} tone={c.tone} />;
}

/** On Home: how much of the subscription's five-hour window is used, in a line with a thin bar under it. */
export function UsageStrip({ plan, onPress }: { plan: PlanUsage; /** Opens the usage in full (the chart). */ onPress?: () => void }) {
  const colors = useColors();
  const u = usageOf(plan);
  const fill = u.tone === "stop" ? colors.stop : u.tone === "warn" ? colors.hi : colors.go;
  return (
    <PressScale accessibilityRole={onPress ? "button" : undefined} accessibilityLabel={`Session: ${u.percent} percent of the five-hour window used. ${u.resets}`} accessibilityHint={onPress ? "Opens the usage history" : undefined} accessible disabled={!onPress} onPress={onPress} haptic="select" scaleTo={0.98} style={{ marginHorizontal: space.xl, marginTop: 10, gap: 5 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Txt variant="tiny" tone={u.tone === "stop" ? "stop" : "ink2"} style={{ fontWeight: "700" }}>
          {u.tone === "stop" ? "Session limit reached" : `Session · ${u.percent}% used`}
        </Txt>
        {u.resets !== "" && (
          <Txt variant="tiny" tone="ink3">
            {u.resets}
          </Txt>
        )}
      </View>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.rule, overflow: "hidden" }}>
        <View style={{ width: `${Math.max(u.percent, 2)}%`, height: 4, backgroundColor: fill }} />
      </View>
      {plan.week && <WeekStrip week={plan.week} />}
    </PressScale>
  );
}

/** One provider's usage in a line with a thin bar under it, for the window nearest its limit (at it, then running out before it resets). */
export function ProviderStrip({ name, windows, onPress }: { name: string; windows: UsageWindow[]; onPress?: () => void }) {
  const colors = useColors();
  const top = tightestOf(windows);
  const w = top ? windowOf(top) : null;
  const fill = w?.tone === "stop" ? colors.stop : w?.tone === "warn" ? colors.hi : colors.go;
  const said = w === null ? "Usage unavailable" : w.tone === "stop" ? `${w.title}${/limit$/i.test(w.title) ? "" : " limit"} reached` : `${w.title} · ${w.percent}% used`;
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={`${name} usage, ${w === null ? "usage unavailable" : `${w.percent} percent used`}${w?.short ? `. ${w.short}` : ""}`} onPress={onPress} haptic="select" scaleTo={0.98} style={{ gap: 5 }}>
      {/* The words give way (cut with "…") before the reset does: side by side they ran over each other. */}
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <Txt variant="tiny" tone={w?.tone === "stop" ? "stop" : "ink2"} style={{ fontWeight: "700", flexShrink: 1 }} numberOfLines={1}>
          {name} · {said}
        </Txt>
        {!!w?.short && (
          <Txt variant="tiny" tone="ink3" style={{ flexShrink: 0 }} numberOfLines={1}>
            {w.short}
          </Txt>
        )}
      </View>
      {w && (
        <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.rule, overflow: "hidden" }}>
          <View style={{ width: `${Math.max(w.percent, 2)}%`, height: 4, backgroundColor: fill }} />
        </View>
      )}
    </PressScale>
  );
}

/** The weekly limit under the five-hour one: how much is used, and where the pace so far leads. */
function WeekStrip({ week }: { week: { used: number; resetsAt: number | null } }) {
  const colors = useColors();
  const w = weekOf(week);
  const fill = w.tone === "stop" ? colors.stop : w.tone === "warn" ? colors.hi : colors.go;
  return (
    <View accessible accessibilityLabel={`Weekly limit: ${w.sentence}`} style={{ gap: 5, marginTop: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Txt variant="tiny" tone={w.tone === "stop" ? "stop" : "ink2"} style={{ fontWeight: "700" }}>
          {w.tone === "stop" ? "Weekly limit reached" : `Week · ${w.percent}% used`}
        </Txt>
        {w.short !== "" && (
          <Txt variant="tiny" tone={w.tone === "warn" ? "ink2" : "ink3"} style={w.tone === "warn" ? { fontWeight: "700" } : undefined}>
            {w.short}
          </Txt>
        )}
      </View>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: colors.rule, overflow: "hidden" }}>
        <View style={{ width: `${Math.max(w.percent, 2)}%`, height: 4, backgroundColor: fill }} />
      </View>
    </View>
  );
}

/** What a finished step printed, as a sheet of monospaced text (asked of the Mac when it opens). */
export function StepOutputSheet({ title, load, onClose }: { title: string; load: () => Promise<string>; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<{ text: string } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    load().then(
      (text) => live && setState({ text }),
      (e: Error) => live && setState({ error: e.message || "That didn't come through." }),
    );
    return () => {
      live = false;
    };
    // Asked once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Sheet onClose={onClose}>
      {(close, scroll) => (
        <View style={[{ padding: space.xl, paddingTop: space.md, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 10, maxHeight: "100%" }]}>
          {/* What was run is too long for the bar's middle: it heads the sheet under it. */}
          <SheetBar close={{ label: "Close", onPress: close }} inset={0} />
          <Txt variant="heading" accessibilityRole="header" numberOfLines={2}>
            {title}
          </Txt>
          {state === null ? (
            <View accessibilityLabel="Loading" accessibilityRole="progressbar" accessible style={{ paddingVertical: 16 }}>
              <Dots />
            </View>
          ) : "error" in state ? (
            <Txt variant="small" tone="ink2">
              {state.error}
            </Txt>
          ) : (
            <ScrollView ref={scroll} style={{ maxHeight: 420 }} contentContainerStyle={{ paddingBottom: 4 }}>
              <Text selectable accessibilityLabel="What it printed" style={{ fontFamily: fonts.mono, fontSize: 12, lineHeight: 17, color: colors.ink }}>
                {state.text.trim() === "" ? "It printed nothing." : state.text}
              </Text>
            </ScrollView>
          )}
        </View>
      )}
    </Sheet>
  );
}

/** The height of the chat's scrolled position from its end, from a scroll event: how far from the latest message it is. */
export function distanceFromEnd(e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }): number {
  const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
  return Math.max(0, contentSize.height - (contentOffset.y + layoutMeasurement.height));
}

/** Where a seed for the message box came from: a new one each time replaces nothing already typed unless it says so. */
export interface ComposeSeed {
  id: number;
  text: string;
  /** Add to what is typed (a quote), or replace it (an edit). */
  mode: "append" | "replace";
}

export function useSeed(seed: ComposeSeed | undefined, apply: (seed: ComposeSeed) => void) {
  const last = useRef(0);
  useEffect(() => {
    if (seed && seed.id !== last.current) {
      last.current = seed.id;
      apply(seed);
    }
  }, [seed, apply]);
}
