import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import type { BranchReview, ChangeScope, CommitInfo } from "../api";
import { relativeTime } from "../lib/time";
import { useAction } from "../lib/actions";
import type { ChangedFile, TestRunItem } from "../store";
import { parseLocation } from "../lib/testRuns";
import { TestsTab } from "./TestsTab";
import { NetworkEmpty, NetworkTab, useNetworkView } from "./NetworkTab";
import { ChecksTab, hasChecks } from "./ChecksTab";
import { DashboardTab } from "./DashboardTab";
import { ArtifactsTab } from "./ArtifactsTab";
import { artifactName } from "../lib/artifacts";
import { TodosTab, type TodoChat } from "./TodosTab";
import { useTodoCounts, type Todo } from "../lib/todos";
import { totals } from "../lib/prChecks";
import type { PrView } from "../lib/usePrChecks";
import type { NetworkItem } from "../types";
import { basename, dirOf, relativeTo } from "../lib/diff";
import { usePersistentState } from "../lib/layout";
import { Counts } from "./EditLine";
import { RevertIcon, DocIcon, FolderIcon } from "./icons";
import { moveFocus, useMenuKeys } from "./useMenuKeys";
import { FilesTab } from "./FilesTab";
import { SlotContext } from "../lib/slot";
import { TabEmpty } from "./TabEmpty";
import { ArchitectureTab } from "./ArchitectureTab";
import type { ArchitectureMap } from "../lib/architecture";
import { SummaryTab, type ExportDoc } from "./SummaryTab";
import type { StepsSummary } from "../lib/stepsSummary";
import type { DiffLayout, Reveal } from "./FullDiff";
import { RevertDialog } from "./RevertDialog";
import { FileMenu } from "./FileMenu";
import { revertFor, type RevertControls, type RevertRequest } from "../lib/revert";
import { useMenuInside } from "../lib/useMenuInside";
import { DEFAULT_PINNED, TABS, adoptSession, chatTabOf, keepChatTab, migrateTab, validPinned, type ChatKey, type Tab } from "../lib/reviewTabs";
import { ShipCard } from "./ShipCard";
import { PullsTab } from "./PullsTab";
import { useProjectPulls } from "../lib/useProjectPulls";
import { board, chatBranch, type PullAct } from "../lib/pulls";
import type { ProjectPulls } from "../types";
import { PaneTabsMenu, type TabBadge } from "./PaneTabsMenu";
import { useTabOverflow } from "../lib/useTabOverflow";
import { commentsMessage, type CommentControls } from "../lib/diffComments";
import { CommentBar } from "./DiffComments";
import { matchChanged, type PageFindings, type Verdict } from "../lib/review";
import { needsCount, type ThreadsView } from "../lib/threads";
import type { ThreadSuggestion } from "../types";
import { SuggestedTab, ThreadsTab } from "./ThreadsPane";

/** A coordinator's own tabs, in front of the others. */
type CoordTab = "threads" | "suggested";

const FullDiff = lazy(() => import("./FullDiff"));

