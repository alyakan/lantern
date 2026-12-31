import { PlanMeter } from "./PlanMeter";
import type { UsageRow } from "../lib/usage";
import { useEffect, useRef, useState } from "react";
import type { BackgroundTask, Status } from "../store";
import { elapsed } from "../lib/time";
import { basename } from "../lib/diff";
import { useAction } from "../lib/actions";
import { FolderMenu } from "./FolderPill";
import { Inbox, type InboxProps } from "./Inbox";
import { useMenuKeys } from "./useMenuKeys";
import { useMenuInside } from "../lib/useMenuInside";
import { useTitleFit } from "../lib/useStepFit";
import type { ActivityStatus } from "../lib/status";
import { BackIcon, BranchIcon, ChartIcon, DiskIcon, FailIcon, FolderIcon, GearIcon, PaneIcon, PlayIcon } from "./icons";

interface Props {
  folder: string | null;
  status: Status;
  changeCount: number;
  reviewCollapsed: boolean;
  onOpenFolder: () => void;
  /** Shows and hides the side panel; none until a folder is open (there is no panel before then). */
  onToggleReview?: () => void;
  /**
   * The places the sidebar has as rows too (What needs you, Insights, Storage, the phones, Settings). "here": they are the
   * bar's; "covered": the sidebar is over the chat with them, so the bar keeps only their room; "gone": it is there for good.
   */
  places?: "here" | "covered" | "gone";
  /** Opens Settings (MCP servers, skills). */
  onOpenSettings?: () => void;
  /** Opens the Storage panel (the disk scan); `suggested` is how many deletions Claude has marked there, shown as a dot. */
  storage?: { onOpen: () => void; suggested: number; open?: boolean };
  /** Opens the Insights panel (usage, savings, what got done, habits). */
  insights?: { onOpen: () => void; open?: boolean };
  /** MCP servers that are down or need a login ("sentry needs you to log in"): the Settings button wears a warning dot. */
  mcpIssues?: string[];
  branch?: string | null;
  /** What the activity viewer says on its right. */
  activity?: ActivityStatus;
  /** On a project's coordinator: its name before the folder ("Coordinator  lantern · main"), and how many threads it has. */
  lead?: { title: string; threads: string | null };
  /** A count beside the status, like Xcode's errors: failed steps in the latest turn. */
  issues?: { failed: number };
  /** What this chat's claude still runs in the background (commands, agents); a count beside the status lists them. */
  background?: BackgroundTask[];
  /** Stops one of them; it leaves the list when claude says it's gone. */
  onStopTask?: (id: string) => Promise<void>;
  onShowFailure?: () => void;
  /** Hides the failure count until something else fails. */
  onClearFailures?: () => void;
  /** The folder menu's "Bring old chats here…" (the projects, their recents and moved notices are in the sidebar). */
  onBringOld?: () => void;
  /** Orchestras: a main agent and the workers it runs. `exists`: there is one, so the canvas can be shown. */
  /** What the plan ring's menu lists: every open chat and team with what it has used (computed when it opens), and opening one. */
  usage?: { rows: () => UsageRow[]; onOpen: (slot: string) => void; switchToCodex?: () => void; account?: string; provider?: string };
  /** What waits on you in every project and team (see Inbox): a button at the right with a popover. */
  inbox?: InboxProps;
  /** The project's Run command (saved in its setup): a Run button beside the folder. Disabled while a run goes. */
  run?: { command: string; running: boolean; onRun: () => void };
  /** Back (⌘[): to the chat shown before this one, or to the Desk it was opened from. An arrow at the left; left out when there is nowhere to go back to. */
  back?: { run: () => void; label: string };
  /** Paired phones connected now (Remote control): a chip naming them, which opens Remote control's settings. */
  phones?: { names: string[]; onOpen: () => void };
}

/** "Aly's iPhone is connected", "2 phones are connected". */
export const phonesLabel = (names: string[]) => (names.length === 1 ? `${names[0]} is connected` : `${names.length} phones are connected`);

/** How long a stopped task may stay listed before its Stop comes back. */
const STOP_AGAIN_MS = 8000;

/** "local_bash" → "Command", "local_agent" → "Agent". */
function taskKind(type: string): string {
  if (/bash|shell|command/i.test(type)) return "Command";
  if (/agent/i.test(type)) return "Agent";
  if (/monitor|watch/i.test(type)) return "Monitor";
  return "Task";
}

