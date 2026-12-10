import "@shopify/flash-list/jestSetup";
import { Alert, BackHandler, StyleSheet } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { toBase64Url } from "../pairing";
import { attachSession } from "../test/fakeSession";
import { chat, connected, makeController, seed, waiting } from "../test/render";
import { motion } from "../ui/motion";
import { getThemeChoice, setThemeChoice } from "../ui/theme";
import { Root, type RootProps } from "./Root";

jest.mock("expo-camera", () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: false, canAskAgain: true }, jest.fn()] }));
jest.mock("expo-clipboard", () => ({ getStringAsync: jest.fn(async () => "") }));
// These are the phone's screens; the tablet's are in Root.tablet.test.tsx. (The test window is as wide as a tablet's.)
jest.mock("./useLayout", () => ({ useLayout: () => "phone" }));

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

async function open(s: Parameters<typeof seed>[1], props: Partial<RootProps> = {}, answers: Parameters<typeof attachSession>[1] = {}, features: string[] = []) {
  const { controller } = makeController();
  seed(controller, s);
  const session = attachSession(controller, { list_waiting: s.waiting ?? [], ...answers }, features);
  const view = await render(<Root controller={controller} {...props} />);
  await settle();
  return { controller, view, ...session };
}

// The system's back button: the handlers the app registered, for the test to press.
type BackHandlerFn = Parameters<typeof BackHandler.addEventListener>[1];
let backHandlers: BackHandlerFn[] = [];
beforeEach(() => {
  backHandlers = [];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, cb) => {
    backHandlers.push(cb);
    return { remove: () => void (backHandlers = backHandlers.filter((h) => h !== cb)) };
  });
});

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));

describe("the glass of the chats", () => {
  it("is not under a fade from nothing as the chats appear: under one the glass of the header and message box stayed clear", async () => {
    // Animations are skipped in tests: turned on here to see what the chats start at.
    const was = motion.instant;
    motion.instant = false;
    try {
      // The tab bar's glass compose button: neither it nor anything it is in starts from nothing.
      await open({ connection: connected, chats: ["a", "b", "c", "d"].map((slot) => chat({ slot, title: `Chat ${slot}` })) });
      let node = screen.getByRole("button", { name: "New chat" }).parent;
      while (node) {
        const o = StyleSheet.flatten(node.props.style)?.opacity;
        if (typeof o === "number") expect(o).toBe(1);
        node = node.parent;
      }
    } finally {
      motion.instant = was;
    }
  });
});

