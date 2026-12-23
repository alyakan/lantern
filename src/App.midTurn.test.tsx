import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { clearMocks } from "@tauri-apps/api/mocks";
import { CONTINUE_TEXT } from "./lib/pendingSwitch";

// These render the whole app against the mock backend, which a loaded CI runner can take longer than
// vitest's default 5 s to do.
vi.setConfig({ testTimeout: 60_000 });
configure({ asyncUtilTimeout: 20_000 });

// The editor isn't needed here, and doesn't load in jsdom.
vi.mock("./monaco", () => ({ LIGHT_THEME: "lantern-light", DARK_THEME: "lantern-dark" }));
// jsdom can't draw, so a pasted picture is "shrunk" to this one.
const SHOT = { media_type: "image/png", data: "iVBORw0KGgo=" };
vi.mock("./lib/images", async (actual) => ({ ...(await actual<typeof import("./lib/images")>()), shrinkImage: async () => ({ media_type: "image/png", data: "iVBORw0KGgo=" }) }));
vi.mock("@monaco-editor/react", () => ({ default: () => null, DiffEditor: () => null, loader: { config: () => {} } }));

const FOLDER = "/Users/you/projects/acme-api";

type Call = [string, Record<string, unknown> | undefined];

/** Opens the app on a project with an empty chat, recording every command it sends to the backend. */
async function launch(): Promise<Call[]> {
  const { installMockBackend } = await import("./dev/mockBackend");
  installMockBackend({});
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
  await waitFor(() => expect(calls.some(([c]) => c === "start_session")).toBe(true));
  return calls;
}

const of = (calls: Call[], cmd: string) => calls.filter(([c]) => c === cmd);
const sent = (calls: Call[]) => of(calls, "send_message").map(([, a]) => String(a?.text));
const chat = () => document.querySelector(".chat") as HTMLElement;
const box = () => screen.getByRole("textbox", { name: "Message to Claude" });

function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
}

/** `text` typed, a screenshot pasted after it, and sent. */
async function typeWithPicture(text: string) {
  fireEvent.change(box(), { target: { value: `${text} ` } });
  const file = new File(["png"], "image.png", { type: "image/png" });
  await act(async () => {
    fireEvent.paste(box(), { clipboardData: { files: [file], getData: () => "" } });
  });
  fireEvent.keyDown(box(), { key: "Enter" });
}

/** A turn that works until it is stopped. */
async function startWorking(calls: Call[]) {
  await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
  type("keep going until done");
  await waitFor(() => expect(sent(calls)).toHaveLength(1));
  await screen.findByRole("button", { name: "Stop" });
}

async function pick(chip: RegExp, row: RegExp) {
  const find = () => within(document.querySelector(".composer-meta") as HTMLElement).getByRole("button", { name: chip });
  await waitFor(() => expect(find()).toBeEnabled());
  await waitFor(() => {
    if (find().getAttribute("aria-expanded") !== "true") fireEvent.click(find());
    fireEvent.click(screen.getByRole("menuitemradio", { name: row }));
  });
}

beforeEach(() => {
  vi.resetModules();
  clearMocks();
  localStorage.clear();
  localStorage.setItem("settings.lastFolder", JSON.stringify(FOLDER));
  window.history.replaceState({}, "", "/");
});

