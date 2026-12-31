import { beforeEach, describe, expect, it, vi } from "vitest";
import { findButton } from "./testButtons";
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import type { SavedChat } from "./lib/restore";

// These render the whole app against the mock backend, which a loaded CI runner can take longer than
// vitest's default 5 s to do.
vi.setConfig({ testTimeout: 60_000 });
// Their finds and waits take as long on such a runner: the default 1 s is for a component, not the whole app.
configure({ asyncUtilTimeout: 20_000 });

// The editor isn't needed here, and doesn't load in jsdom.
// The diff and file viewers load lazily and may still ask for its theme names before a test ends.
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));

// Shrinking a pasted picture takes a canvas, which jsdom hasn't.
const shrunk: { next: number } = { next: 0 };
vi.mock("./lib/images", async (actual) => ({
  ...(await actual<typeof import("./lib/images")>()),
  shrinkImage: async () => ({ media_type: "image/png", data: `picture${++shrunk.next}` }),
}));

// What was kept of the unsent pictures (IndexedDB in the app, which jsdom hasn't).
const stored: { current: Record<string, unknown> } = { current: {} };
vi.mock("./lib/draftPictures", async (actual) => ({
  ...(await actual<typeof import("./lib/draftPictures")>()),
  loadKeptPictures: async () => stored.current,
  saveKeptPictures: async (next: Record<string, unknown>) => {
    stored.current = next;
  },
}));

const FOLDER = "/Users/you/projects/acme-api";
const OTHER = "/Users/you/projects/web-dashboard";
const lastTime: SavedChat[] = [
  { sessionId: "9b7e01", folder: FOLDER, title: "Retry transient fetch errors", draft: "", active: false },
  { sessionId: "3f1c2a", folder: OTHER, title: "Fix the login redirect", draft: "and log the state param", active: true },
];

type Call = [string, Record<string, unknown> | undefined];

/** A sidebar row by its chat's title: the tooltip has it on its first line, and what the chat is doing after it. */
const titled = (title: string | RegExp) => (_: string, el: Element | null) => {
  const first = el?.getAttribute("title")?.split("\n")[0] ?? "";
  return typeof title === "string" ? first === title : title.test(first);
};

