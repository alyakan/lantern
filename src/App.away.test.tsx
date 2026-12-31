import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

const calledWith = (calls: Call[], cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);
const inboxButton = () => screen.getByRole("button", { name: /^What needs you/ });

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  window.history.replaceState({}, "", "/");
});

describe("keeping the Mac awake", () => {
  it("tells the backend nothing is working at launch, with the setting on by default", async () => {
    const calls = await launch();
    await waitFor(() => expect(calledWith(calls, "keep_awake")).toEqual([{ working: false, allowed: true }]));
  });

  it("says so, and tells the backend, when the setting is turned off in Settings", async () => {
    const calls = await launch();
    fireEvent.click(screen.getByRole("button", { name: /^Settings/ }));
    const box = await screen.findByRole("checkbox", { name: "Keep my Mac awake while Claude works" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => expect(calledWith(calls, "keep_awake").pop()).toEqual({ working: false, allowed: false }));
    expect(JSON.parse(localStorage.getItem("settings.keepAwake") ?? "null")).toBe(false);
  });

  it("is told a chat is working while Claude replies, and that it stopped when the turn ends", async () => {
    const calls = await launch();
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "retry the fetch" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(calledWith(calls, "keep_awake").pop()).toEqual({ working: true, allowed: true }));
    // The mock's turn goes on after this test and asks for a permission when it gets there, on the one event bus the next
    // test's app listens to too: a request that arrives in the middle of that test is a second row beside its own, and
    // answering the first leaves it. Let this turn get to its question (it waits there, saying nothing more) before ending.
    await waitFor(() => expect(inboxButton()).toHaveAccessibleName("What needs you, 1 waiting"), { timeout: 20_000 });
  });
});

describe("the needs-you inbox", () => {
  it("is in the sidebar with nothing waiting", async () => {
    await launch();
    fireEvent.click(inboxButton());
    expect(await screen.findByText("Nothing is waiting for you.")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "What needs you" })).toBeNull();
  });

  it("is in the title bar when the sidebar is hidden", async () => {
    localStorage.setItem("sidebar.collapsed", "true");
    await launch();
    expect(within(screen.getByRole("banner")).getByRole("button", { name: /^What needs you/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Show sidebar/ })).toBeInTheDocument();
  });

  it("lists a permission request, lets Allow answer it in place, and counts it until then", async () => {
    const calls = await launch();
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "retry the fetch" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(inboxButton()).toHaveAccessibleName("What needs you, 1 waiting"), { timeout: 20_000 });
    fireEvent.click(inboxButton());
    const dialog = await screen.findByRole("dialog", { name: "What needs you" });
    const row = within(dialog).getByRole("listitem");
    expect(row).toHaveTextContent("acme-api");
    expect(row).toHaveTextContent("Wants to use Bash");
    expect(within(row).getByText("npm test -- retry")).toBeInTheDocument();
    // Allow stays dead for a moment after a row appears.
    await waitFor(() => expect(within(row).getByRole("button", { name: /^Allow / })).toHaveAttribute("aria-disabled", "false"), { timeout: 10_000 });
    fireEvent.click(within(row).getByRole("button", { name: /^Allow / }));
    await waitFor(() => expect(calledWith(calls, "respond_permission")).toHaveLength(1), { timeout: 10_000 });
    await waitFor(() => expect(within(dialog).getByText("Nothing is waiting for you.")).toBeInTheDocument(), { timeout: 10_000 });
    await waitFor(() => expect(inboxButton()).toHaveAccessibleName("What needs you"), { timeout: 10_000 });
  });
});

