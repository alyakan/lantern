import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatStoreContext, createChatStore, NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import { threadsOf } from "../lib/threads";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { initialState, type MergeProposal, type State } from "../store";
import { ThreadsBar } from "./ThreadsBar";

afterEach(cleanup);

const base: State = { ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/p", orchestrator: true };
const start = (c: Chats, slot: string, name: string): Chats =>
  chatsReducer(c, { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "agent_spawned", worker: slot, name, brief: "do it", folder: `/wt/${slot}`, branch: `lantern/${slot}`, base: "main", isolation: "worktree", mode: "auto" } } });
const set = (c: Chats, slot: string, s: Partial<State>): Chats => ({ ...c, slots: { ...c.slots, [slot]: { ...c.slots[slot], ...s } } });

/** Three threads: one asks the user, one works, one is done. */
function three(): Chats {
  let c = start(start(start(initialChats(base), "w1", "Login form"), "w2", "Sync layer"), "w3", "Insights tab");
  c = set(c, "w1", { status: "idle", thinking: false, items: [{ type: "assistant", id: "a", text: "Built the form." }] as State["items"] });
  c = set(c, "w2", { status: "running", items: [{ type: "permission", id: "p", toolName: "Bash", input: {}, decision: null }] as State["items"] });
  c = set(c, "w3", { status: "running" });
  return c;
}

function mount(chats: Chats, slot: string, extra: { newOpen?: boolean; onNewOpen?: (open: boolean) => void; onAnswer?: (slot: string) => void; inChat?: boolean; space?: Parameters<typeof threadsOf>[3] } = {}) {
  const store = createChatStore();
  store.set(chats.slots);
  const onOpen = vi.fn();
  const onResolve = vi.fn();
  const actions = { spawn: vi.fn(() => Promise.resolve()), setReview: vi.fn(), removeMergedWorktree: vi.fn(() => Promise.resolve()) } as unknown as NodeActions;
  const parent = chats.agents[slot] ? { slot: chats.agents[slot].parent, title: "Native app" } : null;
  render(
    <ChatStoreContext.Provider value={store}>
      <NodeActionsContext.Provider value={actions}>
        <ThreadsBar slot={slot} view={threadsOf(chats, slot, {}, extra.space)} parent={parent} canStart={!parent} onOpen={onOpen} newOpen={extra.newOpen ?? false} onNewOpen={extra.onNewOpen ?? (() => {})} onResolve={onResolve} onAnswer={extra.onAnswer} inChat={extra.inChat} />
      </NodeActionsContext.Provider>
    </ChatStoreContext.Provider>,
  );
  return { onOpen, onResolve, actions };
}

const line = () => screen.getByRole("button", { name: /^Threads,/ });

