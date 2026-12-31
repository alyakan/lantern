import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import type { Status } from "../store";
import { AddMenu } from "./AddMenu";
import { AgentPlanSheet } from "./AgentPlanSheet";
import type { AgentTodo, FoundFile, ModelOption, ProviderInfo, RecentFolder, SessionSummary, SkillEntry, SlashCommand } from "../types";
import { agentName, capabilitiesOf } from "../lib/provider";
import { basename } from "../lib/diff";
import { useShortcut } from "../lib/shortcuts";
import { matchCommands } from "../lib/slash";
import { listKey } from "../lib/listKey";
import { waitsForTurnEnd } from "../lib/midTurn";
import { insertPaths, isPicturePath, notAdded, onFileDrop, type DropPoint, type DroppedFile, type LateDrop, lateNote } from "../lib/drop";
import { blobOf } from "../lib/sentPictures";
import { api } from "../api";
import { PictureViewer } from "./PictureViewer";
import { disown, unpictured, withTokens, IMAGES_MAX, imagesIn, nextImage, picturesIn, shrinkImage, type PastedImage } from "../lib/images";
import { decodeDraft, encodeDraft, expandPastes, inUse, isBigPaste, nextNumber, placeholder as pasteToken, tokenBefore, type Pastes } from "../lib/paste";
import { describeCommands, replaceTrigger, sections as menuSections, triggerAt, type MenuCommand } from "../lib/complete";
import { CompletionMenu, type McpIssue } from "./CompletionMenu";
import { ArrowUpIcon, BranchIcon, FolderIcon, SideChatIcon } from "./icons";
import { ContextMeter } from "./ContextMeter";
import { EFFORT_LEVELS } from "../lib/effort";
import { FolderPill, type RelocateMenu } from "./FolderPill";
import { PermissionsMenu, WorkflowMenu } from "./ModeMenu";
import type { AccountChoice, ProviderChoice } from "../lib/runsOn";
import { useFooterFit } from "../lib/useStepFit";
import type { Flavour } from "../lib/flavour";
import type { Permissions, Workflow } from "../lib/workflow";
import { ModelsPicker } from "./ModelsPicker";
import type { Preset } from "../lib/preset";
import { textareaHeight } from "../lib/textareaHeight";
import { SessionPill } from "./SessionPill";
import { SideChat } from "./SideChat";
import { UpdateButton } from "./UpdateButton";
import { keyPane, paneAt, PaneContext, useInKeyPane } from "../lib/pane";

const MAX_HEIGHT = 200; // about 8 lines
// Stable, so a chat whose provider has no commands doesn't hand the menu a new list each render.
const NO_COMMANDS: SlashCommand[] = [];


interface Props {
  status: Status;
  /** The current chat's agent checklist. */
  todos?: AgentTodo[];
  /** Replaces the usual "Ask Claude…" when idle (e.g. on a Step-by-step page). */
  idlePlaceholder?: string;
  /** On a Step-by-step page: ⌘Enter (or the button) sends the message and approves the step, moving on. */
  sendAndNext?: (text: string, pictures?: Record<number, PastedImage>) => void;
  /** `draft`: the box as typed, encoded (see lib/paste.ts), so the message keeps its paste placeholders. `pictures`: those
   * pasted into it, by the `[Image #n]` that names each in `text` (see lib/images.ts). */
  onSend: (text: string, draft?: string, pictures?: Record<number, PastedImage>) => void;
  onStop: () => void;
  /** While Claude starts, a way out: Cancel stops the start. */
  onCancelStart?: () => void;
  /** "!" at the start of the box turns it into a terminal: Enter runs the rest as a shell command in the folder. */
  onRun?: (command: string) => void;
  /** The chat's two settings, as chips under the box: Permissions (Ask or Auto) and Workflow (Chat, Step by step or Team). */
  permissions?: Permissions;
  workflow?: Workflow;
  /** Step by step's flavour, which the Workflow chip names too. */
  flavour?: Flavour | null;
  onPermissionsChange?: (permissions: Permissions) => void;
  onWorkflowChange?: (workflow: Workflow) => void;
  /** A Lead that still has agents: its Workflow stays Team until they are closed. */
  holdsAgents?: boolean;
  model?: string | null;
  branch?: string | null;
  /** Empty conversation: float the composer in the middle with a folder pill above it. */
  hero?: boolean;
  folder?: string | null;
  onOpenFolder?: () => void;
  /** Shown next to the folder pill in the empty state: pick a past session to continue. */
  sessions?: { load: () => Promise<SessionSummary[]>; exclude: string[]; onOpen: (id: string) => void };
  /** The folder capsule's menu: recent folders to switch to. */
  folders?: { load: () => Promise<RecentFolder[]>; onPick: (path: string) => void; relocate?: RelocateMenu };
  /** A change to the chat's settings made while it works, waiting for it: in words, when, and ways to apply it at once or drop it. */
  pendingSwitch?: { text: string; when: "now" | "finished"; onNow: () => void; onCancel: () => void } | null;
  /** The chat's queued messages; without it the box keeps its own queue. */
  /** `clicks`: the ones Lantern wrote for a click, which `sendClick` sends as such. They are never put in the box, where
   * sending them would make them the user's own words. `resend`: the ones claude never read, which go once the chat can take
   * them rather than at the end of a turn. `heldUntil`: when they all go instead, while App holds the queue back. */
  /** `pictures`: those of the chat's messages that wait (queued, or unread), by their `[Image #n]`. `set` takes those of a
   * message it adds. */
  queue?: { items: string[]; set: (next: string[], pictures?: Record<number, PastedImage>) => void; pictures?: Record<number, PastedImage>; /** The highest picture number the chat's messages name. */ lastPicture?: () => number; clicks?: string[]; sendClick?: (text: string) => void; resend?: string[]; heldUntil?: string };
  /** A message typed while the agent works is queued for the end of its turn, not sent at once (see lib/midTurn.ts). */
  holds?: boolean;
  /** Context use and timing for the footer meter. */
  usage?: { used: number | null; window: number | null; lastTurnMs: number | null; actions?: { onCompact: () => void; onClear: () => void; onFresh?: () => void }; session?: { cost: number | null; tokens: number } };
  /** The Model chip: the model the user chose (null = default) and how to change it. */
  models?: { chosen: string | null; onChoose: (model: string | null) => void; defaultModel?: string | null; ids?: Record<string, string>; options?: ModelOption[] };
  /** Thinking effort, in the Model chip's menu under the models: the chosen level (null = default) and how to change it. */
  effort?: { chosen: string | null; onChoose: (level: string | null) => void };
  /** The chat's preset (which models do what) and the presets the Model chip lists after the models. */
  preset?: { presets: Preset[]; chosen: string; onChoose: (id: string) => void; onEdit?: () => void };
  /** What "/" offers: claude's slash commands and skills. */
  commands?: SlashCommand[];
  /** The skills and commands on disk, which tell claude's list apart into skills and commands. */
  skillIndex?: SkillEntry[];
  /** What "@" offers: files in the chat's folder matching what's typed. */
  findFiles?: (query: string) => Promise<FoundFile[]>;
  /** MCP servers that need something (a login), shown atop the "/" menu, and where to fix them. */
  mcpIssues?: McpIssue[];
  onOpenSettings?: () => void;
  /** The chat's unsent text, kept while another chat is on screen. */
  /** `images`: the pictures pasted into the draft, by their `[Image #n]`, kept with it so switching chats doesn't lose them. */
  /** A card in the chat waits for the user's answer: Claude isn't working meanwhile, so the box doesn't look like it is. */
  waiting?: boolean;
  draft?: {
    initial: string;
    save: (text: string) => void;
    images?: Record<number, PastedImage>;
    saveImages?: (images: Record<number, PastedImage>) => void;
    /** A picture is open large from this box, or has been shut: the box stays meanwhile. */
    viewing?: (open: boolean) => void;
    /** Changes the chat's count of pictures on their way by `delta`, and returns it: kept outside the box, which can go. */
    adding?: (delta: number) => number;
    /** Hands what finished after this box had gone to the chat's box, or its draft when none is on screen. */
    add?: (late: LateDrop) => void;
    /** This box takes those while it's on screen; returns how to stop. */
    listen?: (take: (late: LateDrop) => void) => () => void;
    /** What couldn't be added while no box of this chat was on screen, for this one to say; `noteShown` once it has. */
    note?: string;
    noteShown?: () => void;
  };
  /** A downloaded update of Lantern, shown under the box until it's taken or left for quitting. */
  update?: { version: string; busy: number; onRestart: () => void; onLater: () => void };
  /** Lines that sit over the box with the checklist's: the chat's threads (see ThreadsBar). */
  above?: ReactNode;
  /** The folder's sent prompts, oldest first, as encoded drafts: ↑ and ↓ recall them. `remember` adds one when sent. */
  history?: { entries: string[]; remember: (entry: string) => void };
  /**
   * The agent CLI the chat runs on, and so what its box offers: no Auto mode, effort level, preset or "/" menu where that
   * provider has none, and its name in the copy. Absent or unknown: Claude Code's, which has all of it.
   */
  provider?: ProviderInfo | null;
  /** In a new chat, with more than one provider: the agent CLIs to start it on, and how to change it (which starts the chat again). */
  providers?: ProviderChoice;
  /** A new Claude chat's account, when accounts have been added (Settings → Accounts). */
  accounts?: AccountChoice;
}

