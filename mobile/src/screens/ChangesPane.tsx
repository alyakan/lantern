import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemoteChangeScope } from "../protocol/generated/RemoteChangeScope";
import { useController, useSyncState } from "../shell/hooks";
import { useMacCan } from "../shell/useControls";
import { emptyView } from "../sync/reducer";
import { Button, Eyebrow, Num, Txt } from "../ui/components";
import { Glass } from "../ui/Glass";
import { SheetPill } from "../ui/Sheet";
import { PressScale } from "../ui/motion";
import { DiffSkeleton } from "../ui/skeleton";
import { radius, softChoice, space, useColors } from "../ui/theme";
import { changedFileOf, changedFiles, changesLine, EMPTY_SCOPE, fromMac, inEditOrder, SCOPES, withLinked, type ChangedFile } from "../view/changes";
import { diffHunks } from "../view/fileDiff";
import { DiffView } from "./DiffView";
import { Grabber } from "./PanelMenu";

/**
 * A tablet's right-hand pane: the files changed, and a diff of the one chosen, read from the Mac the way the chat's own "What
 * changed" sheet reads it. Read-only: nothing here writes anything. A Mac that lists "changescopes" shows three views, as its own
 * Changes tab does: what the chat changed, everything uncommitted, and the branch's commits.
 */