describe("the Threads line over a chat's box", () => {
  it("draws nothing for a chat with no threads", () => {
    mount(initialChats(base), "s1");
    expect(screen.queryByRole("button", { name: /^Threads,/ })).toBeNull();
    expect(document.querySelector(".threads")).toBeNull();
  });

  it("says how many threads there are and what they need, and stays shut until pressed", () => {
    mount(three(), "s1");
    expect(line().textContent).toContain("1 working · 1 needs you · 3 threads");
    expect(line().getAttribute("aria-expanded")).toBe("false");
  });

  it("says what a sleeping thread's worktree gave back, and offers a merged one's removal", async () => {
    const c = set(three(), "w1", { agentAsleep: true });
    const { actions } = mount(c, "s1", { space: { w1: { cleared: 16_200_000_000, offer: { bytes: 90_000_000, ignored: [] }, aside: null } } });
    fireEvent.click(line());
    expect(screen.getByText("Cleared 16 GB of build files · Merged, its worktree takes 90 MB")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove Login form's worktree…" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove worktree" }));
    expect(actions.removeMergedWorktree).toHaveBeenCalledWith("w1", []);
  });

  it("opens to the threads grouped Waiting on you, Working, Idle, and a row goes to its thread", () => {
    const { onOpen } = mount(three(), "s1");
    fireEvent.click(line());
    expect(line().getAttribute("aria-expanded")).toBe("true");
    const list = screen.getByRole("region", { name: "Threads" });
    expect([...list.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Waiting on you1", "Working1", "Idle1"]);
    fireEvent.click(within(list).getByRole("button", { name: /Sync layer/ }));
    expect(onOpen).toHaveBeenCalledWith("w2");
  });

  it("offers a new thread and the review switch while open", () => {
    const onNewOpen = vi.fn();
    mount(three(), "s1", { onNewOpen });
    fireEvent.click(line());
    fireEvent.click(screen.getByRole("button", { name: "+ New thread" }));
    expect(onNewOpen).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: /Review before merging:/ })).toBeTruthy();
  });

  it("offers the approvals switch off, turns it on without touching the review switch, and says it needs Auto", () => {
    const { actions } = mount(set(three(), "s1", { review: { on: true }, mode: "ask" }), "s1");
    fireEvent.click(line());
    const sw = screen.getByRole("switch", { name: /Let it answer its threads' approvals: Off/ });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(sw.getAttribute("title")).toContain("Auto");
    expect(screen.queryByText(/Works only while this chat's Permissions are Auto/)).toBeNull();
    fireEvent.click(sw);
    expect(actions.setReview).toHaveBeenCalledWith("s1", { on: true, answers: true });
  });

  it("shows the approvals switch on, says it does nothing on Ask, and turns it off keeping the review switch", () => {
    const { actions } = mount(set(three(), "s1", { review: { on: true, answers: true }, mode: "ask" }), "s1");
    fireEvent.click(line());
    expect(screen.getByText(/Works only while this chat's Permissions are Auto/)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: /Let it answer its threads' approvals: On/ }));
    expect(actions.setReview).toHaveBeenCalledWith("s1", { on: true, answers: false });
  });

  it("says nothing about Auto while the chat is on it", () => {
    mount(set(three(), "s1", { review: { on: false, answers: true }, mode: "auto" }), "s1");
    fireEvent.click(line());
    expect(screen.getByRole("switch", { name: /approvals: On/ })).toBeTruthy();
    expect(screen.queryByText(/Works only while this chat's Permissions are Auto/)).toBeNull();
  });

  it("shows the New thread form when asked, even before the chat has threads", () => {
    mount(initialChats(base), "s1", { newOpen: true });
    expect(screen.getByRole("dialog", { name: "New thread" })).toBeTruthy();
  });

  it("only counts a branch waiting for a merge: its card is in the chat", () => {
    const proposal = { worker: "w1", name: "Login form", branch: "lantern/w1", into: "main", summary: "Ready.", commits: 1, files: [], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0 } as MergeProposal;
    mount(set(three(), "s1", { proposals: [proposal] }), "s1");
    expect(line().textContent).toContain("1 working · 2 need you · 3 threads");
    expect(screen.getByRole("region", { name: "A thread needs you" }).textContent).not.toContain("Ready to merge");
    expect(document.querySelector(".rtm, .merge-card")).toBeNull();
    // Where there is no conversation on screen (Cards), it is said over the box, and Look goes to the thread's chat.
    cleanup();
    const { onOpen } = mount(set(set(three(), "w2", { items: [] }), "s1", { proposals: [proposal] }), "s1", { inChat: false });
    fireEvent.click(within(screen.getByRole("region", { name: "A thread needs you" })).getByRole("button", { name: "Look" }));
    expect(onOpen).toHaveBeenCalledWith("w1");
  });
});

describe("in a thread", () => {
  it("links back to the chat it was started from, and has no line of its own", () => {
    const { onOpen } = mount(three(), "w2");
    expect(screen.queryByRole("button", { name: /^Threads,/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Native app" }));
    expect(onOpen).toHaveBeenCalledWith("s1");
    expect(screen.getByRole("button", { name: "Back to Native app" }).textContent).toContain("from Native app");
  });
});

describe("a coordinator's threads", () => {
  const proposal = (worker: string): MergeProposal => ({ worker, name: worker, branch: `lantern/${worker}`, into: "main", summary: "", commits: 1, files: [], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0 });

  it("puts a branch waiting on a merge under Ready to merge, and a resolved thread folded under Resolved", () => {
    let c = three();
    c = set(c, "s1", { proposals: [proposal("w1")] });
    c = chatsReducer(c, { type: "set_resolved", slot: "w3", resolved: true, at: 1 });
    c = set(c, "w3", { status: "idle" });
    const { onResolve } = mount(c, "s1");
    expect(line().textContent).toContain("2 need you · 2 threads");
    fireEvent.click(line());
    const list = screen.getByRole("region", { name: "Threads" });
    expect([...list.querySelectorAll(".threads-group-title")].map((t) => t.textContent)).toEqual(["Waiting on you1", "Ready to merge1", "Resolved1"]);
    // Folded until opened; a resolved thread reopens from its row.
    expect(within(list).queryByText("Insights tab")).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: /Resolved/ }));
    fireEvent.click(within(list).getByRole("button", { name: "Reopen" }));
    expect(onResolve).toHaveBeenCalledWith("w3", false);
  });

  it("marks its threads as the panel does: idle is quiet, green only for a branch waiting on a merge", () => {
    let c = three();
    c = set(c, "w3", { status: "idle", thinking: false, items: [{ type: "assistant", id: "b", text: "Done." }] as State["items"] });
    c = set(c, "s1", { proposals: [proposal("w1")] });
    mount(c, "s1");
    fireEvent.click(line());
    const dot = (name: string) => within(screen.getByRole("region", { name: "Threads" })).getByRole("button", { name: new RegExp(name) }).querySelector(".node-dot")!.className;
    expect(dot("Insights tab")).toBe("node-dot thread-dot idle");
    expect(dot("Login form")).toBe("node-dot thread-dot ready");
    expect(dot("Sync layer")).toBe("node-dot thread-dot waiting");
    cleanup();
    mount(chatsReducer(c, { type: "set_resolved", slot: "w3", resolved: true, at: 1 }), "s1");
    fireEvent.click(line());
    fireEvent.click(within(screen.getByRole("region", { name: "Threads" })).getByRole("button", { name: /Resolved/ }));
    expect(dot("Insights tab")).toBe("node-dot thread-dot ended");
  });

  it("leaves the threads the chat suggested to the chat, and has them where there is none on screen", () => {
    const c = set(initialChats(base), "s1", { suggestions: [{ id: "s1", name: "Tests for login", why: "Nothing covers the **lockout**.", brief: "b" }] });
    mount(c, "s1");
    expect(document.querySelector(".threads")).toBeNull();
    cleanup();
    mount(c, "s1", { inChat: false });
    const card = screen.getByRole("region", { name: "Suggested threads" });
    expect(card.textContent).toContain("Tests for login");
    expect(card.textContent).toContain("Nothing covers the lockout.");
    expect(within(card).getByRole("button", { name: "Start" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Dismiss Tests for login" })).toBeTruthy();
  });
});

describe("the ask cards over a chat's box", () => {
  const question = (text: string): Partial<State> => ({ status: "running", items: [{ type: "permission", id: "q", toolName: "AskUserQuestion", input: { questions: [{ question: text }] }, decision: null }] as State["items"] });
  const merge = { worker: "w1", name: "Login form", branch: "lantern/w1", into: "main", summary: "Fixes checked, security check passed.", commits: 1, files: [], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0 } as MergeProposal;

  it("has no card, and no pill for any thread, when nothing needs the user", () => {
    mount(set(set(three(), "w2", { status: "running", items: [] }), "w3", { status: "running" }), "s1");
    expect(document.querySelector(".ask")).toBeNull();
    expect(document.querySelector(".tpills")).toBeNull();
    expect(line().textContent).toContain("2 working · 3 threads");
  });

  it("says who asks and the question, and Answer hands it to the box", () => {
    const onAnswer = vi.fn();
    mount(set(three(), "w2", question("Keep the old lock for hand runs?")), "s1", { onAnswer });
    const card = screen.getByRole("region", { name: "A thread needs you" });
    expect(card.textContent).toContain("Sync layer asks");
    expect(card.textContent).toContain("Keep the old lock for hand runs?");
    fireEvent.click(within(card).getByRole("button", { name: "Answer" }));
    expect(onAnswer).toHaveBeenCalledWith("w2");
  });

  it("stacks two that wait: 1 of 2, and the arrows go to the next", () => {
    const { onOpen } = mount(set(three(), "w3", { status: "ended", banner: { kind: "error", text: "It stopped." } as State["banner"] }), "s1");
    const stack = screen.getByRole("region", { name: "2 threads need you" });
    expect(stack.textContent).toContain("1 of 2");
    expect((within(stack).getByRole("button", { name: "Previous" }) as HTMLButtonElement).disabled).toBe(true);
    // The tool ask comes first; the thread that stopped is the next card.
    fireEvent.click(within(stack).getByRole("button", { name: "Look" }));
    expect(onOpen).toHaveBeenCalledWith("w2");
    fireEvent.click(within(stack).getByRole("button", { name: "Next" }));
    expect(stack.textContent).toContain("2 of 2");
    expect(stack.textContent).toContain("Insights tab · Stopped");
  });

  it("says a thread stopped on an error, in red, and Look opens it", () => {
    const c = set(set(three(), "w2", { status: "idle", items: [] }), "w3", { status: "ended", banner: { kind: "error", text: "It stopped." } as State["banner"] });
    const { onOpen } = mount(c, "s1");
    const card = screen.getByRole("region", { name: "A thread needs you" });
    expect(card.className).toContain("failed");
    expect(card.textContent).toContain("Insights tab · Stopped");
    fireEvent.click(within(card).getByRole("button", { name: "Look" }));
    expect(onOpen).toHaveBeenCalledWith("w3");
  });
  it("still counts the merge of a thread marked resolved, and says it in the control and its label", () => {
    let c = set(set(three(), "w2", { status: "idle", items: [] }), "w3", { status: "idle" });
    c = chatsReducer(set(c, "s1", { proposals: [merge] }), { type: "set_resolved", slot: "w1", resolved: true });
    mount(c, "s1");
    expect(document.querySelector(".ask")).toBeNull();
    // What is said is what is shown, nothing more or less.
    expect(line().getAttribute("aria-label")).toBe(`Threads, ${line().textContent}`);
    expect(line().textContent).toContain("1 needs you");
  });

  it("says nothing of a failed thread with a merge to answer: the merge, in the chat, is what is asked", () => {
    const c = set(set(set(three(), "w2", { status: "idle", items: [] }), "w3", { status: "ended", banner: { kind: "error", text: "It stopped." } as State["banner"] }), "s1", { proposals: [{ ...merge, worker: "w3" }] });
    mount(c, "s1");
    expect(document.querySelector(".ask")).toBeNull();
    expect(line().textContent).toContain("1 needs you");
  });
});
