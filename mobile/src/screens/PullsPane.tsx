import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemotePullRow } from "../protocol/generated/RemotePullRow";
import type { RemotePulls } from "../protocol/generated/RemotePulls";
import type { RemotePullStep } from "../protocol/generated/RemotePullStep";
import { useController } from "../shell/hooks";
import { Chevron } from "../ui/Chevron";
import { Button, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { SheetPill } from "../ui/Sheet";
import { DiffSkeleton } from "../ui/skeleton";
import { radius, space, useColors } from "../ui/theme";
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
  const [data, setData] = useState<RemotePulls | null>(null);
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
      setData(d);
      setProblem(null);
    } catch (e) {
      if (live.current) setProblem((e as Error).message || "The pull requests didn't come through.");
    } finally {
      if (live.current) setLoading(false);
    }
  };
  useEffect(() => {
    setData(null);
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

  const stepButton = (s: RemotePullStep) => (
    <View key={s.key} style={{ gap: 4, alignItems: "flex-start" }}>
      <PressScale accessibilityRole="button" accessibilityLabel={s.label} accessibilityState={{ disabled: !!sending, busy: sending === s.key }} disabled={!!sending} onPress={() => void step(s)} haptic="select" scaleTo={0.96} style={{ minHeight: 36, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.rule, alignItems: "center", justifyContent: "center", opacity: sending && sending !== s.key ? 0.5 : 1 }}>
        <Txt variant="small" style={{ fontWeight: "600" }}>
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

  const row = (r: RemotePullRow, last: boolean) => {
    const stack = r.rungs.length > 0;
    const isOpen = !!open[r.key];
    return (
      <View key={r.key} style={{ paddingVertical: 14, paddingHorizontal: space.lg, gap: 6, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.rule }}>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={`${r.title}${r.name ? ` ${r.name}` : ""}, ${r.word}`}
          accessibilityHint={stack ? (isOpen ? "Closes the stack" : "Opens the stack") : r.url ? "Opens it on GitHub" : undefined}
          accessibilityState={stack ? { expanded: isOpen } : undefined}
          onPress={() => (stack ? setOpen((m) => ({ ...m, [r.key]: !isOpen })) : openGitHub(r.url))}
          haptic="select"
          scaleTo={0.99}
          style={{ gap: 4 }}
        >
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <Txt variant="body" numberOfLines={2} style={{ flex: 1, fontWeight: "600" }}>
              {r.title}
              {r.name ? <Txt variant="body" tone="ink2">{`  ${r.name}`}</Txt> : null}
            </Txt>
            {stack && (
              <View style={{ paddingTop: 6, transform: [{ rotate: isOpen ? "180deg" : "0deg" }] }}>
                <Chevron open color={colors.ink3} />
              </View>
            )}
          </View>
          {r.meta.length > 0 && (
            <Txt variant="tiny" tone="ink3" numberOfLines={2}>
              {r.meta.join(" · ")}
            </Txt>
          )}
          <Txt variant="small" tone={toneOf(r.tone)} style={{ fontWeight: "500" }}>
            {r.word}
            {r.comments > 0 ? <Txt variant="small" tone="ink3">{`  ·  ${r.comments === 1 ? "1 comment" : `${r.comments} comments`}`}</Txt> : null}
          </Txt>
        </PressScale>
        {r.step && <View style={{ paddingTop: 4 }}>{stepButton(r.step)}</View>}
        {stack && isOpen && (
          <View style={{ gap: 10, paddingTop: 6 }}>
            {r.headline && (
              <Txt variant="small" tone={r.headline.ready ? "go" : "ink2"}>
                {r.headline.text}
              </Txt>
            )}
            {r.steps.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{r.steps.map(stepButton)}</View>}
            {/* The ladder: top first, down to the branch it merges into. */}
            <View style={{ borderLeftWidth: 2, borderLeftColor: colors.rule, marginLeft: 4, paddingLeft: 12, gap: 12 }}>
              {r.rungs.map((g) => (
                <PressScale key={g.number} accessibilityRole={g.url ? "link" : undefined} accessibilityLabel={`#${g.number} ${g.title}, ${g.word}`} onPress={() => openGitHub(g.url)} disabled={!g.url} scaleTo={0.99} style={{ gap: 2 }}>
                  <Txt variant="small" numberOfLines={2}>
                    <Txt variant="small" tone="ink3">{`#${g.number}  `}</Txt>
                    {g.title}
                  </Txt>
                  <Txt variant="tiny" tone={toneOf(g.tone)}>
                    {g.word}
                    {g.waiting ? ` · ${g.waiting}` : ""}
                  </Txt>
                </PressScale>
              ))}
              {r.base && (
                <Txt variant="tiny" tone="ink3">
                  {`into ${r.base}`}
                </Txt>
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
          {data?.github && (
            <Txt variant="small" tone="ink2">
              {data.github}
            </Txt>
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
            <Txt tone="stop" accessibilityRole="alert">
              {problem}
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
            <Button label={loading ? "Asking GitHub…" : "Refresh"} kind="ghost" disabled={loading} onPress={() => void load(true)} />
          </View>
        )}
      </ScrollView>
    </View>
  );
}
