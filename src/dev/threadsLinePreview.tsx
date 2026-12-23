import { useEffect } from "react";
import { ChatStoreContext, createChatStore, NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import { threadsOf } from "../lib/threads";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { initialState, type MergeProposal, type State } from "../store";
import { MessageInput } from "../components/MessageInput";
import { ThreadsBar } from "../components/ThreadsBar";

/**
 * Dev only (`/?threadsline=working1|working4|raw|ask1|ask2|failed|none`, `&checklist`, `&open=plan|threads`, `&theme=dark`): the line over a
 * chat's box in each state it can be in, drawn with the real components over made-up threads, to design and photograph it.
 */
const base: State = { ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/p", orchestrator: true };
const start = (c: Chats, slot: string, name: string): Chats =>
  chatsReducer(c, { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "agent_spawned", worker: slot, name, brief: "do it", folder: `/wt/${slot}`, branch: `lantern/${slot}`, base: "main", isolation: "worktree", mode: "auto" } } });
const set = (c: Chats, slot: string, s: Partial<State>): Chats => ({ ...c, slots: { ...c.slots, [slot]: { ...c.slots[slot], ...s } } });
const question = (text: string): Partial<State> => ({ status: "running", items: [{ type: "permission", id: "q", toolName: "AskUserQuestion", input: { questions: [{ question: text }] }, decision: null }] as State["items"] });
const NAMES = ["Ship card", "Insights tab", "Sync layer", "Login form", "Signup checks", "API docs", "Retry tests"];
const merge = (worker: string, name: string, summary: string): MergeProposal => ({ worker, name, branch: `lantern/${worker}`, into: "main", summary, commits: 3, files: [], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0, at: 1 });

function chatsFor(state: string): Chats {
  let c = initialChats(base);
  NAMES.forEach((n, i) => (c = start(c, `w${i + 1}`, n)));
  // Seven threads, all done to begin with.
  NAMES.forEach((_, i) => (c = set(c, `w${i + 1}`, { status: "idle", thinking: false })));
  const work = (n: number) => Array.from({ length: n }, (_, i) => (c = set(c, `w${i + 2}`, { status: "running" })));
  switch (state) {
    case "working1":
      work(1);
      break;
    case "working4":
      work(4);
      break;
    case "raw": {
      // Four threads at work whose last step is a raw command or a path: the rows say it in words.
      work(4);
      const tool = (id: string, name: string, summary: string) => ({ type: "tool", id, name, summary, status: "running", output: null, edit: null, children: [] });
      const steps = [
        tool("a", "Bash", 'PATH="/Users/me/.nvm/versions/node/v24.13.0/bin:$PATH" npx vitest run src/lib/threads.test.ts'),
        tool("b", "Edit", "/wt/w3/src/components/ThreadsPane.tsx"),
        tool("c", "Bash", "cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings"),
        tool("d", "Grep", "ThreadRow src/lib"),
      ];
      steps.forEach((t, i) => (c = set(c, `w${i + 2}`, { status: "running", items: [t] as State["items"], folder: `/wt/w${i + 2}`, ...(i === 0 ? { todos: [{ content: "Run the tests", status: "in_progress", active_form: "Running the tests" }] as State["todos"] } : {}) })));
      break;
    }
    case "ask1":
      work(3);
      c = set(c, "w1", question("Keep the old lock for hand runs?"));
      break;
    case "ask2":
      work(2);
      c = set(c, "w1", { ...question("Keep the old lock for hand runs?") });
      c = set(c, "w4", { status: "idle" });
      c = set(c, "s1", { proposals: [merge("w4", "Login form", "Fixes checked, security check passed.")] });
      break;
    case "failed":
      work(2);
      c = set(c, "w1", { status: "ended", banner: { kind: "error", text: "It stopped." } as State["banner"] });
      break;
  }
  return c;
}

export function ThreadsLinePreview({ state, checklist }: { state: string; checklist: boolean }) {
  const chats = chatsFor(state);
  const store = createChatStore();
  store.set(chats.slots);
  const actions = { spawn: () => Promise.resolve(), setReview: () => {} } as unknown as NodeActions;
  const todos = checklist
    ? [
        { content: "Failing tests", status: "completed", active_form: "Writing failing tests" },
        { content: "Build the line", status: "completed", active_form: "Building the line" },
        { content: "Phone", status: "in_progress", active_form: "Building the phone side" },
        { content: "Screenshots", status: "pending", active_form: "Taking screenshots" },
      ]
    : [];
  const view = state === "none" ? null : threadsOf(chats, "s1");
  // `&open=plan|threads` presses the line's button once drawn, to photograph the panel open.
  useEffect(() => {
    const which = new URLSearchParams(location.search).get("open");
    if (!which) return;
    const t = setTimeout(() => document.querySelector<HTMLButtonElement>(`${which === "plan" ? ".agent-plan button" : ".threads-handle"}[aria-expanded]`)?.click(), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <div style={{ width: "min(720px, calc(100% - 32px))", margin: "24px auto", padding: "16px 0 12px", background: "var(--pane)", border: "1px solid var(--line)", borderRadius: "var(--radius-card)" }}>
      <ChatStoreContext.Provider value={store}>
        <NodeActionsContext.Provider value={actions}>
          <MessageInput
            status="idle"
            todos={view ? [] : todos}
            onSend={() => {}}
            onStop={() => {}}
            above={<ThreadsBar slot="s1" view={view} parent={null} canStart onOpen={() => {}} newOpen={false} onNewOpen={() => {}} onResolve={() => {}} onShowPane={state === "none" || new URLSearchParams(location.search).has("inline") ? undefined : () => {}} onAnswer={() => {}} todos={todos} />}
          />
        </NodeActionsContext.Provider>
      </ChatStoreContext.Provider>
    </div>
  );
}
