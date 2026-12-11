import { claudeUsage, currentUsageWindows, tightestOf } from "../view/providerUsage";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PlanUsage } from "../sync/reducer";
import type { ProviderUsage } from "../protocol/generated/ProviderUsage";
import type { UsageWindow } from "../protocol/generated/UsageWindow";
import { useUsageHistory } from "../usageHistory";
import { Eyebrow, Num, Txt } from "../ui/components";
import { Sheet, SheetPill } from "../ui/Sheet";
import { radius, space, useColors } from "../ui/theme";
import { windowOf } from "../view/plan";
import { dailyBars, daysKnown } from "../view/usageHistory";

const CHART_HEIGHT = 56;

/** Each provider's badge, as the board draws it: its letter on its colour. */
const BADGE: Record<string, { bg: string; fg: string }> = {
  claude: { bg: "#d97757", fg: "#1a1712" },
  codex: { bg: "#ffffff", fg: "#000000" },
  antigravity: { bg: "#5ad8ff", fg: "#1a1712" },
  deepseek: { bg: "#64b5ff", fg: "#1a1712" },
};

/** A provider's name: the ones the phone knows by theirs, any other (a gateway's, "deepseek") its id with a capital. */
const nameOf = (id: string) => (id === "claude" ? "Claude" : id === "codex" ? "Codex" : id === "antigravity" ? "Antigravity" : id.charAt(0).toUpperCase() + id.slice(1));

function Badge({ id, off = false }: { id: string; off?: boolean }) {
  const colors = useColors();
  const look = off ? { bg: colors.isDark ? "#39393d" : colors.wash, fg: colors.ink2 } : BADGE[id] ?? { bg: colors.cobalt, fg: "#ffffff" };
  return (
    <View accessibilityElementsHidden style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: look.bg, alignItems: "center", justifyContent: "center" }}>
      <Txt variant="tiny" maxFontSizeMultiplier={1.2} style={{ fontSize: 12, lineHeight: 14, fontWeight: "800", color: look.fg }}>
        {id === "codex" ? "X" : nameOf(id).charAt(0)}
      </Txt>
    </View>
  );
}

/** A limit's short line as the Usage board says it: "Out Sat 12:30" is "runs out Sat at this pace", "On pace for 64%" is
 * "on pace", and the rest ("Resets in 2 h") in lower case. */
export function paceWords(short: string): string {
  const out = /^Out (.+)$/.exec(short);
  if (out) {
    // A day's name and its time: the day alone reads as the board's; "in 3 h" or a date stays as it is.
    const day = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun|today|tomorrow)\b/i.exec(out[1]);
    return `runs out ${day ? day[1] : out[1]} at this pace`;
  }
  if (/^On pace for /.test(short)) return "on pace";
  return short ? short.charAt(0).toLowerCase() + short.slice(1) : "";
}

/**
 * One limit as the board draws it: what it is and when it resets (in coral, with its percent, once it is nearly out), and a
 * bar under it, saffron, or coral when it is the one running out.
 */
function Limit({ window }: { window: UsageWindow }) {
  const colors = useColors();
  const w = windowOf(window);
  const tight = w.tone !== "ok";
  const name = w.title === "Weekly limit" ? "Week" : w.title;
  // The week's pace in the board's words: "runs out Sat at this pace", or "on pace" while it heads for the reset.
  const when = w.tone === "stop" ? "Limit reached" : paceWords(w.short);
  return (
    <View accessibilityLabel={`${w.title}: ${w.percent} percent used. ${w.note}`} style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <Txt variant="small" numberOfLines={2} style={{ flexShrink: 1, fontSize: 13, lineHeight: 18, color: tight ? colors.stop : colors.ink2, fontWeight: tight ? "600" : "400" }}>
          {name}
          {when ? ` · ${when}` : ""}
        </Txt>
        <Num size={15} color={tight ? colors.stop : colors.ink}>{`${w.percent}%`}</Num>
      </View>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.isDark ? "#39393d" : colors.rule, overflow: "hidden" }}>
        <View style={{ width: `${Math.max(w.percent, 2)}%`, height: 6, borderRadius: 3, backgroundColor: tight ? colors.stop : colors.hi }} />
      </View>
    </View>
  );
}