describe("macOS notifications", () => {
  type Posted = { banner: { id: string; title: string; body: string; token: string; buttons: string | null } };
  const posted = (calls: Call[]) => calledWith(calls, "banner_post").map((a) => (a as Posted).banner);

  it("replaces one banner per chat while the user is elsewhere, and takes it down when they are back", async () => {
    const calls = await launch();
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "retry the fetch" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.blur(window);
    await waitFor(() => expect(posted(calls)).toHaveLength(1), { timeout: 20_000 });
    const [asked] = posted(calls);
    expect(asked.title).toMatch(/ needs you$/);
    expect(asked.body).toBe("Run: npm test -- retry");
    fireEvent.click(inboxButton());
    const row = within(await screen.findByRole("dialog", { name: "What needs you" })).getByRole("listitem");
    await waitFor(() => expect(within(row).getByRole("button", { name: /^Allow / })).toHaveAttribute("aria-disabled", "false"), { timeout: 10_000 });
    fireEvent.click(within(row).getByRole("button", { name: /^Allow / }));
    // Answered: what it asked has passed.
    await waitFor(() => expect(calledWith(calls, "banner_clear")).toEqual([{ ids: [asked.id] }]), { timeout: 10_000 });
    await waitFor(() => expect(posted(calls)).toHaveLength(2), { timeout: 20_000 });
    expect(posted(calls)[1]).toMatchObject({ id: asked.id, title: asked.title.replace(/needs you$/, "finished") });
    fireEvent.focus(window);
    await waitFor(() => expect(calledWith(calls, "banner_clear")).toHaveLength(2));
  });

  it("answers the request from the banner's own buttons, once, and does nothing for a banner that isn't up", async () => {
    const calls = await launch();
    const { emit } = await import("@tauri-apps/api/event");
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "retry the fetch" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.blur(window);
    await waitFor(() => expect(posted(calls)).toHaveLength(1), { timeout: 20_000 });
    const [{ id, token, buttons }] = posted(calls);
    expect(buttons).toBe("decide");
    const press = (action: string, by = token) => act(() => emit("banner-action", { id, token: by, action }));
    await press("allow", "a banner from before");
    await press("deny", "a banner from before");
    expect(calledWith(calls, "respond_permission")).toEqual([]);
    await press("deny");
    await waitFor(() => expect(calledWith(calls, "respond_permission")).toHaveLength(1));
    expect(calledWith(calls, "respond_permission")[0]).toMatchObject({ allow: false, message: null, updatedInput: null });
    // Pressed again, or Allow after the Deny: it has been answered.
    await press("deny");
    await press("allow");
    expect(calledWith(calls, "respond_permission")).toHaveLength(1);
    expect(calledWith(calls, "banner_show_window")).toEqual([]);
  });

  it("takes a to-do's reminder down once it is done, or its list is opened", async () => {
    const calls = await launch();
    const { emit } = await import("@tauri-apps/api/event");
    const { api } = await import("./api");
    const { key, items } = await api.todosList(FOLDER);
    const todo = items.find((t) => !t.done)!;
    const remind = () => act(() => emit("todos-remind", [{ key, todo: { ...todo } }]));
    const cleared = () => calledWith(calls, "banner_clear");
    fireEvent.blur(window);
    await remind();
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    const { id } = posted(calls)[0];
    expect(id).toBe(`todo:${todo.id}`);
    // Back in the window with something else on screen, and a change that leaves it due: it stays.
    fireEvent.focus(window);
    const reads = calledWith(calls, "todos_list").length;
    await act(() => emit("todos-changed", key));
    await waitFor(() => expect(calledWith(calls, "todos_list").length).toBeGreaterThan(reads));
    expect(cleared()).toEqual([]);
    await api.todosEdit(FOLDER, { op: "done", id: todo.id, done: true });
    await act(() => emit("todos-changed", key));
    await waitFor(() => expect(cleared()).toEqual([{ ids: [id] }]));
    await api.todosEdit(FOLDER, { op: "done", id: todo.id, done: false });
    await remind();
    await waitFor(() => expect(posted(calls)).toHaveLength(2));
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "/todo" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(cleared()).toHaveLength(2));
  });

  it("posts nothing while the window is in front", async () => {
    fireEvent.focus(window);
    const calls = await launch();
    fireEvent.focus(window);
    const box = screen.getByRole("textbox", { name: "Message to Claude" });
    fireEvent.change(box, { target: { value: "retry the fetch" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(inboxButton()).toHaveAccessibleName("What needs you, 1 waiting"), { timeout: 20_000 });
    expect(posted(calls)).toEqual([]);
  });
});
