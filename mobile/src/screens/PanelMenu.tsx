import type { ReactNode } from "react";
import { View } from "react-native";
import { useMacCan } from "../shell/useControls";
import { Txt } from "../ui/components";
import { PressScale } from "../ui/motion";
import { SheetPill } from "../ui/Sheet";
import { radius, shadow, space, useColors } from "../ui/theme";

/**
 * What the chat's sheet beside it can show: what it changed, the artifacts of its folder (a Mac that lists "artifacts"), and its
 * project's to-do list (a Mac that lists "todos"), its pull requests ("pulls") and its dashboards ("dashboards").
 */
export type Panel = "changes" | "artifacts" | "todos" | "pulls" | "dashboards";

const PANELS: { value: Panel; label: string }[] = [
  { value: "changes", label: "Changes" },
  { value: "artifacts", label: "Artifacts" },
  { value: "todos", label: "To-dos" },
  { value: "pulls", label: "Pull requests" },
  { value: "dashboards", label: "Dashboards" },
];

/** Whether the connected Mac can show a panel: Changes always. */
export function usePanelCan(): (p: Panel) => boolean {
  const can = { artifacts: useMacCan("artifacts"), todos: useMacCan("todos"), pulls: useMacCan("pulls"), dashboards: useMacCan("dashboards") };
  return (p) => p === "changes" || can[p];
}

/** The title bar's icon for the sheet: a page with a line added and a line taken out. */
export function ChangesIcon({ color }: { color: string }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 16, height: 20, borderRadius: 3, borderWidth: 2, borderColor: color, alignItems: "center", justifyContent: "center", gap: 3 }}>
      {/* + */}
      <View style={{ width: 8, height: 8, alignItems: "center", justifyContent: "center" }}>
        <View style={{ position: "absolute", width: 8, height: 2, borderRadius: 1, backgroundColor: color }} />
        <View style={{ position: "absolute", width: 2, height: 8, borderRadius: 1, backgroundColor: color }} />
      </View>
      {/* − */}
      <View style={{ width: 8, height: 2, borderRadius: 1, backgroundColor: color }} />
    </View>
  );
}

/** The segments' short names: a phone's sheet fits four across. */
const SHORT: Record<Panel, string> = { changes: "Changes", artifacts: "Artifacts", todos: "To-dos", pulls: "PRs", dashboards: "Dashboards" };

/**
 * The sheet's heading as a segmented control (Saffron & Ink): what it shows, beside what else it can. To-dos have their own
 * place now, so they show as a segment only while the sheet is on them.
 */
export function PanelMenu({ value, onPick, artifacts = false }: { value: Panel; onPick?: (p: Panel) => void; /** Whether the Mac can show artifacts, and to-dos: the control offers only what it can. */ artifacts?: boolean; todos?: boolean }) {
  const colors = useColors();
  const pulls = useMacCan("pulls");
  const dashboards = useMacCan("dashboards");
  const offered: Record<Panel, boolean> = { changes: true, artifacts, todos: false, pulls, dashboards };
  const panels = PANELS.filter((p) => offered[p.value] || p.value === value);
  if (panels.length < 2)
    return (
      <Txt variant="heading" accessibilityRole="header">
        {PANELS.find((p) => p.value === value)?.label ?? value}
      </Txt>
    );
  return (
    <View accessibilityRole="tablist" accessibilityLabel="What this sheet shows" style={{ flexDirection: "row", alignSelf: "stretch", padding: 2, gap: 2, minHeight: 36, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#7676803d" : "#7676801f" }}>
      {panels.map((p) => {
        const on = p.value === value;
        return (
          <PressScale
            key={p.value}
            accessibilityRole="tab"
            accessibilityLabel={p.label}
            accessibilityState={{ selected: on }}
            onPress={() => !on && onPick?.(p.value)}
            haptic="select"
            scaleTo={0.96}
            style={[{ flex: 1, minHeight: 32, paddingHorizontal: 4, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, backgroundColor: on ? (colors.isDark ? "#636366" : colors.card) : "transparent" }, on && !colors.isDark && shadow.card]}
          >
            <Txt variant="small" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 13, lineHeight: 18, fontWeight: on ? "600" : "500" }}>
              {SHORT[p.value]}
            </Txt>
          </PressScale>
        );
      })}
    </View>
  );
}

/** The sheet's grabber, as the pane boards draw it: a 36 by 5 bar in the middle, above everything else. */
export function Grabber() {
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: "#48484a", alignSelf: "center" }} />;
}

/**
 * The top of the chat's sheet on a phone, as the pane boards draw it: the chat's name, quiet, and Close on the first line, and under
 * them what the sheet shows (`menu`).
 */
export function SheetHead({ over, menu, onClose }: { over: string; menu: ReactNode; onClose: () => void }) {
  return (
    <View style={{ gap: 14, paddingHorizontal: space.lg, paddingBottom: 14 }}>
      <Grabber />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Txt variant="small" tone="ink2" numberOfLines={1} style={{ flex: 1, fontSize: 15, lineHeight: 20 }}>
          {over}
        </Txt>
        <SheetPill label="Close" onPress={onClose} />
      </View>
      {menu}
    </View>
  );
}