describe("which screen is up", () => {
  it("asks to pair when no Mac is paired", async () => {
    await open({ connection: { kind: "unpaired" } });
    expect(screen.getByText("Pair with your Mac")).toBeTruthy();
  });

  it("says it is connecting, then why it can't reach the Mac when there is nothing to show yet", async () => {
    const connecting = await open({ connection: { kind: "connecting" } });
    expect(screen.getByLabelText("Connecting to your Mac")).toBeTruthy();
    await connecting.view.unmount();
    const { controller } = await open({ connection: { kind: "offline", reason: "Can't reach Aly's Mac.", retryInMs: 1000 }, chats: [] });
    expect(screen.getByText("Can't reach your Mac")).toBeTruthy();
    const resume = jest.spyOn(controller, "resume");
    await press("Try again");
    expect(resume).toHaveBeenCalled();
  });

  it("keeps showing the chats it has when the connection drops", async () => {
    await open({ connection: { kind: "offline", reason: "x", retryInMs: 1000 }, chats: [chat()] });
    expect(screen.getByText("Release 0.1.53")).toBeTruthy();
    expect(screen.queryByText("Can't reach your Mac")).toBeNull();
  });

  it("keeps the chats up while it reconnects, instead of the connecting screen", async () => {
    await open({ connection: { kind: "connecting" }, chats: [chat()] });
    expect(screen.getByText("Release 0.1.53")).toBeTruthy();
    expect(screen.queryByLabelText("Connecting to your Mac")).toBeNull();
  });

  it("shows Home once connected, with what waits on you", async () => {
    await open({ chats: [chat()], waiting: [waiting()] });
    expect(screen.getByLabelText("1 chat waiting on you")).toBeTruthy();
  });

  it("confirms a pairing link that arrived by itself, before anything pairs", async () => {
    const link = `lantern://pair?v=1&k=${toBase64Url(new Uint8Array(32).fill(1))}&s=${toBase64Url(new Uint8Array(32).fill(2))}&h=10.0.0.4&p=47123&n=Fixture&e=${Date.now() + 60_000}`;
    const onClearLink = jest.fn();
    const { controller } = await open({ chats: [chat()] }, { pendingLink: link, onClearLink });
    const pair = jest.spyOn(controller, "pair");
    expect(screen.getByText("Pair with Fixture?")).toBeTruthy();
    expect(pair).not.toHaveBeenCalled();
    await press("Cancel");
    expect(onClearLink).toHaveBeenCalled();
  });

  it("keeps the pairing screen, and why a pasted code failed, while the connection tries and gives up", async () => {
    const link = `lantern://pair?v=1&k=${toBase64Url(new Uint8Array(32).fill(1))}&s=${toBase64Url(new Uint8Array(32).fill(2))}&h=10.0.0.4&p=47123&n=Fixture&e=${Date.now() + 60_000}`;
    // The connection is the real one (nothing in the test answers), so it goes through "connecting" and back like a phone's.
    await open({ connection: { kind: "unpaired" } });
    await press("Paste the link instead");
    await fireEvent.changeText(screen.getByLabelText("Pairing link"), link);
    await press("Pair");
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByText(/no network in tests/)).toBeTruthy();
    expect(screen.getByLabelText("Pairing link")).toBeTruthy();
  });

  it("drops the confirmation once the link has paired, so Home can show", async () => {
    const link = `lantern://pair?v=1&k=${toBase64Url(new Uint8Array(32).fill(1))}&s=${toBase64Url(new Uint8Array(32).fill(2))}&h=10.0.0.4&p=47123&n=Fixture&e=${Date.now() + 60_000}`;
    const onClearLink = jest.fn();
    const { controller } = await open({ chats: [chat()] }, { pendingLink: link, onClearLink });
    jest.spyOn(controller, "pair").mockResolvedValue(null);
    await press("Pair");
    await waitFor(() => expect(onClearLink).toHaveBeenCalledTimes(1));
  });
});

