import { ScrollView, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemoteAccount } from "../protocol/generated/RemoteAccount";
import type { RemoteProvider } from "../protocol/generated/RemoteProvider";
import type { ProviderUsage } from "../protocol/generated/ProviderUsage";
import type { PlanUsage } from "../sync/reducer";
import { Eyebrow, Num, Segmented, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { Sheet } from "../ui/Sheet";
import { radius, space, useColors } from "../ui/theme";
import { windowOf } from "../view/plan";
import { accountUsage, claudeUsage, currentUsageWindows, tightestOf } from "../view/providerUsage";

/** Where a chat runs, as one tile of the board: a provider, and for Claude Code which account (null: the default login). */
export interface RunTile {
  provider: string | null;
  account: string | null;
}

/** Effort's levels in the fewest letters, as the board's segments say them. */
const EFFORT_SHORT: Record<string, string> = { minimal: "Min", low: "Low", medium: "Med", high: "High", xhigh: "X-High", max: "Max" };

/** How much of a limit is used, as the board's ring: a track, an arc over it (coral once it is nearly out), the percent inside. `on`: on the lit tile, whose track is warmer. */
function Ring({ percent, tight, on }: { percent: number; tight: boolean; on: boolean }) {
  const colors = useColors();
  const r = 14;
  const c = 2 * Math.PI * r;
  const arc = tight ? colors.stop : colors.ink;
  return (
    <View accessibilityElementsHidden style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
      <Svg width={40} height={40} viewBox="0 0 36 36" style={{ position: "absolute" }}>
        <Circle cx={18} cy={18} r={r} stroke={colors.isDark ? (on ? "#5c4a0a" : "#39393d") : "#0000001a"} strokeWidth={4} fill="none" />
        <Circle cx={18} cy={18} r={r} stroke={arc} strokeWidth={4} fill="none" strokeLinecap="round" strokeDasharray={`${(c * Math.max(percent, 2)) / 100} ${c}`} transform="rotate(-90 18 18)" />
      </Svg>
      <Num size={11} color={tight ? colors.stop : colors.ink}>
        {String(percent)}
      </Num>
    </View>
  );
}

/**
 * "Run it on", as the NewChatModel board draws it: a tile for each place a chat can run (each Claude account its own, with how much
 * of its limit is used as a ring), the one chosen lit in saffron; then its models and the effort the model takes, as segments.
 */
export function RunItOnSheet({ providers, accounts, plan, usage, tile, onTile, models, model, onModel, effort, onEffort, presets, preset, onPreset, pickFirst = false, onClose }: {
  providers: RemoteProvider[];
  accounts: RemoteAccount[];
  plan: PlanUsage | null;
  usage: Record<string, ProviderUsage>;
  tile: RunTile;
  onTile: (t: RunTile) => void;
  models: { value: string; name: string; effort_levels: string[] }[];
  model: string | null;
  onModel: (value: string | null) => void;
  effort: string | null;
  onEffort: (e: string | null) => void;
  /** The Mac's presets (a model for each role), when where it runs takes them. */
  presets: { id: string; name: string; summary?: string }[];
  preset: string | null;
  onPreset: (id: string | null) => void;
  /** Its models are only known once where it runs is (several providers, none picked): say so in their place. */
  pickFirst?: boolean;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const now = Date.now();
  const claudeTiles = (provider: string | null): (RunTile & { name: string; sub: string | null; reading: ProviderUsage | undefined })[] => [
    { provider, account: null, name: "Claude", sub: accounts.length > 0 ? "Default login" : null, reading: claudeUsage(plan) },
    // Another account's limits, when the Mac sends them (one that keeps them apart): its own ring.
    ...accounts.map((a) => ({ provider, account: a.id, name: "Claude", sub: a.name, reading: accountUsage(plan?.accounts?.find((p) => p.id === a.id)) })),
  ];
  // Only Claude Code to run on (or an older Mac): its accounts, with no provider to choose.
  const tiles = providers.length <= 1 ? claudeTiles(null) : [{ provider: null, account: null, name: "As on your Mac", sub: "the project's own", reading: undefined }, ...providers.flatMap((p) => (p.id === "claude" ? claudeTiles("claude") : [{ provider: p.id, account: null, name: p.name, sub: null, reading: usage[p.id] }]))];
  const picked = models.find((m) => m.value === model) ?? null;
  return (
    <Sheet size="large" onClose={onClose}>
      {(close, scroll) => (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: space.lg + 4, paddingTop: 10, paddingBottom: 8 }}>
            <Txt variant="title" accessibilityRole="header" style={{ flex: 1, fontSize: 22, lineHeight: 28, fontWeight: "700" }}>
              Run it on
            </Txt>
            <PressScale accessibilityRole="button" accessibilityLabel="Done" onPress={close} haptic="select" scaleTo={0.94} style={{ minHeight: 34, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: colors.hi, borderWidth: 1, borderColor: "#ffffff59", alignItems: "center", justifyContent: "center" }}>
              <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", color: "#1a1712" }}>
                Done
              </Txt>
            </PressScale>
          </View>
          <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 14 }}>
            <View testID="run-tiles" accessibilityRole="radiogroup" accessibilityLabel="Where it runs" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {tiles.map((t) => {
                const on = t.provider === tile.provider && t.account === tile.account;
                const w = t.reading ? tightestOf(currentUsageWindows(t.reading, now), now) : null;
                const view = w ? windowOf(w, now) : null;
                const tight = !!view && view.tone !== "ok";
                // "out Sat" (the day alone, as the board), else which limit the ring is: "session", "week".
                const when = view ? (tight && view.short ? view.short.charAt(0).toLowerCase() + view.short.slice(1).replace(/^(ut (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|today|tomorrow)) \d\d:\d\d$/, "$1") : view.title === "Weekly limit" ? "week" : view.title.toLowerCase()) : null;
                const label = [t.name, t.sub, view ? `${view.percent} percent of its ${view.title.toLowerCase()} used` : null].filter(Boolean).join(", ");
                return (
                  <PressScale key={`${t.provider ?? "own"}:${t.account ?? ""}`} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ selected: on, checked: on }} onPress={() => onTile({ provider: t.provider, account: t.account })} haptic="select" scaleTo={0.97} style={{ width: "48.5%", height: 92, padding: 12, gap: 10, justifyContent: "space-between", borderRadius: 20, borderWidth: 1.5, borderColor: on ? colors.hi : "transparent", backgroundColor: on ? (colors.isDark ? "#3a2e05" : colors.hiSoft) : colors.isDark ? colors.raised : colors.paper }}>
                    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                      <Txt variant="body" numberOfLines={t.name.includes(" ") ? 2 : 1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ flex: 1, fontSize: 17, lineHeight: 21, fontWeight: "700" }}>
                        {t.name}
                      </Txt>
                      {view && <Ring percent={view.percent} tight={tight} on={on} />}
                    </View>
                    {(t.sub || when) && (
                      <Txt variant="small" tone="ink2" numberOfLines={2} style={{ fontSize: 13, lineHeight: 16, color: on && colors.isDark ? "#c9c2a8" : colors.isDark ? "#9a9aa1" : undefined }}>
                        {t.sub}
                        {t.sub && when ? " · " : ""}
                        {when ? <Txt variant="small" style={{ fontSize: 13, lineHeight: 16, color: tight ? colors.stop : on && colors.isDark ? "#c9c2a8" : colors.isDark ? "#9a9aa1" : colors.ink2 }}>{when}</Txt> : null}
                      </Txt>
                    )}
                  </PressScale>
                );
              })}
            </View>
            {models.length > 0 && (
              <View style={{ gap: 8 }}>
                <Eyebrow style={{ paddingHorizontal: 4 }}>Model</Eyebrow>
                <Segmented label="Model" value={model ?? ""} options={[{ id: "", label: "Own" }, ...models.map((m) => ({ id: m.value, label: m.name }))]} onChange={(v) => onModel(v || null)} />
              </View>
            )}
            {models.length === 0 && pickFirst && (
              <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20, marginTop: 4 }}>
                Pick where it runs to pick its model.
              </Txt>
            )}
            {picked && picked.effort_levels.length > 0 && (
              <View style={{ gap: 8 }}>
                <Eyebrow style={{ paddingHorizontal: 4 }}>Effort</Eyebrow>
                <Segmented label="Effort" value={effort ?? ""} options={picked.effort_levels.map((e) => ({ id: e, label: EFFORT_SHORT[e] ?? e }))} onChange={(v) => onEffort(v === effort ? null : v)} />
              </View>
            )}
            {presets.length > 0 && (
              <View style={{ gap: 8 }}>
                <Eyebrow style={{ paddingHorizontal: 4 }}>Preset</Eyebrow>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {presets.map((p) => {
                    const on = p.id === preset;
                    return (
                      <PressScale key={p.id} accessibilityRole="radio" accessibilityLabel={p.name} accessibilityHint={p.summary} accessibilityState={{ selected: on, checked: on }} onPress={() => onPreset(on ? null : p.id)} haptic="select" scaleTo={0.95} style={{ minHeight: 36, paddingHorizontal: 14, borderRadius: radius.pill, justifyContent: "center", borderWidth: 1.5, borderColor: on ? colors.hi : "transparent", backgroundColor: on ? (colors.isDark ? `${colors.hi}2e` : colors.hiSoft) : colors.isDark ? "#7676803d" : colors.wash }}>
                        <Txt variant="small" style={{ fontSize: 15, lineHeight: 20, fontWeight: on ? "700" : "500" }}>
                          {p.name}
                        </Txt>
                      </PressScale>
                    );
                  })}
                </View>
              </View>
            )}
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}
