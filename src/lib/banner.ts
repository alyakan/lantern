import type { ChatItem } from "../store";
import type { Chats } from "../sessions";
import { attentionFor, type Attention } from "./attention";
import { nodeStatus } from "./orchestraView";
import { basename } from "./diff";
import { outsideHooks } from "./hookItems";
import { wholeRequest } from "./inbox";
import { QUESTION_TOOL, readQuestions } from "./questions";
import type { Todo } from "./todos";

/**
 * A macOS notification's words. The title says what happened and in which chat, the body is one calm line (or none).
 * A banner with the `id` of one already up takes its place; those of one `group` are stacked together in Notification Center.
 */
export interface Banner {
  id: string;
  group: string;
  title: string;
  body: string;
}

const NAME_MAX = 40;
const BODY_MAX = 110;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// What a person has no use for in a banner, with the word that led to it ("merged as 4a21dedb" is "merged").
const LEAD = String.raw`(?:\b(?:as|at|in|on|to|from|commit|version)\s+)*`;
const NOISE = [
  // Addresses, and UUIDs.
  new RegExp(String.raw`${LEAD}\bhttps?:\/\/\S+`, "gi"),
  new RegExp(String.raw`${LEAD}\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b`, "gi"),
  // Commits: 7 to 40 hex digits with both a letter and a digit among them, so no word or plain number is one.
  new RegExp(String.raw`${LEAD}\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,40}\b`, "g"),
  // Versions: v0.1.42, 0.1.42 (not an address like 127.0.0.1).
  new RegExp(String.raw`${LEAD}(?<![\w.])(?:v\d+(?:\.\d+)+|\d+\.\d+\.\d+)(?:-[a-z]+(?:\.\d+)*)?(?![\w]|\.\d)`, "gi"),
  // Lantern's own numbers for threads and chats: w6, s46 (not S3), and the end of a branch's name, "-w6".
  new RegExp(String.raw`${LEAD}(?:(?<=\w)-|\b)(?:w\d+|s\d{2,})\b(?:['’]s\b)?`, "g"),
];

/** `text` with no ids, versions, links or markdown in it, as one line. */
export function quiet(text: string): string {
  let line = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]|(?<!\w)_|_(?!\w)/g, "");
  for (const noise of NOISE) line = line.replace(noise, "");
  return line
    .replace(/\(\s*[,;]?\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?)])/g, "$1")
    .replace(/([,;:])(?=[.,;:!?])/g, "")
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, "");
}

