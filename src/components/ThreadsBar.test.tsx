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

function mount(chats: Chats, slot: string, extra: { newOpen?: boolean; onNewOpen?: (open: boolean) => void } = {}) {
  const store = createChatStore();
  store.set(chats.slots);
  const onOpen = vi.fn();
  const onResolve = vi.fn();
  const actions = { spawn: vi.fn(() => Promise.resolve()), setReview: vi.fn() } as unknown as NodeActions;
  const parent = chats.agents[slot] ? { slot: chats.agents[slot].parent, title: "Native app" } : null;
  render(
    <ChatStoreContext.Provider value={store}>
      <NodeActionsContext.Provider value={actions}>
        <ThreadsBar slot={slot} view={threadsOf(chats, slot)} parent={parent} canStart={!parent} onOpen={onOpen} newOpen={extra.newOpen ?? false} onNewOpen={extra.onNewOpen ?? (() => {})} onResolve={onResolve} />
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
    expect(line().textContent).toContain("3 threads · 1 needs you · 1 working");
    expect(line().getAttribute("aria-expanded")).toBe("false");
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

  it("shows a thread's branch waiting for a merge as a card over the line", () => {
    const proposal = { worker: "w1", name: "Login form", branch: "lantern/w1", into: "main", summary: "Ready.", commits: 1, files: [], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0 } as MergeProposal;
    mount(set(three(), "s1", { proposals: [proposal] }), "s1");
    expect(line().textContent).toContain("3 threads · 1 needs you · 1 ready to merge · 1 working");
    expect(document.querySelector(".merge-card")).toBeTruthy();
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
    expect(line().textContent).toContain("2 threads · 1 needs you · 1 ready to merge");
    fireEvent.click(line());
    const list = screen.getByRole("region", { name: "Threads" });
    expect([...list.querySelectorAll(".threads-group-title")].map((t) => t.textContent)).toEqual(["Waiting on you1", "Ready to merge1", "Resolved1"]);
    // Folded until opened; a resolved thread reopens from its row.
    expect(within(list).queryByText("Insights tab")).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: /Resolved/ }));
    fireEvent.click(within(list).getByRole("button", { name: "Reopen" }));
    expect(onResolve).toHaveBeenCalledWith("w3", false);
  });

  it("offers the threads the chat suggested, with why, Start and Dismiss, even before it has threads", () => {
    const c = set(initialChats(base), "s1", { suggestions: [{ id: "s1", name: "Tests for login", why: "Nothing covers the lockout.", brief: "b" }] });
    mount(c, "s1");
    const card = screen.getByRole("region", { name: "Suggested threads" });
    expect(card.textContent).toContain("Tests for login");
    expect(card.textContent).toContain("Nothing covers the lockout.");
    expect(within(card).getByRole("button", { name: "Start" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Dismiss Tests for login" })).toBeTruthy();
  });
});

describe("the pills over a chat's box", () => {
  it("has a pill for each open thread with its dot, its step and a bar from its own checklist, and a pill opens its thread", () => {
    const todos = [{ content: "Tests", status: "completed", active_form: "Writing tests" }, { content: "Card", status: "in_progress", active_form: "Building the card" }, { content: "Phone", status: "pending", active_form: "Phone" }];
    const { onOpen } = mount(set(three(), "w3", { todos }), "s1");
    const pills = within(screen.getByRole("list", { name: "Threads" })).getAllByRole("button");
    expect(pills).toHaveLength(3);
    const insights = screen.getByRole("button", { name: "Insights tab: 2 of 3 · Building the card" });
    expect(within(insights).getByRole("progressbar", { name: "1 of 3 steps done" })).toBeTruthy();
    expect(insights.className).toContain("working");
    // One with no checklist says its status and has no bar.
    const login = screen.getByRole("button", { name: "Login form: Done" });
    expect(within(login).queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("button", { name: /^Sync layer: Needs you/ }).className).toContain("needs");
    fireEvent.click(insights);
    expect(onOpen).toHaveBeenCalledWith("w3");
  });
});
