import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { PanResponder, ScrollView, Text, TextInput, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Eyebrow, Num, Segmented, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { Sheet, SheetPill } from "../ui/Sheet";
import { CODE_GROUND, tokenColour } from "../ui/Markdown";
import { Dots } from "../ui/skeleton";
import { fonts, radius, space, useColors } from "../ui/theme";
import { highlight } from "../view/highlight";
import { CODE_LANGS, fenced, guessLang, langOfPath, nameAndDir } from "../view/addCode";

/** How the sheet asks the Mac for a chat's files: found by name, read as text. */
export interface CodeFiles {
  find: (query: string) => Promise<string[]>;
  read: (path: string) => Promise<string>;
}

/** A line's height in the file's view: one line each (a long one runs off to the right), so a drag can count lines by it. */
// As the AddCode board draws a file's lines: 22 points apart (the dot's drag reads whole rows of this).
const ROW = 22;

/** A sheet of paper with its corner turned, for a file. */
function FileMark({ color }: { color: string }) {
  return (
    <Svg width={12} height={14} viewBox="0 0 12 14" accessibilityElementsHidden>
      <Path d="M1 1h6l4 4v8H1z" fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
    </Svg>
  );
}

/** A file's lines with a number each, to pick some: a tap picks a line, a tap on another picks the lines between, and the saffron dot at the foot of what is picked drags it longer or shorter. */
function LinePicker({ text, lang, pick, onPick }: { text: string; lang: string; pick: { start: number; end: number } | null; onPick: (p: { start: number; end: number } | null) => void }) {
  const colors = useColors();
  const lines = useMemo(() => highlight(text, lang), [text, lang]);
  
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // The drag of the dot: where the pick ended when it began, and the lines it has moved by since.
  const from = useRef<{ start: number; end: number } | null>(null);
  const pickNow = useRef(pick);
  pickNow.current = pick;
  const drag = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          from.current = pickNow.current;
        },
        onPanResponderMove: (_e, g) => {
          const p = from.current;
          if (!p) return;
          const end = Math.min(lines.length, Math.max(p.start, p.end + Math.round(g.dy / ROW)));
          if (end !== pickNow.current?.end) onPick({ start: p.start, end });
        },
      }),
    [lines.length, onPick],
  );
  // A file opened already picked (from the Mac) shows its pick.
  useEffect(() => {
    if (pick) scroll.current?.scrollTo({ y: Math.max(0, (pick.start - 4) * ROW), animated: false });
    // Only when the file opens.
  }, [text]);
  return (
    <ScrollView ref={scroll} testID="file-lines" style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 0 }}>
      {lines.map((line, i) => {
        const n = i + 1;
        const on = !!pick && n >= pick.start && n <= pick.end;
        const words = line.map((t) => t.text).join("");
        return (
          <View key={i}>
            <PressScale
              accessibilityRole="button"
              accessibilityLabel={`Line ${n}: ${words}`}
              accessibilityState={{ selected: on }}
              onPress={() => {
                // A tap on a picked line alone unpicks it; with one line picked, a tap elsewhere picks the lines between.
                if (pick && pick.start === n && pick.end === n) return onPick(null);
                if (pick && pick.start === pick.end) return onPick({ start: Math.min(pick.start, n), end: Math.max(pick.start, n) });
                onPick({ start: n, end: n });
              }}
              haptic="select"
              scaleTo={1}
              style={{ flexDirection: "row", alignItems: "center", height: ROW, paddingRight: 0, borderLeftWidth: 3, borderLeftColor: on ? colors.hi : "transparent", backgroundColor: on ? (colors.isDark ? "#f2b7051f" : colors.hiSoft) : "transparent" }}
            >
              <Text accessibilityElementsHidden style={{ width: 44, paddingRight: 10, textAlign: "right", fontFamily: fonts.mono, fontSize: 13, color: on ? colors.hi : colors.isDark ? "#48484a" : colors.ink3 }}>
                {n}
              </Text>
              <Text numberOfLines={1} style={{ flex: 1, fontFamily: fonts.mono, fontSize: 13, color: colors.isDark ? "#d1d1d6" : colors.ink }}>
                {line.map((t, j) => {
                  // As the board draws it: a name called is bold and white, a number has no colour of its own.
                  const call = t.kind === "call";
                  const c = call ? colors.ink : t.kind === "number" ? undefined : tokenColour(t.kind, colors);
                  return c ? (
                    <Text key={j} style={{ color: c, fontStyle: t.kind === "comment" ? "italic" : "normal", fontWeight: call ? "700" : "400" }}>
                      {t.text}
                    </Text>
                  ) : (
                    t.text
                  );
                })}
              </Text>
            </PressScale>
            {/* The dot at the foot of what is picked, to drag. */}
            {pick && n === pick.end && (
              <View {...drag.panHandlers} accessibilityRole="adjustable" accessibilityLabel="Last line picked" accessibilityValue={{ text: `Line ${pick.end}` }} accessibilityActions={[{ name: "increment" }, { name: "decrement" }]} onAccessibilityAction={(e) => onPick({ start: pick.start, end: e.nativeEvent.actionName === "increment" ? Math.min(lines.length, pick.end + 1) : Math.max(pick.start, pick.end - 1) })} hitSlop={14} style={{ position: "absolute", left: 25, bottom: -9, width: 18, height: 18, borderRadius: 9, backgroundColor: colors.hi, borderWidth: 3, borderColor: colors.isDark ? CODE_GROUND : colors.paper, zIndex: 2 }} />
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

/**
 * Saffron & Ink's "Add code", from the message box's +, as the AddCode board draws it: Close and the title, then Paste (code
 * typed or pasted on the code card's own dark ground, its language guessed until one is picked) or From a file (a file of the
 * chat's folder, found by name, and lines of it picked), and a saffron button that puts it above the box as a code card, sent as
 * a fenced block with the message. From a file is only offered when the Mac sends files (`files`).
 */
export function AddCodeSheet({ onAdd, onClose, files, start = "paste" }: { onAdd: (block: string) => void; onClose: () => void; files?: CodeFiles; start?: "paste" | "file" }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<"paste" | "file">(files ? start : "paste");
  const [code, setCode] = useState("");
  // The language picked, or null while it is guessed from the code.
  const [picked, setPicked] = useState<string | null>(null);
  const lang = picked ?? guessLang(code);
  // From a file: what is searched, what was found, the file open, and the lines picked.
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [pick, setPick] = useState<{ start: number; end: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!files || tab !== "file" || path) return;
    const q = query.trim();
    if (!q) return setFound(null);
    let live = true;
    const t = setTimeout(() => {
      files.find(q).then(
        (paths) => {
          if (live) setFound(paths);
        },
        (e: Error) => {
          if (live) setProblem(e.message || "Your Mac didn't answer.");
        },
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [files, tab, path, query]);
  const open = (p: string) => {
    if (!files) return;
    setPath(p);
    setText(null);
    setPick(null);
    setProblem(null);
    files.read(p).then(setText, (e: Error) => setProblem(e.message || "That file didn't come through."));
  };
  const fileLines = text?.split("\n") ?? [];
  const fileReady = tab === "file" && !!path && !!text && !!pick;
  const ready = tab === "paste" ? code.trim().length > 0 : fileReady;
  // The button's words, and the range of lines after them (set in the number face, as the board has it).
  const range = tab === "file" && pick ? (pick.start === pick.end ? `${pick.start}` : `${pick.start}–${pick.end}`) : null;
  const words = tab === "file" ? (pick ? (pick.start === pick.end ? "Add line" : "Add lines") : "Pick lines to add") : "Add code";
  const label = range ? `${words} ${range}` : words;
  const add = (close: () => void) => {
    if (tab === "file" && path && pick) onAdd(fenced(fileLines.slice(pick.start - 1, pick.end).join("\n"), langOfPath(path), { path, start: pick.start, end: pick.end }));
    else onAdd(fenced(code, lang));
    close();
  };
  return (
    <Sheet size="large" onClose={onClose}>
      {(close, scroll) => (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14 }}>
            <SheetPill label="Close" onPress={close} />
            <Txt variant="body" accessibilityRole="header" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
              Add code
            </Txt>
          </View>
          {files && (
            <View style={{ paddingHorizontal: 16, paddingBottom: 14 }}>
              <Segmented height={32} muted label="Where the code comes from" value={tab} options={[{ id: "paste", label: "Paste" }, { id: "file", label: "From a file" }]} onChange={setTab} />
            </View>
          )}
          {tab === "paste" ? (
            <ScrollView ref={scroll} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 2, paddingBottom: space.lg, gap: 14 }}>
              <View style={{ borderRadius: 22, backgroundColor: colors.isDark ? CODE_GROUND : colors.raised, borderWidth: 1, borderColor: colors.isDark ? "#ffffff1a" : colors.rule, padding: 14, gap: 8 }}>
                <Txt variant="eyebrow" style={{ color: colors.hi }}>
                  {lang ? CODE_LANGS.find((l) => l.id === lang)?.label ?? lang : "Plain text"}
                  {picked === null && lang ? " · guessed" : ""}
                </Txt>
                <TextInput
                  accessibilityLabel="Code to add"
                  value={code}
                  onChangeText={setCode}
                  multiline
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  autoComplete="off"
                  smartInsertDelete={false}
                  placeholder="Paste or type code"
                  placeholderTextColor={colors.ink3}
                  selectionColor={colors.hi}
                  style={{ minHeight: 200, color: colors.isDark ? "#d1d1d6" : colors.ink, fontFamily: fonts.mono, fontSize: 14, lineHeight: 20, textAlignVertical: "top", padding: 0 }}
                />
              </View>
              <View style={{ gap: 8 }}>
                <Eyebrow style={{ marginLeft: 4 }}>Language</Eyebrow>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {CODE_LANGS.map((l) => {
                    const on = l.id === lang;
                    return (
                      <PressScale key={l.id || "plain"} accessibilityRole="radio" accessibilityLabel={l.label} accessibilityState={{ selected: on, checked: on }} onPress={() => setPicked(l.id)} haptic="select" scaleTo={0.94} style={{ minHeight: 36, paddingHorizontal: 14, justifyContent: "center", borderRadius: radius.pill, borderWidth: 1.5, borderColor: on ? colors.hi : "transparent", backgroundColor: on ? (colors.isDark ? `${colors.hi}2e` : colors.hiSoft) : colors.raised }}>
                        <Txt variant="small" style={{ fontWeight: on ? "700" : "500" }}>
                          {l.label}
                        </Txt>
                      </PressScale>
                    );
                  })}
                </View>
              </View>
            </ScrollView>
          ) : (
            <View style={{ flex: 1, gap: 14 }}>
              {path ? (
                <PressScale accessibilityRole="button" accessibilityLabel={`${path}. Pick another file`} onPress={() => setPath(null)} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 40, marginHorizontal: 16, paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.isDark ? colors.raised : colors.wash }}>
                  <FileMark color={colors.isDark ? "#9a9aa1" : colors.ink2} />
                  <Txt variant="body" numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, lineHeight: 20 }}>
                    {nameAndDir(path).name}
                  </Txt>
                  <Txt variant="small" tone="ink2" numberOfLines={1} style={{ flex: 1, textAlign: "right", fontSize: 13, lineHeight: 18, color: colors.isDark ? "#9a9aa1" : undefined }}>
                    {nameAndDir(path).dir}
                  </Txt>
                </PressScale>
              ) : (
                <TextInput
                  accessibilityLabel="Find a file"
                  value={query}
                  onChangeText={setQuery}
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  placeholder="Find a file by its name"
                  placeholderTextColor={colors.ink3}
                  selectionColor={colors.hi}
                  style={{ height: 40, marginHorizontal: 16, paddingHorizontal: 12, paddingVertical: 0, borderRadius: 12, backgroundColor: colors.isDark ? colors.raised : colors.wash, color: colors.ink, fontSize: 15 }}
                />
              )}
              {problem && (
                <Txt variant="small" tone="stop" accessibilityRole="alert" style={{ marginHorizontal: 20 }}>
                  {problem}
                </Txt>
              )}
              {!path && (
                <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 2 }}>
                  {found?.length === 0 && (
                    <Txt variant="small" tone="ink2" style={{ marginHorizontal: 4, marginTop: 6 }}>
                      No file of this chat's folder is called that.
                    </Txt>
                  )}
                  {found?.map((p) => {
                    const { name, dir } = nameAndDir(p);
                    return (
                      <PressScale key={p} accessibilityRole="button" accessibilityLabel={p} onPress={() => open(p)} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 6 }}>
                        <FileMark color={colors.ink3} />
                        <Txt variant="body" numberOfLines={1} style={{ flexShrink: 1, fontSize: 17, lineHeight: 22 }}>
                          {name}
                        </Txt>
                        <Txt variant="small" tone="ink3" numberOfLines={1} style={{ flex: 1, textAlign: "right", fontSize: 14, lineHeight: 18 }}>
                          {dir}
                        </Txt>
                      </PressScale>
                    );
                  })}
                </ScrollView>
              )}
              {path && (
                <>
                  <Txt variant="small" tone="ink2" style={{ marginHorizontal: 16, fontSize: 13, lineHeight: 18, color: colors.isDark ? "#9a9aa1" : undefined }}>
                    Tap a line, then drag to pick more.
                  </Txt>
                  <View style={{ flex: 1, marginHorizontal: 8, paddingTop: 10, paddingBottom: 10, paddingRight: 12, borderRadius: 22, overflow: "hidden", backgroundColor: colors.isDark ? "#000000" : colors.card }}>
                    {text === null && !problem ? (
                      <View style={{ padding: 20 }}>
                        <Dots />
                      </View>
                    ) : (
                      text !== null && <LinePicker text={text} lang={langOfPath(path)} pick={pick} onPick={setPick} />
                    )}
                  </View>
                </>
              )}
            </View>
          )}
          <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: Math.max(insets.bottom, 16) }}>
            <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !ready }} disabled={!ready} opacity={ready ? 1 : 0.45} onPress={() => add(close)} haptic="select" scaleTo={0.97} style={{ height: 50, flexDirection: "row", gap: 6, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.hi }}>
              <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600", color: "#1a1712" }}>
                {words}
              </Txt>
              {range && (
                <Num size={17} color="#1a1712">
                  {range}
                </Num>
              )}
            </PressScale>
          </View>
        </View>
      )}
    </Sheet>
  );
}