/** The first sentence of a text that has words in it, fit for a banner; "" when it has none. */
export function calmLine(text: string): string {
  let fenced = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) fenced = !fenced;
    // Code, a table's row, a rule and a page's markup are nothing to read in a banner.
    if (fenced || /^(```|~~~|\||<|[-*_]{3,}$)/.test(line)) continue;
    const plain = quiet(line.replace(/^(#+|>|[-*+]|\d+\.)\s+/, ""));
    if (!/\p{L}/u.test(plain)) continue;
    const [sentence] = plain.split(/(?<=[.!?])\s+(?=\p{Lu})/u);
    const said = sentence.replace(/(?<!\.)\.$/, "");
    // One that lost its first word starts with a capital still.
    return cut(line.startsWith(said.slice(0, 1)) ? said : said.charAt(0).toUpperCase() + said.slice(1), BODY_MAX);
  }
  return "";
}

const chatId = (slot: string) => `chat:${slot}`;
/** The one banner for chats that finished together. */
export const TOGETHER = "finished";

/** What a chat is called in a banner. One with no name yet goes by its project. */
export function bannerName(title: string, folder: string | null): string {
  const name = title === "New chat" ? "" : quiet(title);
  return cut(name || (folder ? basename(folder) : "") || "Your chat", NAME_MAX);
}

type PermissionItem = Extract<ChatItem, { type: "permission" }>;

/** The cards with something to choose, read or do: never answered from a banner. */
const READ_FIRST = ["ExitPlanMode", "Approval", "Variations", "Knobs", "Reproduce", QUESTION_TOOL];
/**
 * The longest text sure to show whole in a banner, a wide letter counting as two. macOS shows three lines of about 270 points at
 * least, and a letter takes up to about 8: this is under two full lines, which can't wrap into more than three.
 */
export const SIGHT_MAX = 64;
const WIDE = /[A-Zmw@&#+=<>~^]/g;

/**
 * What a waiting request would do, when a banner can show the whole of it: a short command, or a tool that only reads. Null for
 * anything else, which can't be allowed from a banner: Allow never approves what the banner doesn't say. (See wholeRequest: an
 * edit shows only its path, so it is never whole.) Plain characters only: others may be wider than they count, or look like these.
 * No % or backslash either: macOS may take printf escapes out of a notification's text, which would then show another command.
 */
export function atSight(item: PermissionItem): string | null {
  const whole = wholeRequest(item.toolName, item.input);
  if (whole === null) return null;
  const said = `${item.toolName === "Bash" ? "Run" : item.toolName}: ${whole}`;
  return said.length + (said.replace(/^\w+/, "").match(WIDE)?.length ?? 0) <= SIGHT_MAX && /^[ -~]+$/.test(said) && !/[%\\]/.test(said) ? said : null;
}

/**
 * The buttons on a waiting request's banner: Allow and Deny when it says all of what it would do, else only Deny. None on a card
 * with something to choose or read, nor for Lantern's own tools.
 */
export function buttonsFor(item: PermissionItem): "decide" | "deny" | null {
  if (item.decision !== null || READ_FIRST.includes(item.toolName) || item.toolName.startsWith("mcp__lantern__")) return null;
  return atSight(item) === null ? "deny" : "decide";
}

/** What a banner that is up is about, by its id: what a click or a button on it does. Forgotten once it is taken down. */
export interface BannerUp {
  /** This very posting of it: a banner replaced since, or left from before Lantern was reopened, has another. */
  token: string;
  /** The chat a click opens (null: a click only brings Lantern forward). */
  slot: string | null;
  /** The chat's news it told (session and item), or null when it isn't about the chat's latest. */
  key: string | null;
  /** The request its Allow and Deny answer. */
  ask: string | null;
  at: number;
  /** What it is about when that isn't a chat's news. */
  about?: BannerAbout;
}

/** A pull request's failed checks, or a project's to-dos (by its key) as they were when they fell due. */
export type BannerAbout = { checks: { folder: string; number: number } } | { due: { project: string; todos: Pick<Todo, "id" | "due" | "snoozed_until">[] } };

/** Whether nothing needs the user on that pull request any more. Not known (so no) while it isn't being watched. */
export function checksSettled({ folder, number }: { folder: string; number: number }, views: { folder: string; snap: { pr: { number: number } } | null; needsYou: boolean }[]): boolean {
  const its = views.filter((v) => v.folder === folder && v.snap?.pr.number === number);
  return its.length > 0 && !its.some((v) => v.needsYou);
}

/** Whether each to-do a reminder named is done, deleted, snoozed or due at another time since. `now`: the project's list. */
export function dueSettled(reminded: Pick<Todo, "id" | "due" | "snoozed_until">[], now: Todo[]): boolean {
  const when = (t: Pick<Todo, "due" | "snoozed_until">) => [t.due?.date, t.due?.time, t.snoozed_until].map((v) => v ?? "").join(" ");
  return reminded.every((r) => {
    const t = now.find((item) => item.id === r.id);
    return !t || t.done || when(t) !== when(r);
  });
}

export type BannerAction = "open" | "allow" | "deny";

/** How long after a banner is posted its Allow does nothing but open the chat: it may have replaced the one being clicked. */
export const ALLOW_SETTLE_MS = 800;

/** The chat's latest news, as `BannerUp.key` has it. */
export function newsKey(chats: Chats, slot: string): string | null {
  const s = chats.slots[slot];
  const a = s && attentionFor(s.items, s.folder, () => "");
  return a ? `${s.sessionId}:${a.key}` : null;
}

/**
 * What a click or a button on a banner does. Nothing at all when the banner isn't the one that is up, its chat is gone, or the
 * request it asked about has been answered or withdrawn: a button never acts on any other request.
 */
export function bannerDoes(up: BannerUp | undefined, token: string, action: BannerAction, chats: Chats, now: number): { open: string } | { answer: string; slot: string; allow: boolean } | null {
  if (!up || up.token !== token || !up.slot || !chats.slots[up.slot]) return null;
  if (action === "open") return { open: up.slot };
  const item = chats.slots[up.slot].items.find((it): it is PermissionItem => it.type === "permission" && it.id === up.ask);
  if (!up.ask || !item || newsKey(chats, up.slot) !== up.key) return null;
  const buttons = buttonsFor(item);
  if (!buttons || (action === "allow" && buttons !== "decide")) return null;
  if (action === "allow" && now - up.at < ALLOW_SETTLE_MS) return { open: up.slot };
  return { answer: up.ask, slot: up.slot, allow: action === "allow" };
}

/** What a tool that waits for a yes is about to do, when it is more than a banner can show whole. */
function wants(tool: string, input: unknown): string {
  const path = (input as { file_path?: unknown } | null)?.file_path;
  if (tool === "Bash") return "Wants to run a command";
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) return typeof path === "string" ? `Wants to edit ${cut(basename(path), 60)}` : "Wants to edit a file";
  if (tool === "Read") return typeof path === "string" ? `Wants to read ${cut(basename(path), 60)}` : "Wants to read a file";
  if (tool === "WebFetch" || tool === "WebSearch") return "Wants to look something up online";
  return "Wants to use a tool";
}

/** The banner for a chat's news (`a`, see attentionFor), or null when it isn't worth one: a stop is the user's own doing. */
export function chatBanner(a: Attention, items: ChatItem[], chat: { slot: string; name: string; folder: string | null }): Banner | null {
  const say = (title: string, body: string): Banner => ({ id: chatId(chat.slot), group: chat.folder ?? "chats", title, body });
  const { name } = chat;
  const last = items[items.length - 1];
  if (a.kind === "stopped") return null;
  if (a.kind === "failed") return say(`${name} ran into a problem`, last?.type === "turn" ? calmLine(last.result ?? "") : "");
  if (a.kind === "finished") {
    const answered = outsideHooks(items);
    const reply = answered.slice(answered.map((it) => it.type).lastIndexOf("user") + 1).reverse().find((it) => it.type === "assistant");
    return say(`${name} finished`, reply?.type === "assistant" ? calmLine(reply.text) : "");
  }
  if (last?.type !== "permission") return null;
  const input = (last.input ?? {}) as { plan?: unknown; steps?: unknown; action?: unknown };
  const words = (value: unknown) => (typeof value === "string" ? calmLine(value) : "");
  switch (last.toolName) {
    case "ExitPlanMode":
      return say(`${name} has a plan`, words(input.plan) || "Ready for you to read");
    case "Approval":
      return say(`${name} needs your approval`, words(input.action));
    case "Variations":
      return say(`${name} needs you`, "Pick a version");
    case "Knobs":
      return say(`${name} needs you`, "Tune the animation");
    case "Reproduce":
      return say(`${name} needs you`, "Reproduce the bug");
    case QUESTION_TOOL: {
      const questions = readQuestions(last.input);
      if (questions.length > 1) return say(`${name} has ${questions.length} questions`, calmLine(questions[0].question));
      return say(`${name} has a question`, questions.length ? calmLine(questions[0].question) : "");
    }
    default:
      return say(`${name} needs you`, atSight(last) ?? wants(last.toolName, last.input));
  }
}

/** One banner for the chats that finished at about the same time: the chat's own when it is only one. */
export function finishedBanner(list: { name: string; banner: Banner }[]): Banner | null {
  if (list.length < 2) return list[0]?.banner ?? null;
  const names = list.map((f) => f.name);
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  const group = list.every((f) => f.banner.group === list[0].banner.group) ? list[0].banner.group : "chats";
  return { id: TOGETHER, group, title: `${list.length} chats finished`, body: `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` };
}

/**
 * Whether a finished turn is only a chat taking note of its threads: Lantern started it, not the user, and other threads are
 * still at work, so it will be back. One that Lantern has paused won't, so its last turn is news.
 */
export function onlyTakingNote(chats: Chats, slot: string): boolean {
  const s = chats.slots[slot];
  if (!s || s.autoPaused) return false;
  const prompt = s.items.filter((it) => it.type === "user").pop();
  if (prompt?.type !== "user" || !prompt.auto || prompt.click) return false;
  return Object.entries(chats.agents).some(([thread, a]) => a.parent === slot && !!chats.slots[thread] && nodeStatus(chats.slots[thread]) === "working");
}

/** A pull request's failed checks. `name`: the chat it belongs to, or the project. */
export function checksBanner(folder: string, number: number, name: string, failed: string[]): Banner {
  const names = failed.map(quiet).filter(Boolean);
  const body = failed.length === 0 ? "" : names.length === failed.length && failed.length <= 2 ? `${cut(names.join(" and "), BODY_MAX)} didn't pass` : `${failed.length} checks didn't pass`;
  return { id: `checks:${folder}:${number}`, group: folder, title: `Checks failed for ${name}`, body };
}

/** A project's to-dos that are due. Their words are the user's own, so they stay as they are. */
export function dueBanner(folder: string, todos: { id: string; title: string }[]): Banner {
  const project = basename(folder);
  if (todos.length === 1) return { id: `todo:${todos[0].id}`, group: folder, title: cut(todos[0].title, BODY_MAX), body: `Due in ${project}` };
  return { id: `todos:${folder}`, group: folder, title: `${todos.length} to-dos are due`, body: project };
}
