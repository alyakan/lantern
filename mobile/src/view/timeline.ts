/**
 * A chat as the phone draws it: the reducer's items, with each run of steps folded into one row of chips, and each
 * Step-by-step page marked live when it is the one that can still be answered.
 */
import type { Item } from "../sync/reducer";
import { livePage, readPage, type Page } from "./pages";

export interface StepChip {
  key: string;
  label: string;
  tone: "plain" | "ok" | "bad";
  /** The files an edit chip stands for: a tap lists their diffs. */
  files?: string[];
  /** What a grouped chip stands for ("Ran 5 commands"): a tap lists them, one line each. */
  items?: { text: string; bad: boolean; /** The step's id, to ask what it printed. */ id: string }[];
  /** One of its steps is still going (a spinner shows on it). */
  running?: boolean;
}

export type Row =
  | { key: string; kind: "user"; item: Extract<Item, { kind: "user" }>; /** Its time is shown: the first message of its day, or one a while after the one before. */ showTime: boolean }
  | { key: string; kind: "assistant"; item: Extract<Item, { kind: "assistant" }>; /** The files its turn edited: a path in the words that names one opens its diff. */ files: string[] }
  | { key: string; kind: "page"; item: Extract<Item, { kind: "assistant" }>; page: Page; live: boolean; /** The files its turn edited (a Build step's): named in its words, each is a link to its change. */ files: string[] }
  | { key: string; kind: "summary"; item: Extract<Item, { kind: "assistant" }>; chips: StepChip[]; durationMs: number | null; files: string[]; /** What the turn did, in numbers: its pill and the sheet it opens. */ result: TurnResult }
  | { key: string; kind: "steps"; chips: StepChip[]; /** What it did and said, in the order it happened: what the Activity sheet lists. */ entries: ActivityEntry[]; /** How long the turn took, when it ended and this is its last row of steps ("42 s"). */ took: string | null; /** What the agent (Claude, Codex, Gemini…) said between these steps, folded into them (see `foldedNotes`). */ notes: string[]; /** The files its turn edited: a path in the notes that names one opens its diff. */ files: string[] }
  | { key: string; kind: "prompt"; item: Extract<Item, { kind: "prompt" }> }
  | { key: string; kind: "desktop"; item: Extract<Item, { kind: "desktop" }> }
  | { key: string; kind: "turn"; item: Extract<Item, { kind: "turn" }> }
  | { key: string; kind: "shell"; item: Extract<Item, { kind: "shell" }> }
  /** Where the conversation was compacted (or is being, while it runs). */
  | { key: string; kind: "compact"; item: Extract<Item, { kind: "compact" }> }
  /** Where a new day starts: "Today", "Yesterday", "Mon 26 Oct". */
  | { key: string; kind: "day"; label: string }
  /** What the user's post-hook made Claude say and do, folded: the hook's words, its last line, and its steps. */
  | { key: string; kind: "hook"; text: string; said: string; chips: StepChip[]; going: boolean };

type Step = Extract<Item, { kind: "step" }>;