describe("starting a chat from Home", () => {
  const answers = { projects: [{ id: "/Users/me/lantern", name: "lantern" }], new_chat: { slot: "s9" } };

  it("opens the sheet, starts the chat on the Mac, and goes into it", async () => {
    const { lastOf } = await open({ chats: [chat()] }, {}, answers);
    await press("New chat");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Project: lantern/ })).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Fix the login bug");
    await press("Start the chat");
    await waitFor(() => expect(screen.getByRole("button", { name: "Back" })).toBeTruthy());
    expect(lastOf("new_chat")).toEqual({ op: "new_chat", project: "/Users/me/lantern", text: "Fix the login bug", permissions: null, preset: null, workflow: null });
    // The sheet is gone, and it is the new chat that is open (its events are followed).
    expect(screen.queryByText("Start the chat")).toBeNull();
    expect(lastOf("subscribe")).toMatchObject({ slot: "s9" });
  });

  it("goes into the chat at once, before the Mac has answered, and it becomes the chat when the Mac does", async () => {
    let answer: (v: unknown) => void = () => {};
    const { lastOf } = await open({ chats: [chat()] }, {}, { ...answers, new_chat: () => new Promise((r) => (answer = r)) });
    await press("New chat");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Project: lantern/ })).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Fix the login bug");
    await press("Start the chat");
    await settle();
    // The Mac hasn't answered: the chat is open anyway, with the message in it.
    expect(screen.queryByText("Start the chat")).toBeNull();
    expect(screen.getByTestId("starting-chat")).toBeTruthy();
    expect(screen.getByText("Starting on your Mac…")).toBeTruthy();
    expect(screen.getByLabelText("You: Fix the login bug")).toBeTruthy();
    expect(lastOf("subscribe")).toBeUndefined();
    await act(async () => answer({ slot: "s9" }));
    await settle();
    expect(screen.queryByTestId("starting-chat")).toBeNull();
    expect(lastOf("subscribe")).toMatchObject({ slot: "s9" });
  });

  it("keeps the first message in the chat once the Mac has it, until the Mac's copy takes its place, and shows it once", async () => {
    let answer: (v: unknown) => void = () => {};
    const { controller } = await open({ chats: [chat()] }, {}, { ...answers, new_chat: () => new Promise((r) => (answer = r)) });
    await press("New chat");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Project: lantern/ })).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Fix the login bug");
    await press("Start the chat");
    await settle();
    await act(async () => answer({ slot: "s9" }));
    await settle();
    // The chat itself now, and the Mac hasn't told of the message yet: it is there all the same (it used to be an empty chat).
    expect(screen.queryByTestId("starting-chat")).toBeNull();
    expect(screen.getByLabelText("You: Fix the login bug")).toBeTruthy();
    // The Mac's copy names no client id (it came with the chat, not as a send): it takes the message's place.
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "s9", seq: 1, page: 0, done: true, hidden: 0, events: [{ kind: "user_text", text: "Fix the login bug", at: 1, sent_by: "phone-abc" }] } }));
    await settle();
    expect(screen.getAllByLabelText("You: Fix the login bug")).toHaveLength(1);
    expect(controller.sync.getState().views.s9.items).toEqual([expect.objectContaining({ kind: "user", sentBy: "phone-abc" })]);
  });

  it("has the chat's message box while it starts: what is sent there goes once the chat is there, and what is typed stays", async () => {
    let answer: (v: unknown) => void = () => {};
    const { asked } = await open({ chats: [chat()] }, {}, { ...answers, new_chat: () => new Promise((r) => (answer = r)) });
    await press("New chat");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Project: lantern/ })).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Fix the login bug");
    await press("Start the chat");
    await settle();
    await fireEvent.changeText(screen.getByLabelText("Message"), "And the logout one");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    await settle();
    // Shown under the first message, not sent: there is no chat to send it to yet.
    expect(screen.getByLabelText("You: And the logout one")).toBeTruthy();
    expect(asked.filter((r) => r.op === "send")).toHaveLength(0);
    await fireEvent.changeText(screen.getByLabelText("Message"), "Half a thought");
    await act(async () => answer({ slot: "s9" }));
    await settle();
    expect(screen.queryByTestId("starting-chat")).toBeNull();
    expect(asked.filter((r) => r.op === "send")).toEqual([expect.objectContaining({ slot: "s9", text: "And the logout one" })]);
    await waitFor(() => expect(screen.getByLabelText("Message").props.value).toBe("Half a thought"));
  });

  it("says on the chat's page why the Mac didn't start it, and starts it from Try again", async () => {
    let fail = true;
    const { asked } = await open({ chats: [chat()] }, {}, { ...answers, new_chat: () => (fail ? new Error("That isn't one of your projects.") : { slot: "s9" }) });
    await press("New chat");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Project: lantern/ })).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Fix the login bug");
    await press("Start the chat");
    await settle();
    expect(screen.getByText(/Not sent\. That isn't one of your projects\./)).toBeTruthy();
    fail = false;
    await press("Try again");
    await settle();
    expect(asked.filter((r) => r.op === "new_chat")).toHaveLength(2);
    expect(screen.queryByTestId("starting-chat")).toBeNull();
  });

  it("takes the message back to the New chat sheet from Edit message", async () => {
    await open({ chats: [chat()] }, {}, { ...answers, new_chat: new Error("Your Mac said no.") });
    await press("New chat");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Project: lantern/ })).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Fix the login bug");
    await press("Start the chat");
    await settle();
    await press("Edit message");
    await settle();
    expect(screen.queryByTestId("starting-chat")).toBeNull();
    expect(screen.getByLabelText("What to start with").props.value).toBe("Fix the login bug");
  });

  it("keeps a chat it couldn't start in the chats after its page was left, with why, and makes the one chat from Try again", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    let answer: (e: Error) => void = () => {};
    let fail = true;
    const { asked } = await open({ chats: [chat()] }, {}, { ...answers, new_chat: () => (fail ? new Promise((_, no) => (answer = no)) : { slot: "s9" }) }, ["newchatstart"]);
    await press("New chat");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Project: lantern/ })).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Fix the login bug");
    await press("Start the chat");
    await settle();
    await press("Back");
    await settle();
    // Back in the chats, it is there, starting.
    expect(screen.getByRole("button", { name: /^Fix the login bug, lantern, Starting on your Mac/ })).toBeTruthy();
    await act(async () => answer(new Error("Lantern didn't answer in time.")));
    await settle();
    // It didn't start: still there, saying so (it used to vanish, or be said once in an alert).
    expect(screen.getByRole("button", { name: /^Fix the login bug, lantern, Not sent: Lantern didn't answer in time\./ })).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
    await press(/^Fix the login bug, lantern, Not sent/);
    await settle();
    expect(screen.getByTestId("starting-chat")).toBeTruthy();
    fail = false;
    await press("Try again");
    await settle();
    // Asked again by the same start: the one chat, with its first message sent into it.
    const starts = asked.filter((r) => r.op === "new_chat");
    expect(starts).toHaveLength(2);
    expect(new Set(starts.map((r) => r.op === "new_chat" && r.start_id)).size).toBe(1);
    expect(starts.every((r) => r.op === "new_chat" && r.text === "")).toBe(true);
    expect(screen.queryByTestId("starting-chat")).toBeNull();
    expect(asked.filter((r) => r.op === "send")).toEqual([expect.objectContaining({ slot: "s9", text: "Fix the login bug" })]);
    expect(screen.getByLabelText("You: Fix the login bug")).toBeTruthy();
    alert.mockRestore();
  });

  it("lets a chat that didn't start go from Discard, and its row with it", async () => {
    await open({ chats: [chat()] }, {}, { ...answers, new_chat: new Error("Your Mac said no.") }, ["newchatstart"]);
    await press("New chat");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Project: lantern/ })).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("What to start with"), "Fix the login bug");
    await press("Start the chat");
    await settle();
    await press("Discard");
    await settle();
    expect(screen.queryByTestId("starting-chat")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Fix the login bug, lantern/ })).toBeNull();
  });

  it("closes the sheet with the system's back button before it leaves anything else", async () => {
    await open({ chats: [chat()] }, {}, answers);
    await press("New chat");
    await waitFor(() => screen.getByRole("button", { name: "Start the chat" }));
    await act(async () => void backHandlers[backHandlers.length - 1]({ nativeEvent: {} } as never));
    expect(screen.queryByRole("button", { name: "Start the chat" })).toBeNull();
    expect(screen.getByText("Nothing")).toBeTruthy();
  });
});

