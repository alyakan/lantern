/**
 * A project's pull requests, as its chats' Pull requests tab shows them (pulls.rs on the Mac): yours first, a stack as one row
 * that opens to its pull requests, then the ones whose review you are asked for. Each says one thing, the most pressing: what
 * blocks it, what waits on you, or where it is. A button hands a step to a chat as a message; nothing runs from here.
 */
import type { ProjectPulls, PullInfo } from "../types";

export type PullTone = "bad" | "you" | "wait" | "ready" | "quiet";

/** A step a chat is handed. `branches`: where it is done (a chat on one of them gets it). `onBranch`: it changes the branch. */
export interface PullAct {
  kind: "conflicts" | "rebase" | "changes" | "threads" | "checks" | "merge" | "review";
  button: string;
  /** Said on the button's tooltip and on the card the chat's message is in. */
  what: string;
  numbers: number[];
  branches: string[];
  onBranch: boolean;
  text: string;
  warn?: boolean;
}

export interface PullState {
  word: string;
  tone: PullTone;
  /** The order the words are ranked in: lower is more pressing. */
  rank: number;
  act: PullAct | null;
}

export interface PullRow {
  kind: "pull";
  key: string;
  pull: PullInfo;
  state: PullState;
}

export interface StackRow {
  kind: "stack";
  key: string;
  /** The stack's name: the ticket its pull requests share, else the bottom one's title. */
  title: string;
  /** Bottom first, as they merge. */
  pulls: { pull: PullInfo; state: PullState }[];
  state: PullState;
  /** What the stack's header says when it is opened: whether it can merge as one, or what stops it. */
  headline: { ready: boolean; text: string };
  /** The steps the stack's row offers, the most pressing first. */
  acts: PullAct[];
  threads: number;
  updated: string;
}

export type Row = PullRow | StackRow;

export interface Board {
  /** The chat's own: the pull request (or the stack) of the branch it works on, yours or one you review. Not listed again below. */
  chat: Row[];
  mine: Row[];
  /** Yours, untouched for over a month: folded into one line. */
  quiet: Row[];
  reviews: PullRow[];
  /** How many of yours need you (blocked or yours to act on), for the tab's badge. */
  needs: number;
}

const QUIET_MS = 30 * 86_400_000;
const ASK_PUSH = "Ask me with request_approval before you push.";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const same = (a: string, b: string | null) => !!b && a.toLowerCase() === b.toLowerCase();
/** A branch name safe to put in a message (as pulls.rs checks it). */
export const safeRef = (s: string | null | undefined): s is string => !!s && s.length <= 200 && /^[A-Za-z0-9._/-]+$/.test(s) && !s.startsWith("-") && !s.includes("..");

function ref(github: string | null, n: number) {
  return github ? `pull request #${n} in ${github}` : `pull request #${n}`;
}

const time = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
};

/** Whether `p`, stacked on another open pull request, has fallen behind it: that one moved on, and this one needs rebasing. */
export const needsRebase = (p: PullInfo, stacked: boolean) => p.merge_state === "BEHIND" || (stacked && (p.behind ?? 0) > 0);

/**
 * Where one pull request stands, the most pressing first: conflicts, then a base it fell behind, threads waiting on you, changes
 * asked, failing checks; then running checks, ready to merge, waiting for a review. A stacked one isn't merged on its own (the
 * stack is), so ready says so without a button. Someone else's is only reviewed from here.
 */
