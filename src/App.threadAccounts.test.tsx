import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import type { SavedChat } from "./lib/restore";

vi.setConfig({ testTimeout: 60_000 });
configure({ asyncUtilTimeout: 20_000 });
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));
// (Loaded once for each test, the real editor refuses to register a second time and takes the side pane down.)
vi.mock("./components/FullDiff", () => ({ default: () => null }));

const FOLDER = "/Users/you/projects/acme-api";
const thread = (sessionId: string, title: string): SavedChat => ({
  sessionId,
  folder: FOLDER,
  title,
  draft: "",
  active: false,
  orchestra: { role: "worker", name: title, parentSession: "c0ffee", branch: null, base: null, isolation: "shared", adopted: true },
});
// A coordinator on screen, two threads that are opened below, and one that stays asleep.
const saved: SavedChat[] = [
  { sessionId: "c0ffee", folder: FOLDER, title: "Coordinator", draft: "", active: true, orchestra: { role: "main", coordinator: true } },
  thread("9b7e01", "Login form"),
  thread("5d2f44", "API docs"),
  thread("3f1c2a", "Tests"),
];

type Args = Record<string, any>;
/** What the backend answers when a thread is asked to follow, by its name ("moved" unless the test says otherwise). */
let answers: Record<string, () => unknown>;
let setAccountFails: string | null;
/** Set: the coordinator's restart takes until this is done. */
let restart: Promise<void> | null;