// No native title bar: the traffic lights sit in the left gutter and the bar drags the window. In the centre, like
// Xcode's activity viewer: the folder and branch (it opens the folder menu, like Xcode's scheme), then what Claude is
// doing, as plain words on the paper. The projects, new chats and
// teams, and past chats are in the sidebar.
export function TopBar({ folder, status, changeCount, reviewCollapsed, onOpenFolder, onToggleReview, onOpenSettings, storage, insights, mcpIssues = [], branch = null, activity, issues, background = [], onStopTask, onShowFailure, onClearFailures, onBringOld, usage, inbox, run, phones, back, lead, places = "here" }: Props) {
  // A working chat keeps running in the background when you switch away, so only a starting one blocks switching.
  const busy = status === "starting";
  const toggleLabel = reviewCollapsed ? "Show side panel" : "Hide side panel";
  // At most one of the title bar's menus is open.
  const [menu, setMenu] = useState<"folders" | "background" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const close = () => setMenu(null);
  // A menu lines up with the button it opens from.
  const [left, setLeft] = useState(0);
  const openAt = (button: HTMLElement | null, which: "folders" | "background") => {
    setLeft((button?.getBoundingClientRect().left ?? 0) - (root.current?.getBoundingClientRect().left ?? 0));
    setMenu(which);
  };
  // The button that opened the menu: closing it (Escape, a pick) puts focus back there, not on the page.
  const opener = useRef<HTMLButtonElement | null>(null);
  const title = useRef<HTMLDivElement>(null);
  useTitleFit(title);
  const folderButton = useRef<HTMLButtonElement>(null);
  // The folder menu's arrow keys; the first button with a menu in the title is the folder one.
  const folderKeys = useMenuKeys(menu === "folders", root);
  useEffect(() => {
    const active = document.activeElement;
    if (!menu && (!active || active === document.body)) opener.current?.focus();
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const tasks = useMenuInside(menu === "background", [background.length]);
  useEffect(() => {
    if (busy) close();
  }, [busy]);
  useEffect(() => {
    if (menu === "background" && background.length === 0) close();
  }, [background.length]);
  // Tasks asked to stop, and why one couldn't be. A task stays "Stopping…" until claude drops it; if it's still listed
  // after a while, Stop comes back so it can be asked again.
  const [stopping, setStopping] = useState<Set<string>>(new Set());
  const [stopError, setStopError] = useState<string | null>(null);
  const stopTask = (id: string) => {
    if (!onStopTask) return;
    const settle = () =>
      setStopping((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    setStopError(null);
    setStopping((s) => new Set(s).add(id));
    onStopTask(id).then(() => setTimeout(settle, STOP_AGAIN_MS), (e) => {
      setStopError(`Couldn't stop it: ${String(e)}`);
      settle();
    });
  };
  // The list's "running for" times, kept current while it's open.
  const [, tick] = useState(0);
  useEffect(() => {
    if (menu !== "background") return;
    const id = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, [menu]);

  useAction(
    "open-folder",
    () => {
      close();
      onOpenFolder();
    },
    !busy,
  );

  // With a folder open its menu has Open folder… and Bring old chats here…; with none, the button opens the dialog.
  const toggleFolders = () => {
    if (!folder) return onOpenFolder();
    if (menu === "folders") return close();
    opener.current = folderButton.current;
    openAt(folderButton.current, "folders");
  };

  return (
    <header className="topbar" data-tauri-drag-region>
      {/* While the sidebar is away, the bar's left end is the traffic lights' and the sidebar button's (styles.css). */}
      <div className="topbar-side" data-tauri-drag-region>
        {back && (
          <div className="toolbar-group">
            <button className="icon topbar-back" aria-label={back.label} title={`${back.label} (⌘[)`} onClick={back.run}>
              <BackIcon />
            </button>
          </div>
        )}
      </div>
      <div className="title-center" ref={root}>
        <div ref={title} className={`viewer${activity?.working ? " working" : ""}${lead ? " lead" : ""}`}>
          {lead && <span className="viewer-lead">{lead.title}</span>}
          <button ref={folderButton} className={`viewer-scheme${menu === "folders" ? " pressed" : ""}`} aria-haspopup="menu" aria-expanded={menu === "folders"} onClick={toggleFolders} disabled={busy} title={folder ? (branch ? `${folder}\nOn ${branch}` : folder) : "Open a folder for Claude to work in (⌘O)"}>
            <FolderIcon />
            <span className="viewer-name">{folder ? basename(folder) : "Open folder…"}</span>
            {folder && branch && (
              <span className="viewer-on">
                <span className="viewer-crumb" aria-hidden />
                <BranchIcon />
                <span className="viewer-branch">{branch}</span>
              </span>
            )}
          </button>
          {background.length > 0 && (
            <button
              className={`viewer-issue background${menu === "background" ? " pressed" : ""}`}
              aria-haspopup="dialog"
              aria-expanded={menu === "background"}
              aria-label={`${background.length} running in the background`}
              title={`Still running in the background:\n${background.map((t) => t.description).join("\n")}`}
              onClick={(e) => {
                opener.current = e.currentTarget;
                if (menu === "background") close();
                else openAt(e.currentTarget, "background");
              }}
            >
              <span className="spinner" aria-hidden />
              {background.length}
            </button>
          )}
          {!!issues?.failed && (
            <span className="viewer-issue-group">
              <button className="viewer-issue failed" title={`${issues.failed} step${issues.failed === 1 ? "" : "s"} failed in this turn. Click to show.`} onClick={onShowFailure}>
                <FailIcon />
                {issues.failed}
              </button>
              {onClearFailures && (
                <button className="viewer-issue-clear" aria-label="Clear failures" title="Clear (it comes back if something else fails)" onClick={onClearFailures}>
                  ×
                </button>
              )}
            </span>
          )}
          {lead?.threads && !activity?.working && (
            <span className="viewer-status viewer-threads" title={lead.threads}>
              <span className="viewer-threads-dot" aria-hidden />
              <span>
                {lead.threads.split(" ")[0]}
                <span className="viewer-rest"> {lead.threads.split(" ").slice(1).join(" ")}</span>
              </span>
            </span>
          )}
          {activity && (lead?.threads ? activity.working : true) && (
            <span className="viewer-status" role="status" title={activity.detail ? `${activity.text} · ${activity.detail}` : undefined}>
              {activity.text}
              {activity.detail && <span className="viewer-rest">{` · ${activity.detail}`}</span>}
            </span>
          )}
        </div>
        {run && (
          <div className="toolbar-group">
            <button className="topbar-run" aria-label="Run" title={run.running ? "It is running: see the panel below" : `Run: ${run.command}`} disabled={run.running || busy} onClick={run.onRun}>
              <PlayIcon />
              Run
            </button>
          </div>
        )}
        {menu === "background" && (
          <div className="menu background-menu" ref={tasks.ref} style={{ ...tasks.style, left }} role="dialog" aria-label="Background tasks">
            <div className="menu-heading">Running in the background</div>
            <ul className="menu-list">
              {background.map((t) => (
                <li key={t.id} className="background-task">
                  <span className="spinner" aria-hidden />
                  <span className="background-task-kind">{taskKind(t.taskType)}</span>
                  <span className={`background-task-text${t.taskType === "local_bash" ? " mono" : ""}`} title={t.description}>
                    {t.description || t.id}
                  </span>
                  <span className="background-task-time">{elapsed(Date.now() - t.since)}</span>
                  {onStopTask && (
                    <button className="background-task-stop" aria-label={`Stop ${t.description || t.id}`} title="Stop it" disabled={stopping.has(t.id)} onClick={() => stopTask(t.id)}>
                      {stopping.has(t.id) ? "Stopping…" : "Stop"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {stopError && <div className="background-error">{stopError}</div>}
            <div className="background-note">Claude is told when each one ends, and may reply on its own then. Stop in the chat box ends the turn only; these keep running.</div>
          </div>
        )}
        {menu === "folders" && <FolderMenu left={left} folder={folder} onBrowse={onOpenFolder} onClose={close} onKeyDown={folderKeys.onKeyDown} relocate={onBringOld ? { moved: [], onRelocate: () => onBringOld(), onDismiss: () => {} } : undefined} />}
      </div>
      <div className="topbar-side end" data-tauri-drag-region>
        <div className="toolbar-group">
          <PlanMeter usage={usage} />
          {(inbox || insights || storage || phones || onOpenSettings) && (
            <div className={`topbar-places ${places}`} inert={places !== "here" || undefined} aria-hidden={places !== "here" || undefined}>
              <div className="topbar-places-row">
              {inbox && <Inbox {...inbox} away={places !== "here"} />}
              {insights && (
                <button className="icon insights-button" aria-label="Insights" aria-haspopup="dialog" aria-expanded={!!insights.open} title="Insights" onClick={insights.onOpen}>
                  <ChartIcon />
                </button>
              )}
              {storage && (
                <button
                  className="icon storage-button"
                  aria-label={storage.suggested > 0 ? `Storage, Claude suggested ${storage.suggested} ${storage.suggested === 1 ? "deletion" : "deletions"}` : "Storage"}
                  aria-haspopup="dialog"
                  aria-expanded={!!storage.open}
                  title={storage.suggested > 0 ? `Storage: Claude suggested ${storage.suggested} ${storage.suggested === 1 ? "deletion" : "deletions"}` : "Storage"}
                  onClick={storage.onOpen}
                >
                  <DiskIcon />
                  {storage.suggested > 0 && <span className="dot" aria-hidden="true" />}
                </button>
              )}
              {phones && phones.names.length > 0 && (
                <button className="phones-connected" onClick={phones.onOpen} title="Remote control (Settings)" aria-label={phonesLabel(phones.names)}>
                  <span className="phones-dot" aria-hidden="true" />
                  <span className="phones-label">{phonesLabel(phones.names)}</span>
                </button>
              )}
              {onOpenSettings && (
                <button
                  className="icon settings-button"
                  aria-label={mcpIssues.length ? `Settings, ${mcpIssues.join(", ")}` : "Settings"}
                  title={mcpIssues.length ? `Settings (⌘,): ${mcpIssues.join(" · ")}` : "Settings (⌘,)"}
                  onClick={onOpenSettings}
                >
                  <GearIcon />
                  {mcpIssues.length > 0 && <span className="dot warn" aria-hidden="true" />}
                </button>
              )}
              </div>
            </div>
          )}
          {onToggleReview && (
            <button className={`icon pane-toggle${reviewCollapsed ? "" : " active"}`} aria-label={toggleLabel} aria-pressed={!reviewCollapsed} title={`${toggleLabel} (⌘\\)`} onClick={onToggleReview}>
              <PaneIcon />
              {reviewCollapsed && changeCount > 0 && <span className="dot" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