interface Props {
  /** ⌘1 to ⌘9 open the strip's tabs (false while the panel is hidden). */
  keys?: boolean;
  /** One of them was pressed: the panel is to be shown, if it was put away. */
  onReveal?: () => void;
  /** The chat on screen: each chat keeps the tab picked in it. */
  chat?: ChatKey;
  folder: string | null;
  /** The session has started, so the backend knows which folder may be browsed. */
  ready: boolean;
  files: ChangedFile[];
  /** Changed to bring the Changes tab up (a merge card asking for a branch's diff). */
  changesKey?: number;
  /** Which changes `files` holds: the whole session's, or the last turn's. */
  scope?: ChangeScope;
  onScope?: (scope: ChangeScope) => void;
  /** Claude entered a worktree itself: Git and Branch read from it (`main`: from the chat's own folder, by the user's choice). */
  worktree?: { path: string; name: string; branch: string | null; main: boolean; onToggle: () => void };
  /** The project's worktrees to pick from: `current` is the one shown (a path; null: none, or the chat's own folder), `pinned` that the chat was put in it. */
  worktrees?: { list: { path: string; name: string; branch: string | null }[]; current: string | null; pinned: boolean; onPick: (path: string | null) => void };
  /** On a Step-by-step page: the turns "turn" means (null: not all known, e.g. an earlier page of a reopened session). */
  stepRange?: { from: number; to: number } | null;
  /**
   * A Review page for a group of files: `files` holds only that page's (`pageCount` of the `total`), until `all` is
   * switched on with `onToggle`.
   */
  pageFocus?: { pageCount: number; total: number; all: boolean; onToggle: () => void };
  /** How many files each filter would show (null: not known yet). */
  scopeCounts?: Partial<Record<ChangeScope, number | null>>;
  /** Why the Git or PR filter has nothing to show (e.g. not a git repository, gh failed). */
  gitError?: string | null;
  /** The pull request being reviewed: adds a "PR #N" filter, its files against the PR's base. */
  pr?: number | null;
  /** A local branch being reviewed (null while it's read): adds a "Branch" filter, with its commits above the diff. */
  branch?: BranchReview | null;
  /**
   * The checked-out branch's commit history (null while it's read): adds a "Commits" filter, a list of commits above
   * the diff, where choosing one shows only that commit's files (`selected`: its sha).
   */
  history?: { commits: CommitInfo[] | null; selected: string | null; onSelect: (sha: string) => void };
  /** This chat's test runs; the Tests tab says so until there's one. */
  testRuns?: TestRunItem[];
  /** Open a file: in Changes if it's one of `files`, otherwise the Files preview (at a line); `key` changes each time. */
  openRequest?: { path: string; line: number | null; key: number } | null;
  /** A thread's files in the Files tab, from a link in the thread beside the chat, with the way back to it. */
  threadFiles?: { slot: string; name: string; folder: string; refreshKey: number; reveal: { path: string; line: number | null; key: number }; onBack: () => void; onSaved: () => void } | null;
  /** A thread's test runs in the Tests tab, from a run in the thread beside the chat, with the way back to it. */
  threadTests?: { slot: string; name: string; runs: TestRunItem[]; reveal: { id: string; key: number }; onOpenLocation: (location: string) => void; onBack: () => void } | null;
  /** Open the Files tab's search, for names or text; `key` changes for every request. */
  searchKey?: { mode: "files" | "text"; key: number } | null;
  /** A file was saved from the editor in the Files tab: the chat's changes should be looked at again. */
  onSaved?: () => void;
  /** Show this run in the Tests tab (from the chat); `key` changes for every request. */
  focusRun?: { id: string; key: number } | null;
  /** The Plan tab, in a Step-by-step chat that has a step to show: the plan so far, and how to open a row's page. */
  summary?: { slot: string; data: StepsSummary; changed: ChangedFile[]; running: boolean; onOpenPage: (page: string) => void; doc?: ExportDoc };
  /**
   * The Plan tab's map, once a Step-by-step chat has an Architecture Overview: its map, the boxes the page on screen covers, each
   * page's name, how to open one, and `openKey`, changed to bring the tab up.
   */
  architecture?: { map: ArchitectureMap; current: string[]; pageNames: Record<string, string>; onOpenPage: (page: string) => void; openKey: number; box?: { id: string; key: number } | null; onUpdate?: () => void };
  /** The Network tab's Summarize: asks Claude in this chat about one request (absent: no chat to ask). */
  onSummarizeRequest?: (item: NetworkItem) => void;
  /** An artifact's Refresh data: asks Claude in this chat to gather its data again and rewrite it (absent: no chat to ask). */
  onRefreshArtifact?: (name: string) => void;
  /** The file the chat's latest edit was to, in which chat (`slot`), and its count of edits: an artifact Claude writes opens in Artifacts. */
  lastEdit?: { slot: string; path: string | null; count: number };
  /** The Todos tab: the chats open now (an item's linked chat), how to start a chat on an item, and how to open a chat. */
  todos?: { chats: Record<string, TodoChat>; onStart?: (todo: Todo) => void; onOpenChat: (slot: string) => void; openKey?: number; onShown?: (key: string | null) => void };
  /** Claude is in the middle of a turn in this chat. */
  chatBusy?: boolean;
  /** The Pull requests tab's buttons: hand a step to a chat on its branch, and say where it went (absent: no chat to ask). */
  pulls?: { onAct: (act: PullAct, data: ProjectPulls) => string; names?: Record<string, string> };
  /** The Checks tab: what the checks loop knows about this folder's pull request, whether Claude is too busy to be sent the failure, and what the buttons do (absent: no chat to ask). */
  prChecks?: { view: PrView | undefined; busy: boolean; onSend: () => Promise<void>; onStop: () => void };
  /** Opens Ship it (commit, push, pull request) from the Changes tab's header (absent: no chat to ask). */
  onShip?: () => void;
  /** Reverting Claude's edits: offered on the Changes views and the Summary's steps; the undo of the last one. */
  revert?: RevertControls;
  /** Review comments on diff lines: this chat's, how to change them and how to send them to the chat (absent: no comments). */
  comments?: CommentControls;
  /** A Review: the findings of the page on screen, drawn under their lines in the diff. */
  findings?: PageFindings | null;
  /**
   * On a project's coordinator: the pane opens on its Threads (grouped as Claude's projects group them) and Suggested tabs,
   * with Changes and Pull requests after them. `openKey`
   * changes to bring Threads up (the threads line over the box was clicked).
   */
  coordinator?: { lead: string; view: ThreadsView | null; /** Threads that finished and weren't looked at since, by slot. */ unread?: Record<string, number>; suggestions: ThreadSuggestion[]; onOpen: (slot: string) => void; onResolve: (slot: string, resolved: boolean) => void; onRetryAccount?: (slot: string) => void; onAnswer?: (slot: string) => void; openKey?: number; /** The thread open in place of the list. */ thread?: ReactNode; /** The list was just come back to. */ popped?: boolean; onSettled?: () => void; /** A chat that isn't a coordinator: it keeps its own tabs and has no Suggested one. */ lite?: boolean };
  /** The panel over the whole window, and the button that puts it there. */
  wide?: { on: boolean; toggle: () => void };
  selected: string | null;
  follow: boolean;
  refreshKey: number;
  onSelect: (path: string) => void;
  onFollow: () => void;
}

const NEXT_LAYOUT: Record<DiffLayout, DiffLayout> = { inline: "split", split: "inline" };

export { migrateTab, type Tab };
/** Each tab's button, which its panel is labelled by. */
const tabId = (t: Tab) => `review-${t}-tab`;

// The app keeps its last request of the pane (a search, a mentioned file, a test run) in its own state, and the pane is gone
// whenever the project shown has it hidden: coming back mounts it again with the old request still there. A request is acted
// on once, however many times the pane is mounted.
const acted: Record<string, unknown> = {};
function useRequest(name: string, key: unknown, act: () => void) {
  useEffect(() => {
    if (!key || acted[name] === key) return;
    acted[name] = key;
    act();
  }, [key]);
}

/** Over a thread's files or tests, shown in place of the chat's: whose they are, and the way back to the thread. */
function ThreadBar({ name, what, onBack }: { name: string; what: string; onBack: () => void }) {
  return (
    <div className="thread-files-bar">
      <button type="button" className="thread-files-back" onClick={onBack}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M6.5 1.5 3 5l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Back to {name}
      </button>
      <span className="thread-files-whose">{what}</span>
    </div>
  );
}

