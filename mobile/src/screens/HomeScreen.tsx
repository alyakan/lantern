import { tightest, tightestText } from "../view/providerUsage";
import { Fragment, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { useToTop } from "../ui/useToTop";
import { Animated, LayoutAnimation, Platform, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { loadFolded, loadGrouping, saveFolded, saveGrouping } from "../prefs";
import { known } from "../prefsKnown";
import { markSeen, markUnread, settleSeen, useSeen } from "../seen";
import { setPinned, settlePins, usePins } from "../pins";
import { useConnectionState, useController, useSyncState } from "../shell/hooks";
import { useMacCan } from "../shell/useControls";
import { useTipJar, useTips } from "../shell/tipsContext";
import { Button, Tag, Tile, Txt } from "../ui/components";
import { FadeSlideIn, PressScale, PulseDot, run, skips } from "../ui/motion";
import { useAccent } from "../ui/accent";
import { Chevron } from "../ui/Chevron";
import { Glide } from "../ui/Glide";
import { DarkLantern } from "../ui/lanterns";
import { PinIcon } from "../ui/PinIcon";
import { Dots, HomeSkeleton } from "../ui/skeleton";
import { SwipeRow } from "../ui/SwipeRow";
import { radius, shadow, space, useColors } from "../ui/theme";
import { countsOf, diffPreviewOf } from "../view/diffPreview";
import { gutterFor } from "../view/layout";
import { useLayout } from "../shell/useLayout";
import { cards, groups, headline, matches, projectTint, rows, sections, teamSummary, type Card, type Grouping, type Group, type Row } from "../view/home";
import type { Draft } from "./NewChatSheet";
import type { ChatStart } from "../sync/reducer";
import { HomeSearch } from "./HomeSearch";

import { ChatActionsSheet } from "./ChatActions";
import { CloseChatSheet } from "./CloseChat";
import { TOP_BAR_GAP, TOP_BAR_HEIGHT, TopBar } from "../ui/TopBar";
import { UsageRing } from "../ui/UsageRing";
import { tabBarRoom } from "../ui/TabBar";
import { nextSteps } from "../view/work";
import { SearchBar, type BarSearch } from "./SearchBar";
import { COMPOSER_FILL } from "../ui/Glass";
import { Deck } from "./NeedsDeck";
import { WebCards } from "./WebCards";
import { FocusGlyph, SingleBanner, SingleSheet } from "./SingleProject";

export interface HomeProps {
  onOpenChat: (slot: string) => void;
  /** Opens the full-screen decision for one prompt. */
  onReview: (slot: string, requestId: string) => void;
  /** The Mac's own sheet (its name, unpairing). */
  onOpenMac: () => void;
  /** Android's "Message a chat". */
  onCompose: () => void;
  /** Starts a chat in a project, with a first message the user writes (or a suggestion's draft); or carries one on. */
  onNewChat: (draft?: Draft) => void;
  /** A chat this phone asked for that isn't in the list yet: its page (or its chat, once the Mac has made it). */
  onOpenStart?: (id: string) => void;
  /** Opens the optional tips. */
  onSupport: () => void;
  /** On a tablet, Home is the side column and the chat open beside it is marked here. */
  selectedSlot?: string | null;
  /** On a tablet, whether the chats are pinned beside the chat, and the button that pins or unpins them (none on a phone). */
  pinned?: boolean;
  onTogglePin?: () => void;
  /**
   * A tablet's column goes into sections, as an iPad's sidebar does: rows at the top of the chats take it into Your work (its
   * features, each opening its page beside the column) or the Timeline, and "‹ Chats" brings it back. `work` and `timeline` are
   * what those sections list; `onRefresh` is what pulling Your work down asks for. None on a phone (Work is a tab).
   */
  column?: { section: ColumnSection; onSection: (section: ColumnSection) => void; work: ReactNode; timeline: ReactNode; onRefresh: () => Promise<unknown>; workShown: boolean };
  /** A tablet's Insights, in its main area where no chat is open (the phone has a tab for it). Its row is at the top of the chats. */
  onOpenInsights?: () => void;
  insightsShown?: boolean;
  /** On a phone, Home is the Chats tab: the tab bar's button starts a chat, search is at the top of the list, and what finished is under what needs you. */
  tabbed?: boolean;
  /** Its tab tapped again while shown (a count): back to the top of the list. */
  toTop?: number;
}

/** The sidebar, drawn: a window with its left third set apart, filled in when the chats are pinned beside the chat. */
function PinGlyph({ pinned }: { pinned: boolean }) {
  const colors = useColors();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 24, height: 18, borderRadius: 5, borderWidth: 1.5, borderColor: pinned ? colors.ink : colors.ink3, flexDirection: "row", overflow: "hidden" }}>
      <View style={{ width: 8, backgroundColor: pinned ? colors.ink : "transparent", borderRightWidth: 1.5, borderRightColor: pinned ? colors.ink : colors.ink3 }} />
    </View>
  );
}

/** How far a project card's header and chats are from its edge. */
const CARD_INSET = 16;

/** What swiping a row does: its tray (open or not, one at a time on the list) and what each button and the pin do. */
interface RowSwipe {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPin: () => void;
  /** Mark read or unread, for a chat that is waiting (others have no such thing). */
  onToggleUnread: (() => void) | null;
  /** Close it (on the Mac too), for a Mac that can. */
  onClose: (() => void) | null;
}

/** `inset`: the space on either side of the row (the page's, unless the row sits in a card that has its own). `background`: what is behind the row (the page, or its card). */
/** Where the open chat is among the rows as drawn (top to bottom), so its bar can travel from one to the next. */
interface Place {
  /** This row's place, the open chat's, and where the open chat was before (-1: none or not in the list). */
  at: number;
  selectedAt: number;
  previousAt: number;
}

