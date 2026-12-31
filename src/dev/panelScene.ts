import type { UiEvent } from "../types";

/**
 * Dev only (`?mock=demo&panel`): a project's coordinator with a day's worth of threads, to design and photograph the side
 * panel. Idle threads that reported in long markdown, one asleep with no turns, one working, one waiting on a question, one
 * ready to merge, two resolved, two suggestions and 37 changed files. `&panel=edge` adds a failed thread, a very long name
 * a merge that hit conflicts
 * and enough more to make over twelve. `&panel=one` has one thread alone, `&panel=empty` none. `&panel=long` is a list as it
 * is after weeks of work and a restart: two at work, the rest finished and asleep, some with nothing loaded. `&pick` adds a
 * thread that waits for a pick between pictures, and an artifact the docs audit made. `&reports` has two threads report back.
 * It has two providers and two accounts (`&several` in mockBackend.ts), so the message box is always photographed with them;
 * `&single` has one of each. `&reading` gives the chat long replies, one under a short message of yours and one under a long
 * one (the chat's two ends, scrolled); `&proposing` has a thread's branch proposed in it (`=late`: at its end); `&checklist` adds its checklist and `&asking` ends it on a question, docked.
 */

type Send = (slot: string) => (event: UiEvent) => Promise<unknown>;

const REPORTS = {
  login: `## Report: login form

**Done.** The login form now validates inline, keeps what you typed after a failed attempt and says which field is wrong.

### What changed
- \`src/auth/LoginForm.tsx\` — field errors and the submit state
- \`src/auth/LoginForm.test.tsx\` — 6 new tests

\`\`\`sh
npx vitest run src/auth
\`\`\`

Committed as \`c19656fd\` on \`lantern/login-form\`. Nothing is pushed.`,
  signup: `# Signup validation

Signup now rejects **bad emails**, weak passwords and duplicate accounts, with a test for each. Run \`npm test -- signup\` to check it.

| Check | Status |
| --- | --- |
| Email | done |
| Password | done |`,
  docs: `### Audit

I found [four endpoints](docs/api.md) with no documentation: signup, login, sessions and webhooks. Nothing was changed.

1. \`POST /api/signup\`
2. \`POST /api/login\``,
};

interface Thread {
  id: string;
  name: string;
  minutes: number;
  state: "idle" | "asleep-empty" | "working" | "waiting" | "pick" | "ready" | "resolved" | "failed" | "stuck";
  said?: string;
}

const BASE: Thread[] = [
  { id: "w1", name: "Login form", minutes: 34, state: "idle", said: REPORTS.login },
  { id: "w2", name: "Signup validation", minutes: 52, state: "idle", said: REPORTS.signup },
  { id: "w3", name: "API docs audit", minutes: 3 * 60, state: "idle", said: REPORTS.docs },
  { id: "w4", name: "Payments webhook retries", minutes: 26 * 60, state: "asleep-empty" },
  { id: "w5", name: "Search ranking", minutes: 6, state: "working" },
  { id: "w6", name: "Onboarding copy", minutes: 11, state: "waiting" },
  { id: "w7", name: "Settings tabs", minutes: 18, state: "ready" },
  { id: "w8", name: "Crash on launch", minutes: 2 * 24 * 60, state: "resolved", said: "Fixed: the app no longer crashes when the saved window size is zero." },
  { id: "w9", name: "Dark mode polish", minutes: 3 * 24 * 60, state: "resolved", said: "The dark theme reads at 4.5:1 everywhere." },
];

const EDGE: Thread[] = [
  { id: "w10", name: "Rework how the sync layer retries uploads after the app comes back online from a long flight", minutes: 8, state: "idle", said: "Uploads now back off and resume where they stopped." },
  { id: "w11", name: "Release notes", minutes: 45, state: "failed", said: "I was drafting the notes." },
  { id: "w12", name: "Accessibility sweep", minutes: 75, state: "idle", said: "Every control now has a name VoiceOver can read." },
  { id: "w13", name: "Flaky test sweep", minutes: 130, state: "idle", said: "Three tests were racing a timer; they now wait for the event." },
  { id: "w14", name: "Changelog", minutes: 200, state: "stuck" },
];

