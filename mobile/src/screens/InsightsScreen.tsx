/**
 * Insights, a phone's third tab, as Saffron & Ink's board draws it: the limits as rings, the usage over a stretch as bars, and what
 * got done, what was saved and how the user works as figures in tiles. The Mac works them out from Claude Code's logs and git;
 * this only shows them.
 */
import { useRef, useState, type ComponentRef, type ReactNode } from "react";
import { useToTop } from "../ui/useToTop";
import { PixelRatio, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import Svg, { Circle, G } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Insights } from "../protocol/generated/Insights";
import type { InsightsBar } from "../protocol/generated/InsightsBar";
import type { InsightsRange } from "../protocol/generated/InsightsRange";
import type { ProviderUsage } from "../protocol/generated/ProviderUsage";
import type { PlanUsage } from "../sync/reducer";
import { useSyncState } from "../shell/hooks";
import { useInsights } from "../data/insights";
import { Button, Eyebrow, GroupCard, Num, Segmented, Txt } from "../ui/components";
import { FadeSlideIn } from "../ui/motion";
import { Dots } from "../ui/skeleton";
import { tabBarRoom } from "../ui/TabBar";
import { TOP_BAR_GAP, TOP_BAR_HEIGHT } from "../ui/TopBar";
import { radius, space, useColors } from "../ui/theme";
import { currentUsageWindows, readingOf, tightestOf, USAGE_PROVIDERS } from "../view/providerUsage";
import { change, percent, tokens, wait } from "../view/insights";

const RANGES: { id: InsightsRange; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
];


/** One of the board's figure tiles: an eyebrow, the figure in the rounded face, a quiet line under it (a change in its colour). */
function Tile({ label, value, under, delta, small = false }: { label: string; value: string; under?: string; delta?: { text: string; good: boolean } | null; /** A word rather than a number (a project's name): smaller, as the board sets "lantern". */ small?: boolean }) {
  const colors = useColors();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}${delta ? `, ${delta.text === "same" ? "about the same" : delta.text.replace("▲", "up").replace("▼", "down")}` : ""}${under ? `, ${under}` : ""}`} style={{ flexGrow: 1, flexBasis: 0, minWidth: 140 * Math.min(PixelRatio.getFontScale(), 1.6), backgroundColor: colors.card, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, gap: 2 }}>
      <Eyebrow>{label}</Eyebrow>
      <Num size={small ? 22 : 32} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ lineHeight: 34 }}>
        {value}
      </Num>
      {delta ? (
        <Txt variant="small" style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: delta.text === "same" ? colors.ink2 : delta.good ? colors.go : colors.stop }}>
          {delta.text === "same" ? "— same as before" : `${delta.text} on before`}
        </Txt>
      ) : under ? (
        <Txt variant="small" tone="ink2" numberOfLines={2} style={{ fontSize: 13, lineHeight: 18 }}>
          {under}
        </Txt>
      ) : null}
    </View>
  );
}

/** The board's colours for the rings, outside in: saffron, coral, cyan. */
const RING_HUES = ["#f2b705", "#ff6a4d", "#5ad8ff"];

/**
 * The limits as rings one inside another, as Apple's Activity draws its three: each the share of a limit used, on a track of its
 * own colour, with what each is and its percent beside them.
 */
function Rings({ list }: { list: { label: string; used: number }[] }) {
  const colors = useColors();
  const size = 130;
  const stroke = 13;
  return (
    <View accessible accessibilityLabel={`Usage limits: ${list.map((r) => `${r.label} ${Math.round(r.used * 100)} percent`).join(", ")}`} style={{ backgroundColor: colors.card, borderRadius: radius.card, padding: 16, flexDirection: "row", alignItems: "center", gap: 20 }}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {list.map((r, i) => {
          const rad = 52 - i * 15;
          const around = 2 * Math.PI * rad;
          const hue = RING_HUES[i];
          return (
            <G key={r.label}>
              <Circle cx={65} cy={65} r={rad} fill="none" stroke={`${hue}38`} strokeWidth={stroke} />
              {r.used > 0 && <Circle cx={65} cy={65} r={rad} fill="none" stroke={hue} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${Math.min(1, r.used) * around} ${around}`} transform="rotate(-90 65 65)" />}
            </G>
          );
        })}
      </Svg>
      <View style={{ gap: 10, flexShrink: 1 }}>
        {list.map((r, i) => (
          <View key={r.label}>
            <Eyebrow>{r.label}</Eyebrow>
            <Num size={22} color={RING_HUES[i]} style={{ lineHeight: 26 }}>
              {`${Math.round(r.used * 100)}%`}
            </Num>
          </View>
        ))}
      </View>
    </View>
  );
}

