import { beforeEach, describe, expect, it, vi } from "vitest";
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";

// These render the whole app against the mock backend, which a loaded CI runner can take longer than
// vitest's default 5 s to do.
vi.setConfig({ testTimeout: 60_000 });
// Their finds and waits take as long on such a runner: the default 1 s is for a component, not the whole app.
configure({ asyncUtilTimeout: 20_000 });

// The editor isn't needed here, and doesn't load in jsdom.
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));

const FOLDER = "/Users/you/projects/acme-api";

type Call = [string, Record<string, unknown> | undefined];

/** Opens the app on a project with an empty chat, recording every command it sends to the backend. */
async function launch(): Promise<Call[]> {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend();
  const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const calls: Call[] = [];
  const answer = internals.invoke;
  internals.invoke = (cmd, args, options) => {
    calls.push([cmd, args]);
    return answer(cmd, args, options);
  };
  const { default: App } = await import("./App");
  render(<App />);
  await screen.findByRole("button", { name: /^Permissions: / });
  return calls;
}

const last = (calls: Call[], cmd: string) => [...calls].reverse().find(([c]) => c === cmd)?.[1];

/** The mock plays a turn on timers that outlive the test: wait for it to end, so it can't reach the next test's chat. */
// Found by its label, not its role: this runs again at every change to the page, and a search of the whole app by role is so slow
// that the reply it waits for can't get on.
const settle = () => waitFor(() => expect(document.querySelector('button[aria-label="Stop"]')).toBeNull(), { timeout: 15000 });

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  window.history.replaceState({}, "", "/");
});

describe("the start screen", () => {
  it("is on an empty chat in every Workflow, with Build, Review a PR, Debug and Design", async () => {
    await launch();
    const start = await screen.findByRole("region", { name: "Start" });
    expect([...within(start).getAllByRole("button").map((b) => b.querySelector(".steps-intro-flavour-name")?.textContent)].filter(Boolean)).toEqual(["Build", "Review a PR", "Debug", "Design"]);
    // The box is there too, to say what you're after in your own words.
    expect(screen.getByRole("textbox", { name: "Message to Claude" })).toBeInTheDocument();
  });

  it("Build, Debug and Design make the Workflow Step by step in that flavour", async () => {
    const calls = await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Design/ }));
    await waitFor(() => expect(last(calls, "restart_session")).toMatchObject({ mode: "steps" }));
    expect(await screen.findByRole("button", { name: "Workflow: Cards · Design" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Design/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("starts a chat able to start threads, with no line over its box until it has one", async () => {
    const calls = await launch();
    await screen.findByRole("region", { name: "Start" });
    expect(last(calls, "start_session")).toMatchObject({ settings: expect.objectContaining({ orchestrator: true }) });
    expect(screen.getByRole("button", { name: "Workflow: Chat" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Threads,/ })).toBeNull();
  });

  it("Build and Debug offer Explain as you go, and Claude is told when it's on", async () => {
    const calls = await launch();
    expect(screen.queryByRole("checkbox", { name: /Explain as you go/ })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /^Debug/ }));
    const option = await screen.findByRole("checkbox", { name: /Explain as you go/ });
    fireEvent.click(option);
    expect(option).toBeChecked();
    await waitFor(() => expect(screen.getByRole("button", { name: "Workflow: Cards · Debug" })).toBeEnabled());
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "saving crashes" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(last(calls, "send_message")?.text).toContain("switched to Debug, explaining as you go."));
    await settle();
  });
});

describe("switching flavour partway through", () => {
  it("sends the switch at once from the badge when Claude is idle, with the note", async () => {
    const calls = await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Design/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Workflow: Cards · Design" })).toBeEnabled());
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "map the auth flow" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await settle();
    const sent = calls.filter(([c]) => c === "send_message").length;
    fireEvent.click(screen.getByRole("button", { name: /^Design/, expanded: false }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^Review/ }));
    await waitFor(() => expect(calls.filter(([c]) => c === "send_message").length).toBe(sent + 1));
    const text = String(last(calls, "send_message")?.text);
    expect(text).toContain("this chat switched to Review");
    expect(text.trimEnd().endsWith("Continue in Review.")).toBe(true);
    // Lantern's words for the pick: the user's click, never their typed words for an Auto judge.
    expect(last(calls, "send_message")).toMatchObject({ auto: true, byUser: true });
    await settle();
  });

  it("sends a typed /clear as it is, with a flavour picked for the next message", async () => {
    const calls = await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Design/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Workflow: Cards · Design" })).toBeEnabled());
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "/clear " } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(last(calls, "send_message")).toBeDefined());
    // A note in front would make it a message of the user's: to claude as text, and to an Auto judge as their words.
    expect(String(last(calls, "send_message")?.text).trim()).toBe("/clear");
    await settle();
  });

  it("leaves turning Explain as you go on or off for your next message, so the flavour doesn't start over", async () => {
    const calls = await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Build/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Workflow: Cards · Build" })).toBeEnabled());
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "add slugify" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await settle();
    const sent = calls.filter(([c]) => c === "send_message").length;
    fireEvent.click(screen.getByRole("button", { name: /^Build/, expanded: false }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Explain as you go/ }));
    await new Promise((r) => setTimeout(r, 300));
    expect(calls.filter(([c]) => c === "send_message").length).toBe(sent);
    expect(screen.getByRole("button", { name: /^Build/, expanded: false })).toHaveTextContent("explaining");
  });
});