/** Opens the app with the chats from last time on offer, recording every command it sends to the backend. */
async function launch(offered = true, markerFile = false, providers = false): Promise<Call[]> {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend({ providers });
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: Call[] = [];
  const answer = internals.invoke;
  internals.invoke = (cmd, args, options) => {
    calls.push([cmd, args]);
    // The file a swap script leaves for the next launch (the mock backend says there is none).
    if (cmd === "take_restore_marker" && markerFile) return Promise.resolve(true);
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  if (offered) await screen.findByText(/(chats were|chat was) open when Lantern closed/);
  return calls;
}

describe("restoring chats at launch", () => {
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(lastTime));
  });

  it("brings every chat back, the one that was on screen on screen with its unsent text", async () => {
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    expect(screen.getByRole("textbox")).toHaveValue("and log the state param");
    expect(screen.queryByText(/were open when Lantern closed/)).toBeNull();
    // Both are saved as open now, the one on screen marked so.
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(saved.map((c) => [c.sessionId, c.active])).toEqual([["3f1c2a", true], ["9b7e01", false]]);
    });
  });

  it("starts only the chat on screen and leaves the others asleep in the sidebar until they are opened", async () => {
    const calls = await launch();
    const opened = () => calls.filter(([c]) => c === "open_session").map(([, a]) => a?.sessionId);
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    // The other chat is there to click, with its title, but has no claude and no history yet.
    const asleep = await screen.findByTitle(titled("Retry transient fetch errors"));
    expect(opened()).toEqual(["3f1c2a"]);
    fireEvent.click(asleep);
    await waitFor(() => expect(opened()).toEqual(["3f1c2a", "9b7e01"]));
    // Asleep or awake, both stay saved, so quitting in between loses nothing.
    const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
    expect(saved.map((c) => c.sessionId).sort()).toEqual(["3f1c2a", "9b7e01"]);
  });

  it("puts a chat that has sat idle off screen to sleep, and wakes it when it is opened again", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], shouldAdvanceTime: true });
    try {
      const calls = await launch();
      const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);
      fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
      await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
      // Opening the other chat leaves the first one off screen and idle: its clock starts.
      fireEvent.click(await screen.findByTitle(titled("Retry transient fetch errors")));
      await waitFor(() => expect(sent("open_session")).toHaveLength(2));
      await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
      expect(sent("close_session")).toEqual([]);
      // Ten minutes later (the default) it is put to sleep: its process is closed, and the sidebar still has it.
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await vi.advanceTimersByTimeAsync(31_000);
      await waitFor(() => expect(sent("close_session")).toHaveLength(1));
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      const slept = saved.find((c) => c.sessionId === "3f1c2a");
      expect(slept).toBeDefined();
      // The mock gives every chat the same first prompt, so two rows can share a title: the one that isn't the open chat is it.
      const row = screen.getAllByTitle(titled(slept!.title)).find((el) => el.getAttribute("aria-current") !== "true");
      expect(row).toBeDefined();
      // Opening it brings it back.
      fireEvent.click(row!);
      await waitFor(() => expect(sent("open_session")).toHaveLength(3));
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts a chat back in the worktree it was in when it reopens, and again each time it wakes from sleep", async () => {
    localStorage.setItem("settings.worktreeBySession", JSON.stringify({ "3f1c2a": "/Users/you/projects/web-dashboard-wt/login" }));
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], shouldAdvanceTime: true });
    try {
      const calls = await launch();
      const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);
      const pins = () => sent("pin_worktree").map((a) => a?.path);
      fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
      await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
      await waitFor(() => expect(pins()).toEqual(["/Users/you/projects/web-dashboard-wt/login"]));
      // The other chat, which has no worktree, isn't put in one.
      fireEvent.click(await screen.findByTitle(titled("Retry transient fetch errors")));
      await waitFor(() => expect(sent("open_session")).toHaveLength(2));
      await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
      // The first chat sleeps (its slot, and the worktree in it, are gone), then is opened again: it goes back in.
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await vi.advanceTimersByTimeAsync(31_000);
      await waitFor(() => expect(sent("close_session")).toHaveLength(1));
      const row = screen.getAllByTitle(titled(JSON.parse(localStorage.getItem("session.openChats") ?? "[]").find((c: SavedChat) => c.sessionId === "3f1c2a").title)).find((el) => el.getAttribute("aria-current") !== "true");
      fireEvent.click(row!);
      await waitFor(() => expect(sent("open_session")).toHaveLength(3));
      await waitFor(() => expect(pins()).toEqual(["/Users/you/projects/web-dashboard-wt/login", "/Users/you/projects/web-dashboard-wt/login"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("wakes a chat on the mode it was saved in, not the mode of the chat that was open when it was put to sleep", async () => {
    localStorage.setItem("settings.modeBySession", JSON.stringify({ "9b7e01": "auto", "3f1c2a": "ask" }));
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    fireEvent.click(await screen.findByTitle(titled("Retry transient fetch errors")));
    await waitFor(() => expect(calls.filter(([c]) => c === "open_session")).toHaveLength(2));
    const woken = calls.filter(([c]) => c === "open_session").map(([, a]) => a as { sessionId: string; settings: { mode: string } });
    expect(woken.map((a) => [a.sessionId, a.settings.mode])).toEqual([["3f1c2a", "ask"], ["9b7e01", "auto"]]);
    // Nor was its saved mode written over while it slept.
    expect(JSON.parse(localStorage.getItem("settings.modeBySession") ?? "{}")["9b7e01"]).toBe("auto");
  });

  it("opens a long session at its last turns and shows the earlier ones when asked", async () => {
    window.history.replaceState({}, "", "/?earlier");
    try {
      const calls = await launch();
      fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
      const more = await screen.findByRole("button", { name: /Show earlier messages/ });
      expect(more).toHaveTextContent("1 earlier turn");
      expect(screen.queryByText("Where does fetchJson live?")).toBeNull();
      fireEvent.click(more);
      await screen.findByText("Where does fetchJson live?");
      // Nothing is left to load: the bar goes, and what it asked the backend for was the one turn it was missing.
      expect(screen.queryByRole("button", { name: /Show earlier messages/ })).toBeNull();
      const asked = calls.filter(([c]) => c === "earlier_events").map(([, a]) => a);
      expect(asked).toEqual([{ folder: OTHER, sessionId: "3f1c2a", hidden: 1 }]);
      // A long chat is still named by what the backend knows of it (a title already made), not left with a prompt from the middle.
      expect(calls.some(([c, a]) => c === "title_session" && a?.sessionId === "3f1c2a")).toBe(true);
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("keeps an asleep chat's title and unsent text across a save", async () => {
    localStorage.setItem("session.openChats", JSON.stringify([{ ...lastTime[0], draft: "and the jitter?" }, lastTime[1]]));
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByTitle(titled("Retry transient fetch errors"));
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(saved.find((c) => c.sessionId === "9b7e01")).toMatchObject({ title: "Retry transient fetch errors", draft: "and the jitter?", active: false });
    });
  });

  it("brings one back on its own, and keeps offering the rest", async () => {
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /Retry transient fetch errors/ }));
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(saved.map((c) => c.sessionId)).toEqual(["9b7e01", "3f1c2a"]);
    });
  });

  it("brings every chat back by itself after a restart to update, without offering them first", async () => {
    localStorage.setItem("session.restoreAfterUpdate", String(Date.now()));
    const calls = await launch(false);
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    expect(screen.getByRole("textbox")).toHaveValue("and log the state param");
    expect(screen.queryByText(/were open when Lantern closed/)).toBeNull();
    // The chat on screen is running again; the other is in the sidebar, asleep, and both stay saved.
    expect(await screen.findByTitle(titled("Retry transient fetch errors"))).toBeInTheDocument();
    expect(calls.filter(([c]) => c === "open_session").map(([, a]) => a?.sessionId)).toEqual(["3f1c2a"]);
    // The last project isn't also reopened as a fresh chat beside them.
    expect(calls.filter(([c]) => c === "start_session")).toEqual([]);
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(saved.map((c) => c.sessionId).sort()).toEqual(["3f1c2a", "9b7e01"]);
    });
    // Used up: a later launch that isn't after an update offers the chats as usual.
    expect(localStorage.getItem("session.restoreAfterUpdate")).toBeNull();
  });

  it("brings a Codex chat back on Codex after a restart to update, and the Claude chat beside it on Claude", async () => {
    localStorage.setItem("session.restoreAfterUpdate", String(Date.now()));
    localStorage.setItem("settings.providerBySession", JSON.stringify({ "3f1c2a": "codex" }));
    const calls = await launch(false, false, true);
    await screen.findByPlaceholderText("Ask Codex…");
    const opened = () => calls.filter(([c]) => c === "open_session").map(([, a]) => a as { sessionId: string; claudePath: string; settings: { provider?: string; mode: string } });
    expect(opened().map((a) => [a.sessionId, a.claudePath, a.settings.provider, a.settings.mode])).toEqual([["3f1c2a", "/Users/you/.local/bin/codex", "codex", "ask"]]);
    // Nothing started the project's chat over them, and the other one wakes as Claude's.
    expect(calls.filter(([c]) => c === "start_session")).toEqual([]);
    fireEvent.click(await screen.findByTitle(titled("Retry transient fetch errors")));
    await waitFor(() => expect(opened()).toHaveLength(2));
    expect(opened()[1]).toMatchObject({ sessionId: "9b7e01", claudePath: "/Users/you/.local/bin/claude" });
    expect(opened()[1].settings.provider).toBeUndefined();
    // Codex can start threads (Lantern's tools reach it), so its chat comes back able to, as a Claude chat does.
    expect((opened()[0].settings as { orchestrator?: boolean }).orchestrator).toBe(true);
  });

  it("brings a Claude chat saved before threads back able to start them, and one in Step by step without", async () => {
    localStorage.setItem("session.restoreAfterUpdate", String(Date.now()));
    localStorage.setItem("settings.modeBySession", JSON.stringify({ "9b7e01": "steps" }));
    const calls = await launch(false);
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    const opened = () => calls.filter(([c]) => c === "open_session").map(([, a]) => a as { sessionId: string; settings: { orchestrator?: boolean } });
    // Saved as an ordinary chat (no Lead role, as every chat before threads was), it comes back as a chat that can start them.
    expect(opened().map((a) => [a.sessionId, a.settings.orchestrator])).toEqual([["3f1c2a", true]]);
    // The user can start one too: New offers a Thread of the chat on screen.
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    await waitFor(() => expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toContain("Thread⇧⌘N"));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(await screen.findByTitle(titled("Retry transient fetch errors")));
    await waitFor(() => expect(opened()).toHaveLength(2));
    expect(opened()[1].sessionId).toBe("9b7e01");
    expect(opened()[1].settings.orchestrator).toBeUndefined();
  });

  it("brings every chat back by itself after a restart that left a marker file instead of marking storage", async () => {
    const calls = await launch(false, true);
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    expect(screen.queryByText(/were open when Lantern closed/)).toBeNull();
    expect(await screen.findByTitle(titled("Retry transient fetch errors"))).toBeInTheDocument();
    expect(calls.filter(([c]) => c === "open_session").map(([, a]) => a?.sessionId)).toEqual(["3f1c2a"]);
    expect(calls.filter(([c]) => c === "start_session")).toEqual([]);
  });

  it("reopens the last project as usual after a restart to update when there were no chats to bring back", async () => {
    localStorage.setItem("session.restoreAfterUpdate", String(Date.now()));
    localStorage.setItem("session.openChats", "[]");
    const calls = await launch(false);
    await waitFor(() => expect(calls.filter(([c]) => c === "start_session").map(([, a]) => a?.folder)).toEqual([FOLDER]));
    expect(localStorage.getItem("session.restoreAfterUpdate")).toBeNull();
  });

  it("only offers the chats when the mark of a restart to update is from long ago", async () => {
    localStorage.setItem("session.restoreAfterUpdate", String(Date.now() - 60 * 60_000));
    const calls = await launch();
    expect(calls.filter(([c]) => c === "open_session")).toEqual([]);
  });

  it("stops offering them once dismissed", async () => {
    await launch();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/were open when Lantern closed/)).toBeNull();
    await waitFor(() => expect(localStorage.getItem("session.openChats")).toBe("[]"));
  });
});