/** The limits the rings show, up to three: Claude's session and week, then each other provider's tightest. */
function ringsOf(plan: PlanUsage | null, providers: Record<string, ProviderUsage> | null | undefined, now: number): { label: string; used: number }[] {
  const out: { label: string; used: number }[] = [];
  for (const p of USAGE_PROVIDERS) {
    const windows = currentUsageWindows(readingOf(p.id, plan, providers), now);
    if (p.id === "claude") for (const w of windows) out.push({ label: `Claude ${w.label.toLowerCase()}`, used: w.used });
    else {
      const w = tightestOf(windows, now);
      if (w) out.push({ label: p.name, used: w.used });
    }
  }
  return out.slice(0, 3);
}

/** What a range is called after a figure: "this week". */
const RANGE_WORD: Record<InsightsRange, string> = { today: "today", week: "this week", month: "this month" };

/**
 * Bars over time, as the board draws its week: grey bars with rounded tops on a dashed line, the latest in saffron with its label,
 * the highest full height.
 */
function Bars({ bars, every, values, label, height = 110 }: { bars: InsightsBar[]; /** Label only every nth bar (a month has 30). */ every: number; /** What the bars are, when not the usage (the chats per day): one per bar. */ values?: number[]; /** What a screen reader hears. */ label?: string; height?: number }) {
  const colors = useColors();
  const of = (i: number) => (values ? (values[i] ?? 0) : bars[i].weighted);
  const top = Math.max(1, ...bars.map((_, i) => of(i)));
  const H = height;
  const gap = bars.length > 12 ? 2 : 8;
  const round = bars.length > 12 ? 2 : 8;
  return (
    <View accessibilityLabel={label ?? `Usage over time. Highest: ${tokens(top)} weighted tokens.`} accessible style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", height: H, gap, borderBottomWidth: StyleSheet.hairlineWidth, borderStyle: "dashed", borderBottomColor: colors.rule }}>
        {bars.map((_, i) => (
          <View key={i} style={{ flex: 1, height: Math.max(2, (of(i) / top) * H), borderTopLeftRadius: round, borderTopRightRadius: round, backgroundColor: i === bars.length - 1 ? colors.hi : of(i) === 0 ? colors.rule : colors.shapeStrong }} />
        ))}
      </View>
      <View style={{ flexDirection: "row", gap }}>
        {/* A label is wider than its bar on a month's thirty: it is centred under it and runs over its neighbours, which have none. */}
        {bars.map((b, i) => (
          <View key={i} style={{ flex: 1, alignItems: "center" }}>
            <Txt variant="tiny" numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ width: 44, textAlign: "center", fontSize: bars.length > 12 ? 11 : 14, lineHeight: bars.length > 12 ? 13 : 18, color: i === bars.length - 1 ? colors.hi : colors.ink2, fontWeight: i === bars.length - 1 ? "700" : "400" }}>
              {i % every === 0 || i === bars.length - 1 ? b.label : ""}
            </Txt>
          </View>
        ))}
      </View>
    </View>
  );
}

/** What the stretch before is called after "on": "on last week". */
const BEFORE_WORD: Record<InsightsRange, string> = { today: "on yesterday", week: "on last week", month: "on last month" };

/**
 * The board's Chats finished card: how many chats the user wrote in, against the stretch before, and how many each day (or hour)
 * had, the latest in saffron.
 */