describe("Review a PR", () => {
  it("lists the open pull requests and starts Step by step Review on the one chosen", async () => {
    const calls = await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Review a PR/ }));
    const dialog = await screen.findByRole("dialog", { name: "Review a PR" });
    expect(last(calls, "list_open_prs")).toEqual({ folder: FOLDER });
    const list = await within(dialog).findByRole("list", { name: "Open pull requests" });
    expect(within(list).getAllByRole("button")).toHaveLength(3);
    fireEvent.click(within(list).getByRole("button", { name: /#128.*Retry fetchJson/ }));
    await waitFor(() => expect(last(calls, "restart_session")).toMatchObject({ mode: "steps" }));
    await waitFor(() => expect(last(calls, "send_message")?.text).toContain("Review PR #128"));
    expect(last(calls, "send_message")?.text).toContain("switched to Review");
    // Lantern wrote it for the pick: the user's click, never their typed words for an Auto judge.
    expect(last(calls, "send_message")).toMatchObject({ auto: true, byUser: true });
    await settle();
  });

  it("says why when gh can't list them, and a number can still be typed", async () => {
    window.history.replaceState({}, "", "/?prs=missing");
    const calls = await launch();
    fireEvent.click(await screen.findByRole("button", { name: /^Review a PR/ }));
    const dialog = await screen.findByRole("dialog", { name: "Review a PR" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The GitHub CLI (gh) isn't installed");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "PR number" }), { target: { value: "#42" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
    await waitFor(() => expect(last(calls, "send_message")?.text).toContain("Review PR #42"));
    await settle();
  });
});

describe("the Work menu in the command palette", () => {
  const openPalette = async () => {
    await screen.findByRole("region", { name: "Start" });
    fireEvent.keyDown(window, { key: "p", metaKey: true, shiftKey: true });
    return screen.findByRole("dialog", { name: /Command palette/i });
  };

  it("lists Build, Review a PR…, Debug, Design and New Thread (⇧⌘N), and runs them", async () => {
    const calls = await launch();
    const palette = await openPalette();
    const titles = within(palette).getAllByRole("option").map((o) => o.textContent ?? "");
    for (const title of ["Build", "Review a PR…", "Debug", "Design", "New thread"]) expect(titles.some((t) => t.startsWith(title)), title).toBe(true);
    expect(titles.find((t) => t.startsWith("New thread"))).toContain("⇧⌘N");
    expect(titles.some((t) => /team|canvas/i.test(t))).toBe(false);
    fireEvent.click(within(palette).getAllByRole("option").find((o) => o.textContent?.startsWith("Design"))!);
    await waitFor(() => expect(last(calls, "restart_session")).toMatchObject({ mode: "steps" }));
    expect(await screen.findByRole("button", { name: "Workflow: Cards · Design" })).toBeInTheDocument();
  });

  it("Search all chats… opens History on its search box, which looks for text in every chat", async () => {
    const calls = await launch();
    const palette = await openPalette();
    fireEvent.click(within(palette).getAllByRole("option").find((o) => o.textContent?.startsWith("Search all chats…"))!);
    const history = await screen.findByRole("dialog", { name: "Chat history" });
    const box = within(history).getByRole("textbox", { name: "Search chats" });
    await waitFor(() => expect(document.activeElement).toBe(box));
    fireEvent.change(box, { target: { value: "REDIRECT" } });
    const list = await within(history).findByRole("list", { name: "Chats that mention that" }, { timeout: 5000 });
    expect(last(calls, "search_history")).toEqual({ query: "REDIRECT" });
    expect(within(list).getByTitle("Fix the login redirect after OAuth callback")).toBeInTheDocument();
    expect(within(list).getByText(/web-dashboard · /)).toBeInTheDocument();
  });

  it("⇧⌘N opens the New thread form over the box, and Start thread starts one that the line then lists", async () => {
    const calls = await launch();
    await screen.findByRole("region", { name: "Start" });
    fireEvent.keyDown(window, { key: "n", metaKey: true, shiftKey: true });
    const form = await screen.findByRole("dialog", { name: "New thread" });
    fireEvent.change(within(form).getByLabelText("Task"), { target: { value: "Audit the API docs" } });
    fireEvent.click(within(form).getByRole("button", { name: "Start thread" }));
    await waitFor(() => expect(last(calls, "orchestra_spawn")).toMatchObject({ task: "Audit the API docs" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New thread" })).toBeNull());
    const line = await screen.findByRole("button", { name: /^Threads, .*1 thread/ });
    fireEvent.click(line);
    fireEvent.click(within(screen.getByRole("region", { name: "Threads" })).getByRole("button", { name: /Audit the API docs/ }));
    // It opens beside the chat, and from there in full: a chat of its own, with the way back to the chat that started it.
    fireEvent.click(await screen.findByRole("button", { name: "More about Audit the API docs" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in full" }));
    expect(await screen.findByRole("button", { name: /^Back to (?!the previous chat)/ })).toHaveTextContent(/^from /);
  });
});