async function launch(providers = false) {
  window.history.replaceState({}, "", "/?accounts=1");
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend({ providers });
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Args, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: [string, Args][] = [];
  const answer = internals.invoke;
  const slotOf = (sessionId: string) => calls.find(([c, a]) => c === "open_session" && a.sessionId === sessionId)?.[1].slot as string;
  internals.invoke = async (cmd, args = {}, options) => {
    calls.push([cmd, args]);
    if (cmd === "set_account" && setAccountFails) throw setAccountFails;
    if (cmd === "set_account" && restart) await restart;
    // (Not the mock's: the reply it plays would go on into the next test.)
    if (cmd === "send_message") return 1;
    if (cmd === "orchestra_follow_account") {
      const name = args.slot === slotOf("9b7e01") ? "Login form" : "API docs";
      return (answers[name] ?? (() => "moved"))();
    }
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByText(/(chats were|chat was) open when Lantern closed/);
  fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
  const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);
  // The coordinator is on screen; two of its threads are opened, which wakes them, and then it again.
  await waitFor(() => expect(slotOf("c0ffee")).toBeTruthy());
  const coordinator = await screen.findByRole("button", { name: /^Coordinator, Claude, acme-api/ });
  fireEvent.click(await screen.findByRole("button", { name: "Show the threads of Coordinator" }));
  for (const [id, title] of [["9b7e01", "Login form"], ["5d2f44", "API docs"]]) {
    const list = screen.getByRole("list", { name: "Threads in Coordinator" });
    fireEvent.click(within(list).getByRole("button", { name: new RegExp(`^${title}, Claude`) }));
    await waitFor(() => expect(slotOf(id)).toBeTruthy());
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    // A thread has no account of its own to choose.
    expect(screen.queryByRole("button", { name: /Signed in as Default login/ })).toBeNull();
  }
  fireEvent.click(coordinator);
  await screen.findByRole("button", { name: /Signed in as Default login/ });
  return { sent, slotOf, emit: (slot: string, event: Args) => (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("ui-event", { slot, event }) };
}

const choose = async (from: RegExp, to: string) => {
  await waitFor(() => expect((screen.getByRole("button", { name: from }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: from }));
  fireEvent.click(screen.getByRole("menuitem", { name: /^Account/ }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: to }));
};
const savedAccounts = () => JSON.parse(localStorage.getItem("settings.accountBySession") ?? "{}") as Record<string, string>;
const CLAUDE = { id: "claude", capabilities: { supports_auto_mode: true, supports_advisor: true, reports_cost_usd: true, supports_skills: true, supports_effort: true, model_switchable: true, supports_lantern_tools: true, can_lead_team: true, phone_approvals: true } };
const CODEX = { id: "codex", capabilities: { supports_auto_mode: false, supports_advisor: false, reports_cost_usd: false, supports_skills: false, supports_effort: true, model_switchable: true, supports_lantern_tools: true, can_lead_team: true, phone_approvals: false } };
/** The chat's provider was changed in place (from a phone, say). */
const configured = (slot: string, provider: typeof CLAUDE) =>
  (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("conversation-configured", { slot, provider, mode: "ask", autoApprove: false, model: null, effort: null });
const done = { kind: "turn_done", is_error: false, result: null, cost_usd: 0, duration_ms: 1, auth_hint: false, denied: 0, context_window: 200_000 };

describe("a coordinator is moved to another Claude account", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    answers = {};
    setAccountFails = null;
    restart = null;
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
  });

  it("takes its threads along, and everything is saved on the new account", async () => {
    const { sent, slotOf } = await launch();
    fireEvent.click(screen.getByRole("button", { name: /Signed in as Default login/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Account/ }));
    expect(screen.getByText(/^Its 3 threads move with it/)).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Work" }));
    await screen.findByText("Moved to Work, with all 3 of its threads.");
    expect(sent("set_account")).toEqual([{ slot: slotOf("c0ffee"), account: "work" }]);
    // One after the other, after their coordinator; the one asleep isn't woken for it.
    expect(sent("orchestra_follow_account").map((a) => a.slot)).toEqual([slotOf("9b7e01"), slotOf("5d2f44")]);
    expect(slotOf("3f1c2a")).toBeUndefined();
    // For the next launch, and to open any of them again: the asleep one too.
    await waitFor(() => expect(savedAccounts()).toMatchObject({ c0ffee: "work", "9b7e01": "work", "5d2f44": "work", "3f1c2a": "work" }));
    // They are its threads as before, in their places.
    const list = screen.getByRole("list", { name: "Threads in Coordinator" });
    expect(within(list).getAllByRole("button", { name: /, Claude/ }).map((b) => b.getAttribute("aria-label")?.split(",")[0])).toEqual(["Login form", "API docs", "Tests"]);
  });

  it("leaves a busy thread alone until its turn ends, and says so", async () => {
    let working = true;
    answers["Login form"] = () => (working ? "busy" : "moved");
    const { sent, slotOf, emit } = await launch();
    await emit(slotOf("9b7e01"), { kind: "thinking", parent: null });
    await choose(/Signed in as Default login/, "Work");
    await screen.findByText("Moved to Work. “Login form” is busy and moves to Work as soon as it's done.");
    expect(screen.getByText("Still on the default login. It moves to Work as soon as it's done.")).toBeTruthy();
    // It is still on its old account, and is saved so.
    expect(savedAccounts()).toMatchObject({ c0ffee: "work", "5d2f44": "work" });
    expect(savedAccounts()["9b7e01"] ?? "").toBe("");
    const asked = () => sent("orchestra_follow_account").filter((a) => a.slot === slotOf("9b7e01")).length;
    expect(asked()).toBe(1);
    working = false;
    await emit(slotOf("9b7e01"), done);
    await screen.findByText("Moved to Work, with all 3 of its threads.");
    expect(asked()).toBe(2);
    expect(screen.queryByText(/^Still on/)).toBeNull();
    await waitFor(() => expect(savedAccounts()["9b7e01"]).toBe("work"));
  });

  it("says which thread couldn't move, keeps it where it is, and tries again when asked", async () => {
    answers["API docs"] = () => {
      throw "Not signed in";
    };
    const { slotOf, sent } = await launch();
    await choose(/Signed in as Default login/, "Work");
    await screen.findByText("Moved to Work. “API docs” couldn't move to Work and is still on the default login: Not signed in. Try it again in Threads.");
    await waitFor(() => expect(savedAccounts()["9b7e01"]).toBe("work"));
    expect(savedAccounts()["5d2f44"] ?? "").toBe("");
    // Not asked over and over.
    await new Promise((r) => setTimeout(r, 300));
    expect(sent("orchestra_follow_account").filter((a) => a.slot === slotOf("5d2f44"))).toHaveLength(1);
    answers = {};
    fireEvent.click(screen.getByRole("button", { name: "Try moving API docs again" }));
    await screen.findByText("Moved to Work, with all 3 of its threads.");
    await waitFor(() => expect(savedAccounts()["5d2f44"]).toBe("work"));
  });

  it("gives a thread's note that comes during the coordinator's restart to its new claude, once", async () => {
    let up = () => {};
    restart = new Promise((r) => (up = r));
    const { sent, slotOf, emit } = await launch();
    await choose(/Signed in as Default login/, "Work");
    await waitFor(() => expect(sent("set_account")).toHaveLength(1));
    const notes = () => sent("send_message").filter((a) => a.slot === slotOf("c0ffee") && String(a.text).includes("Login form is done"));
    await emit(slotOf("c0ffee"), { kind: "agent_wake", text: "[Lantern: Login form is done]" });
    await new Promise((r) => setTimeout(r, 300));
    expect(notes()).toHaveLength(0);
    up();
    await waitFor(() => expect(notes()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 300));
    expect(notes()).toHaveLength(1);
  });

  it("still gives it the note when the move is refused", async () => {
    let no = (_: string) => {};
    restart = new Promise((_, reject) => (no = reject));
    const { sent, slotOf, emit } = await launch();
    await choose(/Signed in as Default login/, "Work");
    await waitFor(() => expect(sent("set_account")).toHaveLength(1));
    await emit(slotOf("c0ffee"), { kind: "agent_wake", text: "[Lantern: Login form is done]" });
    no("This chat just started on something, so it wasn't moved. Try again once it's done.");
    await screen.findByText(/^This chat just started on something/);
    await waitFor(() => expect(sent("send_message").filter((a) => String(a.text).includes("Login form is done"))).toHaveLength(1));
    expect(sent("orchestra_follow_account")).toEqual([]);
    expect(savedAccounts().c0ffee ?? "").toBe("");
  });

  it("moves none of them when it can't move itself", async () => {
    setAccountFails = "That account was removed.";
    const { sent } = await launch();
    await choose(/Signed in as Default login/, "Work");
    await screen.findByText("That account was removed.");
    expect(sent("orchestra_follow_account")).toEqual([]);
    expect(screen.getByRole("button", { name: /Signed in as Default login/ })).toBeTruthy();
  });

  it("leaves its threads where they are when it goes to another provider, where each has an account of its own, and takes them along again when it comes back", async () => {
    const { sent, slotOf } = await launch(true);
    await choose(/Signed in as Default login/, "Work");
    await screen.findByText("Moved to Work, with all 3 of its threads.");
    await configured(slotOf("c0ffee"), CODEX);
    // On Codex the coordinator has no account; its threads stay on Work, and each can be moved by itself.
    await waitFor(() => expect(screen.queryByRole("button", { name: /Signed in as Work/ })).toBeNull());
    fireEvent.click(within(screen.getByRole("list", { name: "Threads in Coordinator" })).getByRole("button", { name: /^Login form, Claude/ }));
    await choose(/Signed in as Work/, "Default login");
    await waitFor(() => expect(sent("set_account")).toContainEqual({ slot: slotOf("9b7e01"), account: null }));
    await screen.findByRole("button", { name: /Signed in as Default login/ });
    expect(sent("orchestra_follow_account")).toHaveLength(2);
    // Back on Claude Code (the default login), the one still on Work follows it; the one already there has nothing to do.
    await configured(slotOf("c0ffee"), CLAUDE);
    await waitFor(() => expect(sent("orchestra_follow_account").slice(2).map((a) => a.slot)).toEqual([slotOf("5d2f44")]));
    // And a thread goes back to having no account of its own.
    await waitFor(() => expect(screen.queryByRole("button", { name: /Signed in as Default login/ })).toBeNull());
  });

  it("takes a chat that joins a coordinator to the coordinator's account", async () => {
    // Two chats of the project with no coordinator yet: the one on screen on Work, and the project's new chats on the default login.
    localStorage.setItem("session.openChats", JSON.stringify([{ sessionId: "9b7e01", folder: FOLDER, title: "Login form", draft: "", active: true }]));
    localStorage.setItem("settings.accountBySession", JSON.stringify({ "9b7e01": "work" }));
    window.history.replaceState({}, "", "/?accounts=1");
    const { installMockBackend } = await import("./dev/mockBackend");
    installMockBackend({});
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Args, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const calls: [string, Args][] = [];
    const answer = internals.invoke;
    internals.invoke = (cmd, args = {}, options) => {
      calls.push([cmd, args]);
      return answer(cmd, args, options);
    };
    const { default: App } = await import("./App");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByRole("button", { name: /Signed in as Work/ });
    await (globalThis as unknown as { mockEmit: (e: string, p?: unknown) => Promise<void> }).mockEmit("remote-start-coordinator", FOLDER);
    const slot = calls.find(([c]) => c === "open_session")![1].slot;
    await waitFor(() => expect(calls.filter(([c]) => c === "orchestra_follow_account").map(([, a]) => a.slot)).toEqual([slot]));
    const order = calls.map(([c]) => c);
    expect(order.indexOf("orchestra_adopt_chat")).toBeLessThan(order.indexOf("orchestra_follow_account"));
    await waitFor(() => expect(savedAccounts()["9b7e01"]).toBe(""));
  });
});
