import { useEffect, useRef, useState, type ReactNode } from "react";
import Svg, { Path } from "react-native-svg";
import { Animated, Easing, LayoutAnimation, ScrollView, TextInput, View } from "react-native";
import { Button, Txt } from "./components";
import { PopIn, PressScale, run, skips } from "./motion";
import { useBody, useColors, type Palette } from "./theme";
import type { Question } from "../view/prompts";
import { fitsTiles, usePreselectPick, useQuestionLayout } from "../questionLayout";

/**
 * How long a picked option shows as picked before the next question comes (long enough to see it, the other options dimming
 * beside it), how long a question takes to fade away, and how long the next one takes to come in (the panel's height gliding
 * to it over the same time).
 */
export const PICK_BEAT_MS = 450;
export const LEAVE_MS = 200;
export const STEP_IN_MS = 320;

/** A question longer than this many characters is set at 20 points, not 26. */
export const LONG_QUESTION = 120;

/** Claude marks the option it recommends: "(Recommended)" at the end of its label. */
const RECOMMENDED = /\s*\(recommended\)\s*$/i;

/** Claude's pick for each question that has one: the answer whose label ends "(Recommended)". */
function claudesPicks(questions: Question[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const q of questions) {
    const pick = q.options.find((o) => RECOMMENDED.test(o.label));
    if (pick) out[q.question] = [pick.label];
  }
  return out;
}

/** Whether a question has an answer yet: something typed, or something picked. */
const hasAnswer = (q: Question, picks: Record<string, string[]>, typed: Record<string, string>) => !!typed[q.question]?.trim() || (picks[q.question] ?? []).length > 0;

/** What the answers to a prompt's questions come to, one string per question (a multi-select joined with commas); null until all have one. */
export function answersFrom(qs: Question[], picks: Record<string, string[]>, typed: Record<string, string>): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const q of qs) {
    const text = typed[q.question]?.trim();
    const answer = text ? text : (picks[q.question] ?? []).join(", ");
    if (!answer) return null;
    out[q.question] = answer;
  }
  return out;
}

/** Where the questions are shown: on the full-screen decision's night, or on the chat's own page where the message box was. */
export type QuestionTone = "night" | "paper";

/** The board's lit answer: saffron-tinted brown (dark), with its line under the words a warm grey. */
const SELECTED_DARK = "#3a2e05";
const SELECTED_SUB = "#c9c2a8";
const QUIET = "#9a9aa1";

const look = (colors: Palette, tone: QuestionTone) =>
  tone === "night"
    ? { text: "white" as const, sub: "night" as const, line: colors.nightLine, field: colors.nightRaised, choice: colors.nightRaised, on: SELECTED_DARK, num: colors.nightLine, numText: colors.nightText, input: colors.white, placeholder: colors.nightText, skip: "night-ghost" as const }
    : { text: "ink" as const, sub: "ink2" as const, line: colors.rule, field: colors.card, choice: colors.raised, on: colors.isDark ? SELECTED_DARK : colors.hiSoft, num: colors.wash, numText: colors.ink2, input: colors.ink, placeholder: colors.ink3, skip: "ghost" as const };

/** The question shown comes in from the side it is on: from the right going on, from the left going back. */
function StepIn({ back, children }: { back: boolean; children: ReactNode }) {
  const p = useRef(new Animated.Value(skips() ? 1 : 0)).current;
  useEffect(() => run(p, 1, STEP_IN_MS), [p]);
  return <Animated.View style={{ opacity: p, transform: [{ translateX: p.interpolate({ inputRange: [0, 1], outputRange: [back ? -10 : 10, 0] }) }] }}>{children}</Animated.View>;
}

/** The saffron dot Saffron & Ink puts on the answer Claude recommends ("(Recommended)" at the end of its label). */
function PickDot({ style }: { style?: object }) {
  const colors = useColors();
  return <View accessibilityLabel="Claude's pick" style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.hi }, style]} />;
}

