import { tabBarRoom } from "../ui/TabBar";
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { useToTop } from "../ui/useToTop";
import { Host, Image as SwiftImage } from "@expo/ui/swift-ui";
import { Keyboard, Linking, Platform, RefreshControl, ScrollView, StyleSheet, TextInput, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemoteWorkItem } from "../protocol/generated/RemoteWorkItem";
import { useController, useSyncState } from "../shell/hooks";
import { useAccent } from "../ui/accent";
import { finished } from "../view/desk";
import { JustFinished } from "./JustFinished";
import { GroupCard, Num, ProjectTag, Txt } from "../ui/components";
import { Chevron } from "../ui/Chevron";
import { PressScale } from "../ui/motion";
import { Sheet, SheetPill } from "../ui/Sheet";
import { Dots } from "../ui/skeleton";
import { Magnifier, RoundButton, SearchContents, SidebarIcon, type BarSearch } from "./SearchBar";
import { TOP_BAR_GAP } from "../ui/TopBar";
import { depth, fonts, isSaffron, MIN_TARGET, radius, space, useColors, type Palette } from "../ui/theme";
import { askOf, BUCKETS, bucketOf, entryCount, stackLead, featureFor, groupItems, lineUnder, linksOf, metaUnder, nextSteps, openBucket, pathOf, projectColors, stackSections, standing, toneOf, TONE_WORD, workGroups, type Bucket, type Tone, type WorkEntry, type WorkGroup } from "../view/work";

export interface WorkProps {
  /**
   * A tablet's: the features are listed in its left column (the Work side of its Chats / Work switch), and this is the page
   * beside them — the feature picked there (by its key), or with none picked the one that needs you. No list, no way back: the
   * column is the list.
   */
  beside?: { feature: string | null };
  /** A tablet whose chats are put away: the header's button that brings the column back (none when it is beside it, or slid in). */
  onShowChats?: () => void;
  /** Its tab tapped again while shown (a count): back from a feature's page, or to the top of the list. */
  toTop?: number;
  /** A phone's Work tab: the tab bar floats over its bottom. */
  tabbed?: boolean;
  /** A tablet's main area: the page is held to a column that reads well. */
  wide?: boolean;
  /** Opens a chat on the Mac (an item's details offer the one on its branch). */
  onOpenChat?: (slot: string) => void;
}

const COLUMN_MAX = 640;

/** A stacked pull request's numbered dot on its stack's rail. */
const RAIL_DOT = 20;

/** A state's colour. Only what needs you is loud (red blocked, blue your call, amber a ticket to move); the rest is quiet. */
function toneColor(tone: Tone, c: Palette): string {
  switch (tone) {
    case "bad":
      return c.stop;
    case "you":
      return isSaffron(c) ? c.hi : c.cobalt;
    case "move":
      return c.isDark ? "#e0a43a" : "#a86b00";
    case "wait":
      return isSaffron(c) ? "#5ad8ff" : c.isDark ? "#8b9bb4" : "#5b6b82";
    case "ready":
      return c.isDark ? "#3fc1c6" : "#0f8a8f";
    case "local":
      return c.isDark ? "#b794f4" : "#7c4fd0";
    case "todo":
      return c.ink3;
    case "done":
      return c.go;
  }
}

/** An item's colour: its state's, or the warning amber when its step goes around a rule (merging a pull request nobody approved). */
export const hueOf =(item: RemoteWorkItem, c: Palette): string => toneColor(item.next?.warn ? "move" : toneOf(item), c);

/** What happened to a step asked for: where it went, or why it didn't. Kept while the item stays in the state it was asked in. */
interface Outcome {
  sig: string;
  text: string;
  bad: boolean;
}

/**
 * Its pipeline as Saffron & Ink's track, a bar a stage (issue, branch, pull request, checks, review, merge, release): done green
 * behind it, its state's colour where it is, quiet ahead (an issue stage skipped, for work with no Linear issue, is only an outline).
 */
function Path({ item, issues, named = false, tone }: { item: RemoteWorkItem; issues: boolean; /** Says the stage it is at, after the track. */ named?: boolean; tone?: string }) {
  const colors = useColors();
  const ring = tone ?? hueOf(item, colors);
  const nodes = pathOf(item, issues);
  const at = nodes.find((n) => n.state === "now") ?? nodes[nodes.length - 1];
  const ahead = colors.isDark ? TRACK_AHEAD : colors.rule;
  return (
    <View accessible accessibilityLabel={`At ${at.label}, ${TONE_WORD[toneOf(item)]}`} style={{ flexDirection: "row", alignItems: "center", gap: named ? 10 : 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flex: 1, gap: 3 }}>
        {nodes.map((n) => (
          <View key={n.stage} style={{ flex: 1, height: 4, borderRadius: 2, ...(n.state === "skip" ? { borderWidth: 1, borderColor: ahead } : { backgroundColor: n.state === "past" ? colors.done : n.state === "now" ? ring : ahead }) }} />
        ))}
      </View>
      {named && (
        <Txt variant="tiny" tone="ink3" style={{ fontWeight: "600" }}>
          {at.label}
        </Txt>
      )}
    </View>
  );
}

/** A fact's words on an item's sheet, as the board sets them. */
const FACT = { fontSize: 15, lineHeight: 20 };

/** The stages still ahead on a track, on the night (the board's #39393d). */
const TRACK_AHEAD = "#39393d";

