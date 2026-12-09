import { useState } from "react";
import { View } from "react-native";
import { useMacCan } from "../shell/useControls";
import { Txt } from "../ui/components";
import { Chevron } from "../ui/Chevron";
import { PressScale } from "../ui/motion";
import { radius, shadow, useColors } from "../ui/theme";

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

/** The sheet's heading as a menu: what it shows, and (opened) what else it can. */
export function PanelMenu({ value, onPick, artifacts = false, todos = false }: { value: Panel; onPick?: (p: Panel) => void; /** Whether the Mac can show artifacts, and to-dos: a menu offers only what it can. */ artifacts?: boolean; todos?: boolean }) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const pulls = useMacCan("pulls");
  const dashboards = useMacCan("dashboards");
  const label = PANELS.find((p) => p.value === value)?.label ?? value;
  const offered: Record<Panel, boolean> = { changes: true, artifacts, todos, pulls, dashboards };
  const panels = PANELS.filter((p) => offered[p.value] || p.value === value);
  return (
    <View style={{ alignSelf: "flex-start", zIndex: 2 }}>
      <PressScale accessibilityRole="button" accessibilityLabel={`Showing ${label}`} accessibilityHint="Choose what this sheet shows" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} haptic="select" scaleTo={0.97} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Txt variant="heading" accessibilityRole="header">
          {label}
        </Txt>
        {/* Down while closed, as a menu's is; up while it is open. */}
        <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <Chevron open color={colors.ink2} />
        </View>
      </PressScale>
      {open && (
        <View accessibilityRole="menu" style={[{ position: "absolute", top: 32, left: -8, minWidth: 200, backgroundColor: colors.card, borderRadius: radius.inner, borderWidth: 1, borderColor: colors.rule, paddingVertical: 4 }, shadow.card]}>
          {panels.map((p) => (
            <PressScale
              key={p.value}
              accessibilityRole="menuitem"
              accessibilityState={{ selected: p.value === value }}
              onPress={() => {
                setOpen(false);
                onPick?.(p.value);
              }}
              haptic="select"
              scaleTo={0.98}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 10, paddingHorizontal: 14 }}
            >
              <Txt variant="body" style={{ fontWeight: p.value === value ? "700" : "400" }}>
                {p.label}
              </Txt>
              {p.value === value && (
                <Txt variant="body" tone="cobalt">
                  ✓
                </Txt>
              )}
            </PressScale>
          ))}
        </View>
      )}
    </View>
  );
}
