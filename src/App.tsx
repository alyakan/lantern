import { claudeKey, setAccountNames, setProviderUsage, setPlanUsage } from "./lib/planUsage";
import { EFFORT_LEVELS } from "./lib/effort";
import { setWeekUsage } from "./lib/weekUsage";
import { pushAgentLimit } from "./lib/agentLimit";
import { pushAutoMergeTests } from "./lib/mergeTests";
import { isOccupied } from "./lib/tidySetting";
import { useAutoTidy } from "./lib/useAutoTidy";
import { pushRestorePoints } from "./lib/restorePointsSetting";
import { agentsAtRest, canSleep, membersToSleep, sleepNote, sweep, teamSlots, teamsAtRest, useSleepMinutes } from "./lib/idleSleep";
import { knownProject, menuBarChats, pushMenuBar, validChatText } from "./lib/menuBar";
import { checkRemoteAccount, checkRemoteClose, checkRemoteModel, checkRemoteNewChat, checkRemoteSetAccount, checkRemoteSwitch, windowChats, windowModels, windowPresets, windowProviders, type RemoteContext, type RemoteNewChat, type RemoteSetAccount, type RemoteSetPermissions, type RemoteSetPreset, type RemoteSetWorkflow, type WindowAccount, type WindowPending, type WindowRun } from "./lib/remoteChats";
import { changeOf, CONTINUE_TEXT, describe as describeChange, nextStep, queue as queueChange, ready as switchReady, wasStopped, type Change, type ConversationChange, type Current, type Pending, type When } from "./lib/pendingSwitch";
import { connectedNames } from "./lib/remoteControl";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { api, type BranchReview, type ChangeScope, type CommitInfo, type RestoreResult, type RevertOutcome, type WorkView, type Worktree } from "./api";
import { baseBranchOf, matchChanged, prNumberOf, reviewHints, reviewTargetOf, type PageFindings } from "./lib/review";
import { forgetWorktree, isGoneWorktree, worktreeCalls, worktreeOf, worktreeToRestore } from "./lib/worktree";
import { guidesByFlavour, mapNote, pageNote, withPageNote, type Guides } from "./lib/pageNote";
import { openFind } from "./lib/editorFind";
import { summarizeRequest } from "./lib/network";
import { refreshArtifact } from "./lib/artifacts";
import { FREE_UP_SPACE_REQUEST, suggestedCount, useStorageView } from "./components/StorageTab";
import { StoragePanel } from "./components/StoragePanel";
import { InsightsPanel } from "./components/InsightsPanel";
import { StartScreen } from "./components/StartScreen";
import { ReviewPrDialog } from "./components/ReviewPrDialog";
import { usageRows } from "./lib/usage";
import { onWindowFocus, windowFocused } from "./lib/windowFocus";
import { answerFailed, hasPendingPrompt, initialState, reducer, RUN_PREFIX, type Action, type ChangedFile, type ChatItem, type MergeProposal, type State, type Status } from "./store";
import { SessionActionsContext, exportFileName, sessionMarkdown, type SessionActions } from "./lib/sessionActions";
import { chatsReducer, chatState, chatTitle, displayTitles, firstPrompt, initialChats, isBusy, queuesToSend, wakesToSend, type AgentMeta, type Chats } from "./sessions";
import type { Account, Capabilities, Mode, ProjectPulls, ProviderInfo, ProviderListing, UiEvent } from "./types";
import { choiceName, modelLabel, modelOptionsFor } from "./lib/models";
import { providerRefusal } from "./lib/providerRefusal";
import { CLAUDE, CLAUDE_CAPABILITIES, ProvidersContext, agentName, capabilitiesOf, choicesOf, isGateway, modeOn, providerIdOf, providerName, refreshedGatewayProvider, wireProvider } from "./lib/provider";
import { batchPerFrame } from "./lib/frameBatch";
import { useSteady } from "./lib/steady";
import { attentionFor } from "./lib/attention";
import { VARIATIONS_TOOL } from "./lib/shape";
import { basename } from "./lib/diff";
import { isTyping } from "./lib/typing";
import { takesShellContext, withShellContext } from "./lib/shell";
import { heldMidTurn, steers } from "./lib/midTurn";
import { decodeDraft, draftOf, encodeDraft, prependDraft } from "./lib/paste";
import { withPrompt } from "./lib/promptHistory";
import { latestTurnOf, sinceLabel, withRevertNote, type RevertRequest } from "./lib/revert";
import { withSkillNote } from "./lib/skillNote";
import { BUILT_IN, CUSTOM_HARNESS, customOf, DEFAULT_HARNESS, findPreset, presetsOf, settingsOf, type Preset } from "./lib/preset";
import { describeCommands } from "./lib/complete";
import type { McpIssue } from "./components/CompletionMenu";
import type { CloseAgreed, CloseCheck, McpServer, MenuBarAction, MovedFolder, NewRule, NewWorker, OpenPr, RecentFolder, RelocationEntry, SkillEntry, UpdateInfo } from "./types";
import { LAST_FOLDER, OPEN_CHATS, migrateFolderState, withMovedNote, type Migrated } from "./lib/relocate";
import { BringOldSessionsDialog } from "./components/BringOldSessionsDialog";
import { ProjectNotesDialog } from "./components/ProjectNotesDialog";
import { NotesApplied } from "./components/NotesApplied";
import { notedFolders, notesOf, withNotes } from "./lib/projectNotes";
import { readStored, stepFile, usePersistentState } from "./lib/layout";
import { fromKept, markRead, markUnread, toKeep, unreadBySlot, UNREAD_KEY, type Unread } from "./lib/unread";
import { PROJECT_COLORS } from "./lib/projectColors";
import { NOTIFY_DEFAULTS, NOTIFY_KEY, shouldNotify, type NotifyPrefs } from "./lib/notifyPrefs";
import { applyTheme, readDarkShade, readPalette, readTheme, type TextSize } from "./lib/theme";
import { DARK_SHADES, PALETTES, THEMES, isDarkShade, isPalette, isThemeId, type DarkShade, type PaletteId, type ThemeId } from "./lib/themes";
import { notify, unnotify } from "./lib/notify";
import { bannerDoes, bannerName, buttonsFor, chatBanner, checksBanner, checksSettled, dueBanner, dueSettled, finishedBanner, newsKey, onlyTakingNote, TOGETHER, type Banner, type BannerAction, type BannerUp } from "./lib/banner";
import { useWebClaudeInbox } from "./lib/useWebClaude";
import { parseTodoCommand, todoPrompt, useTodos, type Todo, type TodoReminder } from "./lib/todos";
import { TodoDoneBar, type TodoChat } from "./components/TodosTab";
import { availableActions, runAction, useAction } from "./lib/actions";
import { useChatHistory } from "./lib/chatHistory";
import type { PaletteEntry } from "./lib/palette";
import { newVersionToShow, notesFor, rememberNotes, versionsWithNotes } from "./lib/whatsNew";
import { NEW_ISSUE_URL } from "./lib/bugReport";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { WhatsNew } from "./components/WhatsNew";
import { CommandPalette } from "./components/CommandPalette";
import { ShortcutSheet } from "./components/ShortcutSheet";
import { activityStatus } from "./lib/status";
import { failedCount } from "./lib/activity";
import { scrollWithin } from "./lib/scrollWithin";

import { SlotContext } from "./lib/slot";
import { ModeGuideContext } from "./lib/modeGuide";
import { ModeGuide, type GuideKey } from "./components/ModeGuide";
import { SettingsView, TAB_LABEL, type SettingsTab } from "./components/SettingsView";
import { UpdatingOverlay } from "./components/UpdatingOverlay";
import { isInstalling, useUpdateState } from "./lib/updates";
import { BannerView } from "./components/BannerView";
import { ChatView } from "./components/ChatView";
import { StepsView } from "./components/StepsView";
import { andNext, continueText, pageLabel, pagesOf, pageTitle, parseHeading, UPDATE_MAP } from "./lib/steps";
import { architectureMap, coversOf } from "./lib/architecture";
import { ArchitecturePane } from "./lib/architecturePane";
import { summarize } from "./lib/stepsSummary";
import { canExplain, FLAVOUR_LABEL, flavourState, savedMode, withFlavourNote, type Flavour } from "./lib/flavour";
import { NO_REVIEW, readReview, type ReviewSetting } from "./lib/reviewChain";
import { launchOf, migrateModeSettings, permissionsOf, PERMISSIONS_LABEL, WORKFLOW_LABEL, workflowOf, savedModeOf, type Permissions, type Workflow } from "./lib/workflow";
import { FileLinksProvider } from "./lib/fileLinks";
import { parseLocation } from "./lib/testRuns";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Hud, type HudEvent } from "./components/Hud";
import { HistoryPopover, type HistoryProject } from "./components/HistoryPopover";
import { Sidebar, SIDEBAR_DEFAULT, sidebarMemory } from "./components/Sidebar";
import { SidebarToggle } from "./components/SidebarToggle";
import { useFullScreen } from "./lib/fullScreen";
import { needsYou, openProjects, sidebarProjects } from "./lib/sidebar";
import { windowDesk } from "./lib/desk";
import { NO_DESKS, openOn } from "./lib/desks";
import { timelineEvents } from "./lib/timeline";
import { deskInbox } from "./lib/deskBoard";
import { useDeskStatus } from "./lib/deskStatus";
import { loadTeams, saveTeams, teamOfRepo, useLinearWork, type TeamChoice } from "./lib/linear";
import { phoneWork } from "./lib/phoneWork";
import { actFor, chatBranch, phonePulls, pullMessage, pullTarget, type PullAct, type PullChat } from "./lib/pulls";
import { markStepSent, stepMessage, stepSentTo, targetFor, unknownViewer, withLinear, yourWork } from "./lib/yourWork";
import { anythingWorking } from "./lib/awake";
import { useHeavyWaiting } from "./lib/heavyTurns";
import { useRoutines } from "./lib/useRoutines";
import { type Routine, routineTitle } from "./lib/routines";
import { checkItems, type InboxItem, inboxItems } from "./lib/inbox";
import { useTeamGuards } from "./lib/teamGuards";
import { PlanPaused } from "./components/PlanPaused";
import { usePeek, useSlidOut } from "./lib/peek";
import { still } from "./lib/still";
import { storyKeyOf } from "./lib/story";
import { MessageInput } from "./components/MessageInput";
import { RecapLine, useRecap } from "./components/RecapLine";
import { batchOf, disown, highestImage, IMAGES_MAX, imagesIn, nextImage, picturesIn, renumbered, withTokens, type PastedImage } from "./lib/images";
import { type DropPoint, insertPaths, isPicturePath, type LateDrop, lateNote, onFileDrop, readDrop } from "./lib/drop";
import { fetchSent, keepSent } from "./lib/sentPictures";
import type { Resent, SentWith } from "./components/ChatStream";
import { draftKey, loadKeptPictures, picturesSignature, picturesToKeep, saveKeptPictures, type KeptPictures } from "./lib/draftPictures";
import { describeInput, docksInPlaceOfBox, PermissionCard } from "./components/PermissionCard";
import { DockedPrompt } from "./components/QuestionCard";
import { ReviewPanel } from "./components/ReviewPanel";
import { fixNowMessage, type DiffComment } from "./lib/diffComments";
import { ReviewDiffsProvider } from "./lib/reviewDiffs";
import { ShipDialog } from "./components/ShipDialog";
import { PrChecksDialog } from "./components/PrChecksDialog";
import { settingFor as prSettingFor, type PrSetting } from "./lib/prChecks";
import { usePrChecks } from "./lib/usePrChecks";
import { SetupScreen } from "./components/SetupScreen";
import { Welcome } from "./components/Welcome";
import { RestoreCard } from "./components/RestoreCard";
import { agentSessionsOf, chatsToSave, clearRestoreAfterUpdate, currentFolder, loadSaved, markRestoreAfterUpdate, restoreAfterUpdatePending, restorable, save, savedChatOf, savedReadOnly, screenFirst, startsNow, sessionModesToSave, toCurrentFolders, withOffered, withoutGone, type SavedChat } from "./lib/restore";
import { BOTH_PANES, SplitPane } from "./components/SplitPane";
import { TopBar } from "./components/TopBar";
import { ThreadsBar } from "./components/ThreadsBar";
import { ThreadHeader } from "./components/ThreadHeader";
import { useThreadShortcuts } from "./lib/useThreadShortcuts";
import { followsLead, lineOf, useThreadAccounts } from "./lib/threadAccounts";
import { openFolders, useThreadSpace } from "./lib/threadSpace";
import { PAUSED_REFUSAL } from "./lib/autoTurns";
import { AutoPausedBar } from "./components/AutoPausedBar";
import { keepSlot, lastSlot } from "./lib/threadIds";
import { ThreadLinksProvider, useThreadIds } from "./lib/threadLinks";
import { hasThreads, parentOf, parkedToSeed, restKey, threadsOf, visibleProposals } from "./lib/threads";
import { coordinatorMoves, type CoordinatorMove } from "./lib/coordinatorMoves";
import { ChatStoreContext, createChatStore, NodeActionsContext, type NodeActions } from "./lib/canvasContext";
import { windowKey, windowOf, withEndpointWindows } from "./lib/contextShare";
import { lostText, teamMain } from "./lib/orchestraView";
import { ProjectSetupContext, pushProjectSetups, runCommandOf, type ProjectSetup, type SetupByFolder } from "./lib/projectSetup";
import { NO_HOOKS, readHooks, type HookTable, type ProjectHooks } from "./lib/chatHooks";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { ProjectSetupDialog } from "./components/ProjectSetupDialog";
import { RunPanel } from "./components/RunPanel";
import { SetupNotice } from "./components/SetupNotice";
import { GoneThreadPane, ThreadPane, type PaneActions } from "./components/ThreadPane";
import { focusPane, keyPane, keysToMain, paneAt, type Pane } from "./lib/pane";
import "./styles.css";

/** How many `name` steps have finished, subagents' included. */
/** Commands the user ran from the chat box that have ended. */
const shellsDone = (items: ChatItem[]) => items.filter((it) => it.type === "shell" && it.status !== "running").length;

function countFinished(items: ChatItem[], name: string): number {
  return items.reduce((n, it) => (it.type === "tool" ? n + (it.name === name && it.status !== "running" ? 1 : 0) + countFinished(it.children, name) : n), 0);
}

/** What an empty Step-by-step chat's box asks, for the flavour picked (or none yet). */
const heroPlaceholder = (agent: string): Record<Flavour | "none", string> => ({
  none: `What are you working on? ${agent} suggests how to go about it`,
  build: "What should we build, step by step?",
  review: "Which change? e.g. Review PR 128, or Review my branch",
  debug: "What's going wrong, and when?",
  architecture: "What should be designed? A feature, a fix, or e.g. PR 128",
});

/** The chat whose merge cards include `worker`'s: its main agent's, even if the worker's own chat has been closed. */
function mergeOwner(chats: { slots: Record<string, { proposals: { worker: string }[] }> }, worker: string): string | undefined {
  return Object.keys(chats.slots).find((slot) => chats.slots[slot].proposals.some((p) => p.worker === worker));
}

/**
 * What a restored chat was in an orchestra. A worker is reopened under its main agent once that has finished opening
 * (`parentReady`), so the backend knows the main agent by the time it adopts the worker.
 */
type TeamRole =
  | { role: "main"; review?: ReviewSetting; coordinator?: boolean }
  | { role: "worker"; parent: string; name: string; branch: string | null; base: string | null; isolation: "worktree" | "shared"; readOnly?: boolean; hidden?: boolean; model?: string; parentReady?: Promise<boolean>; adopted?: boolean; resolved?: number };

const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e));

// A stable empty list, so a chat with no skills loaded yet doesn't hand the composer a new one each render.
const NO_SKILLS: SkillEntry[] = [];
// The chat on screen, a thread's box beside it and what docks in their place: each drawn again only when what it shows
// changes, so a word streaming into one chat draws nothing of the other (lib/still.tsx).
const Chat = still(ChatView, ["testRunFor"]);
const Steps = still(StepsView, ["testRunFor"]);
const Box = still(MessageInput);
const Docked = still(PermissionCard);
/** The line over the chat's box. It follows its threads, which the box around it need not be drawn again for. */
const OverBox = createContext<ReactNode>(null);
const AboveBox = () => <>{useContext(OverBox)}</>;

/** A new chat's first message: what the user typed, or (`click`) words Lantern wrote or passes on, sent by their click. */
type Opener = string | { click: string };

/** How long a finished chat has to go on by itself, or others to finish with it, before its notification. */
const FINISH_SETTLE_MS = 4000;

/** What the sidebar draws at the end of the page, outside its card: its menus, the list of what needs you, the rename box. */
const SIDEBAR_FLOATS = ".sb-menu, .inbox-menu, .sb-rename";