/** The board's pencil: drawn, not the ✎ glyph (which the text face draws thin and small). */
export function Pencil({ color, size = 20 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20" accessibilityElementsHidden>
      <Path d="M13.5 3.5l3 3L7 16H4v-3z M11.5 5.5l3 3" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** A chevron pointing on, drawn as the boards draw theirs. */
function On({ color }: { color: string }) {
  return (
    <Svg width={8} height={12} viewBox="0 0 8 12" accessibilityElementsHidden>
      <Path d="m2 2 4 4-4 4" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** One answer to choose as a row of its own: its words, Claude's pick marked, and a check popping in once picked, the row lit in saffron. */
function OptionRow({ on, multi, label, description, tone, dim, onPress }: { on: boolean; multi: boolean; label: string; description: string; tone: QuestionTone; /** Another option was just picked and is being shown: this one steps back. */ dim: boolean; onPress: () => void }) {
  const colors = useColors();
  const l = look(colors, tone);
  const sel = useRef(new Animated.Value(on ? 1 : 0)).current;
  const fade = useRef(new Animated.Value(dim ? 0.45 : 1)).current;
  useEffect(() => {
    if (skips()) sel.setValue(on ? 1 : 0);
    else Animated.timing(sel, { toValue: on ? 1 : 0, duration: 180, useNativeDriver: false }).start();
  }, [on, sel]);
  useEffect(() => run(fade, dim ? 0.45 : 1, 240), [dim, fade]);
  const recommended = RECOMMENDED.test(label);
  const words = label.replace(RECOMMENDED, "");
  return (
    <PressScale accessibilityRole={multi ? "checkbox" : "radio"} accessibilityLabel={recommended ? `${words}, Claude's pick` : words} accessibilityHint={description || undefined} accessibilityState={{ selected: on, checked: on }} onPress={onPress} haptic="select" scaleTo={0.985}>
      <Animated.View style={{ opacity: fade }}>
        <Animated.View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, minHeight: 62, borderRadius: 20, borderWidth: 1.5, borderColor: on ? colors.hi : "transparent", backgroundColor: sel.interpolate({ inputRange: [0, 1], outputRange: [l.choice, l.on] }) }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="body" tone={l.text} style={{ fontWeight: "700", fontSize: 18, lineHeight: 22 }}>
              {words}
            </Txt>
            {!!description && (
              <Txt variant="small" tone={l.sub} style={{ fontSize: 13, lineHeight: 17, color: on && colors.isDark ? SELECTED_SUB : colors.isDark ? QUIET : undefined }}>
                {description}
              </Txt>
            )}
          </View>
          {/* The board marks the answer picked with a saffron dot (Claude's pick has one too, before anything is picked). */}
          {on ? (
            <PopIn style={{ alignSelf: "center" }}>
              <PickDot />
            </PopIn>
          ) : recommended ? (
            <PickDot />
          ) : null}
        </Animated.View>
      </Animated.View>
    </PressScale>
  );
}

/** One answer as a tile, two across: its words big, the line under it small, Claude's pick dotted in the corner; lit in saffron once picked. */
function OptionTile({ on, multi, label, description, tone, dim, onPress }: { on: boolean; multi: boolean; label: string; description: string; tone: QuestionTone; dim: boolean; onPress: () => void }) {
  const colors = useColors();
  const l = look(colors, tone);
  const fade = useRef(new Animated.Value(dim ? 0.45 : 1)).current;
  useEffect(() => run(fade, dim ? 0.45 : 1, 240), [dim, fade]);
  const recommended = RECOMMENDED.test(label);
  const words = label.replace(RECOMMENDED, "");
  return (
    <PressScale accessibilityRole={multi ? "checkbox" : "radio"} accessibilityLabel={recommended ? `${words}, Claude's pick` : words} accessibilityHint={description || undefined} accessibilityState={{ selected: on, checked: on }} onPress={onPress} haptic="select" scaleTo={0.97} style={{ flex: 1 }}>
      <Animated.View style={{ opacity: fade, height: 104, padding: 14, gap: 8, justifyContent: "space-between", borderRadius: 22, borderWidth: 1.5, borderColor: on ? colors.hi : "transparent", backgroundColor: on ? l.on : l.choice }}>
        {(recommended || on) && <PickDot style={{ position: "absolute", top: 14, right: 14 }} />}
        <Txt variant="body" tone={l.text} style={{ fontWeight: "700", fontSize: 19, lineHeight: 23, paddingRight: recommended || on ? 14 : 0 }}>
          {words}
        </Txt>
        {!!description && (
          <Txt variant="small" tone={l.sub} numberOfLines={3} style={{ fontSize: 13, lineHeight: 17, color: on && colors.isDark ? SELECTED_SUB : colors.isDark ? QUIET : undefined }}>
            {description}
          </Txt>
        )}
      </Animated.View>
    </PressScale>
  );
}

/**
 * One answer of the recap as the QuestionRecap board draws it: a card with the question's short name, what was chosen under it
 * (big, or as saffron chips when several were), and a chevron; a tap goes back to change it.
 */
function RecapRow({ question, header, answers, tone, disabled, onPress }: { question: string; header: string; answers: string[]; tone: QuestionTone; disabled: boolean; onPress: () => void }) {
  const colors = useColors();
  const l = look(colors, tone);
  const said = answers.map((a) => a.replace(RECOMMENDED, ""));
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={`${question}: ${said.join(", ") || "no answer yet"}. Change it`} disabled={disabled} onPress={onPress} haptic="select" scaleTo={0.985}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 22, backgroundColor: l.choice }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="small" tone={l.sub} numberOfLines={2} style={{ fontSize: 13, lineHeight: 17, color: colors.isDark ? QUIET : undefined }}>
            {header || question}
          </Txt>
          {said.length > 1 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {said.map((a) => (
                <View key={a} style={{ height: 30, paddingHorizontal: 12, justifyContent: "center", borderRadius: 999, backgroundColor: colors.isDark ? SELECTED_DARK : colors.hiSoft }}>
                  <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: colors.isDark ? colors.hi : colors.ink }}>
                    {a}
                  </Txt>
                </View>
              ))}
            </View>
          ) : (
            <Txt variant="body" tone={said.length ? l.text : l.sub} style={{ fontSize: said.length ? 19 : 17, lineHeight: said.length ? 24 : 22, fontWeight: said.length ? "700" : "400", fontStyle: said.length ? "normal" : "italic" }}>
              {said[0] ?? "No answer yet"}
            </Txt>
          )}
        </View>
        <On color={colors.isDark ? "#6e6e73" : colors.ink3} />
      </View>
    </PressScale>
  );
}

