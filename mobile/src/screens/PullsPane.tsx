import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Linking, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemotePullRow } from "../protocol/generated/RemotePullRow";
import type { RemotePulls } from "../protocol/generated/RemotePulls";
import type { RemotePullStep } from "../protocol/generated/RemotePullStep";
import { useController, useSyncPick } from "../shell/hooks";
import { Chevron } from "../ui/Chevron";
import { CommentIcon, PullIcon, StackIcon } from "../ui/PullIcons";
import { Button, Eyebrow, Num, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { SheetPill } from "../ui/Sheet";
import { DiffSkeleton } from "../ui/skeleton";
import { depth, radius, space, useColors } from "../ui/theme";
import { agoShort, keepPulls, keptPulls } from "../view/pullsKept";
import { pullNumber, stackPlace, thisChatsPull, withoutRow } from "../view/pullsMine";
import { FloatIcon } from "./ChangesPane";

type Tone = "stop" | "cobalt" | "ink2" | "go" | "ink3";

/** A row's tone, as the Mac's tab colours it: what is wrong, what is yours to do, waiting, ready, quiet. */
export function toneOf(tone: string): Tone {
  return ({ bad: "stop", you: "cobalt", wait: "ink2", ready: "go" } as Record<string, Tone>)[tone] ?? "ink3";
}

/** GitHub's own pages only: anything else in a list from the Mac is not opened. */
const openGitHub = (url: string | null) => {
  if (url?.startsWith("https://github.com/")) void Linking.openURL(url).catch(() => {});
};

/**
 * The chat's project's pull requests, as the Mac's Pull requests tab shows them (the Mac lays the list out; this draws it): yours,
 * those quiet for over a month (folded), and the reviews asked of you. A stack is one row that opens to its pull requests, top
 * first, down to the branch it merges into. A step's button asks the Mac to hand that step to a chat on the branch (or a new one);
 * only the step's key goes back, and the Mac finds the step again in its own list.
 */
export function PullsPane({ slot, onHide, hideLabel = "Hide", inSheet = false, title, head, float }: { slot: string; onHide: () => void; hideLabel?: string; inSheet?: boolean; title?: ReactNode; /** The phone sheet's own top (the chat's name, Close and the menu), in place of the pane's heading row. */ head?: ReactNode; float?: { floating: boolean; onToggle: () => void } }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { sync } = useController();
  const [got, setGot] = useState<{ data: RemotePulls; at: number } | null>(() => keptPulls(slot));
  const data = got?.data ?? null;
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // What each step said back ("Sent to …"), or why it couldn't, by its key; and the one being sent.
  const [said, setSaid] = useState<Record<string, { text: string; bad: boolean }>>({});
  const [sending, setSending] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const load = async (fresh: boolean) => {
    setLoading(true);
    try {
      const d = await sync.pulls(slot, fresh);
      if (!live.current) return;
      const next = { data: d, at: Date.now() };
      if (!d.empty) keepPulls(slot, next);
      setGot(next);
      setProblem(null);
    } catch (e) {
      if (live.current) setProblem((e as Error).message || "The pull requests didn't come through.");
    } finally {
      if (live.current) setLoading(false);
    }
  };
  useEffect(() => {
    setGot(keptPulls(slot));
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot]);

  const step = async (s: RemotePullStep) => {
    if (sending) return;
    setSending(s.key);
    try {
      const text = await sync.pullStep(slot, s.key);
      if (live.current) setSaid((m) => ({ ...m, [s.key]: { text, bad: false } }));
    } catch (e) {
      if (live.current) setSaid((m) => ({ ...m, [s.key]: { text: (e as Error).message || "That didn't go through.", bad: true } }));
    } finally {
      if (live.current) setSending(null);
    }
  };

  // A hairline, as the Mac's rows are divided: the rule colour, faded.
  const hairline = `${colors.rule}b3`;
  // On a phone (the sheet's own top given) the list is drawn as the board has it: a dot in each row's tone, bigger words, raised cards.
  const phone = !!head;
  // Ready to merge is yours to do: saffron, as the board draws it.
  const phoneTone = (tone: string) => ({ bad: colors.stop, you: colors.hi, wait: colors.working, ready: colors.hi } as Record<string, string>)[tone] ?? (colors.isDark ? "#48484a" : colors.ink3);
  // Your work says which pull request is this chat's (and where each sits in its stack); asked for once if the phone has none yet.
  const { work } = useSyncPick("pulls-work", (s) => ({ work: s.work }));
  useEffect(() => {
    if (phone && !work) void sync.refreshWork();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stepButton = (s: RemotePullStep) => (
    <View key={s.key} style={{ gap: 4, alignItems: "flex-start" }}>
      <PressScale accessibilityRole="button" accessibilityLabel={s.label} accessibilityState={{ disabled: !!sending, busy: sending === s.key }} disabled={!!sending} onPress={() => void step(s)} haptic="select" scaleTo={0.96} style={[{ minHeight: 34, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.shape, alignItems: "center", justifyContent: "center", opacity: sending && sending !== s.key ? 0.5 : 1 }, phone && { minHeight: 36, borderWidth: 0, backgroundColor: colors.isDark ? "#7676803d" : colors.wash }]}>
        <Txt variant="small" style={phone ? { fontSize: 15, lineHeight: 20, fontWeight: "600" } : { fontWeight: "500" }}>
          {sending === s.key ? "Sending…" : s.label}
        </Txt>
      </PressScale>
      {said[s.key] && (
        <Txt variant="tiny" tone={said[s.key].bad ? "stop" : "ink2"} accessibilityLiveRegion="polite">
          {said[s.key].text}
        </Txt>
      )}
    </View>
  );

  // The meta line as the Mac's: its parts, then where it stands in its tone. The dot ends a part, so a wrapped line never opens on one.
  const metaLine = (parts: string[], word: string, tone: string) => (
    <Txt variant="small" tone="ink2" style={phone ? { fontSize: 13, lineHeight: 18 } : undefined}>
      {parts.map((m) => (phone ? `${m} · ` : `${m}  ·  `)).join("")}
      {/* On a phone only a pull request that is ready or failing colours its word; every other state reads in the meta's own grey. */}
      <Txt variant="small" tone={toneOf(tone)} style={phone ? { fontSize: 13, lineHeight: 18, color: tone === "ready" || tone === "bad" ? phoneTone(tone) : colors.ink2 } : { fontWeight: "500" }}>
        {word}
      </Txt>
    </Txt>
  );

  const row = (r: RemotePullRow, last: boolean) => {
    const stack = r.rungs.length > 0;
    const isOpen = !!open[r.key];
    // "Stack of N" sits beside the chevron, as on the Mac (an older Mac also put it in the meta line).
    const meta = stack ? r.meta.filter((m) => !/^Stack of \d+$/.test(m)) : r.meta;
    const place = phone ? stackPlace(work, pullNumber(r)) : null;
    return (
      <View key={r.key} style={phone ? undefined : { borderBottomWidth: last ? 0 : 1, borderBottomColor: hairline }}>
        {/* The whole top of the row is one target: a stack opens and closes, a pull request opens on GitHub. */}
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={`${r.title}${r.name ? ` ${r.name}` : ""}${stack ? `, stack of ${r.rungs.length}` : ""}, ${r.word}`}
          accessibilityHint={stack ? (isOpen ? "Closes the stack" : "Opens the stack") : r.url ? "Opens it on GitHub" : undefined}
          accessibilityState={stack ? { expanded: isOpen } : undefined}
          onPress={() => (stack ? setOpen((m) => ({ ...m, [r.key]: !isOpen })) : openGitHub(r.url))}
          haptic="select"
          scaleTo={0.99}
          style={{ flexDirection: "row", alignItems: phone ? "center" : "flex-start", gap: 12, paddingTop: phone ? 12 : 16, paddingBottom: r.step && !(stack && isOpen) ? 10 : phone ? 12 : 16, paddingHorizontal: phone ? 14 : space.lg }}
        >
          {phone ? (
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: phoneTone(r.tone) }} />
          ) : (
            <View style={{ paddingTop: 3 }}>{stack ? <StackIcon color={colors.ink2} /> : <PullIcon color={colors.go} />}</View>
          )}
          <View style={{ flex: 1, minWidth: 0, gap: phone ? 0 : 6 }}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
              <Txt variant="body" numberOfLines={phone ? 1 : 3} style={[{ flex: 1, fontWeight: "600" }, phone && { fontSize: 15, lineHeight: 20 }]}>
                {r.name ? `${r.title} ${r.name}` : r.title}
              </Txt>
              {stack && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 3 }}>
                  <Txt variant="small" tone="ink2" style={phone ? { fontSize: 13, lineHeight: 18, fontWeight: "600" } : undefined}>
                    {phone ? `${r.rungs.length} in a stack` : `Stack of ${r.rungs.length}`}
                  </Txt>
                  <View style={{ transform: [{ rotate: isOpen ? "180deg" : "0deg" }] }}>
                    <Chevron open color={colors.ink2} />
                  </View>
                </View>
              )}
            </View>
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>{metaLine(meta, r.word, r.tone)}</View>
              {r.comments > 0 && (
                <View accessible accessibilityLabel={r.comments === 1 ? "1 comment" : `${r.comments} comments`} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                  <CommentIcon color={colors.ink2} size={14} />
                  <Txt variant="small" tone="ink2">
                    {String(r.comments)}
                  </Txt>
                </View>
              )}
            </View>
          </View>
          {/* A stack's place ("2/3") sits at the row's own level, centred, as the board has it. */}
          {phone && !stack && place && (
            <Num size={13} color={colors.ink2} accessibilityLabel={`${place.pos} of ${place.of} in a stack`}>
              {`${place.pos}/${place.of}`}
            </Num>
          )}
        </PressScale>
        {r.step && !(stack && isOpen) && <View style={{ paddingLeft: phone ? 36 : space.lg + 27, paddingRight: space.lg, paddingBottom: phone ? 12 : 16 }}>{stepButton(r.step)}</View>}
        {stack && isOpen && (
          <View style={{ gap: 12, paddingLeft: phone ? 36 : space.lg + 27, paddingRight: space.lg, paddingBottom: 16 }}>
            {r.headline && (
              <Txt variant="small" tone={r.headline.ready ? "go" : "ink2"}>
                {r.headline.text}
              </Txt>
            )}
            {r.steps.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{r.steps.map(stepButton)}</View>}
            {/* The ladder, as the Mac draws it: a dot in each one's tone on a thin line, top first, down to the branch it merges into. */}
            <View accessibilityLabel={`${r.title}, top of the stack first`}>
              <View style={{ position: "absolute", left: 6.5, top: 16, bottom: 16, width: 1, backgroundColor: phone ? colors.shapeStrong : colors.shape }} />
              {r.rungs.map((g) => (
                <PressScale key={g.number} accessibilityRole={g.url ? "link" : undefined} accessibilityLabel={`#${g.number} ${g.title}, ${g.word}`} onPress={() => openGitHub(g.url)} disabled={!g.url} scaleTo={0.99} style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 9 }}>
                  <View style={{ width: 14, height: 14, marginTop: 3, borderRadius: 7, backgroundColor: phone ? phoneTone(g.tone) : colors[toneOf(g.tone)], borderWidth: 3, borderColor: phone && colors.isDark ? colors.raised : colors.paper }} />
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <Txt variant="small" numberOfLines={2} style={{ fontWeight: "500" }}>
                      {g.title}
                    </Txt>
                    <Txt variant="tiny" tone="ink2" numberOfLines={1}>
                      {`#${g.number}  ·  ${g.branch}`}
                    </Txt>
                    <Txt variant="tiny" tone={toneOf(g.tone)} style={{ fontWeight: "500" }}>
                      {g.word}
                      {g.waiting ? <Txt variant="tiny" tone="cobalt">{`  ·  ${g.waiting}`}</Txt> : null}
                    </Txt>
                  </View>
                </PressScale>
              ))}
              {r.base && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9 }}>
                  <View style={{ width: 14, alignItems: "center" }}>
                    <View style={{ width: 9, height: 9, borderRadius: 4.5, borderWidth: 1.5, borderColor: colors.ink3, backgroundColor: colors.paper }} />
                  </View>
                  <Txt variant="mono" tone="ink2">
                    {r.base}
                  </Txt>
                </View>
              )}
            </View>
          </View>
        )}
      </View>
    );
  };

  const all = data?.sections ?? [];
  // On a phone, the chat's own pull request leads in a card of its own (the PanePulls board), and leaves the list below.
  const mine = phone ? thisChatsPull(all, work, slot) : null;
  const sections = withoutRow(all, mine?.row.key ?? null);
  const hero = mine && (
    <View key="mine" style={{ gap: 8 }}>
      <Eyebrow color={colors.hi}>This chat's branch</Eyebrow>
      <PressScale accessibilityRole="button" accessibilityLabel={`This chat's pull request: ${mine.row.title}, ${mine.row.word}`} accessibilityHint={mine.row.url ? "Opens it on GitHub" : undefined} onPress={() => openGitHub(mine.row.url)} haptic="select" scaleTo={0.99} style={[{ backgroundColor: colors.isDark ? colors.raised : colors.paper, borderRadius: 18, padding: 14, gap: 10 }, depth(colors.isDark)]}>
        <View>
          <Txt variant="body" numberOfLines={3} style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
            {mine.row.title}
          </Txt>
          <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18 }}>
            {[...new Set([...mine.row.meta, ...(mine.branch ? [mine.branch] : [])])].concat(mine.stack ? [`${mine.stack.pos} of ${mine.stack.of} in a stack`] : []).join(" · ")}
          </Txt>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: mine.row.tone === "bad" ? (colors.isDark ? "#3d1810" : `${colors.stop}1f`) : colors.isDark ? "#3a3a3c" : colors.wash }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: phoneTone(mine.row.tone) }} />
            <Txt variant="small" style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: mine.row.tone === "bad" ? phoneTone("bad") : colors.ink }}>
              {mine.row.word}
            </Txt>
          </View>
          {mine.row.comments > 0 && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 28, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#3a3a3c" : colors.wash }}>
              <CommentIcon color={colors.ink2} size={14} />
              <Txt variant="small" style={{ fontSize: 13, lineHeight: 18, fontWeight: "600" }}>
                {String(mine.row.comments)}
              </Txt>
            </View>
          )}
        </View>
        {mine.row.step && stepButton(mine.row.step)}
      </PressScale>
    </View>
  );
  // The list stays while it is asked again: this says it is being refreshed, or how fresh it is.
  const freshness = (data?.github || loading) && (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
      <Txt variant="small" tone="ink2" numberOfLines={1} style={[{ flexShrink: 1 }, phone && { fontSize: 13, lineHeight: 18 }]}>
        {[data?.github, loading ? (data ? "Refreshing…" : "Asking GitHub…") : got ? `Updated ${agoShort(got.at, Date.now())}` : null].filter(Boolean).join(phone ? " · " : "  ·  ")}
      </Txt>
      {loading && <ActivityIndicator size="small" color={colors.ink2} />}
    </View>
  );
  return (
    <View testID="pulls-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: head ? 12 : inSheet || float?.floating ? 16 : insets.top + 6 }}>
      {head ?? (
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          {title ?? (
            <Txt variant="heading" accessibilityRole="header">
              Pull requests
            </Txt>
          )}
          {freshness}
        </View>
        {float && (
          <PressScale accessibilityRole="button" accessibilityLabel={float.floating ? "Put the pull requests beside the chat" : "Float the pull requests over the chat"} onPress={float.onToggle} haptic="select" hitSlop={8} scaleTo={0.88} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <FloatIcon floating={float.floating} color={colors.ink} />
          </PressScale>
        )}
        <SheetPill label={hideLabel} onPress={onHide} />
      </View>
      )}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: insets.bottom + 24, gap: phone ? 14 : space.xl }}>
        {problem && (
          <View style={{ gap: 4, alignItems: "flex-start" }}>
            <Txt tone={data ? "ink2" : "stop"} accessibilityRole="alert">
              {data && got ? `Couldn't refresh, so this is the list from ${agoShort(got.at, Date.now())}. ${problem}` : problem}
            </Txt>
            <Button label="Try again" kind="ghost" onPress={() => void load(false)} />
          </View>
        )}
        {data === null ? (
          problem ? null : <DiffSkeleton />
        ) : data.empty ? (
          <Txt variant="body" tone="ink2">
            {data.empty}
          </Txt>
        ) : all.length === 0 ? (
          <Txt variant="body" tone="ink2">
            No open pull requests of yours, and no reviews asked of you.
          </Txt>
        ) : (
          [hero, ...sections.map((s, si) => {
            const folded = s.folded && !open[`section:${s.title}`];
            return (
              <View key={s.title} style={{ gap: 8 }}>
                <PressScale accessibilityRole={s.folded ? "button" : "header"} accessibilityState={s.folded ? { expanded: !folded } : undefined} disabled={!s.folded} onPress={() => setOpen((m) => ({ ...m, [`section:${s.title}`]: folded }))} haptic="select" scaleTo={0.99} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {phone ? (
                    // The board's eyebrows: the first (what is yours) in saffron, the rest quiet.
                    <Eyebrow color={si === 0 && !mine ? colors.hi : undefined}>{s.title}</Eyebrow>
                  ) : (
                    <Txt variant="small" tone="ink2" style={{ fontWeight: "600" }}>
                      {`${s.title}  ${s.rows.length}`}
                    </Txt>
                  )}
                  {s.folded && (
                    <View style={{ transform: [{ rotate: folded ? "0deg" : "180deg" }] }}>
                      <Chevron open color={colors.ink3} />
                    </View>
                  )}
                </PressScale>
                {/* Each list is a card, as on the Mac. */}
                {!folded && (
                  <View style={{ backgroundColor: phone && colors.isDark ? colors.raised : colors.paper, borderRadius: phone ? 18 : radius.block, overflow: "hidden" }}>
                    {s.rows.map((r, i) => (
                      <View key={r.key}>
                        {/* On a phone the rule starts at the words, past the dot, as iOS's grouped lists do. */}
                        {phone && i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: 36 }} />}
                        {row(r, i === s.rows.length - 1)}
                      </View>
                    ))}
                  </View>
                )}
              </View>
            );
          })]
        )}
        {data !== null &&
          (phone ? (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 4 }}>
              {freshness || <View />}
              <PressScale accessibilityRole="button" accessibilityLabel="Refresh" accessibilityState={{ disabled: loading }} disabled={loading} opacity={loading ? 0.5 : 1} onPress={() => void load(true)} haptic="select" scaleTo={0.96} style={{ height: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#7676803d" : colors.wash, alignItems: "center", justifyContent: "center" }}>
                <Txt variant="small" style={{ fontSize: 13, lineHeight: 18, fontWeight: "600" }}>
                  Refresh
                </Txt>
              </PressScale>
            </View>
          ) : (
            <View style={{ alignItems: "flex-start" }}>
              <Button label="Refresh" kind="ghost" disabled={loading} onPress={() => void load(true)} />
            </View>
          ))}
      </ScrollView>
    </View>
  );
}