export function ReviewPanel(props: Props) {
  // Each chat's own tab: the one picked in it the last time it was on screen. A chat put back after a restart gets its session
  // a moment after it shows, and only then is its tab known: the session is part of which chat this is.
  const chatId = `${props.chat?.slot ?? ""}\n${props.chat?.session ?? ""}`;
  const [shown, setShown] = useState<{ chat: string; tab: Tab }>(() => ({ chat: chatId, tab: chatTabOf(props.chat) }));
  const tab = shown.chat === chatId ? shown.tab : chatTabOf(props.chat);
  // A coordinator opens on its Threads, each time it comes on screen; another tab picked in it wins until then.
  const coord = props.coordinator;
  const [coordShown, setCoordShown] = useState<{ chat: string; tab: CoordTab | null }>({ chat: chatId, tab: "threads" });
  const coordTab: CoordTab | null = coord ? (coordShown.chat === chatId ? coordShown.tab : "threads") : null;
  const setCoordTab = (next: CoordTab | null) => setCoordShown({ chat: chatId, tab: next });
  const setTab = (next: Tab) => {
    keepChatTab(props.chat, next);
    setShown({ chat: chatId, tab: next });
    setCoordTab(null);
  };
  useRequest("threads", coord?.openKey, () => setCoordTab("threads"));
  // A tab picked in a new chat before its first message is kept under its session once it has one, to outlast a restart.
  useEffect(() => adoptSession(props.chat), [props.chat?.session]);
  const count = props.files.length;
  const runs = props.testRuns ?? [];
  // The folder's watched requests: the Network tab lists them once there's a watch or a summary, and explains itself until then.
  const network = useNetworkView(props.folder);
  // The pull request's checks: the tab counts them, in red when one failed.
  const checksView = props.prChecks?.view;
  const checkTotals = hasChecks(checksView) && checksView.snap.pr.state === "OPEN" ? totals(checksView.snap.checks) : null;
  const hasNetwork = !!network && (network.watches.length > 0 || network.items.length > 0);
  // The pinned tabs (shared by every chat) are the strip; any other tab is in the ⋯ menu, and shows in the strip only while it is the one open.
  const [savedPinned, setPinned] = usePersistentState<unknown>("review.tabs", DEFAULT_PINNED);
  const pinned = validPinned(savedPinned);
  // The project's pull requests: the tab lists them, and counts the ones that need you.
  const pulls = useProjectPulls(props.folder);
  // With both a map and a plan (a Design chat), Plan shows one at a time: the map first.
  const [planView, setPlanView] = useState<"map" | "plan">("map");
  const [shownRun, setShownRun] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ path: string; line: number | null; key: number } | null>(null);
  // A mention of a changed file at a line (a review finding): its diff scrolls there.
  const [diffLine, setDiffLine] = useState<{ path: string; line: number; key: number } | null>(null);
  useRequest("run", props.focusRun?.key, () => {
    setShownRun(props.focusRun!.id);
    setTab("tests");
  });
  // A new run comes to the front, unless an older one was picked on purpose.
  const latest = runs[runs.length - 1]?.id ?? null;
  useEffect(() => setShownRun(null), [latest]);
  const latestRun = runs[runs.length - 1]?.run;
  useRequest("search", props.searchKey?.key, () => setTab("files"));
  useRequest("thread-file", props.threadFiles?.reveal.key, () => setTab("files"));
  const theirs = props.threadFiles;
  const theirTests = props.threadTests;
  const [theirRun, setTheirRun] = useState<string | null>(null);
  useRequest("thread-test", theirTests?.reveal.key, () => {
    setTheirRun(theirTests!.reveal.id);
    setTab("tests");
  });
  useRequest("map", props.architecture?.openKey, () => {
    setTab("plan");
    setPlanView("map");
  });
  useRequest("changes", props.changesKey, () => setTab("changes"));
  useRequest("open", props.openRequest?.key, () => {
    const req = props.openRequest!;
    if (props.files.some((f) => f.path === req.path)) {
      props.onSelect(req.path);
      setTab("changes");
      if (req.line !== null) setDiffLine({ path: req.path, line: req.line, key: req.key });
    } else {
      setReveal(req);
      setTab("files");
    }
  });
  const [artifactOpen, openArtifact] = useArtifactEdits(props.lastEdit, props.folder, () => setTab("artifacts"));
  useRequest("todos", props.todos?.openKey, () => setTab("todos"));
  const todoCount = useTodoCounts(props.folder ? [props.folder] : [])[props.folder ?? ""];
  const badges: Partial<Record<Tab, TabBadge>> = {};
  if (todoCount && todoCount.open > 0) badges.todos = { text: `${todoCount.open}`, failed: todoCount.overdue > 0, attention: todoCount.overdue > 0 };
  if (count > 0) badges.changes = { text: `${count}`, failed: false, attention: false };
  if (latestRun?.outcome === "failed") badges.tests = { text: `${latestRun.failed || "!"}`, failed: true, attention: true };
  if (checkTotals && checkTotals.total > 0) badges.checks = { text: `${checkTotals.failed || checkTotals.total}`, failed: checkTotals.failed > 0, attention: checkTotals.failed > 0 };
  const pullsNeed = board(pulls.data, Date.now()).needs;
  if (pullsNeed > 0) badges.pulls = { text: `${pullsNeed}`, failed: false, attention: true };
  if (hasNetwork && network.items.length > 0) badges.network = { text: `${network.items.length}`, failed: false, attention: true };
  const openLocation = (location: string) => {
    const { path, line } = parseLocation(location, props.folder);
    setReveal({ path, line, key: Date.now() });
    setTab("files");
  };
  // A revert waiting on its dialog: the files it would put back, and what it does.
  const [reverting, setReverting] = useState<{ title: string; files: ChangedFile[]; request: RevertRequest } | null>(null);
  const rv = props.revert;
  const scopeRevert = revertFor(props.scope ?? "session", props.stepRange);
  // "Revert all" is for the chat's changes or the last message's, not a step's (which the Summary offers).
  const allRevert = scopeRevert !== null && scopeRevert !== "unknown" && !(scopeRevert.scope === "turn" && scopeRevert.turn !== null) ? scopeRevert : null;
  const revertOff = scopeRevert === "unknown" ? "This step's changes aren't known: the chat was reopened after it." : (rv?.blocked ?? null);
  const fileRevert = rv && scopeRevert !== null ? { off: revertOff, onFile: (file: ChangedFile) => scopeRevert !== "unknown" && setReverting({ title: `Revert ${basename(relativeTo(file.path, props.folder))}?`, files: [file], request: scopeRevert }) } : undefined;
  // The strip, after a coordinator's own tabs: the pinned tabs, then the open one if it isn't pinned, so you always see where you are.
  const strip = pinned.includes(tab) ? pinned : [...pinned, tab];
  // The tab whose panel shows: none of these while a coordinator's own tab is open.
  const shownTab: Tab | null = coordTab ? null : tab;
  const waiting = coord?.view ? needsCount(coord.view) : 0;
  // In a narrow pane the tabs that don't fit go into the ⋯ menu, whole; the open one always shows.
  const tabRow = useRef<HTMLDivElement>(null);
  const away = useTabOverflow(tabRow, coordTab ?? tab);
  const coordTabs = coord
    ? [
        { id: "threads" as const, label: "Threads", count: waiting, title: "This project's threads, by what they need" },
        ...(coord.lite ? [] : [{ id: "suggested" as const, label: "Suggested", count: coord.suggestions.length, title: "Threads the coordinator suggests: nothing runs until you start one" }]),
      ]
    : [];
  // ⌘1 to ⌘9 open the strip's tabs in order, each named for its tab in the palette, and the panel with them when it is put
  // away (as Xcode's navigator does). Not while it is hidden.
  const label = (n: number) => TABS.find((t) => t.id === strip[n - 1])?.label;
  const openTab = (n: number) => {
    const id = strip[n - 1];
    if (!id) return;
    setTab(id);
    props.onReveal?.();
  };
  const can = (n: number) => props.keys !== false && strip.length >= n;
  useAction("pane-tab-1", () => openTab(1), can(1), label(1) && `Show ${label(1)}`);
  useAction("pane-tab-2", () => openTab(2), can(2), label(2) && `Show ${label(2)}`);
  useAction("pane-tab-3", () => openTab(3), can(3), label(3) && `Show ${label(3)}`);
  useAction("pane-tab-4", () => openTab(4), can(4), label(4) && `Show ${label(4)}`);
  useAction("pane-tab-5", () => openTab(5), can(5), label(5) && `Show ${label(5)}`);
  useAction("pane-tab-6", () => openTab(6), can(6), label(6) && `Show ${label(6)}`);
  useAction("pane-tab-7", () => openTab(7), can(7), label(7) && `Show ${label(7)}`);
  useAction("pane-tab-8", () => openTab(8), can(8), label(8) && `Show ${label(8)}`);
  useAction("pane-tab-9", () => openTab(9), can(9), label(9) && `Show ${label(9)}`);
  return (
    <aside className="review">
      <div className="pane-head">
        {/* The tabs have a line of their own, so no tab's controls can move or squeeze them. */}
        <div className="pane-tabs" ref={tabRow}>
          {/* Arrow keys move between the tabs and open the one reached, as the ARIA tabs pattern has it. */}
          <div
            className="pane-tabs-track"
            role="tablist"
            aria-label="Side panel"
            onKeyDown={(e) => {
              const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(.overflowed)')];
              const to = moveFocus(e, tabs);
              if (to !== null) tabs[to].click();
            }}
          >
            {coordTabs.map((t) => (
              <button key={t.id} id={`review-${t.id}-tab`} data-tab={t.id} role="tab" tabIndex={coordTab === t.id ? 0 : -1} aria-selected={coordTab === t.id} className={tabClass(coordTab === t.id, away.has(t.id))} title={t.title} onClick={() => setCoordTab(t.id)}>
                <TabLabel text={t.label} />
                {t.count > 0 && <span className="tab-count attention">{t.count}</span>}
              </button>
            ))}
            {strip.map((id) => (
              <button key={id} id={tabId(id)} data-tab={id} role="tab" tabIndex={shownTab === id ? 0 : -1} aria-selected={shownTab === id} className={tabClass(shownTab === id, away.has(id))} title={pinned.includes(id) ? TAB_TITLE[id] : "Not pinned: shown here until you open another tab"} onClick={() => setTab(id)}>
                <TabLabel text={TABS.find((t) => t.id === id)!.label} />
                {badges[id] && <span className={`tab-count${badges[id].failed ? " failed" : ""}`}>{badges[id].text}</span>}
              </button>
            ))}
          </div>
          <span className="pane-head-end">
            {props.wide && (
              <button type="button" className="pane-more pane-wide" aria-label={props.wide.on ? "Show the chat again" : "Full width"} aria-pressed={props.wide.on} title={props.wide.on ? "Show the chat again" : "Full width"} onClick={props.wide.toggle}>
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <path d={props.wide.on ? "M10.5 1.5 7 5m0-3v3h3M1.5 10.5 5 7m-3 0h3v3" : "M7.5 1.5h3v3m0-3L7 5M4.5 10.5h-3v-3m0 3L5 7"} fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
            <PaneTabsMenu
              pinned={pinned}
              onPinned={setPinned}
              current={tab}
              badges={badges}
              onOpen={setTab}
              away={away}
              extra={coordTabs.filter((t) => away.has(t.id)).map((t) => ({ id: t.id, label: t.label, badge: t.count > 0 ? `${t.count}` : null, onOpen: () => setCoordTab(t.id) }))}
            />
          </span>
        </div>
        {shownTab === "changes" && (props.onScope || props.worktrees || props.worktree || ((props.onShip || (allRevert && rv)) && count > 0)) && (
          <div className="pane-toolbar" role="group" aria-label="Changes controls">
            {props.onScope && <ScopeMenu {...props} onScope={props.onScope} />}
            {(props.worktrees || props.worktree) && <WorktreeSwitcher folder={props.folder} worktree={props.worktree} worktrees={props.worktrees} />}
            <div className="spacer" />
            {props.onShip && count > 0 && (
              <button className="ghost ship-it" onClick={props.onShip} title="Commit, push and open a pull request: you check each step first">
                Ship it…
              </button>
            )}
            {allRevert && rv && count > 0 && (
              <button
                className="ghost revert-all"
                aria-label="Revert all"
                disabled={!!revertOff}
                title={revertOff ?? (allRevert.scope === "session" ? "Put every file this chat changed back to how it was before the chat began" : "Put the files your last message changed back to how they were before it")}
                onClick={() => setReverting({ title: allRevert.scope === "session" ? "Revert all of this chat's changes?" : "Revert the last message's changes?", files: props.files, request: allRevert })}
              >
                <RevertIcon />
                <span className="revert-all-label">Revert all</span>
              </button>
            )}
          </div>
        )}
      </div>
      {rv?.undo && (
        <div className="revert-undo" role="status">
          <span className="revert-undo-text">{rv.undo.summary}</span>
          <span className="revert-undo-note">Undo lasts until your next message or until you quit Lantern.</span>
          <button className="ghost" onClick={rv.onUndo}>
            Undo
          </button>
        </div>
      )}
      {reverting && rv && (
        <RevertDialog
          slot={rv.slot}
          folder={props.folder}
          title={reverting.title}
          files={reverting.files}
          request={reverting.request}
          latestTurn={rv.latestTurn}
          onCancel={() => setReverting(null)}
          onDone={(outcomes) => {
            const request = reverting.request;
            setReverting(null);
            rv.onReverted(request, outcomes);
          }}
        />
      )}
      {coord && coordTab === "threads" && (
        <div className="tab-body" role="tabpanel" aria-labelledby="review-threads-tab">
          {coord.thread ?? <ThreadsTab popped={coord.popped} onSettled={coord.onSettled} lead={coord.lead} view={coord.view} unread={coord.unread} folder={props.folder} refreshKey={props.refreshKey} onArtifact={(name) => (openArtifact(name), setTab("artifacts"))} onOpen={coord.onOpen} onResolve={coord.onResolve} onRetryAccount={coord.onRetryAccount} onAnswer={coord.onAnswer} />}
        </div>
      )}
      {coord && coordTab === "suggested" && (
        <div className="tab-body" role="tabpanel" aria-labelledby="review-suggested-tab">
          <SuggestedTab lead={coord.lead} suggestions={coord.suggestions} />
        </div>
      )}
      {shownTab === "changes" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("changes")}>
          <ChangesTab
            {...props}
            diffLine={diffLine}
            fileRevert={fileRevert}
            onEdit={(path) => {
              setReveal({ path, line: null, key: Date.now() });
              setTab("files");
            }}
          />
        </div>
      )}
      {shownTab === "plan" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("plan")}>
          <PlanTab {...props} view={planView} onView={setPlanView} />
        </div>
      )}
      {shownTab === "pulls" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("pulls")}>
          {props.folder && <ShipCard folder={props.folder} />}
          {props.folder ? <PullsTab view={pulls} onAct={props.pulls?.onAct} names={props.pulls?.names} branch={chatBranch(pulls.data, props.folder, props.worktree?.branch ?? null)} /> : <TabEmpty title="Pull requests">Open a folder to see its project's pull requests.</TabEmpty>}
        </div>
      )}
      {shownTab === "tests" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("tests")}>
          {theirTests ? (
            <>
              <ThreadBar name={theirTests.name} what="Its tests" onBack={theirTests.onBack} />
              <TestsTab key={theirTests.slot} runs={theirTests.runs} selected={theirRun} onSelect={setTheirRun} onOpenLocation={theirTests.onOpenLocation} />
            </>
          ) : runs.length > 0 ? (
            <TestsTab runs={runs} selected={shownRun} onSelect={setShownRun} onOpenLocation={openLocation} />
          ) : (
            <TabEmpty title="Tests">Test runs show here when Claude runs your tests.</TabEmpty>
          )}
        </div>
      )}
      {shownTab === "checks" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("checks")}>
          <ChecksTab view={checksView} busy={props.prChecks?.busy ?? false} onSend={props.prChecks?.onSend ?? (() => Promise.resolve())} onStop={props.prChecks?.onStop ?? (() => {})} />
        </div>
      )}
      {shownTab === "network" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("network")}>
          {hasNetwork && props.folder ? <NetworkTab folder={props.folder} view={network} onSummarize={props.onSummarizeRequest ?? null} busy={props.chatBusy} /> : <NetworkEmpty />}
        </div>
      )}
      {shownTab === "dashboard" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("dashboard")}>
          {props.folder ? <DashboardTab folder={props.folder} refreshKey={props.refreshKey} /> : <TabEmpty title="Dashboard">Open a folder to see its dashboards.</TabEmpty>}
        </div>
      )}
      {shownTab === "artifacts" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("artifacts")}>
          {props.folder ? <ArtifactsTab folder={props.folder} refreshKey={props.refreshKey} open={artifactOpen} busy={props.chatBusy} onRefresh={props.onRefreshArtifact} /> : <TabEmpty title="Artifacts">Open a folder to see its artifacts.</TabEmpty>}
        </div>
      )}
      {shownTab === "todos" && (
        <div className="tab-body" role="tabpanel" aria-labelledby={tabId("todos")}>
          {props.folder ? <TodosTab folder={props.folder} chats={props.todos?.chats ?? {}} onStart={props.todos?.onStart} onOpenChat={props.todos?.onOpenChat ?? (() => {})} onShown={props.todos?.onShown} /> : <TabEmpty title="To-dos">Open a folder to see its project's to-dos.</TabEmpty>}
        </div>
      )}
      {/* Kept mounted while hidden so the tree keeps its expanded folders across tab switches. */}
      <div className="tab-body" role="tabpanel" aria-labelledby={tabId("files")} hidden={shownTab !== "files"}>
        {theirs && (
          <SlotContext.Provider value={theirs.slot}>
            <ThreadBar name={theirs.name} what="Its files" onBack={theirs.onBack} />
            <FilesTab key={theirs.slot} folder={theirs.folder} ready changed={[]} refreshKey={theirs.refreshKey} reveal={theirs.reveal} onSaved={theirs.onSaved} onOpenChange={() => {}} />
          </SlotContext.Provider>
        )}
        {/* The chat's own tree stays as it was left, hidden while a thread's is shown. */}
        <div className="files-own" hidden={!!theirs}>
          <FilesTab
            folder={props.folder}
            ready={props.ready}
            changed={props.files}
            refreshKey={props.refreshKey}
            reveal={reveal}
            focusSearch={props.searchKey ?? null}
            onSaved={props.onSaved}
            onOpenChange={(path) => {
              props.onSelect(path);
              setTab("changes");
            }}
          />
        </div>
      </div>
    </aside>
  );
}