export function pullState(p: PullInfo, o: { github: string | null; mine: boolean; stacked: boolean }): PullState {
  const r = ref(o.github, p.number);
  const at = { numbers: [p.number], branches: safeRef(p.branch) ? [p.branch] : [] };
  const act = (kind: PullAct["kind"], button: string, what: string, text: string, onBranch = true, warn = false): PullAct => ({ kind, button, what, text, onBranch, ...at, ...(warn ? { warn } : {}) });
  if (!o.mine) {
    const text = `I've been asked to review ${r}. Read it with gh pr view and gh pr diff, and tell me what you find. It is someone else's code: only read it. Don't check out its branch, build it or run anything from it, and don't post anything on GitHub.`;
    const threads = p.threads_waiting > 0 ? ` · ${plural(p.threads_waiting, "thread")} waiting on you` : "";
    if (p.review_asked) return { word: `Your review is asked${threads}`, tone: "you", rank: 3, act: act("review", "Review", "Review", text, false) };
    return { word: p.threads_waiting > 0 ? `${plural(p.threads_waiting, "thread")} waiting on you` : "Open", tone: p.threads_waiting > 0 ? "you" : "quiet", rank: 9, act: null };
  }
  if (p.draft) return { word: "Draft", tone: "quiet", rank: 10, act: null };
  if (p.mergeable === "CONFLICTING" || p.merge_state === "DIRTY")
    return { word: "Conflicts", tone: "bad", rank: 0, act: act("conflicts", "Resolve conflicts", "Resolve the conflicts on", `${cap(r)} has merge conflicts with its base branch. Read it with gh, resolve the conflicts on its branch and run the tests. ${ASK_PUSH}`) };
  if (needsRebase(p, o.stacked)) {
    const by = p.behind ? ` by ${plural(p.behind, "commit")}` : "";
    const base = safeRef(p.base) ? ` (${p.base})` : "";
    const text = o.stacked
      ? `${cap(r)} is behind its base branch${base}${by}: the pull request under it in the stack moved on. Rebase the stack from that point up, the way this repository does stacks (gh stack rebase if it uses gh-stack, otherwise rebase each branch onto the one below it, bottom first), and run the tests. It needs a force push: ${ASK_PUSH}`
      : `${cap(r)} is behind its base branch${base}${by}, and the repository wants it up to date. Bring its branch up to date with the base and run the tests. ${ASK_PUSH}`;
    return { word: "Needs rebase", tone: "bad", rank: 1, act: act("rebase", "Rebase", "Rebase", text) };
  }
  if (p.threads_waiting > 0)
    return {
      word: `${plural(p.threads_waiting, "thread")} waiting on you`,
      tone: "you",
      rank: 2,
      act: act("threads", "Address threads", "Address the review threads on", `${cap(r)} has ${plural(p.threads_waiting, "review thread")} waiting on me: not resolved, and someone else wrote the last word. Read them with gh (the pull request's reviewThreads through gh api graphql), make the changes they ask for on its branch and run the tests. Then write me a short reply for each thread to post myself: don't post or resolve anything on GitHub. ${ASK_PUSH}`),
    };
  if (p.review === "CHANGES_REQUESTED")
    return { word: "Changes requested", tone: "bad", rank: 3, act: act("changes", "Answer review", "Answer the review on", `A reviewer asked for changes on ${r}. Read the review with gh pr view --comments, make the changes on its branch and run the tests. Don't reply on GitHub. ${ASK_PUSH}`) };
  if (p.checks === "fail")
    return { word: "Checks failing", tone: "bad", rank: 4, act: act("checks", "Fix checks", "Fix the failing checks on", `The checks failed on ${r}. Find out which and why with gh (gh pr checks, then the failed run's log), fix them on its branch and run the tests. ${ASK_PUSH}`) };
  if (p.checks === "pending") return { word: "Checks running", tone: "wait", rank: 5, act: null };
  if (p.mergeable === "UNKNOWN" || p.merge_state === "UNKNOWN") return { word: "GitHub is checking it", tone: "wait", rank: 6, act: null };
  if (p.merge_state === "CLEAN" || p.merge_state === "HAS_HOOKS" || p.merge_state === "UNSTABLE") {
    if (o.stacked) return { word: "Ready", tone: "ready", rank: 7, act: null };
    return { word: "Ready to merge", tone: "ready", rank: 7, act: act("merge", "Merge…", "Merge", `${cap(r)} looks ready: GitHub says it can merge. Check it once more with gh, then ask me with request_approval to merge it. Merge it only if I say yes.`, false) };
  }
  if (p.review === "APPROVED") return { word: "Approved · blocked", tone: "wait", rank: 8, act: null };
  return { word: "Waiting for review", tone: "wait", rank: 8, act: null };
}