describe("sending from the Mac while Claude works", () => {
  it("draws a sent picture under an id the Mac sends it with, without reading it back", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    await typeWithPicture("what is this");
    await waitFor(() => expect(of(calls, "send_message")).toHaveLength(1));
    const record = (of(calls, "send_message")[0][1] as { record?: string }).record;
    expect(record).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(within(chat()).getByRole("button", { name: "Open picture 1 of 1" })).toBeTruthy();
    expect(of(calls, "message_pictures")).toHaveLength(0);
  });

  it("keeps a dropped picture in its own chat when the user moves on before it's read", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const answer = internals.invoke;
    let give!: (files: unknown[]) => void;
    internals.invoke = (cmd, args, options) => (cmd === "take_dropped_pictures" ? new Promise((resolve) => (give = resolve)) : answer(cmd, args, options));
    type("first chat");
    await waitFor(() => expect(sent(calls)).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: /^Allow/ }, { timeout: 5000 }));
    await within(chat()).findByRole("button", { name: "Regenerate" }, { timeout: 5000 });
    fireEvent.change(box(), { target: { value: "about this" } });
    const drop = (window as unknown as { mockDropFiles: (files: unknown[]) => Promise<void> }).mockDropFiles;
    await act(async () => void (await drop([{ path: "/Users/you/a.png", name: "a.png" }])));
    await waitFor(() => expect(give).toBeTypeOf("function"));
    fireEvent.click(screen.getByRole("button", { name: "New chat in acme-api" }));
    await waitFor(() => expect(box()).toHaveValue(""));
    // Back again before it's read, and typing on: the late picture mustn't undo that.
    const first = () => fireEvent.click(screen.getByRole("button", { name: /^Retry transient fetch errors/ }));
    first();
    await waitFor(() => expect(box()).toHaveValue("about this"));
    fireEvent.change(box(), { target: { value: "about this, and the rest" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(sent(calls)).toHaveLength(1);
    await act(async () => give([{ path: "/Users/you/a.png", name: "a.png", kind: "picture", media_type: "image/png", data: "iVBORw0KGgo=" }]));
    expect(await screen.findByRole("button", { name: "Open picture 1" })).toBeTruthy();
    expect(box()).toHaveValue("about this, and the rest");
    // A new chat gets none of it.
    fireEvent.click(screen.getByRole("button", { name: "New chat in acme-api" }));
    await waitFor(() => expect(box()).toHaveValue(""));
    expect(screen.queryByRole("button", { name: "Open picture 1" })).toBeNull();
  });

  it("gives a dropped picture read while another chat is open to the chat it was dropped on", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const answer = internals.invoke;
    let give!: (files: unknown[]) => void;
    internals.invoke = (cmd, args, options) => (cmd === "take_dropped_pictures" ? new Promise((resolve) => (give = resolve)) : answer(cmd, args, options));
    type("first chat");
    await waitFor(() => expect(sent(calls)).toHaveLength(1));
    fireEvent.change(box(), { target: { value: "about this" } });
    const drop = (window as unknown as { mockDropFiles: (files: unknown[]) => Promise<void> }).mockDropFiles;
    await act(async () => void (await drop([{ path: "/Users/you/a.png", name: "a.png" }])));
    await waitFor(() => expect(give).toBeTypeOf("function"));
    fireEvent.click(screen.getByRole("button", { name: "New chat in acme-api" }));
    await waitFor(() => expect(box()).toHaveValue(""));
    await act(async () => give([{ path: "/Users/you/a.png", name: "a.png", kind: "picture", media_type: "image/png", data: "iVBORw0KGgo=" }]));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole("button", { name: "Open picture 1" })).toBeNull();
    expect(box()).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Back to the previous chat" }));
    expect(await screen.findByRole("button", { name: "Open picture 1" })).toBeTruthy();
    expect(box()).toHaveValue("about this");
  });

  /** Holds the Mac's look at the next drop until `give`; `drop` drops a file on the window. */
  function heldDrop() {
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const answer = internals.invoke;
    let resolve: ((files: unknown[]) => void) | undefined;
    internals.invoke = (cmd, args, options) => (cmd === "take_dropped_pictures" ? new Promise((done) => (resolve = done)) : answer(cmd, args, options));
    const drop = async (name: string) => {
      await act(async () => void (await (window as unknown as { mockDropFiles: (files: unknown[]) => Promise<void> }).mockDropFiles([{ path: `/Users/you/${name}`, name }])));
      await waitFor(() => expect(resolve).toBeTypeOf("function"));
    };
    const give = (files: object[]) => act(async () => resolve!(files));
    return { drop, give };
  }
  const newChat = async () => {
    fireEvent.click(screen.getByRole("button", { name: "New chat in acme-api" }));
    await waitFor(() => expect(box()).toHaveValue(""));
  };
  const previousChat = () => fireEvent.click(screen.getByRole("button", { name: "Back to the previous chat" }));

  it("says in its own chat what a drop couldn't add, when it's read after the user moved on", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    type("first chat");
    await waitFor(() => expect(sent(calls)).toHaveLength(1));
    const { drop, give } = heldDrop();
    await drop("broken.png");
    await newChat();
    await give([{ path: "/Users/you/broken.png", name: "broken.png", kind: "unreadable" }]);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText("Couldn’t read broken.png.")).toBeNull();
    previousChat();
    expect(await screen.findByText("Couldn’t read broken.png.")).toBeTruthy();
    // Said once: it doesn't come back after the next keystroke and another switch.
    fireEvent.change(box(), { target: { value: "a" } });
    await newChat();
    previousChat();
    await waitFor(() => expect(box()).toHaveValue("a"));
    expect(screen.queryByText("Couldn’t read broken.png.")).toBeNull();
  });

  it("keeps an empty chat that is still reading a drop, so the picture isn't lost when the user moves on", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    type("first chat");
    await waitFor(() => expect(sent(calls)).toHaveLength(1));
    await newChat();
    const { drop, give } = heldDrop();
    await drop("a.png");
    fireEvent.click(screen.getByRole("button", { name: /^first chat, / }));
    await within(chat()).findByText("first chat");
    await give([{ path: "/Users/you/a.png", name: "a.png", kind: "picture", media_type: "image/png", data: "iVBORw0KGgo=" }]);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    previousChat();
    expect(await screen.findByRole("button", { name: "Open picture 1" })).toBeTruthy();
  });

  it("says when a late drop had more pictures than the message still had room for", async () => {
    const { give: read } = await slowRegenerate();
    const { drop, give } = heldDrop();
    await drop("a.png");
    // A picture comes back to the box behind the drop's back: Edit, with the message's one.
    fireEvent.click(within(chat()).getByRole("button", { name: "Edit" }));
    await read();
    await waitFor(() => expect((box() as HTMLTextAreaElement).value).toContain("what is this"));
    await newChat();
    await give(["a", "b", "c", "d"].map((n) => ({ path: `/Users/you/${n}.png`, name: `${n}.png`, kind: "picture", media_type: "image/png", data: "iVBORw0KGgo=" })));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    previousChat();
    expect(await screen.findByText("A message carries 4 pictures at most. The first 4 were added.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Open picture \d+$/ })).toHaveLength(4);
  });

  it("sends a picture message's pictures again on Regenerate, under a new id", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    await typeWithPicture("what is this");
    await waitFor(() => expect(of(calls, "send_message")).toHaveLength(1));
    // The mock's first turn asks before it edits.
    fireEvent.click(await screen.findByRole("button", { name: /^Allow/ }, { timeout: 5000 }));
    fireEvent.click(await within(chat()).findByRole("button", { name: "Regenerate" }, { timeout: 5000 }));
    await waitFor(() => expect(of(calls, "send_message")).toHaveLength(2));
    const [first, second] = of(calls, "send_message").map((c) => c[1] as { images?: unknown[]; record?: string; text: string });
    expect(second.images).toEqual(first.images);
    expect(second.text).toMatch(/what is this \[Image #\d+\]/);
    expect(second.record).toBeTruthy();
    expect(second.record).not.toBe(first.record);
  });

  /** A picture message answered and idle again, its pictures let go by the window: reading them back waits for `give`. */
  async function slowRegenerate() {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    await typeWithPicture("what is this");
    await waitFor(() => expect(of(calls, "send_message")).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: /^Allow/ }, { timeout: 5000 }));
    const regenerate = await within(chat()).findByRole("button", { name: "Regenerate" }, { timeout: 5000 });
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const answer = internals.invoke;
    let resolve!: (pictures: unknown[]) => void;
    internals.invoke = (cmd, args, options) => (cmd === "message_pictures" ? new Promise((done) => (resolve = done)) : answer(cmd, args, options));
    (await import("./lib/sentPictures")).forgetSent();
    const give = (pictures: unknown[] = [{ media_type: "image/png", data: "iVBORw0KGgo=" }]) => act(async () => resolve(pictures));
    return { calls, regenerate, give };
  }

  it("sends once however often Regenerate is clicked while the pictures are being read", async () => {
    const { calls, regenerate, give } = await slowRegenerate();
    fireEvent.click(regenerate);
    fireEvent.click(regenerate);
    await give();
    await waitFor(() => expect(of(calls, "send_message")).toHaveLength(2));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(of(calls, "send_message")).toHaveLength(2);
  });

  it("puts a message back in the box once however often Edit is clicked while its pictures are being read", async () => {
    const { give } = await slowRegenerate();
    const edit = within(chat()).getByRole("button", { name: "Edit" });
    fireEvent.click(edit);
    fireEvent.click(edit);
    await give();
    await waitFor(() => expect((box() as HTMLTextAreaElement).value).toContain("what is this"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect((box() as HTMLTextAreaElement).value.match(/what is this/g)).toHaveLength(1);
  });

  it("doesn't send a Regenerate without a picture that can't be read back, and says so", async () => {
    const { calls, regenerate } = await slowRegenerate();
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const answer = internals.invoke;
    internals.invoke = (cmd, args, options) => (cmd === "message_pictures" ? Promise.resolve([null]) : answer(cmd, args, options));
    fireEvent.click(regenerate);
    expect(await screen.findByText("Not sent again: its picture can't be read back.")).toBeTruthy();
    expect(of(calls, "send_message")).toHaveLength(1);
  });

  it("puts the words back on Edit and says which pictures were left out", async () => {
    const { give } = await slowRegenerate();
    fireEvent.click(within(chat()).getByRole("button", { name: "Edit" }));
    await give([null]);
    await waitFor(() => expect((box() as HTMLTextAreaElement).value).toContain("what is this"));
    expect(screen.getByText("Its picture couldn't be read back, so it was left out.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open picture 1" })).toBeNull();
  });

  it("doesn't send a Regenerate into a turn that started while its pictures were being read, and says so", async () => {
    const { calls, regenerate, give } = await slowRegenerate();
    fireEvent.click(regenerate);
    type("keep going until done");
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    await give();
    expect(await screen.findByText("Not sent again: the chat was busy by the time its pictures were read.")).toBeTruthy();
    expect(sent(calls)).toEqual([expect.stringContaining("what is this"), "keep going until done"]);
  });

  /** `/clear`, and its conversation gone from the chat. */
  async function cleared(calls: Call[]) {
    type("/clear");
    await waitFor(() => expect(sent(calls)).toContain("/clear"));
    await waitFor(() => expect(document.querySelector(".chat")?.textContent ?? "").not.toContain("what is this"));
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
  }

  it("doesn't send a Regenerate into another conversation when the chat was cleared while its pictures were read", async () => {
    const { calls, regenerate, give } = await slowRegenerate();
    fireEvent.click(regenerate);
    await cleared(calls);
    await give();
    expect(await screen.findByText("Not sent again: this chat holds another conversation now.")).toBeTruthy();
    expect(sent(calls)).toHaveLength(2);
  });

  it("doesn't put an Edit in another conversation's box when the chat was cleared while its pictures were read", async () => {
    const { calls, give } = await slowRegenerate();
    fireEvent.click(within(chat()).getByRole("button", { name: "Edit" }));
    await cleared(calls);
    await give();
    expect(await screen.findByText("Not put back in the box: this chat holds another conversation now.")).toBeTruthy();
    expect((box() as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByRole("button", { name: "Open picture 1" })).toBeNull();
  });

  it("sends at once, draws it once, and Stop and send on its row has Claude take it up next", async () => {
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sent(calls)).toEqual(["keep going until done", "and add tests"]));
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
    expect(within(chat()).getAllByText("and add tests")).toHaveLength(1);
    expect(of(calls, "interrupt")).toHaveLength(0);

    fireEvent.click(within(chat()).getByRole("button", { name: "Stop and send" }));
    await waitFor(() => expect(of(calls, "interrupt")).toHaveLength(1));
    expect(of(calls, "interrupt")[0][1]).toMatchObject({ byUser: true });
    await within(chat()).findByText("Got it: I'll cover that too.");
    expect(within(chat()).getAllByText("and add tests")).toHaveLength(1);
    expect(within(chat()).queryByText("Claude followed up on its own")).toBeNull();
    expect(within(chat()).queryByRole("button", { name: "Stop and send" })).toBeNull();
    expect(sent(calls)).toHaveLength(2);
  });

  it("lets Ask Claude in the Storage panel send to a working chat, once", async () => {
    const calls = await launch();
    await startWorking(calls);
    fireEvent.click(screen.getByRole("button", { name: /^Storage/ }));
    const ask = () => screen.getByRole("button", { name: /^Ask Claude( to scan and suggest)?$/ });
    await waitFor(() => expect(ask()).toBeEnabled());
    fireEvent.click(ask());
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    expect(sent(calls)[1]).toContain("Free up disk space");
    expect(ask()).toBeDisabled();
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
  });

  // What Lantern writes for a click is never the user's own words: `auto` and `byUser` together, which the Mac sends as a
  // person's click (no hooks, and nothing for an Auto judge to read).
  const CLICK = { auto: true, byUser: true };
  const sends = (calls: Call[]) => of(calls, "send_message").map(([, a]) => a!);
  const storageAsk = () => screen.getByRole("button", { name: /^Ask Claude( to scan and suggest)?$/ });
  const freeUpSpace = async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Storage/ }));
    await waitFor(() => expect(storageAsk()).toBeEnabled());
    fireEvent.click(storageAsk());
  };

  it("sends Free up space as a click, while Claude works", async () => {
    const calls = await launch();
    await startWorking(calls);
    await freeUpSpace();
    await waitFor(() => expect(sends(calls)).toHaveLength(2));
    expect(sends(calls)[1]).toMatchObject(CLICK);
    // What was typed stays the user's.
    expect(sends(calls)[0].auto).toBeFalsy();
  });

  it("sends Summarize as a click, while Claude works", async () => {
    window.history.replaceState({}, "", "/?mock=ready");
    const calls = await launch();
    await startWorking(calls);
    fireEvent.click(screen.getByRole("button", { name: /^More tabs/ }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Side panel tabs" })).getByRole("menuitem", { name: /^Network/ }));
    fireEvent.click((await screen.findAllByRole("button", { name: /^Summarize( again)?$/ }))[0]);
    await waitFor(() => expect(sends(calls)).toHaveLength(2));
    expect(sends(calls)[1].text).toContain("Summarize the response of network request");
    expect(sends(calls)[1]).toMatchObject(CLICK);
  });

  it("keeps a held click a click, apart from what was typed", async () => {
    const calls = await launch();
    await startWorking(calls);
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "When it finishes" }));
    await screen.findByText(/once Claude finishes/);
    type("and add tests");
    await freeUpSpace();
    const queue = await screen.findByLabelText("Queued messages");
    await within(queue).findByText(/^Free up disk space/);
    // Lantern's words aren't offered to the box, where sending them would make them typed ones.
    expect(within(queue).queryByRole("button", { name: /^Free up disk space/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    // Stop gives back what was typed, and drops the click: its button is there to press again.
    await waitFor(() => expect(box()).toHaveValue("and add tests"));
    expect(screen.queryByText(/^Free up disk space: /, { selector: ".queue-text" })).toBeNull();
    expect(sent(calls)).toHaveLength(1);
  });

  /** The turn ends on its own: the mock's interrupt, asked for behind the app's back, so nothing is emptied. */
  const endTurn = async () => {
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI_INTERNALS__;
    await internals.invoke("interrupt", { slot: "s1" });
  };
  const holdForSwitch = async () => {
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "When it finishes" }));
    await screen.findByText(/once Claude finishes/);
  };

  it("carries a held click on with Lantern's note as a click, when Apply now restarts it", async () => {
    const calls = await launch();
    await startWorking(calls);
    await holdForSwitch();
    await freeUpSpace();
    await within(await screen.findByLabelText("Queued messages")).findByText(/^Free up disk space/);
    fireEvent.click(screen.getByRole("button", { name: "Apply now" }));
    await waitFor(() => expect(sends(calls)).toHaveLength(2), { timeout: 20_000 });
    expect(sends(calls)[1].text).toContain(CONTINUE_TEXT);
    expect(sends(calls)[1].text).toContain("Free up disk space");
    expect(sends(calls)[1]).toMatchObject(CLICK);
  });

  it("holds it while a change of settings waits for the turn to end", async () => {
    const calls = await launch();
    await startWorking(calls);
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "When it finishes" }));
    await screen.findByText(/once Claude finishes/);
    type("and add tests");
    const queue = await screen.findByLabelText("Queued messages");
    expect(within(queue).getByText("and add tests")).toBeInTheDocument();
    expect(sent(calls)).toHaveLength(1);
  });

  it("says it once when a change waits for the turn and the user stops the one before it", async () => {
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "When it finishes" }));
    await screen.findByText(/once Claude finishes/);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(of(calls, "restart_session")).toHaveLength(1), { timeout: 20_000 });
    // It was taken up as its own turn before the restart: said once.
    await within(chat()).findByText("Got it: I'll cover that too.");
    expect(sent(calls).filter((t) => t.includes("and add tests"))).toHaveLength(1);
  });

  it("resends one Claude hadn't taken up when Apply now restarts it", async () => {
    window.history.replaceState({}, "", "/?slowinit");
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Apply now" }));
    await waitFor(() => expect(of(calls, "restart_session")).toHaveLength(1));
    await waitFor(() => expect(sent(calls).some((t) => t.includes(CONTINUE_TEXT) && t.includes("and add tests"))).toBe(true));
    expect(sent(calls)).toHaveLength(3);
  });

  it("stops the turn that took it up too when Apply now was asked, and tells Claude to carry on", async () => {
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sent(calls)).toHaveLength(2));
    await pick(/^Permissions: /, /^Auto/);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Apply now" }));
    await waitFor(() => expect(of(calls, "restart_session")).toHaveLength(1));
    await waitFor(() => expect(sent(calls).some((t) => t.includes(CONTINUE_TEXT))).toBe(true));
    // Claude has it already, in the turn that was stopped: not said twice.
    expect(sent(calls).filter((t) => t.includes("and add tests"))).toHaveLength(1);
  });

  const openPanelTab = (name: RegExp) => {
    fireEvent.click(screen.getByRole("button", { name: /^More tabs/ }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Side panel tabs" })).getByRole("menuitem", { name }));
  };

  it("sends the first message of a chat a to-do Claude added starts as a click: its words may not be the user's", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    openPanelTab(/^Todos/);
    fireEvent.click(await screen.findByRole("button", { name: "Start a chat on “Write the release notes for 0.1.82”" }));
    await waitFor(() => expect(sends(calls)).toHaveLength(1));
    expect(sends(calls)[0]).toMatchObject(CLICK);
  });

  it("sends the first message of a chat a Pull requests button starts as a click", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    openPanelTab(/^Pull requests/);
    const act = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>(".pulls-act");
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.click(act);
    await waitFor(() => expect(sends(calls)).toHaveLength(1));
    expect(sends(calls)[0]).toMatchObject(CLICK);
  });

  it("sends a click's words as a click again on Regenerate", async () => {
    const calls = await launch();
    await waitFor(() => expect(box().getAttribute("placeholder") ?? "").toBe("Ask Claude…"));
    await freeUpSpace();
    await waitFor(() => expect(sends(calls)).toHaveLength(1));
    // The mock's turn ends once its request to run something is answered.
    fireEvent.click(await screen.findByRole("button", { name: /^Deny/ }));
    fireEvent.click(await within(chat()).findByRole("button", { name: /^(Regenerate|Retry)$/ }));
    await waitFor(() => expect(sends(calls)).toHaveLength(2));
    expect(sends(calls)[1].text).toContain("Free up disk space");
    expect(sends(calls)[1]).toMatchObject(CLICK);
  });

  /** The mock's claude goes away under the app, or says something a real one would. */
  const fromClaude = async (event: Record<string, unknown>) => {
    const { emit } = await import("@tauri-apps/api/event");
    await emit("ui-event", { slot: "s1", event });
  };

  it("puts an unread one back in the box, unsent, when claude ends after a Stop and the app restarts it", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sends(calls)).toHaveLength(2));
    await fromClaude({ kind: "turn_stopping" });
    await fromClaude({ kind: "session_ended", code: 143, stderr_tail: "" });
    await waitFor(() => expect(of(calls, "restart_session")).toHaveLength(1));
    await waitFor(() => expect(box()).toHaveValue("and add tests"));
    await new Promise((r) => setTimeout(r, 500));
    expect(sends(calls)).toHaveLength(2);
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
    expect(screen.getByText(/before you stopped it/)).toBeInTheDocument();
  });

  it("sends what claude never read again once it is restarted, drawn once", async () => {
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sends(calls)).toHaveLength(2));
    await fromClaude({ kind: "session_ended", code: 1, stderr_tail: "" });
    await within(await screen.findByLabelText("Queued messages")).findByText("and add tests");
    expect(screen.getByText("Held until restart")).toBeInTheDocument();
    expect(within(chat()).queryByText("and add tests")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restart chat" }));
    await waitFor(() => expect(sends(calls)).toHaveLength(3));
    expect(sends(calls)[2].text).toContain("and add tests");
    expect(sends(calls)[2].auto).toBeFalsy();
    await waitFor(() => expect(within(chat()).getAllByText("and add tests")).toHaveLength(1));
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
  });

  it("puts what claude never read back in the box when the chat is cleared", async () => {
    // (The toast that says so waits until the window has focus, which jsdom never says it has.)
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sends(calls)).toHaveLength(2));
    await fromClaude({ kind: "conversation_reset" });
    await waitFor(() => expect(box()).toHaveValue("and add tests"));
    await screen.findByText(/back in the box/);
    expect(sends(calls)).toHaveLength(2);
  });

  it("puts what was typed behind a queued /clear back in the box, and drops the button press", async () => {
    const calls = await launch();
    await startWorking(calls);
    await holdForSwitch();
    type("/clear ");
    await within(await screen.findByLabelText("Queued messages")).findByText("/clear");
    type("and add tests");
    await within(screen.getByLabelText("Queued messages")).findByText("and add tests");
    await freeUpSpace();
    await within(screen.getByLabelText("Queued messages")).findByText(/^Free up disk space/);
    await endTurn();
    await waitFor(() => expect(sent(calls)[1]).toBe("/clear"));
    await waitFor(() => expect(box()).toHaveValue("and add tests"));
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
    expect(sent(calls).some((t) => t.includes("Free up disk space"))).toBe(false);
  });

  it("holds a queued /clear until claude has read what was sent mid-turn, and that turn ends", async () => {
    const calls = await launch();
    await startWorking(calls);
    type("and add tests");
    await waitFor(() => expect(sends(calls)).toHaveLength(2));
    type("/clear ");
    await within(await screen.findByLabelText("Queued messages")).findByText("/clear");
    const done = { kind: "turn_done", is_error: false, result: "ok", cost_usd: 0, duration_ms: 1000, auth_hint: false, denied: 0, context_window: 200_000 };
    // The turn ends before claude reads the message: it takes it up as a turn of its own, a moment later.
    await fromClaude(done);
    // (Long enough for the window to draw the chat idle, and send what it would.)
    await new Promise((r) => setTimeout(r, 200));
    expect(sends(calls)).toHaveLength(2);
    await fromClaude({ kind: "session_started", session_id: "mock-s1", model: "opus", cwd: FOLDER, permission_mode: "acceptEdits", claude_version: "2.1.284" });
    await screen.findByRole("button", { name: "Stop" });
    expect(sends(calls)).toHaveLength(2);
    expect(within(screen.getByLabelText("Queued messages")).getByText("/clear")).toBeInTheDocument();
    await fromClaude(done);
    await waitFor(() => expect(sends(calls)).toHaveLength(3));
    expect(sent(calls)[2]).toBe("/clear");
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
  });

  const pictured = (calls: Call[]) => sends(calls).filter((a) => String(a.text).includes("like this"));

  it("sends a picture at once while Claude works", async () => {
    const calls = await launch();
    await startWorking(calls);
    await typeWithPicture("like this");
    await waitFor(() => expect(pictured(calls)).toHaveLength(1));
    expect(pictured(calls)[0].images).toEqual([SHOT]);
  });

  it("queues a picture with its message while a change of settings waits, and sends both when the turn ends", async () => {
    const calls = await launch();
    await startWorking(calls);
    await holdForSwitch();
    await typeWithPicture("like this");
    await screen.findByLabelText("Queued messages");
    expect(pictured(calls)).toHaveLength(0);
    await endTurn();
    await waitFor(() => expect(pictured(calls)).toHaveLength(1), { timeout: 20_000 });
    expect(pictured(calls)[0].images).toEqual([SHOT]);
  });

  it("puts an unread picture message back in the box after a Stop, with its picture", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const calls = await launch();
    await startWorking(calls);
    await typeWithPicture("like this");
    await waitFor(() => expect(pictured(calls)).toHaveLength(1));
    await fromClaude({ kind: "turn_stopping" });
    await fromClaude({ kind: "session_ended", code: 143, stderr_tail: "" });
    await waitFor(() => expect(of(calls, "restart_session")).toHaveLength(1));
    await waitFor(() => expect(box()).toHaveValue("like this"));
    expect(screen.getByRole("button", { name: "Open picture 1" })).toBeTruthy();
    await new Promise((r) => setTimeout(r, 500));
    expect(pictured(calls)).toHaveLength(1);
    expect(screen.queryByText(/attach the picture again/)).toBeNull();
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(pictured(calls)).toHaveLength(2));
    expect(pictured(calls)[1].images).toEqual([SHOT]);
  });

  it("sends an unread picture message again, once, after claude is restarted", async () => {
    const calls = await launch();
    await startWorking(calls);
    await typeWithPicture("like this");
    await waitFor(() => expect(pictured(calls)).toHaveLength(1));
    await fromClaude({ kind: "session_ended", code: 1, stderr_tail: "" });
    await screen.findByLabelText("Queued messages");
    fireEvent.click(screen.getByRole("button", { name: "Restart chat" }));
    await waitFor(() => expect(pictured(calls)).toHaveLength(2));
    expect(pictured(calls)[1].images).toEqual([SHOT]);
    await new Promise((r) => setTimeout(r, 500));
    expect(pictured(calls)).toHaveLength(2);
  });

  it("sends no waiting picture with words that only name its number", async () => {
    const calls = await launch();
    await startWorking(calls);
    await typeWithPicture("like this");
    await waitFor(() => expect(pictured(calls)).toHaveLength(1));
    type("what was [Image #1] again");
    await waitFor(() => expect(sends(calls)).toHaveLength(3));
    expect(sends(calls)[2].images).toBeUndefined();
    expect(sends(calls)[2].text).toContain("what was (Image #1) again");
  });

  it("never lends a queued message's picture to another queued after it that only names its number", async () => {
    const calls = await launch();
    await startWorking(calls);
    await holdForSwitch();
    await typeWithPicture("like this");
    type("look [Image #1]");
    const rows = await screen.findByLabelText("Queued messages");
    await waitFor(() => expect(within(rows).getAllByRole("button", { name: "Stop and send" })).toHaveLength(2));
    fireEvent.click(within(rows).getAllByRole("button", { name: "Stop and send" })[1]);
    await endTurn();
    await waitFor(() => expect(sends(calls).length).toBeGreaterThan(1), { timeout: 20_000 });
    const last = sends(calls)[sends(calls).length - 1];
    expect(last.text).toContain("look (Image #1)");
    expect(last.text).toContain("like this [Image #1]");
    expect(last.images).toEqual([SHOT]);
  });

  // Last: the turn the flush starts runs on in the mock, into whatever test came after.
  it("sends a held click on its own, still a click, and what was typed after it in a message of its own", async () => {
    const calls = await launch();
    await startWorking(calls);
    await holdForSwitch();
    await freeUpSpace();
    await within(await screen.findByLabelText("Queued messages")).findByText(/^Free up disk space/);
    type("and add tests");
    await within(screen.getByLabelText("Queued messages")).findByText("and add tests");
    await endTurn();
    await waitFor(() => expect(sends(calls)).toHaveLength(2));
    expect(sends(calls)[1]).toMatchObject(CLICK);
    expect(sends(calls)[1].text).not.toContain("and add tests");
  });
});