const tabClass = (active: boolean, away: boolean) => [active ? "active" : "", away ? "overflowed" : ""].filter(Boolean).join(" ");

/** A tab's name, keeping the width it has when bold, so picking a tab moves no other one. */
function TabLabel({ text }: { text: string }) {
  return (
    <span className="tab-label" data-label={text}>
      {text}
    </span>
  );
}

const TAB_TITLE: Record<Tab, string | undefined> = {
  changes: undefined,
  files: undefined,
  plan: "The plan so far, and the architecture map in a Design chat",
  pulls: "This project's open pull requests: yours, stacks as one row, and the reviews asked of you",
  tests: undefined,
  checks: "How the checks of this branch's pull request stand",
  network: "Requests matching this folder's watches, from Network Monitor",
  dashboard: "This folder's dashboards: forms whose buttons run commands, with their results and history",
  todos: "Your to-do list for this project, with due dates and reminders",
  artifacts: "Pages Claude made to show you something (maps, flows, charts, reports), from .lantern/artifacts/",
};

/** The edit count each chat was last seen at: a chat seen for the first time (opened, or switched to) opens nothing. */
const seenEdits = new Map<string, number>();

/**
 * When the chat's latest edit is to an artifact, brings up the Artifacts tab on it: once per edit, and only for an edit
 * made while the chat was on screen, not one found when switching to it. The Threads pane asks for one too, or for all of them (null).
 */
