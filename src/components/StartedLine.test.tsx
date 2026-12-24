import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatStoreContext, createChatStore } from "../lib/canvasContext";
import { SlotContext } from "../lib/slot";
import { initialState, type State } from "../store";
import { StartedLine } from "./StartedLine";

afterEach(cleanup);

const lead: State = { ...initialState, status: "idle" };
const thread: State = { ...initialState, status: "idle" };

function mount(find: (name: string) => string | null = () => "s2") {
  const store = createChatStore();
  store.set({ s1: lead, s2: thread });
  const open = vi.fn();
  render(
    <ChatStoreContext.Provider value={store}>
      <SlotContext.Provider value="s1">
        <StartedLine name="Login form" where="lantern/login-form" find={find} onOpen={open} />
      </SlotContext.Provider>
    </ChatStoreContext.Provider>,
  );
  return { store, open };
}

const proposal = { id: "m1", worker: "s2", status: "open" } as unknown as State["proposals"][number];

describe("a started thread's line", () => {
  it("says when the thread needs you, or its branch waits to be merged, and opens the thread from anywhere on it", () => {
    const { store, open } = mount();
    expect(screen.getByRole("button", { name: "Login form, done. Open thread" })).toHaveTextContent(/^Login form$/);
    act(() => store.set({ s1: lead, s2: { ...thread, items: [{ type: "permission", id: "p", toolName: "Bash", input: { command: "ls" }, decision: null }] } }));
    expect(screen.getByRole("button", { name: "Login form, needs you. Open thread" })).toHaveTextContent("Needs you");
    // The state is marked is-needs: a bare "asks" or "failed" would take another component's spacing and colour.
    expect(screen.getByRole("button", { name: /needs you/ })).toHaveClass("thread-line", "is-needs", { exact: true });
    act(() => store.set({ s1: { ...lead, proposals: [proposal] }, s2: thread }));
    expect(screen.getByRole("button", { name: "Login form, ready to merge. Open thread" })).toHaveTextContent("Ready to merge");
    fireEvent.click(screen.getByText("Login form"));
    expect(open).toHaveBeenCalledWith("s2");
  });

  it("says it is closed, with nothing to press, once the thread is gone", () => {
    let there = true;
    const { store } = mount(() => (there ? "s2" : null));
    there = false;
    act(() => store.set({ s1: lead }));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Closed")).toBeInTheDocument();
  });
});
