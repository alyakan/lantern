import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useController, useSyncState } from "../shell/hooks";
import { emptyView } from "../sync/reducer";
import { ArtifactPage } from "../ui/ArtifactPage";
import { Button, Num, Txt } from "../ui/components";
import { SheetPill } from "../ui/Sheet";
import { Markdown } from "../ui/Markdown";
import { PressScale } from "../ui/motion";
import { DiffSkeleton } from "../ui/skeleton";
import { radius, space, useColors } from "../ui/theme";
import { changedFiles } from "../view/changes";
import { ago } from "../view/home";
import { artifactFolder, artifactHeading, artifactTitle, changedWhen, KIND_LABEL, MERMAID_NOTE, WEB_NOTE, type Artifact, type ArtifactKind } from "../view/artifacts";
import { BackPill, FloatIcon } from "./ChangesPane";
import { Grabber } from "./PanelMenu";

/**
 * What the open chat's folder keeps in `.lantern/artifacts/` on the Mac (pages, pictures, notes and diagrams Claude wrote to be
 * looked at), read over the same connection as the chat. Read-only: nothing here writes anything. HTML and SVG are drawn with
 * scripts off (see ArtifactPage), Markdown as the chat's own is, and a diagram as its source.
 */
export function ArtifactsPane({ slot, onHide, hideLabel = "Hide", inSheet = false, title, head, float }: { slot: string; onHide: () => void; hideLabel?: string; inSheet?: boolean; /** In place of the "Artifacts" heading (a menu of what the sheet can show). */ title?: ReactNode; /** The phone sheet's own top (the chat's name, Close and the menu), in place of the pane's heading row. */ head?: ReactNode; /** A tablet's pane can float over the chat as a card, and go back. */ float?: { floating: boolean; onToggle: () => void } }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const controller = useController();
  const { views } = useSyncState();
  const [items, setItems] = useState<Artifact[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // What was read, and for which artifact (its name and stamp): another artifact's text is never drawn as this one's.
  const [read, setRead] = useState<{ name: string; text: string | null; error: string | null } | null>(null);
  // Claude writing a page is a change to a file of the chat in the artifacts folder: the list is read again when those change.
  const chatItems = (views[slot] ?? emptyView).items;
  const edits = useMemo(
    () =>
      changedFiles(chatItems)
        .filter((f) => f.path.includes("/.lantern/artifacts/"))
        .map((f) => `${f.path}:${f.added}:${f.removed}`)
        .join("|"),
    [chatItems],
  );
  // Try again after a list or a page that didn't come: asked again by bumping this.
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    let live = true;
    controller.sync.artifacts(slot).then(
      (list) => {
        if (!live) return;
        setItems(list);
        setListError(null);
      },
      (e: Error) => live && setListError(e.message),
    );
    return () => {
      live = false;
    };
  }, [controller, slot, edits, asks]);
  // On a phone (its sheet's own top given) the folder is a grid first, and only a card tapped is read; beside the chat, the first.
  const current = useMemo(() => items?.find((a) => a.name === picked) ?? (head ? null : items?.[0]) ?? null, [items, picked, head]);
  const stamp = current ? `${current.name}:${current.modified}:${current.size}` : "";
  useEffect(() => {
    if (!current) return;
    let live = true;
    controller.sync.artifactRead(slot, current.name).then(
      (t) => live && setRead({ name: current.name, text: t, error: null }),
      (e: Error) => live && setRead({ name: current.name, text: null, error: e.message }),
    );
    return () => {
      live = false;
    };
    // A page is read again when its own size or time change (Claude wrote it again): the old text stays up until the new arrives.
  }, [controller, slot, stamp, asks]);
  // The text read for another artifact is not this one's: a page being read shows its skeleton.
  const own = read && current && read.name === current.name ? read : null;
  const text = own?.text ?? null;
  const error = own?.error ?? null;
  if (head)
    return (
      <PhoneArtifacts head={head} items={items} listError={listError} current={current} text={text} error={error} onOpen={setPicked} onBack={() => setPicked(null)} onRetry={() => setAsks((n) => n + 1)} />
    );
  return (
    <View testID="artifacts-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: inSheet || float?.floating ? 16 : insets.top + 6 }}>
      {head ?? (
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingBottom: 8 }}>
        <View style={{ flex: 1 }}>
          {title ?? (
            <Txt variant="heading" accessibilityRole="header">
              Artifacts
            </Txt>
          )}
          {!!items?.length && (
            <Txt variant="small" tone="ink2">
              {items.length === 1 ? "1 artifact" : `${items.length} artifacts`}
            </Txt>
          )}
        </View>
        {float && (
          <PressScale accessibilityRole="button" accessibilityLabel={float.floating ? "Put the artifacts beside the chat" : "Float the artifacts over the chat"} onPress={float.onToggle} haptic="select" hitSlop={8} scaleTo={0.88} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <FloatIcon floating={float.floating} color={colors.ink} />
          </PressScale>
        )}
        <SheetPill label={hideLabel} onPress={onHide} />
      </View>
      )}
      {listError && (
        <View style={{ paddingHorizontal: space.lg, paddingBottom: 8, gap: 4, alignItems: "flex-start" }}>
          <Txt tone="stop" accessibilityRole="alert">
            {listError}
          </Txt>
          <Button label="Try again" kind="ghost" onPress={() => setAsks((n) => n + 1)} />
        </View>
      )}
      {items === null ? (
        // The skeleton waits for the list; a list that failed to come has said why above.
        listError ? null : (
          <View style={{ paddingHorizontal: space.lg }}>
            <DiffSkeleton />
          </View>
        )
      ) : items.length === 0 ? (
        <Txt variant="body" tone="ink2" style={{ padding: space.lg }}>
          Nothing here yet. Ask Claude to put a page, a diagram or notes in this folder's .lantern/artifacts/, and it shows up here.
        </Txt>
      ) : (
        <>
          {/* A list of rows, one under another (a strip that scrolled sideways could not be dragged on the phone); the one open is tinted. */}
          <ScrollView style={{ maxHeight: 190, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: space.lg - 6, paddingBottom: 6 }}>
            {items.map((a) => (
              <PressScale key={a.name} accessibilityRole="button" accessibilityLabel={`${artifactFolder(a.name)}${artifactTitle(a.name)}, ${KIND_LABEL[a.kind]}`} accessibilityState={{ selected: a.name === current?.name }} onPress={() => setPicked(a.name)} haptic="select" scaleTo={0.98} style={{ minHeight: 48, justifyContent: "center", paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.inner, backgroundColor: a.name === current?.name ? `${colors.ink}14` : "transparent" }}>
                <Txt variant="small" numberOfLines={1} style={{ fontWeight: a.name === current?.name ? "700" : "500" }}>
                  {artifactTitle(a.name)}
                </Txt>
                <Txt variant="tiny" tone="ink3" numberOfLines={1}>
                  {KIND_LABEL[a.kind]}
                  {a.modified ? ` · ${ago(a.modified, Date.now())}` : ""}
                </Txt>
              </PressScale>
            ))}
          </ScrollView>
          <View style={{ height: 1, backgroundColor: colors.rule }} />
          {current && <Viewer artifact={current} text={text} error={error} bottom={insets.bottom} onRetry={() => setAsks((n) => n + 1)} />}
        </>
      )}
    </View>
  );
}