export function ChangesPane({ slot, onHide, hideLabel = "Hide", inSheet = false, title, head, float, focus }: { slot: string; onHide: () => void; /** What the button that puts it away says. */ hideLabel?: string; /** On a phone it is a sheet over the chat, which starts below the clock already. */ inSheet?: boolean; /** In place of the "Changes" heading (the phone's sheet: a menu of what it can show). */ title?: ReactNode; /** The phone sheet's own top (the chat's name, Close and the menu), in place of the pane's heading row. */ head?: ReactNode; /** A tablet's pane beside the chat can float over it as a big card, and go back (`floating` says where it is). */ float?: { floating: boolean; onToggle: () => void }; /** A file link tapped in the chat: the file to show, listed or not (`n` counts the taps, so the same file tapped again is picked again). */ focus?: { path: string; n: number } }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const controller = useController();
  const { views } = useSyncState();
  const canScopes = useMacCan("changescopes");
  const [scope, setScope] = useState<RemoteChangeScope>("chat");
  const local = changedFiles((views[slot] ?? emptyView).items);
  // The Mac's list of the view: for the chat it also has what changed beside Claude's edits (a script's). Asked again when
  // the chat edits something, which changes the other views too.
  const [listed, setListed] = useState<{ scope: RemoteChangeScope; files: ChangedFile[]; base: string | null } | { scope: RemoteChangeScope; error: string } | null>(null);
  const edits = `${local.length}:${local.reduce((n, f) => n + f.added + f.removed, 0)}`;
  // Try again after a list or a diff that didn't come: asked again by bumping this.
  const [asks, setAsks] = useState(0);
  const again = () => setAsks((n) => n + 1);
  useEffect(() => {
    if (!canScopes) return;
    let live = true;
    controller.sync.changes(slot, scope).then(
      (c) => live && setListed({ scope, files: fromMac(c.files), base: c.base }),
      (e: Error) => live && setListed({ scope, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [canScopes, controller, slot, scope, edits, asks]);
  const mine = listed?.scope === scope ? listed : null;
  // The chat's own edits stand in until the Mac's list comes (and are all there is from an older Mac).
  const known: ChangedFile[] | null = mine && "files" in mine ? (scope === "chat" ? inEditOrder(mine.files, local) : mine.files) : scope === "chat" ? local : null;
  const failed = mine && "error" in mine ? mine.error : null;
  // A file a link named stays on the list, at its top, when it isn't one of it.
  const [linked, setLinked] = useState<string | null>(focus?.path ?? null);
  const [picked, setPicked] = useState<string | null>(focus?.path ?? null);
  // A phone's sheet lists the files, and a file's diff is a page of its own (a link tapped in the chat opens on it).
  const [reading, setReading] = useState(!!focus);
  useEffect(() => {
    if (!focus) return;
    setLinked(focus.path);
    setPicked(focus.path);
    setReading(true);
  }, [focus?.n]);
  const files = known ? withLinked(known, linked) : linked ? withLinked([], linked) : [];
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The file shown is the one chosen while it is still in the list, else the first.
  const path = (picked ? changedFileOf(files, picked) : null) ?? files[0]?.path ?? null;
  const shownFile = files.find((f) => f.path === path);
  const load = useCallback((p: string) => controller.sync.diff(slot, p, canScopes ? scope : undefined), [controller, slot, scope, canScopes]);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setText(null);
    setError(null);
    load(path).then(
      (t) => live && setText(t),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
    // The diff of a file is read again when the file's own counts change (Claude edited it again).
  }, [path, load, shownFile?.added, shownFile?.removed, asks]);
  const pickScope = (s: RemoteChangeScope) => {
    if (s === scope) return;
    setScope(s);
    setPicked(null);
    setLinked(null);
  };
  const line = [changesLine(files.filter((f) => !f.linked)), scope === "branch" && mine && "files" in mine && mine.base ? `against ${mine.base}` : null].filter(Boolean).join(" · ");
  if (head)
    return (
      <PhoneChanges
        head={head}
        scope={scope}
        canScopes={canScopes}
        onScope={pickScope}
        files={files}
        known={!!known}
        failed={failed}
        base={scope === "branch" && mine && "files" in mine ? mine.base : null}
        path={path}
        reading={reading}
        onRead={(p) => {
          setPicked(p);
          setReading(true);
        }}
        onBack={() => setReading(false)}
        text={text}
        error={error}
        again={again}
      />
    );
  return (
    <View testID="changes-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: inSheet || float?.floating ? 16 : insets.top + 6 }}>
      {head ?? (
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          {title ?? (
            <Txt variant="heading" accessibilityRole="header">
              Changes
            </Txt>
          )}
          {!!line && (
            <Txt variant="small" tone="ink2">
              {line}
            </Txt>
          )}
        </View>
        {float && (
          <PressScale accessibilityRole="button" accessibilityLabel={float.floating ? "Put the changes beside the chat" : "Float the changes over the chat"} onPress={float.onToggle} haptic="select" hitSlop={8} scaleTo={0.88} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <FloatIcon floating={float.floating} color={colors.ink} />
          </PressScale>
        )}
        <SheetPill label={hideLabel} onPress={onHide} />
      </View>
      )}
      {canScopes && <ScopeSwitch value={scope} onChange={pickScope} />}
      {files.length === 0 ? (
        known || failed ? (
          <View style={{ padding: space.lg, gap: 4, alignItems: "flex-start" }}>
            <Txt variant="body" tone="ink2" accessibilityRole={failed ? "alert" : undefined}>
              {failed ?? EMPTY_SCOPE[scope]}
            </Txt>
            {failed && <Button label="Try again" kind="ghost" onPress={again} />}
          </View>
        ) : (
          <View style={{ padding: space.lg }}>
            <DiffSkeleton />
          </View>
        )
      ) : (
        <>
          <ScrollView style={{ maxHeight: 132, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: space.lg - 6, paddingBottom: 6 }}>
            {files.map((f) => (
              <PressScale key={f.path} accessibilityRole="button" accessibilityLabel={f.linked ? `${f.name}, from a link` : `${f.name}, ${f.created ? "new, " : ""}${f.added} added, ${f.removed} removed`} accessibilityState={{ selected: f.path === path }} onPress={() => setPicked(f.path)} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5, paddingHorizontal: 8, borderRadius: radius.inner, backgroundColor: f.path === path ? colors.paper : "transparent" }}>
                <View style={{ flex: 1, flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                  <Txt variant="small" numberOfLines={1} style={{ fontWeight: "600", flexShrink: 0, maxWidth: "70%" }}>
                    {f.name}
                  </Txt>
                  {!!f.folder && (
                    <Txt variant="tiny" tone="ink3" numberOfLines={1} ellipsizeMode="head" style={{ flex: 1 }}>
                      {f.folder}
                    </Txt>
                  )}
                </View>
                {f.linked ? (
                  <Txt variant="tiny" tone="ink3">
                    linked
                  </Txt>
                ) : (
                  <>
                    {f.created && (
                      <Txt variant="tiny" tone="go" style={{ fontWeight: "700" }}>
                        new
                      </Txt>
                    )}
                    <Txt variant="tiny" tone="go">
                      +{f.added}
                    </Txt>
                    <Txt variant="tiny" tone="stop">
                      −{f.removed}
                    </Txt>
                  </>
                )}
              </PressScale>
            ))}
          </ScrollView>
          <View style={{ height: 1, backgroundColor: colors.rule }} />
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: space.lg, paddingBottom: insets.bottom + 16 }}>
            {path && (
              <Txt variant="tiny" tone="ink3" numberOfLines={1} ellipsizeMode="head" style={{ marginBottom: 6, paddingHorizontal: space.lg }}>
                {path}
              </Txt>
            )}
            {text === null && !error && (
              <View style={{ paddingHorizontal: space.lg }}>
                <DiffSkeleton />
              </View>
            )}
            {!!error && (
              <View style={{ paddingHorizontal: space.lg, gap: 4, alignItems: "flex-start" }}>
                <Txt tone="stop" accessibilityRole="alert">
                  {error}
                </Txt>
                <Button label="Try again" kind="ghost" onPress={again} />
              </View>
            )}
            {text !== null && path && <DiffView path={path} text={text} />}
          </ScrollView>
        </>
      )}
    </View>
  );
}

/** A file's share of added and removed lines as five squares, as GitHub draws a change's size. */
function DiffStat({ added, removed }: { added: number; removed: number }) {
  const colors = useColors();
  const total = added + removed;
  // Rounded down, but a change with both kinds of line always shows both colours (+7 −3 is three green, two red).
  let green = total === 0 ? 0 : Math.floor((added / total) * 5);
  if (removed > 0 && green === 5) green = 4;
  if (added > 0 && green === 0) green = 1;
  return (
    <View accessibilityElementsHidden style={{ flexDirection: "row", gap: 2, width: 44 }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <View key={i} style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: total === 0 ? (colors.isDark ? "#39393d" : colors.rule) : i < green ? colors.go : colors.stop }} />
      ))}
    </View>
  );
}