/** How long the open chat's bar takes to shrink away, and to grow in (a beat later, so it reads as one bar travelling). */
const BAR_MS = 200;
const BAR_DELAY = 90;
/** How tall the bar is, at most, and how far in from the row's top and bottom it stops. */
const BAR_INSET = 10;

/**
 * The bar down the left of the open chat. It is not drawn again on the next chat, it travels: the one that was open shrinks
 * away toward the chat that is open now, and that one grows in from the side the last one was on. Which side is told by where
 * the rows are (`place`). A row that is open when it first appears just has it.
 */
function OpenBar({ selected, place, color }: { selected: boolean; place: Place; color: string }) {
  const s = useRef(new Animated.Value(selected ? 1 : 0)).current;
  const [h, setH] = useState(0);
  // Which edge it holds to while it grows or shrinks: the side of the chat it came from or goes to.
  const [side, setSide] = useState<"above" | "below" | "middle">("middle");
  const was = useRef(selected);
  useEffect(() => {
    if (was.current === selected) return;
    was.current = selected;
    const other = selected ? place.previousAt : place.selectedAt;
    setSide(other < 0 || place.at < 0 ? "middle" : other < place.at ? "above" : "below");
    s.stopAnimation();
    if (selected) run(s, 1, BAR_MS, undefined, BAR_DELAY);
    else run(s, 0, BAR_MS);
    // Only when it becomes open or stops being open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  const reach = side === "above" ? -h / 2 : side === "below" ? h / 2 : 0;
  return (
    <View accessibilityElementsHidden pointerEvents="none" testID={selected ? "selected-bar" : undefined} onLayout={(e) => setH(e.nativeEvent.layout.height)} style={{ position: "absolute", left: 0, top: BAR_INSET, bottom: BAR_INSET, width: 3 }}>
      <Animated.View style={{ flex: 1, borderRadius: 1.5, backgroundColor: color, opacity: s.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }), transform: [{ translateY: s.interpolate({ inputRange: [0, 1], outputRange: [reach, 0] }) }, { scaleY: s.interpolate({ inputRange: [0, 1], outputRange: [0.05, 1] }) }] }} />
    </View>
  );
}

function ChatRow({ row, index, onPress, onLongPress, showProject = true, inset = space.xl, selected = false, place = { at: -1, selectedAt: -1, previousAt: -1 }, background, swipe }: { row: Row; index: number; onPress: () => void; onLongPress?: () => void; showProject?: boolean; inset?: number; selected?: boolean; place?: Place; background: string; swipe?: RowSwipe }) {
  const colors = useColors();
  // The tile is the chat's project's colour (the desktop sidebar's), so a chat is placed by it before it is read.
  const { bg, fg } = projectTint(row.projectColor, colors.plainTint);
  const accent = useAccent();
  // The space between the row's own edge and its content.
  const pad = inset > 8 ? inset - 8 : inset;
  const status = row.unread ? ", unread" : row.status === "needs_you" || row.team?.needsYou ? ", needs you" : row.status === "working" ? ", working" : row.status === "asleep" ? ", asleep" : row.status === "ended" ? ", stopped" : "";
  const body = (
    <PressScale accessibilityRole="button" accessibilityLabel={`${row.team ? "Team: " : ""}${row.title}${row.role ? `, ${row.role}` : ""}, ${row.provider ?? "Claude"}${showProject && row.project ? `, ${row.project}` : ""}${status}${row.pinned ? ", pinned" : ""}${row.preview ? `, ${row.preview}` : ""}`} accessibilityState={{ selected }} onPress={onPress} onLongPress={onLongPress} accessibilityActions={onLongPress ? [{ name: "longpress", label: "More actions: pin, mark read, close" }] : undefined} onAccessibilityAction={(e) => e.nativeEvent.actionName === "longpress" && onLongPress?.()} haptic="none" scaleTo={0.975} opacity={row.status === "asleep" ? 0.7 : 1} style={[{ flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: inset > 8 ? 8 : 0, paddingHorizontal: pad, paddingVertical: 9, minHeight: 56 }]}>
      {/* The chat you are in: a bar of the accent down the row's left, which travels to the next chat you open. */}
      <OpenBar selected={selected} place={place} color={accent} />
      <View>
        <Tile letter={row.initial} bg={bg} fg={fg} />
        {/* Something new in it: a dot on the tile (cut out from the page behind it), and the title in bold below. */}
        {row.unread && <View accessibilityElementsHidden testID="unread-dot" style={{ position: "absolute", top: -3, right: -3, width: 14, height: 14, borderRadius: 7, backgroundColor: accent, borderWidth: 2, borderColor: background }} />}
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {row.pinned && <PinIcon />}
          <Txt variant="body" numberOfLines={1} style={{ flexShrink: 1, fontWeight: row.unread ? "700" : "400" }}>
            {row.title}
          </Txt>
        </View>
        {/* What it is doing, or last said (a Mac that doesn't say leaves the row as it was). */}
        {!!row.preview && (
          <Txt variant="small" tone="ink2" numberOfLines={1} style={{ marginTop: 1 }}>
            {row.preview}
          </Txt>
        )}
        {/* Where it is, in quiet words (a coloured dot, the project's name, and the provider only when it isn't Claude): no pills. */}
        {((showProject && !!row.project) || !!row.role || (!!row.provider && row.provider !== "Claude")) && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 }}>
            {/* A team's agent says what it does (its role), where a chat says its project. */}
            {!!row.role && (
              <Txt variant="tiny" numberOfLines={1} style={{ color: fg, fontWeight: "600" }}>
                {row.role}
              </Txt>
            )}
            {!!row.role && showProject && !!row.project && (
              <Txt variant="tiny" tone="ink3" accessibilityElementsHidden>
                ·
              </Txt>
            )}
            {showProject && !!row.project && <View accessibilityElementsHidden style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} />}
            {showProject && !!row.project && (
              <Txt variant="tiny" numberOfLines={1} style={{ flexShrink: 1, color: fg, fontWeight: "600" }}>
                {row.project}
              </Txt>
            )}
            {!!row.provider && row.provider !== "Claude" && showProject && !!row.project && (
              <Txt variant="tiny" tone="ink3" accessibilityElementsHidden>
                ·
              </Txt>
            )}
            {!!row.provider && row.provider !== "Claude" && (
              <Txt variant="tiny" tone="ink3" numberOfLines={1}>
                {row.provider}
              </Txt>
            )}
          </View>
        )}
      </View>
      {row.status === "working" ? (
        <View style={{ alignItems: "flex-end", gap: 4 }}>
          <View accessibilityLabel="Working" accessible>
            <Dots size={3} color={colors.ink3} />
          </View>
          {!!row.elapsed && (
            <Txt variant="tiny" tone="ink3">
              {row.elapsed}
            </Txt>
          )}
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {(row.status === "needs_you" || !!row.team?.needsYou) && <PulseDot color={colors.hi} />}
          <Txt variant="tiny" tone={row.unread ? "ink" : "ink3"} style={row.unread ? { fontWeight: "700" } : undefined}>
            {row.note}
          </Txt>
        </View>
      )}
    </PressScale>
  );
  return (
    // A row glides to its new place when the list reorders; the rows come in one after the other when Home opens (and a new chat
    // comes in alone); a press gives under the finger.
    <Glide>
      <FadeSlideIn from={14} delay={Math.min(index, 8) * 45 + 120}>
        {swipe ? (
          <SwipeRow
            background={background}
            open={swipe.open}
            onOpenChange={swipe.onOpenChange}
            pin={{ label: row.pinned ? "Unpin" : "Pin", onTrigger: swipe.onPin }}
            tray={[...(swipe.onToggleUnread ? [{ key: "read", label: row.unread ? "Read" : "Unread", onPress: swipe.onToggleUnread }] : []), ...(swipe.onClose ? [{ key: "close", label: "Close", tone: "danger" as const, onPress: swipe.onClose }] : [])]}
          >
            {body}
          </SwipeRow>
        ) : (
          body
        )}
      </FadeSlideIn>
    </Glide>
  );
}