/** An item's sheet's track: taller bars, each stage named under its bar, the one it is at in its colour. */
function Stages({ item, issues }: { item: RemoteWorkItem; issues: boolean }) {
  const colors = useColors();
  const hue = hueOf(item, colors);
  const nodes = pathOf(item, issues);
  const at = nodes.find((n) => n.state === "now") ?? nodes[nodes.length - 1];
  const ahead = colors.isDark ? TRACK_AHEAD : colors.rule;
  return (
    <View accessible accessibilityLabel={`At ${at.label}, ${TONE_WORD[toneOf(item)]}`} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {nodes.map((n) => (
          <View key={n.stage} style={{ flex: 1, height: 6, borderRadius: 3, ...(n.state === "skip" ? { borderWidth: 1, borderColor: ahead } : { backgroundColor: n.state === "past" ? colors.done : n.state === "now" ? hue : ahead }) }} />
        ))}
      </View>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {nodes.map((n) => (
          <Txt key={n.stage} variant="tiny" numberOfLines={1} style={{ flex: 1, textAlign: "center", fontSize: 11, lineHeight: 13, color: n.state === "past" ? colors.go : n.state === "now" ? hue : colors.ink2, fontWeight: n.state === "now" ? "700" : "400" }}>
            {n.label}
          </Txt>
        ))}
      </View>
    </View>
  );
}

/** One of Next's steps: its dot and name (which opens its details), a quiet line, and under it what the caller adds. */
function Item({ item, meta, lead, onOpen, children }: { item: RemoteWorkItem; meta: string; lead?: string; onOpen: () => void; children?: ReactNode }) {
  const colors = useColors();
  const tone = hueOf(item, colors);
  const name = (
    <Txt variant="body" style={{ fontWeight: "600", flexShrink: 1 }}>
      {lead ? `${lead} ` : ""}
      {item.number !== null && (
        <Txt variant="small" tone="ink3">
          #{item.number}{" "}
        </Txt>
      )}
      {item.title}
    </Txt>
  );
  return (
    <View style={{ paddingHorizontal: 14, paddingVertical: 11, gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tone, marginTop: 7 }} />
        <PressScale accessibilityRole="button" accessibilityHint="Opens its details" onPress={onOpen} scaleTo={0.99} style={{ flex: 1 }}>
          {name}
        </PressScale>
      </View>
      <Txt variant="small" tone="ink3" style={{ paddingLeft: 16 }}>
        {meta}
      </Txt>
      {children}
    </View>
  );
}

/** A step's button on a row, in one word: "Fix failing checks" is "Fix", "Merge…" is "Merge" (the full words stay in its label and in the sheet's button). */
function shortStep(button: string): string {
  return button.replace(/…$/, "").trim().split(/\s+/)[0] || button;
}

