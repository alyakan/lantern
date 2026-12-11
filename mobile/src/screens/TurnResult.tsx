/**
 * What a turn did, as Saffron & Ink shows it: one small pill under the turn (a check and "312 passed" in green, how many files,
 * and +/− in their colours; a failure in coral), and the half sheet it opens, "What this turn did": the tests in numbers with
 * the command that ran them, each file changed with its counts (a tap opens its diff), and Open all changes.
 */
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Eyebrow, Num, Txt } from "../ui/components";
import { Chevron } from "../ui/Chevron";
import { PressScale } from "../ui/motion";
import { Sheet, SheetBar } from "../ui/Sheet";
import { fonts, MIN_TARGET, radius, space, useColors } from "../ui/theme";
import type { TurnResult } from "../view/timeline";

/** A filled circle with a check (passed) or a bang (failed), the turn's mark. */
export function ResultMark({ bad, size = 14 }: { bad: boolean; size?: number }) {
  const colors = useColors();
  return (
    <View accessibilityElementsHidden style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bad ? colors.stop : colors.go, alignItems: "center", justifyContent: "center" }}>
      {bad ? (
        <View style={{ alignItems: "center", gap: size * 0.08 }}>
          <View style={{ width: size * 0.13, height: size * 0.36, borderRadius: size, backgroundColor: colors.paper }} />
          <View style={{ width: size * 0.13, height: size * 0.13, borderRadius: size, backgroundColor: colors.paper }} />
        </View>
      ) : (
        <View style={{ width: size * 0.5, height: size * 0.28, marginTop: -size * 0.1, borderLeftWidth: size * 0.12, borderBottomWidth: size * 0.12, borderColor: colors.paper, transform: [{ rotate: "-45deg" }] }} />
      )}
    </View>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How a result reads to a screen reader: "312 tests passed, 2 files changed, 48 lines added, 12 removed". */
export function resultLabel(r: TurnResult): string {
  const added = r.files.reduce((n, f) => n + f.added, 0);
  const removed = r.files.reduce((n, f) => n + f.removed, 0);
  return [
    r.tests ? (r.tests.failed > 0 ? `${r.tests.failed} failed, ${r.tests.passed} passed` : `${plural(r.tests.passed, "test")} passed`) : null,
    r.files.length ? `${plural(r.files.length, "file")} changed, ${plural(added, "line")} added, ${removed} removed` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Whether a result has anything to show. */
export const hasResult = (r: TurnResult) => !!r.tests || r.files.length > 0;

/** The pill: tests, then files and their lines. Nothing at all for a turn that neither tested nor changed anything. */
export function ResultPill({ result, onPress }: { result: TurnResult; onPress: () => void }) {
  const colors = useColors();
  if (!hasResult(result)) return null;
  const t = result.tests;
  const bad = !!t && t.failed > 0;
  const added = result.files.reduce((n, f) => n + f.added, 0);
  const removed = result.files.reduce((n, f) => n + f.removed, 0);
  const dot = (
    <Txt variant="small" tone="ink3" style={{ fontSize: 15 }}>
      ·
    </Txt>
  );
  return (
    <PressScale testID="result-pill" accessibilityRole="button" accessibilityLabel={resultLabel(result)} accessibilityHint="Shows what this turn did" onPress={onPress} haptic="select" scaleTo={0.95} hitSlop={{ top: 6, bottom: 6 }} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.card }}>
      {t && <ResultMark bad={bad} />}
      {t && (
        <Txt variant="small" style={{ fontSize: 15, fontWeight: "600", color: bad ? colors.stop : colors.go }}>
          <Num size={15} color={bad ? colors.stop : colors.go}>
            {bad ? t.failed : t.passed}
          </Num>
          {bad ? " failed" : " passed"}
        </Txt>
      )}
      {t && result.files.length > 0 && dot}
      {result.files.length > 0 && (
        <>
          <Num size={15}>{result.files.length}</Num>
          <Txt variant="small" tone="ink2" style={{ fontSize: 15 }}>
            {result.files.length === 1 ? "file" : "files"}
          </Txt>
          <Num size={15} color={colors.go}>
            +{added}
          </Num>
          <Num size={15} color={colors.stop}>
            −{removed}
          </Num>
        </>
      )}
      <View style={{ marginLeft: 2 }}>
        <Chevron open={false} size={6} />
      </View>
    </PressScale>
  );
}

/** A path as its file's name and the folder it is in ("connection.ts", "mobile/src/net"). */
function split(path: string): { name: string; folder: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { name: path, folder: "" } : { name: path.slice(i + 1), folder: path.slice(0, i) };
}

