/** What the phone remembers about how Home looks, on this phone only (the Keychain or Keystore, like everything else it keeps). */
import * as SecureStore from "expo-secure-store";
import type { RemotePermissions } from "./protocol/generated/RemotePermissions";
import { DEFAULT_THEME, isThemeChoice, type ThemeChoice } from "./ui/theme";
import type { Grouping } from "./view/home";
import { NOTES_UNREADABLE } from "./whatsNew";
import { known } from "./prefsKnown";

const KEY = "lantern.home-grouping";
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** How Home lists the chats; the recent-first list when nothing was chosen or it can't be read. */
export async function loadGrouping(): Promise<Grouping> {
  let g: Grouping;
  try {
    g = (await SecureStore.getItemAsync(KEY, OPTIONS)) === "project" ? "project" : "recent";
  } catch {
    g = "recent";
  }
  return (known.grouping = g);
}


const TAB_KEY = "lantern.tab";

/** The phone's tabs: the chats, Your work, and Insights. */
export type Tab = "chats" | "work" | "insights";

/** The tab the phone was last on; the chats when nothing was chosen or it can't be read. */
export async function loadTab(): Promise<Tab> {
  let t: Tab;
  try {
    const tab = await SecureStore.getItemAsync(TAB_KEY, OPTIONS);
    t = tab === "work" || tab === "insights" ? tab : "chats";
  } catch {
    t = "chats";
  }
  return (known.tab = t);
}

export async function saveTab(tab: Tab): Promise<void> {
  known.tab = tab;
  try {
    await SecureStore.setItemAsync(TAB_KEY, tab, OPTIONS);
  } catch {
    // Not remembered: it holds until the app closes.
  }
}

export async function saveGrouping(g: Grouping): Promise<void> {
  known.grouping = g;
  try {
    await SecureStore.setItemAsync(KEY, g, OPTIONS);
  } catch {
    // Not remembered: Home is as it was chosen until the app closes.
  }
}

const WORK_GROUP_KEY = "lantern.work-grouping";

/** How the Work tab groups where things stand: by feature, by project or not at all; "auto" (feature with Linear, else project) until chosen. */
export async function loadWorkGrouping(): Promise<"auto" | "feature" | "project" | "none"> {
  try {
    const g = await SecureStore.getItemAsync(WORK_GROUP_KEY, OPTIONS);
    return g === "feature" || g === "project" || g === "none" ? g : "auto";
  } catch {
    return "auto";
  }
}

export async function saveWorkGrouping(g: "feature" | "project" | "none"): Promise<void> {
  try {
    await SecureStore.setItemAsync(WORK_GROUP_KEY, g, OPTIONS);
  } catch {
    // Not remembered: it holds until the app closes.
  }
}

const FOLDED_KEY = "lantern.home-folded";
/** How many folded projects are remembered (the newest folded): the stored value stays small. */
export const FOLDED_KEPT = 40;

/** The projects folded away in Home's project cards, by name; none when nothing was folded or it can't be read. */
export async function loadFolded(): Promise<string[]> {
  let f: string[];
  try {
    const raw: unknown = JSON.parse((await SecureStore.getItemAsync(FOLDED_KEY, OPTIONS)) ?? "[]");
    f = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string").slice(-FOLDED_KEPT) : [];
  } catch {
    f = [];
  }
  return (known.folded = f);
}

export async function saveFolded(projects: string[]): Promise<void> {
  known.folded = projects.slice(-FOLDED_KEPT);
  try {
    await SecureStore.setItemAsync(FOLDED_KEY, JSON.stringify(projects.slice(-FOLDED_KEPT)), OPTIONS);
  } catch {
    // Not remembered: the cards are as they were left until the app closes.
  }
}

const PINNED_KEY = "lantern.sidebar-pinned";

/**
 * Whether a tablet keeps the chats beside the chat (pinned), slides them in when asked and away once a chat is chosen (not
 * pinned), or was never told (null): then the window decides, as iPadOS shows its sidebar beside the content sideways and puts
 * it away upright.
 */
export async function loadSidebarPinned(): Promise<boolean | null> {
  try {
    const saved = await SecureStore.getItemAsync(PINNED_KEY, OPTIONS);
    return saved === null ? null : saved === "1";
  } catch {
    // Unreadable is not a choice either way: the window decides, and nothing was pinned away for good.
    return null;
  }
}

export async function saveSidebarPinned(pinned: boolean): Promise<void> {
  try {
    await SecureStore.setItemAsync(PINNED_KEY, pinned ? "1" : "0", OPTIONS);
  } catch {
    // Not remembered: it holds until the app closes.
  }
}

const CHANGES_SHARE_KEY = "lantern.changes-share";