function Viewer({ artifact, text, error, bottom, onRetry }: { artifact: Artifact; text: string | null; error: string | null; bottom: number; onRetry: () => void }) {
  if (error) {
    return (
      <View style={{ padding: space.lg, gap: 4, alignItems: "flex-start" }}>
        <Txt tone="stop" accessibilityRole="alert">
          {error}
        </Txt>
        <Button label="Try again" kind="ghost" onPress={onRetry} />
      </View>
    );
  }
  if (text === null) {
    return (
      <View style={{ padding: space.lg }}>
        <DiffSkeleton />
      </View>
    );
  }
  if (artifact.kind === "html" || artifact.kind === "svg") {
    return (
      <>
        <Txt variant="tiny" tone="ink3" style={{ paddingHorizontal: space.lg, paddingVertical: 6 }}>
          {WEB_NOTE}
        </Txt>
        <ArtifactPage testID="artifact-page" html={text} />
        <View style={{ height: bottom }} />
      </>
    );
  }
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: space.lg, paddingBottom: bottom + 16, gap: 8 }}>
      {artifact.kind === "mermaid" ? (
        <>
          <Txt variant="small" tone="ink2">
            {MERMAID_NOTE}
          </Txt>
          <Txt variant="mono" selectable>
            {text}
          </Txt>
        </>
      ) : (
        <Markdown text={text} />
      )}
    </ScrollView>
  );
}