function ChatsCard({ i }: { i: Insights }) {
  const colors = useColors();
  const n = i.done.chats;
  const before = i.done.chats_before ?? null;
  const diff = before === null ? null : n - before;
  const bars = i.done.chat_bars ?? [];
  return (
    <View testID="insights-chats" style={{ backgroundColor: colors.card, borderRadius: radius.card, padding: 16, paddingTop: 18, gap: 18 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
        <View accessible accessibilityLabel={`${n} ${n === 1 ? "chat" : "chats"} ${RANGE_WORD[i.range]}`} style={{ flex: 1, gap: 2 }}>
          <Eyebrow>Chats finished</Eyebrow>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <Num size={40} style={{ lineHeight: 44 }}>
              {`${n}`}
            </Num>
            <Txt variant="body" tone="ink2" style={{ fontSize: 17, lineHeight: 22, fontWeight: "700" }}>
              {RANGE_WORD[i.range]}
            </Txt>
          </View>
        </View>
        {diff !== null && (
          <Txt variant="body" style={{ fontSize: 16, lineHeight: 21, fontWeight: "700", marginBottom: 6, color: diff > 0 ? colors.go : colors.ink2 }}>
            {diff === 0 ? `Same as ${BEFORE_WORD[i.range].slice(3)}` : `${diff > 0 ? "▲" : "▼"} ${Math.abs(diff)} ${BEFORE_WORD[i.range]}`}
          </Txt>
        )}
      </View>
      {bars.length === i.usage.bars.length && bars.length > 0 && <Bars bars={i.usage.bars} values={bars} height={96} every={i.range === "month" ? 5 : i.range === "today" ? 6 : 1} label={`Chats over time. Most in one ${i.range === "today" ? "hour" : "day"}: ${Math.max(...bars)}.`} />}
    </View>
  );
}

/** One of the board's two tiles under the chats: an eyebrow, a big figure or name, and a line under it. */
function BoardTile({ label, value, under, word = false, testID }: { label: string; value: string; under: string; /** A name rather than a number. */ word?: boolean; testID?: string }) {
  const colors = useColors();
  return (
    <View testID={testID} accessible accessibilityLabel={`${label}: ${value}, ${under}`} style={{ flexGrow: 1, flexBasis: 0, minWidth: 140 * Math.min(PixelRatio.getFontScale(), 1.6), backgroundColor: colors.card, borderRadius: 22, paddingVertical: 16, paddingHorizontal: 14, gap: 4 }}>
      <Eyebrow>{label}</Eyebrow>
      {word ? (
        <Txt variant="title" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ fontSize: 28, lineHeight: 36, fontWeight: "800" }}>
          {value}
        </Txt>
      ) : (
        <Num size={40} numberOfLines={1} style={{ lineHeight: 44 }}>
          {value}
        </Num>
      )}
      <Txt variant="small" tone="ink2" numberOfLines={1} style={{ fontSize: 16, lineHeight: 21 }}>
        {under}
      </Txt>
    </View>
  );
}

/**
 * Insights as Saffron & Ink's board draws it: the name as a large title (a tablet gives its own bar, `top`), Today / Week / Month,
 * the limits as rings, the usage over the stretch as bars, then figures in tiles two to a row, and the chats that cost the most.
 */