/** How far a team's agents sit in from its Lead's row: under the Lead's title, past its tile. */
const AGENT_INDENT = 52;

/**
 * Under a team's Lead, its agents (as the Mac's sidebar has them): folded to one line of what they add up to ("6 agents · 2
 * working · 1 needs you"), which unfolds them, each a row of its own that opens its chat. They are never rows of the list
 * themselves, so a team of many agents is one entry, wherever its agents' worktrees are.
 */
function TeamFold({ row, open, onToggle, inset, background, selectedSlot, placeOf, onOpenChat, onLongPress }: { row: Row; open: boolean; onToggle: () => void; inset: number; background: string; selectedSlot?: string | null; placeOf: (slot: string) => Place; onOpenChat: (slot: string) => void; /** An agent held down: what can be done with it (close it). */ onLongPress?: (agent: Row) => void }) {
  const colors = useColors();
  const team = row.team;
  if (!team || team.agents.length === 0) return null;
  const pad = inset > 8 ? inset - 8 : inset;
  return (
    <View testID={`team-${row.slot}`}>
      <PressScale testID={`team-toggle-${row.slot}`} accessibilityRole="button" accessibilityLabel={`${row.title}'s agents: ${teamSummary(team)}`} accessibilityState={{ expanded: open }} onPress={onToggle} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 6, marginHorizontal: inset > 8 ? 8 : 0, paddingLeft: pad + AGENT_INDENT - 4, paddingRight: pad, marginTop: -4, paddingBottom: 6, minHeight: 32 }}>
        <Chevron open={open} size={7} />
        <Txt variant="small" tone="ink2" numberOfLines={1} style={{ flexShrink: 1 }}>
          {teamSummary(team)}
        </Txt>
        {team.needsYou > 0 && !open && <PulseDot color={colors.hi} />}
      </PressScale>
      {open &&
        team.agents.map((a, i) => (
          <View key={a.slot} testID={`agent-row-${a.slot}`} style={{ paddingLeft: AGENT_INDENT }}>
            <ChatRow row={a} index={i} showProject={false} inset={inset} background={background} selected={a.slot === selectedSlot} place={placeOf(a.slot)} onPress={() => onOpenChat(a.slot)} onLongPress={onLongPress && (() => onLongPress(a))} />
          </View>
        ))}
    </View>
  );
}

/**
 * A chat this phone asked for that the Mac hasn't listed yet: its first words, its project, and how it goes (starting, or not
 * sent, with why). It is kept until it is a chat or let go, so going back to the chats never loses it.
 */
function StartRow({ start, color, inset, background, onPress }: { start: ChatStart; color: string | null; inset: number; background: string; onPress: () => void }) {
  const colors = useColors();
  const { bg, fg } = projectTint(color, colors.plainTint);
  const pad = inset > 8 ? inset - 8 : inset;
  const title = start.text.split("\n").find((l) => l.trim())?.trim() || (start.thumbs.length ? "Photos" : "New chat");
  const failed = start.problem !== null;
  const how = failed ? `Not sent: ${start.problem}` : start.slot ? "Sending your message…" : "Starting on your Mac…";
  return (
    <Glide>
      <FadeSlideIn from={14} delay={60}>
        <PressScale testID={`start-row-${start.id}`} accessibilityRole="button" accessibilityLabel={`${title}, ${start.projectName}, ${how}`} onPress={onPress} haptic="none" scaleTo={0.975} style={{ flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: inset > 8 ? 8 : 0, paddingHorizontal: pad, paddingVertical: 9, minHeight: 56, backgroundColor: background }}>
          <Tile letter={(title[0] ?? "N").toUpperCase()} bg={bg} fg={fg} />
          <View style={{ flex: 1 }}>
            <Txt variant="body" numberOfLines={1}>
              {title}
            </Txt>
            <Txt variant="small" numberOfLines={1} style={{ marginTop: 1, color: failed ? colors.stop : colors.ink2 }}>
              {how}
            </Txt>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 }}>
              <View accessibilityElementsHidden style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} />
              <Txt variant="tiny" numberOfLines={1} style={{ flexShrink: 1, color: fg, fontWeight: "600" }}>
                {start.projectName}
              </Txt>
            </View>
          </View>
          {failed ? (
            <Txt variant="tiny" style={{ color: colors.stop, fontWeight: "700" }}>
              Not sent
            </Txt>
          ) : (
            <Dots size={3} color={colors.ink3} />
          )}
        </PressScale>
      </FadeSlideIn>
    </Glide>
  );
}