/** The tools that change a file (their lines come once the change is made). */
const EDIT_TOOLS = ["Edit", "MultiEdit", "Write", "NotebookEdit"];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** One row of chips for a run of steps. */
export function stepChips(steps: Step[]): StepChip[] {
  const chips: StepChip[] = [];
  const going = (of: Step[]) => (of.some((s) => !s.done) ? { running: true } : {});
  const named = (...names: string[]) => steps.filter((s) => names.includes(s.name));
  const reads = named("Read");
  if (reads.length) chips.push({ key: "read", label: `Read ${plural(reads.length, "file")}`, tone: "plain", ...going(reads) });
  const searches = named("Grep", "Glob", "WebSearch", "WebFetch");
  if (searches.length) chips.push({ key: "search", label: searches.every((s) => s.name.startsWith("Web")) ? `Looked up ${plural(searches.length, "page")}` : `Searched ${plural(searches.length, "time")}`, tone: "plain", ...going(searches) });

  // An edit still going has no lines yet: it is the edits chip already, spinning, not "another tool" that later turns into one.
  const editing = steps.filter((s) => EDIT_TOOLS.includes(s.name) && !s.edits.length && !s.done);
  const edits = new Map<string, { added: number; removed: number }>();
  for (const s of steps) for (const e of s.edits) edits.set(e.path, { added: (edits.get(e.path)?.added ?? 0) + e.added, removed: (edits.get(e.path)?.removed ?? 0) + e.removed });
  if (edits.size) {
    const [added, removed] = [...edits.values()].reduce<[number, number]>(([a, r], e) => [a + e.added, r + e.removed], [0, 0]);
    chips.push({ key: "edits", label: `Edited ${plural(edits.size, "file")} +${added} −${removed}`, tone: "plain", files: [...edits.keys()], ...going([...steps.filter((s) => s.edits.length), ...editing]) });
  } else if (editing.length) chips.push({ key: "edits", label: `Editing ${plural(editing.length, "file")}`, tone: "plain", running: true });

  const tested = steps.filter((s) => s.tests);
  if (tested.length) {
    const t = tested.reduce((n, s) => ({ passed: n.passed + s.tests!.passed, failed: n.failed + s.tests!.failed }), { passed: 0, failed: 0 });
    chips.push(t.failed > 0 ? { key: "tests", label: `${t.failed} failed, ${t.passed} passed`, tone: "bad" } : { key: "tests", label: `${plural(t.passed, "test")} passed`, tone: "ok" });
  }

  // What is left is grouped by kind, as the desktop's summary line is ("Ran 5 commands, used 2 skills"), each group
  // opening to its steps.
  const rest = steps.filter((s) => !s.tests && !s.edits.length && !editing.includes(s) && !["Read", "Grep", "Glob", "WebSearch", "WebFetch"].includes(s.name));
  const group = (key: string, label: string, of: Step[], line: (s: Step) => string) => {
    if (of.length) chips.push({ key, label, tone: "plain", items: of.map((s) => ({ text: clip(line(s), 200), bad: s.isError, id: s.id })), ...going(of) });
  };
  const commands = rest.filter((s) => s.name === "Bash" || s.name === "BashOutput");
  group("run", `Ran ${plural(commands.length, "command")}`, commands, (s) => s.summary || "a command");
  const skills = rest.filter((s) => s.name === "Skill");
  group("skill", `Used ${plural(skills.length, "skill")}`, skills, (s) => s.summary || "a skill");
  const helpers = rest.filter((s) => s.name === "Agent" || s.name === "Task");
  group("agent", `Ran ${plural(helpers.length, "subagent")}`, helpers, (s) => s.summary || "a subagent");
  const advised = rest.filter((s) => s.name === "advisor");
  group("advisor", advised.length === 1 ? "Consulted the advisor" : `Consulted the advisor ${advised.length} times`, advised, (s) => s.summary || "the advisor");
  const servers = new Map<string, Step[]>();
  for (const s of rest) {
    const m = /^mcp__(.+?)__(.+)$/.exec(s.name);
    if (m) servers.set(m[1], [...(servers.get(m[1]) ?? []), s]);
  }
  for (const [server, of] of servers) {
    const name = server.replace(/^claude_ai_/, "").replace(/_/g, " ");
    group(`mcp-${server}`, `Used ${name.charAt(0).toUpperCase()}${name.slice(1)}${of.length === 1 ? "" : ` ${of.length} times`}`, of, (s) => `${s.name.replace(/^mcp__.+?__/, "").replace(/_/g, " ")}${s.summary ? ` ${s.summary}` : ""}`);
  }
  const grouped = new Set([...commands, ...skills, ...helpers, ...advised, ...[...servers.values()].flat()]);
  const other = rest.filter((s) => !grouped.has(s));
  group("other", `Used ${plural(other.length, "other tool")}`, other, (s) => (s.name ? `${s.name}${s.summary ? ` ${s.summary}` : ""}` : "A step"));
  const failed = steps.filter((s) => s.isError);
  if (failed.length) chips.push({ key: "failed", label: `${plural(failed.length, "step")} failed`, tone: "bad" });
  return chips;
}

/** What an Activity sheet filters by: the kinds of thing a run of steps did or said. */
export type ActivityGroup = "read" | "search" | "edit" | "run" | "test" | "other";

/** One line of the Activity sheet: a step, or something the agent said between steps, in the order they happened. */
export type ActivityEntry =
  | {
      key: string;
      kind: "step";
      /** The step's id, to ask what it printed. */
      id: string;
      group: ActivityGroup;
      text: string;
      bad: boolean;
      running: boolean;
      /** The Mac can say what it printed (a command, a skill, a subagent, the advisor, an MCP tool: not "another tool"). */
      outputs: boolean;
      /** The files an edit changed: a tap opens their diffs. */
      files: string[];
      added: number;
      removed: number;
    }
  | { key: string; kind: "note"; text: string };