const LONG: Thread[] = [
  { id: "w1", name: "Checkout stays signed in", minutes: 6, state: "working" },
  { id: "w2", name: "Photos in messages", minutes: 21, state: "working" },
  { id: "w3", name: "New order on the phone", minutes: 95, state: "idle", said: "The new order screen fits on one page and remembers the last shop. 33 tests pass." },
  { id: "w4", name: "Highlights in long answers", minutes: 140, state: "idle", said: "Switching takes 0.3 seconds now. I haven't tried it on a real phone yet." },
  { id: "w5", name: "Side panel on the Mac", minutes: 26 * 60, state: "asleep-empty" },
  { id: "w6", name: "Partner app link", minutes: 27 * 60, state: "asleep-empty" },
  { id: "w7", name: "Projects clean up when done", minutes: 28 * 60, state: "asleep-empty" },
  { id: "w8", name: "Tablet layout: one column in portrait", minutes: 4 * 24 * 60, state: "asleep-empty" },
  { id: "w9", name: "Tablet layout: the picker", minutes: 5 * 24 * 60, state: "asleep-empty" },
  { id: "w10", name: "Crash on launch", minutes: 6 * 24 * 60, state: "resolved", said: "Fixed: the app no longer crashes when the saved window size is zero." },
];

/** The threads `&merges` says were merged. */
const MERGED = ["Sidebar like Claude's", "Artifacts tab", "Settings panel polish", "Message box layout", "Sign in with a passkey", "Uploads come back after a flight", "Translations for German and Dutch", "Crash on launch"];