/** A quiet label over a stretch of the list ("Waiting on you", "Earlier"). */
function SectionLabel({ label, count, gutter }: { label: string; count: number; gutter: number }) {
  return (
    <View accessibilityRole="header" style={{ flexDirection: "row", alignItems: "baseline", gap: 6, paddingHorizontal: gutter, paddingTop: 14, paddingBottom: 2 }}>
      <Txt variant="small" tone="ink2" style={{ fontWeight: "600" }}>
        {label}
      </Txt>
      <Txt variant="tiny" tone="ink3">
        {count}
      </Txt>
    </View>
  );
}

/** What a tablet's column lists: the chats (its top), or a section it was taken into: Your work, or the Timeline. */
export type ColumnSection = "chats" | "work" | "timeline";

/**
 * A row at the top of a tablet's chats that takes the column into a section of its own (Your work, the Timeline), as an iPad's
 * sidebar goes into a folder: its name, a count when there is one, and a chevron. Insights' row has no chevron: it opens beside.
 */
function SectionRow({ label, count = 0, into = true, selected = false, onPress, first = false }: { label: string; count?: number; /** It goes into a list in the column (a chevron), rather than opening beside it. */ into?: boolean; selected?: boolean; onPress: () => void; first?: boolean }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={count > 0 ? `${label}, ${count} waiting` : label} accessibilityState={{ selected }} onPress={onPress} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: space.lg, marginTop: first ? 12 : 2, paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.inner, backgroundColor: selected ? colors.card : "transparent" }}>
      <Txt variant="body" style={{ fontWeight: "700", flex: 1 }}>
        {label}
      </Txt>
      {count > 0 && (
        <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", backgroundColor: colors.hi }}>
          <Txt variant="tiny" tone="on-hi" style={{ fontWeight: "700" }}>
            {count}
          </Txt>
        </View>
      )}
      {into && (
        <Txt variant="body" tone="ink3" accessibilityElementsHidden>
          ›
        </Txt>
      )}
    </PressScale>
  );
}

/** The top of a section the column was taken into: the way back to the chats, then the section's name as its title. */
function SectionHead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View testID="column-section" style={{ paddingHorizontal: space.lg, paddingTop: 10, gap: 2 }}>
      <PressScale accessibilityRole="button" accessibilityLabel="Chats" accessibilityHint="Back to the chats" onPress={onBack} haptic="select" hitSlop={{ top: 10, bottom: 10, left: 8, right: 16 }} scaleTo={0.94} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36 }}>
        <Txt variant="body" tone="cobalt" style={{ fontWeight: "600" }}>
          ‹ Chats
        </Txt>
      </PressScale>
      <Txt variant="title" accessibilityRole="header">
        {title}
      </Txt>
    </View>
  );
}

/** How the chats are listed: most recent first, or under their projects. */
function GroupingSwitch({ value, onChange }: { value: Grouping; onChange: (g: Grouping) => void }) {
  const colors = useColors();
  const option = (g: Grouping, label: string) => (
    <PressScale key={g} accessibilityRole="button" accessibilityLabel={`${label}${value === g ? ", selected" : ""}`} accessibilityState={{ selected: value === g }} onPress={() => onChange(g)} scaleTo={0.95} haptic="select" style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: value === g ? `${colors.ink}14` : "transparent" }}>
      <Txt variant="small" tone={value === g ? "ink" : "ink2"} style={{ fontWeight: value === g ? "700" : "500" }}>
        {label}
      </Txt>
    </PressScale>
  );
  return <View style={{ flexDirection: "row", gap: 2, padding: 2, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.rule }}>{[option("recent", "Recent"), option("project", "Projects")]}</View>;
}

/**
 * One project and its chats as a card, tinted with the project's colour: its name on a band of that colour, which folds
 * the chats away when pressed, and the chats under it. The shadow is on the outer view, since clipping the corners would
 * clip it too.
 */