describe("moving around", () => {
  it("opens a chat from Home and goes back to it", async () => {
    await open({ chats: [chat()] });
    await press(/Release 0.1.53/);
    await settle();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    await press("Back");
    await settle();
    expect(screen.getByText("Nothing")).toBeTruthy();
  });

  it("reviews a prompt from the stack, and comes back to Home when it is closed", async () => {
    await open({ chats: [chat()], waiting: [waiting()] });
    await press("Review");
    expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy();
    await press("Deny");
    await waitFor(() => expect(screen.getByText("Denied.")).toBeTruthy());
    await press("Done");
    await settle();
    // Back on Home: its head, and what waits (or that nothing does).
    expect(screen.getByRole("header", { name: "Chats" })).toBeTruthy();
  });

  it("the system's back button goes back a screen before it leaves the app", async () => {
    await open({ chats: [chat()] });
    await press(/Release 0.1.53/);
    await settle();
    expect(backHandlers.length).toBeGreaterThan(0);
    await act(async () => void backHandlers[backHandlers.length - 1]({ nativeEvent: {} } as never));
    await settle();
    expect(screen.getByText("Nothing")).toBeTruthy();
  });

  it("a tapped notification opens its chat, and says it did", async () => {
    const onOpened = jest.fn();
    await open({ chats: [chat({ slot: "release" })] }, { openSlot: "release", onOpened });
    await settle();
    expect(onOpened).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });
});