function useArtifactEdits(edit: Props["lastEdit"], folder: string | null, show: () => void) {
  const [open, setOpen] = useState<{ name: string | null; key: number } | null>(null);
  useEffect(() => {
    if (!edit) return;
    const seen = seenEdits.get(edit.slot);
    seenEdits.set(edit.slot, edit.count);
    if (seen === undefined || edit.count <= seen || !edit.path) return;
    const name = artifactName(edit.path, folder);
    if (!name) return;
    setOpen({ name, key: Date.now() });
    show();
  }, [edit?.slot, edit?.count]);
  return [open, (name: string | null) => setOpen({ name, key: Date.now() })] as const;
}

/**
 * Plan: the architecture map in a Design chat (the plan so far under a toggle), the plan and progress in any Step by
 * step chat, and a note about Step by step in a chat with neither.
 */
function PlanTab({ summary, architecture, view, onView, revert }: Props & { view: "map" | "plan"; onView: (v: "map" | "plan") => void }) {
  if (!summary && !architecture) return <TabEmpty title="Plan">Cards chats show their plan here: the decks Claude has dealt and where it is in them. Start one from the Workflow menu in the message box.</TabEmpty>;
  const showMap = !!architecture && (view === "map" || !summary);
  return (
    <>
      {architecture && summary && (
        <div className="review-bar plan-bar" role="group" aria-label="Plan view">
          <button className={`plan-toggle${showMap ? " active" : ""}`} aria-pressed={showMap} onClick={() => onView("map")}>
            Map
          </button>
          <button className={`plan-toggle${showMap ? "" : " active"}`} aria-pressed={!showMap} onClick={() => onView("plan")}>
            Plan
          </button>
        </div>
      )}
      {showMap && architecture ? (
        <ArchitectureTab map={architecture.map} current={architecture.current} pageNames={architecture.pageNames} onOpenPage={architecture.onOpenPage} box={architecture.box} onUpdate={architecture.onUpdate} />
      ) : (
        summary && <SummaryTab slot={summary.slot} summary={summary.data} changed={summary.changed} running={summary.running} onOpenPage={summary.onOpenPage} doc={summary.doc} revert={revert} />
      )}
    </>
  );
}