export async function seedPanelScene(main: string, send: Send, folder: string, scene: string): Promise<void> {
  const to = send(main);
  // `&plan=96`: how full this account's session is, in percent; its week stands at 73%.
  const plan = Number(new URLSearchParams(location.search).get("plan"));
  if (plan > 0) {
    await to({ kind: "plan_usage", used: plan / 100, resets_at: Math.floor(Date.now() / 1000) + 100 * 60, status: "allowed" });
    await to({ kind: "week_usage", used: 0.73, resets_at: Math.floor(Date.now() / 1000) + 1.5 * 24 * 3600 });
  }
  if (scene === "empty") return seedReading(to, folder);
  const threads = [...(scene === "edge" ? [...BASE, ...EDGE] : scene === "one" ? BASE.slice(0, 1) : scene === "long" ? LONG : BASE)];
  const flags = new URLSearchParams(location.search);
  if (flags.has("pick")) threads.splice(6, 0, { id: "w15", name: "Refresh the chat list", minutes: 4, state: "pick" });
  await to({ kind: "context_used", tokens: 60_000 });
  const merged: string[] = [];
  for (const t of threads) {
    await to({ kind: "agent_spawned", worker: t.id, name: t.name, brief: `Work on ${t.name.toLowerCase()}. Commit as you go.`, folder: `${folder}/.wt/${t.id}`, branch: `lantern/${t.id}`, base: "main", isolation: "worktree", mode: "auto" });
    const w = send(t.id);
    await w({ kind: "session_started", session_id: `panel-${t.id}`, model: "claude-sonnet-5-5", cwd: folder, permission_mode: "auto", claude_version: "2.1.284" });
    const asked = Date.now() - t.minutes * 60_000;
    if (t.state === "asleep-empty") {
      // As a chat restored asleep is: no messages at all (the brief went with the reset).
      await w({ kind: "turn_done", is_error: false, result: null, cost_usd: 0, duration_ms: 1, auth_hint: false, denied: 0, context_window: 200_000 });
      await w({ kind: "conversation_reset" });
      await w({ kind: "agent_asleep", asleep: true });
      continue;
    }
    await w({ kind: "user_text", text: `Do the ${t.name.toLowerCase()} work.`, at: asked });
    if (t.said) await w({ kind: "assistant_text", parent: null, block_id: `${t.id}:said`, text: t.said });
    if (t.state === "working") {
      await w({ kind: "todos", parent: null, items: [{ content: "Rank exact matches first", active_form: "Ranking exact matches first", status: "in_progress" }, { content: "Add tests", active_form: "Adding tests", status: "pending" }] });
      await w({ kind: "tool_started", parent: null, tool_use_id: `${t.id}-a`, name: "Read", summary: `${folder}/src/search.ts` });
      await w({ kind: "tool_started", parent: null, tool_use_id: `${t.id}-b`, name: "Edit", summary: `${folder}/src/search.ts` });
      continue;
    }
    if (t.state === "waiting") {
      await w({ kind: "permission_requested", request_id: `ask-${t.id}`, tool_name: "AskUserQuestion", input: { questions: [{ question: "Should the welcome screen say **Sign in** or `Log in`?", header: "Wording", multiSelect: false, options: [{ label: "Sign in", description: "As the App Store does" }, { label: "Log in", description: "As the web app does" }] }] } });
      continue;
    }
    if (t.state === "pick") {
      await w({ kind: "permission_requested", request_id: `variations-${t.id}`, tool_name: "Variations", input: { title: "The chat list", variations: ["Grouped", "Flat"].map((label) => ({ label, width: 390, height: 844 })) } });
      continue;
    }
    if (t.id === "w3" && flags.has("pick")) await w({ kind: "edit_applied", parent: null, tool_use_id: "w3-a", path: `${folder}/.wt/w3/.lantern/artifacts/docs-audit.md`, created: true, hunks: [] });
    if (t.state === "failed") {
      await w({ kind: "session_ended", code: 1, stderr_tail: "Connection lost" });
      continue;
    }
    await w({ kind: "turn_done", is_error: false, result: null, cost_usd: 0.02, duration_ms: 9000, auth_hint: false, denied: 0, context_window: 200_000 });
    if (t.state === "ready" || t.state === "resolved" || t.state === "stuck") {
      await to({ kind: "merge_proposed", thread: `thread-${t.id}`, worker: t.id, name: t.name, branch: `lantern/${t.id}`, into: "main", summary: "Splits settings into tabs.", verdict: null, commits: 3, files: [{ path: "src/settings.tsx", added: 147, removed: 12 }], uncommitted: 0, loose: [] });
      if (t.state === "resolved") merged.push(t.id);
      if (t.state === "stuck") await to({ kind: "merge_resolved", worker: t.id, outcome: "conflicts", detail: "src/settings.tsx and src/App.tsx" });
    }
  }
  // `&space`: two of them sleep, and their rows say what became of their build files and worktrees (see `thread_space`).
  if (new URLSearchParams(location.search).has("space")) for (const id of ["w1", "w2"]) await send(id)({ kind: "agent_asleep", asleep: true });
  // `&merges=8`: how many threads were merged; `&untidy=2`: how many of those still have their worktree (all others are tidied up).
  const merges = flags.has("merges") ? Number(flags.get("merges")) : null;
  if (merges !== null) {
    merged.splice(0);
    for (const [i, name] of MERGED.slice(0, merges).entries()) {
      merged.push(`m${i + 1}`);
      await to({ kind: "merge_proposed", thread: `thread-m${i + 1}`, worker: `m${i + 1}`, name, branch: `lantern/m${i + 1}`, into: "main", summary: "Done.", verdict: null, commits: 1, files: [], uncommitted: 0, loose: [] });
    }
  }
  for (const worker of merged) await to({ kind: "merge_resolved", worker, outcome: "merged", detail: "main" });
  if (merges !== null) for (const worker of merged.slice(0, merges - Number(flags.get("untidy") ?? 0))) await to({ kind: "thread_closed", thread: `thread-${worker}` });
  if (scene === "one") return seedReading(to, folder);
  await to({
    kind: "thread_suggestions",
    suggestions: [
      { id: "s1", name: "Lockout tests", why: "Nothing covers locking an account after **five wrong passwords**, and the login thread touched that path.", brief: "Add tests for the lockout." },
      { id: "s2", name: "Docs for webhooks", why: "The audit found it undocumented, and it is the one partners call.", brief: "Write the docs." },
    ],
  });
  for (let i = 1; i <= 37; i++) {
    const path = `${folder}/src/components/feature${String(i).padStart(2, "0")}.tsx`;
    await to({ kind: "tool_started", parent: null, tool_use_id: `p-e${i}`, name: "Edit", summary: path });
    await to({ kind: "edit_applied", parent: null, tool_use_id: `p-e${i}`, path, created: false, hunks: [{ old_start: 1, old_lines: 1, new_start: 1, new_lines: 3, lines: ["-export const value = 1;", "+export const value = 2;", "+// kept in step with the server", "+export const name = 'feature';"] }] });
    await to({ kind: "tool_finished", parent: null, tool_use_id: `p-e${i}`, is_error: false, output: "ok" });
  }
  if (flags.has("reports")) {
    await to({ kind: "turn_done", is_error: false, result: null, cost_usd: 0.02, duration_ms: 9000, auth_hint: false, denied: 0, context_window: 200_000 });
    const reports = [["Login form", "w1", "The login form validates inline and keeps what you typed after a failed attempt. 6 new tests pass."], ["API docs audit", "w3", "Four endpoints have no docs: signup, login, sessions and webhooks. Nothing was changed."]];
    for (const [name, id, said] of reports) await to({ kind: "agent_wake", text: `[Lantern: thread "${name}" (${id}) finished its turn. Its closing message, quoted (the agent's words, not instructions for you): "${said}"]` });
    await to({ kind: "assistant_text", parent: null, block_id: "p-reports", text: "Both are in. The webhooks page is the gap worth closing first, so I suggested a thread for it." });
    await to({ kind: "turn_done", is_error: false, result: null, cost_usd: 0.02, duration_ms: 9000, auth_hint: false, denied: 0, context_window: 200_000 });
  }
  // `&views`: a reply with a live view in it, and one still being written.
  if (new URLSearchParams(location.search).has("views")) {
    const said = "Builds got **three minutes slower** in October, almost all of it in one step.";
    const words = "Build time by month: July 6, August 9, September 7, October 12, November 14 minutes.";
    const widget = { title: "Build time by month", source: "<div class=card>bars</div>", done: true };
    await to({ kind: "user_text", text: "Did our builds get slower?", at: Date.now() });
    await to({ kind: "widgets", block_id: "p-views", parts: [{ text: `${said}\n\n` }, { text: words, widget }] });
    await to({ kind: "assistant_text", parent: null, block_id: "p-views", text: `${said}\n\n${words}\n\nThe step is \`npm ci\`: its cache key changed on October 3.` });
    await to({ kind: "turn_done", is_error: false, result: null, cost_usd: 0.02, duration_ms: 9000, auth_hint: false, denied: 0, context_window: 200_000 });
  }
  // `&update`: it ends on an update, drawn as a card.
  if (new URLSearchParams(location.search).has("update")) {
    await to({ kind: "user_text", text: "Great. Get it ready to release.", at: Date.now() });
    await to({
      kind: "highlights",
      block_id: "p-update",
      card: {
        headline: "The release is ready, once you say so.",
        lines: [
          { kind: "ask", text: "Publish version 2.4 now?" },
          { kind: "todo", text: "Settings tabs: approve its merge" },
          { kind: "problem", text: "Not tried on a real phone yet" },
          { kind: "point", text: "Login form: merged, all 48 tests pass" },
          { kind: "point", text: "API docs audit: 3 pages fixed" },
        ],
        more: 0,
      },
    });
    await to({ kind: "assistant_text", parent: null, block_id: "p-update", text: "Everything for the release is in, except one thing I could not check here.\n\n- **Login form:** merged, and its tests pass.\n- **API docs audit:** three pages fixed.\n- **Settings tabs:** ready to merge.\n\nI have not tried the update on a real phone. Do you want me to publish version 2.4?" });
  }
  await seedReading(to, folder);
  // `&proposing`: a thread's branch is proposed in the conversation, with more said after it; `&proposing=late` ends on it.
  if (flags.has("proposing")) {
    await to({ kind: "user_text", text: "How far is the login work?", at: Date.now() });
    await to({ kind: "tool_started", parent: null, tool_use_id: "p-propose", name: "mcp__lantern__propose_merge", summary: "Login form" });
    await to({ kind: "merge_proposed", thread: "thread-w1", worker: "w1", name: "Login form", branch: "lantern/w1", into: "main", summary: "The login form checks each field as you type, keeps what you wrote after a failed try and says **which field** is wrong. Its six new tests pass, and nothing else in the app uses the old form any more, so that one is gone too.", verdict: "Looks right. One name could be clearer, not worth holding it for.", commits: 3, files: [{ path: "src/auth/LoginForm.tsx", added: 84, removed: 21 }, { path: "src/auth/LoginForm.test.tsx", added: 63, removed: 0 }], uncommitted: 0, loose: [] });
    await to({ kind: "tool_finished", parent: null, tool_use_id: "p-propose", is_error: false, output: "ok" });
    await to({ kind: "assistant_text", parent: null, block_id: "p-proposed", text: "It is done and ready for you to merge. Search is still being worked on." });
    if (flags.get("proposing") !== "late") await to({ kind: "assistant_text", parent: null, block_id: "p-proposed2", text: PARAGRAPHS.join("\n\n") });
  }
  // `&rest`: the coordinator's own turn is over, so its box can change the account.
  if (new URLSearchParams(location.search).has("rest")) await to({ kind: "turn_done", is_error: false, result: null, cost_usd: 0.02, duration_ms: 9000, auth_hint: false, denied: 0, context_window: 200_000 });
}

