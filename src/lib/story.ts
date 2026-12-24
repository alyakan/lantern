import type { RemoteThreadStory } from "../../shared/protocol/generated/RemoteThreadStory";
import type { RemoteThreadTests } from "../../shared/protocol/generated/RemoteThreadTests";

/**
 * A thread's story header and its Ready to merge sheet, from what the backend says of the thread (`RemoteThreadStory`): the words
 * and numbers they show, worked out here so they can be tested. (The phone works the same out in LanternView/ThreadStory.swift.)
 */

export interface StoryStep {
  text: string;
  state: "done" | "current" | "pending";
}

export interface StoryTests {
  text: string;
  failed: boolean;
}

/** "Started 14 min ago" without the "Started". */
export function storyAgo(ms: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - ms) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

/** "claude-sonnet-5-5" as "Sonnet 5.5"; a name it doesn't know stays as it is. */
export function modelName(id: string): string {
  const parts = id.split("-");
  const family = parts.slice(1).find((p) => ["fable", "opus", "sonnet", "haiku"].includes(p));
  if (parts[0] !== "claude" || !family) return id;
  const digits = parts.filter((p) => /^\d{1,2}$/.test(p));
  return `${family[0].toUpperCase()}${family.slice(1)} ${digits.join(".")}`.trim();
}

/** "4.2 GB", "310 MB", "12 KB": sizes as a person says them. */
export function bytesText(n: number): string {
  for (const [size, name] of [[1e9, "GB"], [1e6, "MB"], [1e3, "KB"]] as const) {
    if (n >= size) {
      const v = n / size;
      return v >= 10 ? `${Math.round(v)} ${name}` : `${v.toFixed(1)} ${name}`;
    }
  }
  return `${n} bytes`;
}

/** A run's counts, or null for a run that counted nothing (no tests ran yet: "swift 0 passed" says nothing). */
export function testsLine(t: RemoteThreadTests): StoryTests | null {
  if (t.passed === 0 && t.failed === 0) return null;
  return { text: t.failed > 0 ? `${t.framework} ${t.passed} passed, ${t.failed} failed` : `${t.framework} ${t.passed} passed`, failed: t.failed > 0 };
}

export interface StoryHeader {
  goal: string;
  started: string | null;
  model: string | null;
  branch: string | null;
  steps: StoryStep[];
  stepsLine: string | null;
  tests: StoryTests[];
  /** "3 files · +41 −7", when git could say. */
  changes: string | null;
  pictures: string[];
}

export function storyHeader(s: RemoteThreadStory, now: number): StoryHeader {
  // The step marked in progress is the one it is on; with none marked, the first not done.
  const marked = s.steps.findIndex((t) => t.status === "in_progress");
  const current = marked >= 0 ? marked : s.steps.findIndex((t) => t.status !== "completed");
  const done = s.steps.filter((t) => t.status === "completed").length;
  return {
    goal: s.goal,
    started: s.started_ms === null ? null : `Started ${storyAgo(s.started_ms, now)}`,
    model: s.model ? modelName(s.model) : null,
    branch: s.branch,
    steps: s.steps.map((t, i) => ({ text: t.status === "in_progress" && t.active_form ? t.active_form : t.content, state: t.status === "completed" ? "done" : i === current ? "current" : "pending" })),
    stepsLine: s.steps.length ? `${done} of ${s.steps.length} steps` : null,
    tests: s.tests.flatMap((t) => testsLine(t) ?? []),
    changes: s.files_changed === null ? null : `${s.files_changed} ${s.files_changed === 1 ? "file" : "files"} · +${s.added ?? 0} −${s.removed ?? 0}`,
    pictures: s.images.map((i) => i.id),
  };
}

export interface MergeSheetData {
  state: "open" | "merged" | "declined";
  into: string;
  summary: string;
  /** "1 commit · 3 files · +41 −7". */
  changes: string;
  files: { path: string; added: number; removed: number }[];
  moreFiles: number;
  loose: string | null;
  tests: StoryTests[];
  /** Some test it reported failed: merging asks once more first. */
  testsFailed: boolean;
  pictures: string[];
  verdict: string | null;
  /** After the merge: what removing its worktree, branch and build folders frees. */
  tidy: string | null;
}

const FILES_SHOWN = 6;

/** What the sheet shows, or null before the thread's branch was proposed for merging. */
export function mergeSheet(s: RemoteThreadStory): MergeSheetData | null {
  const m = s.merge;
  if (!m) return null;
  const state = m.state === "merged" ? "merged" : m.state === "declined" ? "declined" : "open";
  const added = m.files.reduce((n, f) => n + f.added, 0);
  const removed = m.files.reduce((n, f) => n + f.removed, 0);
  const tests = s.tests.flatMap((t) => testsLine(t) ?? []);
  return {
    state,
    into: m.into,
    summary: m.summary,
    changes: `${m.commits} ${m.commits === 1 ? "commit" : "commits"} · ${m.files.length} ${m.files.length === 1 ? "file" : "files"} · +${added} −${removed}`,
    files: m.files.slice(0, FILES_SHOWN),
    moreFiles: Math.max(0, m.files.length - FILES_SHOWN),
    loose: m.uncommitted > 0 ? `${m.uncommitted} ${m.uncommitted === 1 ? "file" : "files"} of loose work will be committed with it.` : null,
    tests,
    testsFailed: tests.some((t) => t.failed),
    pictures: s.images.map((i) => i.id),
    verdict: m.verdict,
    tidy: state === "merged" && s.tidy_bytes !== null ? `Removing its worktree, branch and build folders frees about ${bytesText(s.tidy_bytes)}.` : null,
  };
}

/** The thread a ⌘ shortcut opens: 0 is the coordinator, 1 to 6 the threads in the order the threads line shows them. */
export function threadForShortcut(n: number, coordinator: string, threads: string[]): string | null {
  if (n === 0) return coordinator;
  return threads[n - 1] ?? null;
}

/** What a thread's story is read again for: its status, its checklist, a test run and its merge proposal, not every line it writes. */
export const storyKeyOf = (s: { status: string; todos: { status: string }[]; testRuns: unknown[]; changedFiles: unknown[] }, proposal?: { status: string; commits?: number }) =>
  `${s.status}|${s.todos.map((t) => t.status[0]).join("")}|${s.testRuns.length}|${s.changedFiles.length}|${proposal?.status ?? ""}:${proposal?.commits ?? 0}`;
