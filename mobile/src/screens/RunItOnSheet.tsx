import { ScrollView, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemoteAccount } from "../protocol/generated/RemoteAccount";
import type { RemoteProvider } from "../protocol/generated/RemoteProvider";
import type { ProviderUsage } from "../protocol/generated/ProviderUsage";
import type { PlanUsage } from "../sync/reducer";
import { Num, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { MenuRow, SettingsSection } from "../ui/Settings";
import { ProviderMark } from "../ui/ProviderMark";
import { Sheet } from "../ui/Sheet";
import { depth, radius, space, useColors } from "../ui/theme";
import { windowOf } from "../view/plan";
import { accountUsage, claudeUsage, currentUsageWindows, tightestOf } from "../view/providerUsage";

/** Where a chat runs, as one tile of the board: a provider, and for Claude Code which account (null: the default login). */
export interface RunTile {
  provider: string | null;
  account: string | null;
}

/** Effort's levels as words, as the chat's settings say them ("xhigh" is "Extra high"). */
const effortLabel = (e: string) => ({ xhigh: "Extra high", max: "Max", medium: "Medium", low: "Low", high: "High", minimal: "Minimal" })[e] ?? e.charAt(0).toUpperCase() + e.slice(1);
/** What no model, effort or preset picked says: the project's own. */
const OWN = "Project's own";
/** The title over the presets in the Model menu, as in the chat's settings and on the Mac. */
const PRESETS_TITLE = "Presets: a model for each role";

/** How much of a limit is used, as the board's ring: a track, an arc over it (coral once it is nearly out), the percent inside. `on`: on the lit tile, whose track is warmer. */
function Ring({ percent, tight, on }: { percent: number; tight: boolean; on: boolean }) {
  const colors = useColors();
  const r = 14;
  const c = 2 * Math.PI * r;
  const arc = tight ? colors.stop : colors.ink;
  return (
    <View accessibilityElementsHidden style={{ width: 30, height: 30, alignItems: "center", justifyContent: "center" }}>
      <Svg width={30} height={30} viewBox="0 0 36 36" style={{ position: "absolute" }}>
        <Circle cx={18} cy={18} r={r} stroke={colors.isDark ? (on ? "#5c4a0a" : "#39393d") : "#0000001a"} strokeWidth={3.5} fill="none" />
        <Circle cx={18} cy={18} r={r} stroke={arc} strokeWidth={3.5} fill="none" strokeLinecap="round" strokeDasharray={`${(c * Math.max(percent, 2)) / 100} ${c}`} transform="rotate(-90 18 18)" />
      </Svg>
      <Num size={9} color={tight ? colors.stop : colors.ink}>
        {String(percent)}
      </Num>
    </View>
  );
}

/**
 * "Run it on", as the NewChatModel board draws it: a tile for each place a chat can run (each Claude account its own, with how much
 * of its limit is used as a ring), the one chosen lit in saffron; then rows that open iOS's menus, as the chat's settings: the model
 * (the newest few, older ones in a menu of their own, then the presets), and the effort the model takes.
 */
export function RunItOnSheet({ providers, accounts, plan, usage, tile, onTile, models, model, onModel, effort, onEffort, presets, preset, onPreset, pickFirst = false, own = null, ownCaption = null, onClose }: {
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
  /** What the project runs on when no model or preset is picked ("Opus 5.5", "Max"), in place of "Project's own"; null: not known. */
  own?: string | null;
  /** Where and on what the project runs ("Codex · gpt-5"), under the "Mac's own" tile; null: not known. */
  ownCaption?: string | null;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const now = Date.now();
  // `name` and `sub` are what a screen reader hears ("Claude, Default login"); `title` and `caption` what the tile shows, a Claude
  // account titled by its own name, so two Claude tiles differ in their titles.
  type Tile = RunTile & { name: string; sub: string | null; title: string; caption: string | null; mark: string | null; reading: ProviderUsage | undefined };
  const claudeTiles = (provider: string | null): Tile[] => [
    { provider, account: null, name: "Claude", sub: accounts.length > 0 ? "Default login" : null, title: accounts.length > 0 ? "Default login" : "Claude", caption: accounts.length > 0 ? "Claude" : null, mark: "claude", reading: claudeUsage(plan) },
    // Another account's limits, when the Mac sends them (one that keeps them apart): its own ring.
    ...accounts.map((a) => ({ provider, account: a.id, name: "Claude", sub: a.name, title: a.name, caption: "Claude", mark: "claude", reading: accountUsage(plan?.accounts?.find((p) => p.id === a.id)) })),
  ];
  // Only Claude Code to run on (or an older Mac): its accounts, with no provider to choose.
  const tiles: Tile[] = providers.length <= 1 ? claudeTiles(null) : [{ provider: null, account: null, name: "As on your Mac", sub: "the project's own", title: "Mac's own", caption: ownCaption ?? "The project's pick", mark: null, reading: undefined }, ...providers.flatMap((p) => (p.id === "claude" ? claudeTiles("claude") : [{ provider: p.id, account: null, name: p.name, sub: null, title: p.name, caption: null, mark: p.id, reading: usage[p.id] }]))];
  const picked = models.find((m) => m.value === model) ?? null;
  const presetNow = presets.find((p) => p.id === preset) ?? null;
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
                  <PressScale key={`${t.provider ?? "own"}:${t.account ?? ""}`} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ selected: on, checked: on }} onPress={() => onTile({ provider: t.provider, account: t.account })} haptic="select" scaleTo={0.97} style={[{ width: "48.5%", minHeight: 58, paddingVertical: 10, paddingLeft: 10, paddingRight: 10, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 16, backgroundColor: on && !colors.isDark ? colors.hiSoft : colors.isDark ? colors.raised : colors.paper }, depth(colors.isDark), { borderWidth: 1.5, borderColor: on ? colors.hi : colors.isDark ? "#ffffff1a" : "transparent" }]}>
                    <ProviderMark id={t.mark} name={t.title} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Txt variant="body" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 15, lineHeight: 19, fontWeight: "600" }}>
                        {t.title}
                      </Txt>
                      {(t.caption || when) && (
                        <Txt variant="small" numberOfLines={1} style={{ fontSize: 12, lineHeight: 15, color: colors.isDark ? "#9a9aa1" : colors.ink2 }}>
                          {t.caption}
                          {t.caption && when ? " · " : ""}
                          {when ? <Txt variant="small" style={{ fontSize: 12, lineHeight: 15, color: tight ? colors.stop : colors.isDark ? "#9a9aa1" : colors.ink2 }}>{when}</Txt> : null}
                        </Txt>
                      )}
                    </View>
                    {view && <Ring percent={view.percent} tight={tight} on={on} />}
                    {/* The one picked: a saffron outline and a check on its corner (no fill to muddy it). */}
                    {on && (
                      <View accessibilityElementsHidden testID="run-tile-check" style={{ position: "absolute", top: -6, right: -6 }}>
                        <Svg width={20} height={20} viewBox="0 0 20 20">
                          <Circle cx={10} cy={10} r={9} fill={colors.hi} stroke={colors.isDark ? "#1c1c1e" : colors.paper} strokeWidth={2} />
                          <Path d="M6 10.2 8.7 12.8 14 7.4" fill="none" stroke="#1a1712" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
                        </Svg>
                      </View>
                    )}
                  </PressScale>
                );
              })}
            </View>
            {(models.length > 0 || presets.length > 0) && (
              <SettingsSection plain>
                {models.length > 0 && <MenuRow title="Model" value={presetNow?.name ?? picked?.name ?? own ?? OWN} detail={presetNow?.summary} choices={[{ value: "", label: own ?? OWN }, ...models.map((m) => ({ value: m.value, label: m.name }))]} selected={presetNow ? "" : (model ?? "")} onPick={(v) => onModel(v || null)} shown={7} moreLabel="Older models" section={presets.length > 0 ? { title: PRESETS_TITLE, choices: presets.map((p) => ({ value: p.id, label: p.name, hint: p.summary })), selected: preset ?? "", onPick: (id) => onPreset(id) } : undefined} />}
                {models.length === 0 && presets.length > 0 && <MenuRow title="Preset" value={presetNow?.name ?? own ?? OWN} detail={presetNow?.summary} choices={[{ value: "", label: own ?? OWN }, ...presets.map((p) => ({ value: p.id, label: p.name, hint: p.summary }))]} selected={preset ?? ""} onPick={(id) => onPreset(id || null)} />}
                {picked && picked.effort_levels.length > 0 && <MenuRow title="Effort" value={effort ? effortLabel(effort) : "Default"} choices={[{ value: "", label: "Default" }, ...picked.effort_levels.map((e) => ({ value: e, label: effortLabel(e) }))]} selected={effort ?? ""} onPick={(e) => onEffort(e || null)} />}
              </SettingsSection>
            )}
            {models.length === 0 && pickFirst && (
              <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20, paddingHorizontal: 4 }}>
                Pick where it runs to pick its model.
              </Txt>
            )}
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}