function ProjectGroup({ group, open, onToggle, onOpenChat, onAskClose, swipeFor, selectedSlot, placeOf, teamOpen, onToggleTeam }: { group: Group; open: boolean; onToggle: () => void; onOpenChat: HomeProps["onOpenChat"]; onAskClose?: (r: Row) => void; swipeFor: (r: Row) => RowSwipe; selectedSlot?: string | null; placeOf: (slot: string) => Place; teamOpen: (slot: string) => boolean; onToggleTeam: (slot: string) => void }) {
  const colors = useColors();
  const name = group.project || "No project";
  const { bg, fg } = projectTint(group.rows[0]?.projectColor ?? null, colors.plainTint);
  const accent = useAccent();
  return (
    <View testID={`project-card-${name}`} style={{ marginHorizontal: space.lg, marginTop: 12, borderRadius: radius.card, backgroundColor: colors.card }}>
      <View style={{ borderRadius: radius.card, borderWidth: 1, borderColor: bg, overflow: "hidden" }}>
        <PressScale accessibilityRole="button" accessibilityLabel={`${name}, ${group.rows.length === 1 ? "1 chat" : `${group.rows.length} chats`}${group.needsYou ? `, ${group.needsYou} need you` : ""}${group.unread ? `, ${group.unread} unread` : ""}`} accessibilityState={{ expanded: open }} onPress={onToggle} haptic="select" scaleTo={0.985} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: CARD_INSET, backgroundColor: bg, minHeight: 44 }}>
          <Chevron open={open} />
          <View accessibilityElementsHidden style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: fg }} />
          <Txt variant="small" style={{ fontWeight: "700", flexShrink: 1, color: fg }} numberOfLines={1}>
            {name}
          </Txt>
          <Txt variant="small" tone="ink3">
            {group.rows.length}
          </Txt>
          {group.needsYou > 0 && <PulseDot color={colors.hi} />}
          {/* A folded card keeps what is new in it in view. */}
          {group.unread > 0 && !open && <View accessibilityElementsHidden testID="unread-card-dot" style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: accent }} />}
        </PressScale>
        {open &&
          group.rows.map((r, i) => (
            // Every chat is held in from the card's edges (the row has 8 of its own inside, so the open chat's wash has room around
            // what is on it); no lines between one and the next.
            <View key={r.slot} testID={`card-row-${r.slot}`} style={{ marginHorizontal: CARD_INSET - 8 }}>
              <ChatRow row={r} index={i} showProject={false} inset={8} background={colors.card} swipe={swipeFor(r)} selected={r.slot === selectedSlot} place={placeOf(r.slot)} onPress={() => onOpenChat(r.slot)} onLongPress={onAskClose && (() => onAskClose(r))} />
              <TeamFold row={r} open={teamOpen(r.slot)} onToggle={() => onToggleTeam(r.slot)} inset={8} background={colors.card} selectedSlot={selectedSlot} placeOf={placeOf} onOpenChat={onOpenChat} onLongPress={onAskClose} />
            </View>
          ))}
      </View>
    </View>
  );
}

/** A quiet way in to the tip jar, under the chats: a tip is optional and nothing is locked behind it. Once there has been one this month it says thanks instead. */
function SupportCard({ onPress }: { onPress: () => void }) {
  const colors = useColors();
  const jar = useTipJar();
  const { pledger } = useTips();
  const tipped = jar.hasTippedThisMonth() || pledger;
  return (
    <FadeSlideIn from={10} delay={200} style={{ paddingHorizontal: space.lg, paddingTop: 26 }}>
      <PressScale accessibilityRole="button" accessibilityLabel="Support development" accessibilityHint="Opens the optional tips" onPress={onPress} scaleTo={0.97} haptic="select" style={{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: radius.card - 6, paddingVertical: 14, paddingHorizontal: 16, borderWidth: 1, borderColor: colors.rule }}>
        <Txt variant="heading" accessibilityElementsHidden style={{ width: 28, textAlign: "center" }}>
          {pledger ? "🔥" : tipped ? "✅" : "💛"}
        </Txt>
        <View style={{ flex: 1 }}>
          <Txt variant="small" style={{ fontWeight: "700" }}>
            {tipped ? "Thank you for supporting Lantern" : "Support development"}
          </Txt>
          <Txt variant="tiny" tone="ink2">
            {pledger ? "Ember glows for you" : tipped ? "You can leave another, if you like" : "Everything stays free either way"}
          </Txt>
        </View>
        <Txt variant="body" tone="ink3" accessibilityElementsHidden>
          ›
        </Txt>
      </PressScale>
    </FadeSlideIn>
  );
}

