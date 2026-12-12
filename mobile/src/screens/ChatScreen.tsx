import { chatUsage } from "../view/providerUsage";
import type { ConversationSettings } from "../sync/sync";
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Animated, AppState, Pressable, Share, StyleSheet, View, type ScrollViewProps } from "react-native";
import * as ExpoClipboard from "expo-clipboard";
import { KeyboardChatScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { markSeen } from "../seen";
import { useConnectionState, useController, useDeviceId, useSyncPick } from "../shell/hooks";
import { emptyView, type Item } from "../sync/reducer";
import { BackgroundDot, BAR_TEXT_SCALE, Button, Txt } from "../ui/components";
import { barRoom, KEYBOARD_GAP, useTapAway } from "../ui/keyboard";
import { buzz, FadeSlideIn, PopIn, PressScale, skips } from "../ui/motion";
import { ChatSkeleton } from "../ui/skeleton";
import { COMPOSER_FILL, Glass, useGlass } from "../ui/Glass";
import { PageSheet } from "../ui/PageSheet";
import { depth, control, radius, space, useColors } from "../ui/theme";
import { platformSpeech } from "../platformSpeech";
import { currentMatch, findRows, quickReplies, quote, stepMatch } from "../view/chatText";
import { hasHiddenChars, isTerminal, tellClaude } from "../view/shell";
import { queuedIds } from "../view/queue";
import { keepSame, timeline, type Row } from "../view/timeline";
import { gutterFor } from "../view/layout";
import { useLayout } from "../shell/useLayout";
import { useShortcut } from "../ui/useShortcut";
import { BackButton } from "../ui/BackButton";
import { TOP_BAR_GAP, TOP_BAR_HEIGHT } from "../ui/TopBar";
import { CruiseBar } from "./Cruise";
import { useCruise } from "./useCruise";
import { pageOfKey, stepPagesOf } from "../view/stepPages";
import { StepNav, StepPager, type PagePlaces } from "./StepPager";
import { keepOffset, keepPage, placeOf } from "../view/stepPlace";
import { changedFiles } from "../view/changes";
import { ChangesPane } from "./ChangesPane";
import { ArtifactsPane } from "./ArtifactsPane";
import { PanelMenu, SheetHead, usePanelCan, type Panel } from "./PanelMenu";
import { PullsPane } from "./PullsPane";
import { DashboardsPane } from "./DashboardsPane";
import { keepPanel, panelOf } from "../view/panelChoice";
import { ReviewFilePage } from "./ReviewPage";
import { ReviewFramePage } from "./ReviewFrame";
import { ReviewRoute } from "./ReviewRoute";
import { parseReviewFile, parseReviewFrame, verdictMessage, verdictsFromNext, type ReviewFile, type Verdict } from "../view/review";
import { reviewRoute, type RoutePage } from "../view/reviewRoute";
import type { PageAction } from "../view/pages";
import { useKeepPlace } from "./useKeepPlace";
import { nativeMenu, type MenuItem } from "../ui/MessageMenu";
import { distanceFromEnd, JumpToBottom, MessageActionsSheet, QuickReplies, StepOutputSheet, type ComposeSeed } from "./ChatExtras";
import { SearchBar, SidebarIcon, type BarSearch, type BarTool } from "./SearchBar";
import { TodosPane } from "./TodosPane";
import { useMacCan } from "../shell/useControls";
import { useAppLock } from "../shell/lockContext";
import { ChatSettings } from "./ChatSettings";
import { ActivitySheet } from "./ActivitySheet";
import { TurnSheet } from "./TurnResult";
import type { TurnResult } from "../view/timeline";
import { AssistantRow, CompactRow, Composer, DayRow, DesktopRow, DiffSheet, HookRow, PageActionsFloat, PageRow, PromptRow, StepsRow, SummaryRow, TurnRow, UserRow } from "./ChatParts";
import { activityOf } from "../view/activity";
import { RunCommandCard } from "./RunCommand";
import { QuestionDock } from "./QuestionDock";
import { ApprovalDock, docksInPlaceOfBox } from "./ApprovalDock";
import { DockSwap } from "../ui/DockSwap";
import { questionsOf } from "../view/prompts";
import { ShellCard } from "./ShellCard";
import { loadSent, photosFor, rememberSent, type SentEntry } from "../view/sentPhotos";

/** What no search, or a search that finds nothing, marks: the same each time, so the list has nothing to draw again for it. */
const NO_MATCHES: ReturnType<typeof findRows> = [];
const NO_MARKS = { here: null as string | null, all: new Set<string>() };

export interface ChatProps {
  slot: string;
  onBack: () => void;
  /** Opens the full-screen decision for one of this chat's prompts. */
  onReview: (requestId: string) => void;
  /** What leads the header: a back button (the phone), the chats' button (a tablet with them away: they slide in), or nothing (the chats are beside the chat, with their own button). */
  lead?: "back" | "sidebar" | "none";
  onSidebar?: () => void;
  /** The chats' button is there to take its place but out of sight, while the chats are slid in over the chat with a button of their own. */
  leadHidden?: boolean;
  /** The Changes button opens what the chat changed in a sheet; with this it shows or hides them in a pane beside the chat instead (`shown` says which). */
  changesPane?: { shown: boolean; onToggle: () => void; /** A file link tapped: the pane shows it if it can (one of the files changed), and says whether it did; else it opens in a sheet. */ onFile?: (path: string) => boolean };
  /** The chat bar's To-dos, on a tablet with room beside the chat: the pane shows the to-dos, in place of this chat's own sheet. */
  onTodos?: () => void;
  /** The Done page's "Start something new": opens the new-chat sheet on this chat's project (its folder's name; null when it has none). */
  onStartNew?: (project: string | null) => void;
  /** The chat's width is being dragged (the Changes pane's divider): the reader's place is put back once, when it ends. */
  resizing?: boolean;
  /** The chat was started from this phone, on a page of its own until the Mac had it (that start's id): the box takes over what was typed there. */
  startedAs?: string;
}

/** The header's buttons take a touch a little way around them, but not above: that is the status bar, whose tap scrolls a list to its top. */
const HEADER_SLOP = { top: 0, left: 8, right: 8, bottom: 8 };
const NO_ITEMS: Item[] = [];

/** How long "Caught up on 14 events" stays up. */
const BANNER_MS = 4000;
/** How long what went wrong is said over the chat. */
const PROBLEM_MS = 8000;
/** How long a chat's pages may stop coming (on a link that is still up) before what has come is drawn without them. */
export const PAGES_STALL_MS = 15_000;
/** How much has to have happened while away for "Caught up on…" to be said: a few events is just the chat going on. */
export const BANNER_AT = 10;

/** The line under a working chat, as the board draws it: a breathing dot in the working blue and what Claude is doing now. */
function WorkingFooter({ activity }: { activity: string; since: number | null }) {
  const colors = useColors();
  const breath = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (skips()) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, { toValue: 0.6, duration: 800, useNativeDriver: true }),
        Animated.timing(breath, { toValue: 1, duration: 800, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [breath]);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: space.lg, paddingVertical: 4 }}>
      <Animated.View testID="working-dot" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.working, opacity: breath }} />
      {/* What it is doing is said when it changes. */}
      <Txt variant="body" tone="ink2" numberOfLines={1} accessibilityLiveRegion="polite" style={{ flexShrink: 1, fontSize: 15, lineHeight: 20 }}>
        {activity}…
      </Txt>
    </View>
  );
}
/** How long "Waking…" waits for the chat to be awake before the button comes back. */
export const WAKE_WAIT_MS = 20_000;

/** A chat, as a timeline with a message box under it. */
/** How much of the page's colour is left at each step down the header's fade, from its top to its bottom edge. */
const HEADER_FADE = [0.96, 0.92, 0.85, 0.75, 0.6, 0.42, 0.25, 0.1, 0];

/** How long the chat's last message is (0 when it ends in something else). */
const saidOf = (rows: Row[]) => {
  const last = rows[rows.length - 1];
  return last && (last.kind === "assistant" || last.kind === "summary" || last.kind === "page") ? last.item.text.length : 0;
};

/** The widest the chat's column gets (its rows' own margins inside it): about 80 characters of body text a line. */
const READABLE = 760;
/** The room either side of the chat's column in a chat `width` wide: none on a phone. */
export const readableSide = (width: number) => Math.max(0, (width - READABLE) / 2);

/** How near the end, as a share of the chat's height, the list follows new words in (and so where Jump to latest starts). */
const FOLLOW_END = 0.2;

/** How far the first row starts under the header's own room (its fade and the 10 below its buttons): the Chat board puts the
 * first message a turn's gap (22) under the title, not 50. */
const UNDER_HEAD = 28;

