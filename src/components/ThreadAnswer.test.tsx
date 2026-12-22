import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatStoreContext, createChatStore, NodeActionsContext, type NodeActions } from "../lib/canvasContext";
import { threadsOf } from "../lib/threads";
import { useThreadAnswering } from "../lib/useThreadAnswering";
import { chatsReducer, initialChats, type Chats } from "../sessions";
import { initialState, type State } from "../store";
import { ThreadsBar } from "./ThreadsBar";

afterEach(cleanup);

const base: State = { ...initialState, status: "idle", claudePath: "/bin/claude", folder: "/p", orchestrator: true };
const set = (c: Chats, slot: string, s: Partial<State>): Chats => ({ ...c, slots: { ...c.slots, [slot]: { ...c.slots[slot], ...s } } });
const asking = (...ids: string[]): State["items"] => ids.map((id) => ({ type: "permission", id, toolName: "AskUserQuestion", input: { questions: [{ question: `Question ${id}?` }] }, decision: null })) as State["items"];
const lead = (): Chats =>
  chatsReducer(initialChats(base), { type: "in", slot: "s1", action: { type: "ui_event", event: { kind: "agent_spawned", worker: "w2", name: "Sync layer", brief: "do it", folder: "/wt/w2", branch: "lantern/w2", base: "main", isolation: "worktree", mode: "auto" } } });

/** What App does with the two: the card over the box, and the question it docks in the box's place after Answer. */
function Over({ chats }: { chats: Chats }) {
  const { threadAsk, answer } = useThreadAnswering(chats, "s1", false);
  return (
    <>
      <ThreadsBar slot="s1" view={threadsOf(chats, "s1")} parent={null} canStart onOpen={() => {}} newOpen={false} onNewOpen={() => {}} onResolve={() => {}} onAnswer={answer} />
      <div data-testid="docked">{threadAsk ? threadAsk.item.id : "box"}</div>
    </>
  );
}

function mount(chats: Chats) {
  const store = createChatStore();
  store.set(chats.slots);
  const ui = (c: Chats) => (
    <ChatStoreContext.Provider value={store}>
      <NodeActionsContext.Provider value={{ spawn: vi.fn(), setReview: vi.fn() } as unknown as NodeActions}>
        <Over chats={c} />
      </NodeActionsContext.Provider>
    </ChatStoreContext.Provider>
  );
  const view = render(ui(chats));
  return (c: Chats) => view.rerender(ui(c));
}

describe("Answer on a thread's question card", () => {
  it("docks the question, and the thread's next question waits for its own Answer tap", () => {
    const rerender = mount(set(lead(), "w2", { status: "running", items: asking("q1") }));
    expect(screen.getByTestId("docked").textContent).toBe("box");
    fireEvent.click(within(screen.getByRole("region", { name: "A thread needs you" })).getByRole("button", { name: "Answer" }));
    expect(screen.getByTestId("docked").textContent).toBe("q1");
    // It is answered and the thread asks the next at once: the box comes back, with the second as a card.
    const next = asking("q1", "q2");
    (next[0] as { decision: string | null }).decision = "allow";
    rerender(set(lead(), "w2", { status: "running", items: next }));
    expect(screen.getByTestId("docked").textContent).toBe("box");
    const card = screen.getByRole("region", { name: "A thread needs you" });
    expect(card.textContent).toContain("Question q2?");
    fireEvent.click(within(card).getByRole("button", { name: "Answer" }));
    expect(screen.getByTestId("docked").textContent).toBe("q2");
  });
});