/** Home: what waits on you, as a headline and a stack, then your chats. */
export function HomeScreen({ onOpenChat, onReview, onOpenMac, onCompose, onNewChat, onOpenStart, onSupport, selectedSlot, pinned = false, onTogglePin, column, onOpenInsights, insightsShown = false, tabbed = false, toTop }: HomeProps) {
  const canInsights = useMacCan("insights");
  const scroller = useRef<ComponentRef<typeof Animated.ScrollView>>(null);
  useToTop(toTop, () => scroller.current?.scrollTo({ y: 0, animated: true }));
  const colors = useColors();
  const controller = useController();
  const { chats: allChats, workingSince, waiting: allWaiting, chatsLoaded, waitingLoaded, plan, providerUsage, single, desk, work, starts, webCards } = useSyncState();
  // The Mac's One project: only its chats, and what they wait on, are listed (the Desk and search of the past are left as they are).
  const canSingle = useMacCan("single");
  const [picking, setPicking] = useState(false);
  const chats = single ? allChats.filter((c) => c.project === single.name) : allChats;
  const waiting = single ? allWaiting.filter((w) => chats.some((c) => c.slot === w.slot)) : allWaiting;
  const loading = !chatsLoaded || !waitingLoaded;
  const connection = useConnectionState();
  const insets = useSafeAreaInsets();
  // Apple's page margin: 16 on a phone, 20 on a wider window.
  const gutter = gutterFor(useLayout());
  const [now, setNow] = useState(Date.now());
  const [refreshing, setRefreshing] = useState(false);
  // How the chats are listed, and which project cards are folded away, are remembered on this phone.
  // Read already (this app run): Home is drawn as it was left at once, not on the defaults and then again.
  const [grouping, setGrouping] = useState<Grouping>(known.grouping ?? "recent");
  const [folded, setFolded] = useState<string[]>(known.folded ?? []);
  // The teams whose agents are unfolded under their Lead (by the Lead's slot), for as long as Home is open.
  const [openTeams, setOpenTeams] = useState<string[]>([]);
  // Holding a chat down offers to close it (on the Mac too), for a Mac that can.
  const canClose = useMacCan("close");
  // A Mac that closes a team's chats the sidebar's way (to an older one, a team is closed on the Mac).
  const canTeamClose = useMacCan("teamclose");
  const mayClose = (r: Row) => canClose && (!r.teamKind || canTeamClose);
  const [closing, setClosing] = useState<Row | null>(null);
  // Holding a chat down also offers to pin it, and to mark it read or unread (on this phone only).
  const [acting, setActing] = useState<Row | null>(null);
  const pins = usePins();
  // How tall the bar floating over the list is, once it is measured.
  const [barHeight, setBarHeight] = useState(0);
  // The chat whose swipe buttons are out (one at a time), and the search of the list (what is typed narrows it).
  const [openSlot, setOpenSlot] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  // How far the page is scrolled: the headline fades and trails as it goes.
  const scrollY = useRef(new Animated.Value(0)).current;
  // Your work, for a Mac that has it: a tablet's is in its main area, where no chat is open (a phone's is a tab). Neither has a
  // Desk: what finished on the Mac is listed here, under what needs you.
  const canWork = useMacCan("work");
  const toDo = work ? nextSteps(work.items).length : 0;
  useEffect(() => {
    if (known.grouping !== undefined && known.folded !== undefined) return;
    let live = true;
    void loadGrouping().then((g) => live && setGrouping(g));
    // A card folded before this was read stays folded with the rest.
    void loadFolded().then((kept) => live && setFolded((now) => [...kept.filter((p) => !now.includes(p)), ...now]));
    return () => {
      live = false;
    };
  }, []);
  const group = (g: Grouping) => {
    setGrouping(g);
    void saveGrouping(g);
  };
  const toggle = (project: string) => {
    const next = folded.includes(project) ? folded.filter((p) => p !== project) : [...folded, project];
    // A card folds and unfolds as a height, with what is under it following (asked for by the press itself, so only Home's own layout moves).
    if (!skips()) LayoutAnimation.configureNext(LayoutAnimation.create(220, "easeInEaseOut", "opacity"));
    setFolded(next);
    void saveFolded(next);
  };
  const seen = useSeen();
  useEffect(() => settleSeen(chats), [chats]);
  useEffect(() => settlePins(chats.map((c) => c.slot)), [chats]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const stack = cards(waiting, chats);
  const head = headline(stack.length);
  const list = rows(chats, now, seen, workingSince, pins);
  const macName = connection.kind === "connected" ? connection.welcome.mac_name : null;
  // The limit nearest its end, across the providers, as a ring round the Mac's dot: drawn only once it runs low or will run out.
  const usage = macName ? tightest(plan, providerUsage, now) : null;
  const ringed = usage && usage.view.tone !== "ok" ? usage : null;
  // What is searched for narrows the list; while it is, the rest of Home (what waits on you) steps aside.
  const asked = searching ? query.trim() : "";
  const shown = asked ? list.filter((r) => matches(r, asked)) : list;
  // A team's agents are folded under its Lead until it is opened; a search opens every team it finds, and a team whose agent is the
  // open chat is opened too, so the chat you are in is always in view.
  const teamOpen = (slot: string) => !!asked || openTeams.includes(slot) || (!!selectedSlot && !!list.find((r) => r.slot === slot)?.team?.agents.some((a) => a.slot === selectedSlot));
  const toggleTeam = (slot: string) => {
    if (!skips()) LayoutAnimation.configureNext(LayoutAnimation.create(220, "easeInEaseOut", "opacity"));
    setOpenTeams((cur) => (cur.includes(slot) ? cur.filter((s) => s !== slot) : [...cur, slot]));
  };
  const withAgents = (r: Row) => [r, ...(r.team && teamOpen(r.slot) ? r.team.agents : [])];
  // The rows as drawn, top to bottom (a folded card's are not there): the open chat's bar travels by where they are.
  const order = (grouping === "project" ? groups(shown).filter((g) => !folded.includes(g.project)).flatMap((g) => g.rows) : sections(shown).flatMap((x) => x.rows)).flatMap(withAgents).map((r) => r.slot);
  const selectedAt = selectedSlot ? order.indexOf(selectedSlot) : -1;
  // Where the open chat was before this one: set once this render is on the screen.
  const lastAt = useRef(-1);
  const previousAt = lastAt.current;
  useEffect(() => {
    lastAt.current = selectedAt;
  }, [selectedAt]);
  const placeOf = (slot: string): Place => ({ at: order.indexOf(slot), selectedAt, previousAt });

  const swipeFor = (r: Row): RowSwipe => ({
    open: openSlot === r.slot,
    onOpenChange: (o) => setOpenSlot((cur) => (o ? r.slot : cur === r.slot ? null : cur)),
    onPin: () => setPinned(r.slot, !r.pinned),
    onToggleUnread: r.status === "idle" ? () => (r.unread ? markSeen(r.slot, r.activeAt) : markUnread(r.slot)) : null,
    onClose: mayClose(r) ? () => setClosing(r) : null,
  });
  const closeSearch = () => {
    setSearching(false);
    setQuery("");
  };

  // A section the tablet's column was taken into lists it instead of the chats: pulling Your work down asks the Mac to look at the
  // work again (and the Timeline, like the chats, asks for what waits).
  const section: ColumnSection = column && (column.section !== "work" || canWork) ? column.section : "chats";
  const onWork = section === "work";
  const refresh = async () => {
    setRefreshing(true);
    controller.resume();
    await (onWork && column ? column.onRefresh() : controller.sync.refreshWaiting()).catch(() => {});
    setRefreshing(false);
  };

  // A phone's search: a glass circle beside the bar, which grows into the field over it as the chat bar's does.
  const listSearch: BarSearch = { active: searching, query, count: shown.length, position: 0, onOpen: () => setSearching(true), onChange: setQuery, onStep: () => {}, onCancel: closeSearch, placeholder: "Search chats", list: true };
  const topRow = (
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <PressScale accessibilityRole="button" accessibilityLabel={macName ? `${macName}, connected${usage ? `. ${tightestText(usage)}` : ""}` : "Your Mac"} onPress={onOpenMac} hitSlop={10} haptic="select" scaleTo={0.94} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32, flexShrink: 1 }}>
          {/* The ring says enough while it is there: the dot stops pulsing inside it. */}
          <UsageRing fill={ringed ? ringed.window.used : null} tone={ringed?.view.tone ?? "ok"}>
            {/* A refresh going is said in the dot's place: nothing beside the name comes and goes, so the name keeps its room. */}
            {refreshing ? (
              <View accessibilityLabel="Refreshing" accessibilityRole="progressbar" accessible>
                <Dots size={3} color={colors.go} />
              </View>
            ) : !macName ? (
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ink3 }} />
            ) : ringed ? (
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.go }} />
            ) : (
              <PulseDot color={colors.go} size={8} ms={2600} />
            )}
          </UsageRing>
          <Txt variant="small" tone="ink2" numberOfLines={1}>
            {macName ?? "Your Mac"}
          </Txt>
        </PressScale>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          {canSingle && !single && (
            <PressScale accessibilityRole="button" accessibilityLabel="One project" onPress={() => setPicking(true)} hitSlop={12} haptic="select" scaleTo={0.9} style={{ minHeight: 32, justifyContent: "center" }}>
              <FocusGlyph color={colors.ink2} />
            </PressScale>
          )}
          {/* A tablet's chats: beside the chat, or slid in when asked and away once a chat is chosen. */}
          {onTogglePin && (
            <PressScale accessibilityRole="button" accessibilityLabel={pinned ? "Unpin the chats" : "Pin the chats beside the chat"} accessibilityState={{ selected: pinned }} onPress={onTogglePin} hitSlop={12} haptic="select" scaleTo={0.9} style={{ minHeight: 32, justifyContent: "center" }}>
              <PinGlyph pinned={pinned} />
            </PressScale>
          )}
        </View>
      </View>
  );
  const top = tabbed ? (
    <View style={{ marginHorizontal: space.lg }}>
      <SearchBar search={listSearch} capsule={{ minHeight: TOP_BAR_HEIGHT, borderRadius: radius.pill, paddingHorizontal: space.lg, paddingVertical: 6 }} fill={COMPOSER_FILL} lift={0.08}>
        <View style={{ flex: 1, alignSelf: "stretch", justifyContent: "center" }}>{topRow}</View>
      </SearchBar>
    </View>
  ) : (
    <TopBar>{topRow}</TopBar>
  );

  const banner = single && <SingleBanner single={single} onShowAll={() => void controller.sync.setSingle(null).catch(() => {})} />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      {/* Pulling down still refreshes, but with no system spinner (it is made clear: the dots under the Mac's name say it is working). */}
      <Animated.ScrollView
        ref={scroller}
        keyboardShouldPersistTaps="handled"
        // Searching, a drag through the results puts the keyboard away, so the end of a long list can be reached.
        keyboardDismissMode="on-drag"
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true })}
        // Buttons a swipe laid out go back in when the list moves.
        onScrollBeginDrag={() => setOpenSlot(null)}
        // The list starts under the bar floating over it, and scrolls under it.
        contentContainerStyle={{ paddingTop: (barHeight || insets.top + TOP_BAR_GAP + TOP_BAR_HEIGHT) + 4, paddingBottom: tabbed ? tabBarRoom(insets.bottom) : insets.bottom + 96 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="transparent" colors={["transparent"]} progressBackgroundColor="transparent" />}
      >
        {column && section !== "chats" ? (
          <FadeSlideIn key={section}>
            <SectionHead title={section === "work" ? "Work" : "Timeline"} onBack={() => column.onSection("chats")} />
            {section === "work" ? column.work : column.timeline}
          </FadeSlideIn>
        ) : (
          <>
        {column && canWork && <SectionRow first label="Work" count={toDo} selected={column.workShown} onPress={() => column.onSection("work")} />}
        {column && <SectionRow first={!canWork} label="Timeline" onPress={() => column.onSection("timeline")} />}
        {canInsights && onOpenInsights && <SectionRow first={!column} label="Insights" into={false} selected={insightsShown} onPress={onOpenInsights} />}
        {/* Until the Mac has sent what it has, the shape of it: "nothing waiting" would be a guess. */}
        {loading ? (
          <HomeSkeleton />
        ) : (
          <>
        {!asked && (
          <>
            {/* The headline fades and trails behind as the page scrolls up over it. */}
            <Animated.View accessibilityRole="header" style={{ paddingHorizontal: gutter, paddingTop: 14, paddingBottom: 16, opacity: scrollY.interpolate({ inputRange: [0, 110], outputRange: [1, 0.2], extrapolate: "clamp" }), transform: [{ translateY: scrollY.interpolate({ inputRange: [0, 130], outputRange: [0, 40], extrapolate: "clamp" }) }] }}>
              <Txt variant="headline">{head.big}</Txt>
              <Txt variant="headline" tone="ink3">
                {head.small}
              </Txt>
            </Animated.View>

            {stack.length > 0 && <Deck list={stack} onOpenChat={onOpenChat} onReview={onReview} />}
            {stack.length > 1 && (
              <Txt variant="small" tone="ink2" style={{ paddingHorizontal: gutter, paddingTop: 2 }}>
                {stack.length - 1} more after this one
              </Txt>
            )}
            {/* Work web Claude sent from claude.ai: it waits for a Run, here as on the Mac. */}
            <WebCards cards={webCards} gutter={gutter} />
          </>
        )}

        {/* At the larger text sizes the switch goes under the title rather than off the screen. */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", rowGap: 8, columnGap: 10, paddingHorizontal: gutter, paddingTop: asked ? 14 : 22, paddingBottom: 6 }}>
          <Txt variant="small" style={{ fontWeight: "700" }}>
            {asked ? "Results" : "All chats"}
          </Txt>
          {list.length > 1 && <GroupingSwitch value={grouping} onChange={group} />}
          {!tabbed && <PressScale accessibilityRole="button" accessibilityLabel="New chat" onPress={() => (single ? onNewChat({ text: "", project: single.project }) : onNewChat())} hitSlop={8} scaleTo={0.92} style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.rule }}>
            <Txt variant="small" style={{ fontWeight: "700" }}>
              + New chat
            </Txt>
          </PressScale>}
        </View>
        {/* Chats asked for from this phone, not listed yet: at the top, until each is a chat or let go. */}
        {!asked &&
          onOpenStart &&
          starts.map((st) => <StartRow key={st.id} start={st} color={allChats.find((c) => c.project === st.projectName)?.project_color ?? null} inset={gutter} background={colors.paper} onPress={() => onOpenStart(st.id)} />)}
        {list.length === 0 && starts.length > 0 && !asked ? null : list.length === 0 ? (
          <View style={{ alignItems: "center", paddingHorizontal: space.xxl, paddingTop: 36, paddingBottom: 12 }}>
            <View style={{ transform: [{ scale: 0.75 }], marginBottom: 6 }}>
              <DarkLantern />
            </View>
            <Txt variant="heading" style={{ textAlign: "center" }}>
              Quiet in here
            </Txt>
            <Txt variant="body" tone="ink2" style={{ textAlign: "center", marginTop: 6 }}>
              {single ? `Nothing is open in ${single.name}. Start a chat there and it shows up here.` : "No chats are open on your Mac. Start one in Lantern and it shows up here."}
            </Txt>
          </View>
        ) : shown.length === 0 ? (
          <View accessibilityLiveRegion="polite" style={{ alignItems: "center", paddingHorizontal: space.xxl, paddingTop: 36 }}>
            <Txt variant="heading" style={{ textAlign: "center" }}>
              No chat says that
            </Txt>
            <Txt variant="body" tone="ink2" style={{ textAlign: "center", marginTop: 6 }}>
              Search looks at the title, the project and the line under it.
            </Txt>
          </View>
        ) : grouping === "project" ? (
          groups(shown).map((g) => <ProjectGroup key={g.project} group={g} open={!folded.includes(g.project)} onToggle={() => toggle(g.project)} onOpenChat={onOpenChat} onAskClose={setActing} swipeFor={swipeFor} selectedSlot={selectedSlot} placeOf={placeOf} teamOpen={teamOpen} onToggleTeam={toggleTeam} />)
        ) : (
          // Labelled stretches (Pinned, Waiting on you, Working, Earlier, Asleep) once there is more than one of them.
          (() => {
            const parts = sections(shown);
            let n = 0;
            return parts.map((s) => (
              <Fragment key={s.key}>
                {parts.length > 1 && <SectionLabel label={s.label} count={s.rows.length} gutter={gutter} />}
                {s.rows.map((r) => (
                  <Fragment key={r.slot}>
                    <ChatRow row={r} index={n++} inset={gutter} background={colors.paper} swipe={swipeFor(r)} selected={r.slot === selectedSlot} place={placeOf(r.slot)} onPress={() => onOpenChat(r.slot)} onLongPress={() => setActing(r)} />
                    <TeamFold row={r} open={teamOpen(r.slot)} onToggle={() => toggleTeam(r.slot)} inset={gutter} background={colors.paper} selectedSlot={selectedSlot} placeOf={placeOf} onOpenChat={onOpenChat} onLongPress={setActing} />
                  </Fragment>
                ))}
              </Fragment>
            ));
          })()
        )}
        {!asked && <SupportCard onPress={onSupport} />}
          </>
        )}
          </>
        )}
      </Animated.ScrollView>
      {/* The bar stays put, floating over the list, which scrolls under its glass. The status bar's own strip is paper, so rows don't run under the clock. */}
      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top, backgroundColor: colors.paper }} />
      <View testID="home-bar" pointerEvents="box-none" onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)} style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: insets.top + TOP_BAR_GAP }}>
        {top}
        {banner}
      </View>
      {/* The search circle: for a list long enough to need it (a few chats are all in view anyway), and whenever a search is going. */}
      {!tabbed && section === "chats" && !loading && (list.length >= 4 || searching) && <HomeSearch active={searching} query={query} found={shown.length} lift={Platform.OS === "android" && list.length > 0 ? 70 : 0} onOpen={() => setSearching(true)} onChange={setQuery} onClose={closeSearch} />}
      {picking && <SingleSheet chats={allChats} onDismiss={() => setPicking(false)} />}
      {acting && (
        <ChatActionsSheet
          title={acting.title}
          project={acting.project}
          pinned={!!acting.pinned}
          unread={acting.status === "idle" ? acting.unread : null}
          onTogglePin={acting.teamKind === "agent" ? null : () => setPinned(acting.slot, !acting.pinned)}
          closeLabel={acting.teamKind === "agent" ? "Close agent…" : acting.teamKind === "lead" ? "Close team…" : undefined}
          onToggleUnread={acting.status === "idle" ? () => (acting.unread ? markSeen(acting.slot, acting.activeAt) : markUnread(acting.slot)) : null}
          onClose={mayClose(acting) ? () => setClosing(acting) : null}
          onDismiss={() => setActing(null)}
        />
      )}
      {closing && (
        <CloseChatSheet
          slot={closing.slot}
          title={closing.title}
          team={closing.teamKind ?? null}
          // A team's chat is stopped as it closes, as on the Mac; any other is stopped first.
          why={!closing.teamKind && (closing.status === "working" || closing.status === "needs_you") ? "Claude is busy in this chat. Stop it first, then close it." : null}
          onConfirm={(agreed) => controller.sync.close(closing.slot, agreed)}
          onClose={() => setClosing(null)}
        />
      )}
      {!tabbed && Platform.OS === "android" && list.length > 0 && (
        <PressScale accessibilityRole="button" accessibilityLabel="Message a chat" onPress={onCompose} scaleTo={0.92} style={[{ position: "absolute", right: 18, bottom: insets.bottom + 18, backgroundColor: colors.ink, borderRadius: 18, paddingHorizontal: 18, minHeight: 52, flexDirection: "row", alignItems: "center", gap: 8 }, shadow.float]}>
          <Txt variant="body" tone="on-ink" style={{ fontWeight: "700" }}>
            + Message a chat
          </Txt>
        </PressScale>
      )}
    </View>
  );
}