/** The share of a tablet's width the Changes pane was last dragged to beside the chat; null when it never was. */
export async function loadChangesShare(): Promise<number | null> {
  try {
    const n = Number(await SecureStore.getItemAsync(CHANGES_SHARE_KEY, OPTIONS));
    return Number.isFinite(n) && n > 0 && n < 1 ? n : null;
  } catch {
    return null;
  }
}

export async function saveChangesShare(share: number): Promise<void> {
  try {
    await SecureStore.setItemAsync(CHANGES_SHARE_KEY, share.toFixed(3), OPTIONS);
  } catch {
    // Not remembered: it holds until the app closes.
  }
}

const NOTES_KEY = "lantern.notes-seen";

/**
 * The build whose "What's new" was shown last on this phone (its `notesId`: version and build); null when none was (nothing
 * kept yet). A store that can't be read counts as everything shown, so it never makes the notes come back at every launch.
 */
export async function loadNotesSeen(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(NOTES_KEY, OPTIONS);
  } catch {
    return NOTES_UNREADABLE;
  }
}

export async function saveNotesSeen(id: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(NOTES_KEY, id, OPTIONS);
  } catch {
    // Not remembered: they may show once more at the next launch.
  }
}

const SEEN_KEY = "lantern.chats-seen";
/** How many chats' last-seen marks are kept: the stored value stays small (a chat that is closed has its mark dropped too). */
export const SEEN_KEPT = 60;

/** Where each chat stood (the Mac's `active_at`) when this phone last showed it; null when nothing was kept yet (the first launch). */
export async function loadSeen(): Promise<Record<string, number> | null> {
  try {
    const raw = await SecureStore.getItemAsync(SEEN_KEY, OPTIONS);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, number] => typeof e[1] === "number"));
  } catch {
    return null;
  }
}

export async function saveSeen(seen: Record<string, number>): Promise<void> {
  try {
    const newest = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, SEEN_KEPT);
    await SecureStore.setItemAsync(SEEN_KEY, JSON.stringify(Object.fromEntries(newest)), OPTIONS);
  } catch {
    // Not remembered: they hold until the app closes.
  }
}

const NEW_CHAT_PERMISSIONS_KEY = "lantern.new-chat-permissions";

/** Ask or Auto, as the last chat this phone started was started with (in any project); Ask when none was, or it can't be read. */
export async function loadNewChatPermissions(): Promise<RemotePermissions> {
  try {
    return (await SecureStore.getItemAsync(NEW_CHAT_PERMISSIONS_KEY, OPTIONS)) === "auto" ? "auto" : "ask";
  } catch {
    return "ask";
  }
}

export async function saveNewChatPermissions(p: RemotePermissions): Promise<void> {
  try {
    await SecureStore.setItemAsync(NEW_CHAT_PERMISSIONS_KEY, p, OPTIONS);
  } catch {
    // Not remembered: the next chat starts on Ask.
  }
}

const VOICE_KEY = "lantern.voice-engine";

/**
 * What turns speech into text in the message box: iOS 26's speech model on the phone ("model"), or Apple's speech service
 * ("server", the older recognizer let go to Apple's servers). The model when nothing was chosen or it can't be read.
 */
export type VoiceEngine = "model" | "server";

/** The choice made while the app is open, so it holds even when the store can't keep it. */
let voiceChosen: VoiceEngine | null = null;

export async function loadVoiceEngine(): Promise<VoiceEngine> {
  if (voiceChosen) return voiceChosen;
  try {
    return (await SecureStore.getItemAsync(VOICE_KEY, OPTIONS)) === "server" ? "server" : "model";
  } catch {
    return "model";
  }
}

export async function saveVoiceEngine(engine: VoiceEngine): Promise<void> {
  voiceChosen = engine;
  try {
    await SecureStore.setItemAsync(VOICE_KEY, engine, OPTIONS);
  } catch {
    // Not remembered: it holds until the app closes.
  }
}

/** For tests: forgets the choice made while the app is open. */
export const resetVoiceChoice = () => void (voiceChosen = null);

const THEME_KEY = "lantern.theme";

/** The theme this phone draws in; it is Saffron & Ink when none was chosen, or it can't be read. */
export async function loadTheme(): Promise<ThemeChoice> {
  try {
    const saved = await SecureStore.getItemAsync(THEME_KEY, OPTIONS);
    return isThemeChoice(saved) ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export async function saveTheme(theme: ThemeChoice): Promise<void> {
  try {
    await SecureStore.setItemAsync(THEME_KEY, theme, OPTIONS);
  } catch {
    // Not remembered: the theme holds until the app closes.
  }
}

const LAST_PROJECT_KEY = "lantern.last-project";

/** The project (its folder) this phone last started a chat in: a new chat starts there unless its words name another. */
export async function loadLastProject(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(LAST_PROJECT_KEY, OPTIONS);
  } catch {
    return null;
  }
}

export async function saveLastProject(project: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(LAST_PROJECT_KEY, project, OPTIONS);
  } catch {
    // Not remembered: the Mac's first is picked next time.
  }
}