/** Added and taken lines, in the rounded face: "+41 −9", either left out when it is none. */
function Counts({ added, removed, size = 13 }: { added: number; removed: number; size?: number }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", gap: size > 13 ? 5 : 4, alignItems: "baseline" }}>
      {added > 0 && <Num size={size} color={colors.go}>{`+${added}`}</Num>}
      {removed > 0 && <Num size={size} color={colors.stop}>{`−${removed}`}</Num>}
    </View>
  );
}

/**
 * The chat's changes on a phone, as the pane boards draw them: what the view holds in big figures with the view to switch to
 * beside it, the files on one card each with its counts and size, and a file's diff as a page of its own, on the code's dark
 * ground, with the previous and next file at its foot.
 */
function PhoneChanges({ head, scope, canScopes, onScope, files, known, failed, base, path, reading, onRead, onBack, text, error, again }: { head: ReactNode; scope: RemoteChangeScope; canScopes: boolean; onScope: (s: RemoteChangeScope) => void; files: ChangedFile[]; known: boolean; failed: string | null; base: string | null; path: string | null; reading: boolean; onRead: (path: string) => void; onBack: () => void; text: string | null; error: string | null; again: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [choosing, setChoosing] = useState(false);
  const listed = files.filter((f) => !f.linked);
  const added = listed.reduce((n, f) => n + f.added, 0);
  const removed = listed.reduce((n, f) => n + f.removed, 0);
  const scopeLabel = SCOPES.find((s) => s.value === scope)?.label ?? "This chat";
  const at = path ? files.findIndex((f) => f.path === path) : -1;
  const shown = at >= 0 ? files[at] : null;
  const raised = colors.isDark ? colors.raised : colors.paper;
  // A change of several hunks, or one in a function it can name, is drawn a card a hunk; one bare hunk stays one card.
  const hunks = useMemo(() => (text ? diffHunks(text) : []), [text]);
  const named = hunks.length > 1 || hunks.some((h) => h.name);
  if (reading && shown && path) {
    return (
      <View testID="changes-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: 12 }}>
        <View style={{ marginBottom: 14 }}>
          <Grabber />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: space.lg, paddingBottom: 14 }}>
          <BackPill label="Changes" onPress={onBack} />
          <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>
            <Txt variant="body" accessibilityRole="header" numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
              {shown.name}
            </Txt>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
              {!shown.linked && <Counts added={shown.added} removed={shown.removed} />}
              <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18 }}>
                {`${shown.linked ? "" : "· "}${at + 1} of ${files.length}`}
              </Txt>
            </View>
          </View>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16, gap: 14 }}>
          {!!shown.folder && !named && (
            <Txt variant="small" tone="ink2" numberOfLines={1} ellipsizeMode="head" style={{ paddingHorizontal: space.lg, fontSize: 13, lineHeight: 18 }}>
              {shown.folder}
            </Txt>
          )}
          {text === null && !error && (
            <View style={{ paddingHorizontal: space.lg }}>
              <DiffSkeleton />
            </View>
          )}
          {!!error && (
            <View style={{ paddingHorizontal: space.lg, gap: 4, alignItems: "flex-start" }}>
              <Txt tone="stop" accessibilityRole="alert">
                {error}
              </Txt>
              <Button label="Try again" kind="ghost" onPress={again} />
            </View>
          )}
          {text !== null &&
            (named ? (
              // As the PaneDiff board draws a change: each hunk in a card of its own, under the folder and the function it is in.
              hunks.map((h, i) => (
                <View key={i} style={{ gap: 14 }}>
                  <Txt variant="small" tone="ink2" numberOfLines={1} ellipsizeMode="head" style={{ paddingHorizontal: space.lg, fontSize: 13, lineHeight: 18 }}>
                    {[shown.folder, h.name].filter(Boolean).join(" · ")}
                  </Txt>
                  <View style={{ marginHorizontal: 8, borderRadius: 18, paddingVertical: 10, overflow: "hidden", backgroundColor: colors.isDark ? "#000000" : colors.paper }}>
                    <DiffView path={path} text={h.text} gaps={false} plain />
                  </View>
                </View>
              ))
            ) : (
              <View style={{ marginHorizontal: 8, borderRadius: 18, paddingVertical: 10, overflow: "hidden", backgroundColor: colors.isDark ? "#000000" : colors.paper }}>
                <DiffView path={path} text={text} plain />
              </View>
            ))}
        </ScrollView>
        <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: space.lg, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 16) }}>
          <FileStep label="Previous file" disabled={at <= 0} onPress={() => onRead(files[at - 1].path)} />
          <FileStep label="Next file" disabled={at >= files.length - 1} onPress={() => onRead(files[at + 1].path)} />
        </View>
      </View>
    );
  }
  return (
    <View testID="changes-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: 12 }}>
      {head}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 10 }}>
          <View accessible accessibilityLabel={`${scopeLabel}: ${listed.length === 1 ? "1 file" : `${listed.length} files`}, ${added} added, ${removed} removed${base ? `, against ${base}` : ""}`} style={{ flexShrink: 1 }}>
            <Eyebrow color={colors.working}>{scopeLabel}</Eyebrow>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
              <Num size={32} style={{ lineHeight: 34 }}>
                {listed.length}
              </Num>
              <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20 }}>
                {listed.length === 1 ? "file" : "files"}
              </Txt>
              <Counts added={added} removed={removed} size={17} />
            </View>
            {!!base && (
              <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18 }}>
                against {base}
              </Txt>
            )}
          </View>
          {canScopes && (
            <PressScale accessibilityRole="button" accessibilityLabel={`Show changes of: ${scopeLabel.toLowerCase()}`} accessibilityState={{ expanded: choosing }} onPress={() => setChoosing((c) => !c)} haptic="select" scaleTo={0.95} style={{ minHeight: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: raised, flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Txt variant="small" style={{ fontSize: 13, lineHeight: 18, fontWeight: "600" }}>
                {scopeLabel}
              </Txt>
              <Svg width={10} height={6} viewBox="0 0 10 6">
                <Path d={choosing ? "m1 5 4-4 4 4" : "m1 1 4 4 4-4"} fill="none" stroke={colors.ink2} strokeWidth={1.8} strokeLinecap="round" />
              </Svg>
            </PressScale>
          )}
        </View>
        {choosing && (
          <View accessibilityRole="menu" style={{ backgroundColor: raised, borderRadius: 14, overflow: "hidden" }}>
            {SCOPES.map((o, i) => (
              <View key={o.value}>
                {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: 14 }} />}
                <PressScale accessibilityRole="menuitem" accessibilityLabel={o.label} accessibilityState={{ selected: o.value === scope }} onPress={() => { setChoosing(false); onScope(o.value); }} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, minHeight: 44 }}>
                  <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: o.value === scope ? "600" : "400" }}>
                    {o.label}
                  </Txt>
                  {o.value === scope && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.hi }} />}
                </PressScale>
              </View>
            ))}
          </View>
        )}
        {files.length === 0 ? (
          known || failed ? (
            <View style={{ gap: 4, alignItems: "flex-start" }}>
              <Txt variant="body" tone="ink2" accessibilityRole={failed ? "alert" : undefined}>
                {failed ?? EMPTY_SCOPE[scope]}
              </Txt>
              {failed && <Button label="Try again" kind="ghost" onPress={again} />}
            </View>
          ) : (
            <DiffSkeleton />
          )
        ) : (
          <>
            <View style={{ backgroundColor: raised, borderRadius: 18, overflow: "hidden" }}>
              {files.map((f, i) => (
                <View key={f.path}>
                  {i > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: 14 }} />}
                  <PressScale accessibilityRole="button" accessibilityLabel={f.linked ? `${f.name}, from a link` : `${f.name}, ${f.created ? "new, " : f.deleted ? "deleted, " : ""}${f.added} added, ${f.removed} removed`} accessibilityHint="Opens its diff" onPress={() => onRead(f.path)} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 14 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      {/* A deleted file is struck through and quiet, as the PaneChanges board draws it. */}
                      <Txt variant="body" numberOfLines={1} tone={f.deleted ? "ink2" : undefined} style={[{ fontSize: 15, lineHeight: 20, fontWeight: "600" }, f.deleted ? { textDecorationLine: "line-through" } : null]}>
                        {f.name}
                      </Txt>
                      <Txt variant="small" tone="ink2" numberOfLines={1} ellipsizeMode="head" style={{ fontSize: 13, lineHeight: 18 }}>
                        {[f.folder, f.created ? "new" : null, f.deleted ? "deleted" : null, f.linked ? "linked" : null].filter(Boolean).join(" · ")}
                      </Txt>
                    </View>
                    {!f.linked && (
                      <View style={{ alignItems: "flex-end", gap: 4 }}>
                        <Counts added={f.added} removed={f.removed} />
                        <DiffStat added={f.added} removed={f.removed} />
                      </View>
                    )}
                  </PressScale>
                </View>
              ))}
            </View>
            <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 18, textAlign: "center" }}>
              {canScopes ? `Tap a file for its diff · “${scopeLabel}” switches to ${SCOPES.filter((s) => s.value !== scope).map((s) => s.label).join(" or ")}` : "Tap a file for its diff"}
            </Txt>
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** Previous file, Next file: at the foot of a diff, raised capsules the width of half the sheet. */
function FileStep({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} opacity={disabled ? 0.4 : 1} onPress={onPress} haptic="select" scaleTo={0.96} style={{ flex: 1, minHeight: 44, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#7676803d" : colors.wash, alignItems: "center", justifyContent: "center" }}>
      <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
        {label}
      </Txt>
    </PressScale>
  );
}

/** The pane's three views, as the Mac's Changes tab has them. */
function ScopeSwitch({ value, onChange }: { value: RemoteChangeScope; onChange: (s: RemoteChangeScope) => void }) {
  const colors = useColors();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", alignSelf: "flex-start", marginHorizontal: space.lg, marginBottom: 8, gap: 6 }}>
      {SCOPES.map((s) => (
        <PressScale key={s.value} accessibilityRole="tab" accessibilityState={{ selected: value === s.value }} onPress={() => onChange(s.value)} haptic="select" scaleTo={0.94} style={{ paddingHorizontal: 14, minHeight: 32, justifyContent: "center", borderRadius: radius.pill, ...softChoice(colors, value === s.value) }}>
          <Txt variant="small" tone={value === s.value ? "ink" : "ink2"} style={{ fontWeight: value === s.value ? "700" : "500" }}>
            {s.label}
          </Txt>
        </PressScale>
      ))}
    </View>
  );
}