/** Each kind's chip, as the board tints them: a page saffron, a picture and a diagram blue, notes grey. */
const CHIP: Record<ArtifactKind, { bg: string; fg: string; light: string }> = {
  html: { bg: "#3a2e05", fg: "#f2b705", light: "#a15c00" },
  svg: { bg: "#0c2a47", fg: "#64b5ff", light: "#1f5fbf" },
  markdown: { bg: "#3a3a3c", fg: "#ffffff", light: "#3c3c43" },
  mermaid: { bg: "#0c2a47", fg: "#64b5ff", light: "#1f5fbf" },
};

/** A card's picture: not the artifact itself (that is read only when it is opened), but what its kind looks like, drawn across the card's whole width as the board draws them. */
function Thumb({ kind }: { kind: ArtifactKind }) {
  const colors = useColors();
  const grey = colors.isDark ? "#48484a" : "#c7c7cc";
  const link = "#6e6e73";
  const bar = (height: `${number}%`, fill: string) => <View style={{ flex: 1, height, backgroundColor: fill, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />;
  const line = (width: `${number}%`, thick: number, fill: string) => <View style={{ width, height: thick, borderRadius: thick / 2, backgroundColor: fill }} />;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ height: 112, backgroundColor: colors.isDark ? "#000000" : colors.paper, overflow: "hidden" }, kind === "html" && { flexDirection: "row", alignItems: "flex-end", gap: 6, paddingTop: 16, paddingHorizontal: 16, paddingBottom: 14 }, kind === "markdown" && { padding: 16, gap: 8 }]}>
      {kind === "html" && (
        <>
          {bar("30%", grey)}
          {bar("55%", grey)}
          {bar("42%", grey)}
          {bar("80%", "#f2b705")}
        </>
      )}
      {kind === "svg" && (
        <>
          <View style={{ position: "absolute", left: 14, top: 16, width: 56, height: 28, borderRadius: 8, borderWidth: 1.5, borderColor: "#f2b705" }} />
          <View style={{ position: "absolute", right: 14, top: 16, width: 56, height: 28, borderRadius: 8, borderWidth: 1.5, borderColor: "#5ad8ff" }} />
          <View style={{ position: "absolute", alignSelf: "center", bottom: 16, width: 64, height: 28, borderRadius: 8, borderWidth: 1.5, borderColor: "#ff6a4d" }} />
          <View style={{ position: "absolute", left: 70, right: 70, top: 30, height: 1.5, backgroundColor: link }} />
          <View style={{ position: "absolute", alignSelf: "center", top: 44, bottom: 44, width: 1.5, backgroundColor: link }} />
        </>
      )}
      {kind === "markdown" && (
        <>
          {line("60%", 8, colors.ink)}
          {line("100%", 6, grey)}
          {line("90%", 6, grey)}
          {line("75%", 6, grey)}
          {line("85%", 6, grey)}
        </>
      )}
      {kind === "mermaid" && (
        <>
          <View style={{ position: "absolute", alignSelf: "center", top: 14, width: 70, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: "#9a9aa1" }} />
          <View style={{ position: "absolute", alignSelf: "center", top: 36, width: 1.5, height: 18, backgroundColor: link }} />
          <View style={{ position: "absolute", alignSelf: "center", top: 54, width: 26, height: 26, borderWidth: 1.5, borderColor: "#5ad8ff", transform: [{ rotate: "45deg" }] }} />
          <View style={{ position: "absolute", alignSelf: "center", top: 84, width: 1.5, height: 14, backgroundColor: link }} />
        </>
      )}
    </View>
  );
}