describe("restoring a chat with threads at launch", () => {
  const WORKTREE = "/Users/you/Library/Application Support/lantern/worktrees/acme-api/login-form-w1";
  // The worker is listed before its main agent, so putting the team back has to open the main agent first.
  const team: SavedChat[] = [
    { sessionId: "aaaa11", folder: WORKTREE, title: "Login form", draft: "", active: false, orchestra: { role: "worker", name: "Login form", parentSession: "bbbb22", branch: "lantern/login-form", base: "main", isolation: "worktree" } },
    { sessionId: "bbbb22", folder: FOLDER, title: "Build the login flow", draft: "", active: true, orchestra: { role: "main" } },
  ];

  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify(team));
  });

  /** The Threads line, once the restored chat has settled (its line is drawn again while the chat starts). */
  const threadsLine = async () => {
    await screen.findByText("Should the backoff have jitter so clients don't retry in lockstep?");
    await new Promise((r) => setTimeout(r, 300));
    return screen.findByRole("button", { name: /^Threads, .*1 thread/ });
  };

  /** Opens the chat's thread from the Threads line: asleep until then, it wakes as a thread of the chat. */
  const openThread = async () => {
    fireEvent.click(await threadsLine());
    fireEvent.click(within(screen.getByRole("region", { name: "Threads" })).getByRole("button", { name: /Login form/ }));
  };

  it("puts the chat and its thread back together, with the Threads line over its box", async () => {
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    // The thread is the chat's again: its line says so.
    await screen.findByRole("button", { name: /^Threads, .*1 thread/ });
    // Saved as they are now, with the worker still naming its main agent by session.
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      const bySession = Object.fromEntries(saved.map((c) => [c.sessionId, c]));
      expect(bySession.bbbb22.orchestra).toEqual({ role: "main" });
      expect(bySession.aaaa11.orchestra).toEqual({ role: "worker", name: "Login form", parentSession: "bbbb22", branch: "lantern/login-form", base: "main", isolation: "worktree" });
      expect(bySession.bbbb22.active).toBe(true);
    });
  });

  it("brings a thread back on the model it was started on, when one was asked for", async () => {
    // The project's preset runs its chats on Opus; this thread was started on Haiku.
    localStorage.setItem("settings.model", JSON.stringify("opus"));
    const withModel = team.map((c) => (c.orchestra?.role === "worker" ? { ...c, orchestra: { ...c.orchestra, model: "claude-haiku-5-5" } } : c));
    localStorage.setItem("session.openChats", JSON.stringify(withModel));
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    // The thread is asleep under its chat until it is opened, then comes back on the model it had.
    await openThread();
    const models = (id: string) => calls.filter(([c, a]) => c === "open_session" && a?.sessionId === id).map(([, a]) => (a?.settings as { model?: string }).model);
    await waitFor(() => expect(models("aaaa11")).toEqual(["claude-haiku-5-5"]));
    // The Lead keeps its own.
    expect(models("bbbb22")).toEqual(["opus"]);
  });

  it("brings a thread with no model of its own back on the project's preset, as any chat there", async () => {
    localStorage.setItem("settings.model", JSON.stringify("opus"));
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await openThread();
    const open = () => calls.filter(([c, a]) => c === "open_session" && a?.sessionId === "aaaa11");
    await waitFor(() => expect(open().map(([, a]) => (a?.settings as { model?: string }).model)).toEqual(["opus"]));
  });

  it("brings the chat back with the review setting it had, started with it in its prompt, and saves it again", async () => {
    // An older save, with the checks and tidying the setting used to have.
    const review = { on: true, tidy: false, checks: ["reviewer", "qa"] };
    const saved = team.map((c) => (c.orchestra?.role === "main" ? { ...c, orchestra: { role: "main", review } } : c));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    fireEvent.click(await threadsLine());
    expect(await screen.findByRole("button", { name: "Review before merging: On" })).toBeInTheDocument();
    // It starts with the setting (a line in its prompt): nothing is told afterwards, and no thread starts for it.
    const lead = calls.find(([c, a]) => c === "open_session" && a?.sessionId === "bbbb22")?.[1] as { settings: { review_threads?: boolean } };
    expect(lead.settings.review_threads).toBe(true);
    expect(calls.some(([c]) => c === "orchestra_set_review")).toBe(false);
    // The thread (opened, since it comes back asleep) doesn't get the setting.
    fireEvent.click(within(screen.getByRole("region", { name: "Threads" })).getByRole("button", { name: /Login form/ }));
    await waitFor(() => expect(calls.some(([c, a]) => c === "open_session" && a?.sessionId === "aaaa11")).toBe(true));
    const thread = calls.find(([c, a]) => c === "open_session" && a?.sessionId === "aaaa11")?.[1] as { settings: { review_threads?: boolean } };
    expect(thread.settings.review_threads).toBeUndefined();
    await waitFor(() => expect(JSON.parse(localStorage.getItem("session.openChats") ?? "[]").find((c: SavedChat) => c.sessionId === "bbbb22").orchestra).toEqual({ role: "main", review: { on: true } }));
  });

  it.each([{ id: "builder", label: "Builder", read_only: false }, { id: "reviewer", label: "Reviewer", read_only: true }])("brings back a thread saved in a role from before roles were gone ($label): no role is sent, and a read-only one still reads only", async (agentRole) => {
    {
      const saved = team.map((c) => (c.orchestra?.role === "worker" ? { ...c, orchestra: { ...c.orchestra, agentRole } } : c));
      localStorage.setItem("session.openChats", JSON.stringify(saved));
      const calls = await launch();
      fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
      // It comes back asleep under its chat, and starts when it is opened.
      await openThread();
      await waitFor(() => expect(calls.some(([c, a]) => c === "open_session" && a?.sessionId === "aaaa11")).toBe(true));
      const open = calls.find(([c, a]) => c === "open_session" && a?.sessionId === "aaaa11")?.[1] as { settings: { worker: Record<string, unknown> } };
      expect(open.settings.worker).not.toHaveProperty("role");
      expect(open.settings.worker.read_only).toBe(agentRole.read_only);
      await waitFor(() => expect(JSON.parse(localStorage.getItem("session.openChats") ?? "[]").find((c: SavedChat) => c.sessionId === "aaaa11")?.orchestra).not.toHaveProperty("agentRole"));
    }
  });

  it("tells a running chat when the user switches the review setting", async () => {
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    fireEvent.click(await threadsLine());
    fireEvent.click(await screen.findByRole("button", { name: "Review before merging: Off" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Review a thread's work before merging/ }));
    await waitFor(() => expect(calls.filter(([c]) => c === "orchestra_set_review").pop()?.[1]).toMatchObject({ on: true }));
    expect(await screen.findByRole("button", { name: "Review before merging: On" })).toBeInTheDocument();
  });

  it("brings the chat back with the approvals switch it had, started with it, and saves it again", async () => {
    const review = { on: false, answers: true };
    const saved = team.map((c) => (c.orchestra?.role === "main" ? { ...c, orchestra: { role: "main", review } } : c));
    localStorage.setItem("session.openChats", JSON.stringify(saved));
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    fireEvent.click(await threadsLine());
    expect(await screen.findByRole("switch", { name: /approvals: On/ })).toBeInTheDocument();
    const lead = calls.find(([c, a]) => c === "open_session" && a?.sessionId === "bbbb22")?.[1] as { settings: { answer_approvals?: boolean; review_threads?: boolean } };
    expect(lead.settings.answer_approvals).toBe(true);
    expect(lead.settings.review_threads).toBeUndefined();
    expect(calls.some(([c]) => c === "orchestra_set_answers")).toBe(false);
    await waitFor(() => expect(JSON.parse(localStorage.getItem("session.openChats") ?? "[]").find((c: SavedChat) => c.sessionId === "bbbb22").orchestra).toEqual({ role: "main", review }));
  });

  it("tells a running chat when the user switches the approvals switch, and not the review one", async () => {
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    fireEvent.click(await threadsLine());
    fireEvent.click(await screen.findByRole("switch", { name: /approvals: Off/ }));
    await waitFor(() => expect(calls.filter(([c]) => c === "orchestra_set_answers").pop()?.[1]).toMatchObject({ on: true }));
    expect(calls.some(([c]) => c === "orchestra_set_review")).toBe(false);
    expect(await screen.findByRole("switch", { name: /approvals: On/ })).toBeInTheDocument();
    // Review is still off, and turning it on later leaves the approvals switch as it is.
    fireEvent.click(screen.getByRole("button", { name: "Review before merging: Off" }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Review a thread's work before merging/ }));
    await waitFor(() => expect(calls.filter(([c]) => c === "orchestra_set_review").pop()?.[1]).toMatchObject({ on: true }));
    expect(calls.filter(([c]) => c === "orchestra_set_answers").length).toBe(1);
    expect(screen.getByRole("switch", { name: /approvals: On/ })).toBeInTheDocument();
  });

  it("brings a chat saved without the setting back with it off", async () => {
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    fireEvent.click(await threadsLine());
    expect(await screen.findByRole("button", { name: "Review before merging: Off" })).toBeInTheDocument();
  });

  it("brings the threads back on the mode they had, not just the ones the user had looked at", async () => {
    localStorage.setItem("settings.modeBySession", JSON.stringify({ bbbb22: "auto", aaaa11: "auto" }));
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    // The chat's chip says its Permissions, and so does the thread's once it is opened.
    fireEvent.click(await threadsLine());
    expect(await screen.findByRole("button", { name: "Permissions: Auto" })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("region", { name: "Threads" })).getByRole("button", { name: /Login form/ }));
    // The thread opens beside the chat, with a chip of its own.
    const pane = await waitFor(() => document.querySelector<HTMLElement>('[data-pane="side"]') ?? Promise.reject(new Error("no pane")));
    expect(await within(pane).findByRole("button", { name: "Permissions: Auto" })).toBeInTheDocument();
    // Still saved under both sessions for the next restart.
    expect(JSON.parse(localStorage.getItem("settings.modeBySession") ?? "{}")).toMatchObject({ bbbb22: "auto", aaaa11: "auto" });
  });

  it("brings a thread with no saved mode back on Ask, as before modes were kept for it", async () => {
    localStorage.setItem("settings.modeBySession", JSON.stringify({ bbbb22: "auto" }));
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    fireEvent.click(await threadsLine());
    expect(await screen.findByRole("button", { name: "Permissions: Auto" })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("region", { name: "Threads" })).getByRole("button", { name: /Login form/ }));
    await screen.findByRole("button", { name: /^Back to (?!the previous chat)/ });
    expect(await screen.findByRole("button", { name: "Permissions: Ask" })).toBeInTheDocument();
  });

  it("keeps a worker the user hid hidden across a restart", async () => {
    const hiddenWorker: SavedChat = { ...team[0], orchestra: { ...(team[0].orchestra as Extract<NonNullable<SavedChat["orchestra"]>, { role: "worker" }>), hidden: true } };
    localStorage.setItem("session.openChats", JSON.stringify([hiddenWorker, team[1]]));
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByRole("button", { name: /^Threads, .*1 thread/ });
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(saved.find((c) => c.sessionId === "aaaa11")?.orchestra).toMatchObject({ role: "worker", hidden: true });
    });
  });

  it("restores what an older version saved, which has no such field, with the worker shown", async () => {
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByRole("button", { name: /^Threads, .*1 thread/ });
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(saved.find((c) => c.sessionId === "aaaa11")?.orchestra).toMatchObject({ role: "worker", name: "Login form" });
      expect(saved.find((c) => c.sessionId === "aaaa11")?.orchestra).not.toHaveProperty("hidden");
    });
  });

  // What an older version left saved after a team ran: agents without a team, a worktree that was removed, and an
  // agent's chat saved as an ordinary one.
  it("never brings an agent back as a chat of its own, and drops what can't come back from the saved chats", async () => {
    const worker = team[0].orchestra as Extract<NonNullable<SavedChat["orchestra"]>, { role: "worker" }>;
    const AGENT_FOLDER = "/Users/you/Library/Application Support/io.github.alyakan.lantern/worktrees/acme-api/old-w2";
    localStorage.setItem(
      "session.openChats",
      JSON.stringify([
        team[0],
        team[1],
        // Its worktree was removed after the merge.
        { ...team[0], sessionId: "dddd44", folder: `${WORKTREE}-gone`, title: "Removed", orchestra: { ...worker, name: "Removed" } },
        // Its main agent isn't among the saved chats.
        { ...team[0], sessionId: "eeee55", title: "Orphan", orchestra: { ...worker, name: "Orphan", parentSession: "zzzz99" } },
        // Saved as an ordinary chat by a version that restored workers that way.
        { sessionId: "ffff66", folder: AGENT_FOLDER, title: "Old agent chat", draft: "", active: false },
        // Shared with its team's folder, and known to be an agent's.
        { sessionId: "9b7e01", folder: FOLDER, title: "Shared agent", draft: "", active: false },
        { sessionId: "3f1c2a", folder: OTHER, title: "A chat of the user's", draft: "", active: false },
      ]),
    );
    localStorage.setItem("session.agentIds", JSON.stringify(["9b7e01"]));
    const { installMockBackend } = await import("./dev/mockBackend");
    installMockBackend();
    const { default: App } = await import("./App");
    render(<App />);
    // The team and the user's own chat are offered, and nothing of the agents.
    await screen.findByText("2 chats were open when Lantern closed");
    expect(screen.queryByRole("button", { name: /Login form|Removed|Orphan|Old agent chat|Shared agent/ })).toBeNull();
    // The saved list is cleaned on the first launch, apart from the worker that comes back with its team (and not yet its folder check).
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(saved.map((c) => c.sessionId).sort()).toEqual(["3f1c2a", "aaaa11", "bbbb22"]);
    });
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await screen.findByRole("button", { name: /^Threads, .*1 thread/ });
    // The chat's own thread is nested under it in the sidebar (folded until it is opened): no project of its own, no row among the chats.
    const acme = await screen.findByRole("region", { name: "acme-api" });
    fireEvent.click(await within(acme).findByRole("button", { name: /^Show the threads of / }));
    expect(within(acme).getByTitle(titled(/Login form/))).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /login-form|worktrees|old-w2/ })).toBeNull();
    await waitFor(() => {
      const saved: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(saved.map((c) => [c.sessionId, c.orchestra?.role ?? null]).sort()).toEqual([["3f1c2a", null], ["aaaa11", "worker"], ["bbbb22", "main"]]);
    });
    // The agents' conversations are remembered, so the past chats leave them out.
    expect(JSON.parse(localStorage.getItem("session.agentIds") ?? "[]")).toEqual(expect.arrayContaining(["9b7e01", "aaaa11", "dddd44", "eeee55", "ffff66"]));
  });
});