/** The half sheet a result pill opens. */
export function TurnSheet({ result, took, onFile, onAllFiles, onClose }: { result: TurnResult; /** How long the turn took ("41 s"), when known. */ took?: string | null; /** Opens one file's diff. */ onFile: (path: string) => void; /** Opens every change of the turn. */ onAllFiles: (paths: string[]) => void; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const t = result.tests;
  const bad = !!t && t.failed > 0;
  return (
    <Sheet onClose={onClose}>
      {(close, scroll) => (
        <View style={{ flexShrink: 1 }}>
          <View style={{ paddingTop: 6 }}>
            <SheetBar title="What this turn did" close={{ label: "Close", onPress: close }} inset={space.xl} />
          </View>
          <ScrollView ref={scroll} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.xl, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 18 }}>
            {t && (
              <View style={{ gap: 8 }}>
                <Eyebrow color={bad ? colors.stop : colors.go}>Tests</Eyebrow>
                <View testID="turn-tests" accessible accessibilityLabel={`${t.passed} passed, ${t.failed} failed${t.skipped ? `, ${t.skipped} skipped` : ""}${took ? `, in ${took}` : ""}`} style={{ backgroundColor: colors.raised, borderRadius: radius.block, paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", columnGap: 14 }}>
                    <Stat n={t.passed} label="passed" color={colors.go} strong />
                    <Stat n={t.failed} label="failed" color={t.failed ? colors.stop : undefined} strong={t.failed > 0} />
                    {t.skipped > 0 && <Stat n={t.skipped} label="skipped" />}
                    {!!took && <Took took={took} />}
                  </View>
                  {!!t.command && (
                    <Txt numberOfLines={2} style={{ fontFamily: fonts.mono, fontSize: 13, lineHeight: 18, color: colors.ink2 }}>
                      {t.command}
                    </Txt>
                  )}
                </View>
              </View>
            )}
            {result.files.length > 0 && (
              <View style={{ gap: 8 }}>
                <Eyebrow color={colors.working}>{`Changes · ${plural(result.files.length, "file")}`}</Eyebrow>
                <View style={{ backgroundColor: colors.raised, borderRadius: radius.block, overflow: "hidden" }}>
                  {result.files.map((f, i) => {
                    const { name, folder } = split(f.path);
                    return (
                      <View key={f.path}>
                        {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: 16 }} />}
                        <PressScale accessibilityRole="button" accessibilityLabel={`${f.path}, ${f.added} added, ${f.removed} removed`} accessibilityHint="Shows what changed in this file" onPress={() => onFile(f.path)} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 12, minHeight: MIN_TARGET }}>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Txt variant="small" numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
                              {name}
                            </Txt>
                            {!!folder && (
                              <Txt variant="small" tone="ink2" numberOfLines={1} style={{ lineHeight: 18 }}>
                                {folder}
                              </Txt>
                            )}
                          </View>
                          <Num size={15} color={colors.go}>
                            +{f.added}
                          </Num>
                          <Num size={15} color={colors.stop}>
                            −{f.removed}
                          </Num>
                          <Chevron open={false} size={6} />
                        </PressScale>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}
            {result.files.length > 1 && (
              <PressScale accessibilityRole="button" accessibilityLabel="Open all changes" onPress={() => onAllFiles(result.files.map((f) => f.path))} haptic="select" scaleTo={0.97} style={{ marginTop: "auto", minHeight: 48, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#7676803d" : "#7676801f", alignItems: "center", justifyContent: "center" }}>
                <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
                  Open all changes
                </Txt>
              </PressScale>
            )}
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}

/** A number and its word, as the sheet's tests line has them: "312 passed". */
/** How long the turn took as the board draws it beside the counts: each number as big as theirs, each unit small ("41 s",
 * "3 min 12 s"). */
function Took({ took }: { took: string }) {
  const parts = took.split(/(\d+)/).filter(Boolean);
  return (
    <Txt variant="small" tone="ink2" style={{ fontSize: 15 }}>
      {parts.map((p, i) =>
        /^\d+$/.test(p) ? (
          <Num key={i} size={22}>
            {p}
          </Num>
        ) : (
          <Txt key={i} variant="small" tone="ink2" style={{ fontSize: 15 }}>
            {p}
          </Txt>
        ),
      )}
    </Txt>
  );
}

function Stat({ n, label, color, strong = false }: { n: number; label: string; color?: string; strong?: boolean }) {
  return (
    <Txt variant="small" tone="ink2" style={{ fontSize: 15 }}>
      <Num size={22} color={color}>
        {n}
      </Num>
      <Txt variant="small" style={[{ fontSize: 15 }, color ? { color, fontWeight: strong ? "600" : "400" } : null]} tone={color ? undefined : "ink2"}>
        {` ${label}`}
      </Txt>
    </Txt>
  );
}