describe("the optional tips", () => {
  it("open from the card on Home, and the system's back button closes them", async () => {
    await open({ chats: [chat()], waiting: [] });
    await press("Support development");
    expect(screen.getByRole("header", { name: "Support development" })).toBeTruthy();
    // It says it is optional (the card on Home says so too: the sheet's words are the longer ones).
    expect(screen.getByText(/If it helps you, you can leave a small thanks/)).toBeTruthy();
    await act(async () => void backHandlers[backHandlers.length - 1]({ nativeEvent: {} } as never));
    expect(screen.queryByRole("header", { name: "Support development" })).toBeNull();
  });

  it("open from the Mac's sheet too, which gives way to them", async () => {
    await open({ chats: [chat()], waiting: [] });
    await press("Chats. Aly's MacBook Pro, connected");
    // Two: the card on Home and, on top of it, the sheet's own button.
    const buttons = screen.getAllByRole("button", { name: "Support development" });
    expect(buttons).toHaveLength(2);
    await fireEvent.press(buttons[buttons.length - 1]);
    await settle();
    expect(screen.getByRole("header", { name: "Support development" })).toBeTruthy();
    expect(screen.queryByText("Connected through 192.168.1.20")).toBeNull();
  });

  it("go when a notification opens a chat, rather than staying over it", async () => {
    const { view, controller } = await open({ chats: [chat()], waiting: [] });
    await press("Support development");
    expect(screen.getByRole("header", { name: "Support development" })).toBeTruthy();
    await view.rerender(<Root controller={controller} openSlot={chat().slot} onOpened={jest.fn()} />);
    await settle();
    expect(screen.queryByRole("header", { name: "Support development" })).toBeNull();
  });

  it("close from Close", async () => {
    await open({ chats: [chat()], waiting: [] });
    await press("Support development");
    await press("Close");
    expect(screen.queryByRole("header", { name: "Support development" })).toBeNull();
  });
});

describe("the Mac's sheet", () => {
  it("unpairs this phone from it, and the phone goes back to asking to pair", async () => {
    const { controller } = await open({ chats: [chat()] });
    const unpair = jest.spyOn(controller, "unpair").mockImplementation(async () => controller.setConnection({ kind: "unpaired" }));
    await press("Chats. Aly's MacBook Pro, connected");
    expect(screen.getByText("Connected through 192.168.1.20")).toBeTruthy();
    jest.spyOn(Alert, "alert").mockImplementationOnce((_t, _m, buttons) => buttons?.find((b) => b.style === "destructive")?.onPress?.());
    await press("Unpair this phone");
    await settle();
    expect(unpair).toHaveBeenCalled();
    expect(screen.getByText("Pair with your Mac")).toBeTruthy();
    expect(connected.kind).toBe("connected");
  });

  it("shows each provider's usage, which opens it in full once the sheet is away, and the back button closes that", async () => {
    const { controller } = await open({ chats: [chat()] });
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "plan", used: 0.4, resets_at: null, status: "allowed" } }));
    await press(/^Chats\. Aly's MacBook Pro, connected/);
    await press(/^Claude usage, 40 percent used/);
    await settle();
    expect(screen.queryByText("Connected through 192.168.1.20")).toBeNull();
    expect(screen.getByText("Tightest limit first")).toBeTruthy();
    await act(async () => void backHandlers[backHandlers.length - 1]({ nativeEvent: {} } as never));
    expect(screen.queryByText("Tightest limit first")).toBeNull();
  });

  it("opens this phone's voice typing once the sheet is away, saying which is in use", async () => {
    await open({ chats: [chat()] });
    await press(/^Chats\. Aly's MacBook Pro, connected/);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Voice typing, / })).toBeTruthy());
    await press(/^Voice typing, /);
    await settle();
    expect(screen.queryByText("Connected through 192.168.1.20")).toBeNull();
    expect(screen.getByRole("header", { name: "Voice typing" })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
  });

  it("picks this phone's theme from a menu in Settings, and the phone is drawn in it at once", async () => {
    try {
      await open({ chats: [chat()] });
      await press(/^Chats\. Aly's MacBook Pro, connected/);
      await waitFor(() => expect(screen.getByRole("menu", { name: "Theme, Follow system" })).toBeTruthy());
      expect(screen.getAllByRole("menuitem").map((m) => m.props.accessibilityLabel)).toEqual(expect.arrayContaining(["Follow system", "Daylight", "Night", "Gruvbox Dark", "Catppuccin Mocha", "Tokyo Night", "Rosé Pine", "Catppuccin Latte"]));
      await act(async () => void fireEvent.press(screen.getByRole("menuitem", { name: "Tokyo Night" })));
      expect(getThemeChoice()).toBe("tokyo");
      expect(screen.getByRole("menu", { name: "Theme, Tokyo Night" })).toBeTruthy();
    } finally {
      await act(async () => setThemeChoice("system"));
    }
  });

  it("has no What's new when this build carries no notes (a development run)", async () => {
    await open({ chats: [chat()] });
    await press("Chats. Aly's MacBook Pro, connected");
    expect(screen.queryByRole("button", { name: "What's new" })).toBeNull();
  });
});
