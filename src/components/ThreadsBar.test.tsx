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
  const actions = { spawn: vi.fn(() => Promise.resolve()), setReview: vi.fn() } as unknown as NodeActions;
  const parent = chats.agents[slot] ? { slot: chats.agents[slot].parent, title: "Native app" } : null;
  render(
    <ChatStoreContext.Provider value={store}>
      <NodeActionsContext.Provider value={actions}>
        <ThreadsBar slot={slot} view={threadsOf(chats, slot)} parent={parent} canStart={!parent} onOpen={onOpen} newOpen={extra.newOpen ?? false} onNewOpen={extra.onNewOpen ?? (() => {})} />
      </NodeActionsContext.Provider>
    </ChatStoreContext.Provider>,
  );
  return { onOpen };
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
    expect(screen.getByRole("button", { name: /Review:/ })).toBeTruthy();
  });

  it("shows the New thread form when asked, even before the chat has threads", () => {
    mount(initialChats(base), "s1", { newOpen: true });
    expect(screen.getByRole("dialog", { name: "New thread" })).toBeTruthy();
  });

  it("shows a thread's branch waiting for a merge as a card over the line", () => {
    const proposal = { worker: "w1", name: "Login form", branch: "lantern/w1", into: "main", summary: "Ready.", commits: 1, files: [], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0 } as MergeProposal;
    mount(set(three(), "s1", { proposals: [proposal] }), "s1");
    expect(line().textContent).toContain("3 threads · 2 need you");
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