const SEARCH_TOOLS = ["Grep", "Glob", "WebSearch", "WebFetch"];

/** A step as one line of the Activity sheet. */
export function stepEntry(s: Step): ActivityEntry {
  const group: ActivityGroup = s.tests ? "test" : s.edits.length || EDIT_TOOLS.includes(s.name) ? "edit" : s.name === "Read" ? "read" : SEARCH_TOOLS.includes(s.name) ? "search" : s.name === "Bash" || s.name === "BashOutput" ? "run" : "other";
  const verb = { read: "Read", search: "Searched", edit: s.edits.some((e) => e.created) ? "Created" : "Edited", run: "Ran", test: "Ran", other: "" }[group];
  const what = group === "edit" && s.edits.length ? s.edits.map((e) => e.path.split("/").pop() ?? e.path).join(", ") : s.summary;
  const text = group === "other" ? (s.name ? `${s.name.replace(/^mcp__.+?__/, "").replace(/_/g, " ")}${s.summary ? ` ${s.summary}` : ""}` : "A step") : `${verb} ${what}`.trim();
  return {
    key: s.id,
    kind: "step",
    id: s.id,
    group,
    text: clip(text, 200),
    bad: s.isError || (s.tests?.failed ?? 0) > 0,
    running: !s.done,
    outputs: group === "run" || group === "test" || ["Skill", "Agent", "Task", "advisor"].includes(s.name) || /^mcp__.+?__/.test(s.name),
    files: s.edits.map((e) => e.path),
    added: s.edits.reduce((n, e) => n + e.added, 0),
    removed: s.edits.reduce((n, e) => n + e.removed, 0),
  };
}

/** What a chip says first when a turn's line has room for only three: what went wrong, what changed, what ran, then the looking around. */
const CHIP_RANK = ["failed", "edits", "run", "tests", "skill", "agent", "advisor", "other", "read", "search"];
const rankOf = (c: StepChip) => {
  const r = CHIP_RANK.indexOf(c.key.startsWith("mcp-") ? "other" : c.key);
  return c.key === "tests" && c.tone === "bad" ? -1 : r === -1 ? CHIP_RANK.length : r;
};

/**
 * A run of steps as the one quiet line that stands for it ("Edited 3 files, ran 12 commands and 4 more"): the three that matter
 * most, and how many are left. `bad` when something in it failed (the line's glyph turns red); `running` while a step still goes.
 */
export function activityLine(chips: StepChip[]): { text: string; bad: boolean; running: boolean } {
  const ranked = [...chips].sort((a, b) => rankOf(a) - rankOf(b));
  // An edits chip says how much changed after its count ("+24 −2"): the line leaves that to the sheet.
  const label = (c: StepChip) => c.label.replace(/\s[+−]\d.*$/, "");
  const head = ranked.slice(0, 3).map((c, i) => (i === 0 ? label(c) : label(c).charAt(0).toLowerCase() + label(c).slice(1)));
  const left = ranked.length - head.length;
  const text = head.length === 0 ? "Worked" : left > 0 ? `${head.join(", ")} and ${left} more` : head.length > 1 ? `${head.slice(0, -1).join(", ")} and ${head[head.length - 1]}` : head[0];
  return { text, bad: chips.some((c) => c.tone === "bad"), running: chips.some((c) => c.running) };
}

/** What a turn did, in numbers: its tests (all its runs added up, the last run's command) and each file it changed. */
export interface TurnResult {
  tests: { passed: number; failed: number; skipped: number; command: string } | null;
  files: { path: string; added: number; removed: number; created: boolean }[];
}

/** A turn's steps as its result: the tests it ran and the files it changed, in the order it first touched them. */
export function turnResult(steps: Step[]): TurnResult {
  const tested = steps.filter((s) => s.tests);
  const tests = tested.length
    ? tested.reduce((t, s) => ({ passed: t.passed + s.tests!.passed, failed: t.failed + s.tests!.failed, skipped: t.skipped + s.tests!.skipped, command: s.summary || t.command }), { passed: 0, failed: 0, skipped: 0, command: "" })
    : null;
  const files = new Map<string, TurnResult["files"][number]>();
  for (const s of steps)
    for (const e of s.edits) {
      const had = files.get(e.path);
      files.set(e.path, { path: e.path, added: (had?.added ?? 0) + e.added, removed: (had?.removed ?? 0) + e.removed, created: (had?.created ?? false) || e.created });
    }
  return { tests, files: [...files.values()] };
}