function ChangesTab({ folder, files, scope = "session", stepRange, pageFocus, gitError, pr, branch, history, selected, follow, refreshKey, onSelect, onFollow, onEdit, diffLine, fileRevert, comments, findings, chatBusy }: Props & { diffLine: { path: string; line: number; key: number } | null; onEdit: (path: string) => void; fileRevert?: { off: string | null; onFile: (file: ChangedFile) => void } }) {
  const [layout, setLayout] = usePersistentState<DiffLayout>("review.diffLayout", "inline");
  const found = files.findIndex((f) => f.path === selected);
  const index = found === -1 ? files.length - 1 : found;
  const current = files[index] ?? null;

  // Every comment the chat has, whichever file it is on: sent as one message, or discarded.
  const sendComments = comments?.send;
  const bar = comments && comments.items.length > 0 && (
    <CommentBar
      count={comments.items.length}
      review={!!comments.review}
      busy={chatBusy}
      sendOff={sendComments ? null : "Claude can't take a message right now."}
      onSend={() => {
        sendComments?.(commentsMessage(comments.items, folder));
        comments.update(() => []);
      }}
      onDiscard={() => comments.update(() => [])}
    />
  );

  if (!current) {
    const empty =
      scope === "git" ? (gitError ?? "Nothing uncommitted") :
      scope === "pr" ? (gitError ?? `Fetching pull request #${pr}…`) :
      scope === "branch" ? (gitError ?? "Reading the branch…") :
      scope === "commit" ? (gitError ?? (history?.selected ? "Reading this commit…" : "No commits yet")) :
      scope !== "turn" ? "No changes yet" : stepRange === null ? "This step's changes aren't known: the chat was reopened after it" : stepRange !== undefined ? "No changes in this step" : "No changes in the last turn";
    return (
      <>
        {scope === "commit" && history && <CommitHistory history={history} />}
        {bar}
        <div className="empty">{empty}</div>
      </>
    );
  }

  // The page's findings in this file (the page names files from the repo's root; the list has them whole).
  const diffFindings = findings?.items
    .filter((it) => matchChanged([current.path], it.path, folder) === current.path)
    .map((it) => ({ finding: it.finding, verdict: it.verdict, onVerdict: findings.onVerdict && ((v: Verdict | null) => findings.onVerdict!(it.finding.index, v)) }));

  return (
    <>
      {scope === "branch" && branch && <BranchCommits review={branch} />}
      {scope === "commit" && history && <CommitHistory history={history} />}
      <div className="review-bar">
        <FilePicker files={files} current={current} folder={folder} onSelect={onSelect} />
        <Counts added={current.added} removed={current.removed} />
        <div className="spacer" />
        {pageFocus && (
          <button className="ghost" aria-pressed={pageFocus.all} title={pageFocus.all ? "Back to the files of this review page" : "Show every changed file, not only this page's"} onClick={pageFocus.onToggle}>
            {pageFocus.all ? `This page's ${pageFocus.pageCount}` : `All ${pageFocus.total}`}
          </button>
        )}
        {!follow && scope !== "pr" && scope !== "branch" && scope !== "commit" && (
          <button className="ghost" title="Follow Claude's edits again" onClick={onFollow}>
            ↓ Latest
          </button>
        )}
        <span className="position">
          {index + 1} / {files.length}
        </span>
        <button className="icon" aria-label="Previous file" title="Previous file (K)" disabled={index === 0} onClick={() => onSelect(files[index - 1].path)}>
          ‹
        </button>
        <button className="icon" aria-label="Next file" title="Next file (J)" disabled={index === files.length - 1} onClick={() => onSelect(files[index + 1].path)}>
          ›
        </button>
        <FileMenu
          actions={[
            ...(!current.deleted && scope !== "pr" && scope !== "branch" && scope !== "commit" ? [{ label: "Edit this file", title: "Edit this file", onClick: () => onEdit(current.path) }] : []),
            ...(fileRevert ? [{ label: "Revert this file", title: fileRevert.off ?? "Put this file back to how it was before these changes", disabled: !!fileRevert.off, onClick: () => fileRevert.onFile(current) }] : []),
            { label: layout === "inline" ? "Show side by side" : "Show unified", title: layout === "inline" ? "Showing removals and additions together. Click for side by side." : "Showing old and new side by side. Click to show them together.", onClick: () => setLayout(NEXT_LAYOUT[layout]) },
          ]}
        />
      </div>
      {bar}
      <Suspense fallback={<div className="empty">Loading diff…</div>}>
        <FullDiff path={current.path} refreshKey={refreshKey} layout={layout} scope={scope} turn={scope === "turn" ? (stepRange?.from ?? null) : null} toTurn={scope === "turn" ? (stepRange?.to ?? null) : null} pr={scope === "pr" ? (pr ?? null) : null} base={scope === "branch" ? (branch?.base ?? null) : scope === "commit" ? (history?.selected ?? null) : null} comments={comments} findings={diffFindings} reveal={diffLine?.path === current.path ? ({ line: diffLine.line, key: diffLine.key } satisfies Reveal) : null} />
      </Suspense>
    </>
  );
}