/** A window with a card in its middle (float it), or with a pane down its right (put it back beside the chat). */
export function FloatIcon({ floating, color }: { floating: boolean; color: string }) {
  return (
    <View accessibilityElementsHidden style={{ width: 22, height: 17, borderRadius: 4, borderWidth: 2, borderColor: color, flexDirection: "row", alignItems: floating ? "stretch" : "center", justifyContent: floating ? "flex-end" : "center", overflow: "hidden" }}>
      {floating ? <View style={{ width: 7, backgroundColor: color }} /> : <View style={{ width: 10, height: 7, borderRadius: 1.5, backgroundColor: color }} />}
    </View>
  );
}

/** The way back from a page of a phone's sheet to its list: a capsule of glass with a chevron and the list's name. */
export function BackPill({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={`Back to ${label}`} onPress={onPress} haptic="select" scaleTo={0.94} hitSlop={4}>
      <Glass lift={0.1} style={{ minHeight: 36, paddingLeft: 10, paddingRight: 14, borderRadius: radius.pill, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Svg width={8} height={12} viewBox="0 0 8 12">
          <Path d="M6 2 2 6l4 4" fill="none" stroke={colors.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
        <Txt variant="body" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
          {label}
        </Txt>
      </Glass>
    </PressScale>
  );
}