/** What of a turn's work a summary card says (the rest is in the steps above it). */
const SUMMARY_CHIPS = ["edits", "run", "tests", "failed"];

/**
 * A turn's closing message is a summary when the turn did real work (three steps, or any edit) and the message says
 * something (a few sentences, or a list): the card it is shown as carries what the turn did, in its chips. Null for an
 * ordinary message, one still streaming, or one a turn didn't end on.
 */
export function summaryOf(items: Item[], i: number): { chips: StepChip[]; durationMs: number | null; result: TurnResult } | null {
  const item = items[i];
  if (item?.kind !== "assistant" || item.streaming) return null;
  let j = i + 1;
  while (j < items.length && items[j].kind === "step") j++;
  const end = items[j];
  if (end?.kind !== "turn" || end.isError) return null;
  let from = i;
  while (from > 0 && items[from - 1].kind !== "user" && items[from - 1].kind !== "turn") from--;
  const steps = items.slice(from, j).filter((it): it is Step => it.kind === "step");
  const text = item.text.trim();
  const worked = steps.length >= 3 || steps.some((s) => s.edits.length > 0);
  const says = text.length >= 160 || /^\s*(?:[-*•]|\d+[.)])\s/m.test(text);
  if (!worked || !says) return null;
  return { chips: stepChips(steps).filter((c) => SUMMARY_CHIPS.includes(c.key)), durationMs: end.durationMs, result: turnResult(steps) };
}

/** The shortest message said between steps that stays in the conversation (see `important`); the same as the Mac's. */
export const KEPT_MESSAGE_CHARS = 280;

/**
 * Whether something the agent says between its steps is a message for the user (a finding, a status, what it needs), not a note
 * on what it does next: a long one, or one with a list or a heading. As the Mac's `important` (src/lib/activity.ts).
 */
export function important(text: string): boolean {
  const t = text.trim();
  return t.length >= KEPT_MESSAGE_CHARS || /^\s*([-*+]|\d+[.)]|#{1,6})\s+\S/m.test(t);
}

/**
 * The places of the messages folded into the steps around them, as the Mac folds a turn's work into one line: a note said
 * after the turn's first step and before its last. Its opening words, its reply (the last message, when none came after
 * the steps), an important message and a Step-by-step page stay where they were said.
 */
export function foldedNotes(items: Item[]): Set<number> {
  const out = new Set<number>();
  let from = 0;
  const close = (to: number) => {
    const at = (kind: Item["kind"]) => items.slice(from, to).flatMap((it, k) => (it.kind === kind ? [from + k] : []));
    const steps = at("step");
    const said = at("assistant");
    if (steps.length) {
      const [first, last] = [steps[0], steps[steps.length - 1]];
      const reply = said.some((i) => i > last) ? -1 : (said.at(-1) ?? -1);
      for (const i of said) {
        const it = items[i] as Extract<Item, { kind: "assistant" }>;
        if (i > first && i < last && i !== reply && !it.streaming && !important(it.text) && !readPage(it.text)) out.add(i);
      }
    }
    from = to;
  };
  // A turn ends at its end or (a chat replayed from its transcript has no turn ends) at the next message.
  items.forEach((it, i) => {
    if (it.kind === "user") close(i);
    else if (it.kind === "turn") close(i + 1);
  });
  close(items.length);
  return out;
}

/** What a post-hook made Claude say and do, kept apart from the turn it followed. */
interface HookRun {
  id: string;
  text: string;
  steps: Step[];
  said: string[];
  /** No turn's end has come after it yet. */
  going: boolean;
}

/**
 * The items with what each post-hook made Claude say and do taken out (its words and steps, up to the end of the turn), and where
 * each hook's row goes: before the item at that place in what is left (the turn's end), or at the end while it is still going.
 */
