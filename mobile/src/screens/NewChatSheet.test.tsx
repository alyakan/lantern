import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { attachSession } from "../test/fakeSession";
import { connectedWith, connectedWithControls, makeController, renderWith } from "../test/render";
import { NewChatSheet } from "./NewChatSheet";
import { loadNewChatPermissions, saveNewChatPermissions } from "../prefs";

// Ask or Auto as last used: Ask (nothing kept) unless a test says otherwise.
jest.mock("../prefs", () => ({ ...jest.requireActual("../prefs"), loadNewChatPermissions: jest.fn(async () => "ask"), saveNewChatPermissions: jest.fn(async () => {}) }));
const loadPermissions = loadNewChatPermissions as jest.Mock;
const savePermissions = saveNewChatPermissions as jest.Mock;
beforeEach(() => {
  loadPermissions.mockReset().mockImplementation(async () => "ask");
  savePermissions.mockReset();
});

const projects = [
  { id: "/Users/me/lantern", name: "lantern" },
  { id: "/Users/me/website", name: "website" },
];

async function open(answers: Parameters<typeof attachSession>[1] = { projects, new_chat: { slot: "s9" } }, props: Partial<Parameters<typeof NewChatSheet>[0]> = {}) {
  const { controller } = makeController();
  const session = attachSession(controller, answers);
  const onClose = jest.fn();
  const onStarted = jest.fn();
  await renderWith(<NewChatSheet onClose={onClose} onStarted={onStarted} {...props} />, {}, controller);
  return { onClose, onStarted, controller, ...session };
}

/** The model chip opens "Run it on"; it says, to a screen reader, all of what the chat runs on. */
const openOptions = () => fireEvent.press(screen.getByRole("button", { name: /^Runs on: / }));
const runsOn = (summary: string) => screen.getByRole("button", { name: `Runs on: ${summary}` });
const permissions = () => screen.getByRole("button", { name: /^Permissions: / });
const write = (text: string) => fireEvent.changeText(screen.getByLabelText("What to start with"), text);
/** The chip that says which project it starts in (a guess until one is picked), and picking another from it. */
const chip = (name: string) => screen.getByRole("button", { name: new RegExp(`^Project: ${name}`) });
const projectsHere = () => waitFor(() => expect(screen.getByRole("button", { name: /^Project: / })).toBeTruthy());
async function pick(name: string) {
  await fireEvent.press(screen.getByRole("button", { name: /^Project: / }));
  await fireEvent.press(screen.getByRole("radio", { name }));
}

describe("while the projects are coming", () => {
  it("shows the shape of the project chip, and then the project in its place", async () => {
    const { controller } = makeController();
    let release: (v: unknown) => void = () => {};
    controller.sync.onSession({ welcome: { type: "welcome", protocol: 1, app_version: "t", mac_name: "Mac", epoch: 1 }, ask: () => new Promise((r) => (release = r)) } as never);
    await renderWith(<NewChatSheet onClose={jest.fn()} onStarted={jest.fn()} />, {}, controller);
    expect(screen.getByLabelText("Looking at your projects")).toBeTruthy();
    expect(screen.queryByText("Looking at your projects…")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Project: / })).toBeNull();
    release(projects);
    await projectsHere();
    expect(screen.queryByLabelText("Looking at your projects")).toBeNull();
  });

  it("has none of it when carrying a chat on: there are no projects to wait for", async () => {
    await open(undefined, { continueChat: { slot: "a", title: "Release 0.1.53" } });
    expect(screen.queryByLabelText("Looking at your projects")).toBeNull();
  });
});