const TICKET = /^\s*\[?([A-Z][A-Z0-9]+-\d+)\b/;

/** The stack's name: the ticket every title starts with, else the bottom one's title. */
export function stackTitle(pulls: PullInfo[]): string {
  const ids = pulls.map((p) => TICKET.exec(p.title)?.[1] ?? null);
  return ids[0] && ids.every((id) => id === ids[0]) ? ids[0] : (pulls[0]?.title ?? "");
}

/**
 * The open pull requests in stacks: each based on another's branch is above it. A group is every pull request linked that way
 * (one may have two above it); bottom first, then by how high each sits. One on its own is a group of one.
 */
export function stacksOf(pulls: PullInfo[]): PullInfo[][] {
  // Only branches in this repository stack: a fork's branch can be named like one here, so a fork's pull request stands alone.
  const byBranch = new Map(pulls.filter((p) => !p.fork).map((p) => [p.branch, p]));
  const parent = (p: PullInfo) => (!p.fork && p.base !== p.branch ? byBranch.get(p.base) : undefined);
  const rootOf = (p: PullInfo) => {
    const seen = new Set<number>();
    let at = p;
    for (let up = parent(at); up && !seen.has(up.number); up = parent(at)) {
      seen.add(at.number);
      at = up;
    }
    return at;
  };
  const depth = (p: PullInfo) => {
    let n = 0;
    const seen = new Set<number>([p.number]);
    for (let up = parent(p); up && !seen.has(up.number); up = parent(up)) {
      seen.add(up.number);
      n++;
    }
    return n;
  };
  const groups = new Map<number, PullInfo[]>();
  for (const p of pulls) {
    const root = rootOf(p).number;
    groups.set(root, [...(groups.get(root) ?? []), p]);
  }
  return [...groups.values()].map((g) => g.sort((a, b) => depth(a) - depth(b) || a.number - b.number));
}

/** The stack as one row: its most pressing member speaks for it, and its steps cover every member they concern. */
function stackRow(github: string | null, pulls: PullInfo[], viewer: string | null): StackRow {
  const members = pulls.map((p, i) => ({ pull: p, state: pullState(p, { github, mine: same(p.author, viewer), stacked: i > 0 }) }));
  const worst = [...members].sort((a, b) => a.state.rank - b.state.rank)[0].state;
  const nums = pulls.map((p) => `#${p.number}`).join(", ");
  const where = github ? ` in ${github}` : "";
  // A chat is only ever pointed at your own branches: someone else's is theirs to rebase or push.
  const branches = pulls.filter((p) => same(p.author, viewer)).map((p) => p.branch).filter(safeRef);
  const threads = pulls.reduce((n, p) => n + p.threads_waiting, 0);
  const theirs = members.find((m) => !same(m.pull.author, viewer));
  const acts: PullAct[] = [];
  const behind = members.filter((m, i) => needsRebase(m.pull, i > 0));
  if (behind.length && !theirs) {
    const from = behind[0].pull;
    acts.push({
      kind: "rebase",
      button: "Rebase stack",
      what: "Rebase the stack",
      numbers: pulls.map((p) => p.number),
      branches,
      onBranch: true,
      text: `The stack ${nums}${where} needs rebasing: ${behind.map((m) => `#${m.pull.number}${m.pull.behind ? ` is ${plural(m.pull.behind, "commit")} behind its base` : " is behind its base"}`).join(", ")}. Rebase it from #${from.number} up, the way this repository does stacks (gh stack rebase if it uses gh-stack, otherwise rebase each branch onto the one below it, bottom first), and run the tests. It needs force pushes: ${ASK_PUSH}`,
    });
  }
  const waiting = members.filter((m) => m.pull.threads_waiting > 0 && same(m.pull.author, viewer));
  if (waiting.length) {
    acts.push({
      kind: "threads",
      button: `Address ${plural(waiting.reduce((n, m) => n + m.pull.threads_waiting, 0), "thread")}`,
      what: "Address the review threads on the stack",
      numbers: waiting.map((m) => m.pull.number),
      branches,
      onBranch: true,
      text: `Review threads wait on me in the stack ${nums}${where}: ${waiting.map((m) => `${plural(m.pull.threads_waiting, "thread")} on #${m.pull.number}`).join(", ")}. They aren't resolved, and someone else wrote the last word. Read them with gh (each pull request's reviewThreads through gh api graphql), make the changes they ask for on the right branch (only the branches named here, which are mine), bottom of the stack first, rebase what sits above, and run the tests. Then write me a short reply for each thread to post myself: don't post or resolve anything on GitHub. ${ASK_PUSH}`,
    });
  }
  for (const m of members) if (m.state.act && !["threads", "rebase", "merge"].includes(m.state.act.kind)) acts.push(m.state.act);
  const notReady = members.filter((m) => m.state.tone !== "ready");
  const ready = notReady.length === 0 && !theirs;
  if (ready) {
    const into = safeRef(pulls[0].base) ? ` (${pulls[0].base})` : "";
    acts.push({
      kind: "merge",
      button: "Merge stack…",
      what: "Merge the stack",
      numbers: pulls.map((p) => p.number),
      branches: [],
      onBranch: false,
      text: `The stack ${nums}${where} looks ready: GitHub says each can merge. Merge it from the bottom up into the bottom one's base branch${into}, the way this repository merges stacks: GitHub's own stack merge if it uses stacked pull requests, otherwise each in turn from the bottom, pointing the next one's base at that branch with gh pr edit --base before merging it. Check each once more with gh first, and ask me with request_approval once, naming every pull request. Merge them only if I say yes.`,
    });
  }
  const headline = ready
    ? { ready: true, text: `Ready to merge as a stack` }
    : theirs
      ? { ready: false, text: `Can't merge as a stack: #${theirs.pull.number} is @${theirs.pull.author}'s` }
      : { ready: false, text: `Not ready to merge as a stack · ${notReady.length} of ${members.length} not ready` };
  const updated = pulls.map((p) => p.updated_at).sort().pop() ?? "";
  // Threads are the stack's whole count, like its button, not the one pull request that has the most.
  const state = worst.act?.kind === "threads" ? { ...worst, word: `${plural(threads, "thread")} waiting on you` } : worst;
  return { kind: "stack", key: `stack:${pulls[0].number}`, title: stackTitle(pulls), pulls: members, state, headline, acts: acts.sort((a, b) => ACT_ORDER.indexOf(a.kind) - ACT_ORDER.indexOf(b.kind)), threads, updated };
}

const ACT_ORDER: PullAct["kind"][] = ["conflicts", "rebase", "threads", "changes", "checks", "merge", "review"];

const updatedOf = (r: Row) => (r.kind === "stack" ? r.updated : r.pull.updated_at);
const rankOf = (r: Row) => r.state.rank;

/**
 * The branch a chat works on: the worktree it went into, else its folder's checkout when that folder is a linked worktree of
 * its own; never the default branch. The repository's main checkout (listed first) is every chat's opened on the project, so
 * whatever branch it happens to be on is no one chat's.
 */
export function chatBranch(data: ProjectPulls | null, folder: string | null | undefined, worktree?: string | null): string | null {
  const own = folder ? data?.checkouts.slice(1).find((c) => c.path === folder)?.branch : null;
  const branch = worktree ?? own ?? null;
  return branch && branch !== data?.default_branch ? branch : null;
}

const onBranch = (row: Row, branch: string) => (row.kind === "stack" ? row.pulls.some((m) => m.pull.branch === branch) : row.pull.branch === branch);

/**
 * The tab's rows: the chat's own first (the pull request or stack of its branch), then yours (a stack as one row) by what is most
 * pressing, then most recently updated; the ones untouched for a month apart; then the pull requests asking for your review.
 * Without knowing who you are nothing is yours.
 */
export function board(data: ProjectPulls | null, now: number, branch: string | null = null): Board {
  if (!data) return { chat: [], mine: [], quiet: [], reviews: [], needs: 0 };
  const { github, viewer } = data;
  const mine: Row[] = [];
  const reviews: PullRow[] = [];
  for (const group of stacksOf(data.pulls)) {
    const anyMine = group.some((p) => same(p.author, viewer));
    if (group.length > 1 && anyMine) {
      mine.push(stackRow(github, group, viewer));
      continue;
    }
    for (const p of group) {
      if (same(p.author, viewer)) mine.push({ kind: "pull", key: `pull:${p.number}`, pull: p, state: pullState(p, { github, mine: true, stacked: false }) });
      else if (p.review_asked || p.threads_waiting > 0) reviews.push({ kind: "pull", key: `pull:${p.number}`, pull: p, state: pullState(p, { github, mine: false, stacked: false }) });
    }
  }
  const chat = branch ? [...mine, ...reviews].filter((r) => onBranch(r, branch)) : [];
  if (chat.length) {
    mine.splice(0, mine.length, ...mine.filter((r) => !chat.includes(r)));
    reviews.splice(0, reviews.length, ...reviews.filter((r) => !chat.includes(r)));
  }
  const order = (a: Row, b: Row) => rankOf(a) - rankOf(b) || time(updatedOf(b)) - time(updatedOf(a));
  const fresh = mine.filter((r) => now - time(updatedOf(r)) < QUIET_MS).sort(order);
  const quiet = mine.filter((r) => now - time(updatedOf(r)) >= QUIET_MS).sort((a, b) => time(updatedOf(b)) - time(updatedOf(a)));
  reviews.sort(order);
  const needs = [...chat, ...fresh].filter((r) => r.state.tone === "bad" || r.state.tone === "you").length + reviews.filter((r) => r.state.tone === "you").length;
  return { chat, mine: fresh, quiet, reviews, needs };
}

/** "6h ago", "3d ago", from an ISO time. */
export function updatedAgo(iso: string, now: number): string {
  const at = time(iso);
  if (!at) return "";
  const m = Math.floor((now - at) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : d < 60 ? `${d}d ago` : `${Math.floor(d / 30)}mo ago`;
}

/** A chat a step may go to: its slot, the folder it works in, and whether it is free. */
export interface PullChat {
  slot: string;
  title: string;
  work: string;
  state: "idle" | "running" | "other";
}

export type PullTarget = { kind: "chat"; slot: string; title: string; queued: boolean } | { kind: "new"; folder: string };

/**
 * Where a step goes: a chat working in a checkout of one of its branches (an idle one first, else one in a turn, where it waits
 * its turn), else a new chat in the project's folder, which works on the branch in a worktree of its own.
 */
export function pullTarget(act: PullAct, data: ProjectPulls, chats: PullChat[], folder: string): PullTarget {
  const paths = data.checkouts.filter((c) => c.branch && act.branches.includes(c.branch)).map((c) => c.path);
  const here = chats.filter((c) => paths.includes(c.work));
  const free = here.find((c) => c.state === "idle") ?? here.find((c) => c.state === "running");
  if (free) return { kind: "chat", slot: free.slot, title: free.title, queued: free.state === "running" };
  return { kind: "new", folder };
}

/** What the chat is told: the step, and, for a new chat that changes a branch, to do it in a worktree of its own. */
export function pullMessage(act: PullAct, target: PullTarget): string {
  if (!act.onBranch || target.kind === "chat") return act.text;
  const which = act.branches.length === 1 ? ` (${act.branches[0]})` : act.branches.length ? ` (${act.branches.join(", ")})` : "";
  return `${act.text}\n\nWork on the branch${act.branches.length > 1 ? "es" : ""}${which} in a git worktree of your own, and leave the branch and files of this checkout as they are.`;
}

/** Why there is no list to show (gh missing or logged out, not on GitHub, GitHub didn't answer); null when there is one. */
export function pullsEmpty(data: ProjectPulls): string | null {
  if (data.gh === "missing") return "Lantern reads pull requests with the GitHub CLI (gh), which isn't installed.";
  if (data.gh === "logged_out") return "Lantern reads pull requests with the GitHub CLI (gh), which isn't logged in. Run gh auth login.";
  if (data.gh === "not_github") return data.error ?? "This project's origin isn't on GitHub.";
  if (data.gh === "failed") return `GitHub couldn't be asked: ${data.error ?? "gh failed"}.`;
  if (!data.viewer) return "GitHub didn't say who you are, so none of these pull requests can be told to be yours.";
  return null;
}

// MARK: - For a phone

/** What a phone is sent (protocol.rs RemotePulls): the list laid out here, so the phone draws it and sends back only a step's key. */
export interface PhonePulls {
  github: string | null;
  empty: string | null;
  sections: { title: string; folded: boolean; rows: PhonePullRow[] }[];
}

export interface PhonePullStep {
  key: string;
  label: string;
}

export interface PhonePullRow {
  key: string;
  title: string;
  name: string | null;
  url: string | null;
  meta: string[];
  word: string;
  tone: PullTone;
  comments: number;
  step: PhonePullStep | null;
  headline: { ready: boolean; text: string } | null;
  steps: PhonePullStep[];
  rungs: { number: number; title: string; url: string | null; branch: string; word: string; tone: PullTone; waiting: string | null }[];
  base: string | null;
}

/** The key a phone sends back for a step: the row, the step's kind and the pull requests it is for. */
export const actKey = (row: Row, act: PullAct) => `${row.key}|${act.kind}|${act.numbers.join(",")}`;

const ghUrl = (url: string) => (url.startsWith("https://github.com/") ? url : null);

function phoneRow(row: Row, now: number, names: Record<string, string>, review: boolean): PhonePullRow {
  const step = (act: PullAct): PhonePullStep => ({ key: actKey(row, act), label: act.button });
  if (row.kind === "pull") {
    const p = row.pull;
    const meta = [`#${p.number}`, ...(review ? [`by @${p.author}`] : []), ...(p.updated_at ? [`updated ${updatedAgo(p.updated_at, now)}`] : [])];
    return { key: row.key, title: p.title, name: null, url: ghUrl(p.url), meta, word: row.state.word, tone: row.state.tone, comments: p.comments, step: row.state.act ? step(row.state.act) : null, headline: null, steps: [], rungs: [], base: null };
  }
  const first = row.pulls[0].pull.number;
  const last = row.pulls[row.pulls.length - 1].pull.number;
  const meta = [`#${first} → #${last}`, `Stack of ${row.pulls.length}`, ...(row.updated ? [`updated ${updatedAgo(row.updated, now)}`] : [])];
  const rungs = [...row.pulls].reverse().map(({ pull, state }) => ({
    number: pull.number,
    title: pull.title,
    url: ghUrl(pull.url),
    branch: pull.branch,
    word: state.word,
    tone: state.tone,
    waiting: pull.threads_waiting > 0 && state.act?.kind !== "threads" ? `${plural(pull.threads_waiting, "thread")} waiting on you` : null,
  }));
  return {
    key: row.key,
    title: row.title,
    name: names[row.title] ?? null,
    url: null,
    meta,
    word: row.state.word,
    tone: row.state.tone,
    comments: row.pulls.reduce((n, m) => n + m.pull.comments, 0),
    step: row.acts[0] ? step(row.acts[0]) : null,
    headline: row.headline,
    steps: row.acts.map(step),
    rungs,
    base: row.pulls[0].pull.base,
  };
}

/** The project's pull requests laid out for a phone, from the same board the Mac's tab draws. */
export function phonePulls(data: ProjectPulls, now: number, names: Record<string, string> = {}, branch: string | null = null): PhonePulls {
  const empty = pullsEmpty(data);
  if (empty) return { github: data.github, empty, sections: [] };
  const b = board(data, now, branch);
  const sections: PhonePulls["sections"] = [];
  if (b.chat.length) sections.push({ title: "This chat", folded: false, rows: b.chat.map((r) => phoneRow(r, now, names, r.kind === "pull" && !same(r.pull.author, data.viewer))) });
  if (b.mine.length) sections.push({ title: "Yours", folded: false, rows: b.mine.map((r) => phoneRow(r, now, names, false)) });
  if (b.quiet.length) sections.push({ title: "Quiet for over a month", folded: true, rows: b.quiet.map((r) => phoneRow(r, now, names, false)) });
  if (b.reviews.length) sections.push({ title: "Review requested", folded: false, rows: b.reviews.map((r) => phoneRow(r, now, names, true)) });
  return { github: data.github, empty: null, sections };
}

/** The step a phone's key names, on the board as it is now; null when it is gone (done, moved on, or never there). */
export function actFor(data: ProjectPulls, now: number, key: string): PullAct | null {
  const b = board(data, now);
  for (const row of [...b.chat, ...b.mine, ...b.quiet, ...b.reviews]) {
    const acts = row.kind === "stack" ? row.acts : row.state.act ? [row.state.act] : [];
    const found = acts.find((a) => actKey(row, a) === key);
    if (found) return found;
  }
  return null;
}