function apart(items: Item[]): { main: Item[]; hooks: Map<number, HookRun> } {
  const main: Item[] = [];
  const hooks = new Map<number, HookRun>();
  let run: HookRun | null = null;
  for (const it of items) {
    if (it.kind === "hook") {
      if (run) hooks.set(main.length, { ...run, going: false });
      run = { id: it.id, text: it.text, steps: [], said: [], going: true };
      continue;
    }
    if (run && it.kind === "step") {
      run.steps.push(it);
      continue;
    }
    if (run && it.kind === "assistant") {
      run.said.push(it.text);
      continue;
    }
    // The hook is over at its turn's end, or (a chat replayed from its transcript has no turn ends) at the next message: not one
    // this phone is still sending, which may be typed while the hook runs.
    if (run && (it.kind === "turn" || (it.kind === "user" && !it.sending))) {
      hooks.set(main.length, { ...run, going: false });
      run = null;
    }
    main.push(it);
  }
  if (run) hooks.set(main.length, run);
  return { main, hooks };
}

/** The last line of what was said that is words: a hook's row says it ("The brain is updated."). */
export function lastLine(text: string): string {
  // Words only: not an empty line, a code fence, or the code inside one.
  let fenced = false;
  const lines: string[] = [];
  for (const l of text.split("\n").map((x) => x.trim())) {
    if (l.startsWith("```")) fenced = !fenced;
    else if (!fenced && l) lines.push(l);
  }
  return clip((lines.at(-1) ?? "").replace(/^[#>*\-\s]+/, "").replace(/[*`]/g, ""), 120);
}

const DAY = 86_400_000;
/** How long after the message before a message's time is shown again. */
export const TIME_GAP_MS = 10 * 60_000;

/** "Today", "Yesterday", "Mon 26 Oct" (and the year, for another year's). */
export function dayLabel(at: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) return "Today";
  if (day(at) === day(now - DAY)) return "Yesterday";
  const d = new Date(at);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/** How long a turn took, as a chip row ends with it: "42 s", "1 min 12 s". */
export function tookOf(durationMs: number | null): string | null {
  if (!durationMs) return null;
  const s = Math.round(durationMs / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** No files: the same list every time, so a row with none is not drawn again as words stream in. */
const NO_FILES: string[] = [];
/** Lists of files already made, by what is in them: the same files are the same list, for the same reason. */
const fileLists = new Map<string, string[]>();
function sameList(files: string[]): string[] {
  if (files.length === 0) return NO_FILES;
  const key = files.join("\n");
  const known = fileLists.get(key);
  if (known) return known;
  if (fileLists.size > 500) fileLists.clear();
  fileLists.set(key, files);
  return files;
}

/** The files each turn edited, by the place in `items` of each of its items. */
function filesByItem(items: Item[]): string[][] {
  const out: string[][] = [];
  let from = 0;
  const close = (to: number) => {
    const files = sameList([...new Set(items.slice(from, to).flatMap((it) => (it.kind === "step" ? it.edits.map((e) => e.path) : [])))]);
    for (let k = from; k < to; k++) out[k] = files;
    from = to;
  };
  items.forEach((it, i) => {
    if (it.kind === "user" && i > from) close(i);
  });
  close(items.length);
  return out;
}

export function timeline(all: Item[], now = Date.now(), working = false): Row[] {
  const { main: items, hooks } = apart(all);
  const files = filesByItem(items);
  const folded = foldedNotes(items);
  const rows: Row[] = [];
  let run: Step[] = [];
  let notes: string[] = [];
  let entries: ActivityEntry[] = [];
  let noteFiles = NO_FILES;
  // Where the current turn's rows start (after its user row), the last day said and the last message's time.
  let turnStart = 0;
  let lastDay: string | null = null;
  let lastAt: number | null = null;
  const endRun = () => {
    // Notes with no steps yet (a prompt came between) wait for the steps after them.
    if (!run.length) return;
    rows.push({ key: `steps-${run[0].id}`, kind: "steps", chips: stepChips(run), entries, took: null, notes, files: noteFiles });
    run = [];
    notes = [];
    entries = [];
    noteFiles = NO_FILES;
  };
  const hookAt = (i: number) => {
    const h = hooks.get(i);
    if (!h) return;
    endRun();
    const said = h.said.join("\n\n");
    // Still going only while the chat works: a replayed chat's last hook has no end, and is long over.
    rows.push({ key: `hk-${h.id}`, kind: "hook", text: h.text, said, chips: stepChips(h.steps), going: h.going && working });
  };
  items.forEach((item, i) => {
    hookAt(i);
    if (item.kind === "step") {
      entries.push(stepEntry(item));
      return void run.push(item);
    }
    // A note between steps goes with them, and the steps on either side of it stay one row.
    if (item.kind === "assistant" && folded.has(i)) {
      noteFiles = files[i] ?? NO_FILES;
      entries.push({ key: `n-${item.id}`, kind: "note", text: item.text });
      return void notes.push(item.text);
    }
    endRun();
    switch (item.kind) {
      case "user": {
        let showTime = false;
        if (item.at !== null) {
          const day = new Date(item.at).toDateString();
          // A new day: said once, above its first message (the first of all only when it isn't today, where it goes without saying).
          if (day !== lastDay && (lastDay !== null || day !== new Date(now).toDateString())) rows.push({ key: `day-${day}`, kind: "day", label: dayLabel(item.at, now) });
          showTime = day !== lastDay || lastAt === null || item.at - lastAt > TIME_GAP_MS;
          lastDay = day;
          lastAt = item.at;
        }
        rows.push({ key: `u-${item.id}`, kind: "user", item, showTime });
        turnStart = rows.length;
        return;
      }
      case "assistant": {
        const page = readPage(item.text);
        if (page && !item.streaming) return void rows.push({ key: `a-${item.id}`, kind: "page", item, page, live: livePage(items, i), files: files[i] ?? NO_FILES });
        const summary = summaryOf(items, i);
        if (summary) return void rows.push({ key: `a-${item.id}`, kind: "summary", item, ...summary, files: files[i] ?? NO_FILES });
        return void rows.push({ key: `a-${item.id}`, kind: "assistant", item, files: files[i] ?? NO_FILES });
      }
      case "prompt":
        return void rows.push({ key: `p-${item.id}`, kind: "prompt", item });
      case "desktop":
        return void rows.push({ key: `d-${item.id}`, kind: "desktop", item });
      case "turn": {
        // A turn that ended well says how long it took where its work already is: the summary card has it, or the last row of steps
        // ends with it. Only a turn with neither (a quick answer) keeps a line of its own; an error's does, and so does a stop's.
        if (!item.isError && !item.stopped) {
          const own = rows.slice(turnStart).filter((r) => r.kind !== "hook");
          if (own.some((r) => r.kind === "summary")) return;
          const lastSteps = [...own].reverse().find((r) => r.kind === "steps");
          if (lastSteps && lastSteps.kind === "steps") {
            lastSteps.took = tookOf(item.durationMs);
            return;
          }
        }
        return void rows.push({ key: `t-${item.id}`, kind: "turn", item });
      }
      case "shell":
        return void rows.push({ key: `sh-${item.id}`, kind: "shell", item });
      case "compact":
        return void rows.push({ key: `c-${item.id}`, kind: "compact", item });
    }
  });
  endRun();
  hookAt(items.length);
  return rows;
}

/** A turn's end in a few words: "3 s", "1 min 12 s", or what went wrong. */
export function turnLine(t: Extract<Item, { kind: "turn" }>): { text: string; bad: boolean } {
  // The person's own Stop: what the interrupt left (an "interrupted" error result) says the stop, not a failure.
  if (t.stopped) return { text: "Stopped", bad: false };
  if (t.isError) return { text: t.result ? `Stopped with an error: ${clip(t.result, 80)}` : "Stopped with an error", bad: true };
  const s = Math.round((t.durationMs ?? 0) / 1000);
  if (!t.durationMs) return { text: "Finished", bad: false };
  return { text: s < 60 ? `Finished in ${s} s` : `Finished in ${Math.floor(s / 60)} min ${s % 60} s`, bad: false };
}

/** Whether two rows (or anything in them) say the same: the same object, or the same plain fields all the way down. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** The rows, with each one that says what it said last time kept as last time's object: the rows are memoised, so only those that
 * changed (the answer growing as its words stream in) are drawn again, not every summary, page and row of steps above it. */
export function keepSame(before: Row[], rows: Row[]): Row[] {
  if (before.length === 0) return rows;
  const old = new Map(before.map((r) => [r.key, r]));
  let changed = rows.length !== before.length;
  const out = rows.map((r, i) => {
    const was = old.get(r.key);
    const kept = was && same(was, r) ? was : r;
    if (kept !== before[i]) changed = true;
    return kept;
  });
  // Nothing changed at all: the same list, so the list isn't told it has new rows.
  return changed ? out : before;
}