describe("starting a chat from the phone", () => {

  it("says it starts on Ask, and starts in the first project by default", async () => {
    const { lastOf, onStarted, controller } = await open();
    expect(screen.getByText(/starts on Ask/)).toBeTruthy();
    await projectsHere();
        expect(chip("lantern")).toBeTruthy();
    await write("Fix the login bug");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    // The chat opens at once, by its start (the app keeps it), with what the Mac will answer still on its way.
    expect(onStarted).toHaveBeenCalledWith({ start: expect.stringMatching(/^start-/) });
    const id = onStarted.mock.calls[0][0].start;
    await waitFor(() => expect(controller.sync.getState().starts).toEqual([expect.objectContaining({ id, project: "/Users/me/lantern", projectName: "lantern", text: "Fix the login bug", thumbs: [], slot: "s9" })]));
    expect(lastOf("new_chat")).toEqual({ op: "new_chat", project: "/Users/me/lantern", text: "Fix the login bug", permissions: null, preset: null, workflow: null });
  });

  it("starts in the project that was picked, with the text trimmed", async () => {
    const { lastOf, onStarted } = await open();
    await projectsHere();
    await pick("website");
    expect(chip("website")).toBeTruthy();
    await write("  Update the footer  \n");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(lastOf("new_chat")).toMatchObject({ project: "/Users/me/website", text: "Update the footer" });
  });

  it("starts in the project a chat belongs to when only its folder's name is known (the Done page's Start something new)", async () => {
    const { lastOf, onStarted } = await open(undefined, { initialProjectName: "website" });
    await waitFor(() => expect(chip("website")).toBeTruthy());
    await write("Add a footer");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(lastOf("new_chat")).toMatchObject({ project: "/Users/me/website", text: "Add a footer" });
  });

  it("falls back to the first project when that name isn't one the Mac lists", async () => {
    await open(undefined, { initialProjectName: "gone" });
    await waitFor(() => expect(chip("lantern")).toBeTruthy());
  });

  it("can't start without something written, or while it is starting", async () => {
    const { asked } = await open();
    await projectsHere();
    expect(screen.getByRole("button", { name: "Start the chat" })).toBeDisabled();
    await write("   ");
    expect(screen.getByRole("button", { name: "Start the chat" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    expect(asked.filter((r) => r.op === "new_chat")).toEqual([]);
  });

  it("begins from a suggestion's draft and project, which can still be changed", async () => {
    const { lastOf } = await open(undefined, { initialText: "Continue with the release notes", initialProject: "/Users/me/website" });
    await projectsHere();
    expect(chip("website")).toBeTruthy();
    expect(screen.getByLabelText("What to start with").props.value).toBe("Continue with the release notes");
    await write("Continue with the release notes, short");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toMatchObject({ project: "/Users/me/website", text: "Continue with the release notes, short" }));
  });

  it("falls back to the first project when the draft's isn't one the Mac lists", async () => {
    await open(undefined, { initialProject: "/Users/me/gone" });
    await projectsHere();
    expect(chip("lantern")).toBeTruthy();
  });

  it("keeps why the Mac wouldn't start it, and asks again the same way from Try again", async () => {
    const { onStarted, asked, controller } = await open({ projects, new_chat: new Error("This phone has started a lot of chats just now. Try again in a few minutes.") });
    await projectsHere();
    await write("one more");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    const id = onStarted.mock.calls[0][0].start;
    await waitFor(() => expect(controller.sync.getState().starts[0]?.problem).toMatch(/started a lot of chats/));
    controller.sync.retryStart(id);
    await waitFor(() => expect(asked.filter((r) => r.op === "new_chat")).toHaveLength(2));
    expect(asked.filter((r) => r.op === "new_chat").map((r) => r.text)).toEqual(["one more", "one more"]);
  });

  it("starts one chat however often Start is tapped as the sheet goes", async () => {
    const { onStarted, asked } = await open();
    await projectsHere();
    await write("Just once");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(asked.filter((r) => r.op === "new_chat")).toHaveLength(1);
  });

  it("says so when there are no projects, and when they couldn't be fetched", async () => {
    await open({ projects: [] });
    await waitFor(() => expect(screen.getByText(/No projects yet/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: /^Project: / })).toBeNull();
    expect(screen.getByRole("button", { name: "Start the chat" })).toBeDisabled();
  });

  it("shows the Mac's reason when the projects couldn't be fetched", async () => {
    await open({ projects: new Error("Not connected to your Mac.") });
    await waitFor(() => expect(screen.getByText("Not connected to your Mac.")).toBeTruthy());
  });

  describe("carrying on a chat from a suggestion", () => {
    const carry = { slot: "a", title: "Release 0.1.53" };

    it("sends the draft to that chat without asking for a project, and goes into the chat", async () => {
      const { asked, lastOf, onStarted } = await open({}, { continueChat: carry, initialText: "Write the release notes." });
      expect(screen.getByText("Carry on")).toBeTruthy();
      expect(screen.getByText(/Release 0\.1\.53/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Project: / })).toBeNull();
      expect(asked.filter((r) => r.op === "projects")).toEqual([]);
      await write("Write the release notes, short.");
      await fireEvent.press(screen.getByRole("button", { name: "Send" }));
      expect(onStarted).toHaveBeenCalledWith({ slot: "a" });
      await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", slot: "a", text: "Write the release notes, short." }));
      expect(asked.filter((r) => r.op === "new_chat")).toEqual([]);
    });

    it("can't send a draft that was emptied", async () => {
      const { asked } = await open({}, { continueChat: carry, initialText: "Write the notes." });
      await write("  ");
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      await fireEvent.press(screen.getByRole("button", { name: "Send" }));
      expect(asked.filter((r) => r.op === "send")).toEqual([]);
    });
  });

  it("closes from Close", async () => {
    const { onClose } = await open();
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("choosing what a new chat runs on", () => {
  const controls = (allow_auto: boolean) => ({ controls: { allow_auto, presets: [{ id: "balanced", name: "Balanced", summary: "Sonnet" }, { id: "max", name: "Max", summary: "Opus" }] } });
  async function openWithControls(allowAuto: boolean) {
    const { controller } = makeController();
    const session = attachSession(controller, { projects, new_chat: { slot: "s9" }, ...controls(allowAuto) }, ["controls", "workflow"]);
    const onStarted = jest.fn();
    await renderWith(<NewChatSheet onClose={jest.fn()} onStarted={onStarted} />, { connection: connectedWithControls }, controller);
    await projectsHere();
    return { onStarted, ...session };
  }

  it("starts on Ask with the project's own models unless something else is chosen", async () => {
    const { lastOf } = await openWithControls(true);
    // The chips say it: the project, the model (the project's own), Ask, and Chat.
    expect(runsOn("Chat · Ask · Project's own")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Permissions: Ask" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "How it works: Chat" })).toBeTruthy();
    await write("Fix it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toEqual({ op: "new_chat", project: "/Users/me/lantern", text: "Fix it", permissions: "ask", preset: null, workflow: null }));
  });

  it("starts on Auto with a preset when those are chosen and the Mac lets phones use Auto", async () => {
    const { lastOf } = await openWithControls(true);
    await waitFor(() => expect(screen.getByRole("button", { name: "Permissions: Ask" })).toBeTruthy());
    await fireEvent.press(permissions());
    expect(screen.getByRole("button", { name: "Permissions: Auto" })).toBeTruthy();
    expect(screen.getByText(/starts on Auto/)).toBeTruthy();
    await openOptions();
    await fireEvent.press(screen.getByRole("menuitem", { name: "Max" }));
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(runsOn("Chat · Auto · Max")).toBeTruthy();
    await write("Fix it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toEqual({ op: "new_chat", project: "/Users/me/lantern", text: "Fix it", permissions: "auto", preset: "max", workflow: null }));
  });

  it("can't pick Auto while the Mac's setting is off, and says where to turn it on", async () => {
    await openWithControls(false);
    await fireEvent.press(permissions());
    expect(screen.getByRole("button", { name: "Permissions: Ask" })).toBeTruthy();
    expect(screen.getByText(/Let paired phones use Auto/)).toBeTruthy();
  });

  it("starts on Ask or Auto as the last chat was started, whatever the project, and remembers what this one starts on", async () => {
    loadPermissions.mockImplementation(async () => "auto");
    const { lastOf } = await openWithControls(true);
    await waitFor(() => expect(runsOn("Chat · Auto · Project's own")).toBeTruthy());
    await pick("website");
    await write("Fix it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toMatchObject({ project: "/Users/me/website", permissions: "auto" }));
    expect(savePermissions).toHaveBeenCalledWith("auto");
  });

  it("starts a remembered Auto on Ask where the Mac doesn't let phones use Auto, and keeps remembering Auto", async () => {
    loadPermissions.mockImplementation(async () => "auto");
    const { lastOf } = await openWithControls(false);
    await waitFor(() => expect(loadPermissions).toHaveBeenCalled());
    expect(runsOn("Chat · Ask · Project's own")).toBeTruthy();
    await write("Fix it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toMatchObject({ permissions: "ask" }));
    expect(savePermissions).not.toHaveBeenCalled();
  });

  it("offers nothing to choose from a Mac that can't say, and starts as before", async () => {
    const { lastOf } = await open();
    await projectsHere();
    expect(screen.queryByRole("button", { name: /^Permissions: / })).toBeNull();
    await write("Fix it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toMatchObject({ op: "new_chat", permissions: null, preset: null, workflow: null }));
  });
});

describe("choosing where a new chat runs", () => {
  const claude = { id: "claude", name: "Claude", auto: true, presets: true };
  const ollama = { id: "gateway:ollama", name: "Ollama", auto: false, presets: false };
  const presets = [{ id: "balanced", name: "Balanced", summary: "Sonnet" }, { id: "max", name: "Max", summary: "Opus" }];
  async function openWith(controls: Record<string, unknown>) {
    const { controller } = makeController();
    const session = attachSession(controller, { projects, new_chat: { slot: "s9" }, controls }, ["controls", "workflow"]);
    const onStarted = jest.fn();
    await renderWith(<NewChatSheet onClose={jest.fn()} onStarted={onStarted} />, { connection: connectedWithControls }, controller);
    await projectsHere();
    return { onStarted, ...session };
  }
  const start = async (lastOf: (op: "new_chat") => unknown) => {
    await write("Fix it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toBeTruthy());
    return lastOf("new_chat");
  };

  it("names what the project runs on in place of \"Project's own\", by the project picked, as the Mac says it", async () => {
    const runs = [{ folder: null, provider: "claude", model: "Opus 5.5", effort: null }, { folder: "/Users/me/website", provider: "gateway:ollama", model: "qwen3", effort: null }];
    await openWith({ allow_auto: true, presets, providers: [claude, ollama], runs });
    await waitFor(() => expect(screen.getByText("Opus 5.5")).toBeTruthy());
    await pick("website");
    await waitFor(() => expect(screen.getByText("Ollama · qwen3")).toBeTruthy());
    expect(screen.queryByText("Project's own")).toBeNull();
    await openOptions();
    // The "Mac's own" tile says where and on what, too.
    await waitFor(() => expect(screen.getAllByText("Ollama · qwen3").length).toBeGreaterThan(1));
  });

  it("still says \"Project's own\" to a Mac too old to say what that is", async () => {
    await openWith({ allow_auto: true, presets, providers: [claude, ollama] });
    await waitFor(() => expect(screen.getByText("Project's own")).toBeTruthy());
  });

  it("offers the providers beside the project's own when the Mac has more than Claude, and sends none unless one is chosen", async () => {
    const { lastOf } = await openWith({ allow_auto: true, presets, providers: [claude, ollama] });
    await openOptions();
    await waitFor(() => expect(screen.getByRole("radio", { name: "Ollama" })).toBeTruthy());
    expect(screen.getAllByRole("radio").map((r) => r.props.accessibilityLabel)).toEqual(expect.arrayContaining(["As on your Mac, the project's own", "Claude", "Ollama"]));
    expect(screen.getByRole("radio", { name: "As on your Mac, the project's own" }).props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    const sent = (await start(lastOf)) as Record<string, unknown>;
    expect("provider" in sent).toBe(false);
  });

  it("starts where it was told to, on Ask, and says Auto and the models don't apply there", async () => {
    const { lastOf } = await openWith({ allow_auto: true, presets, providers: [claude, ollama] });
    await openOptions();
    await fireEvent.press(await screen.findByRole("radio", { name: "Ollama" }));
    // The Mac's presets are Claude Code's models: not offered for a provider that runs its own.
    expect(screen.queryByRole("menuitem", { name: "Max" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(runsOn("Ollama · Chat · Ask")).toBeTruthy();
    await fireEvent.press(permissions());
    expect(screen.getByRole("button", { name: "Permissions: Ask" })).toBeTruthy();
    expect(screen.getByText("Ollama has no Auto mode: it asks before it acts.")).toBeTruthy();
    expect(await start(lastOf)).toEqual({ op: "new_chat", project: "/Users/me/lantern", text: "Fix it", permissions: "ask", preset: null, workflow: null, provider: "gateway:ollama" });
  });

  it("lets go of Auto and a preset chosen for Claude when the provider changes to one without them, and doesn't bring them back", async () => {
    const { lastOf } = await openWith({ allow_auto: true, presets, providers: [claude, ollama] });
    await waitFor(() => expect(screen.getByRole("button", { name: "Permissions: Ask" })).toBeTruthy());
    await fireEvent.press(permissions());
    await openOptions();
    await fireEvent.press(screen.getByRole("menuitem", { name: "Max" }));
    expect(runsOn("Chat · Auto · Max")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Ollama" }));
    expect(runsOn("Ollama · Chat · Ask")).toBeTruthy();
    // Back to Claude: it is Ask and the project's own models, not the Auto and Max that were there before.
    await fireEvent.press(screen.getByRole("radio", { name: "Claude" }));
    expect(runsOn("Claude · Chat · Ask · Project's own")).toBeTruthy();
    expect(await start(lastOf)).toEqual({ op: "new_chat", project: "/Users/me/lantern", text: "Fix it", permissions: "ask", preset: null, workflow: null, provider: "claude" });
  });

  it("sends neither Auto nor a preset to a provider without them, however the choices were made", async () => {
    const { lastOf } = await openWith({ allow_auto: true, presets, providers: [claude, ollama] });
    await openOptions();
    await fireEvent.press(await screen.findByRole("menuitem", { name: "Max" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Ollama" }));
    const sent = (await start(lastOf)) as Record<string, unknown>;
    expect(sent).toMatchObject({ permissions: "ask", preset: null, provider: "gateway:ollama" });
  });

  it.each([
    ["lists only Claude", { allow_auto: true, presets, providers: [claude] }],
    ["lists none", { allow_auto: true, presets, providers: [] }],
    ["is older and doesn't say", { allow_auto: true, presets }],
  ])("offers no provider when the Mac %s", async (_, controls) => {
    const { lastOf } = await openWith(controls);
    await openOptions();
    await waitFor(() => expect(screen.getByTestId("run-tiles")).toBeTruthy());
    expect(screen.queryByRole("radio", { name: /^As on your Mac/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Ollama" })).toBeNull();
    const sent = (await start(lastOf)) as Record<string, unknown>;
    expect("provider" in sent).toBe(false);
  });
});

describe("choosing a new chat's model", () => {
  const claude = { id: "claude", name: "Claude", auto: true, presets: true };
  const ollama = { id: "gateway:ollama", name: "Ollama", auto: false, presets: false };
  const presets = [{ id: "balanced", name: "Balanced", summary: "Sonnet · Opus advisor · Haiku subagents" }, { id: "max", name: "Max", summary: "Opus · Fable advisor" }];
  const models = [
    { provider: "claude", models: [{ value: "opus", name: "Opus 5.5", effort_levels: ["low", "high", "max"] }, { value: "haiku", name: "Haiku 4.5", effort_levels: [] }] },
    { provider: "gateway:ollama", models: [{ value: "qwen3", name: "qwen3", effort_levels: [] }] },
  ];
  async function openWith(controls: Record<string, unknown>, features = ["controls", "workflow", "newchatmodel"]) {
    const { controller } = makeController();
    const session = attachSession(controller, { projects, new_chat: { slot: "s9" }, controls }, features);
    await renderWith(<NewChatSheet onClose={jest.fn()} onStarted={jest.fn()} />, { connection: connectedWith(features) }, controller);
    await projectsHere();
    return session;
  }
  const start = async (lastOf: (op: "new_chat") => unknown) => {
    await write("Fix it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toBeTruthy());
    return lastOf("new_chat") as Record<string, unknown>;
  };

  it("offers Claude's models, then the effort the one picked takes, then the presets; and sends the model and effort", async () => {
    const { lastOf } = await openWith({ allow_auto: false, presets, providers: [], models });
    await openOptions();
    await fireEvent.press(await screen.findByRole("menuitem", { name: "Opus 5.5" }));
    expect(screen.getByRole("menu", { name: "Model, Opus 5.5" })).toBeTruthy();
    // The Model menu ends on the presets (Max is one); then the Effort menu offers Default and the model's own levels.
    expect(screen.getAllByRole("menuitem", { name: /^(Default|Low|High|Max)$/ }).map((t) => t.props.accessibilityLabel)).toEqual(["Max", "Default", "Low", "High", "Max"]);
    expect(screen.getByRole("menuitem", { name: "Balanced" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("menuitem", { name: "High" }));
    expect(screen.getByRole("menu", { name: "Effort, High" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    // The chip says it as the board does.
    expect(screen.getByText("Opus 5.5 · High")).toBeTruthy();
    const sent = await start(lastOf);
    expect(sent).toMatchObject({ model: "opus", effort: "high", preset: null });
    expect("provider" in sent).toBe(false);
  });

  it("has no effort for a model that takes none, and a preset lets go of the model (and the other way round)", async () => {
    const { lastOf } = await openWith({ allow_auto: false, presets, providers: [], models });
    await openOptions();
    await fireEvent.press(await screen.findByRole("menuitem", { name: "Haiku 4.5" }));
    expect(screen.queryByRole("menu", { name: /^Effort/ })).toBeNull();
    await fireEvent.press(screen.getByRole("menuitem", { name: "Max" }));
    expect(screen.getByRole("menu", { name: "Model, Max" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Haiku 4.5" }).props.accessibilityState).not.toMatchObject({ checked: true });
    expect(runsOn("Chat · Ask · Max")).toBeTruthy();
    const sent = await start(lastOf);
    expect(sent).toMatchObject({ preset: "max" });
    expect("model" in sent || "effort" in sent).toBe(false);
  });

  it("asks where it runs before offering models when there is more than Claude, then offers that provider's own", async () => {
    const { lastOf } = await openWith({ allow_auto: false, presets, providers: [claude, ollama], models });
    await openOptions();
    await waitFor(() => expect(screen.getByText("Pick where it runs to pick its model.")).toBeTruthy());
    expect(screen.queryByRole("menuitem", { name: "Opus 5.5" })).toBeNull();
    await fireEvent.press(screen.getByRole("radio", { name: "Ollama" }));
    expect(screen.queryByRole("menuitem", { name: "Opus 5.5" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Balanced" })).toBeNull();
    await fireEvent.press(screen.getByRole("menuitem", { name: "qwen3" }));
    expect(await start(lastOf)).toMatchObject({ provider: "gateway:ollama", model: "qwen3", preset: null });
  });

  it("lets go of a model when the provider changes", async () => {
    const { lastOf } = await openWith({ allow_auto: false, presets, providers: [claude, ollama], models });
    await openOptions();
    await fireEvent.press(await screen.findByRole("radio", { name: "Ollama" }));
    await fireEvent.press(screen.getByRole("menuitem", { name: "qwen3" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Claude" }));
    const sent = await start(lastOf);
    expect(sent).toMatchObject({ provider: "claude" });
    expect("model" in sent).toBe(false);
  });

  it("offers no model to pick from a Mac that can't take one, even if it lists them", async () => {
    const { lastOf } = await openWith({ allow_auto: false, presets, providers: [], models }, ["controls", "workflow"]);
    await openOptions();
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Balanced" })).toBeTruthy());
    expect(screen.getByRole("menu", { name: /^Preset, / })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Opus 5.5" })).toBeNull();
    expect("model" in (await start(lastOf))).toBe(false);
  });
});

describe("starting a chat as Step by step", () => {
  it("offers Chat and Step by step, a chat unless Step by step is chosen, and sends it", async () => {
    const { controller } = makeController();
    const session = attachSession(controller, { projects, new_chat: { slot: "s9" }, controls: { allow_auto: false, presets: [] } }, ["controls", "workflow"]);
    await renderWith(<NewChatSheet onClose={jest.fn()} onStarted={jest.fn()} />, { connection: connectedWithControls }, controller);
    await projectsHere();
    expect(runsOn("Chat · Ask · Project's own")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "How it works: Chat" }));
    expect(screen.getByRole("button", { name: "How it works: Step by step" })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Build it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(session.lastOf("new_chat")).toMatchObject({ op: "new_chat", workflow: "steps", permissions: "ask" }));
  });
});

describe("choosing a new chat's Claude account", () => {
  const claude = { id: "claude", name: "Claude", auto: true, presets: true };
  const ollama = { id: "gateway:ollama", name: "Ollama", auto: false, presets: false };
  const presets = [{ id: "balanced", name: "Balanced", summary: "Sonnet" }];
  const accounts = [{ id: "work", name: "Work" }];
  async function openWith(controls: Record<string, unknown>, features = ["controls", "workflow", "accounts"]) {
    const { controller } = makeController();
    const session = attachSession(controller, { projects, new_chat: { slot: "s9" }, controls }, features);
    await renderWith(<NewChatSheet onClose={jest.fn()} onStarted={jest.fn()} />, { connection: connectedWith(features) }, controller);
    await projectsHere();
    return session;
  }
  const start = async (lastOf: (op: "new_chat") => unknown) => {
    await write("Fix it");
    await fireEvent.press(screen.getByRole("button", { name: "Start the chat" }));
    await waitFor(() => expect(lastOf("new_chat")).toBeTruthy());
    return lastOf("new_chat") as Record<string, unknown>;
  };

  it("offers the default login and each account when Claude Code is the only provider, and sends none unless one is chosen", async () => {
    const { lastOf } = await openWith({ allow_auto: true, presets, providers: [], accounts });
    await openOptions();
    await waitFor(() => expect(screen.getByRole("radio", { name: "Claude, Work" })).toBeTruthy());
    expect(screen.getByRole("radio", { name: "Claude, Default login" }).props.accessibilityState).toMatchObject({ selected: true });
    const sent = await start(lastOf);
    expect("account" in sent).toBe(false);
  });

  it("starts on the account that was chosen, and says so on the chip", async () => {
    const { lastOf } = await openWith({ allow_auto: true, presets, providers: [], accounts });
    await openOptions();
    await fireEvent.press(await screen.findByRole("radio", { name: "Claude, Work" }));
    expect(runsOn("Work · Chat · Ask · Project's own")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByText("Work")).toBeTruthy();
    expect(await start(lastOf)).toMatchObject({ op: "new_chat", account: "work" });
  });

  it("lets go of the account when another provider is chosen", async () => {
    const { lastOf } = await openWith({ allow_auto: true, presets, providers: [claude, ollama], accounts });
    await openOptions();
    // Each account is a tile of its own, which picks Claude with it.
    await fireEvent.press(await screen.findByRole("radio", { name: "Claude, Work" }));
    expect(runsOn("Claude · Work · Chat · Ask · Project's own")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Ollama" }));
    const sent = await start(lastOf);
    expect(sent).toMatchObject({ provider: "gateway:ollama" });
    expect("account" in sent).toBe(false);
  });

  it.each([
    ["has none", { allow_auto: true, presets, providers: [], accounts: [] }],
    ["is older and doesn't say", { allow_auto: true, presets, providers: [] }],
  ])("offers no account when the Mac %s", async (_, controls) => {
    await openWith(controls);
    await openOptions();
    await waitFor(() => expect(screen.getByRole("radio", { name: "Claude" })).toBeTruthy());
    expect(screen.queryByRole("radio", { name: /Default login/ })).toBeNull();
  });

  it("offers no account to a Mac that doesn't list accounts, even if it sent some", async () => {
    await openWith({ allow_auto: true, presets, providers: [], accounts }, ["controls", "workflow"]);
    await openOptions();
    await waitFor(() => expect(screen.getByRole("radio", { name: "Claude" })).toBeTruthy());
    expect(screen.queryByRole("radio", { name: /Work/ })).toBeNull();
  });
});