/** The next layout change (the panel growing or shrinking to the question coming in) glides there instead of jumping. */
function glideNextLayout() {
  if (skips()) return;
  LayoutAnimation.configureNext({ duration: STEP_IN_MS, update: { type: LayoutAnimation.Types.easeOut } });
}

/**
 * Claude's questions as the Claude app asks them, one at a time: "Claude is asking" with "1 of 3" and arrows, the question, its
 * options as numbered rows of one list, and a last row to write your own answer; Skip and Next under them. Picking an option of a
 * question with one answer holds it lit for a beat (the others dimming), then moves on, the question fading away as the next
 * eases in from the side and the panel's height gliding to it; a pick-any question, or something typed, moves on from Next (or
 * the keyboard's return). After the last comes a recap: each question with what you chose (a tap goes back to change it), and
 * Send. Nothing goes until Send. The arrows go back to an earlier question with its answer kept, and on again to one reached.
 *
 * Used where the chat's message box was (`paper`), and on the full-screen decision (`night`). `onSend` and `onSkip` may be called
 * again after a send fails (`busy` goes back to false); the caller keeps a second press from sending twice.
 */
export function QuestionAsk({ questions, who = "Claude", tone, busy = false, kicker = true, onSend, onSkip, maxListHeight, onStepped }: { questions: Question[]; who?: string; tone: QuestionTone; busy?: boolean; /** "Claude is asking" over the question (the full screen has its own title that says so). */ kicker?: boolean; onSend: (answers: Record<string, string>) => void; onSkip: () => void; /** The options scroll past this height (where the message box was, so the chat stays in view). */ maxListHeight?: number; /** A new question is shown: the full screen goes back to its top. */ onStepped?: () => void }) {
  const colors = useColors();
  const body = useBody();
  const l = look(colors, tone);
  const [chosen, setPicks] = useState<Record<string, string[]>>({});
  // "Pre-select Claude's pick" (Settings > Questions): a question not yet answered has Claude's recommended answer picked; a tap
  // on it goes on, a tap on another changes it.
  const preselect = usePreselectPick();
  const picks: Record<string, string[]> = preselect ? { ...claudesPicks(questions), ...chosen } : chosen;
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);
  // The furthest question reached (the recap is one past the last): the arrows go back and forth up to it.
  const [reached, setReached] = useState(0);
  const [stepBack, setStepBack] = useState(false);
  // A pick being shown before the panel moves on: the other options dim, and nothing else is picked meanwhile.
  const [settling, setSettling] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Tiles: the "Something else" tile opened to its field.
  const [writing, setWriting] = useState(false);
  const layout = useQuestionLayout();
  const leave = useRef(new Animated.Value(1)).current;
  const moving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopMoving = () => {
    if (moving.current) clearTimeout(moving.current);
    moving.current = null;
    setSettling(false);
  };
  useEffect(
    () => () => {
      if (moving.current) clearTimeout(moving.current);
    },
    [],
  );

  const many = questions.length > 1;
  // Past the last question: the recap of what was chosen, with Send.
  const recap = questions.length > 0 && step >= questions.length;
  const at = recap ? questions.length : Math.min(step, Math.max(questions.length - 1, 0));
  const last = at === questions.length - 1;
  const q = recap ? undefined : questions[at];

  // To question `to` (or the recap): the one shown fades away the way it is going first (at once when motion is reduced).
  const goTo = (to: number) => {
    stopMoving();
    setStepBack(to < at);
    const swap = () => {
      glideNextLayout();
      setLeaving(false);
      setSettling(false);
      setStep(to);
      setWriting(!!typed[questions[to]?.question ?? ""]?.trim());
      setReached((r) => Math.max(r, to));
      leave.setValue(1);
      onStepped?.();
    };
    if (skips()) return swap();
    setLeaving(true);
    Animated.timing(leave, { toValue: 0, duration: LEAVE_MS, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(() => swap());
  };
  // On from the question shown: to the next, or, from the last, to the recap (or to the first still unanswered, if one is).
  const onward = (p: Record<string, string[]>, t: Record<string, string>) => {
    if (!last) return goTo(at + 1);
    const waiting = questions.findIndex((x) => !hasAnswer(x, p, t));
    goTo(waiting === -1 ? questions.length : waiting);
  };

  if (questions.length === 0) {
    return (
      <View style={{ gap: 12 }}>
        <Txt variant="body" tone={l.sub}>
          {who} asked something Lantern couldn't read. Skip it, and answer in the chat instead.
        </Txt>
        <Button label="Skip" kind={l.skip} disabled={busy} onPress={onSkip} />
      </View>
    );
  }

  // A pick: a question with one answer moves on once the pick has been seen; one where several can be picked waits for Next.
  const toggle = (label: string) => {
    if (!q || leaving) return;
    const now = picks[q.question] ?? [];
    const nextPicks = { ...picks, [q.question]: q.multiSelect ? (now.includes(label) ? now.filter((x) => x !== label) : [...now, label]) : [label] };
    const nextTyped = { ...typed, [q.question]: "" };
    setPicks(nextPicks);
    setTyped(nextTyped);
    if (q.multiSelect || busy) return;
    stopMoving();
    setSettling(true);
    moving.current = setTimeout(() => onward(nextPicks, nextTyped), PICK_BEAT_MS);
  };

  const allReady = !!answersFrom(questions, picks, typed);
  let listCap = maxListHeight;
  const scrolls = (rows: ReactNode) =>
    listCap ? (
      <ScrollView style={{ maxHeight: listCap }} keyboardShouldPersistTaps="handled" bounces={false}>
        {rows}
      </ScrollView>
    ) : (
      rows
    );

  let shown: ReactNode;
  let primary: ReactNode;
  if (q) {
    const picked = picks[q.question] ?? [];
    const own = typed[q.question] ?? "";
    const ready = hasAnswer(q, picks, typed);
    const tiles = layout === "tiles" && fitsTiles(q.options);
    const ownField = (focus: boolean) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, minHeight: 52, borderRadius: 20, borderWidth: 1.5, borderStyle: own.trim() ? "solid" : "dashed", borderColor: own.trim() ? colors.hi : tone === "night" ? colors.nightLine : colors.shapeStrong, backgroundColor: own.trim() ? l.on : "transparent", opacity: (settling || leaving) && !own.trim() ? 0.45 : 1 }}>
              <Pencil color={colors.isDark ? QUIET : colors.ink2} />
              <TextInput
                accessibilityLabel="Something else"
                value={own}
                editable={!busy}
                onChangeText={(t) => {
                  // Writing your own answer: a pick that was about to move on waits.
                  stopMoving();
                  setTyped((s) => ({ ...s, [q.question]: t }));
                }}
                placeholder="Something else"
                placeholderTextColor={colors.isDark ? QUIET : colors.ink2}
                returnKeyType="next"
                onSubmitEditing={() => own.trim() && onward(picks, typed)}
                autoFocus={focus}
                style={{ flex: 1, color: l.input, paddingVertical: 12, fontSize: own ? body.fontSize : 18, lineHeight: own ? undefined : 22, fontWeight: own ? "400" : "700" }}
              />
            </View>
    );
    // The tiles as two columns of equal width, the "Something else" tile the last cell (until it opens to its field).
    const cells: ReactNode[] = q.options.map((o) => {
      const on = picked.includes(o.label) && !own.trim();
      return <OptionTile key={o.label} on={on} dim={(settling || leaving) && !on} multi={q.multiSelect} label={o.label} description={o.description} tone={tone} onPress={() => toggle(o.label)} />;
    });
    if (!writing)
      cells.push(
        <PressScale key="something-else" accessibilityRole="button" accessibilityLabel="Write your own answer" onPress={() => setWriting(true)} haptic="select" scaleTo={0.97} style={{ flex: 1 }}>
          <View style={{ height: 104, padding: 14, gap: 8, justifyContent: "space-between", borderRadius: 22, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.isDark ? "#48484a" : colors.shapeStrong, opacity: settling || leaving ? 0.45 : 1 }}>
            <Pencil color={colors.isDark ? QUIET : colors.ink2} size={22} />
            <Txt variant="body" tone={l.sub} style={{ fontWeight: "700", fontSize: 19, lineHeight: 23, color: colors.isDark ? QUIET : undefined }}>
              Something else
            </Txt>
          </View>
        </PressScale>,
      );
    const tileRows: ReactNode[][] = [];
    for (let i = 0; i < cells.length; i += 2) tileRows.push(cells.slice(i, i + 2));
    // The tiles are never cut by the list's height when they fit the screen at all: their own height is the least it allows.
    const tilesHeight = tileRows.length * 104 + (tileRows.length - 1) * 10 + (writing ? 62 + 10 : 0);
    listCap = tiles && maxListHeight ? Math.max(maxListHeight, tilesHeight) : maxListHeight;
    // The board has no buttons under a question: a pick moves on. Next shows only where it is needed, for a pick-any question
    // or a written answer.
    primary = q.multiSelect || own.trim() ? <Button label="Next" kind="hi" disabled={!ready || busy || leaving} onPress={() => onward(picks, typed)} /> : null;
    // A long question is set smaller, so it reads as a paragraph and leaves the answers room.
    const long = q.question.length > LONG_QUESTION;
    // The question scrolls with its answers: a long one can't push the panel past the top of the screen.
    shown = scrolls(
      <View style={{ gap: 18 }}>
        <Txt variant="heading" tone={l.text} accessibilityRole="header" style={{ fontSize: long ? 20 : 26, lineHeight: long ? 26 : 31, letterSpacing: long ? 0 : -0.2, fontWeight: "700", marginHorizontal: 4 }}>
          {q.question}
        </Txt>
        {tiles ? (
            <View style={{ gap: 10 }}>
              <View testID="answer-tiles" accessibilityRole="radiogroup" accessibilityLabel="Answers" style={{ gap: 10 }}>
                {tileRows.map((row, i) => (
                  <View key={i} style={{ flexDirection: "row", gap: 10 }}>
                    {row}
                    {row.length < 2 && <View style={{ flex: 1 }} />}
                  </View>
                ))}
              </View>
              {writing && ownField(true)}
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              {q.options.map((o) => {
                const on = picked.includes(o.label) && !own.trim();
                return <OptionRow key={o.label} on={on} dim={(settling || leaving) && !on} multi={q.multiSelect} label={o.label} description={o.description} tone={tone} onPress={() => toggle(o.label)} />;
              })}
              {ownField(false)}
            </View>
          )}
      </View>,
    );
  } else {
    // As the recap board has it: a round pencil (back to the first question, to change the answers) beside a wide saffron Send.
    primary = (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 6 }}>
        <PressScale accessibilityRole="button" accessibilityLabel="Change the answers" disabled={busy || leaving} onPress={() => goTo(0)} haptic="select" scaleTo={0.92} style={{ width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: colors.isDark ? "#7676803d" : colors.wash }}>
          <Pencil color={colors.ink} />
        </PressScale>
        <View style={{ flex: 1 }}>
          <Button
            label="Send"
            accessibilityLabel={many ? "Send answers" : "Send answer"}
            kind="hi"
            disabled={!allReady || busy || leaving}
            onPress={() => {
              const all = answersFrom(questions, picks, typed);
              if (all) {
                stopMoving();
                onSend(all);
              }
            }}
          />
        </View>
      </View>
    );
    shown = (
      <View accessibilityLabel={many ? "Check your answers" : "Check your answer"} style={{ gap: 12 }}>
        {scrolls(
          <View testID="question-recap" style={{ gap: 12 }}>
            {questions.map((x, i) => (
              <RecapRow key={x.question} question={x.question} header={x.header} answers={typed[x.question]?.trim() ? [typed[x.question].trim()] : picks[x.question] ?? []} tone={tone} disabled={busy || leaving} onPress={() => goTo(i)} />
            ))}
          </View>,
        )}
      </View>
    );
  }

  return (
    <View style={{ gap: 18 }}>
      {/* The board's progress: a bar a question, saffron up to the one shown, all green at the recap. A bar reached already goes back
          to its question. Skip sits quietly at its end (the board has no Skip; a question can still be declined). */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 6 }}>
        <View testID="question-steps" style={{ flex: 1, flexDirection: "row", gap: 4 }}>
          {many &&
            questions.map((x, i) => (
              <PressScale key={x.question} accessibilityRole="button" accessibilityLabel={`Question ${i + 1} of ${questions.length}`} accessibilityState={{ selected: i === at && !recap, disabled: i > reached || busy || leaving }} disabled={i > reached || busy || leaving} onPress={() => i !== at && goTo(i)} hitSlop={{ top: 14, bottom: 14 }} scaleTo={1} style={{ flex: 1 }}>
                <View style={{ height: 4, borderRadius: 2, backgroundColor: recap ? colors.go : i <= at ? colors.hi : tone === "night" ? colors.nightLine : colors.isDark ? "#39393d" : colors.shapeStrong }} />
              </PressScale>
            ))}
        </View>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel="Skip"
          accessibilityHint={`Tells ${who} you won't answer`}
          disabled={busy}
          onPress={() => {
            stopMoving();
            onSkip();
          }}
          hitSlop={10}
          scaleTo={0.94}
        >
          <Txt variant="small" tone={l.sub} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
            Skip
          </Txt>
        </PressScale>
      </View>
      {/* One question at a time: the one shown drifts out the way it is going as the next eases in from the other side. */}
      <Animated.View key={at} testID="question-step" style={{ opacity: leave, transform: [{ translateX: leave.interpolate({ inputRange: [0, 1], outputRange: [stepBack ? 6 : -6, 0] }) }] }}>
        <StepIn back={stepBack}>{shown}</StepIn>
      </Animated.View>
      {primary}
    </View>
  );
}