/**
 * The folder's artifacts on a phone, as the board draws them: how many, newest first, as a grid of cards (a picture of its kind,
 * its name, its kind and when), and a card tapped opens it across the sheet, with the way back to the grid.
 */
function PhoneArtifacts({ head, items, listError, current, text, error, onOpen, onBack, onRetry }: { head: ReactNode; items: Artifact[] | null; listError: string | null; current: Artifact | null; text: string | null; error: string | null; onOpen: (name: string) => void; onBack: () => void; onRetry: () => void }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const now = Date.now();
  if (current)
    return (
      <View testID="artifacts-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: 12 }}>
        <View style={{ marginBottom: 14 }}>
          <Grabber />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: space.lg, paddingBottom: 10 }}>
          <BackPill label="Artifacts" onPress={onBack} />
          <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>
            <Txt variant="body" accessibilityRole="header" numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
              {artifactTitle(current.name)}
            </Txt>
            <Txt variant="small" tone="ink2" numberOfLines={1} style={{ fontSize: 13, lineHeight: 18 }}>
              {KIND_LABEL[current.kind]}
              {current.modified ? ` · ${ago(current.modified, now)}` : ""}
            </Txt>
          </View>
        </View>
        <Viewer artifact={current} text={text} error={error} bottom={insets.bottom} onRetry={onRetry} />
      </View>
    );
  const sorted = items ? [...items].sort((a, b) => b.modified - a.modified) : null;
  return (
    <View testID="artifacts-pane" style={{ flex: 1, backgroundColor: colors.card, paddingTop: 12 }}>
      {head}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 14 }}>
        {listError && (
          <View style={{ gap: 4, alignItems: "flex-start" }}>
            <Txt tone="stop" accessibilityRole="alert">
              {listError}
            </Txt>
            <Button label="Try again" kind="ghost" onPress={onRetry} />
          </View>
        )}
        {sorted === null ? (
          listError ? null : <DiffSkeleton />
        ) : sorted.length === 0 ? (
          <Txt variant="body" tone="ink2">
            Nothing here yet. Ask Claude to put a page, a diagram or notes in this folder's .lantern/artifacts/, and it shows up here.
          </Txt>
        ) : (
          <>
            <View accessible accessibilityLabel={`${sorted.length === 1 ? "1 artifact" : `${sorted.length} artifacts`} in this folder, newest first`} style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
              <Num size={32} style={{ lineHeight: 34 }}>
                {sorted.length}
              </Num>
              <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20 }}>
                in this folder · newest first
              </Txt>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
              {sorted.map((a) => {
                const chip = CHIP[a.kind];
                return (
                  <PressScale key={a.name} accessibilityRole="button" accessibilityLabel={`${artifactFolder(a.name)}${artifactTitle(a.name)}, ${KIND_LABEL[a.kind]}`} accessibilityHint="Opens it" onPress={() => onOpen(a.name)} haptic="select" scaleTo={0.97} style={{ flexBasis: "47%", flexGrow: 1, borderRadius: 18, overflow: "hidden", backgroundColor: colors.isDark ? colors.raised : colors.paper }}>
                    <Thumb kind={a.kind} />
                    <View style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 4 }}>
                      <Txt variant="body" numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
                        {artifactHeading(a.name)}
                      </Txt>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <View style={{ paddingHorizontal: 7, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.isDark ? chip.bg : colors.wash }}>
                          <Txt variant="tiny" style={{ fontSize: 11, lineHeight: 13, fontWeight: "700", letterSpacing: 0.22, color: colors.isDark ? chip.fg : chip.light }}>
                            {KIND_LABEL[a.kind].toUpperCase()}
                          </Txt>
                        </View>
                        {!!a.modified && (
                          <Txt variant="small" tone="ink2" numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, lineHeight: 18 }}>
                            {changedWhen(ago(a.modified, now))}
                          </Txt>
                        )}
                      </View>
                    </View>
                  </PressScale>
                );
              })}
            </View>
            <Txt variant="small" tone="ink2" style={{ textAlign: "center", fontSize: 13, lineHeight: 18 }}>
              Tap one to open it full screen
            </Txt>
          </>
        )}
      </ScrollView>
    </View>
  );
}