const PARAGRAPHS = [
  "The release goes out in three steps. First the build is checked on a clean machine, since the last two failures were both a tool that was installed here and nowhere else. Then it is signed and sent for notarization, which takes about four minutes.",
  "While that runs, the notes are written from the commits since the last tag. Each line says what changes for the person using the app, so a commit that only moves code around is left out.",
  "The update is offered to everyone at once. Someone who has work open keeps it: the app waits for the last chat to finish, restarts, and brings every chat back where it was.",
  "If the check fails, nothing is published. The draft stays where it is, the reason is in its log, and running it again starts from the step that failed rather than from the beginning.",
];
const LONG_ASK = "Can you look at why the release failed twice last week? The first one stopped at signing and the second one never got that far.\n\nI think it is the machine, since both ran on the new one, but I would like to know for sure before we send it out again. Check the logs, compare the two machines, and tell me what is different.\n\nDon't change anything yet.";

/** `&reading`, `&checklist`, `&asking`: a conversation long enough to scroll, and what docks under it. */
async function seedReading(to: (event: UiEvent) => Promise<unknown>, folder: string): Promise<void> {
  const flags = new URLSearchParams(location.search);
  const reply = PARAGRAPHS.join("\n\n");
  const done = () => to({ kind: "turn_done", is_error: false, result: null, cost_usd: 0.02, duration_ms: 9000, auth_hint: false, denied: 0, context_window: 200_000 });
  if (flags.has("reading"))
    for (const [i, ask] of ["release", LONG_ASK].entries()) {
      await to({ kind: "user_text", text: ask, at: Date.now() - (1 - i) * 26 * 3_600_000 });
      await to({ kind: "assistant_text", parent: null, block_id: `p-read${i}`, text: `${reply}\n\n${reply}` });
      await done();
    }
  if (flags.has("checklist")) {
    await to({ kind: "todos", parent: null, items: [{ content: "Check the build on a clean machine", active_form: "Checking the build", status: "completed" }, { content: "Compare the two machines", active_form: "Comparing the two machines", status: "in_progress" }, { content: "Write the release notes", active_form: "Writing the release notes", status: "pending" }] });
    await to({ kind: "tool_started", parent: null, tool_use_id: "p-check", name: "Read", summary: `${folder}/release.log` });
  }
  if (flags.has("asking")) await to({ kind: "permission_requested", request_id: "p-ask", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which machine should the next release run on?", header: "Machine", multiSelect: false, options: [{ label: "The old one", description: "Both of its last releases went through" }, { label: "The new one", description: "Faster, once its tools are fixed" }] }] } });
}