describe("restoring several chats with threads at launch", () => {
  const WORKTREE = "/Users/you/Library/Application Support/lantern/worktrees/acme-api/login-form-w1";
  const lead = (id: string, active = false): SavedChat => ({ sessionId: id, folder: FOLDER, title: `Lead ${id}`, draft: "", active, orchestra: { role: "main" } });
  const agent = (id: string, parent: string): SavedChat => ({ sessionId: id, folder: WORKTREE, title: `Agent ${id}`, draft: "", active: false, orchestra: { role: "worker", name: `Agent ${id}`, parentSession: parent, branch: "b", base: "main", isolation: "worktree" } });
  const plain = (id: string, active = false): SavedChat => ({ sessionId: id, folder: FOLDER, title: `Plain ${id}`, draft: "", active });
  const saved = (chats: SavedChat[]) => localStorage.setItem("session.openChats", JSON.stringify(chats));

  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  });

  const opened = (calls: Call[]) => calls.filter(([c]) => c === "open_session").map(([, a]) => String(a?.sessionId));
  const closed = (calls: Call[]) => calls.filter(([c]) => c === "close_session").length;

  it("starts only the Lead on screen, and lists its agent for it as asleep; the other teams stay asleep", async () => {
    saved([lead("lead2"), agent("agent2", "lead2"), agent("agent1", "lead1"), lead("lead1", true), plain("plain1")]);
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await waitFor(() => expect(opened(calls)).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 500));
    expect(opened(calls)).toEqual(["lead1"]);
    // Its agent is on the Lead's list as asleep (the Lead can read it, and a message wakes it), not started.
    const listed = calls.filter(([c]) => c === "orchestra_adopt_asleep").map(([, a]) => [a?.sessionId, a?.userChat]);
    expect(listed).toEqual([["agent1", false]]);
    // The other team and the plain chat are in the sidebar, asleep, and are still saved for the next launch.
    expect(await screen.findByTitle(titled("Lead lead2"))).toBeInTheDocument();
    expect(screen.getByTitle(titled("Plain plain1"))).toBeInTheDocument();
    await waitFor(() => {
      const now: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(now.map((c) => [c.sessionId, c.orchestra?.role ?? null]).sort()).toEqual([["agent1", "worker"], ["agent2", "worker"], ["lead1", "main"], ["lead2", "main"], ["plain1", null]]);
    });
  });

  it("starts only the chat on screen when it is not in a team", async () => {
    saved([plain("plain1", true), lead("lead1"), agent("agent1", "lead1"), lead("lead2"), agent("agent2", "lead2")]);
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await waitFor(() => expect(opened(calls)).toEqual(["plain1"]));
    await new Promise((r) => setTimeout(r, 500));
    expect(opened(calls)).toEqual(["plain1"]);
  });

  it("wakes a Lead alone when it is opened, with its agents listed for it as asleep until they are opened", async () => {
    saved([lead("lead1", true), agent("agent1", "lead1"), lead("lead2"), agent("agent2", "lead2")]);
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await waitFor(() => expect(opened(calls)).toHaveLength(1));
    fireEvent.click(await screen.findByTitle(titled("Lead lead2")));
    await waitFor(() => expect(opened(calls)).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 500));
    expect(opened(calls)).toEqual(["lead1", "lead2"]);
    // Both agents are on their Leads' lists, asleep.
    await waitFor(() => expect(calls.filter(([c]) => c === "orchestra_adopt_asleep").map(([, a]) => a?.sessionId).sort()).toEqual(["agent1", "agent2"]));
    // Opening an agent wakes that one.
    fireEvent.click(await screen.findByRole("button", { name: /^Threads, .*1 thread/ }));
    fireEvent.click(within(screen.getByRole("region", { name: "Threads" })).getByRole("button", { name: /Agent agent2/ }));
    await waitFor(() => expect(opened(calls)).toEqual(["lead1", "lead2", "agent2"]));
  });

  it("stops an idle agent of a team that goes on, and leaves its Lead and the team as they are", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], shouldAdvanceTime: true });
    try {
      saved([lead("lead1"), { ...agent("agent1", "lead1"), active: true }]);
      const calls = await launch();
      fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
      // The agent was on screen: it starts, with its Lead. Then the Lead is the chat on screen, and the agent rests.
      await waitFor(() => expect(opened(calls)).toHaveLength(2));
      fireEvent.click((await screen.findAllByRole("button", { name: /^Back to (?!the previous chat)/ }))[0]);
      await screen.findByRole("button", { name: /^Threads, .*1 thread/ });
      const slept = () => calls.filter(([c]) => c === "orchestra_sleep_agent");
      expect(slept()).toEqual([]);
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await vi.advanceTimersByTimeAsync(31_000);
      // Its agent only: the Lead is the chat on screen, so the team stays, and nothing is closed or forgotten.
      await waitFor(() => expect(slept()).toHaveLength(1));
      expect(closed(calls)).toBe(0);
      // The thread's row in the Threads list says so, and it is still saved with its chat.
      fireEvent.click(screen.getByRole("button", { name: /^Threads, .*1 thread/ }));
      expect(within(screen.getByRole("region", { name: "Threads" })).getAllByText("Asleep").length).toBeGreaterThan(0);
      const now: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(now.map((c) => [c.sessionId, c.orchestra?.role ?? null]).sort()).toEqual([["agent1", "worker"], ["lead1", "main"]]);
      // Asking again later doesn't ask the backend over and over.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(slept()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts a Lead that has sat idle off screen to sleep with its asleep agent, and wakes the Lead alone", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], shouldAdvanceTime: true });
    try {
      saved([lead("lead1", true), agent("agent1", "lead1"), lead("lead2"), agent("agent2", "lead2")]);
      const calls = await launch();
      fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
      await waitFor(() => expect(opened(calls)).toHaveLength(1));
      // Opening the other team puts the first off screen, resting: its clock starts. Its agent is asleep already, so it
      // holds nothing up.
      fireEvent.click(await screen.findByTitle(titled("Lead lead2")));
      await waitFor(() => expect(opened(calls)).toHaveLength(2));
      expect(closed(calls)).toBe(0);
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await vi.advanceTimersByTimeAsync(31_000);
      // Its Lead (an agent that is asleep has no claude to close), and the team on screen stays as it is.
      await waitFor(() => expect(closed(calls)).toBe(1));
      const now: SavedChat[] = JSON.parse(localStorage.getItem("session.openChats") ?? "[]");
      expect(now.map((c) => [c.sessionId, c.orchestra?.role ?? null]).sort()).toEqual([["agent1", "worker"], ["agent2", "worker"], ["lead1", "main"], ["lead2", "main"]]);
      // Opening it brings its Lead back, and not its agent.
      // (The mock names every awake chat the same, so the sleeping team's Lead is the row that isn't the open chat.)
      const row = (await screen.findAllByTitle(titled("Retry transient fetch errors"))).find((el) => el.getAttribute("aria-current") !== "true");
      expect(row).toBeDefined();
      fireEvent.click(row!);
      await waitFor(() => expect(opened(calls)).toHaveLength(3));
      expect(opened(calls).slice(2)).toEqual(["lead1"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("unsent pictures across a restart", () => {
  const shot = { media_type: "image/png", data: "iVBORw0KGgo=" };
  beforeEach(() => {
    vi.resetModules();
    clearMocks();
    localStorage.clear();
    localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
    localStorage.setItem("session.openChats", JSON.stringify([{ sessionId: "3f1c2a", folder: OTHER, title: "Fix the login redirect", draft: "like this [Image #1]", active: true }]));
    stored.current = { "3f1c2a": { 1: shot } };
  });

  it("go when their chat is closed", async () => {
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("like this"));
    expect(await screen.findByRole("button", { name: "Open picture 1" })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("textbox").getAttribute("placeholder")).toBe("Ask Claude…"));
    // The mock's history names the chat; it is the one on screen. Closing it discards its unsent text, so it asks first.
    fireEvent.click(await findButton(/^More for Add retries/));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Close chat" }));
    const ask = screen.queryByRole("group", { name: /^Close Add retries/ });
    if (ask) fireEvent.click(within(ask).getAllByRole("button").find((b) => /close/i.test(b.textContent ?? ""))!);
    await waitFor(() => expect(stored.current).toEqual({}));
  });

  it("stay apart for two new chats in one folder, each with its own", async () => {
    localStorage.setItem("session.openChats", JSON.stringify([{ sessionId: "9b7e01", folder: FOLDER, title: "Retry transient fetch errors", draft: "", active: true }]));
    stored.current = {};
    shrunk.next = 0;
    await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    const box = () => screen.getByRole("textbox", { name: "Message to Claude" });
    const ready = () => waitFor(() => expect(box().getAttribute("placeholder")).toBe("Ask Claude…"));
    const paste = async () => {
      await ready();
      const file = new File(["png"], "image.png", { type: "image/png" });
      await act(async () => {
        fireEvent.paste(box(), { clipboardData: { files: [file], getData: () => "" } });
      });
    };
    const newChat = async () => {
      fireEvent.click(screen.getByRole("button", { name: "New chat in acme-api" }));
      await waitFor(() => expect(box()).toHaveValue(""));
    };
    // A new chat is only a second one beside another when the one on screen has messages.
    const past = await screen.findByRole("button", { name: /^Add retries with backoff/ });
    await newChat();
    await paste();
    fireEvent.click(past);
    await newChat();
    await paste();
    await waitFor(() => expect(Object.values(stored.current).map((p) => (p as Record<number, { data: string }>)[1]?.data).sort()).toEqual(["picture1", "picture2"]));
  });

  it("come back with the text, and go with it", async () => {
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Restore( all)?$/ }));
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("like this"));
    expect(await screen.findByRole("button", { name: "Open picture 1" })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("textbox").getAttribute("placeholder")).toBe("Ask Claude…"));
    // Still kept while unsent.
    expect(stored.current).toEqual({ "3f1c2a": { 1: shot } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    await waitFor(() => expect(calls.filter(([c]) => c === "send_message")).toHaveLength(1));
    expect(calls.find(([c]) => c === "send_message")?.[1]?.images).toEqual([shot]);
    await waitFor(() => expect(stored.current).toEqual({}));
  });
});
