import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemoteDashboard } from "../protocol/generated/RemoteDashboard";
import type { RemoteDashboardCommand } from "../protocol/generated/RemoteDashboardCommand";
import { useController } from "../shell/hooks";
import { useAppLock } from "../shell/lockContext";
import { Button, Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { SheetPill } from "../ui/Sheet";
import { DiffSkeleton } from "../ui/skeleton";
import { radius, space, useColors } from "../ui/theme";
import { FloatIcon } from "./ChangesPane";

/** A command as it would be typed: each argument whole, quoted when it has a space or anything a shell would read. */
export function commandLine(args: string[]): string {
  return args.map((a) => (/^[\w@%+=:,./{}~-]+$/.test(a) ? a : JSON.stringify(a))).join(" ");
}

/** What a command is for: a form's button, or what fills a choice's options. */
function purpose(c: RemoteDashboardCommand): string {
  if (c.kind === "options") return c.field ? `${c.form}: fills ${c.field}'s choices` : `${c.form}: fills a choice`;
  return `${c.form}: its button runs`;
}

/** Dashboards not yet trusted first (they are what this is for), then by name. */
export function trustOrder(list: RemoteDashboard[]): RemoteDashboard[] {
  return [...list].sort((a, b) => Number(a.trusted) - Number(b.trusted) || (a.title ?? a.file).localeCompare(b.title ?? b.file));
}

/**
 * The chat's project's dashboards (`.lantern/dashboards/` on the Mac), each with every command it runs, written out whole, so a new
 * one can be read and trusted from the phone. Trust is Face ID first, every time, and the Mac trusts only the bytes that were shown
 * (their hash): a file changed since isn't trusted. Running a dashboard stays on the Mac.
 */
export function DashboardsPane({ slot, onHide, hideLabel = "Hide", inSheet = false, title, head, float }: { slot: string; onHide: () => void; hideLabel?: string; inSheet?: boolean; title?: ReactNode; /** The phone sheet's own top (the chat's name, Close and the menu), in place of the pane's heading row. */ head?: ReactNode; float?: { floating: boolean; onToggle: () => void } }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { sync } = useController();
  const lock = useAppLock();
  const [list, setList] = useState<RemoteDashboard[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [trusting, setTrusting] = useState<string | null>(null);
  const [said, setSaid] = useState<Record<string, string>>({});
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const load = async () => {
    try {
      const l = await sync.dashboards(slot);
      if (!live.current) return;
      setList(trustOrder(l));
      setProblem(null);
    } catch (e) {
      if (live.current) setProblem((e as Error).message || "The dashboards didn't come through.");
    }
  };
  useEffect(() => {
    setList(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot]);

  const trust = async (d: RemoteDashboard) => {
    if (trusting) return;
    setTrusting(d.file);
    setSaid((m) => ({ ...m, [d.file]: "" }));
    try {
      const proof = await lock.verify(`Trust ${d.title ?? d.file} on your Mac`);
      if (!live.current || proof === "cancelled") return;
      if (proof === "unavailable") return setSaid((m) => ({ ...m, [d.file]: "Trusting needs Face ID (or Touch ID) set up on this phone, and it isn't. Turn it on in the phone's Settings." }));
      if (proof !== "ok") return setSaid((m) => ({ ...m, [d.file]: "That didn't work, so it isn't trusted. Try again." }));
      await sync.dashboardTrust(slot, d.file, d.hash);
      if (live.current) await load();
    } catch (e) {
      if (live.current) setSaid((m) => ({ ...m, [d.file]: (e as Error).message || "The Mac didn't trust it." }));
    } finally {
      if (live.current) setTrusting(null);
    }
  };

  return (
    <View testID="dashboards-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: inSheet || float?.floating ? 16 : insets.top + 6 }}>
      {head ?? (
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          {title ?? (
            <Txt variant="heading" accessibilityRole="header">
              Dashboards
            </Txt>
          )}
          <Txt variant="small" tone="ink2">
            Read what each runs, then trust it. Running stays on your Mac.
          </Txt>
        </View>
        {float && (
          <PressScale accessibilityRole="button" accessibilityLabel={float.floating ? "Put the dashboards beside the chat" : "Float the dashboards over the chat"} onPress={float.onToggle} haptic="select" hitSlop={8} scaleTo={0.88} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <FloatIcon floating={float.floating} color={colors.ink} />
          </PressScale>
        )}
        <SheetPill label={hideLabel} onPress={onHide} />
      </View>
      )}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: insets.bottom + 24, gap: space.lg }}>
        {problem && (
          <View style={{ gap: 4, alignItems: "flex-start" }}>
            <Txt tone="stop" accessibilityRole="alert">
              {problem}
            </Txt>
            <Button label="Try again" kind="ghost" onPress={() => void load()} />
          </View>
        )}
        {list === null ? (
          problem ? null : <DiffSkeleton />
        ) : list.length === 0 ? (
          <Txt variant="body" tone="ink2">
            This project has no dashboards. Ask Claude to make one: it writes it in .lantern/dashboards/.
          </Txt>
        ) : (
          list.map((d) => (
            <View key={d.file} testID={`dashboard-${d.file}`} style={{ backgroundColor: colors.paper, borderRadius: radius.block, padding: space.lg, gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="body" style={{ fontWeight: "600" }}>
                    {d.title ?? d.file}
                  </Txt>
                  {d.title && (
                    <Txt variant="tiny" tone="ink3">
                      {d.file}
                    </Txt>
                  )}
                </View>
                <Txt variant="small" tone={d.trusted ? "go" : d.problems.length ? "stop" : "ink2"} style={{ fontWeight: "500" }}>
                  {d.trusted ? "Trusted" : d.problems.length ? "Can't be used" : "Not trusted"}
                </Txt>
              </View>
              {d.problems.map((p, i) => (
                <Txt key={i} variant="small" tone="stop">
                  {p}
                </Txt>
              ))}
              {d.commands.length === 0 && !d.problems.length && (
                <Txt variant="small" tone="ink2">
                  It runs no commands.
                </Txt>
              )}
              {d.commands.map((c, i) => (
                <View key={i} style={{ gap: 4 }}>
                  <Txt variant="tiny" tone="ink2">
                    {purpose(c)}
                  </Txt>
                  <View style={{ backgroundColor: colors.card, borderRadius: radius.inner, paddingVertical: 8, paddingHorizontal: 10 }}>
                    <Txt variant="mono" selectable>
                      {commandLine(c.command)}
                    </Txt>
                  </View>
                  {c.error ? (
                    <Txt variant="tiny" tone="stop">
                      {c.error}
                    </Txt>
                  ) : c.program ? (
                    <Txt variant="tiny" tone="ink3" numberOfLines={1}>
                      {c.program}
                    </Txt>
                  ) : null}
                </View>
              ))}
              {!d.trusted && !d.problems.length && (
                <View style={{ alignItems: "flex-start", paddingTop: 4 }}>
                  <Button label={trusting === d.file ? "Trusting…" : "Trust"} kind="ink" disabled={!!trusting} accessibilityHint="Asks for Face ID, then lets your Mac run these commands when you press a dashboard's button there" onPress={() => void trust(d)} />
                </View>
              )}
              {!!said[d.file] && (
                <Txt variant="small" tone="stop" accessibilityRole="alert">
                  {said[d.file]}
                </Txt>
              )}
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}