/** A provider's card: its badge and name, then its limits, the tightest first. */
function ProviderCard({ id, windows, half = false, sub, testID }: { id: string; windows: UsageWindow[]; half?: boolean; /** Which account, when the provider has several ("Work"). */ sub?: string; testID?: string }) {
  const colors = useColors();
  const order = [...windows].sort((a, b) => (a === tightestOf(windows) ? -1 : b === tightestOf(windows) ? 1 : 0));
  return (
    <View testID={testID ?? `usage-card-${id}`} style={{ flexGrow: 1, flexBasis: half ? 0 : "100%", minWidth: half ? 150 : undefined, backgroundColor: colors.isDark ? colors.raised : colors.card, borderRadius: 18, paddingVertical: 12, paddingHorizontal: 14, gap: half ? 8 : 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Badge id={id} />
        <Txt variant="body" accessibilityRole="header" numberOfLines={1} style={{ fontSize: 17, lineHeight: 22, fontWeight: "600", flexShrink: 1 }}>
          {nameOf(id)}
          {sub ? <Txt variant="body" tone="ink2" style={{ fontSize: 17, lineHeight: 22, fontWeight: "400" }}>{` · ${sub}`}</Txt> : null}
        </Txt>
      </View>
      {order.map((w) => (
        <Limit key={w.label} window={w} />
      ))}
    </View>
  );
}

/** The highest session use each day this phone has seen of a provider, as small bars. */
function History({ id }: { id: string }) {
  const colors = useColors();
  const history = useUsageHistory(id);
  const now = Date.now();
  const bars = dailyBars(history, now);
  const known = daysKnown(history, now);
  const name = nameOf(id);
  return (
    <View style={{ gap: 6 }}>
      <Txt variant="small" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
        {name}
      </Txt>
      <View testID={id === "claude" ? "usage-chart" : `usage-chart-${id}`} accessible accessibilityLabel={`${name}, highest session use each day: ${bars.map((b) => `${b.label} ${b.peak === null ? "nothing seen" : `${b.peak} percent`}`).join(", ")}`} style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        {bars.map((b, i) => (
          <View key={i} style={{ flex: 1, alignItems: "center", gap: 4 }}>
            <Txt variant="tiny" tone="ink3" style={{ fontSize: 11, lineHeight: 13 }}>
              {b.peak === null ? "–" : `${b.peak}%`}
            </Txt>
            <View style={{ width: "100%", height: CHART_HEIGHT, justifyContent: "flex-end", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.rule }}>
              {b.peak !== null && <View style={{ height: Math.max(3, (b.peak / 100) * CHART_HEIGHT), backgroundColor: b.today ? colors.hi : colors.shapeStrong, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />}
            </View>
            <Txt variant="tiny" style={{ fontSize: 11, lineHeight: 13, color: b.today ? colors.hi : colors.ink2, fontWeight: b.today ? "700" : "400" }}>
              {b.label}
            </Txt>
          </View>
        ))}
      </View>
      <Txt variant="tiny" tone="ink3">
        {known === 0 ? "This phone has not seen enough yet." : `This phone has seen ${known === 1 ? "1 day" : `${known} days`} of numbers. Days it was not connected show a dash.`} Kept on this phone only.
      </Txt>
    </View>
  );
}

/**
 * Usage, as Saffron & Ink's board draws it: every provider's limits, the provider nearest its end first. A provider with several
 * limits (Claude's session and week) has a card across the sheet; those with one sit two to a row; one that says nothing is a quiet
 * line at the foot. Under them, the highest use each day this phone has seen.
 */
export function UsageSheet({ plan, providers = {}, onClose }: { plan: PlanUsage | null; providers?: Record<string, ProviderUsage>; onClose: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const now = Date.now();
  const ids = [...new Set(["claude", "codex", ...Object.keys(providers)])];
  // Each Claude account is a card of its own (the default login, then the others the Mac names), as the board has Work and Personal.
  const others = plan?.accounts ?? [];
  const claudeAccounts = others.map((a) => ({ key: `claude:${a.id}`, id: "claude", sub: a.name, windows: currentUsageWindows({ provider: "claude", updated_at: 0, windows: [...(a.used !== null ? [{ label: "Session", used: a.used, resets_at: a.resets_at, minutes: 300 }] : []), ...(a.week_used !== null ? [{ label: "Week", used: a.week_used, resets_at: a.week_resets_at, minutes: 10080 }] : [])] }, now) }));
  const read = [...ids.map((id) => ({ key: id, id, sub: id === "claude" && others.length > 0 ? "Default" : undefined, windows: currentUsageWindows(id === "claude" ? claudeUsage(plan) : providers[id], now) })), ...claudeAccounts];
  const used = (ws: UsageWindow[]) => tightestOf(ws, now)?.used ?? 0;
  const live = read.filter((r) => r.windows.length > 0).sort((a, b) => used(b.windows) - used(a.windows));
  const wide = live.filter((r) => r.windows.length > 1);
  const narrow = live.filter((r) => r.windows.length === 1);
  const quiet = read.filter((r) => r.windows.length === 0);
  return (
    <Sheet size="large" onClose={onClose}>
      {(close, scroll) => (
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: space.lg + 4, paddingTop: 10, paddingBottom: 4 }}>
            <View style={{ flex: 1 }}>
              <Txt variant="heading" accessibilityRole="header">
                Usage
              </Txt>
              <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18 }}>
                Tightest limit first
              </Txt>
            </View>
            <SheetPill label="Close" onPress={close} />
          </View>
          <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 12 }}>
            {wide.map((r) => (
              <ProviderCard key={r.key} id={r.id} sub={r.sub} testID={r.key === r.id ? undefined : `usage-card-${r.key}`} windows={r.windows} />
            ))}
            {narrow.length > 0 && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                {narrow.map((r) => (
                  <ProviderCard key={r.key} id={r.id} sub={r.sub} testID={r.key === r.id ? undefined : `usage-card-${r.key}`} windows={r.windows} half={narrow.length > 1} />
                ))}
              </View>
            )}
            {quiet.length > 0 && (
              <View style={{ backgroundColor: colors.isDark ? colors.raised : colors.card, borderRadius: 18, overflow: "hidden" }}>
                {quiet.map((r, i) => (
                  <View key={r.key}>
                    {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: 14 }} />}
                    <View accessible accessibilityLabel={`${nameOf(r.id)}${r.sub ? ` ${r.sub}` : ""}: usage unavailable`} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 12, paddingHorizontal: 14 }}>
                      <Badge id={r.id} off />
                      <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600", color: colors.ink2, flex: 1 }}>
                        {nameOf(r.id)}
                        {r.sub ? ` · ${r.sub}` : ""}
                      </Txt>
                      <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18 }}>
                        Usage unavailable
                      </Txt>
                    </View>
                  </View>
                ))}
              </View>
            )}
            <View style={{ backgroundColor: colors.isDark ? colors.raised : colors.card, borderRadius: radius.inner + 6, padding: 14, gap: 14, marginTop: 8 }}>
              <Eyebrow>Highest session use each day</Eyebrow>
              {ids.map((id) => (
                <History key={id} id={id} />
              ))}
            </View>
          </ScrollView>
        </View>
      )}
    </Sheet>
  );
}