const SCOPE_LABEL: Record<Exclude<ChangeScope, "pr" | "turn">, string> = { branch: "This branch", session: "This chat", git: "Uncommitted", commit: "Commits" };

/** Which changes the Changes tab shows, as a menu: each option with its count and what it means. */
function ScopeMenu({ scope = "session", onScope, pr, branch, history, stepRange, scopeCounts }: Props & { onScope: (scope: ChangeScope) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const keys = useMenuKeys(open, root);
  const inside = useMenuInside(open);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const step = stepRange !== undefined;
  const label = (s: ChangeScope) => (s === "pr" ? `PR #${pr}` : s === "turn" ? (step ? "This step" : "Last turn") : SCOPE_LABEL[s]);
  const about = (s: ChangeScope): string => {
    switch (s) {
      case "pr":
        return "The pull request's files, against where it left its base branch";
      case "branch":
        return branch ? `Committed on ${branch.branch} since it left ${branch.base}` : "Committed on this branch since it left the default branch";
      case "turn":
        return step ? "What this step changed" : "What changed since your last message";
      case "session":
        return "Everything this chat changed";
      case "git":
        return "Everything not committed yet, whoever changed it (an interrupted command, another editor)";
      case "commit":
        return "The commits of this branch: pick one to see what it changed";
    }
  };
  const options: ChangeScope[] = [...(pr != null ? (["pr"] as const) : branch !== undefined ? (["branch"] as const) : []), "turn", "session", "git", ...(history ? (["commit"] as const) : [])];
  const count = (s: ChangeScope) => scopeCounts?.[s];
  return (
    <div className="scope-anchor" ref={root}>
      <button className={`scope-button${open ? " pressed" : ""}`} aria-haspopup="menu" aria-expanded={open} aria-label={`Show changes from: ${label(scope)}`} title={about(scope)} onClick={() => setOpen(!open)}>
        <span className="scope-label">{label(scope)}</span>
        {count(scope) != null && <span className="tab-count">{count(scope)}</span>}
        <span className="scope-chevron" aria-hidden />
      </button>
      {open && (
        <div className="menu scope-menu" ref={inside.ref} style={inside.style} role="menu" aria-label="Show changes from" onKeyDown={keys.onKeyDown}>
          {options.map((s) => (
            <button
              key={s}
              role="menuitemradio"
              aria-checked={scope === s}
              className={`menu-row scope-option${scope === s ? " current" : ""}`}
              onClick={() => {
                onScope(s);
                setOpen(false);
              }}
            >
              <span className="scope-check" aria-hidden>
                {scope === s ? "✓" : ""}
              </span>
              <span className="scope-option-text">
                <span className="scope-option-title">
                  {label(s)}
                  {count(s) != null && <span className="tab-count">{count(s)}</span>}
                </span>
                <span className="scope-option-about">{about(s)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Which worktree the pane reads Git, Branch and Commits from, as one control like GitHub Desktop's: it names the one
 * shown, and its menu lists the chat's own folder (the main worktree) and the project's linked worktrees, with a check
 * on the current one. "Follow my edits" lets the chat's latest edit decide again.
 */
function WorktreeSwitcher({ folder, worktree, worktrees }: { folder: string | null; worktree: Props["worktree"]; worktrees: Props["worktrees"] }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const keys = useMenuKeys(open, root);
  const inside = useMenuInside(open);
  useEffect(() => {
    if (!open) return setFilter("");
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const list = worktrees?.list ?? [];
  // In the chat's own folder unless a worktree is shown (a chat that works in one can be read from its folder instead).
  const shownPath = worktrees ? worktrees.current : worktree && !worktree.main ? worktree.path : null;
  const inFolder = shownPath === null;
  const folderName = folder ? (folder.replace(/\/+$/, "").split("/").pop() || folder) : "Main folder";
  const shown = inFolder ? null : (list.find((w) => w.path === shownPath) ?? (worktree?.path === shownPath ? worktree : null));
  const shownName = shown?.name ?? folderName;
  const shownBranch = shown?.branch ?? null;
  const q = filter.trim().toLowerCase();
  const matches = (name: string, branch: string | null) => !q || name.toLowerCase().includes(q) || (branch ?? "").toLowerCase().includes(q);
  const shownList = list.filter((w) => matches(w.name, w.branch));
  const folderShown = matches(folderName, null);
  const pickFolder = () => {
    if (!inFolder) worktree?.onToggle();
    setOpen(false);
    // (With no `worktree` to toggle, the folder is only shown already.)
  };
  const pickWorktree = (path: string) => {
    // The worktree the chat works in, while its folder is shown: back to it, as the old chip did.
    if (worktree?.main && worktree.path === path) worktree.onToggle();
    else worktrees?.onPick(path);
    setOpen(false);
  };
  const row = (checked: boolean, title: string, about: string, onClick: () => void, key?: string) => (
    <button key={key} role="menuitemradio" aria-checked={checked} className={`menu-row scope-option${checked ? " current" : ""}`} onClick={onClick}>
      <span className="scope-check" aria-hidden>
        {checked ? "✓" : ""}
      </span>
      <span className="scope-option-text">
        <span className="scope-option-title">{title}</span>
        <span className="scope-option-about">{about}</span>
      </span>
    </button>
  );
  return (
    <div className="scope-anchor worktree-anchor" ref={root}>
      <button
        className={`ghost worktree-picker${open ? " pressed" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Current worktree: ${shownName}`}
        title={`Git, Branch and Commits read from ${shownName}${shownBranch ? ` (${shownBranch})` : ""}. Click to switch worktree.`}
        onClick={() => setOpen(!open)}
      >
        <FolderIcon />
        <span className="worktree-name">{shownName}</span>
        <span className="scope-chevron" aria-hidden />
      </button>
      {open && (
        <div className="menu scope-menu worktree-menu" ref={inside.ref} style={inside.style} role="menu" aria-label="Choose a worktree" onKeyDown={keys.onKeyDown}>
          {list.length > 4 && <input className="menu-search" autoFocus autoCapitalize="off" autoCorrect="off" placeholder="Filter" aria-label="Filter worktrees" value={filter} onChange={(e) => setFilter(e.target.value)} />}
          {folderShown && (
            <>
              <div className="menu-heading">Main worktree</div>
              {row(inFolder, folderName, "This chat's own folder", pickFolder)}
            </>
          )}
          {shownList.length > 0 && (
            <>
              <div className="menu-heading">Linked worktrees</div>
              {shownList.map((w) => row(shownPath === w.path, w.name, w.branch ?? "No branch checked out", () => pickWorktree(w.path), w.path))}
            </>
          )}
          {q && !folderShown && shownList.length === 0 && <div className="menu-empty">No worktree matches</div>}
          {worktrees?.pinned && (
            <button role="menuitem" className="menu-row scope-option" onClick={() => { worktrees.onPick(null); setOpen(false); }}>
              <span className="scope-check" aria-hidden />
              <span className="scope-option-text">
                <span className="scope-option-title">Follow my edits</span>
                <span className="scope-option-about">Show the worktree this chat last edited in, if any</span>
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The branch's commits, newest first: a line that says how many, opening to the list. */
function BranchCommits({ review }: { review: BranchReview }) {
  const [open, setOpen] = usePersistentState("review.commitsOpen", true);
  const n = review.commits.length;
  return (
    <div className="branch-commits">
      <button className="activity-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chev" aria-hidden />
        <span className="activity-text">
          {n} commit{n === 1 ? "" : "s"} on <span className="branch-commits-name">{review.branch}</span> since {review.base}
        </span>
      </button>
      {review.note && <div className="branch-commits-note">{review.note}</div>}
      {open && (
        <ol className="branch-commits-list">
          {review.commits.map((c) => (
            <li key={c.sha} title={`${c.sha} by ${c.author}`}>
              <code className="branch-commit-sha">{c.sha}</code>
              <span className="branch-commit-subject">{c.subject}</span>
              <span className="branch-commit-time">{relativeTime(c.at)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** The branch's commits, newest first: pick a commit and the files and diff below show only what it changed. */
function CommitHistory({ history }: { history: NonNullable<Props["history"]> }) {
  const { commits, selected, onSelect } = history;
  if (commits === null) return null;
  return (
    <div className="branch-commits commit-history">
      <ol className="commit-history-list" aria-label="Commits">
        {commits.map((c) => (
          <li key={c.sha}>
            <button className={`commit-history-row${c.sha === selected ? " current" : ""}`} aria-current={c.sha === selected} title={`${c.sha} by ${c.author}`} onClick={() => onSelect(c.sha)}>
              <code className="branch-commit-sha">{c.sha}</code>
              <span className="branch-commit-subject">{c.subject}</span>
              <span className="branch-commit-time">{relativeTime(c.at)}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function FilePicker({ files, current, folder, onSelect }: { files: ChangedFile[]; current: ChangedFile; folder: string | null; onSelect: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const keys = useMenuKeys(open, root);
  const inside = useMenuInside(open);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="picker" ref={root}>
      <button className="picker-button" aria-label={relativeTo(current.path, folder)} aria-haspopup="listbox" aria-expanded={open} title={current.path} onClick={() => setOpen(!open)}>
        <JumpBar path={relativeTo(current.path, folder)} folder={folder} />
        {current.created && <span className="tag">new</span>}
        {current.deleted && <span className="tag">deleted</span>}
        {current.moved_from && <span className="tag" title={`Moved from ${relativeTo(current.moved_from, folder)}`}>moved</span>}
        <span className="chev down" aria-hidden />
      </button>
      {open && (
        // The same dropdown as the folder, session and model menus.
        <div className="menu file-menu" ref={inside.ref} style={inside.style}>
          {/* The options are the buttons themselves: a button can't sit inside an option. */}
          <div className="menu-list" role="listbox" aria-label="Changed files" onKeyDown={keys.onKeyDown}>
            {files.map((f) => {
              const rel = relativeTo(f.path, folder);
              const isCurrent = f.path === current.path;
              return (
                <button
                  key={f.path}
                  role="option"
                  aria-selected={isCurrent}
                  className={`menu-row${isCurrent ? " current" : ""}`}
                  title={f.path}
                  onClick={() => {
                    onSelect(f.path);
                    setOpen(false);
                  }}
                >
                  <span className="menu-row-title">
                    {basename(rel)}
                    <span className="menu-row-path">{dirOf(rel)}</span>
                  </span>
                  {f.created && <span className="tag">new</span>}
                  {f.deleted && <span className="tag">deleted</span>}
                  {f.moved_from && <span className="tag" title={`Moved from ${relativeTo(f.moved_from, folder)}`}>moved</span>}
                  <Counts added={f.added} removed={f.removed} />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// Xcode's jump bar: the path as crumbs ("acme-api › src › client › retry.ts"), the file last with its icon.
function JumpBar({ path, folder }: { path: string; folder: string | null }) {
  const parts = path.split("/").filter(Boolean);
  const file = parts.pop() ?? path;
  const dirs = [...(folder && !path.startsWith("/") && !path.startsWith("~") ? [basename(folder)] : []), ...parts];
  return (
    <span className="jump-bar picker-path">
      {dirs.map((d, i) => (
        <span key={i} className="jump-dir">
          <span className="jump-name">{d}</span>
          <span className="jump-sep" aria-hidden />
        </span>
      ))}
      <span className="jump-file">
        <DocIcon />
        <span className="jump-name">{file}</span>
      </span>
    </span>
  );
}