/** A button on an item's details: a page to open, or a chat. */
const Action = ({ label, hint, onPress }: { label: string; hint: string; onPress: () => void }) => {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityHint={hint} onPress={onPress} haptic="select" scaleTo={0.95} style={{ flex: 1, minHeight: MIN_TARGET, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#7676803d" : colors.wash, alignItems: "center", justifyContent: "center" }}>
      <Txt variant="small" style={{ fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
        {label}
      </Txt>
    </PressScale>
  );
};

const Link = ({ label, onPress, hint }: { label: string; onPress: () => void; hint?: string }) => (
  // Small words, but a finger's worth of a target: the slop takes it to 44 points without moving the row it sits in.
  <PressScale accessibilityRole="button" accessibilityHint={hint} onPress={onPress} hitSlop={{ top: 13, bottom: 13, left: 8, right: 8 }} style={{ alignSelf: "flex-start", paddingVertical: 4 }}>
    <Txt variant="small" tone="cobalt" style={{ fontWeight: "600" }}>
      {label}
    </Txt>
  </PressScale>
);

/** Whether a piece of work says what is typed: its name, its number, its issue, its feature, its repo, its state or its branch. */
const says = (i: RemoteWorkItem, typed: string) => {
  const q = typed.trim().toLowerCase();
  return [i.number === null ? "" : `#${i.number}`, i.title, i.issue ?? "", i.feature ?? "", i.repo, i.word, i.branch ?? ""].some((f) => f.toLowerCase().includes(q));
};

/** Refresh as the system's own arrow (a sign elsewhere), for a round button: a word in a bar didn't read as something to tap. */
function RefreshGlyph() {
  const colors = useColors();
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Platform.OS === "ios" ? (
        <Host style={{ width: 20, height: 20 }} alignment="center">
          <SwiftImage systemName="arrow.clockwise" size={16} color={colors.ink} />
        </Host>
      ) : (
        <Txt variant="body" style={{ fontWeight: "700" }}>
          ↻
        </Txt>
      )}
    </View>
  );
}

/** Where the user's work stands, and what to do next: the Mac works it out, this shows it, and a step is asked of the Mac. */
export function WorkScreen({ beside, wide = false, onOpenChat, tabbed = false, onShowChats, toTop }: WorkProps) {
  const lister = useRef<ComponentRef<typeof ScrollView>>(null);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const controller = useController();
  const { work, chats, desk, single } = useSyncState();
  // The app's accent (a regular's Ember) for what is chosen or counts.
  const accent = useAccent();
  // What finished on the Mac lately (the Desk's answers, across its desks, newest first): here, beside where things stand,
  // not on the chats.
  const done = desk ? desk.desks.flatMap((d) => finished(desk, d.id, [])).filter((c) => !single || c.project === single.name).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)) : [];
  const justFinished = done.length > 0 && onOpenChat ? <JustFinished list={done} onOpen={onOpenChat} /> : null;
  const colorOf = projectColors(chats);
  // The phone's one page (Saffron & Ink): the project its chips show, or every project.
  const [only, setOnly] = useState<string | null>(null);
  // Shipped work is folded into one line until it is opened.
  const [showShipped, setShowShipped] = useState(false);
  useToTop(toTop, () => lister.current?.scrollTo({ y: 0, animated: true }));
  const [tab, setTab] = useState<Bucket | null>(null);
  const [nextOpen, setNextOpen] = useState(false);
  // The item whose details are open, by key: they follow it as it moves on, and close if it goes.
  const [detail, setDetail] = useState<string | null>(null);
  // The stacks opened to their lines (closed again when the page is left).
  const [openStacks, setOpenStacks] = useState<Set<string>>(() => new Set());
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // "5 min ago" moves on by itself, a minute at a time, while the tab is open.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  // Searching your work (a tablet's header): the field is open, and what is typed lists what says it, from every feature.
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const findInput = useRef<ComponentRef<typeof TextInput>>(null);
  const items = work?.items ?? [];
  // What is found by what is typed, over every piece of work (shipped included: it is the one way to look one up).
  const found = query.trim() ? items.filter((i) => says(i, query)) : [];
  const barSearch: BarSearch = {
    active: finding,
    query,
    count: found.length,
    position: 0,
    onOpen: () => {},
    onChange: setQuery,
    onStep: () => {},
    onCancel: () => {
      setFinding(false);
      setQuery("");
      Keyboard.dismiss();
    },
    placeholder: "Search your work",
    list: true,
    noun: "item",
  };
  useEffect(() => {
    if (finding) findInput.current?.focus();
  }, [finding]);
  const issues = work?.issues === true;
  const looked = work?.looked === true;
  const blind = work?.blind ?? [];
  // Phones always list projects; the tablet keeps the same feature groups as its column.
  const next = nextSteps(items);
  const listed = standing(items);
  const groups = beside ? workGroups(items, issues) : groupItems(listed, "project");
  const needing = listed.filter((i) => bucketOf(i) === "attn").length;
  // A chip's project that is gone lets go, so the page shows everything again.
  useEffect(() => {
    if (only !== null && !listed.some((i) => i.repo === only)) setOnly(null);
  }, [only, listed.map((i) => i.repo).join("\n")]);
  // A tablet's page: the feature its column picked, or the one that needs you (the column highlights the same one).
  const shownFeature = beside ? featureFor(groups, beside.feature) : undefined;
  // Another feature opens on its own first tab, not on the tab the last one was left on.
  useEffect(() => {
    if (beside) setTab(null);
  }, [shownFeature?.key]);

  const refresh = () => {
    setRefreshing(true);
    controller.sync.workRefresh().then(
      () => setTimeout(() => setRefreshing(false), 600),
      () => setRefreshing(false),
    );
  };
  // Asks the Mac to do the step as it was shown. The Mac refuses one that moved on; what it did, or why not, is said under the item.
  const run = (item: RemoteWorkItem) => {
    setBusy(item.key);
    setOutcomes((o) => {
      const { [item.key]: _gone, ...rest } = o;
      return rest;
    });
    controller.sync.workStep(item.key, item.sig).then(
      (r) => {
        const where = r.kind === "started" ? `Started a chat in ${r.to}` : `Sent to “${r.to}”`;
        setOutcomes((o) => ({ ...o, [item.key]: { sig: item.sig, text: item.next?.yours ? `${where}. It asks you before anything happens.` : where, bad: false } }));
      },
      (e: Error) => setOutcomes((o) => ({ ...o, [item.key]: { sig: item.sig, text: e.message || "Your Mac didn't do that.", bad: true } })),
    ).finally(() => setBusy((b) => (b === item.key ? null : b)));
  };

  /** What is under an item: the button for its step, or what became of it. */
  const step = (item: RemoteWorkItem) => {
    if (!item.next) return null;
    const out = outcomes[item.key];
    const said = out && out.sig === item.sig ? out : null;
    return (
      <View style={{ paddingLeft: 16, paddingTop: 6, gap: 6 }}>
        {said && (
          <Txt variant="small" tone={said.bad ? "stop" : "go"} accessibilityLiveRegion="polite">
            {said.text}
          </Txt>
        )}
        {!(said && !said.bad) && (
          <PressScale
            accessibilityRole="button"
            accessibilityLabel={`${item.next.what} ${item.number !== null ? `#${item.number}` : item.title}`}
            accessibilityHint={item.next.warn ? "Asks a chat to merge it past the required review; it asks you before anything happens" : item.next.yours ? "Asks a chat to get it ready; it asks you before anything happens" : "Sends this to a chat on your Mac"}
            accessibilityState={{ disabled: busy === item.key }}
            disabled={busy === item.key}
            onPress={() => run(item)}
            haptic="select"
            scaleTo={0.95}
            style={{
              alignSelf: "flex-start",
              minHeight: 36,
              paddingHorizontal: 16,
              borderRadius: radius.pill,
              alignItems: "center",
              justifyContent: "center",
              // A step that goes around a rule is outlined in amber, not filled: it isn't the way the usual steps look.
              ...(item.next.warn ? { backgroundColor: `${hueOf(item, colors)}22`, borderWidth: 1, borderColor: hueOf(item, colors) } : { backgroundColor: item.next.yours ? colors.hi : colors.ink }),
              opacity: busy === item.key ? 0.5 : 1,
            }}
          >
            <Txt variant="small" tone={item.next.warn ? undefined : item.next.yours ? "on-hi" : "on-ink"} style={{ fontWeight: "700", ...(item.next.warn ? { color: hueOf(item, colors) } : {}) }}>
              {busy === item.key ? "Asking your Mac…" : item.next.button}
            </Txt>
          </PressScale>
        )}
      </View>
    );
  };

  /** One of Next's steps, in the sheet that lists them all (its outcome and busy state are this screen's, so they carry across). */
  const nextRow = (i: RemoteWorkItem, n: number) => (
    <View key={i.key} style={n > 0 ? { borderTopWidth: 1, borderTopColor: colors.rule } : undefined}>
      <Item item={i} lead={i.next?.what} meta={`${i.word} · ${lineUnder(i, now, null)}`} onOpen={() => {
        // One sheet at a time: the details take the place of the list of next steps.
        setNextOpen(false);
        setDetail(i.key);
      }}>
        {step(i)}
      </Item>
    </View>
  );

  /** The tabs of a feature: what needs you (with how many), what is moving, what isn't started, and what shipped. One with nothing in it is dimmed, not gone, so the row never moves. */
  const tabs = (g: WorkGroup, on: Bucket) => (
    // At the larger text sizes the four don't fit across: they scroll sideways rather than run off the screen.
    <View style={{ borderBottomWidth: 1, borderBottomColor: colors.rule, marginTop: 16 }}>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ flexDirection: "row", gap: 16 }}>
      {BUCKETS.map(({ bucket, label }) => {
        const n = g.items.filter((i) => bucketOf(i) === bucket).length;
        const selected = bucket === on;
        return (
          <PressScale key={bucket} accessibilityRole="tab" accessibilityLabel={bucket === "attn" && n > 0 ? `${label}, ${n}` : label} accessibilityState={{ selected }} onPress={() => setTab(bucket)} haptic="select" scaleTo={0.96} style={{ paddingBottom: 10, marginBottom: -1, borderBottomWidth: 2, borderBottomColor: selected ? colors.ink : "transparent", flexDirection: "row", gap: 4 }}>
            <Txt variant="small" tone={selected ? "ink" : "ink3"} style={{ fontWeight: "600", opacity: n === 0 && !selected ? 0.5 : 1 }}>
              {label}
            </Txt>
            {bucket === "attn" && n > 0 && (
              <Txt variant="small" style={{ fontWeight: "700", color: accent }}>
                {n}
              </Txt>
            )}
          </PressScale>
        );
      })}
    </ScrollView>
    </View>
  );

  /** One piece of work on a feature's page: its name, a quiet line, and its pipeline. Taller than a list row, since it carries the pipeline. A tap opens its details. */
  const row = (i: RemoteWorkItem, heading: string | null, n: number, /** The project the page is inside, on a phone. */ project?: string) => {
    const attn = bucketOf(i) === "attn";
    const hue = hueOf(i, colors);
    // The page already says its project when it is that project's, or inside it: then neither a chip nor the line repeats it.
    const here = heading === i.repo || project === i.repo;
    // Its project as the chats' chip, unless the page says it.
    const chip = !!i.repo && !here;
    const line = lineUnder(i, now, heading, chip || here);
    const said = lineUnder(i, now, heading, here);
    return (
      <View key={i.key} style={n > 0 ? { borderTopWidth: 1, borderTopColor: colors.rule } : undefined}>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={`${i.number !== null ? `#${i.number} ` : ""}${i.title}, ${i.word}${said ? `, ${said}` : ""}`}
          accessibilityHint="Opens its details"
          onPress={() => setDetail(i.key)}
          scaleTo={0.99}
          style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, paddingTop: 16, paddingBottom: attn && i.next ? 6 : 16 }}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={bucketOf(i) === "start" ? { width: 9, height: 9, borderRadius: 5, borderWidth: 1.5, borderColor: colors.ink3, marginTop: 7 } : { width: 9, height: 9, borderRadius: 5, backgroundColor: attn ? hue : colors.ink3, opacity: attn ? 1 : 0.55, marginTop: 7 }} />
          <View style={{ flex: 1, gap: 3 }}>
            <Txt variant="body" numberOfLines={1} style={{ fontWeight: "600" }}>
              {i.number !== null && (
                <Txt variant="small" tone="ink3">
                  #{i.number}{" "}
                </Txt>
              )}
              {i.title}
            </Txt>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {chip && <ProjectTag name={i.repo} color={colorOf.get(i.repo) ?? null} />}
              <Txt variant="small" tone="ink3" numberOfLines={1} style={{ flexShrink: 1 }}>
                {attn ? <Txt variant="small" style={{ color: hue, fontWeight: "700" }}>{i.word}</Txt> : i.word}
                {line ? ` · ${line}` : ""}
              </Txt>
            </View>
            {bucketOf(i) !== "shipped" && <Path item={i} issues={issues} named tone={attn ? hue : colors.ink2} />}
          </View>
        </PressScale>
        {attn && <View style={{ paddingLeft: 9, paddingBottom: 14 }}>{step(i)}</View>}
      </View>
    );
  };

  /** A project or feature page: how much is open, its tabs, and the rows under the one chosen. */
  const groupPage = (g: WorkGroup, /** Beside its count, on a tablet: every step to take, across the features. */ review?: ReactNode, /** The project it is inside, on a phone. */ project?: string) => {
    const on = tab ?? openBucket(g.items);
    const rows = g.items.filter((i) => bucketOf(i) === on);
    const live = g.items.filter((i) => bucketOf(i) !== "shipped").length;
    return (
      <View accessibilityLabel={g.label}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10, marginTop: 4 }}>
          <Txt variant="small" tone="ink3">
            {live} open, {g.items.length - live} shipped
          </Txt>
          {review}
        </View>
        {tabs(g, on)}
        {rows.length === 0 ? (
          <Txt variant="body" tone="ink3" style={{ paddingTop: 18 }}>
            Nothing here.
          </Txt>
        ) : (
          rows.map((i, n) => row(i, g.plain ? null : g.label, n, project))
        )}
      </View>
    );
  };

  /** Where things stand, in a line: nothing looked at yet, nothing open, or how many things need you. */
  const standsLine = !looked
    ? "Your Mac hasn't looked yet: open a project on it to see its work."
    : items.length === 0
      ? `Nothing open: no pull requests of yours, nothing waiting to be released, no branches left unpushed${issues ? ", no issues to start" : ""}.`
      : needing === 0
        ? "Nothing needs you right now."
        : `${needing === 1 ? "1 thing needs" : `${needing} things need`} you.`;
  /** The Mac says when it couldn't tell whose pull requests are yours: they aren't listed, and that isn't "nothing open". */
  const blindNote =
    blind.length > 0 ? (
      <Txt variant="small" tone="ink2">
        Couldn't tell which GitHub account is yours in {blind.join(", ")}, so its pull requests aren't shown. Refresh to try again.
      </Txt>
    ) : null;

  /** A section's count: saffron for your move, green for ready to ship, quiet for the rest. */
  const inView = only ? listed.filter((i) => i.repo === only) : listed;
  // Your move, then Waiting, with each stack's open pull requests kept together in the first of them that holds one.
  const [yourMove, waiting] = stackSections([askOf(inView), inView.filter((i) => bucketOf(i) === "moving" || bucketOf(i) === "start")]);
  const shippedItems = inView.filter((i) => bucketOf(i) === "shipped");
  const ready = shippedItems.filter((i) => i.fold === "ready" || toneOf(i) === "ready");
  const doneItems = shippedItems.filter((i) => !ready.includes(i));
  const readyRepos = [...new Set(ready.map((i) => i.repo))];

  /** A step's button, at the right of its row (or the foot of its sheet, `big`): saffron when it is yours, raised when a chat does it, amber-outlined when it goes around a rule. */
  const stepButton = (item: RemoteWorkItem, big = false, /** Beside the row's first lines (a row with a stack's lines under it), not its middle. */ top = false) => {
    if (!item.next) return null;
    const out = outcomes[item.key];
    if (out && out.sig === item.sig && !out.bad) return null;
    const hue = hueOf(item, colors);
    const look = item.next.warn ? { backgroundColor: `${hue}22`, borderWidth: 1, borderColor: hue } : item.next.yours || big ? { backgroundColor: colors.hi, borderWidth: 1, borderColor: "#ffffff59" } : { backgroundColor: colors.isDark ? "#7676803d" : colors.wash };
    return (
      <PressScale
        accessibilityRole="button"
        accessibilityLabel={`${item.next.what} ${item.number !== null ? `#${item.number}` : item.title}`}
        accessibilityHint={item.next.warn ? "Asks a chat to merge it past the required review; it asks you before anything happens" : item.next.yours ? "Asks a chat to get it ready; it asks you before anything happens" : "Sends this to a chat on your Mac"}
        accessibilityState={{ disabled: busy === item.key }}
        disabled={busy === item.key}
        onPress={() => run(item)}
        haptic="select"
        scaleTo={0.95}
        style={{ alignSelf: big ? "stretch" : top ? "flex-start" : "center", marginTop: top ? 10 : 0, flexShrink: 0, minHeight: big ? 52 : 36, paddingHorizontal: big ? 16 : 14, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", opacity: busy === item.key ? 0.5 : 1, ...look }}
      >
        <Txt variant={big ? "body" : "small"} tone={item.next.warn ? undefined : item.next.yours || big ? "on-hi" : "ink"} style={{ fontWeight: "600", ...(big ? { fontSize: 17, lineHeight: 22 } : { fontSize: 15, lineHeight: 20 }), ...(item.next.warn ? { color: hue } : {}) }}>
          {busy === item.key ? "Asking your Mac…" : big ? item.next.button.replace(/…$/, "") : shortStep(item.next.button)}
        </Txt>
      </PressScale>
    );
  };
  /** What became of a step asked for, under its row. */
  const outcomeLine = (item: RemoteWorkItem) => {
    const out = outcomes[item.key];
    return out && out.sig === item.sig ? (
      <Txt variant="small" tone={out.bad ? "stop" : "go"} accessibilityLiveRegion="polite">
        {out.text}
      </Txt>
    ) : null;
  };

  /**
   * One piece of work on the phone's page: its name, its state and where it is, its track, and its step at the right. In a stack
   * (`pos`), its place is a numbered dot on the stack's rail, and its line leaves the stack out (the block says it).
   */
  const workRow = (i: RemoteWorkItem, withStep: boolean, pos?: number, under?: ReactNode) => {
    const attn = bucketOf(i) === "attn";
    const hue = hueOf(i, colors);
    const where = [only === i.repo ? null : i.repo, i.number !== null ? `#${i.number}` : null].filter(Boolean).join(" ");
    // A stack's place is left out of its line when the stack says it (a rail's dot, or the pill under the row).
    const rest = pos === undefined && !under ? lineUnder(i, now, i.repo, true) : metaUnder(i, now, i.repo, true);
    const said = [where, rest].filter(Boolean).join(" · ");
    return (
      <View key={i.key} style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: under ? "flex-start" : "center", gap: 12 }}>
          {pos !== undefined && (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: RAIL_DOT, height: RAIL_DOT, borderRadius: RAIL_DOT / 2, alignSelf: "flex-start", marginTop: 1, alignItems: "center", justifyContent: "center", backgroundColor: attn ? hue : colors.card, borderWidth: 1.5, borderColor: attn ? hue : colors.ink3 }}>
              <Num size={12} color={attn ? colors.onHi : colors.ink2}>
                {pos}
              </Num>
            </View>
          )}
          <View style={{ flex: 1, gap: 8 }}>
          <PressScale accessibilityRole="button" accessibilityLabel={`${i.number !== null ? `#${i.number} ` : ""}${i.title}, ${i.word}${said ? `, ${said}` : ""}${pos !== undefined && i.stack ? `, ${pos} of ${i.stack.of} in its stack` : ""}`} accessibilityHint="Opens its details" onPress={() => setDetail(i.key)} scaleTo={0.99} style={{ gap: 6 }}>
            <View>
              <Txt variant="body" numberOfLines={1} style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
                {i.title}
              </Txt>
              <Txt variant="small" tone="ink2" numberOfLines={2} style={{ fontSize: 15, lineHeight: 20 }}>
                <Txt variant="small" style={{ fontSize: 15, lineHeight: 20, color: attn ? hue : colors.ink2, fontWeight: attn ? "600" : "400" }}>
                  {i.word}
                </Txt>
                {said ? ` · ${said}` : ""}
              </Txt>
            </View>
            {bucketOf(i) !== "shipped" && <Path item={i} issues={issues} tone={attn ? hue : undefined} />}
          </PressScale>
          {under}
          </View>
          {withStep && stepButton(i, false, !!under)}
        </View>
        {outcomeLine(i)}
      </View>
    );
  };

  /**
   * A section's entries: its rows, and each stack as one block (a line naming it, then its pull requests bottom first on a rail
   * that joins their numbered dots).
   */
  const entryRows = (entries: WorkEntry[], withStep: (i: RemoteWorkItem) => boolean) =>
    entries.map((e) => {
      if (e.kind === "item") return workRow(e.item, withStep(e.item));
      const lead = stackLead(e.items);
      const others = e.items;
      const of = e.items[0].stack?.of ?? e.items.length;
      const open = openStacks.has(e.key);
      const toggle = () => setOpenStacks((was) => {
        const next = new Set(was);
        if (next.has(e.key)) next.delete(e.key);
        else next.add(e.key);
        return next;
      });
      const under = (
        <View testID="work-stack-pill-and-lines" style={{ gap: 4 }}>
          {/* The board's pill: a dot a pull request in its state's colour (the one leading ringed), and how many are in the stack. */}
          <PressScale accessibilityRole="button" accessibilityLabel={`${of} in a stack${others.length < of ? `, ${others.length} open` : ""}, ${open ? "hide" : "show"} the others`} accessibilityState={{ expanded: open }} onPress={toggle} haptic="select" scaleTo={0.96} hitSlop={{ top: 8, bottom: 8 }} style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, height: 26, paddingLeft: 8, paddingRight: 10, borderRadius: radius.pill, backgroundColor: colors.isDark ? "#7676803d" : colors.wash }}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: "row", gap: 4 }}>
              {others.map((o) => {
                const hue = hueOf(o, colors);
                const me = o.key === lead.key;
                // The one leading is ringed: its dot inside a ring of its colour, with the pill's ground between.
                return me ? (
                  <View key={o.key} style={{ width: 14, height: 14, margin: -3, borderRadius: 7, borderWidth: 1.5, borderColor: hue, alignItems: "center", justifyContent: "center" }}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: hue }} />
                  </View>
                ) : (
                  <View key={o.key} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: hue }} />
                );
              })}
            </View>
            <Txt variant="small" tone="ink2" style={{ fontSize: 13, lineHeight: 16, fontWeight: "600" }}>
              {`${of} in a stack`}
            </Txt>
            <Chevron open={open} color={colors.ink2} size={8} />
          </PressScale>
          {open && (
            <View accessibilityLabel="The stack, in order" style={{ marginTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.rule }}>
              {others.map((o, n) => {
                const me = o.key === lead.key;
                const hue = hueOf(o, colors);
                const line = (
                  <>
                    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: RAIL_DOT, height: RAIL_DOT, borderRadius: RAIL_DOT / 2, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: me ? hue : colors.ink3, backgroundColor: me ? hue : "transparent" }}>
                      <Num size={11} color={me ? colors.onHi : colors.ink2}>
                        {o.stack?.pos ?? n + 1}
                      </Num>
                    </View>
                    <Txt variant="body" numberOfLines={1} style={{ flex: 1, fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
                      {o.title}
                    </Txt>
                    <Txt variant="small" style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: me ? colors.ink3 : hue }}>
                      {me ? "this one" : o.word}
                    </Txt>
                  </>
                );
                const style = { flexDirection: "row" as const, alignItems: "center" as const, gap: 10, minHeight: 44, borderTopWidth: n > 0 ? StyleSheet.hairlineWidth : 0, borderColor: colors.rule };
                return me ? (
                  <View key={o.key} style={style}>
                    {line}
                  </View>
                ) : (
                  <PressScale key={o.key} accessibilityRole="button" accessibilityLabel={`${o.stack?.pos ?? n + 1}. ${o.number !== null ? `#${o.number} ` : ""}${o.title}, ${o.word}`} accessibilityHint="Opens its details" onPress={() => setDetail(o.key)} scaleTo={0.99} style={style}>
                    {line}
                  </PressScale>
                );
              })}
            </View>
          )}
        </View>
      );
      return (
        <View key={e.key} testID="work-stack">
          {workRow(lead, withStep(lead), undefined, under)}
        </View>
      );
    });

  /** The projects as chips over the page: All, then each with how much is open in it. */
  const chips =
    groups.length > 1 ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" accessibilityLabel="Project" contentContainerStyle={{ gap: 8 }} style={{ flexGrow: 0, marginHorizontal: -space.lg }} contentInset={{ left: space.lg, right: space.lg }} contentOffset={{ x: -space.lg, y: 0 }}>
        {[{ key: null as string | null, label: "All", n: 0 }, ...groups.map((g) => ({ key: g.key as string | null, label: g.label, n: g.items.filter((i) => bucketOf(i) !== "shipped").length }))].map((c) => {
          const on = c.key === only;
          return (
            <PressScale key={c.key ?? "all"} accessibilityRole="tab" accessibilityLabel={c.key === null ? "All projects" : `${c.label}, ${c.n} open`} accessibilityState={{ selected: on }} onPress={() => setOnly(c.key)} haptic="select" scaleTo={0.95} style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 34, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: on ? (colors.isDark ? "#3a2e05" : colors.hiSoft) : colors.card }}>
              <Txt variant="small" style={{ fontSize: 15, lineHeight: 20, fontWeight: on ? "600" : "400", color: on ? (colors.isDark ? colors.hi : colors.ink) : colors.ink }}>
                {c.label}
              </Txt>
              {c.key !== null && (
                <Num size={15} color={colors.ink2}>
                  {c.n}
                </Num>
              )}
            </PressScale>
          );
        })}
      </ScrollView>
    ) : null;

  // The board's head is the name alone: a pull refreshes (dots beside the name while it does), and the line of where things stand
  // is said only when there is nothing to list under it.
  const overview = (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Txt variant="headline" accessibilityRole="header">
            Work
          </Txt>
          {refreshing && (
            <View accessible accessibilityRole="progressbar" accessibilityLabel="Refreshing">
              <Dots />
            </View>
          )}
        </View>
        {(!looked || items.length === 0) && (
          <Txt variant="body" tone="ink2">
            {standsLine}
          </Txt>
        )}
        {blindNote}
      </View>
      {chips}
      {justFinished}
      {yourMove.length > 0 && (
        <GroupCard title="Your move" count={entryCount(yourMove)} countColor={colors.hi} inset={16} testID="work-your-move">
          {entryRows(yourMove, (i) => bucketOf(i) === "attn" || !!i.next)}
        </GroupCard>
      )}
      {waiting.length > 0 && (
        <GroupCard title="Waiting" count={entryCount(waiting)} inset={16} testID="work-waiting">
          {entryRows(waiting, (i) => !!i.next)}
        </GroupCard>
      )}
      {readyRepos.length > 0 && (
        <GroupCard title="Ready to ship" count={ready.length} countColor={colors.go} inset={16} testID="work-ready">
          {readyRepos.map((repo) => {
            const these = ready.filter((i) => i.repo === repo);
            // The release is a step of its own (no row): its button sits on the project's line.
            const release = items.find((i) => i.step_only && i.repo === repo && i.next);
            return (
              <View key={repo} style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <View accessible accessibilityLabel={`${these.length} merged in ${repo}, waiting for a release: ${these.map((i) => i.title).join(", ")}`} style={{ flex: 1 }}>
                    <Txt variant="body" style={{ fontSize: 17, lineHeight: 22, fontWeight: "600" }}>
                      {these.length} merged in {repo}
                    </Txt>
                    <Txt variant="small" tone="ink2" style={{ fontSize: 15, lineHeight: 20 }}>
                      Waiting for a release
                    </Txt>
                  </View>
                  {release && stepButton(release)}
                </View>
                {release && outcomeLine(release)}
              </View>
            );
          })}
        </GroupCard>
      )}
      {doneItems.length > 0 && (
        <View style={{ gap: 8 }}>
          <PressScale accessibilityRole="button" accessibilityLabel={`Shipped, ${doneItems.length}`} accessibilityState={{ expanded: showShipped }} onPress={() => setShowShipped((o) => !o)} haptic="select" scaleTo={0.98} style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <Txt variant="heading" tone="ink2">
              Shipped
            </Txt>
            <Num size={22} color={colors.ink3}>
              {doneItems.length}
            </Num>
            <View style={{ marginLeft: "auto", alignSelf: "center" }}>
              <Chevron open={showShipped} color={colors.ink3} />
            </View>
          </PressScale>
          {showShipped && <GroupCard inset={16}>{doneItems.map((i) => workRow(i, false))}</GroupCard>}
        </View>
      )}
    </View>
  );

  /** The room a screen's list keeps round it. */
  const margins: ViewStyle = { paddingHorizontal: wide ? space.xl : space.lg, paddingBottom: tabbed ? tabBarRoom(insets.bottom) : insets.bottom + 40, gap: 14, ...(wide ? { width: "100%", maxWidth: COLUMN_MAX, alignSelf: "center" } : {}) };

  // One page: its headline is the list's own, with no bar over it.
  const phonePage = (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      <ScrollView
        ref={lister}
        accessibilityLabel="Your work"
        style={{ flex: 1 }}
        contentContainerStyle={{ ...margins, paddingTop: insets.top + 4 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="transparent" colors={["transparent"]} progressBackgroundColor="transparent" />}
      >
        {work === null ? (
          <View accessibilityLabel="Loading your work" accessible style={{ alignItems: "center", paddingVertical: 40 }}>
            <Dots />
          </View>
        ) : (
          overview
        )}
      </ScrollView>
      {/* The status bar's strip is paper, so words don't run under the clock. */}
      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top, backgroundColor: colors.paper }} />
    </View>
  );

  /**
   * A tablet's page, beside the features in its column. Its header is words and round buttons, with no capsule round them: the
   * feature's name as the page's title, then Search and Refresh (the system's arrow, not a word), and before the name the button
   * that brings the column back while it is put away. Under it how many things need you, then the feature's tabs and rows.
   * Search lists what it finds, from every feature, in place of the page.
   */
  const refreshButton = refreshing ? (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Refreshing" style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
      <Dots />
    </View>
  ) : (
    <RoundButton label="Refresh" onPress={refresh}>
      <RefreshGlyph />
    </RoundButton>
  );
  const header = (
    <View testID="work-header" style={{ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44 }}>
      {onShowChats && (
        <RoundButton label="Show chats" onPress={onShowChats}>
          <SidebarIcon />
        </RoundButton>
      )}
      {finding ? (
        <View style={{ flex: 1, minHeight: 40, paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.rule, justifyContent: "center" }}>
          <SearchContents search={barSearch} input={findInput} onFocused={() => {}} onCancel={barSearch.onCancel} />
        </View>
      ) : (
        <>
          <Txt variant="title" accessibilityRole="header" numberOfLines={2} style={{ flex: 1 }}>
            {shownFeature?.label ?? "Work"}
          </Txt>
          <RoundButton label="Search your work" onPress={() => setFinding(true)}>
            <Magnifier />
          </RoundButton>
          {refreshButton}
        </>
      )}
    </View>
  );
  const besidePage = (
    <ScrollView
      ref={lister}
      accessibilityLabel="Your work"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      contentContainerStyle={{ ...margins, paddingTop: insets.top + TOP_BAR_GAP }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="transparent" colors={["transparent"]} progressBackgroundColor="transparent" />}
    >
      {header}
      {finding ? (
        // What says what is typed, wherever it sits: a name, a number, an issue, a feature, a repo, a branch.
        <View accessibilityLabel="Found work">
          {found.length === 0 ? (
            <Txt variant="body" tone="ink3">
              {query.trim() ? `Nothing says “${query.trim()}”.` : "Search your work: a name, a #number, a ticket, a feature or a repo."}
            </Txt>
          ) : (
            found.map((i, n) => row(i, null, n))
          )}
        </View>
      ) : work === null ? (
        <View accessibilityLabel="Loading your work" accessible style={{ alignItems: "center", paddingVertical: 40 }}>
          <Dots />
        </View>
      ) : (
        <>
          {/* The page says its own feature's numbers (its tabs count what needs you in it); how many need you across them all is
              the Work row's count, and the steps to take across them all are one link beside the page's count. What finished in
              the chats is the column's Timeline, not this page's: it has nothing to do with the feature. */}
          {!shownFeature && (
            <Txt variant="body" tone="ink2">
              {standsLine}
            </Txt>
          )}
          {blindNote}
          {shownFeature && groupPage(shownFeature, next.length > 0 ? <Link label={`Review all ${next.length} step${next.length === 1 ? "" : "s"}`} hint="Lists every step to take, in every feature" onPress={() => setNextOpen(true)} /> : undefined)}
        </>
      )}
    </ScrollView>
  );

  const shown = detail ? items.find((i) => i.key === detail) : undefined;
  const metaOfShown = shown ? metaUnder(shown, now, shown.repo) : "";
  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      {beside ? besidePage : phonePage}
      {shown && (
        <Sheet onClose={() => setDetail(null)}>
          {(close, scroll) => {
            const { github, linear } = linksOf(shown);
            const openUrl = (url: string) => void Linking.openURL(url).catch(() => {});
            return (
              <ScrollView ref={scroll} accessibilityLabel="Details" contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 16, paddingBottom: Math.max(insets.bottom, 18) + 8, gap: 16 }}>
                {/* Its state in its colour, its name big, and where it is; Close at the right. */}
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt variant="eyebrow" style={{ color: hueOf(shown, colors) }}>
                      {shown.word}
                    </Txt>
                    <Txt variant="heading" accessibilityRole="header">
                      {shown.title}
                    </Txt>
                    <Txt variant="small" tone="ink2">
                      {[shown.repo, shown.number !== null ? `#${shown.number}` : null, shown.issue].filter(Boolean).join(" · ")}
                    </Txt>
                  </View>
                  <SheetPill label="Close" onPress={close} />
                </View>
                <Stages item={shown} issues={issues || Boolean(shown.issue)} />
                {/* Its facts as rows: branch, stack, feature, its chat (which opens), and the Mac's line. */}
                <View style={{ backgroundColor: colors.isDark ? colors.raised : colors.card, borderRadius: 18, overflow: "hidden" }}>
                  {[
                    shown.branch ? { k: "Branch", v: shown.branch, mono: true } : null,
                    shown.stack ? { k: "Stack", v: `${shown.stack.pos} of ${shown.stack.of}${shown.stack.on !== null ? `, under #${shown.stack.on}` : ""}` } : null,
                    shown.feature ? { k: "Feature", v: shown.feature } : null,
                    metaOfShown ? { k: "Now", v: metaOfShown } : null,
                  ]
                    .filter((f): f is { k: string; v: string; mono?: boolean } => f !== null)
                    .map((f, n) => (
                      <View key={f.k}>
                        {n > 0 && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: 14 }} />}
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 }}>
                          <Txt variant="small" tone="ink2" style={FACT}>
                            {f.k}
                          </Txt>
                          <Txt variant="small" style={[FACT, { flexShrink: 1, textAlign: "right" }, f.mono ? { fontFamily: fonts.mono, fontSize: 13 } : null]}>
                            {f.v}
                          </Txt>
                        </View>
                      </View>
                    ))}
                  {onOpenChat && shown.chat && (
                    <PressScale
                      accessibilityRole="button"
                      accessibilityLabel="Open chat"
                      accessibilityHint={`Opens “${shown.chat.title}”, the chat on its branch`}
                      onPress={() => {
                        const slot = shown.chat!.slot;
                        close();
                        onOpenChat(slot);
                      }}
                    >
                      {(shown.branch || shown.stack || shown.feature || metaOfShown) && <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.rule, marginLeft: 14 }} />}
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 }}>
                        <Txt variant="small" tone="ink2" style={FACT}>
                          Chat
                        </Txt>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
                          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.working }} />
                          <Txt variant="small" numberOfLines={1} style={[FACT, { flexShrink: 1 }]}>
                            {shown.chat.title}
                          </Txt>
                          <Chevron open={false} color={colors.ink3} />
                        </View>
                      </View>
                    </PressScale>
                  )}
                </View>
                {(github || linear) && (
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    {github && <Action label="Pull request" hint="Opens the pull request on GitHub" onPress={() => openUrl(github)} />}
                    {linear && <Action label="Linear issue" hint="Opens the issue on Linear" onPress={() => openUrl(linear)} />}
                  </View>
                )}
                {/* Its next step, at the foot: what it sends, and the one big button. */}
                {shown.next && (
                  <View style={{ gap: 8, marginTop: 6 }}>
                    <Txt variant="small" tone="ink2" style={{ textAlign: "center", fontSize: 13, lineHeight: 18 }}>
                      {shown.next.yours ? `${shown.next.what}: a chat gets it ready and asks you first` : `Sends “${shown.next.what.toLowerCase()}” to its chat on the Mac`}
                    </Txt>
                    {outcomeLine(shown)}
                    {stepButton(shown, true)}
                  </View>
                )}
              </ScrollView>
            );
          }}
        </Sheet>
      )}
      {/* Every step to take, which can be many, in a sheet of their own. A step is asked from it as from a row. */}
      {nextOpen && (
        <Sheet size="large" onClose={() => setNextOpen(false)}>
          {(close, scroll) => (
            <ScrollView ref={scroll} accessibilityLabel="All next steps" contentContainerStyle={{ padding: space.xl, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                <Txt variant="heading">Next</Txt>
                <Txt variant="small" tone="ink3">
                  {next.length}
                </Txt>
                <View style={{ marginLeft: "auto" }}>
                  <SheetPill label="Close" onPress={close} />
                </View>
              </View>
              <View style={[{ backgroundColor: colors.card, borderRadius: radius.card }, depth(colors.isDark), colors.isDark ? null : { borderWidth: 1, borderColor: colors.rule }]}>
                <View style={{ borderRadius: radius.card, overflow: "hidden" }}>{next.map(nextRow)}</View>
              </View>
            </ScrollView>
          )}
        </Sheet>
      )}
    </View>
  );
}