/** Said of a drop on a box that can't be typed in (the chat isn't running). */
const NO_FILES = "Files can’t be added to this chat right now.";

export function MessageInput({ todos = [], status, waiting = false, idlePlaceholder, sendAndNext, onSend, onStop, onCancelStart, onRun, permissions, workflow, flavour = null, onPermissionsChange, onWorkflowChange, holdsAgents, model, branch, hero, folder, onOpenFolder, sessions, folders, models, usage, queue, commands: allCommands = [], skillIndex: allSkills, findFiles, mcpIssues: allIssues, onOpenSettings, draft, effort: allEffort, preset: allPreset, update, history, provider, providers, accounts, pendingSwitch, above, holds = false }: Props) {
  const caps = capabilitiesOf(provider);
  const agent = agentName(provider);
  // What the provider hasn't got isn't offered: its box has no effort, preset or "/" menu to show.
  const effort = caps.supports_effort ? allEffort : undefined;
  const preset = caps.supports_advisor ? allPreset : undefined;
  const commands = caps.supports_skills ? allCommands : NO_COMMANDS;
  const skillIndex = caps.supports_skills ? allSkills : undefined;
  const mcpIssues = caps.supports_skills ? allIssues : undefined;
  // A draft with big pastes in it comes back as the box had it: their placeholders, and the text they stand for. Its
  // pictures are drawn above the text, so their tokens aren't in it.
  const [restored] = useState(() => {
    const kept = decodeDraft(draft?.initial ?? "");
    return { ...kept, text: unpictured(kept.text, draft?.images ?? {}) };
  });
  // The pictures added to the box, by their number in `[Image #n]`: what they are named by when the message is sent.
  const [pictures, setPictures] = useState<Record<number, PastedImage>>(() => draft?.images ?? {});
  const images = useRef(pictures);
  const [text, setTextState] = useState(restored.text);
  // The box's text as it is now, for work that finishes later (a pasted picture being shrunk).
  const latestText = useRef(text);
  latestText.current = text;
  const pastes = useRef<Pastes>(restored.pastes);
  // Saved naming its pictures, so a restart can tell which to keep (see lib/draftPictures.ts).
  const saveDraft = (words: string) => draft?.save(encodeDraft(withTokens(words, images.current), pastes.current));
  const setText = (next: string) => {
    pastes.current = inUse(next, pastes.current);
    latestText.current = next;
    setTextState(next);
    saveDraft(next);
  };
  // What goes out: each placeholder replaced by the text it stands for.
  const expand = (t: string) => expandPastes(t, pastes.current);
  // Messages held while Claude works, sent together when the turn ends: the rest go at once (see lib/midTurn.ts).
  // The queue belongs to the chat (App sends it when the turn ends, even in the background); a local one otherwise.
  const [ownQueue, setOwnQueue] = useState<string[]>([]);
  const queued = queue?.items ?? ownQueue;
  const ownPictures = useRef<Record<number, PastedImage>>({});
  const keptPictures = queue ? (queue.pictures ?? {}) : ownPictures.current;
  const setQueued = (next: string[], pictures?: Record<number, PastedImage>) => {
    if (queue) return pictures ? queue.set(next, pictures) : queue.set(next);
    ownPictures.current = { ...ownPictures.current, ...pictures };
    setOwnQueue(next);
  };
  const clicked = (q: string) => !!queue?.clicks?.includes(q);
  // Those a restart sends by itself. The rest go when a turn ends, crashed chat or not (see queuesToSend).
  const awaitsRestart = (q: string) => (status === "ended" || status === "starting") && !!queue?.resend?.includes(q);
  const goes = (q: string) => queue?.heldUntil ?? (awaitsRestart(q) ? `Sent once ${agent} is restarted` : status === "running" ? "Sent when the turn ends" : "Sent when the next turn ends");
  const area = useRef<HTMLTextAreaElement>(null);
  const running = status === "running";
  const busy = running || status === "starting";
  const canType = status === "idle" || running;
  // Terminal mode, like Claude Code's: the "!" that starts it isn't shown; the box shows the command after it.
  const terminal = !!onRun && text.startsWith("!");
  const shown = terminal ? text.slice(1) : text;
  const keepImages = (next: Record<number, PastedImage>) => {
    images.current = next;
    setPictures(next);
    draft?.saveImages?.(next);
    saveDraft(latestText.current);
  };
  // What is drawn above the text, and goes with it. A command takes none.
  const attached = terminal ? [] : Object.keys(pictures).map(Number);
  // Pictures on their way (being read or shrunk): counted at once, so nothing is sent without them and two pastes can't
  // both take the last place. The chat keeps the count, so a box that comes back while they're on their way has it too.
  const addingNow = useRef(draft?.adding?.(0) ?? 0);
  const [adding, setAdding] = useState(addingNow.current);
  const countAdding = (delta: number) => {
    addingNow.current = draft?.adding ? draft.adding(delta) : addingNow.current + delta;
    setAdding(addingNow.current);
  };
  // Whether this box is still on screen for work that finishes later.
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // What couldn't be added, in a line under the text.
  const [note, setNote] = useState<string | null>(() => draft?.note ?? null);
  useEffect(() => {
    if (draft?.note) draft.noteShown?.();
  }, []);
  const canSend = canType && adding === 0 && (shown.trim() !== "" || attached.length > 0) && attached.length <= IMAGES_MAX;
  // Named in the text but not here: a restart couldn't keep it, or the words were recalled from a message sent before.
  const missing = terminal ? [] : [...new Set(text.match(/\[Image #\d+\]/g) ?? [])].filter((token) => imagesIn(token, images.current).length === 0);
  // The one opened large, by its place in the row.
  const [viewing, setViewing] = useState<number | null>(null);
  // While it is, the box stays: a request coming in takes its place only once the picture is shut.
  const looking = viewing !== null;
  useLayoutEffect(() => {
    if (!looking) return;
    draft?.viewing?.(true);
    return () => draft?.viewing?.(false);
  }, [looking]);
  const footer = useRef<HTMLDivElement>(null);
  useFooterFit(footer);
  const thumbnails = useRef<HTMLUListElement>(null);
  // Kept for a picture that is still being shrunk: its number must be none of those waiting to be sent or read.
  const waitingPictures = useRef(keptPictures);
  waitingPictures.current = keptPictures;
  const lastPicture = useRef(queue?.lastPicture);
  lastPicture.current = queue?.lastPicture;
  // Messages back in the box bring their pictures with them.
  const takeBack = (texts: string[]) => keepImages({ ...images.current, ...picturesIn(texts.join("\n"), waitingPictures.current) });

  /** Adds pictures from a paste or a drop, shrunk to send; past what a message carries, the first ones. */
  const addPictures = async (found: { name: string; blob: () => Blob }[], also: { unreadable: string[]; over: boolean; paths: string[] } = { unreadable: [], over: false, paths: [] }) => {
    const room = Math.max(0, IMAGES_MAX - Object.keys(images.current).length - addingNow.current);
    const taken = found.slice(0, room);
    countAdding(taken.length);
    const ready = await Promise.all(taken.map(async (f) => shrinkImage(f.blob()).catch(() => null)));
    countAdding(-taken.length);
    const unreadable = [...also.unreadable, ...taken.filter((_, i) => !ready[i]).map((f) => f.name)];
    const over = also.over || found.length > taken.length;
    const said = notAdded(unreadable, over);
    const shrunk = ready.filter((image): image is PastedImage => !!image);
    // The box went meanwhile (another chat, or this one drawn again): it writes nothing, and its own chat takes them.
    if (!mounted.current) return draft?.add?.({ paths: also.paths, pictures: shrunk, ...(said ? { note: said } : {}) });
    number(shrunk);
    setNote(said || null);
  };
  /** Puts shrunk pictures in the box, under numbers no other picture has; returns how many there was no room for. */
  const number = (shrunk: PastedImage[]) => {
    let next = images.current;
    let n = Math.max(nextImage(latestText.current, { ...waitingPictures.current, ...next }), (lastPicture.current?.() ?? 0) + 1);
    const fit = shrunk.slice(0, Math.max(0, IMAGES_MAX - Object.keys(next).length));
    for (const image of fit) next = { ...next, [n++]: image };
    if (next !== images.current) keepImages(next);
    return shrunk.length - fit.length;
  };
  const removePicture = (n: number) => {
    const { [n]: _gone, ...rest } = images.current;
    keepImages(rest);
    setNote(null);
    area.current?.focus();
  };
  /** The pictures a message just took leave the box. */
  const spend = (sent: Record<number, PastedImage>) => {
    keepImages(Object.fromEntries(Object.entries(images.current).filter(([n]) => !(n in sent))));
    setNote(null);
  };
  const placeholder =
    status === "no_folder"
      ? "Open a folder to start"
      : status === "starting"
        ? `Starting ${agent}…`
        : status === "ended"
          ? `${agent} stopped — restart to continue`
          : terminal
            ? `Run a command in ${folder ? basename(folder) : "the folder"}…`
            : running
              ? holds ? "Queue a message…" : "Add a message…"
              : (idlePlaceholder ?? `Ask ${agent}…`);

  // A queued message goes out in full (the queue holds the text), but it's remembered as it was in the box: its
  // placeholders, with their pastes kept here so the numbers aren't reused meanwhile. The queue shows and Stop restores that.
  const queuedBox = useRef(new Map<string, { box: string; pastes: Pastes }>());
  const queuedPastes = (): Pastes => Object.assign({}, ...[...queuedBox.current.values()].map((q) => q.pastes));
  useEffect(() => {
    for (const full of queuedBox.current.keys()) if (!queued.includes(full)) queuedBox.current.delete(full);
  }, [queued]);

  // A queued message back in the box to edit: it leaves the queue, and goes in front of what's typed (as Stop does).
  const editQueued = (i: number) => {
    const full = queued[i];
    const kept = queuedBox.current.get(full);
    if (kept) pastes.current = { ...pastes.current, ...kept.pastes };
    takeBack([full]);
    setText([unpictured(kept?.box ?? full, images.current), text].filter((t) => t.trim()).join("\n\n"));
    setQueued(queued.filter((_, j) => j !== i));
    area.current?.focus();
  };
  // Stop and send (Send now once it is free): that message goes next. Claude's turn is stopped (App's stop, not the one below, which would empty the
  // queue into the box); the queue goes out when the turn ends, with this message first.
  const sendNow = (i: number) => {
    const full = queued[i];
    const rest = queued.filter((_, j) => j !== i);
    if (running) {
      setQueued([full, ...rest]);
      onStop();
    } else {
      const pictures = picturesIn(full, waitingPictures.current);
      setQueued(rest);
      if (clicked(full)) queue?.sendClick?.(full);
      else if (Object.keys(pictures).length > 0) onSend(full, undefined, pictures);
      else onSend(full);
    }
  };

  // Stop means "not like that": queued messages go back into the box instead of being sent. A click's words are dropped
  // (its button is there to press again).
  const stop = () => {
    if (queued.length > 0) {
      takeBack(queued.filter((full) => !clicked(full)));
      const back = queued.filter((full) => !clicked(full)).map((full) => {
        const kept = queuedBox.current.get(full);
        if (!kept) return unpictured(full, images.current);
        pastes.current = { ...pastes.current, ...kept.pastes };
        return unpictured(kept.box, images.current);
      });
      setText([...back, text].filter((t) => t.trim()).join("\n\n"));
      setQueued([]);
    }
    onStop();
  };

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    // Measuring means collapsing the box for a moment; the box around it holds its height meanwhile, or the page
    // above would get taller for that moment and the browser would reset its scroll to fit.
    const box = el.closest<HTMLElement>(".composer-box");
    if (box) box.style.minHeight = `${box.offsetHeight}px`;
    el.style.height = "auto";
    el.style.height = `${textareaHeight(el.scrollHeight, parseFloat(getComputedStyle(el).lineHeight), MAX_HEIGHT)}px`;
    if (box) box.style.minHeight = "";
  }, [text]);

  useLayoutEffect(() => {
    if (hero && canType) area.current?.focus();
  }, [hero, canType]);
  // The first message or command moves the box from the middle to the bottom (a new box): keep typing in it, unless
  // something else has focus.
  const mine = useInKeyPane();
  useLayoutEffect(() => {
    if (canType && mine() && (document.activeElement === document.body || !document.activeElement)) area.current?.focus();
  }, []);

  // Two chats can be on screen, each with a box: a chord or a dropped file is for the one with the keyboard.
  const pane = useContext(PaneContext);
  useShortcut("l", () => area.current?.focus(), canType, false, mine);
  useShortcut(".", () => stop(), running, false, mine);
  // The side chat: a quick question about the chat, answered apart from it, open while Claude works too. Closing it puts
  // the cursor back in the box.
  const [asideOpen, setAsideOpen] = useState(false);
  const sideChatReady = canType && !!folder && !hero && !terminal;
  const closeAside = () => {
    setAsideOpen(false);
    area.current?.focus();
  };
  useShortcut("b", () => (asideOpen ? closeAside() : setAsideOpen(true)), sideChatReady, false, mine);

  // The levels the chosen model takes (all of them until claude has listed its models); none hides the picker.
  const modelOption = models?.options?.find((o) => (models.chosen === null ? o.value === "default" : o.value === models.chosen));
  const effortLevels = models?.options?.length ? (modelOption?.effort_levels ?? [...EFFORT_LEVELS]) : [...EFFORT_LEVELS];

  // While Claude works a message goes to it at once, unless it is held, or is a command, which waits for the turn to end.
  const sendText = (t: string) => {
    const full = expand(t);
    remember(t);
    const named = picturesIn(t, images.current);
    const sent = Object.keys(named).length > 0 ? named : undefined;
    if (running && (holds || waitsForTurnEnd(full))) {
      // One that waits mustn't name a picture another waiting message holds (sendIn sees to those that go now).
      const waits = disown(full, named, waitingPictures.current);
      queuedBox.current.set(waits, { box: disown(t, named, waitingPictures.current), pastes: inUse(t, pastes.current) });
      setQueued([...queued, waits], sent);
    } else {
      const draft = encodeDraft(t, inUse(t, pastes.current));
      if (sent) onSend(full, draft, sent);
      else onSend(full, draft);
    }
    spend(named);
  };

  // A sent prompt joins the folder's history, kept as its draft so ↑ brings the paste placeholders back too.
  const remember = (t: string) => {
    // ↑ brings back the words: a picture isn't kept with them.
    const words = unpictured(t, images.current);
    if (words) history?.remember(encodeDraft(words, inUse(words, pastes.current)));
  };

  const submit = () => {
    if (!canSend) return;
    // A command runs now, even while Claude works: it doesn't wait in the queue.
    if (terminal) onRun!(shown.trim());
    else sendText(withTokens(text.trim(), images.current));
    setText("");
  };

  const andNextWith = (t: string) => {
    remember(t);
    const named = picturesIn(t, images.current);
    if (Object.keys(named).length > 0) sendAndNext!(expand(t), named);
    else sendAndNext!(expand(t));
    spend(named);
  };

  const submitAndNext = () => {
    if (!canSend || !sendAndNext || running || terminal) return;
    andNextWith(withTokens(text.trim(), images.current));
    setText("");
  };

  // ↑ and ↓ recall the folder's prompts: `at` is the one in the box (an index into `history.entries`), `typed` the draft
  // of what was there before, which Escape or ↓ past the newest brings back. Typing or sending ends the recall.
  const [recall, setRecall] = useState<{ at: number; shown: string; typed: string } | null>(null);
  useEffect(() => {
    if (recall && text !== recall.shown) setRecall(null);
  }, [text]);
  const showRecalled = (at: number, typed: string) => {
    const kept = decodeDraft(history!.entries[at]);
    pastes.current = kept.pastes;
    const words = unpictured(kept.text, images.current);
    caretTo.current = words.length;
    setRecall({ at, shown: words, typed });
    setText(words);
  };
  const restoreTyped = (typed: string) => {
    const kept = decodeDraft(typed);
    pastes.current = kept.pastes;
    caretTo.current = kept.text.length;
    setRecall(null);
    setText(kept.text);
  };

  // "/" or "@" starting the word at the caret, anywhere in the message, opens the menu for it; Escape hides it until
  // the caret leaves that word.
  const [caret, setCaret] = useState(text.length);
  const trigger = canType && !terminal ? triggerAt(text, Math.min(caret, text.length)) : null;
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const open = trigger && dismissedAt !== trigger.start && (trigger.kind !== "/" || caps.supports_skills) ? trigger : null;
  useEffect(() => {
    if (!trigger) setDismissedAt(null);
  }, [trigger?.start]);
  const described = useMemo(() => describeCommands(commands, skillIndex ?? []), [commands, skillIndex]);
  // Each section shows its best few; at the start everything, mid-message only what can be named there.
  const sections =
    open?.kind === "/" ? menuSections(matchCommands(described, open.query, 60), open.atStart).map((s) => ({ ...s, items: s.items.slice(0, s.kind === "command" ? 8 : 6) })) : [];
  const commandItems = sections.flatMap((s) => s.items);
  // The last search that came back, and for what: until the search for the query on screen has, there's nothing to
  // list and no "No files match" to say so.
  const [found, setFound] = useState<{ query: string; files: FoundFile[] } | null>(null);
  const fileQuery = open?.kind === "@" && !open.query.includes(":") ? open.query : null;
  const searching = !!findFiles && fileQuery !== null && found?.query !== fileQuery;
  const files = fileQuery !== null && found?.query === fileQuery ? found.files : [];
  useEffect(() => {
    if (!fileQuery || !findFiles) return;
    let live = true;
    const done = (f: FoundFile[]) => live && setFound({ query: fileQuery, files: f.slice(0, 8) });
    const t = setTimeout(() => findFiles(fileQuery).then(done, () => done([])), 80);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [fileQuery]);
  const count = open?.kind === "/" ? commandItems.length : open?.kind === "@" ? files.length : 0;
  const issues = open?.kind === "/" ? (mcpIssues ?? []) : [];
  const menuShown = !!open && (count > 0 || issues.length > 0 || (open.kind === "@" && !!findFiles && !open.query.includes(":")));
  const [pick, setPick] = useState(0);
  // Whether the user has arrowed into the list: mid-message, a "/" menu takes Enter only then.
  const [arrowed, setArrowed] = useState(false);
  useEffect(() => {
    setPick(0);
    setArrowed(false);
  }, [open?.kind, open?.query]);

  // After the menu puts something in the box, the caret goes after it.
  const caretTo = useRef<number | null>(null);
  // Files dropped on the window go into the box as their paths, at the caret, as in a terminal (see lib/drop.ts).
  const [dropping, setDropping] = useState(false);
  const dropInto = useRef<(paths: string[]) => void>(() => {});
  // Read from here once the backend has answered, as the box is then.
  const insert = useRef<(paths: string[]) => void>(() => {});
  insert.current = (paths) => {
    // In terminal mode the box shows the text without its "!".
    const shift = terminal ? 1 : 0;
    const el = area.current;
    const from = (el?.selectionStart ?? shown.length) + shift;
    const to = (el?.selectionEnd ?? shown.length) + shift;
    const next = insertPaths(text, from, to, paths);
    caretTo.current = next.caret - shift;
    setText(next.text);
    el?.focus();
  };
  const addDropped = (files: DroppedFile[]) => {
    const others = files.filter((f) => f.kind === "file").map((f) => f.path);
    // A box that has gone writes nothing: the paths go with the pictures.
    const here = mounted.current;
    if (here && others.length > 0) insert.current(others);
    void addPictures(
      files.flatMap((f) => (f.kind === "picture" ? [{ name: f.name, blob: () => blobOf(f) }] : [])),
      { unreadable: files.filter((f) => f.kind === "unreadable").map((f) => f.name), over: files.some((f) => f.kind === "over_limit"), paths: here ? [] : others },
    );
  };
  dropInto.current = (paths) => {
    if (!canType) return setNote(NO_FILES);
    setNote(null);
    // Pictures go in as pictures; any other file as its path.
    if (terminal || caps.supports_images === false || !paths.some(isPicturePath)) return insert.current(paths);
    // Their places are taken before the Mac has looked at them, so a message can't leave without them.
    const room = IMAGES_MAX - Object.keys(images.current).length - addingNow.current;
    const taken = Math.max(1, Math.min(paths.filter(isPicturePath).length, room));
    countAdding(taken);
    const asPaths = () => (mounted.current ? insert.current(paths) : draft?.add?.({ paths, pictures: [] }));
    void Promise.resolve()
      .then(() => api.takeDroppedPictures())
      .then(
        (files) => {
          countAdding(-taken);
          if (files.length > 0) addDropped(files);
          else asPaths();
        },
        () => {
          countAdding(-taken);
          asPaths();
        },
      );
  };
  useEffect(() => {
    if (canType) setNote((now) => (now === NO_FILES ? null : now));
  }, [canType]);
  // With two boxes on screen, a drop is for the pane it lands on (else the one with the keys), and only that box asks the
  // Mac for the pictures.
  useEffect(() => {
    const meant = (at?: DropPoint) => (at ? paneAt(at.x, at.y) : keyPane()) === pane;
    return onFileDrop({ over: (on, at) => setDropping(on && meant(at)), drop: (paths, at) => meant(at) && dropInto.current(paths) });
  }, [pane]);
  // What a box that has since gone was still reading for this chat: taken by this one, which keeps its cursor.
  const receive = useRef<(late: LateDrop) => void>(() => {});
  receive.current = (late) => {
    countAdding(0);
    const left = number(late.pictures);
    if (late.paths.length > 0) insert.current(late.paths);
    const said = lateNote(late, left);
    if (said) setNote(said);
  };
  useLayoutEffect(() => draft?.listen?.((late) => receive.current(late)), []);
  useLayoutEffect(() => {
    if (caretTo.current === null || !area.current) return;
    area.current.setSelectionRange(caretTo.current, caretTo.current);
    setCaret(caretTo.current);
    caretTo.current = null;
  }, [text]);
  /** Types "@" or "/" where the caret is, a word of its own, so its list opens as it does when it is typed. */
  const typeMark = (mark: "@" | "/") => {
    const at = area.current?.selectionStart ?? text.length;
    const before = at > 0 && !/\s/.test(text[at - 1]) ? ` ${mark}` : mark;
    caretTo.current = at + before.length;
    setText(text.slice(0, at) + before + text.slice(area.current?.selectionEnd ?? at));
    area.current?.focus();
  };
  const put = (value: string) => {
    if (!open) return;
    const next = replaceTrigger(text, open, value);
    caretTo.current = next.caret;
    setText(next.text);
  };

  /**
   * A command alone at the start runs right away, unless it takes arguments (then it's completed so they can be
   * typed). Everything else, skills included, goes into the text where the "/" was.
   */
  const accept = (c: MenuCommand) => {
    const alone = open?.atStart && text.trim() === text.slice(open.start, open.end).trim();
    if (alone && c.kind === "command" && !c.argument_hint) {
      sendText(`/${c.name}`);
      setText("");
      return;
    }
    put(`/${c.name}`);
  };

  // Between compositionstart and compositionend. macOS shows its grey inline predictions as a composition too; a real
  // input method (Japanese, Chinese…) is told apart by its keys, which arrive with keyCode 229 while it composes.
  const composing = useRef(false);
  const imeKey = useRef(false);
  const predicting = useRef(false);
  // WebKit can deliver the Enter that commits a composition after compositionend, still with keyCode 229: that one
  // confirms the input method, it doesn't send.
  const composingKey = (e: KeyboardEvent<HTMLTextAreaElement>) => composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;
  // What you typed, without a prediction that's showing: what Enter sends while one is.
  const typed = useRef("");
  // A prediction Enter declined: if WebKit still commits it, it's taken back out.
  const declined = useRef(0);
  useEffect(() => {
    if (!predicting.current) typed.current = text;
  }, [text]);
  const sendDeclining = (next: boolean) => {
    const value = terminal ? typed.current.trim() : withTokens(typed.current.trim(), images.current);
    if (!canSend || !value) return;
    declined.current = Date.now();
    if (terminal) {
      if (value.slice(1).trim()) onRun!(value.slice(1).trim());
    } else if (next && sendAndNext && !running) {
      andNextWith(value);
    }
    else sendText(value);
    setText("");
    typed.current = "";
  };

  const choose = (i: number, tab = false) => {
    if (open?.kind === "@") return files[i] && put(`@${files[i].rel}`);
    const c = commandItems[i];
    if (c) tab ? put(`/${c.name}`) : accept(c);
  };
  const onMenuKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!menuShown || !open) return false;
    const move = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (e.key === "Escape") setDismissedAt(open.start);
    // Nothing to pick yet: Enter waits for the search rather than sending "@query" as it is.
    else if (count === 0) {
      if (!searching || e.key !== "Enter") return false;
    } else if (move) {
      setPick((pick + move + count) % count);
      setArrowed(true);
    } else if (e.key === "Tab") choose(pick, true);
    else if (e.key === "Enter" && !e.shiftKey && !composingKey(e)) {
      // A "/" in the middle of a sentence ("re-run the checks on /test") is just text: Enter sends it.
      if (open.kind === "/" && !open.atStart && !arrowed) return false;
      choose(pick);
    } else return false;
    e.preventDefault();
    return true;
  };

  return (
    <div className={`composer${hero ? " hero" : ""}`}>
      {hero && onOpenFolder && (
        <div className="composer-pills">
          {folders ? (
            <FolderPill folder={folder ?? null} loadRecent={folders.load} onPick={folders.onPick} onBrowse={onOpenFolder} disabled={busy} relocate={folders.relocate} />
          ) : (
            <button className="pill" onClick={onOpenFolder} disabled={busy} title={folder ?? `Open a folder for ${agent} to work in`}>
              <FolderIcon />
              <span>{folder ? basename(folder) : "Open folder"}</span>
            </button>
          )}
          {sessions && folder && <SessionPill loadSessions={sessions.load} exclude={sessions.exclude} onOpen={sessions.onOpen} disabled={status === "starting"} />}
        </div>
      )}
      {(queued.length > 0 || !!pendingSwitch) && (
        <ul className="queue" aria-label="Queued messages">
          {pendingSwitch && (
            <li className="queue-item">
              <span className="queue-label">Settings</span>
              <span className="queue-text">{pendingSwitch.when === "now" ? `Stopping to switch to ${pendingSwitch.text}` : `${pendingSwitch.text} once ${agent} finishes`}</span>
              {pendingSwitch.when === "finished" && (
                <button className="link-button queue-now" title={`Stops ${agent}'s turn, switches, and tells it to carry on`} onClick={pendingSwitch.onNow}>
                  Apply now
                </button>
              )}
              <button className="icon queue-remove" aria-label="Keep the settings as they are" title="Keep the settings as they are" onClick={pendingSwitch.onCancel}>
                ×
              </button>
            </li>
          )}
          {queued.map((q, i) => {
            const own = picturesIn(q, keptPictures);
            const words = unpictured(queuedBox.current.get(q)?.box ?? q, own);
            const thumbs = Object.entries(own).map(([n, p]) => <img key={n} className="queue-picture" src={`data:${p.media_type};base64,${p.data}`} alt="" />);
            return (
            <li key={i} className="queue-item">
              {/* One that waits for a restart says so, rather than look like it's next. */}
              <span className="queue-label" title={goes(q)}>
                {status === "ended" && awaitsRestart(q) ? "Held until restart" : "Queued"}
              </span>
              {thumbs}
              {clicked(q) ? (
                <span className="queue-text">{q}</span>
              ) : (
                <button className="queue-text" title="Edit: takes it back to the box" aria-label={words ? undefined : thumbs.length === 1 ? "1 picture" : `${thumbs.length} pictures`} onClick={() => editQueued(i)}>
                  {words}
                </button>
              )}
              {/* Once Claude is free there is nothing to stop; gone, there is nothing to send to. */}
              {(running || status === "idle") && (
                <button className="link-button queue-now" title={running ? `Stops ${agent}'s turn and sends this next (anything queued after it goes with it)` : undefined} onClick={() => sendNow(i)}>
                  {running ? "Stop and send" : "Send now"}
                </button>
              )}
              <button className="icon queue-remove" aria-label="Remove queued message" title="Remove" onClick={() => setQueued(queued.filter((_, j) => j !== i))}>
                ×
              </button>
            </li>
            );
          })}
        </ul>
      )}
      {asideOpen && (
        <div className="aside-anchor">
          <SideChat onClose={closeAside} />
        </div>
      )}
      {above}
      {todos.some((t) => t.status !== "completed") && <AgentPlanSheet todos={todos} />}
      <div className={`composer-box${running && !waiting ? " working" : ""}${terminal ? " terminal" : ""}${dropping && canType ? " dropping" : ""}`} onClick={() => area.current?.focus()}>
        {menuShown && open && (
          <CompletionMenu
            kind={open.kind}
            sections={sections}
            files={files}
            pick={pick}
            onPickCommand={accept}
            onPickFile={(f) => put(`@${f.rel}`)}
            onHover={setPick}
            hint={open.kind === "@" && count === 0 && !searching ? (open.query ? "No files match" : "Type to find a file in this folder") : undefined}
            issues={issues}
            onOpenSettings={onOpenSettings}
          />
        )}
        {!terminal && (attached.length > 0 || adding > 0) && (
          // A click here is for the pictures, not for the text under them.
          <ul ref={thumbnails} className="composer-pictures" aria-label="Pictures to send" onClick={(e) => e.stopPropagation()}>
            {attached.map((n, i) => (
              <li key={n}>
                <button
                  type="button"
                  className="composer-picture"
                  aria-label={`Open picture ${i + 1}`}
                  onClick={() => setViewing(i)}
                  onKeyDown={(e) => {
                    if (e.key !== "Backspace" && e.key !== "Delete") return;
                    e.preventDefault();
                    removePicture(n);
                  }}
                >
                  <img src={`data:${pictures[n].media_type};base64,${pictures[n].data}`} alt="" draggable={false} />
                </button>
                <button type="button" className="composer-picture-remove" aria-label={`Remove picture ${i + 1}`} title="Remove" onClick={() => removePicture(n)}>
                  <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
                    <path d="M1.5 1.5l5 5M6.5 1.5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>
              </li>
            ))}
            {Array.from({ length: adding }, (_, i) => (
              <li key={`adding-${i}`}>
                <div className="composer-picture adding" role="img" aria-label="Adding a picture" />
              </li>
            ))}
          </ul>
        )}
        {viewing !== null &&
          createPortal(
            <PictureViewer
              pictures={attached.map((n) => ({ ...pictures[n], url: `data:${pictures[n].media_type};base64,${pictures[n].data}` }))}
              start={viewing}
              origin={(i) => thumbnails.current?.querySelectorAll<HTMLElement>("button.composer-picture")[i] ?? null}
              onClose={() => setViewing(null)}
            />,
            document.body,
          )}
        <div className="composer-line">
          {terminal && (
            <span className="terminal-prompt" aria-hidden>
              $
            </span>
          )}
          <textarea
            ref={area}
            aria-label={terminal ? "Shell command" : `Message to ${agent}`}
            spellCheck={!terminal}
            // WebKit otherwise applies macOS's "Capitalize words automatically" and autocorrect to what you type.
            autoCapitalize="off"
            autoCorrect="off"
            rows={hero ? 2 : 1}
            value={shown}
            disabled={!canType}
            placeholder={placeholder}
            onChange={(e) => {
              setNote(null);
              const at = e.target.selectionStart ?? e.target.value.length;
              // "!command" pasted into a terminal already open is that command, as it is in an empty box.
              const bangs = terminal ? e.target.value.length - e.target.value.replace(/^!+/, "").length : 0;
              if (bangs > 0) caretTo.current = Math.max(0, at - bangs);
              setText(terminal ? `!${e.target.value.slice(bangs)}` : e.target.value);
              setCaret(Math.max(0, at - bangs));
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onPaste={(e) => {
              setNote(null);
              // A big paste goes in as a placeholder (its text is kept for sending); a small one as usual.
              if (terminal) return;
              // A picture goes above the text, once it's been shrunk to send.
              const files = caps.supports_images !== false ? Array.from(e.clipboardData.files ?? []).filter((f) => f.type.startsWith("image/")) : [];
              if (files.length > 0) {
                e.preventDefault();
                void addPictures(files.map((f) => ({ name: f.name, blob: () => f })));
                return;
              }
              const pasted = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
              if (!isBigPaste(pasted)) return;
              e.preventDefault();
              const { selectionStart: from, selectionEnd: to } = e.currentTarget;
              const n = nextNumber(text, { ...queuedPastes(), ...pastes.current });
              const token = pasteToken(n, pasted);
              pastes.current = { ...pastes.current, [n]: pasted };
              caretTo.current = from + token.length;
              setText(text.slice(0, from) + token + text.slice(to));
            }}
            onCompositionStart={() => {
              composing.current = true;
              predicting.current = !imeKey.current;
            }}
            onCompositionEnd={() => {
              composing.current = false;
              predicting.current = false;
              // Enter just sent the text without the prediction; WebKit committed it anyway: empty the box again.
              if (Date.now() - declined.current < 500) setTimeout(() => setText(""));
            }}
            onKeyDown={(e) => {
              imeKey.current = e.nativeEvent.keyCode === 229;
              // A grey prediction is showing: Enter sends what you typed, without it (Tab or → is for taking it).
              if (e.key === "Enter" && !e.shiftKey && composing.current && predicting.current) {
                e.preventDefault();
                sendDeclining(e.metaKey || e.ctrlKey);
                return;
              }
              if (onMenuKey(e)) return;
              // Shift+Enter and Tab in a list line continue and indent the list (not in a terminal command).
              if (!terminal && listKey(e, composingKey(e))) return;
              // ↑ at the start of the box (or in an empty one) recalls the last prompt; ↓ goes forward again.
              if (history && !terminal && !composingKey(e) && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
                const { selectionStart: from, selectionEnd: to } = e.currentTarget;
                if (e.key === "ArrowUp" && (recall || (from === 0 && to === 0))) {
                  const older = recall ? recall.at - 1 : history.entries.length - 1;
                  if (older < 0) return;
                  e.preventDefault();
                  showRecalled(older, recall ? recall.typed : encodeDraft(text, inUse(text, pastes.current)));
                  return;
                }
                if (e.key === "ArrowDown" && recall) {
                  e.preventDefault();
                  if (recall.at + 1 < history.entries.length) showRecalled(recall.at + 1, recall.typed);
                  else restoreTyped(recall.typed);
                  return;
                }
              }
              // Escape takes back a recalled prompt, to what was being typed.
              if (e.key === "Escape" && recall) {
                e.preventDefault();
                restoreTyped(recall.typed);
                return;
              }
              // Backspace right after a placeholder takes all of it away.
              if (e.key === "Backspace" && !terminal && e.currentTarget.selectionStart === e.currentTarget.selectionEnd) {
                const token = tokenBefore(text, e.currentTarget.selectionStart);
                if (token) {
                  e.preventDefault();
                  caretTo.current = token.start;
                  setText(text.slice(0, token.start) + text.slice(token.end));
                  return;
                }
              }
              // Backspace in an empty terminal leaves it, taking the "!" away.
              if (terminal && e.key === "Backspace" && shown === "") {
                e.preventDefault();
                setText("");
                return;
              }
              // Enter sends, unless an input method (Japanese, Chinese…) is composing: then it confirms that. macOS's
              // grey inline predictions also mark the key as composing; Enter doesn't take them (Tab or → does).
              if (e.key === "Enter" && !e.shiftKey && !composingKey(e)) {
                e.preventDefault();
                // While Claude works, ⌘Enter sends like Enter (the step can't be approved until it's done).
                if ((e.metaKey || e.ctrlKey) && sendAndNext && !terminal && !running) submitAndNext();
                else submit();
              }
            }}
          />
        </div>
        {(attached.length > IMAGES_MAX || missing.length > 0 || (note && !terminal)) && (
          <span className="composer-note" role="status">
            {attached.length > IMAGES_MAX ? `${IMAGES_MAX} pictures at most. Remove ${attached.length - IMAGES_MAX} to send.` : missing.length > 0 ? `The picture for ${missing.join(" and ")} wasn't kept. Add it again.` : note}
          </span>
        )}
        <div className="composer-footer" ref={footer}>
          <div className="composer-lead">
            {!terminal && (
              <AddMenu
                disabled={!canType}
                onPictures={caps.supports_images !== false ? (files) => void addPictures(files.map((f) => ({ name: f.name, blob: () => f }))) : undefined}
                onType={typeMark}
                commands={!!caps.supports_skills}
              />
            )}
            {terminal ? (
              <span className="terminal-hint">{agent} sees the output with your next message · backspace to leave</span>
            ) : models ? (
              <ModelsPicker
                running={model ?? null}
                chosen={models.chosen}
                onChoose={models.onChoose}
                defaultModel={models.defaultModel}
                ids={models.ids}
                options={models.options}
                effort={effort && effortLevels.length > 0 ? { ...effort, levels: effortLevels } : undefined}
                presets={preset?.presets}
                preset={preset?.chosen}
                onPreset={preset?.onChoose}
                onEdit={preset?.onEdit}
                disabled={busy}
                agent={agent}
                providers={providers}
                accounts={accounts}
              />
            ) : (
              model && (
                <span className="composer-item" title="Model">
                  <span className="model-name">{model}</span>
                </span>
              )
            )}
            {permissions && onPermissionsChange && <PermissionsMenu permissions={permissions} onChange={onPermissionsChange} disabled={status === "starting"} auto={caps.supports_auto_mode} autoBypassesPermissions={!!caps.auto_bypasses_permissions} agent={agent} />}
            {permissions && workflow && onWorkflowChange && <WorkflowMenu workflow={workflow} flavour={flavour} onChange={onWorkflowChange} disabled={status === "starting"} holdsAgents={holdsAgents} />}
          </div>
          <div className="composer-end">
            {sideChatReady && (
              <button type="button" className="ghost side-chat-button" aria-label="Ask a side question" aria-expanded={asideOpen} title="Side chat: a quick question that isn't added to this chat (⌘B)" onClick={() => (asideOpen ? closeAside() : setAsideOpen(true))}>
                <SideChatIcon />
              </button>
            )}
            {usage && <ContextMeter used={usage.used} window={usage.window} running={running} lastTurnMs={usage.lastTurnMs} actions={caps.supports_skills ? usage.actions : undefined} session={usage.session} />}
            {terminal ? (
              <button className="send run" aria-label="Run" title="Run (Enter)" disabled={!canSend} onClick={submit}>
                <ArrowUpIcon />
              </button>
            ) : running ? (
              <button className="send stop" aria-label="Stop" title="Stop (⌘.)" onClick={stop}>
                <span className="stop-square" />
              </button>
            ) : (
              <>
                {status === "starting" && onCancelStart && (
                  <button className="ghost" title={`Stop starting ${agent}`} onClick={onCancelStart}>
                    Cancel
                  </button>
                )}
                {sendAndNext && (
                  <button className="ghost send-next" title="Send, then approve this step and go on (⌘Enter)" disabled={!canSend} onClick={submitAndNext}>
                    Send &amp; next
                  </button>
                )}
                <button className="send" aria-label="Send" title={sendAndNext ? "Send about this step (Enter)" : "Send (Enter)"} disabled={!canSend} onClick={submit}>
                  <ArrowUpIcon />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      {(branch || update) && (
        <div className="composer-under">
          <div className="spacer" />
          {update && <UpdateButton {...update} />}
          {branch && (
            <span className="meta-item static" title="Git branch">
              <BranchIcon />
              {branch}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