export function InsightsScreen({ top, visible = true, toTop }: { top?: ReactNode; onOpenChat?: (slot: string) => void; /** Whether the tab is the one in view: kept while another is, it asks again on coming back once its figures are stale. */ visible?: boolean; /** Its tab tapped again while shown (a count): back to the top. */ toTop?: number }) {
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  useToTop(toTop, () => scroller.current?.scrollTo({ y: 0, animated: true }));
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { plan, providerUsage } = useSyncState();
  const [range, setRange] = useState<InsightsRange>("week");
  const { value: shown, updated, loading, error, refresh } = useInsights(range, visible);
  const [barHeight, setBarHeight] = useState(0);
  const i = shown;
  const rings = ringsOf(plan, providerUsage, Date.now());
  const busiest = i?.usage.projects[0];
  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <ScrollView
        ref={scroller}
        contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: top ? (barHeight || insets.top + TOP_BAR_GAP + TOP_BAR_HEIGHT) + 12 : insets.top + 4, paddingBottom: tabBarRoom(insets.bottom), gap: 20 }}
        // The pull asks again, and the line under the ranges says it is updating (as Home and Work show theirs): no spinner that
        // springs back at once.
        refreshControl={<RefreshControl refreshing={false} tintColor="transparent" onRefresh={refresh} />}
      >
        {!top && (
          <Txt variant="headline" accessibilityRole="header">
            Insights
          </Txt>
        )}
        <Segmented label="Range" value={range} onChange={setRange} options={RANGES} />

        {loading && (
          <View accessible accessibilityLabel="Working out your insights" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 }}>
            <Dots />
            <Txt variant="small" tone="ink2">
              {i ? "Updating…" : "Your Mac is reading your chats' logs. The first time takes a little while."}
            </Txt>
          </View>
        )}
        {error && !loading && (
          <View style={{ paddingHorizontal: 4, gap: 4, alignItems: "flex-start" }}>
            <Txt variant="small" tone="stop" accessibilityRole="alert">
              {error}
            </Txt>
            <Button label="Try again" kind="ghost" onPress={refresh} />
          </View>
        )}

        {rings.length > 0 && <Rings list={rings} />}

        {i && (
          <FadeSlideIn from={8} style={{ gap: 20 }}>
            <ChatsCard i={i} />
            {/* The board's pair: the approvals answered (a Mac that counts them), and the project with the most chats. */}
            {(i.done.approvals !== undefined || i.done.busiest) && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                {i.done.approvals !== undefined && <BoardTile testID="insights-approvals" label="Approvals" value={`${i.done.approvals}`} under={`${i.done.approvals_phone ?? 0} from the phone`} />}
                {i.done.busiest && <BoardTile testID="insights-busiest" label="Busiest" value={i.done.busiest.name} word under={`${i.done.busiest.n} ${i.done.busiest.n === 1 ? "chat" : "chats"}`} />}
              </View>
            )}
            <View style={{ backgroundColor: colors.card, borderRadius: radius.card, padding: 16, gap: 12 }}>
              <View style={{ gap: 2 }}>
                <Eyebrow>Usage</Eyebrow>
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
                  <Num size={32} style={{ lineHeight: 34 }}>
                    {tokens(i.usage.weighted)}
                  </Num>
                  <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
                    weighted {RANGE_WORD[i.range]}
                  </Txt>
                </View>
                <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18 }}>
                  {i.usage.headline}
                </Txt>
              </View>
              <Bars bars={i.usage.bars} every={i.range === "month" ? 5 : i.range === "today" ? 6 : 1} />
            </View>

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
              <Tile label="Merged" value={`${i.done.merged}`} under={`${i.done.releases} released`} />
              <Tile label="Commits" value={`${i.done.commits}`} under={`+${i.done.added.toLocaleString()} −${i.done.removed.toLocaleString()} lines`} />
              {busiest && <Tile label="Most usage" value={busiest.name} small under={`${percent(busiest.share)} of the usage`} />}
              <Tile label="Context a call" value={tokens(i.savings.per_call.now)} delta={change(i.savings.per_call, true)} under={`compared with ${i.before}`} />
              <Tile label="From the cache" value={percent(i.savings.cached.now)} delta={change(i.savings.cached, false, true)} under={`compared with ${i.before}`} />
              <Tile label="A chat waits" value={i.habits.reply_ms === null ? "—" : wait(i.habits.reply_ms)} under="for your answer" />
              <Tile label="While away" value={percent(i.habits.away)} under="of the work ran with you gone" />
            </View>

            {i.usage.heavy.length > 0 && (
              <GroupCard title="Cost the most" inset={16} testID="insights-heavy">
                {i.usage.heavy.map((h, n) => (
                  <View key={n} accessible accessibilityLabel={`${h.title}, ${h.project}, ${tokens(h.weighted)}${h.why ? `, ${h.why}` : ""}`} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Txt variant="body" numberOfLines={1} style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
                        {h.title}
                      </Txt>
                      <Txt variant="small" tone="ink2" numberOfLines={1} style={{ fontSize: 15, lineHeight: 20 }}>
                        {h.project}
                        {h.why ? ` · ${h.why}` : ""}
                      </Txt>
                    </View>
                    <Num size={17} color={colors.ink2}>
                      {tokens(h.weighted)}
                    </Num>
                  </View>
                ))}
              </GroupCard>
            )}
            {updated && !loading && (
              <Txt variant="tiny" tone="ink3" style={{ paddingHorizontal: 4, textAlign: "center" }}>
                Updated {updated}
              </Txt>
            )}
          </FadeSlideIn>
        )}
      </ScrollView>
      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top, backgroundColor: colors.paper }} />
      {top && (
        <View pointerEvents="box-none" onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)} style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: insets.top + TOP_BAR_GAP }}>
          {top}
        </View>
      )}
    </View>
  );
}