export default function App() {
  // What older Lanterns saved per project (one mode, Step by step's own auto-approve, how a team ran) becomes the two
  // settings below, before anything reads them.
  useState(() => migrateModeSettings(localStorage));
  // Remembered across launches: each project's last Permissions (Ask or Auto) and Workflow (a project in Step by step stays
  // there; another stays a chat; a Team is not remembered, the next chat in the project starts as a chat). They are what a
  // new chat in the project starts with.
  const [permissionsBy, setPermissionsBy] = usePersistentState<Record<string, Permissions>>("settings.permissionsByFolder", {});
  const [workflowBy, setWorkflowBy] = usePersistentState<Record<string, Workflow>>("settings.workflowByFolder", {});
  // The text the user keeps for each project (Project notes): every chat started in it afterwards is told it. It is Lantern's
  // own, never written into the project's files.
  const [notesBy, setNotesBy] = usePersistentState<Record<string, string>>("settings.projectNotes", {});
  // The project whose notes are being edited.
  const [editingNotes, setEditingNotes] = useState<string | null>(null);
  const permissionsFor = (folder: string): Permissions => (permissionsBy[folder] === "auto" ? "auto" : "ask");
  // `lead`: a chat coming back with threads, which stays a Chat whatever the project's Workflow is now.
  const launchFor = (folder: string, lead = false) => launchOf(permissionsFor(folder), !lead && workflowBy[folder] === "steps" ? "steps" : "chat");
  // Each session's own mode, so reopening one from History brings back the mode it was in, not the folder's latest.
  // Saved as strings: older ones can name modes that are gone (see savedMode).
  const [sessionModes, setSessionModes] = usePersistentState<Record<string, string>>("settings.modeBySession", {});
  // The conversations of agents (workers of a team): they belong to their team, so the past chats never list them.
  const [agentSessions, setAgentSessions] = usePersistentState<string[]>("session.agentIds", []);
  const [lastFolder, setLastFolder] = usePersistentState<string | null>("settings.lastFolder", null);
  // The folders recorded as moved (null until read): a chat saved in the old place reopens in the new one.
  const [moves, setMoves] = useState<RelocationEntry[] | null>(null);
  const refreshMoves = () => api.relocationsList().then(setMoves, () => setMoves((m) => m ?? []));
  useEffect(() => {
    refreshMoves();
  }, []);
  const here = (folder: string) => currentFolder(folder, moves ?? []);
  // Each folder's sent prompts, for ↑ in the box (see MessageInput). Kept per folder, newest last.
  const [promptsBy, setPromptsBy] = usePersistentState<Record<string, string[]>>("settings.promptHistory", {});
  const [model, setModel] = usePersistentState<string | null>("settings.model", null);
  // Thinking effort (--effort); null = Claude Code's default. App-wide, like the model.
  const [effort, setEffort] = usePersistentState<string | null>("settings.effort", null);
  const [defaultModel, setDefaultModel] = usePersistentState<string | null>("settings.defaultModel", null);
  const [modelIds, setModelIds] = usePersistentState<Record<string, string>>("settings.modelIds", {});
  // Each model's context window as last reported, so the meter can show a percentage before a turn reports one.
  const [windows, setWindows] = usePersistentState<Record<string, number>>("settings.contextWindows", {});
  // Preset presets (which models do what), the one each folder starts with, and each session's, like modes.
  const [savedPresets, setSavedPresets] = usePersistentState<Preset[]>("settings.harnessPresets", BUILT_IN.slice(1));
  const presets = presetsOf(savedPresets);
  const [presetByFolder, setPresetByFolder] = usePersistentState<Record<string, string>>("settings.harnessByFolder", {});
  // What each project runs in a new agent's worktree before it starts, and its Run command (see lib/projectSetup.ts).
  const [setupBy, setSetupBy] = usePersistentState<SetupByFolder>("settings.projectSetupByFolder", {});
  const [presetBySession, setPresetBySession] = usePersistentState<Record<string, string>>("settings.harnessBySession", {});
  // The worktree each session was put in (enter_worktree, or the Changes pane's picker), which it goes back to when it wakes.
  const [worktreeBySession, setWorktreeBySession] = usePersistentState<Record<string, string>>("settings.worktreeBySession", {});
  // Which agent CLI each project's new chats start on (absent: Claude Code, as before there was a choice), and each session's
  // when it isn't Claude's. The model and effort of every provider but Claude, whose own are the app-wide ones above.
  const [providerByFolder, setProviderByFolder] = usePersistentState<Record<string, string>>("settings.providerByFolder", {});
  const [providerBySession, setProviderBySession] = usePersistentState<Record<string, string>>("settings.providerBySession", {});
  // The Claude accounts added in Settings → Accounts, which account each project's new chats start on, each session's (to reopen it
  // on the same login), and each open chat's own. Absent or "" is the default login.
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountByFolder, setAccountByFolder] = usePersistentState<Record<string, string>>("settings.accountByFolder", {});
  const [accountBySession, setAccountBySession] = usePersistentState<Record<string, string>>("settings.accountBySession", {});
  const [accountBySlot, setAccountBySlot] = useState<Record<string, string>>({});
  // The usage events are heard by a listener made once: it reads each chat's account from here.
  const accountBySlotRef = useRef(accountBySlot);
  accountBySlotRef.current = accountBySlot;
  // A thread runs on its coordinator's account (the backend starts it there, and won't move it on its own), but for one that hasn't
  // followed it to another yet (`threadAccounts`). Each thread's coordinator, read by the listener above too.
  const leadOfRef = useRef<Record<string, string>>({});
  const accountSlot = (slot: string) => leadOfRef.current[slot] ?? slot;
  useEffect(() => setAccountNames(accounts), [accounts]);
  useEffect(() => {
    api.listAccounts().then((list) => {
      setAccounts(list);
      // A project whose new chats started on an account that is gone (a list that was lost, say) goes back to the default login.
      const known = (id: string) => !id || list.some((a) => a.id === id);
      if (!Object.values(accountByFolder).every(known)) setAccountByFolder(Object.fromEntries(Object.entries(accountByFolder).filter(([, id]) => known(id))));
    }, () => {});
  }, []);
  const [providerPrefs, setProviderPrefs] = usePersistentState<Record<string, { model: string | null; effort: string | null }>>("settings.providerPrefs", {});
  const prefsOf = (id: string) => {
    if (id === CLAUDE) return { model, effort };
    const saved = providerPrefs[id] ?? { model: null, effort: null };
    if (!isGateway(id)) return saved;
    // An endpoint has no default model: a chat on it is on the one chosen if it still lists it, else its first.
    const models = providers.list.find((p) => p.id === id)?.models ?? [];
    return { model: saved.model && models.includes(saved.model) ? saved.model : (models[0] ?? null), effort: null };
  };
  // General: which events are told about (and paused), the theme and the text size.
  const [notifyPrefs, setNotifyPrefs] = usePersistentState<NotifyPrefs>(NOTIFY_KEY, NOTIFY_DEFAULTS);
  // Keep the Mac from idle sleep while anything works (see anythingWorking); anything but off means on.
  const [keepAwakeSaved, setKeepAwake] = usePersistentState<boolean>("settings.keepAwake", true);
  const keepAwake = keepAwakeSaved !== false;
  const [heavyTurnsSaved, setHeavyTurns] = usePersistentState<boolean>("settings.heavyTurns", true);
  const heavyTurns = heavyTurnsSaved !== false;
  const [heavyTurnsError, setHeavyTurnsError] = useState<string | null>(null);
  // Where the Mac can't change it the switch goes back, so it never says what isn't so.
  const sendHeavyTurns = useCallback(
    (on: boolean) => {
      setHeavyTurnsError(null);
      api.setHeavyTurns(on).catch((e) => {
        setHeavyTurns(!on);
        setHeavyTurnsError(String(e));
      });
    },
    [setHeavyTurns],
  );
  const changeHeavyTurns = (on: boolean) => {
    setHeavyTurns(on);
    sendHeavyTurns(on);
  };
  // The saved choice is told once, at start.
  const savedHeavyTurns = useRef(heavyTurns);
  useEffect(() => sendHeavyTurns(savedHeavyTurns.current), [sendHeavyTurns]);
  const [savedTheme, setTheme] = usePersistentState<ThemeId>("settings.theme", readTheme());
  // What was saved may be anything (storage is editable, and a theme may have gone): only a known theme is used.
  const theme = isThemeId(savedTheme) ? savedTheme : "system";
  const [textSize, setTextSize] = usePersistentState<TextSize>("settings.textSize", "default");
  const [savedShade, setDarkShade] = usePersistentState<DarkShade>("settings.darkShade", readDarkShade());
  const darkShade = isDarkShade(savedShade) ? savedShade : "warm";
  const [savedColors, setColors] = usePersistentState<PaletteId>("settings.palette", readPalette());
  const colors = isPalette(savedColors) ? savedColors : "paper";
  useEffect(() => applyTheme(theme, textSize, darkShade, colors), [theme, textSize, darkShade, colors]);
  // Each open chat's preset.
  const [presetBySlot, setPresetBySlot] = useState<Record<string, string>>({});
  // The Permissions a paired phone last put each chat on, so that they aren't taken for the project's own choice.
  const phoneMode = useRef<Record<string, Permissions>>({});
  // And the Workflow a phone last put each chat on, likewise.
  const phoneFlow = useRef<Record<string, Workflow>>({});
  // Every open chat. The one on screen is `active`; the others keep running in the background.
  const [chats, dispatchChats] = useReducer(chatsReducer, undefined, () => initialChats({ ...initialState, ...(lastFolder ? { mode: launchFor(lastFolder).mode, autoApprove: launchFor(lastFolder).autoApprove } : {}) }));
  // The chats as they are now, for what runs later than the render that started it (a coordinator's first moments).
  const latestChats = useRef(chats);
  latestChats.current = chats;
  // (Only one that follows it: under a coordinator on another provider a thread is on its own account.)
  leadOfRef.current = Object.fromEntries(Object.entries(chats.agents).flatMap(([slot, a]) => (followsLead(chats, slot) ? [[slot, a.parent]] : [])));
  const accountName = (id: string) => (id ? (accounts.find((a) => a.id === id)?.name ?? "another account") : "the default login");
  // The threads that haven't followed their coordinator to another account yet: busy ones, until they are done.
  const threadAccounts = useThreadAccounts({
    chats,
    latestChats,
    leadAccount: (thread) => accountBySlotRef.current[accountSlot(thread)] ?? "",
    name: accountName,
    onMoved: (slot) => dispatchChats({ type: "in", slot, action: { type: "claude_replaced" } }),
    say: (lead, words) => dispatchChats({ type: "in", slot: lead, action: { type: words.failed ? "failed" : "notice", text: words.text } }),
  });
  /** The account a chat's claude is on: "" for the default login, undefined when it isn't known (a chat not opened since launch, on none saved). */
  const accountOf = (slot: string): string | undefined => {
    const on = accountSlot(slot);
    const sid = chats.slots[on]?.sessionId;
    return threadAccounts.behind[slot]?.on ?? accountBySlot[on] ?? (sid ? accountBySession[sid] : undefined);
  };
  const active = chats.active;
  const state = chats.slots[active];
  // A thread open in the side panel, beside the chat that started it: which one, per chat (null: back on the list). Only a
  // thread of the chat on screen, so one chat is never on both sides.
  const [openThreadBy, setOpenThreadBy] = useState<Record<string, string | null>>({});
  const opened = openThreadBy[active];
  const paneThread = opened && chats.slots[opened] && chats.agents[opened]?.parent === active ? opened : null;
  // Closed or removed while it was open: the panel says so under its name, rather than going back to the list by itself.
  const goneThread = opened && !chats.slots[opened] ? opened : null;
  const paneNames = useRef<Record<string, string>>({});
  if (paneThread) paneNames.current[paneThread] = chats.agents[paneThread].name;
  // The thread open beside each chat, by their conversations' ids, so a restart brings it back (never the focus with it).
  const [besideSessions, setBesideSessions] = usePersistentState<Record<string, string>>("ui.threadBesideBySession", {});
  const toRestore = useRef(besideSessions);
  useEffect(() => {
    let next = besideSessions;
    for (const [lead, thread] of Object.entries(openThreadBy)) {
      const from = chats.slots[lead]?.sessionId;
      const to = thread ? chats.slots[thread]?.sessionId : null;
      // Not known yet (it is still waking): what is saved stands.
      if (!from || (thread && chats.slots[thread] && !to) || (next[from] ?? null) === (to ?? null)) continue;
      next = { ...next };
      if (to) next[from] = to;
      else delete next[from];
    }
    if (next !== besideSessions) setBesideSessions(next);
  }, [openThreadBy, chats.slots]);
  useEffect(() => {
    if (!Object.keys(toRestore.current).length) return;
    for (const [lead, s] of Object.entries(chats.slots)) {
      const wanted = s.sessionId ? toRestore.current[s.sessionId] : undefined;
      const thread = wanted && Object.keys(chats.agents).find((t) => chats.agents[t].parent === lead && chats.slots[t]?.sessionId === wanted);
      if (!thread) continue;
      delete toRestore.current[s.sessionId!];
      setOpenThreadBy((all) => (all[lead] === undefined ? { ...all, [lead]: thread } : all));
    }
  }, [chats.slots, chats.agents]);
  // The one actually drawn (the panel open, on its Threads tab): that one is read, kept awake, and not asked about twice.
  const [paneShown, setPaneShown] = useState<string | null>(null);
  const latestShown = useRef(paneShown);
  latestShown.current = paneShown;
  const [paneWide, setPaneWide] = useState(false);
  const paneFocus = useRef(false);
  // The push to a thread and back from it, once each; where it was opened from, for the focus to go back to.
  const [paneMotion, setPaneMotion] = useState<"push" | "pop" | null>(null);
  const openedFrom = useRef<Record<string, "line" | "row">>({});
  const returnTo = useRef<string | null>(null);
  // Every project's chats, as a paired phone's Desk feed and Your work see them (lib/desks.ts); the Mac has no Desk of its own.
  const desks = NO_DESKS;
  // Every chat's state, for what reads one chat alone (a thread's merge card, the Threads line), so it redraws for that chat only.
  const [chatStore] = useState(createChatStore);
  chatStore.assign(chats.slots);
  useLayoutEffect(() => chatStore.notify(), [chats.slots, chats.agents, chatStore]);
  const reopened = useRef(false);
  // This launch follows a restart to update, which asked for the chats back: they are restored by themselves, not offered.
  // The window's own restart marks it in storage; a restart that bypassed the window (a swap script) leaves a file, read once here.
  const [restoringAfterUpdate, setRestoringAfterUpdate] = useState(restoreAfterUpdatePending);
  const [markerChecked, setMarkerChecked] = useState(false);
  useEffect(() => {
    api.takeRestoreMarker().then(
      (asked) => {
        if (asked) setRestoringAfterUpdate(true);
        setMarkerChecked(true);
      },
      () => setMarkerChecked(true),
    );
  }, []);
  // The offered agents whose worktrees are gone have been left out (nothing to check counts as checked).
  const [goneChecked, setGoneChecked] = useState(false);
  // Counted on from the last launch's, so no chat ever gets an id an old message means another by (a dev build starts again).
  const slotSeq = useRef(0);
  if (!slotSeq.current) slotSeq.current = import.meta.env.DEV ? 1 : lastSlot();
  const newSlot = () => {
    const n = ++slotSeq.current;
    if (!import.meta.env.DEV) keepSlot(n);
    return `s${n}`;
  };
  // Each chat's unsent text, so switching away and back doesn't lose it. A ref: typing needn't re-render the app.
  const drafts = useRef<Record<string, string>>({});
  // And the pictures pasted into it, by their `[Image #n]`: in memory only (a draft saved for a restart keeps its text).
  // How many pictures are on their way to each chat's box, and the box on screen that takes the ones an earlier box was
  // reading.
  const addingBy = useRef<Record<string, number>>({});
  // The chat whose box has a picture open large (one at most: the viewer is a window over the page).
  const [viewingIn, setViewingIn] = useState<string | null>(null);
  const boxes = useRef<Record<string, (late: LateDrop) => void>>({});
  // What a drop couldn't add while its chat had no box on screen, for the next one to say.
  const lateNotes = useRef<Record<string, string>>({});
  const draftImages = useRef<Record<string, Record<number, PastedImage>>>({});
  /** What tells an unsaved chat's pictures from another's (see draftKey), by slot. */
  const draftIds = useRef<Record<string, string>>({});
  // Those of unsent text as they were kept for this launch (see lib/draftPictures.ts); null until they are read.
  const keptPictures = useRef<KeptPictures | null>(null);
  const [keptLoad] = useState(() => loadKeptPictures().then((kept) => (keptPictures.current = kept)));
  // How to start a chat again when its start failed: claude never got far enough to be restarted (see the banner).
  const relaunch = useRef<Record<string, () => void>>({});
  // Counts each chat's starts, so one that was cancelled can tell its late answer is stale.
  const startGen = useRef<Record<string, number>>({});
  // The chats being woken from sleep (see Status): until their history is back they have no messages, but aren't empty chats to close.
  const waking = useRef(new Set<string>());
  // Whether the right pane is hidden, per project like the mode. The old app-wide setting is the default.
  const [collapsedDefault, setCollapsedDefault] = usePersistentState("review.collapsed", false);
  const [collapsedBy, setCollapsedBy] = usePersistentState<Record<string, boolean>>("review.collapsedByFolder", {});
  const reviewCollapsed = (state.folder ? collapsedBy[state.folder] : undefined) ?? collapsedDefault;
  // The panel over the whole window, the chat behind it (not while it is put away).
  const wide = paneWide && !reviewCollapsed && !!state.folder;
  useEffect(() => {
    if (reviewCollapsed) setPaneWide(false);
  }, [reviewCollapsed]);
  // Another chat on screen is a chat to look at: never one behind a full-width panel.
  useLayoutEffect(() => setPaneWide(false), [active]);
  // What is out of sight keeps no focus (the chat behind is inert too): the keys go to the thread's box.
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (!wide || (at && at !== document.body && !at.closest(".split-left"))) return;
    if (at instanceof HTMLElement) at.blur();
    document.querySelector<HTMLTextAreaElement>("[data-pane=side] .composer textarea")?.focus();
  }, [wide]);
  const setReviewCollapsed = (collapsed: boolean) => {
    if (state.folder) setCollapsedBy({ ...collapsedBy, [state.folder]: collapsed });
    else setCollapsedDefault(collapsed);
  };
  const [splitRatio, setSplitRatio] = usePersistentState("review.ratio", 0.5);
  // The Changes pane's filter: everything this chat changed, or only what the last turn changed.
  const [changeScope, setChangeScope] = usePersistentState<ChangeScope>("review.scope", "session");
  const [turnFiles, setTurnFiles] = useState<ChangedFile[]>([]);
  // The agent whose branch a merge card asked to see in Changes, and the base to compare it with (null: Lantern finds it);
  // `key` brings the Changes tab up each time.
  const [branchPeek, setBranchPeek] = useState<{ slot: string; base: string | null; key: number } | null>(null);
  // Review comments on diff lines, kept for each chat while the app runs (a worker's branch review is its own chat's).
  const [diffComments, setDiffComments] = useState<Record<string, DiffComment[]>>({});
  // The findings of the Review page on screen, for the Changes pane's diff (the chat they came from: only that one shows them).
  const [pageFindings, setPageFindings] = useState<{ slot: string; findings: PageFindings | null } | null>(null);
  // Step-by-step mode shows the conversation as pages; the page on screen picks the turn whose changes the Changes pane
  // shows.
  const [pageRange, setPageRange] = useState<{ from: number; to: number } | null>(null);
  // A file mentioned in Claude's text: in Changes if this chat changed it, otherwise the Files preview at the line.
  const [openRequest, setOpenRequest] = useState<{ path: string; line: number | null; key: number } | null>(null);
  // A thread's own files, in the Files tab in place of the chat's, from a link in the thread beside it.
  const [threadFiles, setThreadFiles] = useState<{ lead: string; slot: string; path: string; line: number | null; key: number } | null>(null);
  const openMention = (path: string, line: number | null) => {
    setThreadFiles(null);
    setReviewCollapsed(false);
    setOpenRequest({ path, line, key: Date.now() });
  };

  // ⌘P and ⌘⇧F: the Files tab's search, for file names or text, with the right pane shown.
  const [searchKey, setSearchKey] = useState<{ mode: "files" | "text"; key: number } | null>(null);
  const openSearch = (mode: "files" | "text") => {
    setThreadFiles(null);
    setReviewCollapsed(false);
    setSearchKey({ mode, key: Date.now() });
  };
  useAction("find-file", () => openSearch("files"), !!state.folder);
  useAction("search-files", () => openSearch("text"), !!state.folder);
  // ⌘F: find in the file the right pane shows (Monaco's find bar), from anywhere in the window.
  useAction("find-in-file", () => void openFind(), !reviewCollapsed);
  // Per chat: which failed steps the title bar's count was cleared for.
  const [clearedFailures, setClearedFailures] = useState<Record<string, string>>({});
  // A test run the chat asked the right pane to show.
  const [focusRun, setFocusRun] = useState<{ id: string; key: number } | null>(null);
  // A thread's own test runs, in the Tests tab in place of the chat's, from a run in the thread beside it.
  const [threadTests, setThreadTests] = useState<{ lead: string; slot: string; id: string; key: number } | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  // The backend checks the user's limit on agents running at once: it learns it from here.
  useEffect(() => {
    void pushAgentLimit();
    void pushAutoMergeTests();
    void pushRestorePoints();
    // The menu bar item is built by the backend from the user's choice: it learns it from here.
    void pushMenuBar();
  }, []);
  // The backend runs a project's setup in a new worktree, and its Run command: it learns both from here, at launch and on every save.
  useEffect(() => {
    void pushProjectSetups(setupBy);
  }, [setupBy]);
  // The pre- and post-hook (Settings → Hooks): the same for every project, and a project's own in place of them. The backend
  // applies them where a message goes out and a turn ends: it learns them from here, at launch and on every change.
  const [hooksAll, setHooksAll] = usePersistentState<Pick<HookTable, "pre" | "post">>("settings.chatHooks", { pre: NO_HOOKS.pre, post: NO_HOOKS.post });
  const [hooksBy, setHooksBy] = usePersistentState<Record<string, ProjectHooks>>("settings.chatHooksByFolder", {});
  const chatHooks = useMemo(() => readHooks({ ...hooksAll, projects: hooksBy }), [hooksAll, hooksBy]);
  useEffect(() => {
    api.setChatHooks(chatHooks).catch(() => {});
  }, [chatHooks]);
  // When each chat's last turn ended, for the title bar's "Done | Today at 19:22".
  const [finishedAt, setFinishedAt] = useState<Record<string, Date>>({});
  // The pop-up shown when the chat on screen finishes a turn.
  const [hud, setHud] = useState<HudEvent | null>(null);
  // A newer Lantern, downloaded and ready; `updateLater`: the user chose to take it when they quit.
  const [update, setUpdate] = useState<{ version: string } | null>(null);
  const [updateLater, setUpdateLater] = useState(false);
  // Where updating has got to (looking, downloading, installing), and the version that's running. `installStarted`
  // bridges the moment between clicking Update and the backend saying it has begun.
  const updates = useUpdateState();
  const [installStarted, setInstallStarted] = useState(false);
  const installing = installStarted || isInstalling(updates.state);

  // Actions for one chat. Async results always go to the chat that asked, even if another is on screen by then.
  // The last error any chat showed is kept in memory for Help ▸ Report a Bug… (it's never saved).
  const lastError = useRef<string | null>(null);
  const to = (slot: string) => (action: Action) => {
    if (action.type === "failed" || action.type === "turn_failed" || action.type === "stop_failed") lastError.current = action.text;
    dispatchChats({ type: "in", slot, action });
  };
  const dispatch = to(active);

  const locate = (pathOverride: string | null) =>
    api.locateClaude(pathOverride).then(
      (path) => dispatch({ type: "claude_found", path }),
      (e) => dispatch({ type: "claude_missing", error: errText(e) }),
    );

  useEffect(() => {
    // Events from every chat are applied together once a frame, in the order they came: a chat that streams dozens a second
    // (or several at once, on the canvas) is drawn once for them, not once for each.
    const batch = batchPerFrame<{ slot: string; event: UiEvent }>((items) => {
      for (const { slot, event } of items) dispatchChats({ type: "in", slot, action: { type: "ui_event", event } });
    });
    const unlisten = api.onUiEvent((slot, event) => {
      // The plan's usage is the account's, not the chat's: kept once per Claude account (the chat's own, see `claudeKey`), for
      // the top bar and the canvas.
      const key = claudeKey(threadAccounts.behindRef.current[slot]?.on ?? accountBySlotRef.current[accountSlot(slot)]);
      if (event.kind === "provider_usage") setProviderUsage(event.usage.provider === "claude" ? { ...event.usage, provider: key } : event.usage);
      else if (event.kind === "plan_usage") setPlanUsage({ used: event.used, resetsAt: event.resets_at }, key);
      else if (event.kind === "week_usage") setWeekUsage({ used: event.used, resetsAt: event.resets_at }, key);
      else {
        // A thread starts on its lead's preset (the backend starts it with the lead's settings), so its chat shows and keeps that one.
        if (event.kind === "agent_spawned") setPresetBySlot((all) => (all[slot] && !all[event.worker] ? { ...all, [event.worker]: all[slot] } : all));
        batch.push({ slot, event });
      }
    });
    locate(null);
    return () => {
      batch.flush();
      unlisten.then((stop) => stop());
    };
  }, []);

  // Threads that parked before this window knew their chat (it was opened or reloaded after): the event is only sent when it changes, so
  // the window asks whenever the set of chats changes, and a chat it has not made yet would drop what it is told.
  const slotIds = Object.keys(chats.slots).join("\n");
  useEffect(() => {
    if (!slotIds) return;
    let current = true;
    api.parkedThreads().then(
      (parked) => {
        if (!current) return;
        for (const slot of parkedToSeed(parked, slotIds.split("\n"))) dispatchChats({ type: "in", slot, action: { type: "ui_event", event: { kind: "thread_parked", parked: true } } });
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [slotIds]);

  // The update may have been found before this window was listening, so ask as well as listen. Its notes are kept for
  // the version that installs it, which shows them on its first launch.
  useEffect(() => {
    const offer = (u: UpdateInfo) => {
      rememberNotes(localStorage, u);
      setUpdate(u);
    };
    const unlisten = api.onUpdateReady(offer);
    api.updateStatus().then((u) => u && offer(u), () => {});
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);
  // "What's new in X" once after an update: the running version, if it's not the one this window last saw.
  const [whatsNew, setWhatsNew] = useState<{ version: string; notes: string | null } | null>(null);
  const showWhatsNew = (version: string) => setWhatsNew({ version, notes: notesFor(localStorage, version) });
  useEffect(() => {
    api.appVersion().then((running) => {
      const version = typeof running === "string" ? newVersionToShow(localStorage, running) : null;
      if (version) showWhatsNew(version);
    }, () => {});
  }, []);
  // "Lantern ▸ Check for Updates…": open the Updates page and look.
  useEffect(() => {
    const unlisten = api.onCheckForUpdates(() => {
      setSettingsAt("updates");
      updates.check();
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);
  // A menu bar item runs its action (the same one its shortcut runs). A folder in Open Recent opens as the folder
  // menu's pick does; the ref is read at the time of the pick, so it sees the chats as they are then.
  const pickRecent = useRef<(path: string) => void>(() => {});
  pickRecent.current = (path) => startFresh(path);
  useEffect(() => {
    const unlisten = api.onMenuAction((id) => runAction(id));
    const unlistenRecent = api.onOpenRecent((path) => pickRecent.current(path));
    return () => {
      unlisten.then((stop) => stop());
      unlistenRecent.then((stop) => stop());
    };
  }, []);

  // The chats routines started, by slot: each runs on the model its routine names (while it is on the standard preset), and is called "Routine: name".
  const routineSlots = useRef<Record<string, { name: string; model: string | null }>>({});
  // A chat a phone started on a model or effort of its own (New chat's Model): it keeps them, on Standard, whatever the provider's
  // own are, and a change to them in that chat is its alone. Every other chat on Standard follows its provider's.
  // A thread's too, once they are changed on it: whatever preset it is on, they are that thread's (`thread`), and they are kept by
  // its session, to show and restart it on them after Lantern was closed (the backend keeps what it runs on itself).
  const ownPrefs = useRef<Record<string, { model: string | null; effort: string | null; thread?: true }>>({});
  const [threadPrefs, setThreadPrefs] = usePersistentState<Record<string, { model: string | null; effort: string | null }>>("settings.threadPrefsBySession", {});
  const isThread = (slot: string) => !!chats.agents[slot] || !!ownPrefs.current[slot]?.thread;
  /** Thread `slot` runs on its own model and effort from now on, or (null) on its preset's again. */
  const setThreadOwn = (slot: string, prefs: { model: string | null; effort: string | null } | null) => {
    const session = chats.slots[slot]?.sessionId;
    if (prefs) ownPrefs.current[slot] = { ...prefs, thread: true };
    else delete ownPrefs.current[slot];
    if (session) {
      const { [session]: _was, ...rest } = threadPrefs;
      setThreadPrefs(prefs ? { ...rest, [session]: prefs } : rest);
    }
    redraw();
  };
  // (A ref, so a chat started now reads them at once; a change to them draws the window again.)
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // The agent CLIs a chat can run on: Claude Code, and each other that is installed. Until the backend answers (or when it
  // can't) there is only Claude Code, which is all a window with one provider ever shows.
  const [providerList, setProviderList] = useState<ProviderListing[] | null>(null);
  useEffect(() => {
    api.listProviders().then(setProviderList, () => setProviderList([]));
  }, []);
  useEffect(() => {
    const known = withEndpointWindows(windows, providerList ?? []);
    if (known !== windows) setWindows(known);
  }, [providerList]);
  const providers = useMemo(() => choicesOf(providerList && state.claudePath && !providerList.some((p) => p.id === CLAUDE) ? [{ id: CLAUDE, capabilities: CLAUDE_CAPABILITIES, binary: state.claudePath, models: ["opus", "sonnet", "haiku"] }, ...providerList] : providerList), [providerList, state.claudePath]);
  /** A provider the chat can start on: Claude Code always (the window has found it), another only while its CLI is installed. */
  const listingOf = (id: string) => providers.list.find((p) => p.id === id);
  const isAvailable = (id: string) => (id === CLAUDE && !!state.claudePath) || !!listingOf(id);
  const agentReady = !!state.claudePath || providers.list.some((p) => !!p.binary);
  useEffect(() => { if (agentReady && state.status === "setup") dispatch({ type: "agent_available" }); }, [agentReady, state.status]);
  /**
   * The program that starts a chat on provider `id`: Claude Code's, which the window found, for Claude and for every endpoint
   * (an endpoint is Claude Code sent elsewhere), but only while the endpoint is still set up: a chat on one that was deleted
   * is never started on Claude instead. Another provider's own program otherwise. None when it can't be started.
   */
  const binaryOf = (id: string) => (id === CLAUDE ? (state.claudePath ?? listingOf(id)?.binary) : isGateway(id) ? (listingOf(id) ? state.claudePath : undefined) : listingOf(id)?.binary);
  /** What a project's new chats run on: its choice, if that provider is still there. */
  const providerFor = (folder: string | null) => {
    const id = folder ? providerByFolder[folder] : undefined;
    return id && isAvailable(id) ? id : isAvailable(CLAUDE) ? CLAUDE : providers.list[0]?.id ?? CLAUDE;
  };
  /** The provider a chat is on and what it can do; Claude Code's until told otherwise. */
  const infoOf = (id: string): ProviderInfo | null => {
    const l = listingOf(id);
    return l ? { id: l.id, capabilities: l.capabilities } : null;
  };
  const configuredRef = useRef<(r: Parameters<Parameters<typeof api.onConversationConfigured>[0]>[0]) => void>(() => {});
  // A chat's provider, model or effort was changed in place (a phone's chat settings, or the provider chip on a chat with messages).
  configuredRef.current = (r) => {
    const before = providerIdOf(chats.slots[r.slot]?.provider);
    const h = presetOf(r.slot);
    to(r.slot)({ type: "provider_set", provider: r.provider });
    to(r.slot)({ type: "mode_changed", mode: r.mode, autoApprove: r.autoApprove });
    to(r.slot)({ type: "session_ready" });
    // (The backend says so itself: the window may have heard of the new provider before this.)
    const moved = r.moved ?? r.provider.id !== before;
    // Off Claude a chat has no account (the Mac drops it): the meter and the chip must not keep claiming one.
    if (moved && r.provider.id !== CLAUDE) setAccountBySlot((all) => ({ ...all, [r.slot]: "" }));
    if (isThread(r.slot)) {
      // A thread's choice is its own: neither the app's models nor its project's preset follow it.
      if (moved) setPresetBySlot((all) => ({ ...all, [r.slot]: DEFAULT_HARNESS }));
      return setThreadOwn(r.slot, { model: r.model, effort: r.effort });
    }
    if (moved) {
      // On another provider the backend dropped the preset's advisor and subagents: the chat is on Standard, which a preset
      // left behind would put back (wrongly) at its next restart. What it runs there is this chat's: the provider's own model and
      // effort (a phone's switch names neither) are left as they are.
      setPresetBySlot((all) => ({ ...all, [r.slot]: DEFAULT_HARNESS }));
      ownPrefs.current[r.slot] = { model: r.model, effort: r.effort };
      return redraw();
    } else if (h.id === DEFAULT_HARNESS && ownPrefs.current[r.slot]) {
      // A chat with its own model and effort keeps them its own.
      ownPrefs.current[r.slot] = { model: r.model, effort: r.effort };
      return redraw();
    } else if (h.id !== DEFAULT_HARNESS) {
      // On a preset, the change is this chat's, as at the Mac: it becomes Custom (the backend has already applied it, so
      // nothing restarts), and neither the app's own model nor the project's preset changes.
      if (r.model !== h.model || r.effort !== h.effort) {
        const custom = customOf(h, { model: r.model, effort: r.effort });
        setSavedPresets([...savedPresets.filter((c) => c.id !== CUSTOM_HARNESS), custom]);
        setPresetBySlot((all) => ({ ...all, [r.slot]: custom.id }));
      }
      return;
    }
    if (r.provider.id === CLAUDE) { setModel(r.model); setEffort(r.effort); }
    else setProviderPrefs({ ...providerPrefs, [r.provider.id]: { model: r.model, effort: r.effort } });
  };
  useEffect(() => {
    const off = api.onConversationConfigured((r) => configuredRef.current(r));
    return () => { off.then((f) => f()); };
  }, []);
  const capsOf = (slot: string) => capabilitiesOf(chats.slots[slot]?.provider);
  const caps = capabilitiesOf(state.provider);
  const recap = useRecap(active, { canRecap: caps.supports_recap !== false, idle: state.status === "idle", sessionId: state.sessionId ?? null, items: state.items.length }, state.folder, state.claudePath ?? null);
  const activeProvider = providerIdOf(state.provider);

  // The preset (which models do what) is Claude Code's: a provider with no advisor runs Standard, its own model and effort.
  const presetFor = (c: { supports_advisor: boolean }, id: string | undefined | null) => (c.supports_advisor ? findPreset(presets, id) : BUILT_IN[0]);
  const presetOf = (slot: string) => presetFor(capsOf(slot), presetBySlot[slot]);
  /** A launch on a provider with no Auto: Ask, whatever the Permissions asked for (what the backend caps to as well). */
  const onProvider = (l: { mode: Mode; autoApprove: boolean }, can: Capabilities) => (can.supports_auto_mode ? l : { mode: modeOn(l.mode, can), autoApprove: false });
  /**
   * What a chat runs with: its preset's models, or (Default) the model and effort chosen for its provider; a routine's chat on
   * Claude runs on the model its routine names. `provider`: the chat's, when it isn't in `chats` yet (it is being started). A
   * provider with no effort level is given none.
   */
  const settingsFor = (slot: string, h: Preset = presetOf(slot), provider: ProviderInfo | null = chats.slots[slot]?.provider ?? null) => {
    const id = providerIdOf(provider);
    const kept = ownPrefs.current[slot];
    const own = h.id === DEFAULT_HARNESS ? kept : undefined;
    const prefs = own ?? (id === CLAUDE && h.id === DEFAULT_HARNESS && slot in routineSlots.current ? { model: routineSlots.current[slot].model, effort } : prefsOf(id));
    // (A thread's are laid over its preset, whose advisor and subagents it keeps.)
    const s = { ...settingsOf(h, prefs), ...(kept?.thread ? { model: kept.model, effort: kept.effort } : {}) };
    return capabilitiesOf(provider).supports_effort ? s : { ...s, effort: null };
  };

  // Changes to a working chat's settings, waiting for it (lib/pendingSwitch.ts), from the Mac's menus or a phone. `phone`: a phone
  // asked for it, so Auto is checked against the Mac's setting again when it is applied, and it doesn't become the project's.
  const [switches, setSwitches] = useState<Record<string, Pending & { phone?: boolean }>>({});
  // A change picked at the Mac while the chat works, until it is answered: now, once it finishes, or not at all.
  const [askSwitch, setAskSwitch] = useState<{ slot: string; change: Change } | null>(null);
  /** `change`: Step by step's Permissions and Workflow Team, when this restart is what sets them (see `launchOf`); else the chat keeps its own. */
  const restart = (slot: string, mode: Mode, withEffort: string | null = settingsFor(slot).effort, change: { autoApprove?: boolean; team?: boolean } = {}) => {
    to(slot)({ type: "restarting" });
    api.restartSession(slot, mode, withEffort, (change.autoApprove ?? chats.slots[slot]?.autoApprove ?? false) && capsOf(slot).supports_auto_mode, change.team ?? null).then(() => to(slot)({ type: "session_ready" })).catch((e) => to(slot)({ type: "failed", text: errText(e) }));
  };

  // If Stop made claude exit instead of just ending the turn, resume the session. Not for a chat a change waits for: applying it
  // restarts claude with the new settings (see `switches`), and a resume here would race it with the old ones.
  useEffect(() => {
    for (const [slot, s] of Object.entries(chats.slots)) if (s.status === "ended" && s.stopRequested && !switches[slot]) restart(slot, s.mode);
  }, [chats.slots, switches]);

  // Removes a chat and closes its claude. The reducer never removes the chat on screen, so after a switch this is
  // safe for the chat left behind, even though `active` here still names it.
  const forget = (slot: string, agent = false) => {
    dispatchChats({ type: agent ? "close_agent" : "remove", slot });
    delete ownPrefs.current[slot];
    delete drafts.current[slot];
    delete draftImages.current[slot];
    delete draftIds.current[slot];
    delete lateNotes.current[slot];
    delete relaunch.current[slot];
    api.closeSession(slot).catch(() => {});
  };

  /**
   * Leaving a chat keeps it open (running or not) so switching back is instant; only an empty chat with nothing typed
   * is closed (one still reading a drop isn't empty yet). Open chats are closed from the sidebar.
   */
  const leave = (slot: string) => {
    const s = chats.slots[slot];
    if (!s || s.items.length > 0 || isBusy(s) || drafts.current[slot]?.trim() || (addingBy.current[slot] ?? 0) > 0 || s.status === "asleep" || waking.current.has(slot)) return;
    // A thread, or a chat that started threads (an empty one can, from New Thread), stays: they report to each other.
    if (chats.agents[slot] || Object.values(chats.agents).some((a) => a.parent === slot)) return;
    forget(slot);
  };

  // Gives up on a start that never answers: whatever it says later is ignored, and the banner offers another go.
  const cancelStart = (slot: string) => {
    startGen.current[slot] = (startGen.current[slot] ?? 0) + 1;
    api.closeSession(slot).catch(() => {});
    to(slot)({ type: "failed", text: `${agentName(chats.slots[slot]?.provider)} didn't start.` });
  };

  /**
   * Closes chats from the sidebar, the one on screen too: the app then goes to another chat (a project's, else any), or
   * to the start screen when none is left. Asking whether to stop something that is working is the sidebar's job.
   */
  const closeChats = (asked: string[]) => {
    // Closing a coordinator leaves the chats the user moved under it open, as chats of their own again.
    const released = asked.filter((slot) => chats.agents[slot]?.adopted && asked.includes(chats.agents[slot].parent));
    const slots = asked.filter((slot) => !released.includes(slot));
    if (released.length) dispatchChats({ type: "release", slots: released });
    dispatchChats({ type: "close", slots, fresh: newSlot() });
    for (const slot of slots) {
      delete drafts.current[slot];
      delete draftImages.current[slot];
      delete draftIds.current[slot];
      delete lateNotes.current[slot];
      delete relaunch.current[slot];
      api.closeSession(slot).catch(() => {});
    }
  };

  const switchTo = (slot: string) => {
    setPaneWide(false);
    if (slot === active || !chats.slots[slot]) return;
    keysToMain();
    dispatchChats({ type: "activate", slot });
    leave(active);
    const folder = chats.slots[slot].folder;
    if (folder) setLastFolder(folder);
  };
  // Back (the title bar's arrow, ⌘[): the chats shown before this one, newest first, those still open.
  const chatHistory = useChatHistory(active, (slot) => !!chats.slots[slot], (slot) => switchTo(slot));
  const goBack = chatHistory.canGoBack ? chatHistory.goBack : undefined;
  useAction("go-back", () => goBack?.(), !!goBack);

  /**
   * The chat to start something new in: the one on screen if it's still empty, otherwise a new one (and the current
   * chat is left: kept in the background if busy, closed if not). A chat that is still starting isn't reused: its start
   * is on its way, and a second one would race it.
   */
  const takeSlot = (): string => {
    if (state.items.length === 0 && !isBusy(state) && state.status !== "starting" && state.status !== "asleep") return active;
    const slot = newSlot();
    dispatchChats({ type: "add", slot });
    dispatchChats({ type: "activate", slot });
    leave(active);
    return slot;
  };

  // `quiet`: reopening the remembered project at launch; if that fails (e.g. the folder is gone), just forget it.
  const startFresh = (folder: string, quiet = false, team = false, first?: Opener, review?: ReviewSetting) => {
    if (agentReady) startIn(takeSlot(), folder, quiet, team, first, undefined, review);
  };

  // To-dos (see lib/todos.ts). A chat started from an item (its ▶) is linked to it, and asks "Mark done?" when a turn ends;
  // `asked` is how far the chat was when the user said "Not yet", so it asks again after the next turn.
  const [todoChats, setTodoChats] = useState<Record<string, { folder: string; id: string; asked: number }>>({});
  const [todosOpenKey, setTodosOpenKey] = useState(0);
  const startTodo = (folder: string, todo: Todo) => {
    if (!agentReady) return;
    const slot = takeSlot();
    // A to-do Claude added carries Claude's words (see todoPrompt): the click's, not the user's.
    startIn(slot, folder, false, false, todo.created_by === "claude" ? { click: todoPrompt(todo) } : todoPrompt(todo));
    setTodoChats((all) => ({ ...all, [slot]: { folder, id: todo.id, asked: -1 } }));
    void api.todosEdit(folder, { op: "link", id: todo.id, chat: slot, title: todo.title }).catch(() => {});
  };
  // "/todo …" in the message box adds to the project's list instead of going to Claude, and shows it in the Todos tab.
  const addTodoFromBox = (text: string): boolean => {
    const cmd = parseTodoCommand(text);
    if (!cmd) return false;
    if (!state.folder) {
      dispatch({ type: "failed", text: "Open a folder first: a to-do belongs to a project." });
      return true;
    }
    if (!cmd.title) {
      setTodosOpenKey((k) => k + 1);
      return true;
    }
    api.todosEdit(state.folder, { op: "add", title: cmd.title, due: cmd.due }).then(
      () => setTodosOpenKey((k) => k + 1),
      (e) => dispatch({ type: "failed", text: errText(e) }),
    );
    return true;
  };
  const todoList = useTodos(state.folder);

  /**
   * `team`: the chat comes back with threads (a restored one): it stays a Chat, on Claude Code, whatever the project's Workflow
   * is now. Any chat in the Chat workflow on a provider that can start threads can (its threads never exceed its Permissions),
   * but a routine's, which runs on its own.
   * `first`: the chat's first message, sent once it has started.
   * `routine`: a routine's chat, on the routine's own Permissions (never the project's) and the standard preset; it doesn't become the project to reopen.
   * `remote`: a chat a paired phone started: on Ask, or on Auto when the Mac's Settings let phones use it (the caller has checked),
   * whatever the project's Permissions are, and on the preset the phone chose (else the project's own); it doesn't become the
   * project to reopen either, and neither the project's Permissions nor its preset are remembered from it.
   * `providerId`: the agent CLI it runs on, by default the one the project's new chats start on (a team's Lead is always Claude
   * Code's: it is the one that has Lantern's tools to start agents with).
   */
  const startIn = (slot: string, folder: string, quiet = false, team = false, first?: Opener, routine?: Routine, review?: ReviewSetting, remote: { permissions: Permissions; preset: string | null; workflow: "chat" | "steps"; model?: string | null; effort?: string | null } | false = false, providerId: string = team ? CLAUDE : providerFor(folder), account?: string | null) => {
    if (!agentReady) return;
    // The Claude account: the one asked for (null: the default login), else the project's. Only a Claude chat has one, and a
    // phone's chat is on the default login unless it asked for one.
    const accountId = providerId !== CLAUDE ? "" : account === undefined ? (remote ? "" : (accountByFolder[folder] ?? "")) : (account ?? "");
    setAccountBySlot((all) => ({ ...all, [slot]: accountId }));
    // A chat opened before the last project was reopened (that waits on the moves): it isn't reopened over it later.
    reopened.current = true;
    const info = infoOf(providerId);
    const binary = binaryOf(providerId);
    const can = capabilitiesOf(info);
    const launched = remote ? launchOf(remote.permissions, remote.workflow) : routine ? launchOf(routine.permissions, "chat") : launchFor(folder, team);
    // A provider with no Auto runs on Ask.
    const { mode, autoApprove } = onProvider(launched, can);
    // A routine's chat runs on its own: threads would spend the plan with nobody watching.
    const orchestrator = launched.threads && can.can_lead_team && !routine;
    const coordinator = orchestrator && coordinatorStarts.current.has(slot);
    // A phone that chose the model or effort chose them instead of a preset (never both): the chat is on Standard with them, whatever
    // the project's preset is (which stays the project's), and keeps them.
    const phoneModel = !!remote && (remote.model != null || remote.effort != null);
    const h = routine || phoneModel ? BUILT_IN[0] : presetFor(can, remote && remote.preset ? remote.preset : presetByFolder[folder]);
    setPresetBySlot((all) => ({ ...all, [slot]: h.id }));
    if (remote && phoneModel) {
      const base = prefsOf(providerId);
      ownPrefs.current[slot] = { model: remote.model ?? base.model, effort: can.supports_effort ? (remote.effort ?? base.effort) : null };
    }
    to(slot)({ type: "folder_opened", folder });
    // Known before the start answers, so what the provider lacks is never shown, even for a moment.
    if (info) to(slot)({ type: "provider_set", provider: info });
    to(slot)({ type: "mode_changed", mode, autoApprove });
    to(slot)({ type: "orchestrator_set", on: orchestrator });
    to(slot)({ type: "coordinator_set", on: coordinator });
    if (!binary) return to(slot)({ type: "failed", text: isGateway(providerId) ? `${providerName(providerId)} isn't set up any more: add it back in Settings → Endpoints.` : `${providerName(providerId)} isn't installed.` });
    if (!quiet) relaunch.current[slot] = () => startIn(slot, folder, false, team, first, routine, review, remote, providerId, accountId || null);
    // The notes the chat starts with: what is saved now, which a later change doesn't reach.
    const notes = notesOf(notesBy, folder);
    to(slot)({ type: "notes_applied", text: notes || null });
    const gen = (startGen.current[slot] = (startGen.current[slot] ?? 0) + 1);
    api.startSession(slot, binary, folder, { ...wireProvider(providerId), ...(accountId ? { account: accountId } : {}), mode, ...settingsFor(slot, h, info), auto_approve: autoApprove, ...(orchestrator ? { orchestrator } : {}), ...(coordinator ? { coordinator } : {}), ...(orchestrator && review?.on ? { review_threads: true } : {}), ...(orchestrator && review?.answers ? { answer_approvals: true } : {}), ...(notes ? { project_notes: notes } : {}) }).then(
      (provider) => {
        if (startGen.current[slot] !== gen) return;
        // (The backend calls every endpoint "gateway": the chat is known by which one.)
        if (provider) to(slot)({ type: "provider_set", provider: { ...provider, id: providerId } });
        delete relaunch.current[slot];
        if (orchestrator) startReview(slot, review);
        afterStart.current[slot]?.();
        delete afterStart.current[slot];
        if (!routine && !remote) setLastFolder(folder);
        to(slot)({ type: "session_ready" });
        if (typeof first === "string") doingRef.current.send(slot, first);
        else if (first) doingRef.current.send(slot, first.click, undefined, false, undefined, undefined, false, true);
      },
      (e) => {
        if (startGen.current[slot] !== gen) return;
        if (!quiet) return to(slot)({ type: "failed", text: errText(e) });
        setLastFolder(null);
        to(slot)({ type: "folder_cleared" });
      },
    );
  };

  // A coordinator's thread whose branch was merged is done: it folds away under Resolved, once (reopening it keeps it open).
  const resolvedMerges = useRef(new Set<string>());
  const mergedKey = Object.values(chats.slots).flatMap((s) => (s.coordinator ? s.proposals.filter((p) => p.status === "merged").map((p) => `${p.worker}@${p.at ?? p.branch}`) : [])).join(" ");
  useEffect(() => {
    for (const s of Object.values(chats.slots)) {
      if (!s.coordinator) continue;
      for (const p of s.proposals) {
        const key = `${p.worker}@${p.at ?? p.branch}`;
        if (p.status !== "merged" || resolvedMerges.current.has(key)) continue;
        resolvedMerges.current.add(key);
        if (chats.agents[p.worker] && !chats.agents[p.worker].resolved) dispatchChats({ type: "set_resolved", slot: p.worker, resolved: true });
      }
    }
  }, [mergedKey]);
  /** The chats being started as their project's coordinator, and what each does once it runs (see startCoordinator). */
  const coordinatorStarts = useRef(new Set<string>());
  const afterStart = useRef<Record<string, () => void>>({});
  /**
   * The project menu's "Start a coordinator": a new chat in `folder` that is its project's coordinator (it hands the work to
   * threads), with every chat of the project moved under it as a thread once it runs (see `coordinatorMoves`): asleep ones too,
   * without waking them, and a chat's own threads come along. Only a routine's chat stays out. A project has one: asking again
   * opens it. `show`: it comes on screen (not when a phone asked: the Mac's screen stays where it is).
   */
  const startCoordinator = (folder: string, show = true) => {
    if (!agentReady) return;
    const existing = Object.entries(chats.slots).find(([slot, s]) => s.coordinator && s.folder === folder && !chats.agents[slot]);
    if (existing) return void (show && dispatchChats({ type: "activate", slot: existing[0] }));
    const moving = coordinatorMoves(chats, folder, {
      routine: (slot) => !!routineSlots.current[slot],
      draft: (slot) => !!drafts.current[slot]?.trim(),
      title: (slot) => chatTitle(chats.slots[slot], titles),
    });
    const slot = newSlot();
    dispatchChats({ type: "add", slot });
    if (show) dispatchChats({ type: "activate", slot });
    // A blank chat has nothing to keep: closed, not left beside the coordinator (the one on screen when a phone asked stays: it is
    // the Mac's screen).
    for (const empty of moving.empty) if (show || empty !== active) forget(empty);
    coordinatorStarts.current.add(slot);
    /** A chat that is under the coordinator now, with its own threads (if it had any) beside it. */
    const adopted = (m: { slot: string; name: string }) => {
      dispatchChats({ type: "adopt", slot: m.slot, meta: { parent: slot, name: m.name, brief: "", folder, branch: null, base: null, isolation: "shared", adopted: true } });
      dispatchChats({ type: "reparent", from: m.slot, to: slot });
    };
    afterStart.current[slot] = () => {
      const adoptNow = (m: CoordinatorMove) =>
        api.adoptChat(slot, m.slot, m.name).then(
          () => {
            // Its claude, and those of its own threads, are still on the account the chat was on: they follow the coordinator to its.
            const [was, now] = [m.slot, slot].map((s) => accountBySlotRef.current[s] ?? "");
            const own = Object.entries(latestChats.current.agents).filter(([, meta]) => meta.parent === m.slot).map(([kid]) => kid);
            adopted(m);
            if (was !== now) threadAccounts.follow(slot, [m.slot, ...own], was, false);
          },
          (e) => to(slot)({ type: "notice", text: `“${m.name}” stayed a chat of its own: ${errText(e)}` }),
        );
      for (const m of moving.awake) adoptNow(m);
      for (const m of moving.asleep) {
        // Asleep: nothing runs to tell the backend about. It joins as an adopted thread when it wakes (`wakeChat`), where the
        // backend checks it like any chat moved (its folder or a worktree of the repository, no more freedom than the coordinator).
        // One that was woken meanwhile (it was on screen) is running now: moved as an awake chat is.
        if (latestChats.current.slots[m.slot]?.status === "asleep" && !waking.current.has(m.slot)) {
          // The chat and its own asleep threads (they came along) go on the coordinator's list as asleep: it sees them, reads them,
          // and a message wakes the one it is for.
          const own = Object.entries(latestChats.current.agents).filter(([, meta]) => meta.parent === m.slot).map(([kid]) => kid);
          adopted(m);
          const chat = latestChats.current.slots[m.slot];
          if (chat.sessionId && chat.folder) void registerAsleep(slot, m.slot, { name: m.name, branch: null, adopted: true, folder: chat.folder, sessionId: chat.sessionId });
          for (const id of own) void registerAsleep(slot, id);
        } else if (latestChats.current.slots[m.slot]) adoptNow(m);
      }
    };
    startIn(slot, folder, false, true);
  };

  /**
   * An empty chat is moved to another provider: it is the project's new choice (its next chats start there too), and the chat
   * starts again on it, which replaces the CLI that was running with nothing said to it yet. One with a conversation goes on
   * with it there; a thread too, as the thread it is, and then it is that thread's alone, not the project's choice.
   */
  const chooseProvider = (id: string) => {
    const folder = state.folder;
    if (!folder || id === activeProvider || !isAvailable(id)) return;
    const thread = !!chats.agents[active];
    if (state.items.length > 0 || thread) {
      // Said, not just ignored: what keeps it from changing now (the Mac says the same to a phone).
      const why = providerRefusal(state, threadsMoving(active));
      if (why) return setHud({ key: Date.now(), kind: "warning", body: why });
      if (state.backgroundTasks.length > 0) return dispatch({ type: "failed", text: "Stop this chat's background tasks before switching providers." });
      {
        dispatch({ type: "restarting" });
        api.conversationSettings(active, { provider: id, ...prefsOf(id) }).then((config) => {
          dispatch({ type: "provider_set", provider: { id: config.provider, capabilities: config.capabilities } });
          dispatch({ type: "session_ready" });
          if (!thread) setProviderByFolder({ ...providerByFolder, [folder]: id });
          // Off Claude the chat has no account (the Mac drops it): the meter and the chip must not keep claiming one.
          if (id !== CLAUDE) setAccountBySlot((m) => ({ ...m, [active]: "" }));
          if (state.sessionId) setProviderBySession({ ...providerBySession, [state.sessionId!]: id });
        }).catch((e) => { dispatch({ type: "session_ready" }); dispatch({ type: "failed", text: errText(e) }); });
      }
      return;
    }
    setProviderByFolder({ ...providerByFolder, [folder]: id });
    if (id !== CLAUDE) setAccountBySlot((m) => ({ ...m, [active]: "" }));
    startIn(active, folder, false, false, undefined, undefined, undefined, false, id);
  };

  useEffect(() => {
    // Not a worker's: its folder is a worktree that's gone with it, and its Permissions are capped by its Lead. Nor a routine's:
    // looking at one must not make the project's next chat start on its Permissions.
    // Nor an asleep chat's, which has the mode of whichever chat was open when it was made, until it wakes on its own.
    if (!state.folder || chats.agents[active] || routineSlots.current[active] || state.status === "asleep") return;
    const permissions = permissionsOf(state);
    // A phone's switch isn't the project's next default: nobody chose it at the Mac (a change here forgets it, and counts).
    const fromPhone = phoneMode.current[active] === permissions;
    // A chat on a provider with no Auto runs on Ask where the project's Permissions are Auto: that is the provider's limit, not
    // the user's choice, so it doesn't replace what the project is set to.
    const capped = !caps.supports_auto_mode && permissions === "ask" && permissionsBy[state.folder] === "auto";
    if (!fromPhone && !capped && permissionsBy[state.folder] !== permissions) setPermissionsBy({ ...permissionsBy, [state.folder]: permissions });
    const workflow = workflowOf(state);
    if (phoneFlow.current[active] !== workflow && workflowBy[state.folder] !== workflow) setWorkflowBy({ ...workflowBy, [state.folder]: workflow });
  }, [state.mode, state.autoApprove, state.orchestrator, state.folder]);
  // Every open chat's, not just the one on screen: a worker's mode is set in the background (and may be lowered there).
  const modesKey = Object.values(chats.slots).map((s) => `${s.sessionId}:${savedModeOf(s)}:${s.asleepCapped}`).join(" ");
  useEffect(() => {
    const next = sessionModesToSave(chats.slots, sessionModes);
    if (next) setSessionModes(next);
  }, [modesKey]);
  // The chat on screen's, and every thread's: one moved to another provider from a phone left its preset behind unseen.
  const presetsKey = Object.entries(chats.slots).map(([slot, s]) => (slot === active || chats.agents[slot] ? `${s.sessionId}:${presetBySlot[slot]}` : "")).join(" ");
  useEffect(() => {
    const news = Object.entries(chats.slots).flatMap(([slot, s]): [string, string][] => {
      const id = slot === active || chats.agents[slot] ? presetBySlot[slot] : undefined;
      return s.sessionId && id && presetBySession[s.sessionId] !== id ? [[s.sessionId, id]] : [];
    });
    if (news.length) setPresetBySession({ ...presetBySession, ...Object.fromEntries(news) });
  }, [presetsKey]);

  // With no model chosen, whatever claude runs is Claude Code's default: remember it so the menu can name it.
  // And for an alias, the version it currently resolves to.
  // (Claude's: the model another provider's chat runs is not Claude Code's default.)
  useEffect(() => {
    if (activeProvider !== CLAUDE) return;
    if (model === null && state.model) setDefaultModel(state.model);
    else if (model && state.model?.includes(model) && modelIds[model] !== state.model) setModelIds({ ...modelIds, [model]: state.model });
  }, [model, state.model, activeProvider]);
  // A session on a provider other than Claude is remembered as such, so reopening it from History starts that provider's CLI.
  useEffect(() => {
    const news = Object.values(chats.slots).filter((s) => s.sessionId && providerBySession[s.sessionId] !== providerIdOf(s.provider));
    if (news.length) setProviderBySession({ ...providerBySession, ...Object.fromEntries(news.map((s) => [s.sessionId!, providerIdOf(s.provider)])) });
  }, [chats.slots]);
  // Likewise a session on another Claude account, so reopening it from History starts claude on that login. (A thread's is its
  // coordinator's, asleep ones' too: they wake there.)
  useEffect(() => {
    const news = Object.entries(chats.slots).flatMap(([slot, s]): [string, string][] => {
      const on = s.sessionId && providerIdOf(s.provider) === CLAUDE ? accountOf(slot) : undefined;
      return on !== undefined && (accountBySession[s.sessionId!] ?? "") !== on ? [[s.sessionId!, on]] : [];
    });
    if (news.length) setAccountBySession({ ...accountBySession, ...Object.fromEntries(news) });
  }, [chats.slots, chats.agents, accountBySlot, threadAccounts.behind]);
  /**
   * A Claude chat is moved to another account. An empty one starts again on that login with nothing said yet, and it is the
   * project's new choice too. A started one restarts on the same conversation (the accounts share the history) when it is idle:
   * only that chat moves, not the project's choice. A chat with threads takes them along (see lib/threadAccounts.ts).
   */
  // A started chat (idle, the checks made) restarts on the same conversation with this account's login. Any chat, not only the open
  // one: a phone moves its own. Its threads follow once it is there; if it can't go, they stay where they are, with it.
  const moveToAccount = (slot: string, id: string, moved?: () => void) => {
    const was = accountBySlotRef.current[slot] ?? "";
    const { costSeen, sessionTokens } = latestChats.current.slots[slot];
    to(slot)({ type: "restarting" });
    api.setAccount(slot, id || null).then(
      () => {
        setAccountBySlot((all) => ({ ...all, [slot]: id }));
        // (At once: what follows reads where the chat is now.)
        accountBySlotRef.current = { ...accountBySlotRef.current, [slot]: id };
        to(slot)({ type: "session_ready" });
        moved?.();
        threadAccounts.follow(slot, Object.entries(latestChats.current.agents).filter(([, a]) => a.parent === slot).map(([thread]) => thread), was, true);
      },
      (e) => {
        // Its claude goes on on the old account (also when a thread's note had just given it a turn, which the backend won't cut off).
        to(slot)({ type: "restart_refused", seen: { costSeen, sessionTokens } });
        to(slot)({ type: "failed", text: errText(e) });
      },
    );
  };
  /** Whether a chat's threads are still being moved to the account it was moved to last: until then it isn't moved again. */
  const threadsMoving = (lead: string) => Object.entries(chats.agents).some(([slot, a]) => a.parent === lead && threadAccounts.behind[slot]?.why === "moving");
  /**
   * Coordinator `lead` moved from provider `from`, on account `was`, to `to`: its threads on Claude Code go with its account only
   * while it is on Claude Code (`followsLead`). Leaving it, each stays on the account it is on; coming back (on the default login),
   * each follows it again.
   */
  const threadsChangeLead = (lead: string, from: string, was: string, to: string) => {
    const threads = threadAccounts.threadsOn(lead).map((t) => t.slot);
    if (!threads.length || (from === CLAUDE) === (to === CLAUDE)) return;
    const all = accountBySlotRef.current;
    if (from === CLAUDE) {
      const own = Object.fromEntries(threads.map((t) => [t, threadAccounts.behindRef.current[t]?.on ?? was]));
      threadAccounts.forget(threads);
      accountBySlotRef.current = { ...all, ...own };
      setAccountBySlot((m) => ({ ...m, ...own }));
      return;
    }
    const elsewhere = threads.filter((t) => (all[t] ?? "") !== "");
    if (elsewhere.length) threadAccounts.follow(lead, elsewhere, (t) => all[t] ?? "", false);
  };
  // Each coordinator's provider as its threads last knew it. Watched here, not where the change is asked for: a change from the
  // Mac's chip, a phone or a queued switch all end in the chat's provider, in whichever order its event and reply come.
  // With the account it was on then (the change to another provider drops it in the same render).
  const leadProviders = useRef<Record<string, { provider: string; account: string }>>({});
  useEffect(() => {
    const seen = leadProviders.current;
    const now: Record<string, { provider: string; account: string }> = {};
    for (const a of Object.values(chats.agents)) {
      const s = chats.slots[a.parent];
      if (!s || a.parent in now) continue;
      const provider = providerIdOf(s.provider);
      const before = seen[a.parent];
      if (before && before.provider !== provider) threadsChangeLead(a.parent, before.provider, before.account, provider);
      now[a.parent] = { provider, account: provider === CLAUDE ? (accountBySlotRef.current[a.parent] ?? "") : "" };
    }
    leadProviders.current = now;
  }, [chats, accountBySlot]);
  const chooseAccount = (id: string) => {
    const folder = state.folder;
    if (!folder || followsLead(chats, active)) return;
    // A thread under a coordinator on another provider is moved as any started chat; the project's next chats don't start there.
    const thread = !!chats.agents[active];
    // (A chat with threads is moved as a started one is even with nothing said in it: started afresh, it would lose them.)
    const leads = hasThreads(chats, active);
    if (state.items.length > 0 || leads || thread) {
      if (isBusy(state) || state.status !== "idle" || threadsMoving(active)) return;
      if (state.backgroundTasks.length > 0) return dispatch({ type: "failed", text: "Stop this chat's background tasks before switching accounts." });
      moveToAccount(active, id, state.items.length > 0 || thread ? undefined : () => setAccountByFolder({ ...accountByFolder, [folder]: id }));
      return;
    }
    setAccountByFolder({ ...accountByFolder, [folder]: id });
    startIn(active, folder, false, state.orchestrator, undefined, undefined, undefined, false, activeProvider, id || null);
  };

  // Chats on another provider than Claude come back once the providers are known (with Claude alone there is nothing to wait for).
  const waitsForProviders = providerList === null && [...Object.values(providerBySession), ...Object.values(providerByFolder)].some((p) => p !== CLAUDE);
  // After a restart to update the chats that were open come back by themselves, in place of the last project (which the
  // first of them is, or else the project is reopened as usual). Ahead of that effect, which it then keeps from running.
  useEffect(() => {
    if (!restoringAfterUpdate || !agentReady || !moves || !goneChecked || !markerChecked || waitsForProviders) return;
    clearRestoreAfterUpdate();
    setRestoringAfterUpdate(false);
    // Something was opened meanwhile: nothing is restored over it, and the card is back.
    if (!reopened.current && state.status === "no_folder" && offer.length > 0) {
      reopened.current = true;
      restoreAll();
    }
  }, [restoringAfterUpdate, agentReady, moves, goneChecked, markerChecked, waitsForProviders]);

  // Reopen the last project once claude has been found (where it is now, if it moved), unless the chats are coming back instead.
  useEffect(() => {
    if (!markerChecked || restoringAfterUpdate || reopened.current || state.status !== "no_folder" || !agentReady || !moves || waitsForProviders) return;
    reopened.current = true;
    if (lastFolder) startFresh(here(lastFolder), true);
  }, [markerChecked, restoringAfterUpdate, state.status, agentReady, moves, waitsForProviders]);

  const openFolder = async () => {
    const folder = await open({ directory: true, multiple: false });
    if (typeof folder !== "string") return;
    // A folder removed from the recents comes back when it is opened on purpose.
    if (hiddenFolders.includes(folder)) setHiddenFolders(hiddenFolders.filter((f) => f !== folder));
    startFresh(folder);
  };

  // The past chats of a project: the user's own. An agent's conversation (a shared one is in the project's folder too) stays with its team.
  const listPast = (folder: string) => api.listSessions(folder).then((all) => all.filter((x) => !agentSessions.includes(x.id)));
  // The chats whose text has the query, without the ones agents ran (as listPast does).
  const searchPast = (query: string) => api.searchHistory(query).then((r) => ({ ...r, chats: r.chats.filter((c) => !agentSessions.includes(c.id)) }));
  const loadSessions = () => (state.folder ? listPast(state.folder) : Promise.resolve([]));

  // Replays a past session into a chat, then continues it with `claude --resume`. A session that's already open
  // in a chat is switched to instead.
  // `folder`: the project it belongs to, which may not be the one on screen (the sidebar lists every project's chats).
  const openSession = (sessionId: string, inFolder: string | null = state.folder) => {
    const already = Object.entries(chats.slots).find(([, s]) => s.sessionId === sessionId);
    if (already) return switchTo(already[0]);
    const folder = inFolder;
    if (!agentReady || !folder) return;
    // An empty chat is reused; if it was in another project it starts over in this one.
    const empty = state.items.length === 0 && !isBusy(state);
    const reuse = empty && state.folder === folder;
    // A second open into the chat that's still loading would load another session into it: ignored.
    if (empty && state.status === "starting") return;
    resumeIn(takeSlot(), folder, sessionId, reuse);
  };

  /**
   * `savedRole`: the chat's saved part in an orchestra: a main agent (reopened as one), or a worker of an open main agent, which
   * is reopened as its worker once that main agent has finished opening (`parentReady`; the backend adopts a worker only
   * into a main agent it already knows). Without one, a chat in Chat that can start threads is reopened as a main agent too.
   * Resolves to whether the chat opened.
   */
  const resumeIn = async (slot: string, folder: string, sessionId: string, reuse = false, savedRole?: TeamRole, title?: string): Promise<boolean> => {
    if (!agentReady) return Promise.resolve(false);
    reopened.current = true;
    // The provider it ran on: Claude's unless it was saved as another's (a session from before there was a choice is Claude's).
    const providerId = (await api.conversationMetadata(sessionId).catch(() => null)) ?? providerBySession[sessionId] ?? CLAUDE;
    // The Claude account it ran on (the backend refuses one that was removed: its words never go to another login).
    const accountId = providerId === CLAUDE ? (accountBySession[sessionId] ?? "") : "";
    setAccountBySlot((all) => ({ ...all, [slot]: accountId }));
    const info = infoOf(providerId);
    const binary = binaryOf(providerId);
    const can = capabilitiesOf(info);
    // The mode it was last in (and for an older Debug, Teach or Review session, that flavour of Step by step); one from
    // before modes were kept per session reopens as a plain chat, not as whatever this folder's newest chat is doing.
    const saved = savedMode(sessionModes[sessionId]);
    const { flavour: flavourStart, explain: explainStart } = saved;
    // Step by step's Permissions: as the session saved them, else (an older save) the project's. A provider with no Auto
    // reopens it on Ask.
    const { mode, autoApprove } = onProvider({ mode: saved.mode, autoApprove: saved.mode === "steps" && (saved.autoApprove ?? permissionsFor(folder) === "auto") }, can);
    // The preset it last ran with, else the folder's.
    // A thread's folder is a worktree: the preset it falls back on is its lead's, the project's.
    const lead = savedRole?.role === "worker" ? savedRole.parent : null;
    const h = presetFor(can, presetBySession[sessionId] ?? (lead ? (presetBySlot[lead] ?? presetByFolder[chats.slots[lead]?.folder ?? folder]) : presetByFolder[folder]));
    setPresetBySlot((all) => ({ ...all, [slot]: h.id }));
    // A thread's own model and effort, when they were changed on it.
    const own = threadPrefs[sessionId];
    if (own) ownPrefs.current[slot] = { ...own, thread: true };
    to(slot)(reuse ? { type: "restarting" } : { type: "folder_opened", folder, ...(title ? { title } : {}) });
    if (info) to(slot)({ type: "provider_set", provider: info });
    to(slot)({ type: "mode_changed", mode, autoApprove, flavourStart, explainStart });
    if (!binary) {
      // (An endpoint that is gone is never swapped for Claude: the chat's words would go somewhere its user didn't choose.)
      to(slot)({ type: "failed", text: isGateway(providerId) ? `${providerName(providerId)} isn't set up any more, so this chat can't be reopened. Add it back in Settings → Endpoints.` : `${providerName(providerId)} isn't installed, so this chat can't be reopened.` });
      return Promise.resolve(false);
    }
    // Any chat in Chat on a provider that can start threads comes back able to, like a new one: also one saved as an ordinary
    // chat, which every chat from before threads was.
    const team: TeamRole | undefined = savedRole ?? (mode !== "steps" && can.can_lead_team ? { role: "main" } : undefined);
    to(slot)({ type: "orchestrator_set", on: team?.role === "main" });
    to(slot)({ type: "coordinator_set", on: team?.role === "main" && !!team.coordinator });
    // A worker is part of its team from the start, not only once it has opened: until then it would be an ordinary chat in the sidebar.
    if (team?.role === "worker") dispatchChats({ type: "adopt", slot, meta: { parent: team.parent, name: team.name, brief: "", folder, branch: team.branch, base: team.base, isolation: team.isolation, ...(team.readOnly ? { readOnly: true } : {}), ...(team.model ? { model: team.model } : {}), ...(team.hidden ? { hidden: true } : {}), ...(team.adopted ? { adopted: true } : {}), ...(team.resolved ? { resolved: team.resolved } : {}) } });
    // Trying again later doesn't wait on a main agent that has long since opened (or not).
    const again: TeamRole | undefined = team?.role === "worker" ? { ...team, parentReady: undefined } : team;
    relaunch.current[slot] = () => void resumeIn(slot, folder, sessionId, reuse, again, title);
    const gen = (startGen.current[slot] = (startGen.current[slot] ?? 0) + 1);
    // An agent is told its Lead's notes (the app looks them up), not the notes of its worktree's folder.
    const notes = team?.role === "worker" ? "" : notesOf(notesBy, folder);
    const open = (as: TeamRole | undefined) =>
      api.openSession(
        slot,
        binary,
        folder,
        // A thread comes back on its project's preset, as any chat there, or on the model it was started on when one was asked for,
        // or on its own when they were changed on it.
        { ...wireProvider(providerId), ...(accountId ? { account: accountId } : {}), mode, ...settingsFor(slot, h, info), ...(as?.role === "worker" && !as.adopted && as.model && !own ? { model: as.model } : {}), auto_approve: autoApprove, ...(as?.role === "main" ? { orchestrator: true, ...(as.coordinator ? { coordinator: true } : {}), ...(as.review?.on ? { review_threads: true } : {}), ...(as.review?.answers ? { answer_approvals: true } : {}) } : {}), ...(notes ? { project_notes: notes } : {}), ...(as?.role === "worker" ? { worker: { name: as.name, parent: as.parent, branch: as.branch, shared: as.isolation === "shared", read_only: !!as.readOnly, ...(as.adopted ? { adopted: true } : {}) } } : {}) },
        sessionId,
      );
    // A worker waits for its main agent: if that one didn't open, this one stays closed too, under it, where Retry can try again.
    const adopted = team?.role === "worker" && team.parentReady ? team.parentReady.then((ok) => (ok ? team : Promise.reject("Its Lead didn't open, so this agent can't come back yet."))) : Promise.resolve(team);
    return adopted
      .then((as) => open(as).then((opened) => ({ opened, as })))
      .then(({ opened, as }) => {
        if (startGen.current[slot] !== gen) return false;
        if (opened.provider) to(slot)({ type: "provider_set", provider: { ...opened.provider, id: opened.provider.id === "gateway" ? providerId : opened.provider.id } });
        // Not resumed (its copy into this folder failed): the transcript is shown, and Retry copies it again.
        if (opened.read_only) {
          to(slot)({ type: "history_loaded", sessionId, events: opened.events, earlier: opened.earlier });
          to(slot)({ type: "failed", text: opened.read_only });
          return false;
        }
        delete relaunch.current[slot];
        if (as?.role === "main") startReview(slot, as.review);
        to(slot)({ type: "history_loaded", sessionId, events: opened.events, movedFrom: opened.moved_from, earlier: opened.earlier });
        // Paused, or with notes not sent, as it was left: the backend kept them with the conversation.
        if (opened.auto_paused || opened.waiting?.length) to(slot)({ type: "waits_restored", paused: !!opened.auto_paused, notes: opened.waiting ?? [] });
        if (notes) to(slot)({ type: "notes_applied", text: notes });
        to(slot)({ type: "session_ready" });
        return true;
      })
      .catch((e) => {
        if (startGen.current[slot] === gen) to(slot)({ type: "failed", text: errText(e) });
        return false;
      });
  };

  // "Show earlier messages": the turns before the ones a long session opened with. They come from the transcript each time,
  // so the window never holds more of the session than is on screen.
  const loadEarlier = (slot: string): Promise<void> => {
    const s = chats.slots[slot];
    if (!s?.sessionId || !s.folder || s.earlierTurns <= 0) return Promise.resolve();
    const { sessionId, folder, earlierTurns: expected } = s;
    return api.earlierEvents(folder, sessionId, expected).then(
      (page) => to(slot)({ type: "earlier_loaded", sessionId, events: page.events, expected, hidden: page.hidden }),
      (e) => to(slot)({ type: "earlier_failed", text: `Couldn't load the earlier messages: ${errText(e)}` }),
    );
  };

  /**
   * An asleep thread put on its Lead's list without waking it (see api.adoptAsleep): the Lead sees it as asleep with its branch,
   * can read its saved conversation, and a message to it has the backend ask this window to wake that one chat (`wakeChat`).
   */
  const registerAsleep = (lead: string, slot: string, as?: Pick<AgentMeta, "name" | "branch" | "adopted"> & { folder: string; sessionId: string }): Promise<void> => {
    const now = latestChats.current;
    const s = now.slots[slot];
    // (`as`: what it is called and where it is, for a chat that isn't in the window's state yet, or whose place under `lead` isn't.)
    const known = s && s.status === "asleep" && s.sessionId && s.folder && now.agents[slot] ? { ...now.agents[slot], folder: s.folder, sessionId: s.sessionId } : undefined;
    const meta = as ?? known;
    if (!meta) return Promise.resolve();
    const { name } = meta;
    return api.adoptAsleep(lead, slot, name, meta.folder, meta.sessionId, meta.branch, !!meta.adopted).catch((e) => to(lead)({ type: "notice", text: `“${name}” is asleep and the Lead can't see it yet: ${errText(e)}` }));
  };

  // A team's Lead wakes alone, and with it the one thread asked for (`also`: opened, or the one that was messaged). Every other
  // asleep member stays asleep (a coordinator holds a project's chats: waking them all would be a dozen claude processes) and is
  // listed for the Lead as asleep, once it is up, to be woken when it is opened or messaged.
  const wakeTeam = (lead: string, also?: string) => {
    const asleep = teamSlots(chats, lead).filter((slot) => chats.slots[slot].status === "asleep" && chats.slots[slot].asleepSaved && !waking.current.has(slot));
    const opened: Record<string, { slot: string; ready: Promise<boolean> }> = {};
    const now = new Set([lead, ...(also ? [also] : [])]);
    for (const slot of [lead, ...asleep.filter((m) => m !== lead)]) {
      if (!now.has(slot)) continue;
      // Where each one is in the team now (a chat moved under a coordinator while asleep has the place it was given since).
      const saved = asleep.includes(slot) ? savedChatOf(slot, chats.slots, active, drafts.current, titles, chats.agents, draftIds.current) : null;
      if (!saved) continue;
      waking.current.add(slot);
      const ready = restoreInto(slot, saved, opened);
      if (slot === lead && saved.sessionId) opened[saved.sessionId] = { slot, ready };
      void ready.finally(() => waking.current.delete(slot));
    }
    const leadReady = Object.values(opened)[0]?.ready;
    if (leadReady) {
      const staying = asleep.filter((m) => m !== lead && !now.has(m));
      void leadReady.then((ok) => {
        if (ok) for (const m of staying) void registerAsleep(lead, m);
      });
    }
  };

  // Wakes an asleep chat (with its team, when it has one); nothing for one that is awake or already waking.
  const wakeChat = (slot: string) => {
    const s = chats.slots[slot];
    if (s?.status !== "asleep" || !s.folder || !s.sessionId || waking.current.has(slot)) return;
    // A thread whose Lead is up wakes by itself, as a thread of it (a chat moved under a coordinator while asleep joins here:
    // the backend adopts it as it opens, with the Lead's Permissions as the most it gets). Its team's other sleepers stay asleep.
    const meta = chats.agents[slot];
    const owner = meta ? chats.slots[meta.parent] : undefined;
    // Its Lead is still starting (it isn't known to the backend yet): the wake waits for it (see `wakesWaiting`).
    if (meta && owner?.status === "starting") {
      wakesWaiting.current.add(slot);
      return;
    }
    if (meta && owner && owner.status !== "asleep") {
      // Its model only when one was asked for (see AgentMeta.model): otherwise it wakes on its project's preset.
      const team: TeamRole = { role: "worker", parent: meta.parent, name: meta.name, branch: meta.branch, base: meta.base, isolation: meta.isolation, readOnly: meta.readOnly, hidden: meta.hidden, model: meta.model, adopted: meta.adopted, resolved: meta.resolved };
      waking.current.add(slot);
      void resumeIn(slot, s.folder, s.sessionId, false, team, s.asleepSaved?.title ?? s.asleepTitle ?? undefined).finally(() => waking.current.delete(slot));
      return;
    }
    const lead = teamMain(chats, slot);
    if (lead && s.asleepSaved?.orchestra) return wakeTeam(lead, slot);
    waking.current.add(slot);
    void resumeIn(slot, s.folder, s.sessionId).finally(() => waking.current.delete(slot));
  };
  // An asleep chat is woken as soon as it is on screen, however it got there (the sidebar, a notification, Restore all…).
  useEffect(() => wakeChat(active), [active, state.status]);
  const shownStatus = paneShown ? chats.slots[paneShown]?.status : undefined;
  useEffect(() => {
    if (paneShown) setThreadFiles(null);
  }, [paneShown]);
  useEffect(() => {
    if (paneShown) wakeChat(paneShown);
  }, [paneShown, shownStatus]);
  // Threads asked to wake while their Lead was still starting: woken once it is up.
  const wakesWaiting = useRef(new Set<string>());
  useEffect(() => {
    for (const slot of [...wakesWaiting.current]) {
      const lead = chats.agents[slot] ? chats.slots[chats.agents[slot].parent] : undefined;
      if (lead?.status === "starting") continue;
      wakesWaiting.current.delete(slot);
      if (lead) wakeChat(slot);
    }
  }, [chats.slots]);
  // A paired phone asked for a chat that is asleep (the backend checked it is one of these): it wakes where it is, without
  // taking the screen. The ref is read when it happens, so it sees the chats as they are then.
  const wakeRef = useRef(wakeChat);
  wakeRef.current = wakeChat;
  useEffect(() => {
    const unlisten = api.onRemoteWake((slot) => wakeRef.current(slot)).catch(() => null);
    return () => {
      unlisten.then((f) => f?.());
    };
  }, []);
  // The backend makes one call of its own to Claude (what to suggest on a phone): it is told where this window found it.
  useEffect(() => {
    if (state.claudePath) void api.remoteClaudePath(state.claudePath).catch(() => {});
  }, [state.claudePath]);
  // What a phone may choose, read when it asks: whether Settings let phones use Auto (the backend's saved setting, not anything the
  // request says) and which presets there are.
  // Where a phone may start a chat: every provider whose cards a phone can answer (Capabilities.phone_approvals).
  const phoneProviders = windowProviders(providers.list, providerName);
  // Their models: Claude Code's as an open Claude chat last listed them (they are the same in every one).
  const claudeOptions = Object.values(chats.slots).find((s) => providerIdOf(s.provider) === CLAUDE && s.models.length > 0)?.models ?? [];
  const phoneModels = windowModels(phoneProviders, claudeOptions, providers.list);
  // The Claude accounts a phone may choose besides the default login (Settings → Accounts).
  const phoneAccounts: WindowAccount[] = accounts.map((a) => ({ id: a.id, name: a.name }));
  // What a project's new chats run on when a phone chooses nothing (as newChatRef starts them), so a phone names it ("Codex",
  // "Max", "Opus 5.5") instead of saying "the project's own". The one with no folder is every project without a choice of its own.
  const runOf = (folder: string | null): WindowRun => {
    const own = providerFor(folder);
    const id = capabilitiesOf(infoOf(own)).phone_approvals ? own : CLAUDE;
    const h = presetFor(capabilitiesOf(infoOf(id)), folder ? presetByFolder[folder] : undefined);
    if (h.id !== DEFAULT_HARNESS) return { folder, provider: id, model: h.name, effort: h.effort ?? null };
    const p = prefsOf(id);
    const model = id === CLAUDE ? (p.model ? choiceName(p.model, null, modelIds) : defaultModel ? modelLabel(defaultModel) : null) : p.model;
    return { folder, provider: id, model, effort: p.effort };
  };
  const phoneRuns: WindowRun[] = [runOf(null), ...[...new Set([...Object.keys(providerByFolder), ...Object.keys(presetByFolder)])].map(runOf)];
  // `web`: for web Claude's work, whose chats may start on Auto by Settings › Web Claude's own switch (read here, never from the request).
  const remoteContext = async (web = false): Promise<RemoteContext> => {
    const webView = web ? await api.webclaudeView().catch(() => null) : null;
    const allowAuto = web ? webView?.enabled === true && webView.new_chats_auto === true : (await api.remoteSettings().catch(() => null))?.allow_phone_auto === true;
    return { allowAuto, presetIds: presets.map((h) => h.id), providers: phoneProviders, models: phoneModels, accounts: phoneAccounts };
  };
  // A paired phone asked to start a chat in a project (the backend checked it too). It starts on Ask or Auto, beside what is on screen:
  // this window doesn't switch to it, and neither the project's Permissions nor the folder to reopen change. The backend is
  // answered with the slot it made, or why not. The ref is read when it happens, so it sees the chats as they are then.
  const newChatRef = useRef<(r: RemoteNewChat) => void>(() => {});
  newChatRef.current = (r) => {
    const fail = (why: string) => void api.remoteNewChatDone(r.id, null, why).catch(() => {});
    Promise.all([api.recentFolders(), remoteContext(r.web === true)]).then(
      ([recent, ctx]) => {
        const openFolders = Object.values(chats.slots).map((s) => s.folder);
        // No message is fine when the backend holds the first one (a phone that sends it itself once the chat is there).
        const textOk = typeof r.text === "string" && r.text.trim() === "" ? r.hold_first === true : validChatText(r.text);
        const why = checkRemoteNewChat(r, knownProject(r.folder, recent, openFolders), textOk, ctx);
        if (why) return fail(why);
        if (!agentReady) return fail("No agent provider is set up on your Mac yet.");
        // Where the phone chose, else the project's own; but a project on a provider whose questions a phone can't answer starts on
        // Claude here (the chat would stop at its first one). Never written down as the project's choice: it is this chat's alone.
        const own = providerFor(r.folder);
        const providerId = r.provider ?? (capabilitiesOf(infoOf(own)).phone_approvals ? own : CLAUDE);
        // The model and effort, against where it really runs (the backend could only check the provider the phone named).
        const badModel = checkRemoteModel(r.model ?? null, r.effort ?? null, r.preset ?? null, ctx.models?.find((m) => m.provider === providerId));
        if (badModel) return fail(badModel);
        // The account, against the window's own list and where the chat really runs.
        const badAccount = checkRemoteAccount(r.account ?? null, providerId, ctx);
        if (badAccount) return fail(badAccount);
        // A provider that isn't there any more: said now, not after the chat is made with no agent to start (startIn stops there).
        if (!binaryOf(providerId)) return fail(isGateway(providerId) ? `${providerName(providerId)} isn't set up any more on your Mac.` : `${providerName(providerId)} isn't installed on your Mac.`);
        // Web Claude's work runs where a chat the user starts on the Mac would: on the project's own Claude account (a phone's chat
        // stays on the default login unless it named one).
        const account = r.web === true && providerId === CLAUDE ? (accountByFolder[r.folder] ?? null) : (r.account ?? null);
        const slot = newSlot();
        dispatchChats({ type: "add", slot });
        // (With pictures, the backend sends the first message itself once the chat is ready: they never come through here.)
        startIn(slot, r.folder, false, false, r.hold_first ? undefined : r.text, undefined, undefined, { permissions: r.permissions === "auto" ? "auto" : "ask", preset: r.preset ?? null, workflow: r.workflow === "steps" ? "steps" : "chat", model: r.model ?? null, effort: r.effort ?? null }, providerId, account);
        void api.remoteNewChatDone(r.id, slot, null).catch(() => {});
      },
      () => fail("Lantern couldn't look up your projects."),
    );
  };
  useEffect(() => {
    const unlisten = api.onRemoteNewChat((r) => newChatRef.current(r)).catch(() => null);
    return () => {
      unlisten.then((f) => f?.());
    };
  }, []);
  // A paired phone asked to put a chat on Ask or Auto, or on a preset (the backend checked it; any window can emit this, so this
  // window checks again, reading Settings' "Let paired phones use Auto" itself). Nothing is asked of the user: with background tasks
  // running, whose restart the window would ask about, it just doesn't switch. The project's Permissions and preset aren't changed.
  const remoteSwitchRef = useRef<(slot: string, change: { permissions: string } | { preset: string } | { workflow: string }) => void>(() => {});
  remoteSwitchRef.current = (slot, change) => {
    const s = chats.slots[slot];
    const team = !!s && (hasThreads(chats, slot) || !!chats.agents[slot]);
    remoteContext().then((ctx) => {
      // (A chat on another provider than Claude's has no Auto and no Claude presets: the phone is told why, nothing restarts.)
      const onId = s?.provider ? providerIdOf(s.provider) : CLAUDE;
      const target = { known: !!s && !team, idle: s?.status === "idle", asleep: s?.status === "asleep", background: s?.backgroundTasks.length ?? 0, provider: onId === CLAUDE ? null : { name: providerName(onId), auto: capabilitiesOf(s?.provider).supports_auto_mode } };
      if (team) return;
      if (checkRemoteSwitch(change, target, ctx)) return;
      if ("permissions" in change) {
        const permissions: Permissions = change.permissions === "auto" ? "auto" : "ask";
        phoneMode.current[slot] = permissions;
        setSettings(slot, permissions, workflowOf(s));
      } else if ("workflow" in change) {
        const workflow: Workflow = change.workflow === "steps" ? "steps" : "chat";
        phoneFlow.current[slot] = workflow;
        setSettings(slot, permissionsOf(s), workflow);
      } else {
        applyPreset(findPreset(presets, change.preset), slot, false);
      }
    });
  };
  useEffect(() => {
    const offs = [api.onRemoteSetPermissions((r: RemoteSetPermissions) => remoteSwitchRef.current(r.slot, { permissions: r.permissions })), api.onRemoteSetPreset((r: RemoteSetPreset) => remoteSwitchRef.current(r.slot, { preset: r.preset })), api.onRemoteSetWorkflow((r: RemoteSetWorkflow) => remoteSwitchRef.current(r.slot, { workflow: r.workflow }))].map((p) => p.catch(() => null));
    return () => {
      offs.forEach((p) => p.then((f) => f?.()));
    };
  }, []);
  // A paired phone asked to move a chat to a Claude account (the backend checked it; any window can emit this, so this one checks again
  // against its own accounts and the chat as it is now). Nothing is asked of the user: a chat that is busy, or has background tasks
  // the restart would stop, just doesn't move. The project's own choice of account isn't changed.
  const remoteAccountRef = useRef<(slot: string, account: string | null) => void>(() => {});
  remoteAccountRef.current = (slot, account) => {
    const s = chats.slots[slot];
    remoteContext().then((ctx) => {
      const target = { known: !!s, thread: followsLead(chats, slot), moving: threadsMoving(slot), onClaude: !s?.provider || providerIdOf(s.provider) === CLAUDE, idle: s?.status === "idle", asleep: s?.status === "asleep", background: s?.backgroundTasks.length ?? 0 };
      if (checkRemoteSetAccount(account, target, ctx)) return;
      if ((accountBySlotRef.current[slot] ?? "") === (account ?? "")) return;
      moveToAccount(slot, account ?? "");
    });
  };
  useEffect(() => {
    const off = api.onRemoteSetAccount((r: RemoteSetAccount) => remoteAccountRef.current(r.slot, r.account)).catch(() => null);
    return () => {
      off.then((f) => f?.());
    };
  }, []);
  // A paired phone asked to close a chat (the backend checked it is listed and not busy): closed as the sidebar closes one, and
  // nothing is asked of the user, so one with background tasks is left open. A team's Lead or agent closes as the sidebar's Close
  // agent and Close team do, with what the person agreed on the phone to lose: an agent stopped, its worktree and branch removed
  // and its Lead told; a Lead after each of its agents, one at a time. The orchestra measures each again against what was agreed.
  const remoteCloseRef = useRef<(slot: string, agreed?: Record<string, CloseAgreed>, threads?: Record<string, string>) => void>(() => {});
  remoteCloseRef.current = (slot, agreed, threads) => {
    const s = chats.slots[slot];
    const team = !!s && (hasThreads(chats, slot) || !!chats.agents[slot]);
    const why = checkRemoteClose({ known: !!s, team, agreed: !!agreed, busy: !!s && isBusy(s), background: s?.backgroundTasks.length ?? 0 });
    if (why) return;
    if (!team) return closeChats([slot]);
    const none: CloseAgreed = { uncommitted: 0, unmerged_commits: 0 };
    if (chats.agents[slot]) return void doing.closeWorker(slot, agreed?.[slot] ?? none, threads?.[slot]).catch(() => {});
    const agents = Object.entries(chats.agents).filter(([, a]) => a.parent === slot).map(([a]) => a);
    agents
      .reduce((p, a) => p.then(() => doing.closeWorker(a, agreed?.[a] ?? none, threads?.[a])), Promise.resolve())
      .then(() => closeChats([slot]), () => {});
  };
  useEffect(() => {
    const off = api.onRemoteClose((r) => remoteCloseRef.current(r.slot, r.agreed, r.threads)).catch(() => null);
    return () => {
      off.then((f) => f?.());
    };
  }, []);
  // The presets a phone may choose between, as Settings › Models has them, and where it may start a chat: told again when an
  // endpoint is added or removed, so a phone isn't left offering one that is gone (or missing one that was just set up).
  const controlsKey = JSON.stringify([windowPresets(presets), phoneProviders, phoneModels, phoneAccounts, phoneRuns]);
  useEffect(() => {
    void api.remoteWindowControls(windowPresets(presets), phoneProviders, phoneModels, phoneAccounts, phoneRuns).catch(() => {});
  }, [controlsKey]);

  // An agent's conversation is recorded once it has one, so it can be told from the user's own chats.
  useEffect(() => {
    const ids = Object.keys(chats.agents).flatMap((slot) => chats.slots[slot]?.sessionId ?? []);
    if (ids.some((id) => !agentSessions.includes(id))) setAgentSessions([...new Set([...agentSessions, ...ids])]);
  }, [chats.slots, chats.agents]);

  // The chats that were open when Lantern last closed, offered back at launch until restored, dismissed, or a message
  // is sent in a new chat instead.
  const [offer, setOffer] = useState<SavedChat[]>(() => restorable(loadSaved(), new Set(agentSessions)));
  // What was saved before this launch says which conversations were agents' (an older version saved them as chats).
  useEffect(() => {
    const known = agentSessionsOf(loadSaved());
    if (known.some((id) => !agentSessions.includes(id))) setAgentSessions([...new Set([...agentSessions, ...known])]);
  }, []);
  // A worker's worktree is removed once its branch is merged: it isn't brought back from a folder that is gone.
  useEffect(() => {
    const folders = [...new Set(offer.filter((c) => c.orchestra?.role === "worker").map((c) => c.folder))];
    if (folders.length === 0) return setGoneChecked(true);
    // Settled either way, so a restore by itself (after an update) doesn't start before the offer is cleaned.
    api.foldersGone(folders).then(
      (gone) => {
        if (gone.length > 0) setOffer((o) => withoutGone(o, new Set(gone)));
        setGoneChecked(true);
      },
      () => setGoneChecked(true),
    );
  }, []);
  // Offered where their folders are now, once the moves are known.
  useEffect(() => {
    if (moves) setOffer((o) => toCurrentFolders(o, moves));
  }, [moves]);
  // Bumped per chat to remount its box when text is put into it from outside (Edit, a message that didn't go).
  // Per chat, so that filling one box leaves the other pane's as it is.
  const [boxEpochs, setBoxEpochs] = useState<Record<string, number>>({});
  const boxToFocus = useRef<Pane | null>(null);
  const rebuildBox = (slot: string, focus?: Pane) => {
    if (focus) boxToFocus.current = focus;
    setBoxEpochs((all) => ({ ...all, [slot]: (all[slot] ?? 0) + 1 }));
  };
  /** The pane `slot` is drawn in as things are now, or none: for what answers later than it was asked. */
  const paneOnScreen = (slot: string): Pane | undefined => (latestChats.current.active === slot ? "main" : latestShown.current === slot ? "side" : undefined);
  // Its box is read again. The keys follow only if they were in that chat's pane already: the box is about to be replaced.
  const refill = (slot: string) => {
    const pane = paneOnScreen(slot);
    rebuildBox(slot, pane && keyPane() === pane ? pane : undefined);
  };
  // A restore fills whichever chats it opens: whatever box is on screen is read again, and takes the focus.
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  useEffect(() => {
    if (restoreEpoch > 0) document.querySelector<HTMLTextAreaElement>("[data-pane=main] .composer textarea")?.focus();
  }, [restoreEpoch]);
  // After Edit the box has the text: focus it, so the user can go on typing.
  useEffect(() => {
    const pane = boxToFocus.current;
    boxToFocus.current = null;
    if (pane) document.querySelector<HTMLTextAreaElement>(`[data-pane=${pane}] .composer textarea`)?.focus();
  }, [boxEpochs]);
  // Chats whose sent pictures are being read back, to go into the box or out again: one of each at a time.
  const rereading = useRef(new Set<string>());
  /** `then` with `text` and its pictures as `withSent` has them; a second click while they're read does nothing. */
  const reread = (click: "edit" | "send", slot: string, sent: SentWith, text: string, draft: string | undefined, then: (again: Awaited<ReturnType<typeof withSent>>) => void) => {
    const key = `${click} ${slot}`;
    if (rereading.current.has(key)) return;
    rereading.current.add(key);
    withSent(slot, sent, text, draft)
      .then((again) => {
        const now = latestChats.current.slots[slot];
        if (!now) return;
        // Cleared, or given another conversation, meanwhile: the message isn't this one's to have.
        if (!now.items.some((it) => it.id === sent.id)) return to(slot)({ type: "notice", text: `${click === "send" ? "Not sent again" : "Not put back in the box"}: this chat holds another conversation now.` });
        then(again);
      })
      .finally(() => rereading.current.delete(key));
  };
  // Edit: the message goes back in the box to send as a new one, in front of anything typed. Nothing is sent or removed.
  const editInBox = (draft: string, sent?: SentWith, slot = active) => {
    const put = (text: string) => {
      drafts.current[slot] = prependDraft(drafts.current[slot] ?? "", text);
      // By the time the pictures are read, the user may be in the other pane, or the chat off screen.
      refill(slot);
    };
    if (!sent) return put(draft);
    reread(
      "edit",
      slot,
      sent,
      draft,
      undefined,
      (again) => {
        draftImages.current[slot] = { ...draftImages.current[slot], ...again.pictures };
        put(again.text);
        const { missing, which } = again;
        if (missing > 0) to(slot)({ type: "notice", text: `${which[0].toUpperCase()}${which.slice(1)} couldn't be read back, so ${missing === 1 ? "it was" : "they were"} left out.` });
      },
    );
  };

  // What won't go by itself (see the store's `returned`) goes back into that chat's box, saying why.
  useEffect(() => {
    for (const [slot, s] of Object.entries(chats.slots)) {
      if (!s.returned.length) continue;
      drafts.current[slot] = prependDraft(drafts.current[slot] ?? "", s.returned.map((r) => r.draft ?? draftOf(r.text)).join("\n\n"));
      // Their pictures go back with them.
      const pictures = picturesIn(s.returned.map((r) => r.text).join("\n"), s.pictures);
      if (Object.keys(pictures).length > 0) draftImages.current[slot] = { ...draftImages.current[slot], ...pictures };
      refill(slot);
      // One line says why; a picture first, being the one that asks something of the user.
      const why = (["picture", "stopped", "moved", "cleared"] as const).find((w) => s.returned.some((r) => r.why === w))!;
      const body = {
        picture: "Your message with a picture was never read. It's back in the box: attach the picture again.",
        stopped: "Your last message wasn't read before you stopped it. It's back in the box.",
        moved: "Your message wasn't sent: this chat holds another conversation now. It's back in the box.",
        cleared: "Your last message wasn't read before the chat was cleared. It's back in the box.",
      }[why];
      setHud({ key: Date.now(), kind: "warning", body, ...(slot === active ? {} : { chat: { slot, title: chatTitle(s, titles), project: basename(s.folder ?? "") } }) });
      to(slot)({ type: "returned_taken" });
    }
  }, [chats.slots]);

  // Pictures (and paths) that were still on their way when their box went, with no box for that chat on screen now: into
  // its draft, and no other's.
  const addLate = (slot: string, late: LateDrop) => {
    const s = latestChats.current.slots[slot];
    if (!s) return;
    const held = draftImages.current[slot] ?? {};
    const box = decodeDraft(drafts.current[slot] ?? "");
    const said = [...s.items.flatMap((it) => (it.type === "user" ? [it.text] : [])), ...s.queued];
    let n = Math.max(nextImage(box.text, { ...s.pictures, ...held }), highestImage(said) + 1);
    const next = { ...held };
    const fit = late.pictures.slice(0, Math.max(0, IMAGES_MAX - Object.keys(held).length));
    for (const picture of fit) next[n++] = picture;
    const note = lateNote(late, late.pictures.length - fit.length);
    const before = lateNotes.current[slot];
    if (note) lateNotes.current[slot] = before && !before.includes(note) ? `${before} ${note}` : note;
    const words = late.paths.length > 0 ? insertPaths(box.text, box.text.length, box.text.length, late.paths).text : box.text;
    const saved = encodeDraft(withTokens(words, next), box.pastes);
    draftImages.current[slot] = next;
    if (saved) drafts.current[slot] = saved;
    else delete drafts.current[slot];
    saveOpen();
  };
  // As this render has it: what calls it was made by an earlier one.
  const addLateNow = useRef(addLate);
  addLateNow.current = addLate;

  // A drop no box on screen takes (a request stands where the box is, or the side panel is over the whole chat with no
  // thread in it) goes into that chat's message all the same, and is said to: never nowhere.
  const strayDrop = async (paths: string[], at?: DropPoint) => {
    const pane = at ? paneAt(at.x, at.y) : keyPane();
    const theirs = pane === "side" ? latestShown.current : latestChats.current.active;
    // A box takes what lands on its own pane (see MessageInput).
    if (theirs && boxes.current[theirs]) return;
    const slot = theirs ?? latestChats.current.active;
    const s = latestChats.current.slots[slot];
    if (!s) return;
    const say = (body: string) => setHud({ key: Date.now(), kind: "warning", body });
    if (!s.folder) return say("Open a folder before adding files.");
    const takesPictures = capabilitiesOf(s.provider).supports_images !== false;
    // Counted as on their way, so a box that comes back meanwhile doesn't send without them.
    const coming = takesPictures ? Math.min(paths.filter(isPicturePath).length, IMAGES_MAX) : 0;
    addingBy.current[slot] = (addingBy.current[slot] ?? 0) + coming;
    const late = await readDrop(paths, takesPictures, api.takeDroppedPictures);
    addingBy.current[slot] -= coming;
    const box = boxes.current[slot];
    if (box) box(late);
    else addLateNow.current(slot, late);
    if (late.paths.length + late.pictures.length === 0) return say(late.note ?? "Those files couldn’t be added.");
    const name = theirs ? nameOnScreen(slot) : null;
    const asked = s.items.some((it) => it.type === "permission" && docksInPlaceOfBox(it));
    const where = asked ? "It’s in the message box once you’ve answered." : theirs ? "It’s in the message box." : "It’s in the chat behind the panel.";
    say(`Added to your message${name ? ` for ${name}` : ""}. ${where}`);
  };
  const strayNow = useRef(strayDrop);
  strayNow.current = strayDrop;
  useEffect(() => onFileDrop({ over: () => {}, drop: (paths, at) => void strayNow.current(paths, at) }), []);

  // Its unsent text back in the box, and the pictures that text names with it.
  const restoreDraft = (slot: string, c: SavedChat) => {
    if (!c.draft) return;
    drafts.current[slot] = c.draft;
    if (c.draftId) draftIds.current[slot] = c.draftId;
    else delete draftIds.current[slot];
    const put = (kept: KeptPictures) => {
      const pictures = picturesIn(c.draft, kept[draftKey(c)] ?? {});
      const held = draftImages.current[slot] ?? {};
      if (Object.keys(pictures).every((n) => held[Number(n)])) return;
      draftImages.current[slot] = { ...pictures, ...held };
      refill(slot);
    };
    // At once when they are read already, so no save in between sees this chat without them.
    if (keptPictures.current) put(keptPictures.current);
    else void keptLoad.then(put);
  };

  // A chat from last time, into `slot`: its conversation continued, or (typed but never sent) a new one in its folder;
  // either way with its unsent text back in the box. A chat that was part of an orchestra comes back as part of it: a worker
  // finds its main agent among the open chats (or, when that is being restored too, in `opened`, by its session).
  // Resolves to whether it opened.
  const restoreInto = (slot: string, c: SavedChat, opened: Record<string, { slot: string; ready: Promise<boolean> }> = {}): Promise<boolean> => {
    restoreDraft(slot, c);
    const o = c.orchestra;
    let team: TeamRole | undefined;
    if (o?.role === "main") team = { role: "main", review: o.review ? readReview(o.review) : undefined, coordinator: !!o.coordinator };
    else if (o?.role === "worker") {
      const parent = opened[o.parentSession] ?? openMainOf(o.parentSession);
      // An agent only comes back inside its team: without its main agent it stays closed, never an ordinary chat. A chat the
      // user moved under a coordinator is theirs, and comes back as a chat of its own.
      if (parent) team = { role: "worker", parent: parent.slot, name: o.name, branch: o.branch, base: o.base, isolation: o.isolation, readOnly: savedReadOnly(o), hidden: o.hidden, model: o.model, parentReady: parent.ready, adopted: o.adopted, resolved: o.resolved };
      else if (!o.adopted) return Promise.resolve(false);
    }
    if (c.sessionId) return resumeIn(slot, c.folder, c.sessionId, false, team, c.title);
    // Typed in the box but never sent: a new chat in its folder, as a main agent again if it was one.
    startIn(slot, c.folder, false, team?.role === "main", undefined, undefined, team?.role === "main" ? team.review : undefined);
    return Promise.resolve(true);
  };
  // What the restore card lists: agents aren't, they come back with their team.
  const offeredTop = offer.filter((c) => c.orchestra?.role !== "worker");
  const openAlready = (c: SavedChat) => (c.sessionId ? Object.entries(chats.slots).find(([, s]) => s.sessionId === c.sessionId)?.[0] : undefined);
  /** The main agent already open for this session, if there is one (already opened, so there is nothing to wait for). */
  const openMainOf = (session: string) => {
    const slot = Object.entries(chats.slots).find(([, s]) => s.orchestrator && s.sessionId === session)?.[0];
    return slot ? { slot, ready: Promise.resolve(true) } : undefined;
  };

  // One chat, on screen (in the empty chat on screen if there is one).
  // A team's agents come back with it (they are never offered on their own).
  const restoreOne = (offered: SavedChat) => {
    const team = offered.orchestra?.role === "main" && offered.sessionId ? offer.filter((w) => w.orchestra?.role === "worker" && w.orchestra.parentSession === offered.sessionId) : [];
    setOffer((o) => o.filter((x) => x !== offered && !team.includes(x)));
    // Chosen before the moves were read, it still goes where its folder is now.
    const c = { ...offered, folder: here(offered.folder) };
    const already = openAlready(c);
    if (already) return switchTo(already);
    if (!agentReady) return;
    const slot = takeSlot();
    const ready = restoreInto(slot, c);
    if (c.sessionId) {
      const opened = { [c.sessionId]: { slot, ready } };
      for (const w of team) {
        const own = newSlot();
        dispatchChats({ type: "add", slot: own });
        void restoreInto(own, { ...w, folder: here(w.folder) }, opened);
      }
    }
    setRestoreEpoch((e) => e + 1);
    setLastFolder(c.folder);
  };

  // Every chat: the one that was on screen comes back on screen, the others open behind it. Main agents of an orchestra
  // are opened first, so their workers can be put back under them.
  const restoreAll = () => {
    const ordered = screenFirst(toCurrentFolders(offer, moves ?? []));
    const [first] = ordered;
    if (!first || !agentReady) return;
    const isMain = (c: SavedChat) => c.orchestra?.role === "main";
    const teamOpen = ({ orchestra: o }: SavedChat) => o?.role !== "worker" || ordered.some((m) => isMain(m) && m.sessionId === o.parentSession) || !!openMainOf(o.parentSession);
    // The chat on screen, and the Lead of the team it is in, start now; every other chat is asleep in the sidebar until it is
    // opened, a Lead's agents (threads) too: they are listed for their Lead as asleep, and wake when opened or messaged.
    const leadSlots = Object.entries(chats.slots).flatMap(([slot, s]) => (s.orchestrator && s.sessionId ? [[s.sessionId, slot, s.status] as const] : []));
    const lazy = (c: SavedChat) => !startsNow(c, first);
    // An agent whose Lead is asleep comes back with that team when it wakes, not on its own now.
    const asleepLeads: Record<string, string> = Object.fromEntries(leadSlots.filter(([, , status]) => status === "asleep").map(([session, slot]) => [session, slot]));
    const waitsForLead = (c: SavedChat) => c.orchestra?.role === "worker" && c.orchestra.parentSession in asleepLeads && !openAlready(c);
    // The ones that start now go first (into the empty chat on screen), each Lead before its agents.
    const inOrder = [...ordered.filter(isMain), ...ordered.filter((c) => !isMain(c) && teamOpen(c))].filter((c) => !waitsForLead(c)).sort((a, b) => Number(lazy(a)) - Number(lazy(b)));
    setOffer([]);
    const opened: Record<string, { slot: string; ready: Promise<boolean> }> = {};
    let onScreen: string | undefined;
    inOrder.forEach((c, i) => {
      const already = openAlready(c);
      let slot: string;
      if (already) {
        slot = already;
      } else {
        // The first goes into the empty chat on screen, if there is one; the rest into chats of their own.
        slot = i === 0 ? takeSlot() : newSlot();
        if (i !== 0) dispatchChats({ type: "add", slot });
        if (i !== 0 && lazy(c) && c.sessionId) {
          restoreDraft(slot, c);
          const o = c.orchestra;
          if (o?.role === "main") {
            to(slot)({ type: "orchestrator_set", on: true });
            if (o.coordinator) to(slot)({ type: "coordinator_set", on: true });
            if (o.review) to(slot)({ type: "review_set", review: readReview(o.review) });
            asleepLeads[c.sessionId] = slot;
          }
          to(slot)({ type: "sleep", folder: c.folder, sessionId: c.sessionId, title: c.title, saved: { ...c, active: false } });
          // An agent is part of its team in the sidebar and on the canvas, asleep or not: under its Lead if that is asleep too, and
          // under one that is awake (open already, or opened in this restore) as a thread listed for it as asleep.
          const awakeLead = o?.role === "worker" ? (opened[o.parentSession] ?? openMainOf(o.parentSession)) : undefined;
          const lead = o?.role === "worker" ? (asleepLeads[o.parentSession] ?? awakeLead?.slot) : undefined;
          if (o?.role === "worker" && lead) {
            dispatchChats({ type: "adopt", slot, meta: { parent: lead, name: o.name, brief: "", folder: c.folder, branch: o.branch, base: o.base, isolation: o.isolation, ...(savedReadOnly(o) ? { readOnly: true } : {}), ...(o.model ? { model: o.model } : {}), ...(o.hidden ? { hidden: true } : {}), ...(o.adopted ? { adopted: true } : {}), ...(o.resolved ? { resolved: o.resolved } : {}) } });
            if (awakeLead && !(o.parentSession in asleepLeads)) {
              const info = { name: o.name, branch: o.branch, adopted: !!o.adopted, folder: c.folder, sessionId: c.sessionId };
              void awakeLead.ready.then((ok) => {
                if (ok) void registerAsleep(lead, slot, info);
              });
            }
          }
        } else {
          const ready = restoreInto(slot, c, opened);
          if (isMain(c) && c.sessionId) opened[c.sessionId] = { slot, ready };
        }
      }
      if (c === first) onScreen = slot;
    });
    if (onScreen) dispatchChats({ type: "activate", slot: onScreen });
    setRestoreEpoch((e) => e + 1);
    // The project to reopen next time is a chat's, never an agent's worktree.
    setLastFolder((inOrder.find((c) => c.orchestra?.role !== "worker") ?? first).folder);
  };

  const syncChanges = (slot: string) =>
    api.changeSummary(slot).then((files) => to(slot)({ type: "changes_synced", files }), () => {});

  // A revert finished: the chat says what it did, keeps Undo for it and tells Claude with the next message.
  const revertDone = (slot: string, req: RevertRequest, outcomes: RevertOutcome[]) => {
    to(slot)({ type: "revert_done", since: sinceLabel(chats.slots[slot]?.items ?? [], req.scope, req.turn), outcomes });
    syncChanges(slot);
  };
  const undoRevert = (slot: string) => {
    const undo = chats.slots[slot]?.revertUndo;
    if (!undo) return;
    api.undoRevert(slot, undo.files).then(
      (outcomes) => {
        to(slot)({ type: "revert_undone", id: undo.id, outcomes });
        syncChanges(slot);
      },
      (e) => to(slot)({ type: "failed", text: errText(e) }),
    );
  };

  // A command can create or change files without an edit (cp, mv, a generator): re-check once each one finishes.
  const commandsDone = countFinished(state.items, "Bash") + shellsDone(state.items);
  useEffect(() => {
    if (commandsDone > 0) syncChanges(active);
  }, [commandsDone]);

  // Coming back to the window: files may have changed meanwhile (an editor, git), so re-check the chat on screen.
  useEffect(() => {
    const onFocus = () => state.folder && syncChanges(active);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, state.folder]);

  // The skills and commands on disk, which tell claude's command list apart (refreshed when claude lists them again).
  // Kept per chat: a background chat's sends use its own skills, and a result that lands after the chat moved on is dropped.
  const [skillIndexBy, setSkillIndexBy] = useState<Record<string, SkillEntry[]>>({});
  useEffect(() => {
    if (!state.folder || !state.commands.length) return;
    let live = true;
    api.skillIndex(active).then((index) => live && setSkillIndexBy((all) => ({ ...all, [active]: index })), () => {});
    return () => {
      live = false;
    };
  }, [active, state.folder, state.commands]);
  const shownCommands = paneShown ? chats.slots[paneShown]?.commands : undefined;
  useEffect(() => {
    if (!paneShown || !shownCommands?.length) return;
    api.skillIndex(paneShown).then((index) => setSkillIndexBy((all) => ({ ...all, [paneShown]: index })), () => {});
  }, [paneShown, shownCommands]);
  const skillNames = (slot: string) => new Set(describeCommands(chats.slots[slot]?.commands ?? [], skillIndexBy[slot] ?? NO_SKILLS).filter((c) => c.kind === "skill").map((c) => c.name));

  // MCP servers that need something, for the "/" menu: checked when a chat is ready and after its turns (not more
  // than once every 30s). claude.ai connectors you never set up aren't listed: they're optional.
  const [mcpIssues, setMcpIssues] = useState<Record<string, McpIssue[]>>({});
  const mcpCheckedAt = useRef<Record<string, number>>({});
  useEffect(() => {
    if (!caps.supports_skills || state.status !== "idle" || !state.folder || Date.now() - (mcpCheckedAt.current[active] ?? 0) < 30_000) return;
    mcpCheckedAt.current[active] = Date.now();
    const slot = active;
    api.claudeRequest<{ mcpServers?: McpServer[] }>(slot, { subtype: "mcp_status" }).then(
      (r) => {
        const issues = (r.mcpServers ?? [])
          .filter((m) => m.scope !== "claudeai" && (m.status === "needs-auth" || m.status === "failed"))
          .map((m) => ({ name: m.name.replace(/^plugin:[^:]+:/, ""), problem: m.status === "failed" ? "couldn't connect" : "needs you to log in" }));
        setMcpIssues((all) => ({ ...all, [slot]: issues }));
      },
      () => {},
    );
  }, [active, state.status, state.folder]);

  // Step by step's flavours as the prompt has them, for the notes that repeat them (switching flavour, an unread page).
  const [guides, setGuides] = useState<Guides>({});
  useEffect(() => {
    api.stepsGuide().then((list) => setGuides(guidesByFlavour(list)), () => {});
  }, []);

  // A flavour picked since the chat's last message goes with this one, in a note telling Claude.
  // `draft`: the box's text as sent, with its paste placeholders (kept on the message so Edit can bring them back).
  // `auto`: sent by Lantern from agents' notes, not typed by the user.
  // `switchTo`: a flavour this message switches to itself (a page's button, the badge mid-chat), over any pick.
  const mapNoted = useRef<Record<string, string>>({});
  // `auto`: Lantern sends it, not the user: an automatic turn, which counts toward the cap of them, unless `byUser` (a person's
  // click sent it). `notes`: the notes that waited for it. `byUser` without `auto` is what Lantern writes for a click and the
  // chat shows as a message (see clickIn): the Mac gets both flags either way, so no Auto judge reads it as the user's words.
  // `pictures`: those that may go with it, by their `[Image #n]`: only the ones `text` names do. Whoever sends a message that
  // waited hands the chat's own; a text that merely names a number (recalled, or a click's) gets none.
  const sendIn = (slot: string, text: string, draft?: string, auto = false, switchTo?: { flavour: Flavour; explain: boolean }, pictures?: Record<number, PastedImage>, notes = false, byUser = false) => {
    // A slash command goes as typed: no note can be put in front of it, and a picked flavour waits for the next message.
    const slash = !takesShellContext(text);
    const pick = slash ? null : (switchTo?.flavour ?? chats.slots[slot]?.flavourPick ?? null);
    const explain = pick !== null && canExplain(pick) && (switchTo ? switchTo.explain : !!chats.slots[slot]?.explainPick);
    const chat = chats.slots[slot];
    // Claude's last reply looked like a page Lantern couldn't read: it hears so with this message, and the headings.
    // (A message sent mid-turn says nothing of either: the reply it would judge is still being written.)
    const whole = !slash && chat && chat.status !== "running";
    const unread = whole && chat.mode === "steps" && !pick ? pageNote(chat.items, chatFlavour(chat), guides) : null;
    // The latest Architecture Overview's map doesn't read, so the Plan tab can't draw it: said once for each Overview.
    const map = whole && chat.mode === "steps" ? architectureMap(pagesOf(chat.items)) : null;
    const broken = map?.kind === "broken" && mapNoted.current[slot] !== map.page ? mapNote(map) : null;
    if (map?.kind === "broken" && broken) mapNoted.current[slot] = map.page;
    const kept = auto || byUser ? {} : picturesIn(text, pictures ?? {});
    // A token that came with no picture (recalled, typed) must not pick up one another message holds.
    text = disown(text, kept, chat?.pictures ?? {});
    draft = draft && disown(draft, kept, chat?.pictures ?? {});
    const images = imagesIn(text, kept);
    // A message with pictures goes under an id claude records it by, so they can be read back from its transcript.
    const record = images.length ? crypto.randomUUID() : undefined;
    if (record) keepSent(record, images);
    to(slot)({ type: "user_sent", text, ...(record ? { pictures: kept, record } : {}), ...(auto ? { auto } : {}), ...(byUser ? { click: true } : {}), ...(pick ? { switchedTo: pick, ...(explain ? { explained: true } : {}) } : {}), ...(draft ? { draft } : {}) });
    // The user's own words, sent mid-turn, that don't reach the agent wait with what is held. (The queue goes as typed: not
    // Lantern's own messages.)
    const holdBack = chat?.status === "running" && (!auto || byUser);
    // Commands run since the last message go first, so Claude sees what they printed; skills named mid-message get
    // a note so Claude uses them.
    const items = chats.slots[slot]?.items ?? [];
    const noted = withSkillNote(text, skillNames(slot));
    // Files reverted since the last message: Claude is told, so it doesn't act on what it last wrote.
    const reverted = withRevertNote(withPageNote([unread, broken].filter(Boolean).join("\n\n") || null, pick ? withFlavourNote(pick, noted, { guide: guides[pick]?.text, explain, explainGuide: guides.explain?.text }) : noted), chats.slots[slot]?.revertNotes ?? []);
    // A chat opened from a place the folder moved from: Claude is told once that the paths in earlier messages are old.
    const moved = withMovedNote(reverted, chats.slots[slot]?.movedFrom ?? null, chats.slots[slot]?.folder ?? null);
    api.sendMessage(slot, withShellContext(items, moved), auto || byUser, images.length ? images : undefined, notes, byUser, record).then(
      (turn) => typeof turn === "number" && to(slot)({ type: "turn_numbered", turn }),
      // An automatic message the Mac refused (the chat had its cap of them) waits, in front of any notes that came since.
      // Notes that failed otherwise (its agent was down) wait again too, as the Mac keeps them, for when the chat runs again.
      (e) => {
        if ((notes || (auto && !byUser)) && errText(e) === PAUSED_REFUSAL) return to(slot)({ type: "notes_refused", text });
        if (holdBack) to(slot)({ type: "send_held", text });
        to(slot)({ type: "turn_failed", text: errText(e) });
        if (notes) to(slot)({ type: "notes_returned", text });
      },
    );
  };

  /** Sends what Lantern writes for a click of the user's (see sendIn's `byUser`). */
  const clickIn = (slot: string, text: string) => sendIn(slot, text, undefined, false, undefined, undefined, false, true);

  /** `text` and its draft naming again the pictures a sent message took (see lib/images.ts `renumbered`). */
  const withSent = async (slot: string, sent: SentWith, text: string, draft?: string) => {
    const fetched = sent.record ? await fetchSent(slot, sent.record).catch(() => []) : [];
    const images = fetched.slice(-sent.count).flatMap((p) => (p ? [{ media_type: p.media_type, data: p.data }] : []));
    const from = nextImage(drafts.current[slot] ?? "", { ...chats.slots[slot]?.pictures, ...draftImages.current[slot] });
    const again = renumbered(text, images, from);
    const missing = sent.count - images.length;
    const which = sent.count === 1 ? "its picture" : missing === sent.count ? "its pictures" : `${missing} of its ${sent.count} pictures`;
    return { ...again, draft: draft && renumbered(draft, images, from).text, missing, which };
  };

  // "!command" in the chat box: run in the chat's folder, its output streaming into the conversation.
  const shellSeq = useRef(0);
  const runSeq = useRef(0);
  // The project a chat belongs to: its Lead's folder for an agent (its own folder is a worktree), else its own.
  const projectFolderOf = (slot: string) => {
    const parent = chats.agents[slot]?.parent;
    return (parent && chats.slots[parent]?.folder) || chats.slots[slot]?.folder || null;
  };
  const runShell = (slot: string, command: string) => {
    const id = `sh-${Date.now().toString(36)}-${++shellSeq.current}`;
    to(slot)({ type: "shell_started", id, command });
    api.runShell(slot, id, command).catch((e) => {
      to(slot)({ type: "ui_event", event: { kind: "shell_output", id, text: errText(e) } });
      to(slot)({ type: "ui_event", event: { kind: "shell_done", id, code: null, stopped: false } });
    });
  };

  // What keeps a team from running unwatched: the pause when the plan reaches the user's limit (while it lasts, nothing
  // below starts a turn by itself).
  const guards = useTeamGuards(chats, {
    stop: (slot) => stopIn(slot),
    // Only the Resume button sends (after the plan's limit): the user's own message when it carries what they queued.
    send: (slot, text, click, pictures) => (click ? clickIn(slot, text) : sendIn(slot, text, undefined, false, undefined, pictures)),
    queue: (slot, items) => to(slot)({ type: "queue_set", items }),
    queueClick: (slot, text) => to(slot)({ type: "click_queued", text }),
    warn: (text) => setHud({ key: Date.now(), kind: "warning", body: text }),
    paused: (text) => {
      setHud({ key: Date.now(), kind: "warning", detail: "Paused", body: text });
      const why = text.replace(/^Paused: /, "");
      if (!windowFocused()) void notify({ id: "paused", group: "paused", title: "Your threads are paused", body: why.charAt(0).toUpperCase() + why.slice(1) }, "waiting");
    },
  });
  const paused = guards.pause !== null;
  // Routines: prompts that go out by themselves while Lantern is open. Each run is a new chat in the project, opened behind the
  // one on screen on the routine's own Permissions and model, and sent the prompt once it is ready.
  const routines = useRoutines({
    ready: agentReady,
    chats: chats.slots,
    send: sendIn,
    open: async (r) => {
      const folder = here(r.folder);
      const gone = await api.foldersGone([folder]).catch(() => [] as string[]);
      if (gone.length > 0) throw new Error("its project folder isn't there any more");
      if (!agentReady) throw new Error("No agent provider is ready");
      const slot = newSlot();
      dispatchChats({ type: "add", slot });
      routineSlots.current[slot] = { name: r.name, model: r.model };
      // Its model is one of Claude's, so it runs on Claude wherever the project's last chat was (on the project's own when there is no Claude).
      startIn(slot, folder, false, false, undefined, r, undefined, false, isAvailable(CLAUDE) ? CLAUDE : providerFor(folder));
      return slot;
    },
  });

  // A message for a working chat goes to it at once, unless it must wait for the turn to end (see lib/midTurn.ts).
  const holdsMessages = (slot: string) => heldMidTurn({ switching: !!switches[slot], planPaused: guards.heldSlots.includes(slot), provider: providerIdOf(chats.slots[slot]?.provider) });
  // What a button sends the chat on screen goes as what is typed in its box does: at once, or held. Review comments are the
  // user's own words (sendOrHold); Free up space, Summarize and Ship are Lantern's (clickOrHold, clickIn).
  // The Cards buttons (Next, a deck's answers, a card's question) stay the user's: the user's hooks run on them. The flavour
  // badge's "Continue in" is Lantern's words, so it is a click.
  // Beside what was pressed or typed, a deck's answers name the deck and a card's question carries the card's title, both
  // Claude's words, which an Auto judge therefore reads as the user's (as it reads the diff lines review comments quote).
  const holding = () => state.status === "running" && holdsMessages(active);
  const sendOrHold = (text: string) => (holding() ? dispatch({ type: "queue_set", items: [...state.queued, text] }) : sendIn(active, text));
  const clickOrHold = (text: string) => (holding() ? dispatch({ type: "click_queued", text }) : clickIn(active, text));

  // What holds a chat's queue back past the end of a turn, in the words its rows use: a plan pause (it goes on Resume), or a
  // change of settings being made (it goes with the message that carries the chat on).
  const queueWaitsFor = (slot: string) => {
    if (guards.heldSlots.includes(slot)) return "Sent after you resume";
    const p = switches[slot];
    return p && !(p.phase === "waiting" && p.when === "finished") ? "Sent once the settings have switched" : undefined;
  };

  // A chat's queued messages go out when its turn ends normally, whether or not it's on screen.
  const prevStatus = useRef<Record<string, Status>>({});
  useEffect(() => {
    // A chat stopped for a change keeps its queue for after the change (it goes with the carry-on message), and its notes too.
    const held = (slot: string) => queueWaitsFor(slot) !== undefined;
    const due = queuesToSend(prevStatus.current, chats.slots).filter(({ slot }) => !held(slot));
    // A turn that just ended may have changed files outside Claude's edits (a shell rm, git checkout): re-check them.
    const ended = Object.entries(chats.slots).filter(([slot, s]) => prevStatus.current[slot] === "running" && s.status === "idle");
    for (const [slot] of ended) syncChanges(slot);
    if (ended.length) setFinishedAt((f) => ({ ...f, ...Object.fromEntries(ended.map(([slot]) => [slot, new Date()])) }));
    // No toast about the chat on screen: you're already looking at it (a macOS notification covers being away).
    prevStatus.current = Object.fromEntries(Object.entries(chats.slots).map(([slot, s]) => [slot, s.status]));
    for (const { slot, text, click, rest } of due) {
      to(slot)({ type: "queue_set", items: rest });
      if (click) clickIn(slot, text);
      else sendIn(slot, text, undefined, false, undefined, chats.slots[slot]?.pictures);
    }
    // Notes from an orchestra's workers go to the main agent as soon as it is idle (not only when a turn ends: it is
    // usually idle when a worker finishes), joined into one message. Not to a chat that was just sent its queue above: this
    // render still has it idle, and a second message would start a second turn on top of that one.
    for (const { slot, text } of wakesToSend(chats.slots, new Set(due.map((d) => d.slot))).filter(({ slot }) => !held(slot))) {
      to(slot)({ type: "wakes_taken" });
      sendIn(slot, text, undefined, true, undefined, undefined, true);
    }
  }, [chats.slots, paused, guards.heldSlots.join(","), switches]);

  // A question asked in a window of its own names its chat when a thread is beside its chat and it could be either of them.
  const nameOnScreen = (slot: string) => (paneShown && (slot === paneShown || slot === active) ? `“${chats.agents[slot]?.name ?? chatTitle(chats.slots[slot], titles)}”` : null);

  /**
   * Restarting a chat's claude (a new mode, effort or preset) stops what it runs in the background: workflows,
   * background subagents and commands. With any running, ask first; `go` runs only if the answer is yes.
   */
  const unlessBackground = async (slot: string, go: () => void) => {
    const n = chats.slots[slot]?.backgroundTasks.length ?? 0;
    if (n > 0) {
      const them = n === 1 ? "it" : "them";
      const agent = agentName(chats.slots[slot]?.provider);
      const sure = await ask(`${n === 1 ? "A background task is" : `${n} background tasks are`} running in ${nameOnScreen(slot) ?? "this chat"} (a workflow, a subagent or a command). Changing this restarts ${agent}, which stops ${them}.`, {
        title: `Restart ${agent}?`,
        kind: "warning",
        okLabel: "Restart anyway",
        cancelLabel: "Keep running",
      });
      if (!sure) return;
    }
    go();
  };

  // /clear drops the conversation (the files it changed stay), so it's asked about first.
  const clearChat = async (slot: string) => {
    const sure = await ask("The agent forgets this conversation. The files it changed stay as they are.", {
      title: nameOnScreen(slot) ? `Clear ${nameOnScreen(slot)}?` : "Clear this conversation?",
      kind: "warning",
      okLabel: "Clear",
      cancelLabel: "Keep it",
    });
    if (sure) void api.conversationAction(slot, "clear").catch((e) => to(slot)({ type: "failed", text: errText(e) }));
  };

  /** The review setting of a chat that has just started or come back able to start threads (it started with it, see `review_threads`): shown. */
  const startReview = (slot: string, review: ReviewSetting = NO_REVIEW) => {
    to(slot)({ type: "review_set", review });
  };
  /** The chat's "Review a thread's work before merging" setting: kept with the chat, and told to its claude with its next message. */
  const changeReview = (slot: string, review: ReviewSetting) => {
    const was = chats.slots[slot];
    if (!was?.orchestrator) return;
    to(slot)({ type: "review_set", review });
    // Each switch is told to the app on its own, and only when it changed (they share one setting object, see ReviewSetting).
    if (review.on !== was.review.on) api.setReview(slot, review.on).catch((e) => to(slot)({ type: "notice", text: errText(e) }));
    if (!!review.answers !== !!was.review.answers) api.setAnswers(slot, !!review.answers).catch((e) => to(slot)({ type: "notice", text: errText(e) }));
  };
  /** A chat still has threads, which would be left with nobody to report to if it went to Step by step. */
  const holdsAgents = (slot: string) => hasThreads(chats, slot);
  const STILL_HAS_THREADS = "This chat still has threads. Close them first, then switch its Workflow.";

  /**
   * Sets a chat's Permissions and Workflow together (they are one restart of its claude): Permissions Ask or Auto, the
   * same in every workflow; Workflow Chat or Step by step. A Chat on a provider that can start threads gets the thread tools
   * (see restart_session), and Step by step takes them away, which needs the chat's threads closed first. A thread keeps its
   * Workflow, and its Permissions are capped by its lead's (the backend lowers them and says so).
   */
  const setSettings = (slot: string, permissions: Permissions, workflow: Workflow) =>
    unlessBackground(slot, () => {
      const s = chats.slots[slot];
      if (!s) return;
      const agent = !!chats.agents[slot];
      const launched = launchOf(permissions, agent ? workflowOf(s) : workflow);
      const { mode, autoApprove } = launched;
      const threads = !agent && launched.threads && capabilitiesOf(s.provider).can_lead_team;
      if (!agent && s.orchestrator && !threads && holdsAgents(slot)) return to(slot)({ type: "notice", text: STILL_HAS_THREADS });
      if (mode !== "steps") to(slot)({ type: "flavour_picked", flavour: null });
      to(slot)({ type: "mode_changed", mode, autoApprove });
      if (!agent) to(slot)({ type: "orchestrator_set", on: threads });
      if (s.folder) restart(slot, mode, settingsFor(slot).effort, { autoApprove, ...(agent || threads === s.orchestrator ? {} : { team: threads }) });
      if (threads && !s.orchestrator) startReview(slot);
    });
  const changePermissions = (permissions: Permissions, slot = active) => {
    delete phoneMode.current[slot];
    const s = chats.slots[slot];
    if (!s) return;
    // Back to what it runs while a change waits: that change is dropped.
    if (switches[slot] && permissionsOf(s) === permissions) return queueSwitch(slot, { permissions }, switches[slot].when);
    if (permissionsOf(s) !== permissions) changeOrAsk(slot, { permissions }, () => setSettings(slot, permissions, workflowOf(s)));
  };
  const changeWorkflow = (workflow: Workflow, slot = active) => {
    delete phoneFlow.current[slot];
    const s = chats.slots[slot];
    if (!s) return;
    if (switches[slot] && workflowOf(s) === workflow) return queueSwitch(slot, { workflow }, switches[slot].when);
    if (workflowOf(s) === workflow) return;
    if (workflow === "steps" && holdsAgents(slot)) return to(slot)({ type: "notice", text: STILL_HAS_THREADS });
    changeOrAsk(slot, { workflow }, () => setSettings(slot, permissionsOf(s), workflow));
  };

  // Step by step's flavour as you see it (and whether Explain as you go is on): one you picked and haven't sent yet, or
  // the conversation's.
  const inConversation = (s: typeof state) => (s.mode === "steps" ? flavourState(s.items, s.flavourStart, s.explainStart) : { flavour: null, explain: false });
  const chatFlavourState = (s: typeof state) => (s.mode === "steps" && s.flavourPick ? { flavour: s.flavourPick, explain: s.explainPick } : inConversation(s));
  const chatFlavour = (s: typeof state) => chatFlavourState(s).flavour;
  const { flavour, explain } = chatFlavourState(state);
  // Picking the flavour (and option) the chat is already in takes back a pick; one from outside Step by step switches to it.
  // `wantExplain`: the Explain as you go option; left out, it stays as it is when the new flavour has it.
  const pickFlavour = (next: Flavour | null, wantExplain?: boolean) => {
    const inChat = inConversation(state);
    const explainNext = next !== null && canExplain(next) && (wantExplain ?? explain);
    const pick = next === inChat.flavour && explainNext === inChat.explain ? null : next;
    if (state.mode !== "steps") {
      if (holdsAgents(active)) return dispatch({ type: "notice", text: STILL_HAS_THREADS });
      return unlessBackground(active, () => {
        const autoApprove = permissionsOf(state) === "auto";
        dispatch({ type: "flavour_picked", flavour: pick, explain: explainNext });
        dispatch({ type: "mode_changed", mode: "steps", autoApprove });
        dispatch({ type: "orchestrator_set", on: false });
        if (state.folder) restart(active, "steps", settingsFor(active).effort, { autoApprove, ...(state.orchestrator ? { team: false } : {}) });
      });
    }
    dispatch({ type: "flavour_picked", flavour: pick, explain: explainNext });
  };
  // The badge on a Step-by-step chat that's under way switches to another flavour at once, while Claude is idle: "Continue
  // in Review." goes with the note, and Claude starts the flavour from where the work is. Busy, or only turning Explain as
  // you go on or off (which shouldn't start the flavour over), it waits for your next message.
  const pickFlavourNow = (next: Flavour, wantExplain?: boolean) => {
    const inChat = inConversation(state);
    const explainNext = canExplain(next) && (wantExplain ?? explain);
    if (state.mode !== "steps" || state.status !== "idle" || !state.items.length || next === inChat.flavour) return pickFlavour(next, wantExplain);
    if (state.flavourPick) dispatch({ type: "flavour_picked", flavour: null, explain: false });
    sendIn(active, continueText(FLAVOUR_LABEL[next], explainNext), undefined, false, { flavour: next, explain: explainNext }, undefined, false, true);
  };

  /**
   * Switches a chat to a preset (and makes it its folder's): its claude restarts on the same session with the
   * preset's models, as for a new mode.
   */
  /** A long chat goes on in a fresh session with only its words carried over: each message then sends far less. */
  const continueFresh = (slot: string) => {
    to(slot)({ type: "restarting", fresh: true });
    api.continueFresh(slot).then(() => to(slot)({ type: "session_ready" })).catch((e) => to(slot)({ type: "failed", text: errText(e) }));
  };
  const switchPreset = (h: Preset, slot = active) => changeOrAsk(slot, { preset: h.id }, () => unlessBackground(slot, () => applyPreset(h, slot)));
  // `remember`: it also becomes the folder's preset, for the project's next chats; a phone's switch doesn't (nobody chose it at the Mac).
  const applyPreset = (h: Preset, slot: string, remember = true) => {
    // A preset picked for a thread takes the place of its own model and effort.
    if (ownPrefs.current[slot]?.thread) setThreadOwn(slot, null);
    setPresetBySlot((all) => ({ ...all, [slot]: h.id }));
    const folder = chats.slots[slot]?.folder;
    if (!folder) return;
    if (remember) setPresetByFolder({ ...presetByFolder, [folder]: h.id });
    to(slot)({ type: "restarting" });
    api.applyPreset(slot, settingsFor(slot, h)).then(() => to(slot)({ type: "session_ready" })).catch((e) => to(slot)({ type: "failed", text: errText(e) }));
  };
  const putSwitch = (slot: string, p: (Pending & { phone?: boolean }) | null) =>
    setSwitches((all) => {
      const { [slot]: _gone, ...rest } = all;
      return p ? { ...rest, [slot]: p } : rest;
    });
  // What the window knows the chat runs on: the provider's model and effort it may not (a phone changed them on the backend).
  const currentOf = (slot: string): Current => {
    const s = chats.slots[slot];
    return { permissions: s ? permissionsOf(s) : "ask", workflow: s ? workflowOf(s) : "chat", preset: presetOf(slot).id, conversation: {} };
  };
  const queueSwitch = (slot: string, change: Change, when: When, phone = false) => {
    const s = chats.slots[slot];
    if (!s) return;
    const prev = switches[slot];
    if (prev && prev.phase !== "waiting") return to(slot)({ type: "notice", text: "This chat is switching already. Change it again once it has." });
    const next = queueChange(prev, change, when, currentOf(slot));
    putSwitch(slot, next && { ...next, phone: !!prev?.phone || phone });
    // Stopped once: another change asked for now doesn't stop it again.
    if (next?.when === "now" && !s.stopRequested && (s.status === "running" || hasPendingPrompt(s.items))) stopIn(slot, false, true);
  };
  // A change picked at the Mac: made at once on a chat doing nothing, else asked about.
  const changeOrAsk = (slot: string, change: Change, apply: () => void) => {
    const s = chats.slots[slot];
    if (!s || !isBusy(s)) return apply();
    // A chat and its threads work together: one isn't stopped and restarted under the others. (A thread's provider, model and effort
    // are its own affair: a phone's change to those waits as any chat's does, see `remoteQueueRef`.)
    if (holdsAgents(slot) || chats.agents[slot]) return to(slot)({ type: "notice", text: "A chat with threads, and its threads, change once they have finished their turn." });
    setAskSwitch({ slot, change });
  };
  const applyConversation = (slot: string, change: ConversationChange) => {
    to(slot)({ type: "restarting" });
    api.conversationSettings(slot, change).then(
      (config) => {
        to(slot)({ type: "provider_set", provider: { id: config.provider, capabilities: config.capabilities } });
        to(slot)({ type: "session_ready" });
      },
      (e) => {
        to(slot)({ type: "session_ready" });
        to(slot)({ type: "failed", text: errText(e) });
      },
    );
  };
  /** Marks the slot's switch: `over` lays fields on it as it is now (another render may have moved it on). */
  const touchSwitch = (slot: string, over: Partial<Pending>) => setSwitches((all) => (all[slot] ? { ...all, [slot]: { ...all[slot], ...over } } : all));
  const applyStep = (slot: string, s: State, step: "settings" | "preset" | "conversation", p: Pending & { phone?: boolean }) => {
    const c = p.change;
    if (step === "preset" && c.preset) {
      // Only a preset the window still has (one deleted while it waited isn't swapped for the default).
      const h = presets.find((x) => x.id === c.preset);
      if (!h) return touchSwitch(slot, { note: "That preset is gone, so this chat stays on its own." });
      return applyPreset(h, slot, !p.phone);
    }
    if (step === "conversation" && c.conversation) return applyConversation(slot, c.conversation);
    const workflow = c.workflow ?? workflowOf(s);
    const settle = (permissions: Permissions) => {
      // Nothing left to change (the Auto asked for was refused): no restart for nothing.
      if (permissions === permissionsOf(s) && workflow === workflowOf(s)) return;
      if (p.phone) {
        if (c.permissions) phoneMode.current[slot] = permissions;
        if (c.workflow) phoneFlow.current[slot] = c.workflow;
      }
      setSettings(slot, permissions, workflow);
    };
    if (!(p.phone && c.permissions === "auto")) return settle(c.permissions ?? permissionsOf(s));
    // Auto from a phone is the Mac's to allow, then as now: it may have been turned off while the change waited. Nothing else is
    // done while it is asked; the reason is said once everything is done (a restart clears what the chat's banner says).
    touchSwitch(slot, { inFlight: true });
    remoteContext().then(
      (ctx) => {
        settle(ctx.allowAuto ? "auto" : permissionsOf(s));
        touchSwitch(slot, { inFlight: false, ...(ctx.allowAuto ? {} : { note: "Auto from a phone was turned off on this Mac, so this chat stays on Ask." }) });
      },
      () => touchSwitch(slot, { inFlight: false, note: "Lantern couldn't read its Settings, so this chat stays on Ask." }),
    );
  };
  // The end of a switch: what was refused along the way is said now, after any restart and the carry-on message.
  const endSwitch = (slot: string, p: Pending) => {
    putSwitch(slot, null);
    if (p.note) to(slot)({ type: "notice", text: p.note });
  };
  // A waiting change is applied once the chat can take it, a restart at a time; after a stop, the agent is told to carry on.
  useEffect(() => {
    for (const [slot, p] of Object.entries(switches)) {
      const s = chats.slots[slot];
      if (!s || s.status === "asleep") {
        putSwitch(slot, null);
        continue;
      }
      if (p.inFlight) continue;
      if (p.phase === "continuing") {
        if (s.status === "ended") endSwitch(slot, p);
        if (s.status !== "idle") continue;
        // What the user queued behind the stopped turn is theirs: it goes as their message, with Lantern's note in front. So
        // does what they sent that the restart took before Claude read it (see keepUnread). A click's words go with the note
        // only when there is nothing typed; otherwise they stay queued, for the end of this turn.
        const theirs = s.queued;
        const typed = theirs.filter((q) => !s.clicks.includes(q));
        const fits = typed.length ? typed : theirs;
        const along = fits.slice(0, batchOf(fits, s.pictures));
        if (theirs.length) {
          // What goes leaves the queue, one for one.
          const rest = [...theirs];
          for (const q of along) rest.splice(rest.indexOf(q), 1);
          to(slot)({ type: "queue_set", items: rest });
          const text = `${CONTINUE_TEXT}\n\n${along.join("\n\n")}`;
          if (typed.length) sendIn(slot, text, undefined, false, undefined, s.pictures);
          else clickIn(slot, text);
        } else sendIn(slot, CONTINUE_TEXT, undefined, true);
        endSwitch(slot, p);
        continue;
      }
      // Stopped to switch, Claude took up a message sent meanwhile: that turn is stopped too.
      if (p.phase === "waiting" && p.when === "now" && !p.again && s.status === "running" && !s.stopRequested && !hasPendingPrompt(s.items)) {
        putSwitch(slot, { ...p, again: true });
        stopIn(slot, false, true);
        continue;
      }
      if (p.phase === "waiting" ? !switchReady(s, p) : s.status !== "idle" && s.status !== "ended") continue;
      const stopped = p.phase === "waiting" ? p.when === "now" && wasStopped(s) : !!p.stopped;
      const next = nextStep(p.change);
      if (!next) {
        if (stopped) putSwitch(slot, { ...p, phase: "continuing", stopped });
        else {
          endSwitch(slot, p);
        }
        continue;
      }
      // A claude the stop made exit is started again first, so the provider's settings meet a running chat.
      if (next.step === "conversation" && s.status === "ended") {
        putSwitch(slot, { ...p, phase: "applying", stopped });
        restart(slot, s.mode);
        continue;
      }
      putSwitch(slot, { ...p, change: next.rest, phase: "applying", stopped });
      applyStep(slot, s, next.step, p);
    }
  }, [chats.slots, switches]);
  // A phone's change to a working chat (the backend checked it as it checks one to an idle chat; this window checks it again):
  // held until it is applied. Not a chat with threads, nor a thread's Permissions (the backend refuses those in words); a thread's
  // provider, model and effort wait as any chat's.
  const remoteQueueRef = useRef<(r: { slot: string; change: unknown; when: string }) => void>(() => {});
  // What was waiting when the Settings read comes back, not when the phone asked.
  const queueSwitchRef = useRef(queueSwitch);
  queueSwitchRef.current = queueSwitch;
  remoteQueueRef.current = (r) => {
    const s = chats.slots[r.slot];
    const change = changeOf(r.change);
    const when = r.when === "now" || r.when === "finished" ? r.when : null;
    if (!s || !change || !when || hasThreads(chats, r.slot) || (chats.agents[r.slot] && !change.conversation) || s.status === "asleep" || s.backgroundTasks.length > 0) return;
    // The provider's settings are checked by the backend when they are applied.
    if (change.conversation) return queueSwitch(r.slot, change, when, true);
    // The rest as a phone's change to an idle chat is (any window can emit this): a preset this window lists, Auto only where
    // Settings let phones and the provider has one, no Claude preset on another provider.
    remoteContext().then((ctx) => {
      const onId = s.provider ? providerIdOf(s.provider) : CLAUDE;
      const target = { known: true, idle: true, asleep: false, background: 0, provider: onId === CLAUDE ? null : { name: providerName(onId), auto: capabilitiesOf(s.provider).supports_auto_mode } };
      const one = change.permissions ? { permissions: change.permissions } : change.workflow ? { workflow: change.workflow } : { preset: change.preset ?? "" };
      if (checkRemoteSwitch(one, target, ctx)) return;
      queueSwitchRef.current(r.slot, change, when, true);
    });
  };
  useEffect(() => {
    const off = api.onRemoteQueueSwitch((r) => remoteQueueRef.current(r)).catch(() => null);
    return () => {
      off.then((f) => f?.());
    };
  }, []);

  // Changing model or effort on a chat with a preset makes it Custom: that preset with the change.
  const customize = (patch: Partial<Preset>) => {
    const custom = customOf(presetOf(active), patch);
    setSavedPresets([...savedPresets.filter((h) => h.id !== CUSTOM_HARNESS), custom]);
    switchPreset(custom);
  };
  const presetOn = presetOf(active).id !== DEFAULT_HARNESS;
  // A thread's model or effort changes on that thread alone, on any preset. What it ran on: its own, or the model it was started on.
  const onThread = (slot: string, patch: Partial<{ model: string | null; effort: string | null }>) => {
    const now = settingsFor(slot);
    const started = ownPrefs.current[slot] ? undefined : chats.agents[slot]?.model;
    setThreadOwn(slot, { model: started ?? now.model, effort: now.effort, ...patch });
  };

  // Effort is a launch flag, so the chat's claude restarts on the same session to pick it up (like the mode).
  // The effort and model are each provider's own: Claude's are the app-wide ones, another provider's are kept beside them.
  // `slot` is the chat on screen, or a thread open beside it (only a thread is ever the second one).
  const changeEffort = (next: string | null, slot = active) => {
    const thread = isThread(slot);
    if (presetOn && !thread) return customize({ effort: next });
    unlessBackground(slot, () => {
      if (thread) {
        onThread(slot, { effort: next });
        if (chats.slots[slot]?.folder) restart(slot, chats.slots[slot].mode, next);
        return;
      }
      const own = ownPrefs.current[active];
      if (own) {
        ownPrefs.current[active] = { ...own, effort: next };
        redraw();
      } else if (activeProvider === CLAUDE) setEffort(next);
      else setProviderPrefs({ ...providerPrefs, [activeProvider]: { ...prefsOf(activeProvider), effort: next } });
      if (state.folder) restart(active, state.mode, next);
    });
  };

  // For every open chat on the same provider: applies in-band from each one's next message (or, for a provider whose model
  // is fixed while it runs, from its next start), and to new chats and restarts. Chats on a preset keep the preset's model.
  const chooseModel = (next: string | null, slot = active) => {
    if (isThread(slot)) {
      onThread(slot, { model: next });
      api.setModel(slot, next).catch((e) => to(slot)({ type: "failed", text: errText(e) }));
      return;
    }
    if (presetOn) return customize({ model: next });
    const own = ownPrefs.current[active];
    if (own) {
      // A chat with its own model (a phone chose it): only this chat changes.
      ownPrefs.current[active] = { ...own, model: next };
      api.setModel(active, next).catch((e) => dispatch({ type: "failed", text: errText(e) }));
      return redraw();
    }
    if (activeProvider === CLAUDE) setModel(next);
    else setProviderPrefs({ ...providerPrefs, [activeProvider]: { ...prefsOf(activeProvider), model: next } });
    for (const slot of Object.keys(chats.slots)) {
      if (providerIdOf(chats.slots[slot].provider) === activeProvider && presetOf(slot).id === DEFAULT_HARNESS && !ownPrefs.current[slot]) api.setModel(slot, next).catch((e) => to(slot)({ type: "failed", text: errText(e) }));
    }
  };

  // `byUser`: the user pressed Stop. Lantern's own stops (the plan pause, a switch made "now") are not theirs, and a
  // thread's coordinator must not be told the user stopped it (see orchestra::note_user_stop).
  // `switching`: stopped for a change of its settings, after which it carries on: a thread's coordinator isn't told of that end.
  const stopIn = (slot: string, byUser = false, switching = false) => {
    to(slot)({ type: "stop_requested" });
    api.interrupt(slot, byUser, switching).catch((e) => to(slot)({ type: "stop_failed", text: errText(e) }));
  };
  const stop = () => stopIn(active, true);

  // `note`: what the user wrote on a reproduce or approval card; it goes back to Claude with the answer.
  // `answered`: the tool's input with what the user chose in it (AskUserQuestion's answers).
  // `remember`: an "Always allow…" rule. It's saved first, so the chat's next matching request is answered by it; if it
  // can't be saved, this request is still answered and the error is shown.
  const decideIn = (slot: string, id: string, allow: boolean, note?: string, answered?: Record<string, unknown>, remember?: NewRule) => {
    to(slot)({ type: "permission_decided", id, allow, note });
    const answer = () =>
      api.respondPermission(slot, id, allow, note ?? null, answered ?? null).catch((e) => {
        const failed = answerFailed(errText(e));
        if (failed) to(slot)(failed);
      });
    if (!remember) return answer();
    api.addPermissionRule(slot, remember).catch((e) => to(slot)({ type: "failed", text: errText(e) })).then(answer);
  };
  const decide = (id: string, allow: boolean, note?: string, answered?: Record<string, unknown>, remember?: NewRule) => decideIn(active, id, allow, note, answered, remember);

  // From the title bar's failure count: bring the latest failed step's activity into view, opened.
  const showFailure = () => {
    const marks = document.querySelectorAll(".chat-pane .chat .activity .failed");
    const block = marks[marks.length - 1]?.closest(".activity");
    if (!block) return;
    const line = block.querySelector<HTMLButtonElement>(".activity-line");
    if (line?.getAttribute("aria-expanded") === "false") line.click();
    const chat = block.closest<HTMLElement>(".chat");
    if (chat) scrollWithin(chat, block as HTMLElement, "center", "smooth");
    block.classList.remove("flash");
    void (block as HTMLElement).offsetWidth;
    block.classList.add("flash");
  };

  const stepsMode = state.mode === "steps";
  const stepsView = stepsMode && state.items.length > 0;
  // Cards: the latest page is a deck. Its own buttons mark and send it, so the box only asks about it (no Send & next).
  const onDeck = stepsView && (() => {
    for (let i = state.items.length - 1; i >= 0; i--) {
      const it = state.items[i];
      const h = it.type === "assistant" ? parseHeading(it.text) : null;
      if (h) return h.kind === "deck";
    }
    return false;
  })();
  // "Last turn" (on a Step-by-step page: that page's turn) asks the backend, which compares with how files stood when
  // the turn began. Re-asked as edits land, when a turn starts or ends, and when the session-wide list is re-synced;
  // always, so the filter can show both counts.
  const turnAsked = stepsView ? (pageRange?.from ?? null) : null;
  const turnTo = stepsView ? (pageRange?.to ?? null) : null;
  const turnKnown = !stepsView || pageRange !== null;
  useEffect(() => {
    if (!state.folder || !turnKnown) return setTurnFiles([]);
    let live = true;
    api.changeSummary(active, "turn", turnAsked, turnTo).then((f) => live && setTurnFiles(f), () => live && setTurnFiles([]));
    return () => {
      live = false;
    };
  }, [active, state.folder, state.changedFiles, state.status, turnAsked, turnTo, turnKnown]);
  // The worktree this chat is working in: one it was put in (Claude's enter_worktree, or the picker), else the one Claude
  // entered itself (the backend decides from the chat's latest edit). Git and Branch read from it, and `worktreeKey` makes
  // them read again when it, or the user's choice of the chat's own folder instead, changes. `worktreeCalls` changes as
  // soon as Claude's enter_worktree has been answered, before any edit.
  const pinCalls = worktreeCalls(state.items);
  const [worktree, setWorktree] = useState<{ slot: string; view: WorkView | null } | null>(null);
  useEffect(() => {
    if (!state.folder) return setWorktree(null);
    let live = true;
    api.workFolder(active).then((view) => live && setWorktree({ slot: active, view }), () => live && setWorktree(null));
    return () => {
      live = false;
    };
  }, [active, state.folder, state.changedFiles, state.status, pinCalls]);
  const shownWorktree = worktree?.slot === active ? worktree.view : null;
  const worktreeKey = shownWorktree ? `${shownWorktree.path}:${shownWorktree.main}` : "";
  // The worktree a session was put in is kept for it, so a sleep or a restart (which lose the chat's slot) doesn't lose it.
  // Claude leaving it with enter_worktree forgets it; so does the user's pick of none (see pickWorktree).
  const leftWorktree = worktreeOf(state.items) === null;
  // Read when a pin is refused, after the render that asked for it.
  const savedWorktrees = useRef(worktreeBySession);
  savedWorktrees.current = worktreeBySession;
  useEffect(() => {
    const sid = state.sessionId;
    if (!sid) return;
    if (shownWorktree?.pinned && worktreeBySession[sid] !== shownWorktree.path) setWorktreeBySession({ ...worktreeBySession, [sid]: shownWorktree.path });
    else if (!shownWorktree?.pinned && leftWorktree && sid in worktreeBySession) setWorktreeBySession(forgetWorktree(worktreeBySession, sid));
  }, [state.sessionId, shownWorktree, leftWorktree]);
  // A chat that wakes or reopens goes back into its worktree, once each time its claude starts: the one saved for its
  // session, else the one its transcript says. A wake keeps the slot and the session, so the start's generation is what
  // tells it apart. Not an agent's, whose own folder is its worktree. The backend checks it is still one of the project's
  // worktrees; one removed since (merged and cleaned up) is forgotten.
  const restoredWorktree = useRef(new Set<string>());
  useEffect(() => {
    const sid = state.sessionId;
    if (!sid || !state.folder || chats.agents[active] || (state.status !== "idle" && state.status !== "running")) return;
    const key = `${active}:${sid}:${startGen.current[active] ?? 0}`;
    if (restoredWorktree.current.has(key)) return;
    restoredWorktree.current.add(key);
    const path = worktreeToRestore(worktreeBySession[sid], state.items);
    if (!path) return;
    const slot = active;
    api.pinWorktree(slot, path).then(
      () => api.workFolder(slot).then((view) => setWorktree({ slot, view }), () => {}),
      // Only a worktree that is gone is forgotten, not one refused because the chat closed meanwhile.
      (e) => isGoneWorktree(errText(e)) && sid in savedWorktrees.current && setWorktreeBySession(forgetWorktree(savedWorktrees.current, sid)),
    );
  }, [active, state.sessionId, state.status, state.folder]);
  const chooseWorktreeView = (main: boolean) => {
    if (!shownWorktree) return;
    const slot = active;
    api.setViewMain(slot, main).then(() => setWorktree((w) => (w?.slot === slot && w.view ? { slot, view: { ...w.view, main } } : w)), () => {});
  };
  // The project's worktrees, for the picker beside the chip.
  const [worktreeList, setWorktreeList] = useState<{ slot: string; list: Worktree[] } | null>(null);
  useEffect(() => {
    if (!state.folder) return setWorktreeList(null);
    let live = true;
    api.listWorktrees(active).then((list) => live && setWorktreeList({ slot: active, list }), () => live && setWorktreeList(null));
    return () => {
      live = false;
    };
  }, [active, state.folder, state.status, pinCalls]);
  const worktrees = worktreeList?.slot === active ? worktreeList.list : [];
  // The user's pick: that worktree, or (null) whichever the chat's latest edit says again.
  const pickWorktree = (path: string | null) => {
    const slot = active;
    const sid = state.sessionId;
    // None: kept as "", so a reopened chat doesn't go back to the worktree its transcript names.
    if (path === null && sid) setWorktreeBySession({ ...worktreeBySession, [sid]: "" });
    api.pinWorktree(slot, path).then(
      () => api.workFolder(slot).then((view) => setWorktree({ slot, view }), () => {}),
      // Only a worktree removed since the list was read is refused: read the list again.
      () => api.listWorktrees(slot).then((list) => setWorktreeList({ slot, list }), () => {}),
    );
  };
  // "Git": everything uncommitted, whoever changed it (an interrupted command, another editor). Asked for only while
  // it's the filter, since it reads git.
  const [gitFiles, setGitFiles] = useState<{ files: ChangedFile[]; error: string | null } | null>(null);
  useEffect(() => {
    if (changeScope !== "git" || !state.folder) return setGitFiles(null);
    let live = true;
    api.changeSummary(active, "git").then(
      (files) => live && setGitFiles({ files, error: null }),
      (e) => live && setGitFiles({ files: [], error: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [changeScope, active, state.folder, state.changedFiles, state.status, state.seq, worktreeKey]);
  // "PR #N" while a pull request is reviewed: its files against its base. Picked when the review names its PR.
  // Reviewing with no PR named (a local branch): "Branch", its commits since it left its base. What Claude set with
  // mcp__lantern__review_target comes first, in any flavour; without it, the review's own text says.
  const reviewTarget = useMemo(() => state.reviewTarget ?? reviewTargetOf(state.items), [state.reviewTarget, state.items]);
  // A merge card's "Review diff": this agent's branch against its base, whatever the chat is about.
  const peek = branchPeek?.slot === active ? branchPeek : null;
  const reviewing = ((flavour === "review" || reviewTarget !== null) && state.items.length > 0) || peek !== null;
  const reviewPr = peek || !reviewing ? null : reviewTarget ? reviewTarget.pr : prNumberOf(state.items);
  // A worktree the chat was put in is looked at the same way: its branch since it left its base, without a review.
  const pinnedBranch = !reviewing && shownWorktree !== null && shownWorktree.pinned && !shownWorktree.main;
  const reviewBranch = (reviewing && reviewPr === null) || pinnedBranch;
  const hints = reviewing ? reviewHints(state.items, state.folder) : [];
  const hintKey = hints.join("\n");
  // A local branch stacked on another: the base the review's Frame names (null: the backend works it out).
  const reviewBase = !reviewing ? null : peek ? peek.base : reviewTarget ? reviewTarget.base : baseBranchOf(state.items);
  const scope: ChangeScope = (changeScope === "pr" && reviewPr === null) || (changeScope === "branch" && !reviewBranch) || (changeScope === "commit" && !state.folder) ? "session" : changeScope;
  // Step by step's Review: its page's findings go under their lines in the diff, and line comments are notes for its summary.
  const reviewSteps = stepsView && flavour === "review";
  const updateComments = (change: (all: DiffComment[]) => DiffComment[]) =>
    setDiffComments((all) => {
      const was = all[active] ?? [];
      const now = change(was);
      return now === was ? all : { ...all, [active]: now };
    });
  const sendComments = state.status === "idle" || state.status === "running" ? sendOrHold : undefined;
  const prPicked = useRef<string | null>(null);
  useEffect(() => {
    if (!reviewing) return;
    const key = `${active}:${reviewPr ?? "branch"}`;
    if (prPicked.current === key) return;
    prPicked.current = key;
    setChangeScope(reviewPr !== null ? "pr" : "branch");
  }, [active, reviewing, reviewPr]);
  // Put in a worktree (by Claude, or by the user's pick): its branch is what the pane shows, once for each worktree.
  const pinPicked = useRef<string | null>(null);
  const pinnedPath = shownWorktree?.pinned && !shownWorktree.main ? shownWorktree.path : null;
  useEffect(() => {
    if (pinnedPath === null) return void (pinPicked.current = null);
    const key = `${active}:${pinnedPath}`;
    if (pinPicked.current === key) return;
    pinPicked.current = key;
    if (!reviewing) setChangeScope("branch");
  }, [active, pinnedPath, reviewing]);
  const [branchFiles, setBranchFiles] = useState<{ key: string; review: BranchReview | null; files: ChangedFile[]; error: string | null } | null>(null);
  useEffect(() => {
    if (scope !== "branch" || !state.folder) return;
    let live = true;
    const key = `${active}:${hintKey}:${reviewBase ?? ""}`;
    Promise.all([api.branchReview(active, hints, reviewBase), api.changeSummary(active, "branch", null, null, null, hints, reviewBase)]).then(
      ([review, files]) => live && setBranchFiles({ key, review, files, error: null }),
      (e) => live && setBranchFiles({ key, review: null, files: [], error: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [scope, active, state.folder, hintKey, reviewBase, state.seq, worktreeKey]);
  const shownBranch = branchFiles?.key.startsWith(`${active}:`) ? branchFiles : null;
  // "History": the commits of the worktree the pane shows, newest first. Asked for only while it's the filter; read
  // again as the chat goes on (Claude commits), and the pick is kept while its commit is still in the list.
  const [historyState, setHistoryState] = useState<{ slot: string; tree: string; commits: CommitInfo[]; error: string | null } | null>(null);
  const [pickedCommit, setPickedCommit] = useState<{ slot: string; sha: string } | null>(null);
  useEffect(() => {
    if (scope !== "commit" || !state.folder) return;
    let live = true;
    api.commitHistory(active).then(
      (commits) => live && setHistoryState({ slot: active, tree: worktreeKey, commits, error: null }),
      (e) => live && setHistoryState({ slot: active, tree: worktreeKey, commits: [], error: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [scope, active, state.folder, state.seq, worktreeKey]);
  // Another worktree has its own commits, and its own root for their files: nothing of the last one is shown meanwhile.
  const shownHistory = historyState?.slot === active && historyState.tree === worktreeKey ? historyState : null;
  const commitSha = shownHistory ? (shownHistory.commits.find((c) => c.sha === (pickedCommit?.slot === active ? pickedCommit.sha : null))?.sha ?? shownHistory.commits[0]?.sha ?? null) : null;
  const [commitFiles, setCommitFiles] = useState<{ sha: string; tree: string; files: ChangedFile[]; error: string | null } | null>(null);
  useEffect(() => {
    if (scope !== "commit" || !state.folder || commitSha === null) return;
    let live = true;
    api.changeSummary(active, "commit", null, null, null, null, commitSha).then(
      (files) => live && setCommitFiles({ sha: commitSha, tree: worktreeKey, files, error: null }),
      (e) => live && setCommitFiles({ sha: commitSha, tree: worktreeKey, files: [], error: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [scope, active, state.folder, commitSha, worktreeKey]);
  // A commit's files are those of the commit shown; between two picks, nothing stale is listed.
  const shownCommit = commitFiles !== null && commitFiles.sha === commitSha && commitFiles.tree === worktreeKey ? commitFiles : null;
  // Keyed by chat and folder as well as the PR number: another chat reviewing the same PR has its own files.
  const prKey = `${active}:${state.folder}:${reviewPr}`;
  const [prFiles, setPrFiles] = useState<{ key: string; files: ChangedFile[]; error: string | null } | null>(null);
  useEffect(() => {
    if (scope !== "pr" || reviewPr === null || !state.folder) return;
    let live = true;
    if (prFiles?.key !== prKey) setPrFiles(null);
    api.changeSummary(active, "pr", null, null, reviewPr, hints).then(
      (files) => live && setPrFiles({ key: prKey, files, error: null }),
      (e) => live && setPrFiles({ key: prKey, files: [], error: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [scope, active, state.folder, reviewPr]);
  const shownPr = prFiles?.key === prKey ? prFiles : null;
  // A Review page's finding shows its lines from the same diff the Changes pane has (the PR's, the branch's, ...).
  const diffBase = scope === "branch" && reviewBranch ? (shownBranch?.review?.base ?? null) : scope === "commit" ? commitSha : null;
  const diffTurn = scope === "turn" && stepsView ? pageRange : null;
  const reviewDiffs = useMemo(
    () => ({ load: (path: string) => api.getFileDiff(active, path, scope, diffTurn?.from ?? null, diffTurn?.to ?? null, scope === "pr" ? reviewPr : null, diffBase) }),
    [active, scope, diffTurn?.from, diffTurn?.to, reviewPr, diffBase],
  );
  const shownFiles = scope === "pr" ? (shownPr?.files ?? []) : scope === "branch" ? (shownBranch?.files ?? []) : scope === "commit" ? (shownCommit?.files ?? []) : scope === "git" ? (gitFiles?.files ?? []) : scope === "turn" ? turnFiles : state.changedFiles;
  // A review page's files, shown in the PR's changes once they're in: one file, or the files of a group page. A path that
  // matches no changed file, or several, is left out (a bare name must not pick one by chance).
  const [reviewFiles, setReviewFiles] = useState<string[]>([]);
  const reviewFilesKey = reviewFiles.join("\n");
  const pageFiles = scope === "pr" || scope === "branch" ? [...new Set(reviewFiles.flatMap((f) => matchChanged(shownFiles.map((c) => c.path), f, state.folder) ?? []))] : [];
  // A group page shows exactly its files in the pane; "All files" shows the rest again, until the next page.
  const [allFiles, setAllFiles] = useState(false);
  useEffect(() => setAllFiles(false), [reviewFilesKey]);
  const grouped = reviewFiles.length > 1 && pageFiles.length > 0;
  const paneFiles = grouped && !allFiles ? shownFiles.filter((f) => pageFiles.includes(f.path)) : shownFiles;
  useEffect(() => {
    if (!pageFiles.length || pageFiles.includes(state.selectedFile ?? "")) return;
    dispatch({ type: "select_file", path: pageFiles[0] });
  }, [reviewFilesKey, shownPr, shownBranch]);
  // The files links in a review's pages may mean: what is reviewed, so a name cut short can't open some other file.
  const reviewChanged = flavour === "review" && reviewing && peek === null ? (reviewPr !== null ? shownPr : shownBranch)?.files.map((f) => f.path) ?? [] : undefined;
  // A link to a reviewed file a group page left out of the pane shows every file again, so it opens in the diff (the
  // Files tab can't: the file may be in a worktree outside the chat's folder).
  const openLink = (path: string, line: number | null) => {
    if (!paneFiles.some((f) => f.path === path) && shownFiles.some((f) => f.path === path)) setAllFiles(true);
    openMention(path, line);
  };

  const selectFile = (path: string) => dispatch({ type: "select_file", path });
  const openFile = (path: string) => {
    selectFile(path);
    setReviewCollapsed(false);
  };

  useAction("toggle-changes", () => setReviewCollapsed(!reviewCollapsed), !!state.folder);

  // Threads are chats like any other, so what a merge card or the Threads line does is the app's own, for their slot.
  // Another chat is the one on screen now; unlike switching chats from the sidebar this never closes the one it leaves.
  const focusAgent = (slot: string) => {
    if (slot !== active && chats.slots[slot]) dispatchChats({ type: "activate", slot });
  };
  const doing = {
    send: sendIn,
    // The canvas asked the user already (its Clear is confirmed in the menu), so this doesn't ask again.
    clear: (slot: string) => sendIn(slot, "/clear"),
    stop: (slot: string) => stopIn(slot, true),
    queue: (slot: string, items: string[]) => to(slot)({ type: "queue_set", items }),
    decide: decideIn,
    openFile: (slot: string, path: string) => {
      const s = chats.slots[slot];
      if (!s) return;
      focusAgent(slot);
      to(slot)({ type: "select_file", path });
      if (s.folder) setCollapsedBy({ ...collapsedBy, [s.folder]: false });
    },
    openTestRun: (slot: string, id: string) => {
      focusAgent(slot);
      setThreadTests(null);
      setFocusRun({ id, key: Date.now() });
      if (chats.slots[slot]?.folder) setCollapsedBy({ ...collapsedBy, [chats.slots[slot].folder!]: false });
    },
    stopShell: (slot: string, id: string) => api.stopShell(slot, id).catch(() => {}),
    answerSetup: (slot: string, answer: "start" | "again" | "stop") => api.answerSetup(slot, answer).catch((e) => Promise.reject(errText(e))),
    // The project's Run command in the chat's folder. One that is going is stopped first; its own id keeps its ending from touching the new run.
    run: (slot: string) => {
      const s = chats.slots[slot];
      const command = runCommandOf(setupBy, projectFolderOf(slot));
      if (!s?.folder || !command) return;
      if (s.run?.status === "running") api.stopShell(slot, s.run.id).catch(() => {});
      const id = `${RUN_PREFIX}${Date.now().toString(36)}-${++runSeq.current}`;
      to(slot)({ type: "run_started", id, command });
      api.runProject(slot, id).catch((e) => {
        to(slot)({ type: "ui_event", event: { kind: "shell_output", id, text: errText(e) } });
        to(slot)({ type: "ui_event", event: { kind: "shell_done", id, code: null, stopped: false } });
      });
    },
    stopRun: (slot: string) => {
      const run = chats.slots[slot]?.run;
      if (run?.status === "running") api.stopShell(slot, run.id).catch(() => {});
    },
    closeRun: (slot: string) => {
      const run = chats.slots[slot]?.run;
      if (run?.status === "running") api.stopShell(slot, run.id).catch(() => {});
      to(slot)({ type: "run_closed" });
    },
    shellInput: (slot: string, id: string, text: string) =>
      api.shellInput(slot, id, text).catch((e) => to(slot)({ type: "ui_event", event: { kind: "shell_output", id, text: `\n${errText(e)}\n` } })),
    restart: (slot: string) => {
      const s = chats.slots[slot];
      if (!s) return;
      if (relaunch.current[slot]) relaunch.current[slot]();
      else restart(slot, s.mode);
    },
    // The answer to a merge the main agent asked for. The backend says how it went (merge_resolved); an answer that never
    // got that far (nothing waiting, no such worker) is told to the main agent's chat, where the card is.
    // The main agent whose chat holds the card: found from the proposal itself, because the worker's chat may be closed by now
    // (and with it its place among the agents).
    approveMerge: (worker: string) => {
      const main = mergeOwner(chats, worker);
      api.approveMerge(worker).catch((e) => main && to(main)({ type: "ui_event", event: { kind: "merge_resolved", worker, outcome: "failed", detail: errText(e) } }));
    },
    declineMerge: (worker: string) => {
      const main = mergeOwner(chats, worker);
      return api.declineMerge(worker).then(
        () => {},
        (e) => {
          if (main) to(main)({ type: "ui_event", event: { kind: "merge_resolved", worker, outcome: "failed", detail: errText(e) } });
        },
      );
    },
    // The worker's chat is the one on screen (its folder is the branch's worktree), in the panel's Changes on the branch since it
    // left its base, at the file when one is named.
    reviewMerge: (worker: string, file?: string) => {
      if (!chats.slots[worker]?.folder) return;
      focusAgent(worker);
      setBranchPeek({ slot: worker, base: chats.agents[worker]?.base ?? null, key: Date.now() });
      setChangeScope("branch");
      setReviewFiles(file ? [file] : []);
      setReviewCollapsed(false);
    },
    removeWorktree: (worker: string) => api.discardWorktree(worker, false).catch((e) => Promise.reject(errText(e))),
    // As closing one: the backend has told the main agent, and the chat goes from the app now.
    removeMergedWorktree: (worker: string, named: string[]) => api.removeThreadWorktree(worker, named, openFolders(chats, worktreeBySession)).then(() => forget(worker, true), (e) => Promise.reject(errText(e))),
    closeCheck: (worker: string) => api.closeWorkerCheck(worker).catch((e) => Promise.reject(errText(e))),
    tidyCheck: async (p: MergeProposal) => {
      const found = p.thread ? await api.tidyCheck(p.thread, p.branch).catch((e) => Promise.reject(errText(e))) : null;
      return found && { ...found, working: isOccupied(chats.slots[found.worker]) };
    },
    tidy: async (p: MergeProposal, agreed?: CloseAgreed) => {
      const slot = p.thread ? await api.tidy(p.thread, p.branch, agreed).catch((e) => Promise.reject(errText(e))) : null;
      if (slot) forget(slot, true);
      return !!slot;
    },
    // The backend has stopped it and told the main agent by the time this resolves; the chat goes from the app now.
    closeWorker: (worker: string, agreed?: CloseAgreed, thread?: string) => api.closeWorker(worker, agreed, thread).then(() => forget(worker, true), (e) => Promise.reject(errText(e))),
    // A thread the user starts from New Thread; its row comes from the backend's agent_spawned, like any thread's.
    spawn: (main: string, worker: NewWorker) => api.spawnWorker(main, worker).then(() => setNewThreadFor(null), (e) => Promise.reject(errText(e))),
    setPermissions: (slot: string, permissions: Permissions) => changePermissions(permissions, slot),
    setWorkflow: (slot: string, workflow: Workflow) => changeWorkflow(workflow, slot),
    setReview: changeReview,
    draft: (slot: string) => drafts.current[slot] ?? "",
    setDraft: (slot: string, text: string) => {
      if (text) drafts.current[slot] = text;
      else delete drafts.current[slot];
      saveOpen();
    },
  };
  // Agents are handed one set of actions for good and call through it to whatever this render has, so they never redraw for it.
  const doingRef = useRef(doing);
  doingRef.current = doing;
  // "Tidy up an agent after its merge: Automatically" closes a merged agent that has nothing left to lose.
  useAutoTidy(chats.slots, { tidyCheck: doing.tidyCheck, tidy: doing.tidy });
  // What a thread open beside the chat asks for: the same as the chat on screen does, each for the chat it names.
  const paneActions = useSteady<PaneActions>({
    decide: (slot, id, allow, note, answered, remember) => decideIn(slot, id, allow, note, answered, remember),
    send: (slot, text, draft) => sendIn(slot, text, draft),
    click: (slot, text) => clickIn(slot, text),
    stop: (slot) => stopIn(slot, true),
    // A thread's files are its own folder's: the Files tab shows that one, with the way back to the thread.
    openFile: (slot, path, line) => {
      if (!chats.slots[slot]?.folder) return;
      setReviewCollapsed(false);
      setThreadFiles({ lead: active, slot, path, line, key: Date.now() });
    },
    // Its runs are shown the way its files are: the chat on screen stays, and there is a way back to the thread.
    openTestRun: (slot, id) => {
      if (!chats.slots[slot]) return;
      setReviewCollapsed(false);
      setThreadTests({ lead: active, slot, id, key: Date.now() });
    },
    openThread: (slot) => openThread(slot),
    stopShell: (slot, id) => void api.stopShell(slot, id).catch(() => {}),
    shellInput: (slot, id, text) => void api.shellInput(slot, id, text).catch((e) => to(slot)({ type: "ui_event", event: { kind: "shell_output", id, text: `\n${errText(e)}\n` } })),
    edit: (slot, draft, sent) => editInBox(draft, sent, slot),
    resend: (slot, p) => resendIn(slot, p),
    loadEarlier: (slot) => loadEarlier(slot),
    restored: (slot, since, result, summary, files) => {
      to(slot)({ type: "restore_done", id: result.id, since, summary, files });
      syncChanges(slot);
    },
    restoreUndone: (slot, id, text) => {
      to(slot)({ type: "restore_undone", id, text });
      syncChanges(slot);
    },
  });
  const nodeActions = useMemo<NodeActions>(
    () => ({
      send: (slot, text) => doingRef.current.send(slot, text),
      clear: (slot) => doingRef.current.clear(slot),
      stop: (slot) => doingRef.current.stop(slot),
      queue: (slot, items) => doingRef.current.queue(slot, items),
      decide: (slot, id, allow, note, answered) => doingRef.current.decide(slot, id, allow, note, answered),
      openFile: (slot, path) => doingRef.current.openFile(slot, path),
      openTestRun: (slot, id) => doingRef.current.openTestRun(slot, id),
      stopShell: (slot, id) => doingRef.current.stopShell(slot, id),
      answerSetup: (slot, answer) => doingRef.current.answerSetup(slot, answer),
      run: (slot) => doingRef.current.run(slot),
      stopRun: (slot) => doingRef.current.stopRun(slot),
      closeRun: (slot) => doingRef.current.closeRun(slot),
      shellInput: (slot, id, text) => doingRef.current.shellInput(slot, id, text),
      restart: (slot) => doingRef.current.restart(slot),
      approveMerge: (worker) => doingRef.current.approveMerge(worker),
      declineMerge: (worker) => doingRef.current.declineMerge(worker),
      reviewMerge: (worker, file) => doingRef.current.reviewMerge(worker, file),
      removeWorktree: (worker) => doingRef.current.removeWorktree(worker),
      spawn: (main, worker) => doingRef.current.spawn(main, worker),
      removeMergedWorktree: (worker, named) => doingRef.current.removeMergedWorktree(worker, named),
      closeCheck: (worker) => doingRef.current.closeCheck(worker),
      closeWorker: (worker, agreed) => doingRef.current.closeWorker(worker, agreed),
      tidyCheck: (p) => doingRef.current.tidyCheck(p),
      tidy: (p, agreed) => doingRef.current.tidy(p, agreed),
      setPermissions: (slot, permissions) => doingRef.current.setPermissions(slot, permissions),
      setWorkflow: (slot, workflow) => doingRef.current.setWorkflow(slot, workflow),
      setReview: (main, review) => doingRef.current.setReview(main, review),
      draft: (slot) => doingRef.current.draft(slot),
      setDraft: (slot, text) => doingRef.current.setDraft(slot, text),
    }),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (reviewCollapsed || e.metaKey || e.ctrlKey || e.altKey || isTyping(document.activeElement)) return;
      const delta = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
      const next = delta && stepFile(paneFiles, state.selectedFile, delta);
      if (next && next !== state.selectedFile) selectFile(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reviewCollapsed, paneFiles, state.selectedFile]);

  // The branch can change between turns (Claude may check out one), so re-read it whenever a turn ends.
  const idle = state.status === "idle";
  // The title bar names the project: on a team's canvas that's the Lead's folder, not the folder of whichever agent is on screen.
  const titleFolder = state.folder;
  useEffect(() => {
    if (!titleFolder) return setBranch(null);
    let live = true;
    api.gitBranch(titleFolder).then((b) => live && setBranch(b), () => live && setBranch(null));
    return () => {
      live = false;
    };
  }, [titleFolder, idle]);

  // Tell the user when a turn ends or Claude needs a permission answer, if they're in another app or another chat.
  // Item ids restart in every session, so the session id is part of what counts as "already announced".
  // Short titles for the open chats, by session id, made once each session has its first prompt.
  // What Lantern made (`generated`) is kept apart from what the user typed (`renamed`): a coordinator is "Coordinator" under
  // the first, and goes by the second (see displayTitles). `titles` is what chats are called.
  const [generated, setTitles] = useState<Record<string, string>>({});
  const [renamed, setRenamed] = useState<Record<string, string>>({});
  const titles = useMemo(() => displayTitles(chats.slots, generated, renamed), [chats.slots, generated, renamed]);
  const titling = useRef(new Set<string>());
  // The names given in earlier launches.
  useEffect(() => {
    api.renamedSessions().then((all) => setRenamed((now) => ({ ...all, ...now })), () => {});
  }, []);
  // Naming a session: the name beats every other title it has, and the open chat of that session takes it too.
  const renameSession = async (id: string, typed: string) => {
    // Trimmed as the backend keeps it, so the chat shows what was saved.
    const title = typed.trim();
    await api.renameSession(id, title);
    setRenamed((all) => ({ ...all, [id]: title }));
  };
  // A paired phone asked to name a chat (the backend checked it has a conversation and the name is one): named as the History
  // menu's Rename names one. A team's Lead or agent keeps its own name.
  const renameChat = (slot: string, title: string) => {
    const s = chats.slots[slot];
    if (!s?.sessionId || chats.agents[slot] || !title.trim()) return;
    renameSession(s.sessionId, title).catch(() => {});
  };
  const remoteRenameRef = useRef<(slot: string, title: string) => void>(() => {});
  remoteRenameRef.current = renameChat;
  useEffect(() => {
    const off = api.onRemoteRename((r) => remoteRenameRef.current(r.slot, r.title)).catch(() => null);
    return () => {
      off.then((f) => f?.());
    };
  }, []);
  // A phone started a project's coordinator (or opened the one it has), or marked a thread resolved or open again.
  const remoteCoordRef = useRef({ start: startCoordinator, resolve: (slot: string, resolved: boolean) => dispatchChats({ type: "set_resolved", slot, resolved }) });
  remoteCoordRef.current.start = startCoordinator;
  // A phone switched "Let it answer its threads' approvals": the window keeps it with the chat and tells the app, as its own switch does.
  const remoteAnswersRef = useRef((_slot: string, _on: boolean) => {});
  remoteAnswersRef.current = (slot, on) => {
    const lead = chats.slots[slot];
    if (lead?.orchestrator) changeReview(slot, { ...lead.review, answers: on });
  };
  useEffect(() => {
    const offStart = api.onRemoteStartCoordinator((folder) => remoteCoordRef.current.start(folder, false)).catch(() => null);
    const offResolve = api.onRemoteResolveThread((r) => remoteCoordRef.current.resolve(r.slot, r.resolved)).catch(() => null);
    const offAnswers = api.onRemoteSetAnswerApprovals((r) => remoteAnswersRef.current(r.slot, r.on)).catch(() => null);
    return () => {
      offStart.then((f) => f?.());
      offResolve.then((f) => f?.());
      offAnswers.then((f) => f?.());
    };
  }, []);
  useEffect(() => {
    for (const [slot, s] of Object.entries(chats.slots)) {
      const prompt = firstPrompt(s);
      const id = s.sessionId;
      // (Titles are made with Claude Code from a session's first prompt: another provider's chat is called by that prompt.)
      if (!id || !prompt || !s.folder || !s.claudePath || providerIdOf(s.provider) !== CLAUDE || generated[id] || renamed[id] || titling.current.has(id)) continue;
      titling.current.add(id);
      // A routine's chat is called after the routine, not after what its prompt says (also when it is reopened later).
      const own = routineSlots.current[slot];
      const routine = own ? routineTitle(own.name) : routines.titles[id];
      if (routine) {
        setTitles((all) => ({ ...all, [id]: routine }));
        continue;
      }
      api.titleSession(s.claudePath, s.folder, id, prompt).then(
        (t) => t && setTitles((all) => ({ ...all, [id]: t })),
        (e) => {
          // Held back (a key it needed couldn't be read, or the chat isn't saved yet: the backend says "(withheld…"): tried again in
          // a minute, the next time the chat changes. Any other failure is not tried again.
          if (String(e).startsWith("(withheld")) setTimeout(() => titling.current.delete(id), 60_000);
        },
      );
    }
  }, [chats.slots]);

  // Saved as they change, so a crash or force-quit leaves them to restore too.
  // A chat still open in a folder that has since moved is saved where the folder is now.
  const saveOpen = () => {
    save(toCurrentFolders(withOffered(chatsToSave(chats.slots, active, drafts.current, titles, chats.agents, draftIds.current), offer), moves ?? []));
    savePictures();
  };
  // The pictures the saved text names, written only when they change; not before the last ones are read, which they'd replace.
  const savePictures = () => {
    const kept = keptPictures.current;
    if (!kept) return;
    const nothing = Object.keys(kept).length === 0 && Object.values(draftImages.current).every((p) => Object.keys(p).length === 0) && Object.values(chats.slots).every((s) => Object.keys(s.pictures).length === 0);
    if (nothing) return;
    const known = (slot: string, saved: SavedChat) => ({ ...kept[draftKey(saved)], ...chats.slots[slot].pictures, ...draftImages.current[slot] });
    const openNow = Object.keys(chats.slots).flatMap((slot) => {
      const saved = savedChatOf(slot, chats.slots, active, drafts.current, titles, chats.agents, draftIds.current);
      return saved ? [{ saved, known: known(slot, saved) }] : [];
    });
    // Those still on offer keep theirs.
    const next = picturesToKeep([...offer.map((saved) => ({ saved, known: kept[draftKey(saved)] ?? {} })), ...openNow]);
    if (picturesSignature(next) === picturesSignature(kept)) return;
    keptPictures.current = next;
    void saveKeptPictures(next);
  };
  useEffect(saveOpen, [chats.slots, chats.agents, active, titles, offer, moves]);

  // A chat that has sat idle off screen for the time in Settings goes to sleep: its claude is stopped and its messages are
  // dropped from memory. It is still in the sidebar, and wakes (resumed, history and all) when opened.
  const sleepAfter = useSleepMinutes();
  const idleClock = useRef<Record<string, number>>({});
  // A team goes to sleep as one, once every member has rested: its Lead's slot stands for it in the clock.
  const sleepSlots = (slots: string[], idleMs: number) => {
    // What each one is, saved before any of them is put to sleep (an agent's is its place in the team: its Lead's session).
    const saved = Object.fromEntries(slots.map((slot) => [slot, savedChatOf(slot, chats.slots, active, drafts.current, titles, chats.agents, draftIds.current)]));
    for (const slot of slots) {
      const s = chats.slots[slot];
      // What it looked like when it went (sleep.log), to tell a chat that was idle from one that was at work.
      api.sleepLog(sleepNote(slot, s, slots.length > 1 ? "idle-team" : "idle", idleMs)).catch(() => {});
      delete idleClock.current[slot];
      delete relaunch.current[slot];
      // Asleep first, so the end of its process (which closing it makes) is not taken for a crash.
      to(slot)({ type: "sleep", folder: s.folder!, sessionId: s.sessionId!, title: chatTitle(s, titles), ...(saved[slot] ? { saved: saved[slot]! } : {}) });
    }
    (slots.length > 1 ? api.sleepTeam(slots) : api.closeSession(slots[0])).catch(() => {});
  };
  const sleepSweep = () => {
    const alone = Object.entries(chats.slots).flatMap(([slot, s]) => (canSleep(s, { active: slot === active || slot === paneShown || slot === threadFiles?.slot, agent: !!chats.agents[slot], threads: hasThreads(chats, slot), routine: slot in routineSlots.current }) ? [slot] : []));
    const routine = (slot: string) => slot in routineSlots.current;
    // An agent of a team that goes on stands for itself, with its own clock; a team that is all at rest stands for itself, by its Lead.
    const resting = teamsAtRest(chats, routine);
    const inRestingTeam = (slot: string) => resting.includes(chats.agents[slot]?.parent ?? "");
    const agents = agentsAtRest(chats, routine).filter((slot) => !inRestingTeam(slot) && slot !== paneShown && slot !== threadFiles?.slot);
    const eligible = new Set([...alone, ...resting, ...agents]);
    const { clock, due } = sweep(idleClock.current, eligible, Date.now(), sleepAfter * 60_000);
    idleClock.current = clock;
    for (const slot of due) {
      const idleMs = Date.now() - clock[slot];
      // An agent has its claude stopped and stays in its team and on the canvas (the backend says when it has: it refuses when
      // the agent is in the middle of something). A Lead stands for its team: the Lead first in the list, its agents after it.
      if (agents.includes(slot)) {
        delete idleClock.current[slot];
        if (chats.slots[slot]) api.sleepLog(sleepNote(slot, chats.slots[slot], "idle-agent", idleMs)).catch(() => {});
        api.sleepAgent(slot).catch(() => {});
      } else sleepSlots(hasThreads(chats, slot) && !chats.agents[slot] ? membersToSleep(chats, slot) : [slot], idleMs);
    }
  };
  const sweepNow = useRef(sleepSweep);
  sweepNow.current = sleepSweep;
  useEffect(() => sweepNow.current(), [chats.slots, active, sleepAfter]);
  useEffect(() => {
    const id = setInterval(() => sweepNow.current(), 30_000);
    return () => clearInterval(id);
  }, []);

  const working = anythingWorking(chats);
  useEffect(() => {
    api.keepAwake(working, keepAwake).catch(() => {});
  }, [working, keepAwake]);
  const waitingTurns = useHeavyWaiting(working);

  const announced = useRef<Record<string, string>>({});
  // Chats that finished in the background and haven't been looked at since: a blue dot, like an unread message.
  // Kept by session across launches (lib/unread.ts); `unread` is the open chats' share of it, by slot.
  const [unreadBy, setUnreadBy] = useState<Unread>(() => fromKept(readStored(UNREAD_KEY, {})));
  useEffect(() => {
    try {
      localStorage.setItem(UNREAD_KEY, JSON.stringify(toKeep(unreadBy)));
    } catch {
      // storage unavailable; unread just won't survive a restart
    }
  }, [unreadBy]);
  const unread = useMemo(() => unreadBySlot(unreadBy, chats.slots), [unreadBy, chats.slots]);
  // The chat on screen is read: once it is opened (a restored one too, once its session is known).
  const activeSession = chats.slots[active]?.sessionId;
  useEffect(() => {
    setUnreadBy((u) => markRead(u, active, chats.slots[active]));
  }, [active, activeSession]);
  useEffect(() => {
    if (paneShown) setUnreadBy((u) => markRead(u, paneShown, chats.slots[paneShown]));
  }, [paneShown, shownStatus]);
  // At full width the panel covers the chat, which is then not on screen.
  const onScreen = (slot: string) => (slot === chats.active && !wide) || slot === paneShown;
  const bannerNameOf = (slot: string) => bannerName(chats.agents[slot]?.name ?? chatTitle(chats.slots[slot], titles), chats.slots[slot].folder);
  // The banners that may still be up, by id: what a click or a button on each does, and when it is to go.
  const bannersUp = useRef<Record<string, BannerUp>>({});
  const tell = (banner: Banner, kind: "waiting" | "finished" | "failed" | "reminder", about: Pick<BannerUp, "slot" | "key" | "about"> & { ask?: string; buttons?: "decide" | "deny" | null }, picture?: { slot: string; requestId: string }) => {
    const token = notify(banner, kind, { picture, buttons: about.buttons });
    if (token) bannersUp.current[banner.id] = { token, slot: about.slot, key: about.key, ask: about.ask ?? null, at: Date.now(), about: about.about };
  };
  // Finished turns wait a moment before the banner: a chat that goes on by itself (a hook, a queued message, a thread's note)
  // hasn't finished, and chats that finish together share one banner.
  const finishes = useRef<{ slot: string; key: string; name: string; banner: Banner }[]>([]);
  const finishTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(finishTimer.current), []);
  const tellFinished = () => {
    if (windowFocused()) return void (finishes.current = []);
    const due = finishes.current.splice(0).filter(({ slot, key }) => {
      const s = chats.slots[slot];
      return s && announced.current[slot] === key && s.status !== "running" && s.queued.length === 0 && (s.wakes.length === 0 || s.autoPaused) && !onlyTakingNote(chats, slot);
    });
    const banner = finishedBanner(due);
    if (!banner) return;
    tell(banner, "finished", due.length === 1 ? due[0] : { slot: null, key: null });
  };
  const tellFinishedNow = useRef(tellFinished);
  tellFinishedNow.current = tellFinished;
  useEffect(() => {
    for (const [slot, s] of Object.entries(chats.slots)) {
      const a = attentionFor(s.items, s.folder, describeInput, agentName(s.provider));
      const key = a && `${s.sessionId}:${a.key}`;
      if (!a || !key || key === announced.current[slot]) continue;
      announced.current[slot] = key;
      // Settings can have this kind of event off, or paused: then neither a notification nor a toast.
      const wanted = shouldNotify(notifyPrefs, a.kind);
      // With the window in front, the toast below says it: a banner is for when the user is elsewhere.
      const name = bannerNameOf(slot);
      const banner = wanted && !windowFocused() ? chatBanner(a, s.items, { slot, name, folder: s.folder }) : null;
      if (banner && a.kind === "finished") {
        finishes.current = [...finishes.current.filter((f) => f.slot !== slot), { slot, key, name, banner }];
        clearTimeout(finishTimer.current);
        finishTimer.current = setTimeout(() => tellFinishedNow.current(), FINISH_SETTLE_MS);
      } else if (banner) {
        const last = s.items[s.items.length - 1];
        const asked = last.type === "permission" ? last : null;
        const buttons = asked && buttonsFor(asked);
        // The versions to pick from: the first one shows in the banner.
        tell(banner, a.kind === "failed" ? "failed" : "waiting", { slot, key, ask: buttons ? asked.id : undefined, buttons }, asked?.toolName === VARIATIONS_TOOL ? { slot, requestId: asked.id } : undefined);
      }
      // A chat finished that isn't on screen: unread until it is opened.
      if (!onScreen(slot) && (a.kind === "finished" || a.kind === "failed")) setUnreadBy((u) => markUnread(u, slot, s, Date.now()));
      // Another chat finished or needs an answer: say so in the window too, and let the toast take you there.
      if (!onScreen(slot)) {
        const project = s.folder && s.folder !== state.folder ? basename(s.folder) : null;
        if (wanted) setHud({ key: Date.now(), kind: a.kind, body: a.body, chat: { slot, title: chats.agents[slot]?.name ?? chatTitle(s, titles), project } });
      }
    }
  }, [chats.slots]);

  const takeDown = (ids: string[]) => {
    for (const id of ids) delete bannersUp.current[id];
    if (ids.length) unnotify(ids);
  };
  // The project whose to-dos the side pane shows.
  const todosShown = useRef<string | null>(null);
  // A banner goes once the user has seen what it is about, or that has passed (answered on the phone, say). `opened`: the user
  // has just come back to the window or opened the to-dos. A reminder only goes then: one may go off with its list in view.
  const clearBanners = (opened = false) => {
    const front = windowFocused();
    takeDown(
      Object.entries(bannersUp.current).flatMap(([id, { slot, key, about }]) => {
        const passed = (slot !== null && key !== null && newsKey(chats, slot) !== key) || (!!about && "checks" in about && checksSettled(about.checks, Object.values(prChecks.views)));
        const inView = slot !== null ? onScreen(slot) : !about ? id === TOGETHER : "checks" in about ? state.folder === about.checks.folder : opened && !reviewCollapsed && todosShown.current === about.due.project;
        return passed || (front && inView) ? [id] : [];
      }),
    );
  };
  const clearBannersNow = useRef(clearBanners);
  clearBannersNow.current = clearBanners;
  useEffect(() => clearBannersNow.current(), [chats.slots, active, paneShown, wide]);
  useEffect(() => onWindowFocus((front) => front && clearBannersNow.current(true)), []);
  useEffect(() => clearBannersNow.current(true), [reviewCollapsed]);
  const onTodosShown = useCallback((key: string | null) => {
    todosShown.current = key;
    if (key) clearBannersNow.current(true);
  }, []);
  // A to-do's reminder went off (the backend pushes it to phones too): one notification per project, up until they are dealt with.
  useEffect(() => {
    const reminds = api
      .onTodosRemind((due: TodoReminder[]) => {
        const byProject = new Map<string, Todo[]>();
        for (const r of due) byProject.set(r.key, [...(byProject.get(r.key) ?? []), r.todo]);
        for (const [project, todos] of byProject) tell(dueBanner(project, todos), "reminder", { slot: null, key: null, about: { due: { project, todos } } });
      })
      .catch(() => null);
    const dueUp = (project: string) => Object.entries(bannersUp.current).flatMap(([id, { about }]) => (about && "due" in about && about.due.project === project ? [{ id, todos: about.due.todos }] : []));
    const changes = api
      .onTodosChanged((project) => {
        if (dueUp(project).length === 0) return;
        api.todosList(project).then(({ items }) => takeDown(dueUp(project).filter(({ todos }) => dueSettled(todos, items)).map(({ id }) => id)), () => {});
      })
      .catch(() => null);
    return () => {
      void reminds.then((f) => f?.());
      void changes.then((f) => f?.());
    };
  }, []);
  // A click on a banner opens its chat; its Allow and Deny answer the request it asked about, as the chat's card does.
  const onBanner = ({ id, token, action }: { id: string; token: string; action: BannerAction }) => {
    const does = bannerDoes(bannersUp.current[id], token, action, chats, Date.now());
    if (!does) return;
    delete bannersUp.current[id];
    if ("answer" in does) return decideIn(does.slot, does.answer, does.allow);
    if (action !== "open") api.bannerShowWindow().catch(() => {});
    switchTo(does.open);
  };
  const onBannerNow = useRef(onBanner);
  onBannerNow.current = onBanner;
  useEffect(() => {
    const unlisten = api.onBannerAction((e) => onBannerNow.current(e)).catch(() => null);
    return () => void unlisten.then((f) => f?.());
  }, []);

  // A toast about a chat goes once you're in that chat; "Needs you" also once it isn't waiting any more.
  useEffect(() => {
    const slot = hud?.chat?.slot;
    if (!slot) return;
    const s = chats.slots[slot];
    if (active === slot || !s || (hud.kind === "waiting" && chatState(s, drafts.current[slot]) !== "waiting")) setHud(null);
  }, [hud, active, chats.slots]);

  // For the title bar: steps that failed in the latest turn.
  const lastPrompt = state.items.map((it) => it.type).lastIndexOf("user");
  const turnTools = state.items.slice(lastPrompt + 1).flatMap((it) => (it.type === "tool" ? [it] : []));
  // Cleared from the title bar: hidden until a different set of steps has failed.
  const failedKey = turnTools.filter((t) => t.status === "error").map((t) => t.id).join(",");
  const failed = clearedFailures[active] === failedKey ? 0 : failedCount(turnTools);

  // The chat's threads, for the line over its box; a thread's way back to the chat that started it; and the New Thread form,
  // open for one chat (it closes when another is on screen).
  const threadSpace = useThreadSpace(active, restKey(chats, active), openFolders(chats, worktreeBySession));
  const threads = threadsOf(
    chats,
    active,
    Object.fromEntries(Object.entries(threadAccounts.behind).flatMap(([slot, b]) => (chats.agents[slot]?.parent === active ? [[slot, lineOf(b, accountOf(active) ?? "", accountName)]] : []))),
    threadSpace,
  );
  const threadParent = parentOf(chats, active, (slot) => chatTitle(chats.slots[slot], titles));
  // What a thread's header reads again for: its status, its checklist, a test run and its merge proposal, not every line it writes.
  const threadProposal = threadParent ? chats.slots[threadParent.slot]?.proposals.find((p) => p.worker === active) : undefined;
  const storyKey = storyKeyOf(state, threadProposal);
  const [threadsKey, setThreadsKey] = useState(0);
  // Clicking a thread of the chat on screen opens it beside the chat. Anything else (a thread's own lead or sibling, or one
  // working in cards, whose decks need the window) is switched to, as from the sidebar.
  const openThread = (slot: string, from?: "line" | "row") => {
    const s = chats.slots[slot];
    const room = document.querySelector<HTMLElement>(".split")?.clientWidth;
    if (!s || chats.agents[slot]?.parent !== active || (s.mode === "steps" && s.items.length > 0) || (!!room && room < BOTH_PANES)) return switchTo(slot);
    if (from) openedFrom.current[slot] = from;
    if (slot === paneShown) focusPane("side");
    else {
      paneFocus.current = true;
      setPaneMotion("push");
    }
    setOpenThreadBy((all) => ({ ...all, [active]: slot }));
    setThreadsKey(Date.now());
    if (reviewCollapsed) setReviewCollapsed(false);
  };
  const canThread = !!state.orchestrator && !chats.agents[active] && !!state.folder;
  const [newThreadFor, setNewThreadFor] = useState<string | null>(null);
  useAction("new-thread", () => setNewThreadFor(active), canThread);
  // On a coordinator the threads live in the pane's Threads tab: the line over its box brings that tab up (and the pane).
  const coordinator = !!state.coordinator && !chats.agents[active];
  // ⌃⌘0 and ⌃⌘1 to ⌃⌘6: the coordinator, and its threads in the order of its line, from it or from one of them.
  const leadSlot = threadParent?.slot ?? (hasThreads(chats, active) ? active : null);
  const leadView = leadSlot === active ? threads : leadSlot ? threadsOf(chats, leadSlot) : null;
  useThreadShortcuts(
    leadSlot,
    (leadView?.groups ?? []).filter((g) => g.key !== "resolved").flatMap((g) => g.rows.map((r) => r.slot)),
    active,
    (slot) => (slot === active ? focusPane("main") : openThread(slot)),
    paneShown,
  );
  const showThreads = () => {
    if (reviewCollapsed) setReviewCollapsed(false);
    setThreadsKey(Date.now());
  };

  const lastTurn = [...state.items].reverse().find((it) => it.type === "turn");
  // Recorded when a turn ends: the window it reported belongs to the model that ran it. (The next turn's init
  // changes the model before a new window arrives, so recording on every change could file it under the wrong one.)
  useEffect(() => {
    if (!state.model || !state.contextWindow) return;
    const key = windowKey(state.provider?.id, state.model);
    if (windows[key] !== state.contextWindow) setWindows({ ...windows, [key]: state.contextWindow });
  }, [lastTurn?.id]);
  // The threads the messages on screen name by id; one open beside its chat names the same ones.
  const threadIds = useThreadIds(chats, active);
  // What the chat (and Step-by-step pages) can do: answer prompts, open files, show test runs. Steady (lib/steady.ts), so
  // while a reply streams the rows that haven't changed aren't drawn again.
  const steadyHandlers = useSteady({
    onDecide: decide,
    onOpenFile: openFile,
    // A thread's card in the chat (started, or its report) opens the thread, while it is still open.
    threadNamed: (name: string) => Object.entries(chats.agents).find(([slot, a]) => a.parent === active && a.name === name && !!chats.slots[slot])?.[0] ?? null,
    onOpenThread: (slot: string) => openThread(slot, "line"),
    onStopShell: (id: string) => api.stopShell(active, id).catch(() => {}),
    // A reply that couldn't be typed says so in the command's block (the command most likely just ended).
    onShellInput: (id: string, text: string) => api.shellInput(active, id, text).catch((e) => dispatch({ type: "ui_event", event: { kind: "shell_output", id, text: `\n${errText(e)}\n` } })),
    onOpenTestRun: (id: string) => {
      setThreadTests(null);
      setFocusRun({ id, key: Date.now() });
      setReviewCollapsed(false);
    },
  });
  // New when the runs change, so a step whose test run just came is drawn again with it.
  const testRuns = state.testRuns;
  const testRunFor = useCallback((id: string) => testRuns.find((r) => r.id === id), [testRuns]);
  const streamHandlers = useMemo(() => ({ ...steadyHandlers, testRunFor, coordinator: state.coordinator }), [steadyHandlers, testRunFor, state.coordinator]);
  // Edit, Retry and Regenerate: only in a chat that's idle (not mid-turn, not ended) and not Step by step, whose pages
  // have their own flow.
  // As this render has it, for a message that goes once its pictures have been read.
  const sendNow = useRef(sendIn);
  sendNow.current = sendIn;
  const resendSteady = useSteady({
    onEdit: editInBox,
    onResend: (p: Resent) => resendIn(active, p),
  });
  const resendIn = (slot: string, p: Resent) => {
      if (p.click) return clickIn(slot, p.text);
      if (!p.pictures) return sendIn(slot, p.text, p.draft);
      reread(
        "send",
        slot,
        p.pictures,
        p.text,
        p.draft,
        (again) => {
          // Never without a picture it went with.
          if (again.missing > 0) return to(slot)({ type: "failed", text: `Not sent again: ${again.which} can't be read back.` });
          // The chat as it is now: something else may have gone meanwhile.
          if (latestChats.current.slots[slot].status !== "idle") return to(slot)({ type: "notice", text: "Not sent again: the chat was busy by the time its pictures were read." });
          sendNow.current(slot, again.text, again.draft, false, undefined, again.pictures);
        },
      );
  };
  const resendHandlers = state.status === "idle" && !stepsMode ? resendSteady : undefined;
  // The newest of the messages sent mid-turn that Claude hasn't read: stopping its turn has it read them all now.
  const notReadId = state.status === "running" && !state.stopRequested && steers(providerIdOf(state.provider)) ? state.items.filter((it) => it.type === "user" && !it.auto && state.unheard.includes(it.id)).map((it) => it.id).pop() : undefined;
  const stopSteady = useSteady({ onStop: () => stop() });
  const stopFor = notReadId ? { id: notReadId, onStop: stopSteady.onStop } : undefined;
  // "Restore files to here" on a sent message: what it did is said in the chat and told to Claude with the next message.
  const restoreEvents = state.folder && !stepsMode
    ? {
        onRestored: (since: string, result: RestoreResult, summary: string, files: { path: string; trashed: boolean }[]) => {
          to(active)({ type: "restore_done", id: result.id, since, summary, files });
          syncChanges(active);
        },
        onUndone: (id: number, text: string) => {
          to(active)({ type: "restore_undone", id, text });
          syncChanges(active);
        },
      }
    : undefined;
  const hero = state.items.length === 0 && !state.thinking;
  // At launch the last project is on its way back: say so, rather than flashing the screen for having none.
  const openingLast = !state.folder && lastFolder !== null && !reopened.current;
  // The Plan tab: the plan so far, from the same pages the Step-by-step view shows. A row asks the view to open its
  // page; the chat it was for is kept so a request can't land in another one.
  const stepPages = useMemo(() => (stepsView ? pagesOf(state.items) : null), [stepsView, state.items]);
  const stepsSummary = useMemo(() => {
    const summary = stepPages ? summarize(stepPages) : null;
    return summary && summary.rows.length > 0 ? summary : null;
  }, [stepPages]);
  const [pageJump, setPageJump] = useState<{ slot: string; page: string; key: number } | null>(null);
  const openPageIn = (slot: string) => (page: string) => setPageJump((j) => ({ slot, page, key: (j?.key ?? 0) + 1 }));
  // The Plan tab's map: the latest Architecture Overview's map, lit for the page on screen. A new Overview (not one already
  // there when the chat was opened) brings the tab up.
  const archMap = useMemo(() => (stepPages ? architectureMap(stepPages) : null), [stepPages]);
  // The Done page's "Review the changes": the side panel on Changes, showing everything this chat changed.
  const [changesAsked, setChangesAsked] = useState(0);
  // Ship it: the dialog that sends Claude one message to commit, push and open a pull request.
  const [shipping, setShipping] = useState<string | null>(null);
  const handoff = stepsView && state.folder
    ? {
        slot: active,
        summary: stepsSummary,
        changed: state.changedFiles,
        doc: { pages: stepPages ?? [], title: chatTitle(state, titles), folder: state.folder },
        running: state.status === "running",
        onReviewChanges: () => {
          setChangeScope("session");
          setReviewCollapsed(false);
          setChangesAsked((n) => n + 1);
        },
        onStartNew: () => startFresh(state.folder!),
        onShip: () => setShipping(active),
      }
    : undefined;
  const [shownPage, setShownPage] = useState<{ slot: string; page: string } | null>(null);
  const shownCovers = useMemo(() => {
    const p = shownPage?.slot === active ? stepPages?.find((x) => x.key === shownPage.page) : undefined;
    return p ? coversOf(p) : [];
  }, [shownPage, active, stepPages]);
  const archPageNames = useMemo(() => Object.fromEntries((stepPages ?? []).filter((p) => p.heading?.kind === "part").map((p) => [p.key, `${pageLabel(p.heading)}${pageTitle(p) ? ` — ${pageTitle(p)}` : ""}`])), [stepPages]);
  const [archOpenKey, setArchOpenKey] = useState(0);
  const archSeen = useRef<{ slot: string; page: string | null } | null>(null);
  useEffect(() => {
    const page = archMap?.page ?? null;
    const seen = archSeen.current;
    archSeen.current = { slot: active, page };
    if (seen?.slot === active && page && page !== seen.page) setArchOpenKey((k) => k + 1);
  }, [active, archMap?.page]);
  // A box a part's chip named: the Plan tab comes up on the map with it lit.
  const [archBox, setArchBox] = useState<{ id: string; key: number } | null>(null);
  const archSteady = useSteady({
    open: (box?: string) => {
      setReviewCollapsed(false);
      setArchOpenKey((k) => k + 1);
      if (box) setArchBox((b) => ({ id: box, key: (b?.key ?? 0) + 1 }));
    },
  });
  // The same value while the map is the same: everything that reads it is drawn again for a new one.
  const openArchitecture = useMemo(() => ({ open: archSteady.open, label: (id: string) => (archMap?.kind === "native" ? (archMap.spec.nodes.find((n) => n.id === id)?.label ?? id) : id) }), [archSteady, archMap]);
  // "How the modes work", open on a mode's page.
  const [guideAt, setGuideAt] = useState<GuideKey | null>(null);
  const [settingsAt, setSettingsAt] = useState<SettingsTab | null>(null);
  useAction("settings", () => setSettingsAt(settingsAt ?? "general"));
  // The chat whose box Settings was opened from, which a thread's beside its chat has of its own: what is done there is for
  // that chat. Null: the chat on screen.
  const [settingsFrom, setSettingsFrom] = useState<string | null>(null);
  const openSettingsFrom = (slot: string, tab: SettingsTab) => {
    setSettingsFrom(slot);
    setSettingsAt(tab);
  };
  useEffect(() => {
    if (settingsAt === null) setSettingsFrom(null);
  }, [settingsAt]);
  // The disk scan: a panel like Settings, from the title bar's Storage button (or the palette), for the whole app. Claude's
  // suggestions on it wear a dot on the button.
  const [storageOpen, setStorageOpen] = useState(false);
  // Insights: a panel like Storage, from the title bar's chart button or the palette.
  const [insightsOpen, setInsightsOpen] = useState(false);
  const storage = useStorageView();
  const askStorage = state.status === "idle" || state.status === "running" ? () => clickOrHold(FREE_UP_SPACE_REQUEST) : null;
  // Asked in the turn that is running (sent, or held for after it): the button says so rather than asking twice.
  const lastTyped = state.items.filter((it) => it.type === "user" && !it.auto).pop();
  const askedStorage = state.status === "running" && (state.queued.includes(FREE_UP_SPACE_REQUEST) || (lastTyped?.type === "user" && lastTyped.text === FREE_UP_SPACE_REQUEST));
  // ⇧⌘P: every action that can run, and the things that aren't shortcuts: switching Permissions, Workflow or Models, and each Settings
  // page. Listed as they are when the palette opens.
  const [palette, setPalette] = useState<PaletteEntry[] | null>(null);
  const paletteEntries = (): PaletteEntry[] => {
    // What is for a chat is for the pane that has the keys now, and stays for it (nothing, if that one has gone by then).
    const target = keyPane() === "side" && paneShown && chats.slots[paneShown] ? paneShown : active;
    const chat = chats.slots[target] ?? state;
    const of = target === active ? "" : ` · ${chats.agents[target]?.name}`;
    const onIt = (run: () => void) => () => void (latestChats.current.slots[target] && run());
    const ready = !!chat.folder && !isBusy(chat);
    const permissions = (["ask", "auto"] as const)
      .filter((p) => ready && p !== permissionsOf(chat) && (p !== "auto" || capsOf(target).supports_auto_mode))
      .map((p): PaletteEntry => ({ id: `permissions:${p}`, title: `Permissions: ${PERMISSIONS_LABEL[p]}`, group: `Permissions${of}`, shortcut: null, run: onIt(() => changePermissions(p, target)) }));
    const workflows = (["chat", "steps"] as const)
      .filter((w) => ready && w !== workflowOf(chat))
      .map((w): PaletteEntry => ({ id: `workflow:${w}`, title: `Workflow: ${WORKFLOW_LABEL[w]}${w === "steps" ? "…" : ""}`, group: `Workflow${of}`, shortcut: null, run: onIt(() => changeWorkflow(w, target)) }));
    const presetes = presets
      .filter((h) => ready && capsOf(target).supports_advisor && h.id !== presetOf(target).id)
      .map((h): PaletteEntry => ({ id: `preset:${h.id}`, title: `Models: ${h.name}`, group: `Models${of}`, shortcut: null, run: onIt(() => switchPreset(h, target)) }));
    const tabs = (["general", "appearance", "preset", "endpoints", "mcp", "skills", "permissions", "prs", "integrations", "updates"] as SettingsTab[])
      .filter((t) => (t !== "preset" || (!!state.folder && caps.supports_advisor)) && (t !== "skills" || caps.supports_skills))
      .map((t): PaletteEntry => ({ id: `settings:${t}`, title: `Settings: ${TAB_LABEL[t]}`, group: "Settings", shortcut: null, run: () => setSettingsAt(t) }));
    const routinesEntry: PaletteEntry = { id: "routines", title: "Routines…", group: "Routines", shortcut: null, run: () => setSettingsAt("routines") };
    const themes = THEMES.filter((t) => t.id !== theme).map((t): PaletteEntry => ({ id: `theme:${t.id}`, title: `Theme: ${t.label}`, group: "Theme", shortcut: null, run: () => setTheme(t.id) }));
    const colorSets = PALETTES.filter((p) => p.id !== colors).map((p): PaletteEntry => ({ id: `palette:${p.id}`, title: `Colors: ${p.label}`, group: "Theme", shortcut: null, run: () => setColors(p.id) }));
    const shades = (colors === "paper" ? DARK_SHADES : []).filter((s) => s.id !== darkShade).map((s): PaletteEntry => ({ id: `dark:${s.id}`, title: `Dark theme: ${s.label}`, group: "Theme", shortcut: null, run: () => setDarkShade(s.id) }));
    // History with its search box ready: what was said in any past chat.
    const storageEntry: PaletteEntry = { id: "storage", title: "Storage", group: "View", shortcut: null, run: () => setStorageOpen(true) };
    const insightsEntry: PaletteEntry = { id: "insights", title: "Insights", group: "View", shortcut: null, run: () => setInsightsOpen(true) };
    const searchChats: PaletteEntry = { id: "search-chats", title: "Search all chats…", group: "View", shortcut: null, run: () => void openHistory() };
    const project = state.folder ? [{ id: "project-notes", title: "Project notes…", group: "Project", shortcut: null, run: () => setEditingNotes(state.folder) } satisfies PaletteEntry] : [];
    return [...availableActions(), searchChats, storageEntry, insightsEntry, ...project, ...permissions, ...workflows, ...presetes, routinesEntry, ...colorSets, ...themes, ...shades, ...tabs];
  };
  // The Work menu: Build, Debug and Design are Step by step in that flavour; Review a PR lists the open pull requests and
  // starts a review on the one chosen; New Thread (its own action, beside the Threads line) starts a thread of this chat.
  const workReady = !!state.folder && !isBusy(state) && !chats.agents[active];
  const [prPicker, setPrPicker] = useState(false);
  const pendingPrompt = useRef<{ slot: string; text: string; at: number } | null>(null);
  const startReviewOf = (pr: OpenPr) => {
    setPrPicker(false);
    pickFlavour("review");
    pendingPrompt.current = { slot: active, text: `Review PR #${pr.number}`, at: Date.now() };
  };
  // The message waits for the chat to be Step by step and idle (switching restarts its claude).
  useEffect(() => {
    const pending = pendingPrompt.current;
    const s = pending && chats.slots[pending.slot];
    if (!pending || !s) return;
    if (Date.now() - pending.at > 60_000) pendingPrompt.current = null;
    else if (s.mode === "steps" && s.status === "idle" && chatFlavour(s) === "review") {
      pendingPrompt.current = null;
      clickIn(pending.slot, pending.text);
    }
  }, [chats.slots]);
  // With a thread beside the chat, a command for a chat goes to the pane that has the keys (lib/pane.ts). The ways to start
  // work are the chat's alone, as in a thread on its own.
  // (Only a thread on screen takes them: the panel at full width on another tab leaves them with the chat.)
  const inSide = () => keyPane() === "side" && !!paneShown;
  const inMain = () => !inSide();
  useAction("work-build", () => pickFlavour("build"), workReady, undefined, inMain);
  useAction("work-review-pr", () => setPrPicker(true), workReady, undefined, inMain);
  useAction("work-debug", () => pickFlavour("debug"), workReady, undefined, inMain);
  useAction("work-design", () => pickFlavour("architecture"), workReady, undefined, inMain);
  // Pressed again while open, it closes.
  useAction("command-palette", () => setPalette((open) => (open ? null : paletteEntries())));
  // ⌘/ and Help ▸ Keyboard Shortcuts: the sheet of shortcuts, toggled the same way.
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  useAction("keyboard-shortcuts", () => setShortcutsOpen((open) => !open));
  // Help ▸ Report a Bug…: the diagnostics go to the clipboard and the new-issue page opens. The error shown is the chat's
  // banner's if one is up, else the last one a chat showed.
  useAction("report-bug", () => {
    const error = state.banner?.kind === "error" ? state.banner.text : lastError.current;
    api.copyDiagnostics(state.claudePath, state.model, error).then(
      () => {
        dispatch({ type: "notice", text: "Diagnostics copied. Paste them into the issue form that just opened." });
        openUrl(NEW_ISSUE_URL).catch(() => {});
      },
      (e) => dispatch({ type: "failed", text: errText(e) }),
    );
  });
  // Installs the downloaded update and relaunches. The window says so (the overlay) until it does: closing every chat
  // and reopening is otherwise just a window that vanishes. Started from Settings, that closes first.
  // The History menu's actions on past sessions, for the folder on screen: pins are kept per folder, and a rename also
  // renames the open chat of that session.
  const [pinnedBy, setPinnedBy] = usePersistentState<Record<string, string[]>>("settings.pinnedSessions", {});

  // Folders that seem to have moved (their path is gone), and the "moved?" notices the user dismissed. They're found from
  // the folder menu and at launch; nothing is brought over without the user asking in the dialog.
  const [moved, setMoved] = useState<MovedFolder[]>([]);
  const [dismissedMoves, setDismissedMoves] = usePersistentState<string[]>("relocate.dismissed", []);
  // The project the old sessions go to (null: not chosen yet), and the place a "moved?" notice was for, if any.
  // The project whose setup dialog is open.
  const [settingUp, setSettingUp] = useState<string | null>(null);
  // Closing an agent from the full-size chat's setup card: asked what would be lost first, as the canvas does.
  const [closingFull, setClosingFull] = useState<{ slot: string; check: CloseCheck } | null>(null);
  const [closingBusy, setClosingBusy] = useState(false);
  const [bringing, setBringing] = useState<{ destination: string | null; from: string | null } | null>(null);
  const refreshMoved = () => api.movedFolderCandidates().then(setMoved, () => setMoved([]));
  useEffect(() => {
    refreshMoved();
  }, []);
  const bringHere = () => setBringing({ destination: state.folder, from: null });
  useAction("relocate-folder", bringHere, true);
  const canShip = (s: State | undefined) => !!s?.folder && (s.status === "idle" || s.status === "running");
  useAction("ship-it", () => setShipping(active), canShip(state), undefined, inMain);
  useAction("ship-it", () => setShipping(paneShown), canShip(paneShown ? chats.slots[paneShown] : undefined), undefined, inSide);
  const shipped = shipping ? chats.slots[shipping] : undefined;
  const relocateMenu = {
    moved: moved.filter((m) => !dismissedMoves.includes(m.old)),
    onRelocate: (from: MovedFolder | null) => (from ? setBringing({ destination: from.suggested, from: from.old }) : bringHere()),
    onDismiss: (old: string) => setDismissedMoves([...dismissedMoves, old]),
  };
  const loadRecentFolders = () => {
    refreshMoved();
    return api.recentFolders();
  };
  // A move is recorded: the folder's saved state follows it, in storage and in the state kept here (which the next save
  // would otherwise write back as it was).
  const carryFolderState = (old: string, next: string) => {
    const changed: Migrated = migrateFolderState(localStorage, old, next);
    const take = <T,>(key: string) => changed[key] as T | undefined;
    const permissions = take<Record<string, Permissions>>("settings.permissionsByFolder");
    if (permissions) setPermissionsBy(permissions);
    const workflows = take<Record<string, Workflow>>("settings.workflowByFolder");
    if (workflows) setWorkflowBy(workflows);
    const prompts = take<Record<string, string[]>>("settings.promptHistory");
    if (prompts) setPromptsBy(prompts);
    const preset = take<Record<string, string>>("settings.harnessByFolder");
    if (preset) setPresetByFolder(preset);
    const provider = take<Record<string, string>>("settings.providerByFolder");
    if (provider) setProviderByFolder(provider);
    const collapsed = take<Record<string, boolean>>("review.collapsedByFolder");
    if (collapsed) setCollapsedBy(collapsed);
    const pinned = take<Record<string, string[]>>("settings.pinnedSessions");
    if (pinned) setPinnedBy(pinned);
    const notes = take<Record<string, string>>("settings.projectNotes");
    if (notes) setNotesBy(notes);
    const colors = take<Record<string, number>>("sidebar.projectColors");
    if (colors) setProjectColors(colors);
    const setups = take<SetupByFolder>("settings.projectSetupByFolder");
    if (setups) setSetupBy(setups);
    const hooks = take<Record<string, ProjectHooks>>("settings.chatHooksByFolder");
    if (hooks) setHooksBy(hooks);
    const order = take<string[]>("sidebar.projectOrder");
    if (order) setProjectOrder(order);
    const prs = take<Record<string, Partial<PrSetting>>>("prChecks.byFolder");
    if (prs) setPrSettings(prs);
    if (changed["prChecks.loopByFolder"]) prChecks.reloadLoops();
    const last = take<string>(LAST_FOLDER);
    if (last) setLastFolder(last);
    if (changed["settings.routines"]) routines.replace(changed["settings.routines"]);
    if (changed[OPEN_CHATS]) setOffer((chats) => chats.map((c) => (c.folder === old ? { ...c, folder: next } : c)));
  };
  // One place's sessions came over. The dialog stays open for the others, so only the saved state moves here.
  const relocated = (old: string, next: string) => {
    carryFolderState(old, next);
    refreshMoved();
    refreshMoves();
  };
  // The actions on a folder's past chats: for the one on screen, and for the project a History is open for.
  const actionsFor = (folder: string | null): SessionActions | null =>
    folder
      ? {
          folder,
          pinned: pinnedBy[folder] ?? [],
          onTogglePin: (id) => {
            const pinned = pinnedBy[folder] ?? [];
            setPinnedBy({ ...pinnedBy, [folder]: pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id] });
          },
          onRename: renameSession,
          onExport: (id, title) => {
            // The transcript as the chat would show it, read without starting claude: its prompts, replies and steps.
            api
              .sessionEvents(folder, id)
              .then((events) => {
                const replayed = reducer({ ...initialState, folder }, { type: "history_loaded", sessionId: id, events });
                return api.exportText(exportFileName(title), sessionMarkdown(title, replayed.items, folder));
              })
              .catch((e) => dispatch({ type: "failed", text: errText(e) }));
          },
        }
      : null;
  // The same object until something in it changes: a new one each time the app drew made React look through every
  // component for readers of it, for each word an agent streamed.
  const sessionActions = useMemo(() => actionsFor(state.folder), [state.folder, pinnedBy, active]);

  // The sidebar: every project, and the chats open in each, in a card beside the chat, or gone. Whether it is hidden and how
  // wide it is are saved; the key's name is an old one.
  const [sidebarHidden, setSidebarHidden] = usePersistentState("sidebar.collapsed", false);
  // There used to be a third state, a slim column ("compact"): those who had it get the card, and the setting goes.
  useEffect(() => localStorage.removeItem("sidebar.compact"), []);
  const [projectColors, setProjectColors] = usePersistentState<Record<string, number>>("sidebar.projectColors", {});
  // The sidebar's One project: kept here, not in the sidebar (a peek mounts a new one, and a hidden one isn't there), so a phone
  // that picks one is heard whatever the sidebar is doing, and the phones that follow it are told each time it changes.
  const [singleProject, setSingleProject] = usePersistentState<string | null>("sidebar.single", null);
  const singleColor = singleProject !== null && projectColors[singleProject] !== undefined ? (PROJECT_COLORS[projectColors[singleProject]] ?? null) : null;
  useEffect(() => {
    void api.remoteWindowSingle(singleProject !== null ? { folder: singleProject, color: singleColor } : null).catch(() => {});
  }, [singleProject, singleColor]);
  useEffect(() => {
    const off = api.onRemoteSingle((r) => setSingleProject(r.folder)).catch(() => null);
    return () => {
      off.then((f) => f?.());
    };
  }, []);
  // The user's order of the projects (see orderProjects).
  const [projectOrder, setProjectOrder] = usePersistentState<string[]>("sidebar.projectOrder", []);
  // What the sidebar last listed, so showing it again (a peek mounts a new one) starts from that instead of empty.
  const sidebarMemoryRef = useRef(sidebarMemory());
  const [sidebarWidth, setSidebarWidth] = usePersistentState("sidebar.width", SIDEBAR_DEFAULT);
  // Projects removed from the recents here (Claude Code keeps their chats; one with a chat open is listed regardless).
  const [hiddenFolders, setHiddenFolders] = usePersistentState<string[]>("sidebar.hidden", []);
  // Whether a project's chats move up the list when they do something (Settings → General); off, they keep their places.
  const [sortByActivity, setSortByActivity] = usePersistentState<boolean>("settings.sortChatsByActivity", false);
  const openByProject = openProjects(chats, { titles, drafts: drafts.current, unread, pinned: pinnedBy, byActivity: sortByActivity });
  // The menu bar panel (another window) lists the open chats: told when they change, and when the panel asks.
  const menuBarList = menuBarChats(openByProject);
  const menuBarKey = JSON.stringify(menuBarList);
  const menuBarSent = useRef(menuBarList);
  menuBarSent.current = menuBarList;
  useEffect(() => {
    void api.publishMenubarChats(menuBarSent.current).catch(() => {});
  }, [menuBarKey]);
  // The phones connected now (Remote control), for the title bar: asked again whenever one connects or goes.
  const [phonesOn, setPhonesOn] = useState<string[]>([]);
  useEffect(() => {
    const refresh = () => api.remoteSettings().then((v) => setPhonesOn(connectedNames(v)), () => {});
    refresh();
    const unlisten = api.onRemoteChanged(refresh).catch(() => null);
    return () => {
      unlisten.then((f) => f?.());
    };
  }, []);
  // The backend's session hub knows where each chat stands from its events; what only this window knows (the title it
  // shows, which chats are asleep) it is told when that changes.
  // A chat on another provider than Claude's is named (a restored one that isn't open yet from what was saved of its session): a
  // phone shows it, and nothing said in the chat is put to Claude for a phone's suggestions.
  const providerLabel = (slot: string) => {
    const s = chats.slots[slot];
    const id = s?.provider ? providerIdOf(s.provider) : ((s?.sessionId && providerBySession[s.sessionId]) || CLAUDE);
    return id !== CLAUDE ? providerName(id) : null;
  };
  const presetLabel = (id: string) => presets.find((h) => h.id === id)?.name ?? id;
  const pendingOf = (slot: string): WindowPending | null => {
    const p = switches[slot];
    if (!p || p.phase === "continuing") return null;
    const { permissions, workflow, preset } = p.change;
    return { when: p.when, text: describeChange(p.change, presetLabel), ...(permissions ? { permissions } : {}), ...(workflow ? { workflow } : {}), ...(preset ? { preset } : {}) };
  };
  // The account a Claude chat runs on, by id, for a phone to show (none for the default login, and none off Claude Code).
  // (A chat restored and not opened yet has no slot entry: it is on the account saved for its session.)
  const accountLabel = (slot: string) => {
    if (providerLabel(slot) !== null) return null;
    return accountOf(slot) || null;
  };
  const hubList = windowChats(chats, openByProject, presetBySlot, projectColors, providerLabel, pendingOf, accountLabel);
  const hubKey = JSON.stringify(hubList);
  useEffect(() => {
    void api.remoteWindowChats(hubList).catch(() => {});
  }, [hubKey]);
  // A phone's Desk: what the Desks hold, told when it changes. Nothing said in a chat on another provider is put to Claude.
  const phoneDesk = windowDesk(chats, openByProject, desks);
  const phoneDeskKey = JSON.stringify(phoneDesk);
  useEffect(() => {
    void api.remoteWindowDesk(phoneDesk).catch(() => {});
  }, [phoneDeskKey]);
  // What the panel asked of this window, which the backend already checked and brought forward: open a chat, start one in a
  // project the user knows, or open Storage or Settings. The ref is read when it happens, so it sees the chats as they are then.
  const menuBarAct = useRef<(a: MenuBarAction) => void>(() => {});
  menuBarAct.current = (a) => {
    if (a.kind === "chat") switchTo(a.slot);
    else if (a.kind === "storage") setStorageOpen(true);
    else if (a.kind === "settings") setSettingsAt("appearance");
    else if (a.kind === "new_chat" && validChatText(a.text)) {
      const openFolders = Object.values(chats.slots).map((s) => s.folder);
      api.recentFolders().then(
        (recent) => knownProject(a.folder, recent, openFolders) && startFresh(a.folder, false, false, a.text),
        () => {},
      );
    }
  };
  useEffect(() => {
    const unlistenAct = api.onMenubarAction((a) => menuBarAct.current(a)).catch(() => null);
    const unlistenNeed = api.onMenubarNeedChats(() => void api.publishMenubarChats(menuBarSent.current).catch(() => {})).catch(() => null);
    return () => {
      unlistenAct.then((f) => f?.());
      unlistenNeed.then((f) => f?.());
    };
  }, []);
  // Pull request checks: each project's choice (Off, Tell me, Fix it myself), and the loop that watches the pull request.
  const [prSettings, setPrSettings] = usePersistentState<Record<string, Partial<PrSetting>>>("prChecks.byFolder", {});
  const [prDialog, setPrDialog] = useState<string | null>(null);
  // Where each chat works (a worktree it is in, else its folder): a pull request's failure goes to a chat on its branch.
  const [workBySlot, setWorkBySlot] = useState<Record<string, string>>({});
  const liveSlot = (s: Chats["slots"][string]) => s.status === "idle" || s.status === "running";
  const workKey = Object.entries(chats.slots).map(([slot, s]) => `${slot}:${s.folder}:${s.status}:${s.changedFiles.length}:${worktreeCalls(s.items)}`).join(",");
  useEffect(() => {
    let live = true;
    for (const [slot, s] of Object.entries(chats.slots)) {
      if (!s.folder || !liveSlot(s)) continue;
      api.workFolder(slot).then(
        (view) => live && setWorkBySlot((all) => (all[slot] === (view?.path ?? s.folder!) ? all : { ...all, [slot]: view?.path ?? s.folder! })),
        () => {},
      );
    }
    return () => {
      live = false;
    };
  }, [workKey]);
  const prChecks = usePrChecks({
    chats: Object.entries(chats.slots).flatMap(([slot, s]) => (s.folder ? [{ slot, folder: s.folder, work: workBySlot[slot] ?? s.folder, live: liveSlot(s), busy: isBusy(s) }] : [])),
    active,
    settings: prSettings,
    // CI's failures, sent by Lantern (an automatic turn) or by the user's button (theirs): with no hooks of the user's either way,
    // since CI's output is untrusted.
    send: (slot, text, byUser) => sendIn(slot, text, undefined, true, undefined, undefined, false, !!byUser),
    start: (folder, text) => {
      if (!agentReady) return null;
      const slot = newSlot();
      dispatchChats({ type: "add", slot });
      // Its first message is CI's output, which is untrusted: it runs on Ask, like a chat a phone step starts.
      startIn(slot, folder, false, false, { click: text }, undefined, undefined, { permissions: "ask", preset: null, workflow: "chat" });
      return slot;
    },
    onFailed: (folder, slot, snap) => {
      const wanted = shouldNotify(notifyPrefs, "failed");
      const s = chats.slots[slot];
      const failed = snap.checks.filter((c) => c.bucket === "fail").map((c) => c.name);
      if (wanted && !windowFocused()) tell(checksBanner(folder, snap.pr.number, s ? bannerNameOf(slot) : basename(folder), failed), "failed", { slot: s ? slot : null, key: null, about: { checks: { folder, number: snap.pr.number } } });
      if (wanted && s && !onScreen(slot)) setHud({ key: Date.now(), kind: "failed", body: `Checks failed on ${snap.pr.branch}`, chat: { slot, title: chats.agents[slot]?.name ?? chatTitle(s, titles), project: basename(folder) } });
    },
  });
  // Checks that pass, or that something now deals with, take their banner down.
  const checksKey = Object.values(prChecks.views).map((v) => `${v.place}:${v.snap?.pr.number}:${v.needsYou}`).join(",");
  useEffect(() => clearBannersNow.current(), [checksKey]);
  // Settings → Pull requests lists every project: the open ones and the recents (read when Settings opens).
  const [prFolders, setPrFolders] = useState<string[]>([]);
  useEffect(() => {
    if (settingsAt === null) return;
    const list = (recent: RecentFolder[]) => sidebarProjects({ recent, hidden: hiddenFolders, open: openByProject, order: projectOrder }).map((p) => p.folder);
    loadRecentFolders().then((recent) => setPrFolders(list(recent)), () => setPrFolders(list([])));
  }, [settingsAt]);
  // One row per pull request: the folder and a worktree may both have found it. Its chat: one working where it was found.
  const prRows = checkItems(
    Object.values(prChecks.views)
      .filter((v, i, all) => !v.snap || all.findIndex((w) => w.folder === v.folder && w.snap?.pr.number === v.snap!.pr.number) === i)
      .flatMap((v) => {
        const slot = Object.entries(chats.slots).filter(([id, s]) => s.folder === v.folder && liveSlot(s) && (workBySlot[id] ?? s.folder) === v.place).map(([id]) => id);
        const target = slot.includes(active) ? active : slot[slot.length - 1];
        return v.needsYou && v.snap && target ? [{ folder: v.place, slot: target, where: basename(v.place), branch: v.snap.pr.branch, number: v.snap.pr.number, failed: v.snap.checks.filter((c) => c.bucket === "fail").length }] : [];
      }),
  );
  // The pull request the chat on screen is on: the one found where it works.
  const activeWork = state.folder ? (workBySlot[active] ?? state.folder) : null;
  const inbox = [...inboxItems(chats, openByProject, { unread, describe: describeInput }), ...prRows];
  // Web Claude's cards (claude.ai sign-ins and work to Run) go in the same inbox.
  const webInbox = useWebClaudeInbox();
  // Every open project, for Your work: a paired phone's Work tab, worked out here and sent to it.
  const deskOpen = openOn(desks, desks.on, openByProject);
  const deskFolders = Object.keys(deskOpen);
  // And how their repositories stand (branches, pull requests, releases), read while a paired phone with the Work tab is connected.
  const workWanted = phonesOn.length > 0;
  const { repos: allRepos, refresh: refreshRepos } = useDeskStatus(workWanted, deskFolders);
  // Linear's side of Your work, and the team each project's work is in (Settings → Linear).
  // Linear is read for the phone's Work, and for the Pull requests tab's stack names whenever a project is open.
  const linear = useLinearWork(workWanted || !!state.folder);
  const ticketNames = useMemo(() => Object.fromEntries((linear.work?.issues ?? []).map((i) => [i.identifier, i.title])), [linear.work]);
  const [linearTeams, setLinearTeams] = useState<TeamChoice>(loadTeams);
  const deskRepos = allRepos && allRepos.filter((r) => r.folders.some((f) => deskFolders.includes(f.folder)));
  // Your work for a phone's Work tab: the same items the Desk shows, told to the backend when they change. The phone is sent their
  // names and states, never the message a step sends.
  const workNow = Date.now();
  const workItems = withLinear(yourWork(deskRepos, workNow), linear.work, teamOfRepo(deskRepos, linear.work, linearTeams), deskRepos, workNow);
  const phoneWorkNow = phoneWork(workItems, !!linear.work?.connected, !!deskRepos && deskRepos.length > 0, unknownViewer(deskRepos), deskInbox(chats, deskOpen), deskRepos);
  const phoneWorkKey = JSON.stringify(phoneWorkNow);
  useEffect(() => {
    void api.remoteWindowWork(phoneWorkNow).catch(() => {});
  }, [phoneWorkKey]);
  // A paired phone asked for a step of the user's work (the backend checked the item is listed and as the phone saw it). It is done
  // as the Desk's button does it, with the phone's rules for a chat it starts: on Ask, on a provider that can reach a phone. The ref is
  // read when it happens, so it sees the work and the chats as they are then.
  const workStepRef = useRef<(r: { id: string; key: string; sig: string }) => void>(() => {});
  workStepRef.current = (r) => {
    const fail = (why: string) => void api.remoteWorkStepDone(r.id, null, null, why).catch(() => {});
    const item = workItems.find((i) => i.key === r.key);
    if (!item || !item.next) return fail("That isn't on your list any more. Look again.");
    if (item.sig !== r.sig) return fail("That moved on since you looked. Look again.");
    const was = stepSentTo(item.key, item.sig);
    if (was) return fail(`That was already sent to ${was}.`);
    if (!agentReady) return fail("No agent provider is set up on your Mac yet.");
    const target = targetFor(item, deskInbox(chats, openByProject), deskRepos);
    if (!target) return fail("There is no project to do that in.");
    if (target.kind === "busy") return fail(`Its chat ${target.why}: try again when it's idle.`);
    const text = stepMessage(item, target);
    if (target.kind === "chat") {
      sendIn(target.slot, text, undefined, true, undefined, undefined, false, true);
      markStepSent(item.key, item.sig, `"${target.title}"`);
      return void api.remoteWorkStepDone(r.id, "sent", target.title, null).catch(() => {});
    }
    const slot = newSlot();
    dispatchChats({ type: "add", slot });
    const own = providerFor(target.folder);
    const providerId = capabilitiesOf(infoOf(own)).phone_approvals ? own : CLAUDE;
    startIn(slot, target.folder, false, false, { click: text }, undefined, undefined, { permissions: "ask", preset: null, workflow: "chat" }, providerId);
    markStepSent(item.key, item.sig, "a new chat");
    void api.remoteWorkStepDone(r.id, "started", item.name, null).catch(() => {});
  };
  const workRefreshRef = useRef(() => {});
  workRefreshRef.current = () => {
    refreshRepos();
    linear.refresh();
  };
  useEffect(() => {
    const unlistenStep = api.onRemoteWorkStep((r) => workStepRef.current(r)).catch(() => null);
    const unlistenRefresh = api.onRemoteWorkRefresh(() => workRefreshRef.current()).catch(() => null);
    return () => {
      unlistenStep.then((f) => f?.());
      unlistenRefresh.then((f) => f?.());
    };
  }, []);
  // The Pull requests tab's buttons: the step goes to a chat working on its branch (an idle one, else a working one, which
  // reads it mid-turn), else to a new chat in this project, which works on the branch in a worktree of its own. Only numbers and branch
  // names GitHub gave go into the message, never a title.
  const pullAct = (act: PullAct, data: ProjectPulls, folder: string | null = state.folder): string => {
    if (!folder) return "Open a chat in this project first.";
    const list: PullChat[] = Object.entries(chats.slots).flatMap(([slot, s]) => (s.folder ? [{ slot, title: chats.agents[slot]?.name ?? chatTitle(s, titles), work: workBySlot[slot] ?? s.folder, state: s.status === "idle" ? ("idle" as const) : s.status === "running" ? ("running" as const) : ("other" as const) }] : []));
    const target = pullTarget(act, data, list, folder);
    const text = pullMessage(act, target);
    // Sent by Lantern from a click, not typed: never the typed go-ahead a merge, push or force push needs (each step asks for
    // it with request_approval). A queued message would go as typed, so a chat that would have to queue it isn't given one.
    if (target.kind === "chat") {
      const status = chats.slots[target.slot]?.status;
      if (status !== "idle" && (status !== "running" || holdsMessages(target.slot))) return `"${target.title}" is working. Send it again once its turn ends.`;
      sendIn(target.slot, text, undefined, true, undefined, undefined, false, true);
      return `Sent to "${target.title}".`;
    }
    if (!agentReady) return "No agent provider is set up yet.";
    startFresh(folder, false, false, { click: text });
    return "Started a new chat for it.";
  };
  // A phone's Pull requests (see pulls.ts phonePulls): the chat's project's list laid out here, or a step done as this window's own
  // button does it. The phone sends only a step's key; the step is found again on the list as it is now, and written here.
  const pullsRef = useRef<(r: { id: string; slot: string; fresh: boolean; step: string | null }) => void>(() => {});
  pullsRef.current = (r) => {
    const fail = (why: string) => void api.remotePullsDone(r.id, null, why).catch(() => {});
    const folder = chats.slots[r.slot]?.folder;
    if (!folder) return fail("That chat isn't open on your Mac.");
    // The chat's own worktree, if it went into one: its pull request goes first on the phone too.
    const entered = api.workFolder(r.slot).then((v) => v?.branch ?? null, () => null);
    Promise.all([api.projectPulls(folder, r.fresh && !r.step), entered]).then(
      ([data, worktree]) => {
        const now = Date.now();
        if (!r.step) return void api.remotePullsDone(r.id, JSON.stringify(phonePulls(data, now, ticketNames, chatBranch(data, folder, worktree))), null).catch(() => {});
        const act = actFor(data, now, r.step);
        if (!act) return fail("That step is gone: the pull request moved on since you looked. Look again.");
        void api.remotePullsDone(r.id, pullAct(act, data, folder), null).catch(() => {});
      },
      (e) => fail(String(e)),
    );
  };
  useEffect(() => {
    const off = api.onRemotePulls((r) => pullsRef.current(r)).catch(() => null);
    return () => void off.then((f) => f?.());
  }, []);
  useAction("toggle-sidebar", () => setSidebarHidden(!sidebarHidden), true, sidebarHidden ? "Show Sidebar" : "Hide Sidebar");
  useEffect(() => {
    api.sidebarMenu(sidebarHidden).catch(() => {});
  }, [sidebarHidden]);
  // Hidden, it slides in over the chat when the pointer rests on its button.
  const sidebarPeek = usePeek(sidebarHidden);
  const sidebarAway = sidebarHidden && sidebarPeek.phase !== "in";
  // What needs you, Insights, Storage, the phones and Settings are the sidebar's rows, or the title bar's buttons once it is
  // right out of sight: never both. The bar keeps their room while the sidebar slides, so the title stands still.
  const slidOut = useSlidOut(sidebarHidden);
  const barPlaces = !sidebarHidden ? "gone" : slidOut && sidebarPeek.phase === "off" ? "here" : "covered";
  const fullScreen = useFullScreen();
  const slotRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // The button belongs to the peeked card: going from one to the other keeps it.
  const leavePeek = (to: EventTarget | null) => {
    if (to instanceof Node && (slotRef.current?.contains(to) || toggleRef.current?.contains(to))) return;
    sidebarPeek.close();
  };
  // Its menus are drawn at the end of the page and can reach past the card. One that closes under the pointer leaves it over the
  // chat with no word that it left, so while the sidebar peeks, a pointer that moves anywhere else puts it away too.
  const peeking = sidebarHidden && sidebarPeek.phase === "in";
  useEffect(() => {
    if (!peeking) return;
    const onMove = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest(SIDEBAR_FLOATS))) leavePeek(e.target);
    };
    document.addEventListener("pointermove", onMove);
    return () => document.removeEventListener("pointermove", onMove);
  }, [peeking]);
  // History: the past chats of every project, from the sidebar's History button or ⌘K (a project's, filtered to it, from
  // "Bring old chats here"). The projects are read when it opens, so it lists the ones the sidebar knows now.
  const [history, setHistory] = useState<{ folder: string | null; projects: HistoryProject[] } | null>(null);
  const openHistory = (folder: string | null = null) =>
    loadRecentFolders().then(
      (recent) => setHistory({ folder, projects: sidebarProjects({ recent, hidden: hiddenFolders, open: openByProject, order: projectOrder }).map((p) => ({ folder: p.folder, label: p.label })) }),
      () => setHistory({ folder, projects: [] }),
    );
  const toggleHistory = () => (history ? setHistory(null) : void openHistory());
  const canStart = !!state.folder && state.status !== "starting";
  useAction("session-history", toggleHistory, true);
  useAction("new-session", () => state.folder && startFresh(state.folder), canStart);
  const openChatIds = Object.values(chats.slots).flatMap((s) => (s.sessionId ? [s.sessionId] : []));
  const sidebarBase = {
    onRename: renameChat,
    onChat: switchTo,
    onCloseChats: closeChats,
    closeCheck: doing.closeCheck,
    closeWorker: doing.closeWorker,
    onHistory: toggleHistory,
    onNewChatIn: (folder: string) => startFresh(folder),
    onBringOld: (folder: string) => setBringing({ destination: folder, from: null }),
    onProjectNotes: (folder: string) => setEditingNotes(folder),
    ...(agentReady ? { onStartCoordinator: startCoordinator } : {}),
    onSetup: (folder: string) => setSettingUp(folder),
    onReveal: (folder: string) => void revealItemInDir(folder).catch(() => {}),
    onRemove: (folder: string) => setHiddenFolders([...hiddenFolders.filter((f) => f !== folder), folder]),
    onPrChecks: (folder: string) => setPrDialog(folder),
    onOpenFolder: openFolder,
    onNewChat: () => state.folder && startFresh(state.folder),
    onReviewPr: () => setPrPicker(true),
    ...(canThread ? { onNewThread: () => setNewThreadFor(active) } : {}),
  };
  // The inbox's Allow and Deny answer the request the row named, and only while it is still waiting (one answered in the
  // chat, or withdrawn, meanwhile is left alone; a later request is a new row).
  const answerFromInbox = (item: InboxItem, allow: boolean) => {
    const waiting = chats.slots[item.slot]?.items.some((it) => it.type === "permission" && it.id === item.requestId && it.decision === null);
    if (item.requestId && waiting) decideIn(item.slot, item.requestId, allow);
  };
  // The inbox's Go: the same place the sidebar's row for it goes to.
  const goToInbox = (item: InboxItem) => sidebarHandlers.onChat(item.slot);
  // What needs you, Insights, Storage, the account and Settings: rows of the sidebar, or the title bar's buttons while it is hidden.
  const inboxProps = { items: inbox, onGo: goToInbox, onDecide: answerFromInbox, onContinue: (it: InboxItem) => continueTurns(it.slot), paused: guards.pause, onResume: guards.resume, onDismissPause: guards.dismiss, web: webInbox };
  const insightsProps = { onOpen: () => setInsightsOpen(true), open: insightsOpen };
  const storageProps = { onOpen: () => setStorageOpen(true), suggested: suggestedCount(storage), open: storageOpen };
  const issueWords = (mcpIssues[active] ?? []).map((i) => `${i.name} ${i.problem}`);
  // Whose login the chat on screen is on: an account of Claude's, or the provider that signs in on its own.
  const accountInUse = activeProvider !== CLAUDE ? agentName(state.provider) : (accounts.find((a) => a.id === accountOf(active))?.name ?? "Default login");
  const sidebarHandlers = {
    ...sidebarBase,
    inbox: inboxProps,
    insights: insightsProps,
    storage: storageProps,
    account: { name: accountInUse, onOpen: () => setSettingsAt("accounts") },
    settings: { onOpen: () => setSettingsAt("general"), issues: issueWords },
    onPhones: () => setSettingsAt("remote"),
  };
  // Picking something in the peeked sidebar takes you there and puts it away. Folding a project, or choosing the one project
  // it lists, only changes the list, so it stays for the next click.
  const then = <A extends unknown[]>(run: (...args: A) => void) => (...args: A) => {
    run(...args);
    sidebarPeek.closeAfterPick();
  };
  const peekHandlers = {
    ...sidebarHandlers,
    onChat: then(sidebarHandlers.onChat),
    onHistory: then(sidebarHandlers.onHistory),
    onNewChatIn: then(sidebarHandlers.onNewChatIn),
    onBringOld: then(sidebarHandlers.onBringOld),
    onProjectNotes: then(sidebarHandlers.onProjectNotes),
    ...(sidebarHandlers.onStartCoordinator ? { onStartCoordinator: then(sidebarHandlers.onStartCoordinator) } : {}),
    onSetup: then(sidebarHandlers.onSetup),
    onOpenFolder: then(sidebarHandlers.onOpenFolder),
    onNewChat: then(sidebarHandlers.onNewChat),
    onReviewPr: then(sidebarHandlers.onReviewPr),
    onPrChecks: then(sidebarHandlers.onPrChecks),
    ...(sidebarHandlers.onNewThread ? { onNewThread: then(sidebarHandlers.onNewThread) } : {}),
    inbox: { ...inboxProps, onGo: then(goToInbox) },
    insights: { ...insightsProps, onOpen: then(insightsProps.onOpen) },
    storage: { ...storageProps, onOpen: then(storageProps.onOpen) },
    account: { ...sidebarHandlers.account, onOpen: then(sidebarHandlers.account.onOpen) },
    settings: { ...sidebarHandlers.settings, onOpen: then(sidebarHandlers.settings.onOpen) },
    onPhones: then(sidebarHandlers.onPhones),
  };
  const sidebarProps = {
    memory: sidebarMemoryRef.current,
    order: projectOrder,
    onOrder: setProjectOrder,
    width: sidebarWidth,
    onWidth: setSidebarWidth,
    open: openByProject,
    // A thread's worktree is no project of its own: the one on screen is its chat's, whose branch isn't the thread's.
    currentFolder: projectFolderOf(active),
    branch: projectFolderOf(active) === state.folder ? branch : null,
    canNew: canStart,
    loadRecent: loadRecentFolders,
    hidden: hiddenFolders,
    moved: relocateMenu.moved,
    onRelocate: (from: MovedFolder) => relocateMenu.onRelocate(from),
    onDismissMoved: relocateMenu.onDismiss,
    colors: projectColors,
    onColors: setProjectColors,
    single: singleProject,
    onSingle: setSingleProject,
    noted: notedFolders(notesBy),
    timeline: () => timelineEvents(chats, openByProject, inbox),
    phones: phonesOn,
  };

  const restartToUpdate = () => {
    setInstallStarted(true);
    setSettingsAt(null);
    // The chats are saved as they change: the next launch brings them back by itself.
    markRestoreAfterUpdate();
    api.restartToUpdate().catch((e) => {
      clearRestoreAfterUpdate();
      setInstallStarted(false);
      // The attempt used the download up: it has to be fetched again.
      setUpdate(null);
      dispatch({ type: "failed", text: errText(e) });
    });
  };
  const updateOffer = update && !updateLater ? { version: update.version, busy: Object.values(chats.slots).filter(isBusy).length, onRestart: restartToUpdate, onLater: () => setUpdateLater(true) } : undefined;
  // The chats open now, for an item's link in the Todos tab.
  // Claude's question or ask to use a tool, still unanswered, in the chat shown: it waits where the message box is (the first,
  // when there are several).
  const docked = state.items.find((it): it is Extract<ChatItem, { type: "permission" }> => it.type === "permission" && docksInPlaceOfBox(it)) ?? null;
  // The checklist sits on the threads line's row, when the chat has that line (it has threads and isn't one).
  const planInBar = !!threads && !threadParent;
  const todoChatList: Record<string, TodoChat> = Object.fromEntries(Object.entries(chats.slots).map(([slot, s]) => [slot, { title: chats.agents[slot]?.name ?? chatTitle(s, titles), working: isBusy(s) }]));
  // The message box of the chat on screen, and of a thread open beside it (`side`): the same box, each for its own chat.
  const composerFor = (slot: string) => {
    const side = slot !== active;
    const s = chats.slots[slot];
    const provider = providerIdOf(s.provider);
    const chosen = chatFlavourState(s);
    const lastTurn = [...s.items].reverse().find((it) => it.type === "turn");
    const input = (
    <Box
      key={`input-${slot}-${restoreEpoch}-${boxEpochs[slot] ?? 0}`}
      todos={side || planInBar ? [] : s.todos}
      above={
        <>
          {!side && <AboveBox />}
          {waitingTurns.includes(slot) && (
            <p className="heavy-waiting" role="status">
              Waiting for another build to finish
            </p>
          )}
        </>
      }
      status={s.status}
      waiting={s.status === "running" && hasPendingPrompt(s.items)}
      provider={s.provider}
      // A coordinator can change provider with its threads open (they stay on theirs), and a thread on its own.
      providers={!side && providers.multi && state.folder ? { options: providers.list.map((l) => ({ id: l.id, name: providerName(l.id), capabilities: l.capabilities })), chosen: activeProvider, onChoose: chooseProvider } : undefined}
      accounts={!side && accounts.length > 0 && activeProvider === CLAUDE && state.folder && !followsLead(chats, active) ? { list: accounts, chosen: accountBySlot[active] ?? "", onChoose: chooseAccount, started: state.items.length > 0, threads: threadAccounts.threadsOn(active).length, moving: threadsMoving(active) } : undefined}
      onSend={(text, draft, pictures) => {
        if (!pictures && addTodoFromBox(text)) return;
        // Starting something new instead: the chats from last time aren't offered any more.
        if (hero && !side) setOffer([]);
        sendIn(slot, text, draft, false, undefined, pictures);
      }}
      onStop={() => stopIn(slot, true)}
      holds={holdsMessages(slot)}
      onCancelStart={() => cancelStart(slot)}
      onRun={(command) => {
        if (hero && !side) setOffer([]);
        runShell(slot, command);
      }}
      permissions={s.folder ? permissionsOf(s) : undefined}
      workflow={s.folder ? workflowOf(s) : undefined}
      flavour={chosen.flavour}
      onPermissionsChange={(p) => changePermissions(p, slot)}
      onWorkflowChange={(w) => changeWorkflow(w, slot)}
      holdsAgents={holdsAgents(slot)}
      model={s.model}
      idlePlaceholder={side ? "Reply in thread" : onDeck ? "Ask about this deck…" : stepsView ? (flavour === "review" ? "Ask about this file…" : "Ask about this page or change it…") : stepsMode && hero ? explain && flavour === "build" ? "What do you want to learn, and what for?" : heroPlaceholder(agentName(state.provider))[flavour ?? "none"] : coordinator ? "Tell the coordinator what you need…" : undefined}
      sendAndNext={!side && stepsView && !onDeck ? (text, pictures) => sendIn(active, andNext(text), undefined, false, undefined, pictures) : undefined}
      hero={!side && hero}
      folder={s.folder}
      onOpenFolder={openFolder}
      sessions={{ load: loadSessions, exclude: openChatIds, onOpen: (id) => openSession(id) }}
      folders={{ load: loadRecentFolders, onPick: (path) => startFresh(path), relocate: relocateMenu }}
      models={{
        chosen: settingsFor(slot).model,
        onChoose: (next) => chooseModel(next, slot),
        // The defaults and versions seen are Claude's; another provider's chat lists its own models.
        defaultModel: provider === CLAUDE ? defaultModel : null,
        ids: provider === CLAUDE ? modelIds : undefined,
        // Another provider's, until its session lists them: the names its CLI takes (Claude's built-in list would be wrong for it).
        // An endpoint's is always its own list from Settings: its session, being Claude Code, reports Claude's, which it hasn't.
        options: isGateway(provider) ? modelOptionsFor(listingOf(provider)?.models ?? [], providerName(provider), true) : provider === CLAUDE || s.models.length > 0 ? s.models : modelOptionsFor(listingOf(provider)?.models ?? [], providerName(provider)),
      }}
      effort={{ chosen: settingsFor(slot).effort, onChoose: (next) => changeEffort(next, slot) }}
      preset={s.folder ? { presets, chosen: presetOf(slot).id, onChoose: (id) => switchPreset(findPreset(presets, id), slot), onEdit: () => openSettingsFrom(slot, "preset") } : undefined}
      usage={{ used: s.contextUsed, window: windowOf(s, windows), lastTurnMs: lastTurn?.type === "turn" ? lastTurn.durationMs : null, session: { cost: s.sessionCost, tokens: s.sessionTokens }, actions: s.folder && s.mode !== "steps" ? { onCompact: () => void api.conversationAction(slot, "compact").catch((e) => to(slot)({ type: "failed", text: errText(e) })), onClear: () => clearChat(slot), ...(holdsAgents(slot) ? {} : { onFresh: () => continueFresh(slot) }) } : undefined }}
      queue={{ items: s.queued, set: (items, pictures) => to(slot)({ type: "queue_set", items, pictures }), pictures: s.pictures, lastPicture: () => highestImage([...s.items.flatMap((it) => (it.type === "user" ? [it.text] : [])), ...s.queued]), clicks: s.clicks, resend: s.resend, heldUntil: queueWaitsFor(slot), sendClick: (text) => clickIn(slot, text) }}
      pendingSwitch={
        switches[slot] && switches[slot].phase === "waiting"
          ? { text: describeChange(switches[slot].change, presetLabel), when: switches[slot].when, onNow: () => queueSwitch(slot, {}, "now"), onCancel: () => putSwitch(slot, null) }
          : null
      }
      history={s.folder ? { entries: promptsBy[s.folder] ?? [], remember: (entry) => setPromptsBy({ ...promptsBy, [s.folder!]: withPrompt(promptsBy[s.folder!] ?? [], entry) }) } : undefined}
      commands={s.commands}
      skillIndex={skillIndexBy[slot] ?? NO_SKILLS}
      findFiles={s.folder ? (query) => api.findFiles(slot, query) : undefined}
      mcpIssues={mcpIssues[slot]}
      onOpenSettings={() => openSettingsFrom(slot, "mcp")}
      draft={{
        initial: drafts.current[slot] ?? "",
        save: (text) => {
          drafts.current[slot] = text;
          saveOpen();
        },
        images: draftImages.current[slot],
        saveImages: (images) => {
          draftImages.current[slot] = images;
        },
        note: lateNotes.current[slot],
        noteShown: () => delete lateNotes.current[slot],
        viewing: (open) => setViewingIn((now) => (open ? slot : now === slot ? null : now)),
        adding: (delta) => (addingBy.current[slot] = (addingBy.current[slot] ?? 0) + delta),
        add: (late) => {
          const box = boxes.current[slot];
          if (box) box(late);
          else addLateNow.current(slot, late);
        },
        listen: (take) => {
          boxes.current[slot] = take;
          return () => {
            if (boxes.current[slot] === take) delete boxes.current[slot];
          };
        },
      }}
      update={side ? undefined : updateOffer}
    />
    );
    return side ? input : <OverBox.Provider value={<ThreadsBar openSlot={paneShown} slot={active} view={threads} parent={threadParent} canStart={canThread} onOpen={openThread} newOpen={newThreadFor === active} onNewOpen={(open) => setNewThreadFor(open ? active : null)} onResolve={(slot, resolved) => dispatchChats({ type: "set_resolved", slot, resolved })} onRetryAccount={threadAccounts.retry} onShowPane={coordinator ? showThreads : undefined} inChat={!stepsView && !hero} onAnswer={openThread} todos={planInBar ? state.todos : undefined} />}>{input}</OverBox.Provider>;
  };
  const composer = composerFor(active);

  // The project's Run command in the title bar.
  const topRun = state.folder && !state.setup && state.status !== "starting" ? runCommandOf(setupBy, projectFolderOf(active)) : null;
  // A worker's setup, and the project's Run command, above the chat box.
  // The to-do this chat was started on, still open, once a turn has ended since the user last said "Not yet".
  const todoLink = todoChats[active];
  const todoOnScreen = todoLink && todoLink.folder === state.folder ? todoList.listing?.items.find((t) => t.id === todoLink.id && !t.done) : undefined;
  const askTodo = !!todoOnScreen && state.status === "idle" && state.items.length > 0 && state.items.length > todoLink.asked && state.items.some((i) => i.type === "assistant");
  const autoPausedHere = state.autoPaused && state.status === "idle";
  const chatExtras = (state.setup || state.run || askTodo || autoPausedHere) && (
    <div className="chat-extras">
      {autoPausedHere && <AutoPausedBar waiting={state.wakes.length} onContinue={() => continueTurns(active)} />}
      {state.setup && <SetupNotice key={active} card={state.setup} onAnswer={(answer) => doing.answerSetup(active, answer)} onClose={() => void closeFull(active)} />}
      {state.run && <RunPanel key={state.run.id} run={state.run} onStop={() => doing.stopRun(active)} onRestart={() => doing.run(active)} onClose={() => doing.closeRun(active)} />}
      {askTodo && todoOnScreen && (
        <TodoDoneBar
          todo={todoOnScreen}
          onDone={() => void todoList.edit({ op: "done", id: todoOnScreen.id, done: true }).catch((e) => dispatch({ type: "failed", text: errText(e) }))}
          onNotYet={() => setTodoChats((all) => ({ ...all, [active]: { ...todoLink, asked: state.items.length } }))}
        />
      )}
    </div>
  );
  const theirs = threadFiles && threadFiles.lead === active && threadFiles.slot === paneThread ? chats.slots[threadFiles.slot] : undefined;
  const panelThreadFiles = threadFiles && theirs?.folder
    ? {
        slot: threadFiles.slot,
        name: chats.agents[threadFiles.slot].name,
        folder: theirs.folder,
        refreshKey: theirs.claudeEdits,
        reveal: { path: threadFiles.path, line: threadFiles.line, key: threadFiles.key },
        onSaved: () => syncChanges(threadFiles.slot),
        onBack: () => {
          setThreadFiles(null);
          paneFocus.current = true;
          showThreads();
        },
      }
    : null;
  const tested = threadTests && threadTests.lead === active && threadTests.slot === paneThread ? chats.slots[threadTests.slot] : undefined;
  const panelThreadTests = threadTests && tested
    ? {
        slot: threadTests.slot,
        name: chats.agents[threadTests.slot].name,
        runs: tested.testRuns,
        reveal: { id: threadTests.id, key: threadTests.key },
        onOpenLocation: (location: string) => {
          if (!tested.folder) return;
          const { path, line } = parseLocation(location, tested.folder);
          setThreadFiles({ lead: active, slot: threadTests.slot, path, line, key: Date.now() });
        },
        onBack: () => {
          setThreadTests(null);
          paneFocus.current = true;
          showThreads();
        },
      }
    : null;
  const paneState = paneThread ? chats.slots[paneThread] : null;
  // What Settings acts on (see `settingsFrom`); undefined once the thread it was opened from is gone.
  const settingsSlot = settingsFrom ?? active;
  const settingsChat = settingsFrom ? chats.slots[settingsFrom] : state;
  const paneNode = goneThread ? (
    <GoneThreadPane
      key={goneThread}
      name={paneNames.current[goneThread] ?? "Thread"}
      onBack={() => {
        returnTo.current = goneThread;
        setPaneMotion("pop");
        setOpenThreadBy((all) => ({ ...all, [active]: null }));
      }}
    />
  ) : paneThread && paneState ? (
    <ThreadLinksProvider ids={threadIds} open={(slot) => openThread(slot)}>
    <ThreadPane
      key={paneThread}
      slot={paneThread}
      state={paneState}
      view={threads}
      name={chats.agents[paneThread].name}
      briefed={!chats.agents[paneThread].adopted}
      proposal={state.proposals.find((p) => p.worker === paneThread)}
      actions={paneActions}
      composer={composerFor(paneThread)}
      viewing={viewingIn === paneThread}
      extras={
        (paneState.banner || paneState.setup || paneState.run || (paneState.autoPaused && paneState.status === "idle")) && (
          <div className="chat-extras">
            {paneState.banner && <BannerView banner={paneState.banner} onRestart={() => (relaunch.current[paneThread] ? relaunch.current[paneThread]() : restart(paneThread, paneState.mode))} onDismiss={() => to(paneThread)({ type: "dismiss_banner" })} />}
            {paneState.autoPaused && paneState.status === "idle" && <AutoPausedBar waiting={paneState.wakes.length} onContinue={() => continueTurns(paneThread)} />}
            {paneState.setup && <SetupNotice card={paneState.setup} onAnswer={(answer) => doing.answerSetup(paneThread, answer)} onClose={() => void closeFull(paneThread)} />}
            {paneState.run && <RunPanel key={paneState.run.id} run={paneState.run} onStop={() => doing.stopRun(paneThread)} onRestart={() => doing.run(paneThread)} onClose={() => doing.closeRun(paneThread)} />}
          </div>
        )
      }
      pushed={paneMotion === "push"}
      onSettled={() => setPaneMotion(null)}
      onBack={() => {
        returnTo.current = paneThread;
        setPaneMotion("pop");
        setOpenThreadBy((all) => ({ ...all, [active]: null }));
      }}
      onOpenFull={() => switchTo(paneThread)}
      onResolve={(resolved) => dispatchChats({ type: "set_resolved", slot: paneThread, resolved })}
      onShown={setPaneShown}
      takeFocus={() => {
        const wanted = paneFocus.current;
        paneFocus.current = false;
        return wanted;
      }}
    />
    </ThreadLinksProvider>
  ) : undefined;
  // Back on the list: the keys go to where the thread was opened from, its line in the chat or its row.
  useLayoutEffect(() => {
    const slot = returnTo.current;
    if (!slot || paneThread || goneThread) return;
    returnTo.current = null;
    const line = () => document.querySelector<HTMLElement>(`[data-pane=main] .thread-line[data-thread="${slot}"]`);
    const row = () => document.querySelector<HTMLElement>(`.tp-row-open[data-thread="${slot}"]`);
    const back = (openedFrom.current[slot] === "line" ? (line() ?? row()) : (row() ?? line())) ?? document.querySelector<HTMLElement>("[data-pane=main] .composer textarea");
    back?.focus();
  }, [paneThread, goneThread]);
  // The Threads tab: always a coordinator's, and any chat's once one of its threads was opened beside it.
  const threadsHere = coordinator || (active in openThreadBy && (!!threads || !!goneThread) && !threadParent);
  /** Continue for a chat paused after its cap of automatic turns: the Mac counts again and says so, and its waiting notes go. */
  const continueTurns = (slot: string) => void api.continueAutoTurns(slot).catch((e) => to(slot)({ type: "failed", text: errText(e) }));
  // "Close agent" on a full-size card whose setup failed: nothing to lose closes at once, else the user is asked.
  const closeFull = (slot: string) =>
    doing.closeCheck(slot).then(
      (check) => (lostText(check) ? setClosingFull({ slot, check }) : doing.closeWorker(slot)),
      (e) => dispatch({ type: "failed", text: errText(e) }),
    );
  const closeFullAgent = (slot: string, agreed?: CloseAgreed) => {
    setClosingBusy(true);
    doing.closeWorker(slot, agreed).then(
      () => setClosingFull(null),
      (e) => {
        setClosingFull(null);
        dispatch({ type: "failed", text: errText(e) });
      },
    ).finally(() => setClosingBusy(false));
  };

  if (state.status === "locating") return <div className="center muted">Looking for the claude CLI…</div>;
  if (state.status === "setup" && !agentReady && providerList !== null) return <SetupScreen error={state.setupError} onCheck={(path) => { locate(path); api.listProviders().then(setProviderList, () => {}); }} />;

  return (
    <ProvidersContext.Provider value={providers}><ProjectSetupContext.Provider value={setupBy}><SlotContext.Provider value={active}><ModeGuideContext.Provider value={setGuideAt}><SessionActionsContext.Provider value={sessionActions}><ChatStoreContext.Provider value={chatStore}><NodeActionsContext.Provider value={nodeActions}>
      <div className={`app${fullScreen ? " fullscreen" : ""}${sidebarHidden ? " sidebar-away" : ""}`}>
        <SidebarToggle
          ref={toggleRef}
          state={!sidebarHidden ? "shown" : sidebarPeek.phase === "in" ? "peek" : "hidden"}
          needs={needsYou(openByProject)}
          onToggle={() => setSidebarHidden(!sidebarHidden)}
          onPointerOver={sidebarPeek.hover}
          onPointerLeave={(e) => {
            sidebarPeek.unhover();
            if (sidebarPeek.phase === "in") leavePeek(e.relatedTarget);
          }}
        />
        {/* One sidebar, beside the chat, over it for now, or away past the window's edge. It is never taken down and built again,
            so what slides in is the finished card. Away it can't be reached, by pointer, keyboard or screen reader. */}
        <div
          className={`sidebar-slot${sidebarHidden ? " away" : ""}${sidebarPeek.phase === "in" ? " peek" : ""}${sidebarHidden && sidebarPeek.phase === "off" ? " gone" : ""}`}
          ref={slotRef}
          inert={(sidebarHidden && sidebarPeek.phase === "off") || undefined}
          aria-hidden={sidebarAway || undefined}
          style={{ "--sidebar-w": `${sidebarWidth}px` } as CSSProperties}
          onPointerEnter={sidebarHidden ? sidebarPeek.enter : undefined}
          onPointerLeave={sidebarHidden ? (e) => leavePeek(e.relatedTarget) : undefined}
        >
          <Sidebar {...(sidebarHidden ? peekHandlers : sidebarHandlers)} {...sidebarProps} mode={sidebarHidden ? "peek" : "pinned"} away={sidebarAway} />
        </div>
        <div className="app-column">
        <TopBar
          folder={titleFolder}
          status={state.status}
          changeCount={state.changedFiles.length}
          reviewCollapsed={reviewCollapsed}
          onOpenFolder={openFolder}
          onToggleReview={state.folder ? () => setReviewCollapsed(!reviewCollapsed) : undefined}
          places={barPlaces}
          onOpenSettings={() => setSettingsAt("general")}
          storage={storageProps}
          insights={insightsProps}
          mcpIssues={issueWords}
          onBringOld={bringHere}
          branch={branch}
          activity={activityStatus(state, finishedAt[active] ?? null)}
          lead={coordinator ? { title: "Coordinator", threads: threads && threads.counts.total > 0 ? (threads.counts.total === 1 ? "1 thread" : `${threads.counts.total} threads`) : null } : undefined}
          issues={{ failed }}
          background={state.backgroundTasks}
          onStopTask={(id) => api.stopTask(active, id)}
          onClearFailures={() => setClearedFailures({ ...clearedFailures, [active]: failedKey })}
          onShowFailure={showFailure}
          usage={{ rows: () => usageRows(chats, titles), onOpen: switchTo, provider: activeProvider, account: accountOf(active) ?? "", switchToCodex: activeProvider === CLAUDE && isAvailable("codex") && state.status === "idle" && !isBusy(state) && !holdsAgents(active) && !chats.agents[active] && state.backgroundTasks.length === 0 ? () => chooseProvider("codex") : undefined }}
          back={goBack && { run: goBack, label: "Back to the previous chat" }}
          inbox={inboxProps}
          run={topRun ? { command: topRun, running: state.run?.status === "running", onRun: () => doing.run(active) } : undefined}
          phones={phonesOn.length ? { names: phonesOn, onOpen: () => setSettingsAt("remote") } : undefined}
        />
        <Hud event={hud} onOpenChat={switchTo} />
        <div className="app-body">
        <div className="app-main">
        {guards.pause && <PlanPaused pause={guards.pause} onResume={guards.resume} onDismiss={guards.dismiss} />}
        {state.banner && <BannerView banner={state.banner} onRestart={() => (relaunch.current[active] ? relaunch.current[active]() : restart(active, state.mode))} onDismiss={() => dispatch({ type: "dismiss_banner" })} />}
        <SplitPane
          ratio={splitRatio}
          collapsed={reviewCollapsed || !state.folder}
          wide={wide}
          scope={state.folder ?? ""}
          onRatio={setSplitRatio}
          left={
            (
            <section className="chat-pane" data-pane="main">
              {state.folder && state.notesApplied && <NotesApplied text={state.notesApplied} />}
              {!state.folder ? (
                // Until a folder is open: open one, or pick a recent project. No box, no side panel.
                openingLast ? (
                  <div className="center muted">Opening {basename(lastFolder!)}…</div>
                ) : (
                  <Welcome claudePath={state.claudePath ?? ""} loadRecent={loadRecentFolders} skip={[...hiddenFolders, ...relocateMenu.moved.map((m) => m.old)]} onOpenFolder={openFolder} onPick={(path) => startFresh(path)}>
                    {offeredTop.length > 0 && agentReady && !restoringAfterUpdate && <RestoreCard chats={offeredTop} folder={state.folder} onRestoreAll={restoreAll} onRestore={restoreOne} onDismiss={() => setOffer([])} />}
                  </Welcome>
                )
              ) : hero ? (
                <div className="hero-wrap">
                  <div className="hero-stack">
                    {offeredTop.length > 0 && agentReady && !restoringAfterUpdate && (
                      <RestoreCard chats={offeredTop} folder={state.folder} onRestoreAll={restoreAll} onRestore={restoreOne} onDismiss={() => setOffer([])} />
                    )}
                    {chatExtras}
                    {state.folder && <h1 className="hero-title">What are we working on?</h1>}
                    {composer}
                    {state.folder && <StartScreen picked={stepsMode ? state.flavourPick : null} explain={explain} onExplain={(on) => state.flavourPick && pickFlavour(state.flavourPick, on)} onFlavour={pickFlavour} onReview={() => setPrPicker(true)} />}
                  </div>
                </div>
              ) : (
                <>
                  {/* Keyed by chat: a crash in one chat's stream doesn't stay on screen when another chat is shown. */}
                  <ThreadLinksProvider ids={threadIds} open={(slot) => openThread(slot, "line")}>
                  <ErrorBoundary key={active} name="chat">
                    <DockedPrompt.Provider value={docked?.id ?? null}>
                    <ArchitecturePane.Provider value={state.folder ? openArchitecture : null}>
                    <FileLinksProvider key={active} slot={active} folder={state.folder} epoch={state.seq} onOpen={openLink} changed={reviewChanged}>
                      {stepsView ? (
                        <ReviewDiffsProvider value={reviewDiffs}>
                        <Steps key={`steps-${active}`} state={state} {...streamHandlers} onNext={(message) => sendIn(active, message ?? "Next")} onSend={(text, switchTo) => sendIn(active, text, undefined, false, switchTo ? { flavour: switchTo, explain: false } : undefined)} flavour={flavour} explain={explain} onPickFlavour={pickFlavourNow} onPage={setPageRange} onShown={(page) => setShownPage({ slot: active, page })} onReviewFile={(paths) => setReviewFiles((now) => (now.join("\n") === paths.join("\n") ? now : paths))} jump={pageJump?.slot === active ? pageJump : null} handoff={handoff} onFindings={(findings) => setPageFindings({ slot: active, findings })} reviewNotes={{ items: diffComments[active] ?? [], remove: (ids) => updateComments((all) => all.filter((c) => !ids.includes(c.id))) }} />
                        </ReviewDiffsProvider>
                      ) : (
                        <Chat
                          key={`chat-${active}`}
                          front
                          outOfSight={wide || viewingIn === active}
                          state={state}
                          {...streamHandlers}
                          resend={resendHandlers}
                          restore={restoreEvents}
                          stopFor={stopFor}
                          loadEarlier={() => loadEarlier(active)}
                          onSendDeck={(text) => sendIn(active, text)}
                          // A thread opens on its story: what it is for and how far it has got, with the raw work below.
                          top={threadParent ? <ThreadHeader slot={active} parent={threadParent} onOpenParent={switchTo} proposal={threadProposal} refreshKey={storyKey} /> : undefined}
                          foldRaw={!!threadParent}
                          merges={visibleProposals(chats.slots[threadParent?.slot ?? active]?.proposals ?? [], threadParent ? active : null)}
                        />
                      )}
                    </FileLinksProvider>
                    </ArchitecturePane.Provider>
                    </DockedPrompt.Provider>
                  </ErrorBoundary>
                  {recap && <RecapLine text={recap} />}
                  {chatExtras}
                  {docked && viewingIn !== active ? (
                    // Claude's question or approval waits where the message box is, as the Claude app asks: the box comes back
                    // once it is answered.
                    <div className="composer question-dock-wrap">
                      <Docked key={docked.id} docked item={docked} onDecide={decide} />
                    </div>
                  ) : (
                    composer
                  )}
                  </ThreadLinksProvider>
                </>
              )}
            </section>
            )
          }
          right={
            <>
            <div className="review-slot">
            <ErrorBoundary name="review pane">
              <ReviewPanel
                onReveal={() => reviewCollapsed && setReviewCollapsed(false)}
                chat={{ slot: active, session: state.sessionId }}
                architecture={archMap ? { map: archMap, current: shownCovers, pageNames: archPageNames, onOpenPage: openPageIn(active), openKey: archOpenKey, box: archBox, onUpdate: state.status === "idle" ? () => clickIn(active, UPDATE_MAP) : undefined } : undefined}
                summary={stepsSummary ? { slot: active, data: stepsSummary, changed: state.changedFiles, running: state.status === "running", onOpenPage: openPageIn(active), doc: { pages: stepPages ?? [], title: chatTitle(state, titles), folder: state.folder } } : undefined}
                folder={state.folder}
                ready={state.status !== "starting"}
                files={paneFiles}
                pageFocus={grouped ? { pageCount: pageFiles.length, total: shownFiles.length, all: allFiles, onToggle: () => setAllFiles((all) => !all) } : undefined}
                chatBusy={state.status === "running"}
                pulls={{ onAct: pullAct, names: ticketNames }}
                prChecks={state.folder ? { view: prChecks.views[activeWork!], busy: isBusy(state), onSend: () => prChecks.sendFailure(activeWork!, active), onStop: () => prChecks.stop(activeWork!) } : undefined}
                onShip={state.folder ? () => setShipping(active) : undefined}
                changesKey={peek?.key ?? (changesAsked || undefined)}
                scope={scope}
                onScope={setChangeScope}
                worktree={shownWorktree ? { path: shownWorktree.path, name: shownWorktree.name, branch: shownWorktree.branch, main: shownWorktree.main, onToggle: () => chooseWorktreeView(!shownWorktree.main) } : undefined}
                worktrees={worktrees.length > 0 ? { list: worktrees, current: shownWorktree && !shownWorktree.main ? shownWorktree.path : null, pinned: shownWorktree?.pinned ?? false, onPick: pickWorktree } : undefined}
                scopeCounts={{ turn: turnFiles.length, session: state.changedFiles.length, git: gitFiles?.error ? null : (gitFiles?.files.length ?? null), pr: shownPr?.error ? null : (shownPr?.files.length ?? null), branch: shownBranch?.error ? null : (shownBranch?.files.length ?? null), commit: shownCommit?.error ? null : (shownCommit?.files.length ?? null) }}
                gitError={scope === "git" ? (gitFiles?.error ?? null) : scope === "pr" ? (shownPr?.error ?? null) : scope === "branch" ? (shownBranch?.error ?? null) : scope === "commit" ? (shownHistory?.error ?? shownCommit?.error ?? null) : null}
                pr={reviewPr}
                branch={reviewBranch ? (shownBranch?.review ?? null) : undefined}
                history={state.folder ? { commits: shownHistory ? shownHistory.commits : null, selected: commitSha, onSelect: (sha) => setPickedCommit({ slot: active, sha }) } : undefined}
                stepRange={stepsView ? pageRange : undefined}
                testRuns={state.testRuns}
                searchKey={searchKey}
                openRequest={openRequest}
                threadFiles={panelThreadFiles}
                threadTests={panelThreadTests}
                focusRun={focusRun}
                selected={state.selectedFile}
                follow={state.follow}
                refreshKey={state.editCount}
                lastEdit={{ slot: active, path: state.lastEdited, count: state.claudeEdits }}
                todos={{ chats: todoChatList, onStart: agentReady && state.folder ? (todo) => startTodo(state.folder!, todo) : undefined, onOpenChat: switchTo, openKey: todosOpenKey || undefined, onShown: onTodosShown }}
                onSaved={() => syncChanges(active)}
                onSummarizeRequest={state.status === "idle" || state.status === "running" ? (item) => clickOrHold(summarizeRequest(item)) : undefined}
                // An artifact's Refresh data: asks Claude, when it is free.
                onRefreshArtifact={state.status === "idle" ? (name) => clickIn(active, refreshArtifact(name)) : undefined}
                comments={
                  state.folder
                    ? {
                        items: diffComments[active] ?? [],
                        update: updateComments,
                        // One message for all of them.
                        send: sendComments,
                        // A Review keeps them for its summary, and each can go to Claude at once to be fixed.
                        review: reviewSteps ? { fixNow: sendComments && ((c) => sendComments(fixNowMessage(c, state.folder))) } : undefined,
                      }
                    : undefined
                }
                findings={reviewSteps && pageFindings?.slot === active ? pageFindings.findings : null}
                coordinator={
                  threadsHere
                    ? { lead: active, view: threads, unread, popped: paneMotion === "pop", onSettled: () => setPaneMotion(null), suggestions: state.suggestions ?? [], onOpen: (slot) => openThread(slot, "row"), onResolve: (slot, resolved) => dispatchChats({ type: "set_resolved", slot, resolved }), onRetryAccount: threadAccounts.retry, onAnswer: (slot) => openThread(slot, "row"), openKey: threadsKey || undefined, thread: paneNode, lite: !coordinator }
                    : undefined
                }
                wide={{ on: wide, toggle: () => setPaneWide((on) => !on) }}
                revert={{
                  slot: active,
                  blocked: state.status === "running" ? "Wait for Claude to finish before reverting." : null,
                  latestTurn: latestTurnOf(state.items),
                  undo: state.revertUndo,
                  onUndo: () => undoRevert(active),
                  onReverted: (req, outcomes) => revertDone(active, req, outcomes),
                }}
                onSelect={selectFile}
                onFollow={() => dispatch({ type: "follow_latest" })}
              />
            </ErrorBoundary>
            </div>
            </>
          }
        />
        </div>
        </div>
        </div>
        <SettingsView
          open={settingsAt}
          provider={settingsChat?.provider ?? state.provider}
          providers={providers.list
            .filter((p) => p.id !== CLAUDE)
            .map((p) => ({
              id: p.id,
              agent: providerName(p.id),
              options: modelOptionsFor(p.models, providerName(p.id), isGateway(p.id)),
              chosen: prefsOf(p.id).model,
              onChoose: (model: string | null) => setProviderPrefs({ ...providerPrefs, [p.id]: { ...prefsOf(p.id), model } }),
              effort: p.capabilities.supports_effort
                ? {
                    chosen: prefsOf(p.id).effort,
                    levels: [...EFFORT_LEVELS],
                    onChoose: (effort: string | null) => setProviderPrefs({ ...providerPrefs, [p.id]: { ...prefsOf(p.id), effort } }),
                  }
                : undefined,
            }))}
          onClose={() => setSettingsAt(null)}
          slot={settingsChat?.folder ? settingsSlot : null}
          live={settingsChat?.status === "idle" || settingsChat?.status === "running"}
          mcpTools={settingsChat?.mcpTools ?? []}
          mcpIssues={(mcpIssues[settingsSlot] ?? []).map((i) => `${i.name} ${i.problem}`)}
          commands={settingsChat?.commands ?? []}
          onCommands={(commands) => to(settingsSlot)({ type: "ui_event", event: { kind: "commands", commands } })}
          onRestartChat={() => settingsChat && restart(settingsSlot, settingsChat.mode)}
          prChecks={{ folders: prFolders, saved: prSettings, onChange: (folder, setting) => setPrSettings({ ...prSettings, [folder]: setting }) }}
          linear={{
            folders: prFolders,
            teams: linearTeams,
            onTeams: (t) => {
              setLinearTeams(t);
              saveTeams(t);
            },
            work: linear.work,
            onWork: linear.set,
          }}
          hooks={{
            folders: prFolders,
            table: chatHooks,
            onChange: (t) => {
              setHooksAll({ pre: t.pre, post: t.post });
              setHooksBy(t.projects);
            },
          }}
          endpoints={{
            onSaved: () =>
              void api.listProviders().then(
                (list) => {
                  setProviderList(list);
                  const now = latestChats.current;
                  for (const [slot, chat] of Object.entries(now.slots)) {
                    const readOnly = !!(now.agents[slot]?.readOnly || now.agents[slot]?.isolation === "shared");
                    const updated = refreshedGatewayProvider(chat.provider, list, readOnly);
                    if (updated) to(slot)({ type: "provider_set", provider: updated });
                  }
                },
                () => {},
              ),
          }}
          accounts={{
            claudePath: state.claudePath ?? null,
            onChanged: (list, removed) => {
              setAccounts(list);
              // A project whose new chats started on the removed account goes back to the default login.
              if (removed) setAccountByFolder(Object.fromEntries(Object.entries(accountByFolder).filter(([, id]) => id !== removed)));
            },
          }}
          general={{ keepAwake, onKeepAwake: setKeepAwake, heavyTurns, onHeavyTurns: changeHeavyTurns, heavyTurnsError, notify: notifyPrefs, onNotify: setNotifyPrefs, theme, onTheme: setTheme, palette: colors, onPalette: setColors, darkShade, onDarkShade: setDarkShade, textSize, onTextSize: setTextSize, sortByActivity, onSortByActivity: setSortByActivity }}
          routines={{
            ...routines,
            loadProjects: () => api.recentFolders().then((recent) => sidebarProjects({ recent, hidden: hiddenFolders, open: openByProject, order: projectOrder }).map((p) => ({ folder: p.folder, label: p.label }))),
            keepAwake,
            onKeepAwake: setKeepAwake,
            onOpenChat: (sessionId, folder) => {
              setSettingsAt(null);
              openSession(sessionId, folder);
            },
          }}
          updates={{
            version: updates.version,
            state: updates.state,
            onCheck: updates.check,
            ready: updateOffer ?? null,
            whatsNew: versionsWithNotes(localStorage, [updates.version, update?.version]),
            onWhatsNew: showWhatsNew,
          }}
          preset={{
            saved: presets.slice(1),
            onSave: (next) => {
              setSavedPresets(next);
              // The chat this was opened for runs its preset as edited (when it's not in the middle of a turn). One that is gone
              // by now gets nothing: never the chat on screen in its place.
              const mine = next.find((h) => h.id === presetOf(settingsSlot).id);
              if (mine && settingsChat?.folder && settingsChat.status === "idle" && JSON.stringify(settingsFor(settingsSlot, mine)) !== JSON.stringify(settingsFor(settingsSlot))) switchPreset(mine, settingsSlot);
            },
            folder: state.folder,
            folderDefault: state.folder ? (presetByFolder[state.folder] ?? DEFAULT_HARNESS) : DEFAULT_HARNESS,
            onFolderDefault: (id) => state.folder && setPresetByFolder({ ...presetByFolder, [state.folder]: id }),
            fallbackModel: defaultModel,
          }}
        />
        <InsightsPanel open={insightsOpen} onClose={() => setInsightsOpen(false)} />
        <StoragePanel open={storageOpen} onClose={() => setStorageOpen(false)} view={storage} onAsk={askStorage} asked={askedStorage} />
        {installing && <UpdatingOverlay state={updates.state} version={update?.version ?? null} />}
        {palette && <CommandPalette entries={palette} onClose={() => setPalette(null)} />}
        {prDialog && (
          <PrChecksDialog
            key={prDialog}
            label={basename(prDialog)}
            setting={prSettingFor(prSettings, prDialog)}
            onSave={(setting) => setPrSettings({ ...prSettings, [prDialog]: setting })}
            onClose={() => setPrDialog(null)}
          />
        )}
        {shipping && shipped?.folder && (
          <ShipDialog key={shipping} folder={shipped.folder} title={chats.agents[shipping]?.name ?? chatTitle(shipped, titles)} files={shipped.changedFiles} running={shipped.status === "running"} onSend={(text) => clickIn(shipping, text)} onClose={() => setShipping(null)} />
        )}
        {shortcutsOpen && <ShortcutSheet available={availableActions().map((a) => a.id)} onClose={() => setShortcutsOpen(false)} />}
        {whatsNew && <WhatsNew version={whatsNew.version} notes={whatsNew.notes} onClose={() => setWhatsNew(null)} />}
        {editingNotes && (
          <ProjectNotesDialog
            project={basename(editingNotes)}
            notes={notesOf(notesBy, editingNotes)}
            onSave={(text) => setNotesBy(withNotes(notesBy, editingNotes, text))}
            onClose={() => setEditingNotes(null)}
          />
        )}
        {settingUp && <ProjectSetupDialog folder={settingUp} saved={setupBy[settingUp]} onSave={(setup: ProjectSetup) => setSetupBy({ ...setupBy, [settingUp]: setup })} onClose={() => setSettingUp(null)} />}
        {askSwitch && chats.slots[askSwitch.slot] && (
          <div className="app-modal">
            <ConfirmDialog
              title={nameOnScreen(askSwitch.slot) ? `Change the settings of ${nameOnScreen(askSwitch.slot)} now?` : "Change this chat's settings now?"}
              confirmLabel="Apply now"
              busyLabel="Applying…"
              busy={false}
              alternative={{ label: "When it finishes", onClick: () => (queueSwitch(askSwitch.slot, askSwitch.change, "finished"), setAskSwitch(null)) }}
              onConfirm={() => (queueSwitch(askSwitch.slot, askSwitch.change, "now"), setAskSwitch(null))}
              onCancel={() => setAskSwitch(null)}
            >
              <p>
                {agentName(chats.slots[askSwitch.slot].provider)} is working. <strong>Apply now</strong> stops its turn, switches to {describeChange(askSwitch.change, presetLabel)}, and tells it to carry on where it left off.{" "}
                <strong>When it finishes</strong> switches once its turn is done, with nothing stopped.
                {chats.slots[askSwitch.slot].backgroundTasks.length > 0 && " Switching restarts it, which also stops its background tasks."}
              </p>
            </ConfirmDialog>
          </div>
        )}
        {closingFull && (
          <div className="app-modal">
            <ConfirmDialog title="Close this agent?" confirmLabel="Discard work and close" busyLabel="Closing…" busy={closingBusy} onConfirm={() => closeFullAgent(closingFull.slot, { uncommitted: closingFull.check.uncommitted, unmerged_commits: closingFull.check.unmerged_commits })} onCancel={() => setClosingFull(null)}>
              <p>
                It has <strong>{lostText(closingFull.check)}</strong>.{" "}
                {closingFull.check.gone ? "Its worktree is already gone. Closing it stops it and deletes" : "Closing it stops it and deletes its worktree"}
                {closingFull.check.branch ? <>{closingFull.check.gone ? " its" : " and"} branch <code>{closingFull.check.branch}</code></> : null}, so that work is gone for good.
              </p>
            </ConfirmDialog>
          </div>
        )}
        {bringing && (
          <BringOldSessionsDialog
            destination={bringing.destination}
            from={bringing.from}
            pickFolder={() => open({ directory: true, multiple: false }).then((picked) => (typeof picked === "string" ? picked : null))}
            onClose={() => setBringing(null)}
            onRelocated={relocated}
            onOpenHistory={bringing.destination ? () => { const folder = bringing.destination!; setBringing(null); void openHistory(folder); } : undefined}
          />
        )}
        {history && (
          <HistoryPopover
            projects={history.projects}
            initial={history.folder}
            exclude={openChatIds}
            load={listPast}
            search={searchPast}
            loadOld={(folder) => api.oldLocations(folder)}
            actionsFor={actionsFor}
            onBring={(folder) => { setHistory(null); setBringing({ destination: folder, from: null }); }}
            onNewChat={(folder) => { setHistory(null); startFresh(folder); }}
            onOpen={(id, folder) => { setHistory(null); openSession(id, folder); }}
            onClose={() => setHistory(null)}
          />
        )}
        {prPicker && state.folder && <ReviewPrDialog folder={state.folder} onPick={startReviewOf} onClose={() => setPrPicker(false)} />}
        <ModeGuide
          open={guideAt}
          permissions={permissionsOf(state)}
          workflow={workflowOf(state)}
          auto={caps.supports_auto_mode}
          codex={state.provider?.id === "codex"}
          flavour={flavour}
          explain={explain}
          onUse={state.folder && !isBusy(state) ? (key) => {
            setGuideAt(null);
            if (key === "ask" || key === "auto") changePermissions(key);
            else if (key === "chat" || key === "steps") changeWorkflow(key);
            else if (key === "explain") pickFlavour(canExplain(flavour) ? flavour : "build", true);
            else pickFlavour(key);
          } : undefined}
          onClose={() => setGuideAt(null)}
        />
      </div>
    </NodeActionsContext.Provider></ChatStoreContext.Provider></SessionActionsContext.Provider></ModeGuideContext.Provider></SlotContext.Provider></ProjectSetupContext.Provider></ProvidersContext.Provider>
  );
}