export function ChatScreen({ slot, onBack, onReview, lead = "back", onSidebar, leadHidden = false, changesPane, onTodos, onStartNew, resizing = false, startedAs }: ChatProps) {
  const colors = useColors();
  const controller = useController();
  const { sync } = controller;
  // Only this chat's part: another chat streaming doesn't draw this one again.
  const { chat, slotView, plan, providerUsage, since } = useSyncPick(slot, (s) => ({ chat: s.chats.find((c) => c.slot === slot), slotView: s.views[slot], plan: s.plan, providerUsage: s.providerUsage, since: s.workingSince[slot] ?? null }));
  const canOutput = useMacCan("output");
  // A Mac that can read a reviewed file's diff from the PR or branch under review; an older one only has the chat's own edits.
  const canReviewDiff = useMacCan("reviewdiff");
  const canShell = useMacCan("shell");
  const macImages = useMacCan("images");
  const canConversation = useMacCan("conversation");
  const [configuration, setConfiguration] = useState<ConversationSettings | null>(null);
  useEffect(() => {
    let current = true;
    setConfiguration(null);
    if (canConversation) sync.conversationSettings(slot).then((v) => { if (current) setConfiguration(v); }, () => {});
    return () => { current = false; };
  }, [slot, chat?.provider, canConversation, sync]);
  const canImages = macImages && (configuration?.capabilities.supports_images ?? !chat?.provider);
  // A Mac that sends a chat's files: Add code can pick lines from one.
  const canFiles = useMacCan("files");
  const codeFiles = useMemo(() => (canFiles ? { find: (q: string) => sync.fileFind(slot, q), read: (p: string) => sync.fileRead(slot, p) } : undefined), [canFiles, sync, slot]);
  const canTodos = useMacCan("todos");
  const canRename = useMacCan("rename");
  const lock = useAppLock();
  const [output, setOutput] = useState<{ id: string; text: string } | null>(null);
  // A command typed in the terminal, shown back to be run by a swipe: `resolve` says whether it was run.
  const [confirming, setConfirming] = useState<{ command: string; resolve: (ran: boolean) => void } | null>(null);
  // Whether the swipe happened: one swipe is one command, however often the card is touched after it.
  const swiped = useRef(false);
  const connection = useConnectionState();
  const me = useDeviceId();
  const insets = useSafeAreaInsets();
  // Whether the chats' button came after the chat opened (the chats were unpinned), rather than being there from the start.
  const firstLead = useRef(lead);
  const sidebarLeadLate = lead === "sidebar" && firstLead.current !== "sidebar";
  // On iOS 26 the list runs under the header and the message box: how much room they take.
  const glass = useGlass();
  const [top, setTop] = useState(0);
  const [bottom, setBottom] = useState(0);
  const view = slotView ?? emptyView;
  const working = chat?.status === "working";
  // A chat that comes in pages (a long one opened, or one caught up on after a long time away) is drawn once, when it is whole:
  // until then what was shown stays (the shape of a chat, breathing, when there was nothing). Drawn page by page it was laid out
  // again with each one, too busy to draw what a finger scrolled into view, and a chat caught up on was cut back to its oldest
  // page before it grew again. What this phone sends meanwhile shows at once. A link that stays up while the pages stop coming
  // (no page for PAGES_STALL_MS) doesn't hold the chat back for ever: what has come is drawn, and the next page holds it again.
  const [stalledOn, setStalledOn] = useState<Item[] | null>(null);
  useEffect(() => {
    if (!view.resetting) return;
    const t = setTimeout(() => setStalledOn(view.items), PAGES_STALL_MS);
    return () => clearTimeout(t);
  }, [view.resetting, view.items]);
  const holding = view.resetting && stalledOn !== view.items;
  const settled = useRef<Item[]>(holding ? NO_ITEMS : view.items);
  if (!holding) settled.current = view.items;
  const items = useMemo(() => {
    if (!holding) return view.items;
    const held = settled.current;
    const mine = view.items.filter((it) => it.kind === "user" && (it.sending || it.held || !!it.failed) && !held.some((h) => h.kind === "user" && h.id === it.id));
    return mine.length ? [...held, ...mine] : held;
  }, [holding, view.items]);
  // Rows that say what they said before stay the same objects, so a streamed word draws again only the row it lands in.
  const lastRows = useRef<Row[]>([]);
  const rows = useMemo(() => (lastRows.current = keepSame(lastRows.current, timeline(items, Date.now(), working))), [items, working]);
  // Messages sent while Claude was busy say they are waiting for it.
  const queued = useMemo(() => queuedIds(items, working), [items, working]);
  const canCruise = useMacCan("cruise");
  const [answered, setAnswered] = useState<Set<string>>(new Set());
  const [files, setFiles] = useState<string[] | null>(null);
  // The run of steps whose Activity sheet is open (its row's key): drawn here, not in the row, which a list may reuse for another.
  const [activity, setActivity] = useState<string | null>(null);
  // "What this turn did", opened from a turn's result pill: its numbers, and how long it took.
  const [turnSheet, setTurnSheet] = useState<{ result: TurnResult; took: string | null } | null>(null);
  const openTurn = useCallback((result: TurnResult, took: string | null) => setTurnSheet({ result, took }), []);
  // A Review page's file whose change is open, and the verdicts picked on each page not yet sent (by the page's message id).
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [verdicts, setVerdicts] = useState<Record<string, Record<number, Verdict>>>({});
  // Every file the chat changed, each with its diff: the tablet's Changes pane, as a sheet.
  const changed = useMemo(() => changedFiles(items), [items]);
  const [changesOpen, setChangesOpen] = useState(false);
  // What the sheet shows: the chat's changes, (a Mac that lists "artifacts") the artifacts of its folder, or (one that lists
  // "todos") its project's to-do list.
  const canArtifacts = useMacCan("artifacts");
  const panelCan = usePanelCan();
  // Each chat's own: the one picked in it the last time, which the Changes button opens on.
  const [panel, setShownPanel] = useState<Panel>(() => panelOf(slot));
  const setPanel = (p: Panel) => {
    keepPanel(slot, p);
    setShownPanel(p);
  };
  // The Done page's Changes opens the sheet on the changes, whatever it showed last.
  const openChanges = () => {
    setPanel("changes");
    setChangesOpen(true);
  };
  const [banner, setBanner] = useState(false);
  const [waking, setWaking] = useState(false);
  // While a swipe to allow is being dragged the chat holds still: it can't scroll out from under the finger.
  const [swiping, setSwiping] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // What went wrong is said for a while, not for as long as the chat stays open (a tap puts it away sooner).
  useEffect(() => {
    if (!problem) return;
    const t = setTimeout(() => setProblem(null), PROBLEM_MS);
    return () => clearTimeout(t);
  }, [problem]);
  // Holding a message down (what can be done with it), searching the chat, being scrolled away from its end, and words put in
  // the message box (a quote, an edit).
  const [actions, setActions] = useState<{ text: string; own: boolean; last: boolean; at?: number | null; select?: boolean } | null>(null);
  // Searching: what is typed, and which match it is on (a message's key; none means the newest, where looking starts). Null when not searching.
  const [find, setFind] = useState<{ query: string; cursor: string | null } | null>(null);
  // Command-F on an iPad's keyboard opens the chat's search, as the bar's Search does.
  useShortcut("find", () => setFind((f) => f ?? { query: "", cursor: null }));
  useShortcut("escape", () => setFind(null), find !== null);
  // Step by step reads a page at a time, side by side, as on the Mac (or as one list, if asked). The page on screen: none
  // means the newest, followed as pages come; `of` is how many there were when another was picked, so a new one is said.
  const stepsChat = chat?.workflow === "steps";
  const [asList, setAsList] = useState(false);
  const pages = useMemo(() => (stepsChat ? stepPagesOf(rows) : []), [stepsChat, rows]);
  // The newest page's heading: its buttons, and a Review page's verdicts, can still be given (until one is pressed).
  const newest = pages.length ? [...pages[pages.length - 1].rows].reverse().find((r): r is Extract<Row, { kind: "page" }> => r.kind === "page") : undefined;
  const paged = stepsChat && !asList && pages.length > 0;
  const [picked, setPicked] = useState<{ index: number; of: number } | null>(null);
  // Opened again, it is on the page it was left on (and says so if new ones came meanwhile), as soon as its pages are loaded:
  // before the pages are first drawn, so they don't slide there from the newest.
  const placed = useRef(false);
  if (!placed.current && pages.length > 0) {
    placed.current = true;
    const left = placeOf(slot);
    const i = left ? pages.findIndex((p) => p.key === left.page) : -1;
    const of = left?.of || pages.length;
    if (i >= 0 && (i < pages.length - 1 || pages.length > of)) setPicked({ index: i, of });
  }
  const pageAt = picked ? Math.min(picked.index, pages.length - 1) : pages.length - 1;
  const freshPage = !!picked && pages.length > picked.of;
  const toPage = (i: number) => setPicked(i >= pages.length - 1 ? null : { index: i, of: pages.length });
  const pageKey = pages[pageAt]?.key;
  const pageOf = picked ? picked.of : pages.length;
  useEffect(() => {
    if (paged && pageKey) keepPage(slot, pageKey, pageOf);
  }, [paged, slot, pageKey, pageOf]);
  const places = useMemo<PagePlaces>(() => ({ offset: (page) => placeOf(slot)?.offsets[page], keep: (page, y) => keepOffset(slot, page, y) }), [slot]);
  // How tall the newest page's floating buttons are: the page makes that much more room under its last line.
  const [floatHeight, setFloatHeight] = useState(0);
  // How tall the suggestions floating over the end of the chat are (0 while there are none): the end keeps that much room.
  const [replyHeight, setReplyHeight] = useState(0);
  // Opening the search (nothing typed yet) changes none of these, so the list isn't drawn again then, while the keyboard comes.
  const query = find?.query ?? null;
  const matches = useMemo(() => (query === null ? NO_MATCHES : findRows(rows, query)), [rows, query]);
  const here = find ? currentMatch(matches, find.cursor) : null;
  const markedHere = here?.key ?? null;
  const marks = useMemo(() => (matches.length === 0 && markedHere === null ? NO_MARKS : { here: markedHere, all: new Set(matches.map((m) => m.key)) }), [matches, markedHere]);
  // The chat goes to each match as it is chosen (and to the newest as the search finds it).
  const hereRef = useRef(here);
  hereRef.current = here;
  const pagedRef = useRef(paged);
  pagedRef.current = paged;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const hereKey = here?.key;
  useEffect(() => {
    const m = hereRef.current;
    if (!m) return;
    // On pages, a match is found by going to its page.
    if (pagedRef.current) {
      const i = pageOfKey(pagesRef.current, m.key);
      if (i >= 0) setPicked(i >= pagesRef.current.length - 1 ? null : { index: i, of: pagesRef.current.length });
    } else list.current?.scrollToIndex({ index: m.index, animated: true, viewPosition: 0.3 });
  }, [hereKey]);
  const step = (dir: 1 | -1) => {
    if (!find) return;
    const m = stepMatch(matches, find.cursor, dir);
    if (m) setFind({ ...find, cursor: m.key });
  };
  // What the chat bar needs to search: the circle beside it, and the field it turns into.
  const barSearch: BarSearch = {
    active: !!find,
    query: find?.query ?? "",
    count: matches.length,
    position: here ? matches.indexOf(here) + 1 : 0,
    onOpen: () => setFind({ query: "", cursor: null }),
    onChange: (query) => setFind({ query, cursor: null }),
    onStep: step,
    onCancel: () => setFind(null),
  };
  // A message being read aloud: reading stops when the chat is left.
  const [reading, setReading] = useState(false);
  useEffect(() => () => platformSpeech.stop(), []);
  // `said`: how long the last message was then, so a reply that grows below the reader counts as something new too.
  const [away, setAway] = useState<{ since: number; said: number } | null>(null);
  // On a wide iPad the chat is a readable column in the middle, not lines running the width of the screen.
  const [width, setWidth] = useState(0);
  const side = readableSide(width);
  const [seed, setSeed] = useState<ComposeSeed | undefined>(undefined);
  const [repliedTo, setRepliedTo] = useState<string | null>(null);
  const list = useRef<FlashListRef<Row>>(null);
  // The bar's and the banners' side margin: a phone's 16, a tablet's 20, as the chats and Work beside it have.
  const gutter = gutterFor(useLayout());
  // The reader's place survives the chat getting narrower or wider (the chats pinned beside it, put away, or the tablet turned).
  const keep = useKeepPlace(list);
  const { hold } = keep;
  useEffect(() => hold(resizing), [hold, resizing]);

  // Whatever the chat did while it is open is seen: it isn't unread on Home. Once more when it closes, for what came as it went.
  const activeAt = chat?.active_at;
  const latest = useRef<number | undefined>(activeAt);
  latest.current = activeAt;
  useEffect(() => {
    if (activeAt !== undefined) markSeen(slot, activeAt);
  }, [slot, activeAt]);
  useEffect(
    () => () => {
      if (latest.current !== undefined) markSeen(slot, latest.current);
    },
    [slot],
  );

  // The chat's events come for as long as this screen is open.
  useEffect(() => {
    sync.follow(slot);
    return () => sync.unfollow(slot);
  }, [sync, slot]);

  // Looking at a chat that has stopped clears its card on the lock screen (opening it, and coming back to the app while it is
  // open). While the chat is still working, or waiting on you, the card stays: you may open the chat and lock the phone again,
  // and it clears once the chat has stopped, if you are looking at it then.
  const busy = chat?.status === "working" || chat?.status === "needs_you";
  useEffect(() => {
    if (busy) return;
    void controller.liveCards.opened(slot);
    const sub = AppState.addEventListener("change", (s) => s === "active" && void controller.liveCards.opened(slot));
    return () => sub.remove();
  }, [controller, slot, busy]);

  // A catch-up that covered a stretch away says so for a moment: once for each catch-up, not again with every event after it.
  const announced = useRef(0);
  useEffect(() => {
    if (view.caughtUp < BANNER_AT) {
      // A later catch-up of the same size is a new one.
      announced.current = 0;
      return;
    }
    if (view.caughtUp === announced.current) return;
    announced.current = view.caughtUp;
    setBanner(true);
  }, [view.caughtUp]);
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(false), BANNER_MS);
    return () => clearTimeout(t);
  }, [banner]);

  const online = connection.kind === "connected";
  const asleep = chat?.status === "asleep";
  // The Mac accepting the wake isn't the chat being awake: "Waking…" stays until the chat is no longer asleep, or a while
  // has passed (it didn't wake: the button comes back to try again).
  useEffect(() => {
    if (!waking) return;
    if (!asleep) return setWaking(false);
    const t = setTimeout(() => setWaking(false), WAKE_WAIT_MS);
    return () => clearTimeout(t);
  }, [waking, asleep]);
  const loadDiff = useCallback((path: string) => sync.diff(slot, path), [sync, slot]);
  const loadOutput = useCallback((id: string) => sync.stepOutput(slot, id), [sync, slot]);
  const loadReviewed = useCallback((path: string) => (canReviewDiff ? sync.reviewDiff(slot, path) : sync.diff(slot, path)), [sync, slot, canReviewDiff]);
  /** A Review file page's parts, when its message has them. */
  const reviewOf = (row: Extract<Row, { kind: "page" }>): ReviewFile | null => (row.page.kind === "file" ? parseReviewFile(row.page.title, row.page.body) : null);
  /** The verdicts a Review page's Next carried, read back from that message (the first of yours after the page). */
  const sentVerdicts = (row: Extract<Row, { kind: "page" }>, file: ReviewFile) => {
    for (let i = rows.indexOf(row) + 1; i < rows.length && rows[i].kind !== "page"; i++) {
      const r = rows[i];
      if (r.kind === "user") return verdictsFromNext(r.item.text, file.findings);
    }
    return undefined;
  };
  const pickVerdict = (id: string, index: number, v: Verdict | null) =>
    setVerdicts((all) => {
      const mine = { ...all[id] };
      if (v) mine[index] = v;
      else delete mine[index];
      return { ...all, [id]: mine };
    });
  /** The verdicts a Review page shows: what is being picked while it can still be answered, else what its Next carried. */
  const verdictsOn = (row: Extract<Row, { kind: "page" }>, file: ReviewFile, open: boolean) => (open ? verdicts[row.item.id] : (sentVerdicts(row, file) ?? verdicts[row.item.id]));
  // A Review's route (its Frame, each unit, the Summary), drawn under the page bar; null for any other chat, and while not paged.
  // The phone isn't told a chat's flavour: a chat is a Review once it has a File page or a Frame with Units or Risks.
  const route = useMemo(() => {
    if (!paged) return null;
    let frameRow: Extract<Row, { kind: "page" }> | null = null;
    const infos = pages.map((p): RoutePage | null => {
      const row = p.rows.findLast((r): r is Extract<Row, { kind: "page" }> => r.kind === "page");
      if (!row) return null;
      if (row.page.kind === "frame") frameRow = row;
      const file = reviewOf(row);
      return { kind: row.page.kind, kicker: row.page.kicker, file, decided: file ? Object.keys(verdictsOn(row, file, row === newest && !answered.has(row.item.id) && !working) ?? {}).length : 0 };
    });
    return reviewRoute(infos, frameRow ? parseReviewFrame((frameRow as Extract<Row, { kind: "page" }>).page.body) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paged, pages, rows, verdicts, newest, answered, working]);
  /** How to open a unit's page from the Frame (null: it isn't written yet). */
  const openUnit = (n: number) => {
    const at = route?.find((s) => s.kind === "unit" && s.n === n)?.page;
    return at === null || at === undefined ? null : () => toPage(at);
  };

  const reply = (id: string, a: PageAction) => {
    // The Done page's own buttons: they open something here and the page can still be answered.
    if (a.go === "changes") return changesPane ? (changesPane.shown ? undefined : changesPane.onToggle()) : openChanges();
    if (a.go === "new") return onStartNew?.(chat?.project ?? null);
    setAnswered((s) => new Set(s).add(id));
    if (a.reply) void sync.send(slot, a.reply);
  };
  const fail = (e: unknown) => {
    setProblem((e as Error).message);
    buzz("warning");
  };
  // Claude's question, or a tool it wants to run, still unanswered: it waits where the message box is, as the Mac and the Claude
  // app ask (the first, when there are several). A plan, or a change too long to read there, stays in the chat as a card.
  const docked = view.items.find((it): it is Extract<Item, { kind: "prompt" }> => it.kind === "prompt" && docksInPlaceOfBox(it)) ?? null;

  /**
   * A command typed in the terminal. The phone first checks who is holding it by Face ID (or Touch ID, never the passcode
   * instead): every command, and whether or not the app lock is on; a phone that can't do that can't run commands. Then it
   * shows the command back to be run by a swipe. Whether it ran: the box keeps what was typed until it did.
   */
  const runCommand = async (command: string): Promise<boolean> => {
    // What can't be seen can't be read back to be approved: a command with such a character in it is not run.
    if (hasHiddenChars(command)) {
      setProblem("That command has a character that can't be seen (pasted text sometimes brings one), so it wasn't run. Type it in yourself.");
      return false;
    }
    const proof = await lock.verify("Run a command on your Mac");
    if (proof === "cancelled") return false;
    if (proof === "unavailable") {
      setProblem("Running commands needs Face ID (or Touch ID) set up on this phone, and it isn't. Turn it on in the phone's Settings.");
      return false;
    }
    if (proof !== "ok") {
      setProblem("That didn't work, so nothing was run. Try again.");
      return false;
    }
    swiped.current = false;
    return new Promise<boolean>((resolve) => setConfirming({ command, resolve }));
  };
  // Swiped: it goes to the Mac; a refusal (the chat is asleep, too long…) is said, and the box keeps the command.
  const startCommand = () => {
    const c = confirming;
    if (!c || swiped.current) return;
    swiped.current = true;
    sync.shellRun(slot, c.command).then(
      () => c.resolve(true),
      (e) => {
        fail(e);
        c.resolve(false);
      },
    );
  };

  // What was in the chat when it finished loading just is; what comes after (a message sent, Claude's words, a prompt)
  // comes in with a fade and a rise.
  // A row is new once: what comes in is known from its first drawing, so a cell drawn for it again later (scrolled back to) doesn't
  // play it again. What "Show earlier messages" brings, above the first row known, was there all along and just is.
  const known = useRef<Set<string> | null>(null);
  if (known.current === null && !view.resetting && rows.length > 0) known.current = new Set(rows.map((r) => r.key));
  const position = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);
  const firstKnown = useMemo(() => (known.current ? rows.findIndex((r) => known.current!.has(r.key)) : -1), [rows]);
  const arrives = (key: string) => {
    const k = known.current;
    if (k === null || k.has(key)) return false;
    k.add(key);
    return !(firstKnown > 0 && (position.get(key) ?? 0) < firstKnown);
  };

  // Your last message can be edited and sent again; what Claude's last message asks, if it is a yes or no, can be answered at once.
  // (Looked for from the end, without copying the rows: this runs with every word streamed.)
  const lastUserText = rows.findLast((r) => r.kind === "user");
  const lastUser = lastUserText?.key;
  const lastWords = rows.findLast((r) => r.kind !== "turn" && r.kind !== "steps" && r.kind !== "hook" && r.kind !== "day");
  // A turn that failed can be tried again: its message is sent once more (only the last turn, and only its words).
  const lastTurn = rows.findLast((r) => r.kind === "turn" || r.kind === "user");
  // The chat's last reply (no message of yours after it): the one that has Copy and More under it.
  const lastReply = useMemo(() => {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].kind === "user") return null;
      if (rows[i].kind === "assistant") return rows[i].key;
    }
    return null;
  }, [rows]);
  // The turn Cruise asks about: the last one Claude finished (a message you just sent is no turn yet).
  const turnKey = lastTurn?.kind === "turn" ? lastTurn.key : "";
  // Not when it was the post-hook that failed (that marks the whole turn failed): the task itself is done, and sending its message
  // again would do it all over.
  const hookFailed = lastTurn?.kind === "turn" && rows.slice(rows.indexOf(lastUserText as Row) + 1, rows.indexOf(lastTurn)).some((r) => r.kind === "hook");
  // Offered after a failure, and after a stop the person made: either way they may want the same asked again.
  const retry = lastTurn?.kind === "turn" && (lastTurn.item.isError || lastTurn.item.stopped) && !hookFailed && lastUserText?.kind === "user" && lastUserText.item.text ? () => void sync.send(slot, (lastUserText as Extract<Row, { kind: "user" }>).item.text) : undefined;
  // A file link goes to the Changes pane when there is one that can show it, else to a sheet over the chat.
  const pane = useRef(changesPane);
  pane.current = changesPane;
  // The files the chat edited: one of them, named or listed, is the chat's own change (an edit not yet committed is in no review).
  const edited = useRef<Set<string>>(new Set());
  edited.current = useMemo(() => new Set(rows.flatMap((r) => ("files" in r && Array.isArray(r.files) ? (r.files as string[]) : []))), [rows]);
  // Any other file named in the words is read as the review reads it, when the chat reviews a pull request or a branch (the
  // Mac gives the chat's own change when it reviews nothing, or the review left the file alone): a stacked branch's file is
  // then compared with the review's base, not with the branch below it, where it has no change.
  const openFile = useCallback((path: string) => void (pane.current?.onFile?.(path) || (edited.current.has(path) ? setFiles([path]) : setReviewed(path))), []);
  // The files a step or a turn edited: the chat's own change to them.
  const openFiles = useCallback((paths: string[]) => void ((paths.length === 1 && pane.current?.onFile?.(paths[0])) || setFiles(paths)), []);
  const open = chat?.status === "needs_you";
  const replies = lastWords && (lastWords.kind === "assistant" || lastWords.kind === "summary") && !working && !open && !asleep && repliedTo !== lastWords.key ? quickReplies(lastWords.item.text) : [];
  // Cruise is a tool in the message box's tray; its card shows over the box only while it is on.
  const cruiseOffered = canCruise && !asleep && !stepsChat;
  // The photos this phone sent, kept on it: a message the Mac gives back says only how many there were.
  const [kept, setKept] = useState<SentEntry[]>([]);
  // (Only a chat that has some changes anything: no needless second drawing.)
  useEffect(() => void loadSent().then((list) => list.length > 0 && setKept(list)), []);
  const sentPhotos = useMemo(() => {
    if (kept.length === 0) return new Map<string, string[]>();
    const asked = rows.flatMap((r) => (r.kind === "user" && !!r.item.images && !r.item.thumbs?.length ? [{ id: r.item.id, text: r.item.text }] : []));
    return asked.length > 0 ? photosFor(kept, slot, asked) : new Map<string, string[]>();
  }, [kept, rows, slot]);
  const send = (text: string) => {
    if (lastWords) setRepliedTo(lastWords.key);
    void sync.send(slot, text);
  };
  // Cruise: drafts the next step when the chat goes idle, shown over the box (see useCruise); it never sends by itself.
  const cruise = useCruise({ slot, available: canCruise, status: chat?.status, turnKey, disabled: stepsChat, sync, send });
  // The chat bar's tools, beside Search. Compact and Clear are Claude's own commands, as the Mac's context meter sends them (not in
  // Step by step, whose pages they would cut across, not during a turn, which the Mac waits for too, and not while the chat sleeps);
  // Clear asks first, as the Mac does. To-dos opens this project's list, in the chat's sheet beside Changes and Artifacts.
  const commandHint = (what: string) => (asleep ? "Wake the chat first" : working ? "Once the agent has finished its turn" : what);
  const barTools: BarTool[] = [
    ...(stepsChat || (canConversation ? !configuration : !!chat?.provider)
      ? []
      : [
          { label: "Compact", icon: "compact" as const, hint: commandHint("Summarises the chat so far to free up context"), disabled: !online || working || asleep || configuration?.capabilities.supports_compact === false, onPress: () => void sync.conversationAction(slot, "compact").catch(fail) },
          {
            label: "Clear",
            icon: "clear" as const,
            hint: commandHint("Starts the conversation afresh"),
            disabled: !online || working || asleep || configuration?.capabilities.supports_clear === false,
            onPress: () =>
              Alert.alert("Clear this conversation?", "The agent forgets this conversation. The files it changed stay as they are.", [
                { text: "Keep it", style: "cancel" },
                { text: "Clear", style: "destructive", onPress: () => void sync.conversationAction(slot, "clear").catch(fail) },
              ]),
          },
        ]),
    ...(canTodos
      ? [
          {
            label: "To-dos",
            icon: "todos" as const,
            hint: "This project's to-do list",
            onPress: () => {
              if (onTodos) return onTodos();
              setPanel("todos");
              setChangesOpen(true);
            },
          },
        ]
      : []),
    ...(cruiseOffered
      ? [
          {
            label: cruise.on ? "Cruise on" : "Cruise",
            icon: "cruise" as const,
            hint: cruise.on ? "Stops suggesting the next step" : "Suggests the next step each time the chat is idle",
            onPress: cruise.toggle,
          },
        ]
      : []),
    ...(canRename && chat?.workflow !== "team"
      ? [
          {
            label: "Rename",
            icon: "rename" as const,
            hint: "Names this chat, here and on the Mac",
            disabled: !online,
            onPress: () =>
              Alert.prompt("Rename this chat", undefined, [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Rename",
                  onPress: (name?: string) => {
                    const title = name?.trim();
                    if (title) sync.rename(slot, title).catch(fail);
                  },
                },
              ], "plain-text", chat?.title?.trim() ?? ""),
          },
        ]
      : []),
  ];
  // How far scrolled from the latest, and what came since: a button takes you back, with how many new rows.
  // Away is where the list stops following the end (FOLLOW_END of the view from it): the button shows from the moment new words
  // would no longer bring the chat along, never a stretch later.
  const onScroll = (e: Parameters<typeof distanceFromEnd>[0]) => {
    const far = distanceFromEnd(e) > e.nativeEvent.layoutMeasurement.height * FOLLOW_END;
    keep.remember(!far);
    setAway((a) => (far ? (a ?? { since: rows.length, said: saidOf(rows) }) : null));
  };
  const grew = !!away && rows.length === away.since && saidOf(rows) > away.said;
  const unseen = away ? Math.max(0, rows.length - away.since) + (grew ? 1 : 0) : 0;
  // A long chat comes in several pages as it opens, each landing at the end, and the list follows the end while the reader is
  // near it: one who started scrolling up was pulled back down with every page. Once they have moved, it is left where they took
  // it until the chat has come whole (then the end is followed again as before).
  const [movedWhileLoading, setMovedWhileLoading] = useState(false);
  const resetting = view.resetting;
  useEffect(() => {
    if (!resetting) setMovedWhileLoading(false);
  }, [resetting]);
  const followEnd = !(resetting && movedWhileLoading);
  // (0, not none: with none the list stops looking, and a pull it had already decided on, from before the finger moved, still came.)
  // A chat shorter than the screen starts at the top, as the board has it; a longer one opens on its latest (drawn from its end).
  // Until it is measured it is taken as long, so a long chat never opens at its top.
  const [listHeight, setListHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  // What is under the last row (its footer and the room kept for the box) isn't counted: drawn from the end, a short chat's
  // content is the screen's height plus that room.
  const [endRoom, setEndRoom] = useState(0);
  const short = listHeight > 0 && contentHeight > 0 && contentHeight - endRoom <= listHeight + 1;
  const keepPosition = useMemo(() => ({ autoscrollToBottomThreshold: followEnd ? FOLLOW_END : 0, startRenderingFromBottom: !short }), [followEnd, short]);

  // A row's handlers stay the same function from one drawing of the chat to the next (each calls the latest of what it does), so
  // the rows, which are memoised, aren't all drawn again with every word streamed.
  const handlers = useRef(new Map<string, () => void>());
  const stable = useRef(new Map<string, () => void>());
  const steady = (key: string, fn: () => void) => {
    handlers.current.set(key, fn);
    let s = stable.current.get(key);
    if (!s) {
      s = () => handlers.current.get(key)?.();
      stable.current.set(key, s);
    }
    return s;
  };
  const readAloud = (text: string) => {
    if (reading) {
      platformSpeech.stop();
      setReading(false);
      return;
    }
    setReading(true);
    platformSpeech.read(text).then(
      () => setReading(false),
      (e: Error) => {
        setReading(false);
        fail(e);
      },
    );
  };
  /** What iOS's pop-up menu offers for a message held down (the same things as the sheet the "More" button opens). */
  // A summary's pull request chip: the chat's sheet, on Pull requests.
  const openPulls = () => {
    setPanel("pulls");
    setChangesOpen(true);
  };
  const menuFor = (m: { text: string; own: boolean; last: boolean; at?: number | null }): MenuItem[] => [
    { label: "Copy", symbol: "doc.on.doc", onPress: () => void Promise.resolve(ExpoClipboard.setStringAsync(m.text)).then(() => buzz("success"), () => {}) },
    { label: "Quote in a reply", symbol: "arrowshape.turn.up.left", onPress: () => setSeed({ id: Date.now(), text: quote(m.text), mode: "append" }) },
    { label: "Select text", symbol: "text.cursor", onPress: () => setActions({ ...m, select: true }) },
    { label: "Share", symbol: "square.and.arrow.up", onPress: () => void Share.share({ message: m.text }).catch(() => {}) },
    { label: reading ? "Stop reading" : "Read aloud", symbol: reading ? "stop.circle" : "speaker.wave.2", onPress: () => readAloud(m.text) },
    ...(m.own && m.last ? [{ label: "Edit and send again", symbol: "pencil" as const, onPress: () => setSeed({ id: Date.now(), text: m.text, mode: "replace" }) }] : []),
  ];
  /** The pop-up menu for a message, on iOS only (elsewhere the sheet). */
  // Words picked in a reply and quoted from the selection's menu go into the message box, as Quote in a reply does with a whole one.
  const quoteWords = useCallback((words: string) => setSeed({ id: Date.now(), text: quote(words), mode: "append" }), []);
  const mine = (text: string, own: boolean, last: boolean, at?: number | null) => (nativeMenu() ? menuFor({ text, own, last, at }) : undefined);
  const renderRow = ({ item: row }: { item: Row }) => {
    // What is searched for, given only to the messages that say it: the rest are not drawn again as it is typed.
    const term = marks.all.has(row.key) ? find?.query : undefined;
    const body = (() => {
      switch (row.kind) {
        case "user":
          return <UserRow menu={mine(row.item.text, true, row.key === lastUser, row.item.at)} item={row.item} showTime={row.showTime} queued={queued.has(row.item.id)} mark={term} onActions={steady(`${row.key}:actions`, () => setActions({ text: row.item.text, own: true, last: row.key === lastUser, at: row.item.at }))} saved={sentPhotos.get(row.item.id)} onRetry={online && !row.item.thumbs?.length && !row.item.stale ? steady(`${row.key}:retry`, () => void sync.retry(slot, row.item.id)) : undefined} />;
        case "assistant":
          return <AssistantRow menu={mine(row.item.text, false, false)} item={row.item} mark={term} files={row.files} onFile={openFile} last={!working && row.key === lastReply} onQuote={quoteWords} onActions={steady(`${row.key}:actions`, () => setActions({ text: row.item.text, own: false, last: false }))} />;
        case "summary":
          return <SummaryRow menu={mine(row.item.text, false, false)} row={row} onPull={panelCan("pulls") ? openPulls : undefined} onResult={openTurn} onQuote={quoteWords} onFiles={openFiles} onFile={openFile} mark={term} onActions={steady(`${row.key}:actions`, () => setActions({ text: row.item.text, own: false, last: false }))} />;
        case "page": {
          // On a page of its own, a Review's Frame with Units or Risks is drawn as its totals, risks and route, as the Mac's is
          // (only in a chat that is a Review: another flavour's Frame may have a Risks section too, and reads as written).
          const frame = paged && route && row.page.kind === "frame" ? parseReviewFrame(row.page.body) : null;
          if (frame) return <ReviewFramePage kicker={row.page.kicker} title={row.page.title} frame={frame} onUnit={openUnit} onFile={openFile} />;
          // A Review file page is laid out as the Mac's: its file a link to its change, and its findings.
          const file = paged ? reviewOf(row) : null;
          if (file) {
            const open = row === newest && !answered.has(row.item.id) && !working;
            return <ReviewFilePage kicker={row.page.kicker} file={file} verdicts={verdictsOn(row, file, open)} onVerdict={open ? (i, v) => pickVerdict(row.item.id, i, v) : undefined} onOpen={setReviewed} load={canReviewDiff ? loadReviewed : undefined} />;
          }
          return <PageRow row={row} answered={answered.has(row.item.id)} mark={term} paged={paged} onFile={openFile} onAction={(a) => reply(row.item.id, a)} />;
        }
        case "steps":
          return <StepsRow rowKey={row.key} chips={row.chips} entries={row.entries} onActivity={steady(`${row.key}:activity`, () => setActivity(row.key))} notes={row.notes} files={row.files} onFile={openFile} mark={term} took={row.took} onFiles={openFiles} onOutput={canOutput ? setOutput : undefined} />;
        case "prompt":
          // What waits where the message box is: here, only a line pointing down to it.
          if (docked && row.item.id === docked.id) {
            const asking = row.item.toolName === "AskUserQuestion";
            const n = asking ? questionsOf(row.item.input).length : 0;
            return (
              <View testID={asking ? "question-pointer" : "approval-pointer"} style={{ paddingHorizontal: space.lg, paddingTop: 12 }}>
                <Txt variant="small" tone="ink2">
                  {asking ? `Claude is asking ${n > 1 ? `${n} questions` : "a question"} below ↓` : "Claude needs your OK below ↓"}
                </Txt>
              </View>
            );
          }
          return (
            // Its own card for each prompt: a list cell reused for another one doesn't carry over whether it was open, and so
            // play the closing settle on a card decided long ago.
            <PromptRow
              key={row.item.id}
              item={row.item}
              me={me}
              onReview={() => onReview(row.item.id)}
              onSwiping={setSwiping}
              onAllow={() =>
                sync.answer(slot, row.item.id, true).catch((e) => {
                  fail(e);
                  throw e;
                })
              }
              onDeny={() =>
                sync.answer(slot, row.item.id, false).catch((e) => {
                  fail(e);
                  throw e;
                })
              }
            />
          );
        case "desktop":
          return <DesktopRow item={row.item} />;
        case "turn":
          return <TurnRow item={row.item} onRetry={row === lastTurn && online ? retry : undefined} />;
        case "day":
          return <DayRow label={row.label} />;
        case "compact":
          return <CompactRow item={row.item} />;
        case "hook":
          return <HookRow row={row} onFiles={openFiles} onOutput={canOutput ? setOutput : undefined} />;
        case "shell":
          return (
            <View style={{ paddingHorizontal: space.lg, paddingTop: 10 }}>
              <ShellCard key={row.item.id} item={row.item} onTell={() => setSeed({ id: Date.now(), text: tellClaude(row.item.command, row.item.output, row.item.status, row.item.code), mode: "append" })} onInput={(text) => sync.shellInput(slot, row.item.id, text).catch(fail)} onStop={() => sync.shellStop(slot, row.item.id).catch(fail)} />
            </View>
          );
      }
    })();
    // While searching, the match being looked at has an outline in the accent, and the other matches a faint one.
    const mark = marks.here === row.key ? "here" : marks.all.has(row.key) ? "other" : null;
    return (
      <FadeSlideIn id={row.key} animate={arrives(row.key)} from={row.kind === "user" ? 18 : 12} ms={row.kind === "user" ? 280 : 240}>
        {body}
        {mark && <View testID={`match-${mark}`} pointerEvents="none" style={[StyleSheet.absoluteFill, { marginHorizontal: 6, borderRadius: radius.inner, borderWidth: mark === "here" ? 2 : 1, borderColor: mark === "here" ? colors.cobalt : `${colors.cobalt}55` }]} />}
      </FadeSlideIn>
    );
  };

  // The pieces of the screen. On iOS 26 the list runs under the header and the message box, which are glass; elsewhere they sit above and below it as before.
  const head = (
    <>
      {/* Centred where the tabs' bars are (their gap under the clock, and half the difference between their 48 and these 44-point
          circles), so a chat pushed over a tab doesn't shift its bar on the way. */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingTop: insets.top + TOP_BAR_GAP + (TOP_BAR_HEIGHT - control) / 2, paddingHorizontal: gutter, paddingBottom: 10 }}>
        {lead === "back" && <BackButton onPress={onBack} hitSlop={HEADER_SLOP} />}
        {lead === "sidebar" && (
          // It pops in when the chats are unpinned and go away (not when the chat opens with them away: then it was just there).
          // While they are slid in it stays where it is, under them, so they cover and uncover it as they move.
          <PopIn glass animate={sidebarLeadLate}>
            <PressScale accessibilityRole="button" accessibilityLabel="Show chats" accessibilityElementsHidden={leadHidden} importantForAccessibility={leadHidden ? "no-hide-descendants" : "auto"} disabled={leadHidden} onPress={onSidebar} hitSlop={HEADER_SLOP} haptic="select" scaleTo={0.88}>
              <Glass style={{ width: control, height: control, borderRadius: control / 2, alignItems: "center", justifyContent: "center" }}>
                <SidebarIcon />
              </Glass>
            </PressScale>
          </PopIn>
        )}
        {/* The title bar opens the chat's settings (what it runs on, and its models) when the Mac can say what those are. */}
        <ChatSettings
          slot={slot}
          chat={chat}
          providerUsage={chatUsage(chat?.provider, plan, providerUsage)}
          context={view.context}
          pages={
            stepsChat
              ? {
                  on: !asList,
                  onChange: (on) => {
                    setAsList(!on);
                    setPicked(null);
                  },
                }
              : undefined
          }
          onProblem={setProblem}
          onClosed={onBack}
        >
          {(line) => (
            // A capsule of glass like the buttons beside it (a solid card with its shadow where there is no glass). While the chat
            // works, or runs something in the background, its edge glows in the project's colour (the accent with no project).
            <View style={{ flex: 1 }}>
              {/* At the phone's larger text sizes it grows to hold its words (to 1.8 times, no further) rather than clip them. */}
              {/* As Saffron & Ink draws it: the title small and centred, and under it one line of where it is and what it is
                  doing, in cyan while it works. */}
              <Glass style={{ flex: 1, minHeight: control, borderRadius: control / 2, paddingHorizontal: 10, paddingVertical: 2, alignItems: "center", justifyContent: "center" }}>
                <Txt variant="body" numberOfLines={1} maxFontSizeMultiplier={BAR_TEXT_SCALE} accessibilityRole="header" style={{ fontSize: 15, lineHeight: 18, fontWeight: "600", letterSpacing: 0, textAlign: "center" }}>
                  {chat?.title?.trim() || "Chat"}
                </Txt>
                {(() => {
                  const tasks = asleep ? [] : view.background;
                  // Done once it has finished (a chat that waits for you says so in Needs you).
                  const finished = chat?.status === "idle" && view.items.some((it) => it.kind === "turn");
                  // Something waits on you (an approval, a question): "needs you" in saffron, as the Question board has it.
                  const needs = !asleep && view.items.some((it) => it.kind === "prompt" && it.state === "open");
                  const state = asleep ? "asleep" : needs ? "needs you" : working ? "working" : finished ? "done" : null;
                  const words = [chat?.project || null, state, line].filter(Boolean).join(" · ");
                  if (!words && !tasks.length) return null;
                  // Grey, as the Mac's title bar says it; only a chat that needs you is coloured.
                  const tint = needs ? colors.hi : asleep ? colors.ink3 : colors.ink2;
                  const said = [chat?.project || null, needs ? "needs you" : working ? "working" : finished ? "done" : null, tasks.length ? `${tasks.length} running in the background: ${tasks.join(", ")}` : null, asleep ? "asleep" : null, line].filter(Boolean).join(", ");
                  return (
                    <View accessible accessibilityLabel={said} style={{ flexDirection: "row", alignItems: "center", gap: 5, maxWidth: "100%" }}>
                      <BackgroundDot tasks={tasks} />
                      {!!words && (
                        <Txt variant="tiny" numberOfLines={1} maxFontSizeMultiplier={BAR_TEXT_SCALE} style={{ flexShrink: 1, fontSize: 11, lineHeight: 13, fontWeight: "600", color: tint }}>
                          {words}
                        </Txt>
                      )}
                    </View>
                  );
                })()}
              </Glass>
            </View>
          )}
        </ChatSettings>
        <PressScale accessibilityRole="button" accessibilityLabel="Changes" accessibilityState={changesPane ? { expanded: changesPane.shown } : undefined} accessibilityHint={changed.length ? `${changed.length} ${changed.length === 1 ? "file" : "files"} changed` : "Nothing changed yet"} onPress={changesPane ? changesPane.onToggle : () => setChangesOpen(true)} haptic="select" hitSlop={HEADER_SLOP} scaleTo={0.88}>
          <Glass style={{ width: control, height: control, borderRadius: control / 2, alignItems: "center", justifyContent: "center" }}>
            <MoreDots color={colors.ink} />
          </Glass>
        </PressScale>
      </View>
      {paged && <StepNav pages={pages} index={pageAt} onIndex={toPage} fresh={freshPage} />}
      {route && <ReviewRoute stops={route} at={pageAt} onGo={toPage} />}

      {banner && (
        <View accessibilityRole="alert" style={[{ marginHorizontal: gutter, marginBottom: 6, backgroundColor: colors.card, borderRadius: 10, padding: 10, flexDirection: "row", alignItems: "center", gap: 8 }, depth(colors.isDark)]}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.go }} />
          <Txt variant="small" tone="ink2">
            Caught up on {view.caughtUp} {view.caughtUp === 1 ? "event" : "events"} from while you were away
          </Txt>
        </View>
      )}
      {problem && (
        <Pressable accessibilityRole="alert" accessibilityHint="Dismisses this" onPress={() => setProblem(null)} style={{ marginHorizontal: gutter, marginBottom: 6, backgroundColor: `${colors.stop}1a`, borderRadius: radius.inner, padding: 10 }}>
          <Txt variant="small" tone="stop">
            {problem}
          </Txt>
        </Pressable>
      )}
      {/* What was shown stays, but it isn't the chat as it is now: said, with a way to ask again, never passed off as up to date. */}
      {view.loaded && !!view.loadError && online && (
        <View testID="stale-chat" accessibilityRole="alert" style={{ marginHorizontal: gutter, marginBottom: 6, backgroundColor: colors.card, borderRadius: radius.inner, padding: 10, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Txt variant="small" tone="ink2" style={{ flex: 1 }}>
            This may be out of date: {view.loadError}
          </Txt>
          <Button label="Try again" kind="ghost" onPress={() => sync.retryLoad(slot)} />
        </View>
      )}
    </>
  );
  const foot = (
    <>
      {/* A command typed in the terminal, shown back to be run by a swipe: here in the chat, where the swipe takes a drag. */}
      {confirming && (
        <RunCommandCard
          command={confirming.command}
          project={chat?.project ?? null}
          onSwiping={setSwiping}
          onRun={() => {
            startCommand();
            // The card says "Running" for a moment, then goes; the command's own card in the chat takes over.
            setTimeout(() => setConfirming(null), 450);
          }}
          onCancel={() => {
            // Not run, and the box keeps what was typed.
            confirming.resolve(false);
            setConfirming(null);
          }}
        />
      )}
      {cruiseOffered && cruise.on && (
        <CruiseBar
          resting={!working && !open}
          asking={cruise.asking}
          draft={cruise.draft}
          error={cruise.error}
          onAsk={cruise.nextStep}
          onDo={cruise.doIt}
          onAnother={cruise.another}
          onStop={cruise.stop}
        />
      )}
      {asleep ? (
        // Like the message box: on iOS 26 the chat runs under it, and the notice and its button are on the box's glass, with
        // nothing laid behind them.
        <View style={{ paddingHorizontal: space.lg, paddingTop: 8, paddingBottom: barRoom(insets.bottom), backgroundColor: glass ? "transparent" : colors.paper }}>
          <Glass lift={0.12} fill={COMPOSER_FILL} style={{ borderRadius: 22, padding: 10, gap: 6 }}>
          <Txt variant="small" tone="ink2" style={{ marginHorizontal: 6 }}>
            This chat is asleep to save memory. It picks up where it left off.
          </Txt>
          {/* The chat can still be searched while it sleeps: the same circle, beside the one button there is. */}
          <SearchBar search={barSearch} tools={barTools} capsule={{ flexDirection: "row", alignItems: "center", borderRadius: 26, padding: 6 }}>
            <View style={{ flex: 1 }}>
              <Button
                label={waking ? "Waking…" : "Wake this chat"}
                disabled={!online || waking}
                onPress={() => {
                  setWaking(true);
                  sync.wake(slot).catch((e) => {
                    setWaking(false);
                    fail(e);
                  });
                }}
              />
            </View>
          </SearchBar>
          </Glass>
        </View>
      ) : (
        // The message box, or what docks in its place: an answered dock holds a beat, then eases away, and the box rises back.
        <DockSwap
          dock={
            docked && {
              key: docked.id,
              node:
                docked.toolName === "AskUserQuestion" ? (
                  <QuestionDock item={docked} onAnswer={(allow, answers) => sync.answer(slot, docked.id, allow, answers, null).catch((e) => {
                      fail(e);
                      throw e;
                    })} />
                ) : (
                  <ApprovalDock item={docked} onDetails={() => onReview(docked.id)} onAnswer={(allow, note) => sync.answer(slot, docked.id, allow, null, note).catch((e) => {
                      fail(e);
                      throw e;
                    })} />
                ),
            }
          }
        >
        {/* Out of reach of the Mac, words can still be written: they wait, and go once it's back (photos and commands need it now:
            a command still goes to Run, which says it couldn't). */}
        <Composer todos={view.todos} draftKey={slot} draftFrom={startedAs} placeholder={online ? undefined : "Sends when your Mac is back"} canAttach={canImages && online} files={online ? codeFiles : undefined} onSend={(text, images) => {
            // What you send is what you follow, even from far up the chat.
            setAway(null);
            list.current?.scrollToEnd({ animated: true });
            // A command (it may hold a secret) is never kept on the phone to go later: it says it didn't go, as before.
            if (images?.length) void rememberSent(slot, text, images).then(setKept);
            if (online || images?.length || isTerminal(text)) void sync.send(slot, text, images);
            else sync.hold(slot, text);
          }} onRun={canShell ? runCommand : undefined} seed={seed} commands={view.commands} search={barSearch} tools={barTools} working={working} onStop={() => sync.interrupt(slot).catch(fail)} />
        </DockSwap>
      )}
    </>
  );
  // The keyboard. The list keeps its size, and what is in it rises with the keyboard, frame by frame, by as much as the bar does
  // (the keyboard's height less the room the bar already has under it): once, with the keyboard. It used to get shorter as the
  // keyboard came, which held the messages at the top where they were, with the last ones behind the keyboard, and then scrolled
  // them up after it (seen on the simulator: two moves, the first leaving the end hidden).
  const lift = barRoom(insets.bottom) - KEYBOARD_GAP;
  const scrollComponent = useMemo(
    () => forwardRef<never, ScrollViewProps>((props, ref) => <KeyboardChatScrollView ref={ref} {...props} offset={lift} keyboardLiftBehavior="always" />),
    [lift],
  );
  const listEl = (
      <FlashList
        renderScrollComponent={scrollComponent}
        testID="chat-list"
        // A tap on the status bar would jump to the oldest message loaded, which in a chat is never where the reader wants to be,
        // and on a tablet the header's buttons are right under it.
        scrollsToTop={false}
        contentContainerStyle={{ paddingHorizontal: side, ...(glass ? { paddingTop: Math.max(0, top - UNDER_HEAD), paddingBottom: bottom + (replyHeight ? replyHeight + 10 : 0) } : replyHeight ? { paddingBottom: replyHeight + 10 } : {}) }}
        ref={list}
        onScroll={onScroll}
        scrollEventThrottle={64}
        data={rows}
        extraData={marks}
        renderItem={renderRow}
        keyExtractor={(r) => r.key}
        scrollEnabled={!swiping}
        // With the keyboard up, a touch reaches what it lands on (a card's swipe to allow, a button) instead of only putting the keyboard away.
        keyboardShouldPersistTaps="handled"
        // Scrolling the chat puts the keyboard away (a tap does too: see tapAway).
        keyboardDismissMode="on-drag"
        // An answer that becomes the turn's summary when the turn ends keeps its cell (another type would swap the cell and play its
        // entrance again: a blink as the turn ended).
        getItemType={(r) => (r.kind === "page" ? `page-${r.live}` : r.kind === "summary" ? "assistant" : r.kind)}
        onScrollBeginDrag={resetting ? () => setMovedWhileLoading(true) : undefined}
        maintainVisibleContentPosition={keepPosition}
        ListHeaderComponent={
          loadingEarlier ? (
            <ChatSkeleton label="Loading earlier messages" />
          ) : view.hidden > 0 ? (
            <View style={{ padding: space.lg, alignItems: "center" }}>
              <Button
                label={`Show earlier messages (${view.hidden} ${view.hidden === 1 ? "turn" : "turns"})`}
                kind="ghost"
                onPress={() => {
                  setLoadingEarlier(true);
                  sync.loadEarlier(slot).catch(fail).finally(() => setLoadingEarlier(false));
                }}
              />
            </View>
          ) : null
        }
        onLayout={(e) => setListHeight(e.nativeEvent.layout.height)}
        onContentSizeChange={(_w, h) => setContentHeight(h)}
        ListFooterComponent={
          <View onLayout={(e) => setEndRoom(e.nativeEvent.layout.height + (glass ? bottom + (replyHeight ? replyHeight + 10 : 0) : replyHeight ? replyHeight + 10 : 0))}>
            {working ? <WorkingFooter activity={activityOf(view.items, view.thinking)} since={since} /> : <View style={{ height: 8 }} />}
          </View>
        }
        ListEmptyComponent={
          // Never a bare "nothing": it is loading (the shape of a chat, breathing), it failed (and says why, with a way to try again), or it is truly empty.
          view.loadError && !view.loaded && online ? (
            <View accessibilityRole="alert" style={{ padding: space.xl, gap: 10, alignItems: "flex-start" }}>
              <Txt variant="heading">Couldn't load this chat</Txt>
              <Txt variant="small" tone="ink2">
                {view.loadError}
              </Txt>
              <Button label="Try again" kind="ghost" onPress={() => sync.retryLoad(slot)} />
            </View>
          ) : !view.loaded || holding || !online ? (
            // The shape of a chat in grey, breathing (the banner above already says when the Mac can't be reached).
            <ChatSkeleton label={online ? "Loading this chat" : "Waiting for your Mac"} />
          ) : (
            <Txt variant="body" tone="ink2" style={{ padding: space.xl }}>
              {asleep ? "Nothing to show yet. Wake this chat to pick up where it left off." : "Nothing in this chat yet."}
            </Txt>
          )
        }
      />
  );
  // The newest page's buttons float above the message box while it is on screen, and stay while the step is talked about (until
  // one is pressed, or Claude is at work). On an older page there are none: they would answer a page not on screen.
  const heading = paged && pageAt === pages.length - 1 ? newest : undefined;
  // A Review file page's Next carries its verdicts, as the Mac's does ("Next. Agreed: line 42."; a plain "Next" with none).
  const nextOf = (h: Extract<Row, { kind: "page" }>, a: PageAction): PageAction => {
    const file = a.reply === "Next" ? reviewOf(h) : null;
    if (!file) return a;
    const message = verdictMessage(file.findings, verdicts[h.item.id]);
    return { ...a, reply: message === "Next." ? "Next" : message };
  };
  const pageBar = heading && !working && !answered.has(heading.item.id) && heading.page.actions.length > 0 ? <PageActionsFloat actions={heading.page.actions} lift={glass ? bottom : 0} onHeight={setFloatHeight} onAction={(a) => reply(heading.item.id, nextOf(heading, a))} /> : null;
  const body = paged ? <StepPager pages={pages} index={pageAt} onIndex={toPage} renderRow={renderRow} padTop={glass ? top : 0} padBottom={glass ? bottom : 0} endRoom={pageBar ? floatHeight + 10 : replyHeight ? replyHeight + 10 : 0} places={places} lift={lift} held={swiping} footer={working ? <WorkingFooter activity={activityOf(view.items, view.thinking)} since={since} /> : null} /> : listEl;
  // A tap on the chat (a message too) puts the keyboard away.
  const tapAway = useTapAway();
  // What floats over the list rides the keyboard with the bar.
  const riding = (el: React.ReactNode) =>
    el ? (
      <KeyboardStickyView offset={{ closed: 0, opened: lift }} style={StyleSheet.absoluteFill} pointerEvents="box-none">
        {el}
      </KeyboardStickyView>
    ) : null;
  // What the last message asks for, as buttons floating over the end of the chat, as a page's are (and not with them: a page's own
  // buttons are its answers). Not while the chat is scrolled away from its end, where they would answer what isn't in view.
  // (Hidden, not taken away, while scrolled away: going would give back its room, which moved the end and brought them back.)
  // The replies float over the chat's end.
  const replyBar = replies.length > 0 && !pageBar ? <QuickReplies replies={replies} onSend={send} lift={glass ? bottom : 0} onHeight={setReplyHeight} hidden={!!away} /> : null;
  const jump = away && !paged && <JumpToBottom unseen={unseen} lift={glass ? bottom : 0} onPress={() => list.current?.scrollToEnd({ animated: true })} />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.paper }}>
      {glass ? (
        <View style={{ flex: 1 }}>
          <View style={StyleSheet.absoluteFill} onLayout={(e) => {
            keep.widthChanged(e.nativeEvent.layout.width);
            setWidth(e.nativeEvent.layout.width);
          }} {...tapAway}>
            {body}
          </View>
          {riding(jump)}
          {riding(pageBar)}
          {riding(replyBar)}
          {/* The back button, the title and the rest float over the chat as glass. The page's colour fades out behind them (strong at
              the top, where the clock is, to nothing below) so the words under them never run into them. */}
          <View style={{ position: "absolute", top: 0, left: 0, right: 0 }} onLayout={(e) => setTop(e.nativeEvent.layout.height)}>
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              {HEADER_FADE.map((a) => (
                <View key={a} style={{ flex: 1, backgroundColor: `${colors.paper}${Math.round(a * 255).toString(16).padStart(2, "0")}` }} />
              ))}
            </View>
            {head}
            <View style={{ height: 18 }} />
          </View>
          <View style={{ position: "absolute", bottom: 0, left: 0, right: 0 }} onLayout={(e) => setBottom(e.nativeEvent.layout.height)}>
            <KeyboardStickyView offset={{ closed: 0, opened: lift }}>{foot}</KeyboardStickyView>
          </View>
        </View>
      ) : (
        <>
          {head}
          <View style={{ flex: 1 }} onLayout={(e) => {
            keep.widthChanged(e.nativeEvent.layout.width);
            setWidth(e.nativeEvent.layout.width);
          }} {...tapAway}>
            {body}
            {riding(jump)}
            {riding(pageBar)}
            {riding(replyBar)}
          </View>
          <KeyboardStickyView offset={{ closed: 0, opened: lift }}>{foot}</KeyboardStickyView>
        </>
      )}
      {actions && (
        <MessageActionsSheet
          text={actions.text}
          startSelecting={!!actions.select}
          onQuote={() => setSeed({ id: Date.now(), text: quote(actions.text), mode: "append" })}
          onEdit={actions.own && actions.last ? () => setSeed({ id: Date.now(), text: actions.text, mode: "replace" }) : undefined}
          reading={reading}
          sentAt={actions.at ?? null}
          onReadAloud={() => readAloud(actions.text)}
          onClose={() => setActions(null)}
        />
      )}
      <PageSheet visible={changesOpen} onClose={() => setChangesOpen(false)}>
        {panel === "artifacts" && canArtifacts ? (
          <ArtifactsPane slot={slot} inSheet hideLabel="Close" head={<SheetHead over={chat?.title || "This chat"} menu={<PanelMenu value="artifacts" artifacts todos={canTodos} onPick={setPanel} />} onClose={() => setChangesOpen(false)} />} onHide={() => setChangesOpen(false)} />
        ) : panel === "todos" && canTodos ? (
          <TodosPane projectName={chat?.project ?? null} inSheet hideLabel="Close" head={<SheetHead over={chat?.title || "This chat"} menu={<PanelMenu value="todos" artifacts={canArtifacts} todos onPick={setPanel} />} onClose={() => setChangesOpen(false)} />} onHide={() => setChangesOpen(false)} />
        ) : panel === "pulls" && panelCan("pulls") ? (
          <PullsPane slot={slot} inSheet hideLabel="Close" head={<SheetHead over={chat?.title || "This chat"} menu={<PanelMenu value="pulls" artifacts={canArtifacts} todos={canTodos} onPick={setPanel} />} onClose={() => setChangesOpen(false)} />} onHide={() => setChangesOpen(false)} />
        ) : panel === "dashboards" && panelCan("dashboards") ? (
          <DashboardsPane slot={slot} inSheet hideLabel="Close" head={<SheetHead over={chat?.title || "This chat"} menu={<PanelMenu value="dashboards" artifacts={canArtifacts} todos={canTodos} onPick={setPanel} />} onClose={() => setChangesOpen(false)} />} onHide={() => setChangesOpen(false)} />
        ) : (
          <ChangesPane slot={slot} inSheet hideLabel="Close" head={<SheetHead over={chat?.title || "This chat"} menu={<PanelMenu value="changes" artifacts={canArtifacts} todos={canTodos} onPick={setPanel} />} onClose={() => setChangesOpen(false)} />} onHide={() => setChangesOpen(false)} />
        )}
      </PageSheet>
      {(() => {
        const run = activity === null ? undefined : rows.find((r) => r.key === activity);
        return run?.kind === "steps" ? <ActivitySheet entries={run.entries} took={run.took} mark={find?.query} files={run.files} onFile={openFile} loadDiff={loadDiff} loadOutput={canOutput ? loadOutput : undefined} onClose={() => setActivity(null)} /> : null;
      })()}
      {turnSheet && <TurnSheet result={turnSheet.result} took={turnSheet.took} onFile={openFile} onAllFiles={openFiles} onClose={() => setTurnSheet(null)} />}
      {files && <DiffSheet files={files} load={loadDiff} onClose={() => setFiles(null)} />}
      {reviewed && <DiffSheet files={[reviewed]} load={loadReviewed} onClose={() => setReviewed(null)} />}
      {output && <StepOutputSheet title={output.text} load={() => sync.stepOutput(slot, output.id)} onClose={() => setOutput(null)} />}
    </View>
  );
}

/** The board's ••• in the chat's bar: three round dots in the ink. */
function MoreDots({ color }: { color: string }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: "row", gap: 3.5 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ width: 5.5, height: 5.5, borderRadius: 3, backgroundColor: color }} />
      ))}
    </View>
  );
}
