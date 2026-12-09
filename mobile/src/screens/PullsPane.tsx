import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemotePullRow } from "../protocol/generated/RemotePullRow";
import type { RemotePulls } from "../protocol/generated/RemotePulls";
import type { RemotePullStep } from "../protocol/generated/RemotePullStep";
import { useController } from "../shell/hooks";
import { Chevron } from "../ui/Chevron";
import { CommentIcon, PullIcon, StackIcon } from "../ui/PullIcons";
import { Button, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { SheetPill } from "../ui/Sheet";
import { DiffSkeleton } from "../ui/skeleton";
import { radius, space, useColors } from "../ui/theme";
import { agoShort, keepPulls, keptPulls } from "../view/pullsKept";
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
export function PullsPane({ slot, onHide, hideLabel = "Hide", inSheet = false, title, float }: { slot: string; onHide: () => void; hideLabel?: string; inSheet?: boolean; title?: ReactNode; float?: { floating: boolean; onToggle: () => void } }) {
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

  const stepButton = (s: RemotePullStep) => (
    <View key={s.key} style={{ gap: 4, alignItems: "flex-start" }}>
      <PressScale accessibilityRole="button" accessibilityLabel={s.label} accessibilityState={{ disabled: !!sending, busy: sending === s.key }} disabled={!!sending} onPress={() => void step(s)} haptic="select" scaleTo={0.96} style={{ minHeight: 34, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.shape, alignItems: "center", justifyContent: "center", opacity: sending && sending !== s.key ? 0.5 : 1 }}>
        <Txt variant="small" style={{ fontWeight: "500" }}>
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
    <Txt variant="small" tone="ink2">
      {parts.map((m) => `${m}  ·  `).join("")}
      <Txt variant="small" tone={toneOf(tone)} style={{ fontWeight: "500" }}>
        {word}
      </Txt>
    </Txt>
  );

  const row = (r: RemotePullRow, last: boolean) => {
    const stack = r.rungs.length > 0;
    const isOpen = !!open[r.key];
    // "Stack of N" sits beside the chevron, as on the Mac (an older Mac also put it in the meta line).
    const meta = stack ? r.meta.filter((m) => !/^Stack of \d+$/.test(m)) : r.meta;
    return (
      <View key={r.key} style={{ borderBottomWidth: last ? 0 : 1, borderBottomColor: hairline }}>
        {/* The whole top of the row is one target: a stack opens and closes, a pull request opens on GitHub. */}
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={`${r.title}${r.name ? ` ${r.name}` : ""}${stack ? `, stack of ${r.rungs.length}` : ""}, ${r.word}`}
          accessibilityHint={stack ? (isOpen ? "Closes the stack" : "Opens the stack") : r.url ? "Opens it on GitHub" : undefined}
          accessibilityState={stack ? { expanded: isOpen } : undefined}
          onPress={() => (stack ? setOpen((m) => ({ ...m, [r.key]: !isOpen })) : openGitHub(r.url))}
          haptic="select"
          scaleTo={0.99}
          style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingTop: 16, paddingBottom: r.step && !(stack && isOpen) ? 10 : 16, paddingHorizontal: space.lg }}
        >
          <View style={{ paddingTop: 3 }}>{stack ? <StackIcon color={colors.ink2} /> : <PullIcon color={colors.go} />}</View>
          <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
              <Txt variant="body" numberOfLines={3} style={{ flex: 1, fontWeight: "600" }}>
                {r.name ? `${r.title} ${r.name}` : r.title}
              </Txt>
              {stack && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 3 }}>
                  <Txt variant="small" tone="ink2">
                    {`Stack of ${r.rungs.length}`}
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
        </PressScale>
        {r.step && !(stack && isOpen) && <View style={{ paddingLeft: space.lg + 27, paddingRight: space.lg, paddingBottom: 16 }}>{stepButton(r.step)}</View>}
        {stack && isOpen && (
          <View style={{ gap: 12, paddingLeft: space.lg + 27, paddingRight: space.lg, paddingBottom: 16 }}>
            {r.headline && (
              <Txt variant="small" tone={r.headline.ready ? "go" : "ink2"}>
                {r.headline.text}
              </Txt>
            )}
            {r.steps.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{r.steps.map(stepButton)}</View>}
            {/* The ladder, as the Mac draws it: a dot in each one's tone on a thin line, top first, down to the branch it merges into. */}
            <View accessibilityLabel={`${r.title}, top of the stack first`}>
              <View style={{ position: "absolute", left: 6.5, top: 16, bottom: 16, width: 1, backgroundColor: colors.shape }} />
              {r.rungs.map((g) => (
                <PressScale key={g.number} accessibilityRole={g.url ? "link" : undefined} accessibilityLabel={`#${g.number} ${g.title}, ${g.word}`} onPress={() => openGitHub(g.url)} disabled={!g.url} scaleTo={0.99} style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 9 }}>
                  <View style={{ width: 14, height: 14, marginTop: 3, borderRadius: 7, backgroundColor: colors[toneOf(g.tone)], borderWidth: 3, borderColor: colors.paper }} />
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

  const sections = data?.sections ?? [];
  return (
    <View testID="pulls-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: inSheet || float?.floating ? 16 : insets.top + 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          {title ?? (
            <Txt variant="heading" accessibilityRole="header">
              Pull requests
            </Txt>
          )}
          {/* The list stays while it is asked again: this says it is being refreshed, or how fresh it is. */}
          {(data?.github || loading) && (
            <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Txt variant="small" tone="ink2" numberOfLines={1} style={{ flexShrink: 1 }}>
                {[data?.github, loading ? (data ? "Refreshing…" : "Asking GitHub…") : got ? `Updated ${agoShort(got.at, Date.now())}` : null].filter(Boolean).join("  ·  ")}
              </Txt>
              {loading && <ActivityIndicator size="small" color={colors.ink2} />}
            </View>
          )}
        </View>
        {float && (
          <PressScale accessibilityRole="button" accessibilityLabel={float.floating ? "Put the pull requests beside the chat" : "Float the pull requests over the chat"} onPress={float.onToggle} haptic="select" hitSlop={8} scaleTo={0.88} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <FloatIcon floating={float.floating} color={colors.ink} />
          </PressScale>
        )}
        <SheetPill label={hideLabel} onPress={onHide} />
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: insets.bottom + 24, gap: space.xl }}>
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
        ) : sections.length === 0 ? (
          <Txt variant="body" tone="ink2">
            No open pull requests of yours, and no reviews asked of you.
          </Txt>
        ) : (
          sections.map((s) => {
            const folded = s.folded && !open[`section:${s.title}`];
            return (
              <View key={s.title} style={{ gap: 8 }}>
                <PressScale accessibilityRole={s.folded ? "button" : "header"} accessibilityState={s.folded ? { expanded: !folded } : undefined} disabled={!s.folded} onPress={() => setOpen((m) => ({ ...m, [`section:${s.title}`]: folded }))} haptic="select" scaleTo={0.99} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Txt variant="small" tone="ink2" style={{ fontWeight: "600" }}>
                    {`${s.title}  ${s.rows.length}`}
                  </Txt>
                  {s.folded && (
                    <View style={{ transform: [{ rotate: folded ? "0deg" : "180deg" }] }}>
                      <Chevron open color={colors.ink3} />
                    </View>
                  )}
                </PressScale>
                {/* Each list is a card, as on the Mac. */}
                {!folded && <View style={{ backgroundColor: colors.paper, borderRadius: radius.block, overflow: "hidden" }}>{s.rows.map((r, i) => row(r, i === s.rows.length - 1))}</View>}
              </View>
            );
          })
        )}
        {data !== null && (
          <View style={{ alignItems: "flex-start" }}>
            <Button label="Refresh" kind="ghost" disabled={loading} onPress={() => void load(true)} />
          </View>
        )}
      </ScrollView>
    </View>
  );
}
