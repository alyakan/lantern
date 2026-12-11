import "@shopify/flash-list/jestSetup";
import { plusItem, maybePlusItem } from "../test/plus";
import { Keyboard, StyleSheet, TextInput, type ViewProps, type ViewStyle } from "react-native";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import type { RemoteEvent } from "../protocol/generated/RemoteEvent";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { attachSession } from "../test/fakeSession";
import { chat, connected, connectedWith, connectedWithControls, makeController, renderWith } from "../test/render";
import { ChatScreen, PAGES_STALL_MS, readableSide } from "./ChatScreen";
import { PromptRow } from "./ChatParts";
import { renderHook } from "@testing-library/react-native";
import { resetSeen, useSeen } from "../seen";
import { forgetPanels } from "../view/panelChoice";
import { BAR_TEXT_SCALE } from "../ui/components";
import { COMPOSER_FILL } from "../ui/Glass";
import { barButton, control } from "../ui/theme";
import { barRoom, KEYBOARD_GAP } from "../ui/keyboard";
import { motion } from "../ui/motion";
import { lightColors } from "../ui/theme";

// Where each chat was last shown: kept in memory here, not in the Keychain.
jest.mock("../prefs", () => ({
  ...jest.requireActual("../prefs"),
  loadSeen: jest.fn(async () => ({})),
  saveSeen: jest.fn(async () => {}),
}));
beforeEach(() => resetSeen());

/** A run of steps is one quiet line that opens a sheet; an edit's row there opens its diff. */
const openEdit = async (file: string) => {
  await fireEvent.press(screen.getByRole("button", { name: /Open what happened/ }));
  await fireEvent.press(screen.getByRole("button", { name: `Edited ${file}` }));
};

/** The items of a sheet's own menu: not the + menu's (photos, search and the tools). */
const handlers = () => ({ slot: "a", onBack: jest.fn(), onReview: jest.fn() });

const turn: RemoteEvent[] = [
  { kind: "user_text", text: "Cut 0.1.53 with the context menu fix.", at: 1_000_000, sent_by: "desktop" },
  { kind: "assistant_text", block_id: "b1", text: "Bumping the version, then **running** the tests." },
  { kind: "tool_started", tool_use_id: "t1", name: "Read", summary: "package.json" },
  { kind: "tool_finished", tool_use_id: "t1", is_error: false },
  { kind: "tool_started", tool_use_id: "t2", name: "Edit", summary: "Cargo.toml" },
  { kind: "file_edited", tool_use_id: "t2", path: "/p/Cargo.toml", created: false, added: 1, removed: 1 },
  { kind: "tool_started", tool_use_id: "t3", name: "Bash", summary: "npm test" },
  { kind: "tests_ran", tool_use_id: "t3", command: "npm test", passed: 412, failed: 0, skipped: 0 },
  { kind: "turn_done", is_error: false, result: "ok", duration_ms: 3100, context_window: null },
];

const withSession = async (events: RemoteEvent[], over = {}, answers = {}, chatOver = {}) => {
  const { controller } = makeController();
  const session = attachSession(controller, answers);
  const h = handlers();
  const view = await renderWith(<ChatScreen {...h} {...over} />, { chats: [chat(chatOver)], events: { a: events } }, controller);
  // FlashList lays its rows out a tick after it mounts.
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  return { ...view, ...session, h, controller };
};

describe("a chat", () => {
  it("on a wide screen, is a readable column in the middle: 760 points, with the rest either side", () => {
    expect(readableSide(1024)).toBe(132);
    expect(readableSide(760)).toBe(0);
    // A phone is narrower than the column: nothing changes.
    expect(readableSide(402)).toBe(0);
  });

  it("reads as a timeline as the board draws it: your message, Claude's text and one quiet pill for its steps, with no times", async () => {
    await withSession(turn);
    expect(screen.getByText("Release 0.1.53")).toBeTruthy();
    // Done, in the bar: the project and "done" (in green).
    expect(screen.getByText("lantern · done")).toBeTruthy();
    expect(screen.getByText("Cut 0.1.53 with the context menu fix.")).toBeTruthy();
    expect(screen.queryByText(new Date(1_000_000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))).toBeNull();
    expect(screen.getByText("Bumping the version, then running the tests.")).toBeTruthy();
    // What it did is one quiet pill, in the order it happened, a passing run's numbers left to the result.
    expect(screen.getByText("Read 1 file · edited 1 · ran tests")).toBeTruthy();
    // A turn that went well says nothing of how long it took.
    expect(screen.queryByLabelText("Finished in 3 s")).toBeNull();
    expect(screen.queryByText("Finished in 3 s")).toBeNull();
  });

  it("folds the commands into the quiet line, which opens a sheet with each of them in order", async () => {
    const commands: RemoteEvent[] = [
      { kind: "user_text", text: "Check it.", at: 1_000_000, sent_by: "desktop" },
      { kind: "tool_started", tool_use_id: "c1", name: "Bash", summary: "git status" },
      { kind: "tool_finished", tool_use_id: "c1", is_error: false },
      { kind: "tool_started", tool_use_id: "c2", name: "Bash", summary: "cargo build" },
      { kind: "tool_finished", tool_use_id: "c2", is_error: true },
      { kind: "turn_done", is_error: false, result: "ok", duration_ms: 1000, context_window: null },
    ];
    await withSession(commands);
    expect(screen.queryByText("Ran git status")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: /Open what happened/ }));
    expect(screen.getByText("Ran git status")).toBeTruthy();
    expect(screen.getByText("Ran cargo build")).toBeTruthy();
    // A step that failed is told apart from the ones that did not.
    expect(screen.getByText("Problems 1")).toBeTruthy();
  });

  it("shows what a turn did as a card: the closing message, how long it took, and what it changed and ran", async () => {
    const work: RemoteEvent[] = [
      { kind: "user_text", text: "Ship it.", at: 1_000_000, sent_by: "desktop" },
      { kind: "tool_started", tool_use_id: "w1", name: "Read", summary: "a.ts" },
      { kind: "tool_started", tool_use_id: "w2", name: "Edit", summary: "a.ts" },
      { kind: "file_edited", tool_use_id: "w2", path: "/p/a.ts", created: false, added: 4, removed: 1 },
      { kind: "tool_started", tool_use_id: "w3", name: "Bash", summary: "npm test" },
      { kind: "tests_ran", tool_use_id: "w3", command: "npm test", passed: 9, failed: 0, skipped: 0 },
      { kind: "assistant_text", block_id: "f1", text: "All done. What changed:\n\n- the gateway checks Auto\n- the window checks again" },
      { kind: "turn_done", is_error: false, result: "ok", duration_ms: 192_000, context_window: null },
    ];
    await withSession(work);
    expect(screen.getByLabelText("Summary of the work")).toBeTruthy();
    expect(screen.getByText("the gateway checks Auto")).toBeTruthy();
    // What it did is one pill, which opens "What this turn did": the tests in numbers with their command, each file with its lines.
    const pill = screen.getByRole("button", { name: "9 tests passed, 1 file changed, 4 lines added, 1 removed" });
    await fireEvent.press(pill);
    expect(screen.getByText("What this turn did")).toBeTruthy();
    expect(screen.getByLabelText("9 passed, 0 failed, in 3 min 12 s")).toBeTruthy();
    expect(screen.getByText("npm test")).toBeTruthy();
    expect(screen.getByRole("button", { name: "/p/a.ts, 4 added, 1 removed" })).toBeTruthy();
  });

  describe("holding a message, searching, jumping and quick replies", () => {
    const talk: RemoteEvent[] = [
      { kind: "user_text", text: "First question here", at: 1_000_000, sent_by: "desktop" },
      { kind: "assistant_text", block_id: "r1", text: "First answer about the gateway." },
      { kind: "turn_done", is_error: false, result: "ok", duration_ms: 1000, context_window: null },
      { kind: "user_text", text: "Second one about the login", at: 1_100_000, sent_by: "desktop" },
      { kind: "assistant_text", block_id: "r2", text: "I changed the login flow.\n\nShould I push the branch?" },
      { kind: "turn_done", is_error: false, result: "ok", duration_ms: 1000, context_window: null },
    ];
    const hold = (text: string) => fireEvent(screen.getByLabelText(`You: ${text}`), "longPress");

    it("offers copy, quote and select on a message held down, and edit only on your last one", async () => {
      await withSession(talk);
      await hold("First question here");
      await waitFor(() => expect(screen.getByRole("button", { name: "Quote in a reply" })).toBeTruthy());
      expect(screen.queryByRole("button", { name: "Edit and send again" })).toBeNull();
      await hold("Second one about the login");
      await waitFor(() => expect(screen.getByRole("button", { name: "Edit and send again" })).toBeTruthy());
    });

    it("shows a message to select part of in a field that can't be edited (iOS's selectable text takes all of it or nothing)", async () => {
      await withSession(talk);
      await hold("First question here");
      await waitFor(() => screen.getByRole("button", { name: "Select text" }));
      await fireEvent.press(screen.getByRole("button", { name: "Select text" }));
      const field = await screen.findByTestId("select-text");
      expect(field.props.value).toBe("First question here");
      expect(field.props.editable).toBe(false);
    });

    it("quotes a message into the box, under what is already typed", async () => {
      await withSession(talk);
      await fireEvent.changeText(screen.getByLabelText("Message"), "About this:");
      await hold("First question here");
      await waitFor(() => screen.getByRole("button", { name: "Quote in a reply" }));
      await fireEvent.press(screen.getByRole("button", { name: "Quote in a reply" }));
      await waitFor(() => expect(screen.getByLabelText("Message").props.value).toBe("About this:\n> First question here\n\n"));
    });

    it("puts your last message back in the box to edit and send again", async () => {
      await withSession(talk);
      await hold("Second one about the login");
      await waitFor(() => screen.getByRole("button", { name: "Edit and send again" }));
      await fireEvent.press(screen.getByRole("button", { name: "Edit and send again" }));
      await waitFor(() => expect(screen.getByLabelText("Message").props.value).toBe("Second one about the login"));
    });

    it("offers Yes and No under a yes-or-no question, sends the one pressed, and takes them away", async () => {
      const { lastOf } = await withSession(talk);
      expect(screen.getByLabelText("Quick replies")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Reply: Yes" }));
      await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", slot: "a", text: "Yes" }));
      expect(screen.queryByLabelText("Quick replies")).toBeNull();
    });

    it("offers the exact words Claude asks to be said, as buttons that send them", async () => {
      const asked = 'Both are ready.\n\n1. Say **"admin merge"** and I\'ll merge it.\n2. Say **"upload to TestFlight"** and I\'ll build it.';
      const { lastOf } = await withSession([...talk.slice(0, 4), { kind: "assistant_text", block_id: "r9", text: asked }, { kind: "turn_done", is_error: false, result: "ok", duration_ms: 1, context_window: null }]);
      expect(screen.getByRole("button", { name: "Reply: admin merge" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Reply: upload to TestFlight" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Reply: Yes" })).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Reply: upload to TestFlight" }));
      await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", slot: "a", text: "upload to TestFlight" }));
      // One answer is the answer: they are all gone.
      expect(screen.queryByLabelText("Quick replies")).toBeNull();
    });

    it("offers no quick replies for a question that is not yes or no, or while Claude is working", async () => {
      await withSession([...talk.slice(0, 4), { kind: "assistant_text", block_id: "r3", text: "Which file should I start with?" }, { kind: "turn_done", is_error: false, result: "ok", duration_ms: 1, context_window: null }]);
      expect(screen.queryByLabelText("Quick replies")).toBeNull();
    });

    it("adds code from the +: it waits above the box as a code card, and goes as a fenced block before what is typed", async () => {
      const { lastOf } = await withSession(talk);
      await fireEvent.press(await plusItem("Code"));
      await fireEvent.changeText(screen.getByLabelText("Code to add"), "const a = 1;\nexport function b() {}\n");
      // The language is guessed from the code, and can be picked instead.
      expect(screen.getByRole("radio", { name: "TypeScript", selected: true })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Add code" }));
      expect(await screen.findByRole("button", { name: "Code 1, TS, 2 lines" })).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText("Message"), "why is b empty?");
      await fireEvent.press(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", slot: "a", text: "```ts\nconst a = 1;\nexport function b() {}\n```\n\nwhy is b empty?" }));
      expect(screen.queryByRole("button", { name: /^Code 1/ })).toBeNull();
    });

    // The search is the first of the tools: Tools opens them, and Search turns the box into the field.
    const openSearch = async () => {
      await fireEvent.press(await plusItem("Search this chat"));
    };

    it("searches from the message box: it becomes the search field, which steps through the matches, and Cancel puts it all back", async () => {
      await withSession(talk);
      expect(screen.getByLabelText("Message")).toBeTruthy();
      await openSearch();
      // The box is the search field: the message box is out of the way (and keeps what was in it).
      expect(screen.queryByRole("menu", { name: "Attach and tools" })).toBeNull();
      expect(screen.queryByLabelText("Message")).toBeNull();
      expect(screen.getByLabelText("Search")).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText("Search"), "login");
      // It starts on the newest of the two messages that say it.
      await waitFor(() => expect(screen.getByText("2 of 2")).toBeTruthy());
      // The word is marked in the text of each message that says it.
      const washed = () => screen.queryAllByText("login").filter((n) => StyleSheet.flatten(n.props.style)?.backgroundColor === lightColors.hiSoft);
      expect(washed()).toHaveLength(2);
      // The one being looked at has the accent outline, the other a faint one.
      expect(screen.getAllByTestId("match-here")).toHaveLength(1);
      expect(screen.getAllByTestId("match-other")).toHaveLength(1);
      await fireEvent.press(screen.getByRole("button", { name: "Older match" }));
      await waitFor(() => expect(screen.getByText("1 of 2")).toBeTruthy());
      await fireEvent.press(screen.getByRole("button", { name: "Newer match" }));
      await waitFor(() => expect(screen.getByText("2 of 2")).toBeTruthy());
      // Return in the field steps to the next older, like the up arrow.
      await fireEvent(screen.getByLabelText("Search"), "submitEditing");
      await waitFor(() => expect(screen.getByText("1 of 2")).toBeTruthy());
      await fireEvent.press(screen.getByRole("button", { name: "Cancel search" }));
      await waitFor(() => expect(screen.queryByLabelText("Search")).toBeNull());
      expect(screen.getByRole("menu", { name: "Attach and tools" })).toBeTruthy();
      expect(screen.getByLabelText("Message")).toBeTruthy();
      // Not searching, nothing is marked.
      expect(washed()).toHaveLength(0);
    });

    it("says so when nothing matches, and the arrows are off", async () => {
      await withSession(talk);
      await openSearch();
      await fireEvent.changeText(screen.getByLabelText("Search"), "zzzzzz");
      await waitFor(() => expect(screen.getByText(/Nothing says that/)).toBeTruthy());
      expect(screen.getByRole("button", { name: "Older match" }).props.accessibilityState).toMatchObject({ disabled: true });
    });

    it("keeps what was typed in the message box while searching", async () => {
      await withSession(talk);
      await fireEvent.changeText(screen.getByLabelText("Message"), "half a thought");
      await openSearch();
      await fireEvent.press(screen.getByRole("button", { name: "Cancel search" }));
      await waitFor(() => expect(screen.getByLabelText("Message").props.value).toBe("half a thought"));
    });

    // Whether `node` is `outer` or inside it.
    const within = (node: unknown, outer: unknown) => {
      for (let n = node as { parent?: unknown } | null | undefined; n; n = n.parent as typeof n) if (n === outer) return true;
      return false;
    };

    it("is one box, one row: the + with the tools, the words, and Send at its end", async () => {
      await withSession(talk);
      const box = screen.getByTestId("chat-box");
      const row = screen.getByTestId("chat-box-tools");
      expect(within(screen.getByLabelText("Message"), box)).toBe(true);
      expect(within(screen.getByLabelText("Message"), row)).toBe(true);
      expect(within(screen.getByRole("menu", { name: "Attach and tools" }), row)).toBe(true);
      expect(within(screen.getByRole("button", { name: "Send" }), row)).toBe(true);
    });

    it("keeps the + in the box while words are typed in it", async () => {
      await withSession(talk);
      await fireEvent(screen.getByLabelText("Message"), "focus");
      await fireEvent.changeText(screen.getByLabelText("Message"), "typing a message");
      expect(screen.getByRole("menu", { name: "Attach and tools" })).toBeTruthy();
    });

    // Whether this node, or anything above it, takes no touches (by prop or by style).
    const blocked = (node: { props?: ViewProps; parent?: unknown } | null | undefined): boolean => {
      for (let n = node as { props?: ViewProps; parent?: unknown } | null | undefined; n; n = n.parent as typeof n) {
        if (n.props?.pointerEvents === "none" || StyleSheet.flatten(n.props?.style)?.pointerEvents === "none") return true;
      }
      return false;
    };

    it("leaves the message box exactly as touchable after a search as before it, however often it is shown and dismissed", async () => {
      await withSession(talk);
      expect(blocked(screen.getByLabelText("Message"))).toBe(false);
      for (let i = 0; i < 3; i++) {
        await openSearch();
        await fireEvent.changeText(screen.getByLabelText("Search"), "login");
        await fireEvent.press(screen.getByRole("button", { name: "Cancel search" }));
        await waitFor(() => expect(screen.queryByLabelText("Search")).toBeNull());
        // The box is there, reachable, and nothing over or around it takes its touches.
        expect(blocked(screen.getByLabelText("Message"))).toBe(false);
        expect(screen.getByLabelText("Message").props.editable).not.toBe(false);
        expect(screen.getByRole("menu", { name: "Attach and tools" })).toBeTruthy();
      }
      // And it takes what is typed in it.
      await fireEvent.changeText(screen.getByLabelText("Message"), "still works");
      expect(screen.getByLabelText("Message").props.value).toBe("still works");
    });

    it("makes the box the search field and back, keeping the message box mounted (out of sight) for the draft and the keyboard", async () => {
      await withSession(talk);
      await openSearch();
      expect(within(screen.getByLabelText("Search"), screen.getByTestId("chat-box"))).toBe(true);
      expect(screen.getByLabelText("Message", { includeHiddenElements: true })).toBeTruthy();
      expect(screen.queryByLabelText("Message")).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Cancel search" }));
      await waitFor(() => expect(screen.getByLabelText("Message")).toBeTruthy());
    });

    // The first height (a number) a node or anything below it says.
    const heightWithin = (node: { props?: ViewProps; children?: unknown[] } | null | undefined): number | undefined => {
      if (!node || typeof node !== "object") return undefined;
      const h = StyleSheet.flatten(node.props?.style)?.height;
      if (typeof h === "number") return h;
      for (const c of node.children ?? []) {
        const found = heightWithin(c as { props?: ViewProps; children?: unknown[] });
        if (found !== undefined) return found;
      }
      return undefined;
    };

    it("asks for the keyboard the moment the search opens, so the bar rides it from the start", async () => {
      await withSession(talk);
      // (The test TextInput's focus is one shared mock.)
      const focus = (TextInput as unknown as { prototype: { focus: jest.Mock } }).prototype.focus;
      focus.mockClear();
      await openSearch();
      // At once: no wait for a timer (it used to come 80 ms later, after the keyboard had to catch up).
      expect(focus).toHaveBeenCalled();
    });

    it("moves the messages up with the keyboard by as much as the bar, instead of making the list shorter (that scrolled twice)", async () => {
      await withSession(talk);
      // (The library's views are plain ones in tests, so what they were told is on them.)
      type Node = { props: Record<string, unknown>; children?: unknown[] | null };
      const all: Node[] = [];
      const walk = (n: unknown) => {
        if (!n || typeof n !== "object") return;
        const node = n as Node;
        all.push(node);
        (node.children ?? []).forEach(walk);
      };
      walk(screen.toJSON());
      const lift = barRoom(0) - KEYBOARD_GAP;
      const list = all.find((n) => n.props.keyboardLiftBehavior !== undefined);
      expect(list?.props.keyboardLiftBehavior).toBe("always");
      expect(list?.props.offset).toBe(lift);
      // The bar rides the keyboard by the same: the room it has under it is not lifted twice.
      expect(all.some((n) => (n.props.offset as { opened?: number } | undefined)?.opened === lift)).toBe(true);
    });

    it("gives the back button, the title bar and the message field one height", async () => {
      await withSession(talk);
      expect(heightWithin(screen.getByRole("button", { name: "Back" }))).toBe(control);
      // The title bar: the nearest box above the title that has a height. It is a minimum, so the bar grows to hold larger text
      // rather than clip it, and the title's own size stops at 1.8 times.
      type Up = { props?: ViewProps; parent?: Up | null };
      let titleHeight: number | undefined;
      let titleBox: ViewStyle | undefined;
      for (let n: Up | null = screen.getByRole("header") as unknown as Up; n && titleHeight === undefined; n = n.parent ?? null) {
        const box = StyleSheet.flatten(n.props?.style) as ViewStyle | undefined;
        if (typeof box?.minHeight === "number") {
          titleHeight = box.minHeight;
          titleBox = box;
        }
      }
      expect(titleHeight).toBe(control);
      expect(titleBox?.height).toBeUndefined();
      expect(screen.getByRole("header").props.maxFontSizeMultiplier).toBe(BAR_TEXT_SCALE);
      // The message field's minimum is the shared height less the round buttons' own room.
      expect(StyleSheet.flatten(screen.getByLabelText("Message").props.style).minHeight).toBe(barButton);
    });

    it("takes the keyboard down before the + opens its menu, so the menu opens over where the + ends up, not half way up", async () => {
      const handlers = new Map<string, (e?: unknown) => void>();
      const listen = jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, handler: (e?: unknown) => void) => {
        handlers.set(name, handler);
        return { remove: () => {} };
      }) as never);
      const up = jest.spyOn(Keyboard, "isVisible").mockReturnValue(true);
      const dismiss = jest.spyOn(Keyboard, "dismiss");
      await withSession(talk);
      await fireEvent.press(screen.getByRole("menu", { name: "Attach and tools" }));
      expect(dismiss).toHaveBeenCalled();
      // Not yet: the keyboard is still going.
      expect(screen.queryAllByRole("button", { name: "Close the menu" })).toHaveLength(0);
      await act(async () => handlers.get("keyboardDidHide")?.());
      await waitFor(() => expect(screen.getAllByRole("button", { name: "Close the menu" }).length).toBeGreaterThan(0));
      listen.mockRestore();
      up.mockRestore();
      dismiss.mockRestore();
    });

    it("keeps the room under the chat bar the same when the keyboard comes, so nothing changes size at that moment", async () => {
      const handlers = new Map<string, (e?: unknown) => void>();
      const spy = jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, handler: (e?: unknown) => void) => {
        handlers.set(name, handler);
        return { remove: () => {} };
      }) as never);
      await withSession(talk);
      // The bar's own box (the one with the room above and below it).
      const room = () => {
        for (let n = screen.getByLabelText("Message") as { props?: ViewProps; parent?: unknown } | null; n; n = n.parent as typeof n) {
          const style = StyleSheet.flatten(n.props?.style);
          if (style?.paddingTop === 8 && typeof style.paddingBottom === "number") return style.paddingBottom;
        }
        return null;
      };
      const down = room();
      expect(down).not.toBeNull();
      await act(async () => handlers.get("keyboardWillShow")?.());
      expect(room()).toBe(down);
      await act(async () => handlers.get("keyboardWillHide")?.());
      expect(room()).toBe(down);
      spy.mockRestore();
    });

    it("can still be searched while it sleeps: the tools circle is beside the Wake button, and the field replaces it while searching", async () => {
      await withSession(talk, {}, {}, { status: "asleep" });
      expect(screen.getByRole("button", { name: "Wake this chat" })).toBeTruthy();
      // A sleeping chat's bar is still the tools circle, which grows into the row of tools.
      await fireEvent.press(screen.getByRole("button", { name: "Tools" }));
      await fireEvent.press(screen.getByRole("button", { name: "Search" }));
      expect(screen.queryByRole("button", { name: "Wake this chat" })).toBeNull();
      await fireEvent.changeText(screen.getByLabelText("Search"), "login");
      await waitFor(() => expect(screen.getByText("2 of 2")).toBeTruthy());
      await fireEvent.press(screen.getByRole("button", { name: "Cancel search" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Wake this chat" })).toBeTruthy());
    });

    it("offers a way back to the latest when scrolled away, with how many came since", async () => {
      const { controller } = await withSession(talk);
      const list = screen.getByTestId("chat-list");
      expect(screen.queryByRole("button", { name: /Jump to the latest/ })).toBeNull();
      await fireEvent.scroll(list, { nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 3000 }, layoutMeasurement: { height: 600 } } });
      await waitFor(() => expect(screen.getByRole("button", { name: "Jump to the latest" })).toBeTruthy());
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 99, event: { kind: "user_text", text: "A new one", at: 2_000_000, sent_by: "desktop" } } }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Jump to the latest, 1 new" })).toBeTruthy());
      await fireEvent.scroll(list, { nativeEvent: { contentOffset: { y: 2380 }, contentSize: { height: 3000 }, layoutMeasurement: { height: 600 } } });
      await waitFor(() => expect(screen.queryByRole("button", { name: /Jump to the latest/ })).toBeNull());
    });
  });

  it("follows the chat while it is open and lets go when it closes", async () => {
    const { asked, unmount } = await withSession(turn);
    expect(asked).toContainEqual({ op: "subscribe", slot: "a", after: 9, epoch: 1 });
    await unmount();
    expect(asked).toContainEqual({ op: "unsubscribe", slot: "a" });
  });

  it("continues a list as it is typed: Return after 1. starts 2., and Return on an empty item ends the list", async () => {
    await withSession(turn);
    const box = () => screen.getByLabelText("Message");
    await fireEvent.changeText(box(), "1. first");
    await fireEvent.changeText(box(), "1. first\n");
    expect(box().props.value).toBe("1. first\n2. ");
    await fireEvent.changeText(box(), "1. first\n2. second");
    await fireEvent.changeText(box(), "1. first\n2. second\n");
    expect(box().props.value).toBe("1. first\n2. second\n3. ");
    await fireEvent.changeText(box(), "1. first\n2. second\n3. \n");
    expect(box().props.value).toBe("1. first\n2. second\n\n");
  });

  it("shows what you wrote the way Claude's text is shown: a list as a list", async () => {
    const { controller } = makeController();
    attachSession(controller, {});
    await renderWith(<ChatScreen {...handlers()} />, { chats: [chat()], events: { a: [{ kind: "user_text", text: "Do these:\n\n1. the tests\n2. the build", at: 1_000_000, sent_by: "desktop" }] } }, controller);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(screen.getByText("1.")).toBeTruthy();
    expect(screen.getByText("the build")).toBeTruthy();
  });

  it("goes back", async () => {
    const { h } = await withSession(turn);
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(h.onBack).toHaveBeenCalled();
  });

  it("sends what is typed, clears the box, and shows the message at once", async () => {
    const { lastOf } = await withSession(turn);
    await fireEvent.changeText(screen.getByLabelText("Message"), "  ship it  ");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(lastOf("send")).toEqual({ op: "send", slot: "a", text: "ship it", client_id: "m-test" }));
    expect(screen.getByLabelText("Message").props.value).toBe("");
    expect(screen.getByText("ship it")).toBeTruthy();
  });

  it("doesn't send an empty message", async () => {
    const { lastOf } = await withSession(turn);
    expect(screen.getByRole("button", { name: "Send" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(screen.getByLabelText("Message"), "   ");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(lastOf("send")).toBeUndefined();
  });

  it("says why a message didn't go", async () => {
    await withSession(turn, {}, { send: new Error("That chat isn't open on your Mac.") });
    await fireEvent.changeText(screen.getByLabelText("Message"), "hi");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByText("Not sent. That chat isn't open on your Mac.")).toBeTruthy());
  });

  it("offers to send a message that didn't go again, as the same message", async () => {
    const { lastOf } = await withSession(turn, {}, { send: new Error("Your Mac didn't answer in time.") });
    await fireEvent.changeText(screen.getByLabelText("Message"), "hi");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
    const first = lastOf("send") as { client_id: string };
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect((lastOf("send") as { client_id: string }) !== first).toBe(true));
    expect(lastOf("send")).toMatchObject({ text: "hi", client_id: first.client_id });
  });

  it("stops Claude while it works, and only then offers to", async () => {
    const quiet = await withSession(turn);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    await quiet.unmount();
    const { lastOf } = await withSession(turn, {}, {}, { status: "working" });
    // The line under it says what Claude is doing (here, between steps: working).
    expect(screen.getByText(/^Working/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(lastOf("interrupt")).toEqual({ op: "interrupt", slot: "a" }));
  });

  it("says a chat works in the title bar's words, in the board's plain capsule (no glowing edge), and says it to a screen reader", async () => {
    const quiet = await withSession(turn);
    expect(screen.getByLabelText("lantern, done")).toBeTruthy();
    await quiet.unmount();
    const working = await withSession([...turn, { kind: "background", tasks: ["npm run dev", "cargo watch"] }], {}, {}, { status: "working" });
    expect(screen.queryByTestId("work-glow", { includeHiddenElements: true })).toBeNull();
    expect(screen.getByLabelText("lantern, working, 2 running in the background: npm run dev, cargo watch")).toBeTruthy();
    expect(screen.getByText("lantern · working")).toBeTruthy();
    expect(screen.queryByTestId("background-busy")).toBeNull();
    // Under the last row, a breathing dot and what it is doing.
    expect(screen.getByTestId("working-dot")).toBeTruthy();
    await working.unmount();
    // Done with its turn but still running a dev server: said in the bar.
    await withSession([...turn, { kind: "background", tasks: ["npm run dev"] }]);
    expect(screen.getByLabelText("lantern, done, 1 running in the background: npm run dev")).toBeTruthy();
  });

  it("has one saffron button in the box's row while Claude works: Stop, until words are typed and it is Send (which queues)", async () => {
    const quiet = await withSession(turn);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
    await quiet.unmount();
    await withSession(turn, {}, {}, { status: "working" });
    // A square, no words: the label is for a screen reader.
    expect(screen.queryByText("Stop")).toBeNull();
    const row = screen.getByTestId("chat-box-tools");
    const inRow = (name: string) => {
      for (let n = screen.getByRole("button", { name }) as { parent?: unknown } | null; n; n = n.parent as typeof n) if (n === row) return true;
      return false;
    };
    expect(inRow("Stop")).toBe(true);
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    // An empty box has its + in a circle of its own beside it.
    expect(screen.getByRole("menu", { name: "Attach and tools" })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Message"), "And the changelog.");
    expect(inRow("Send")).toBe(true);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();    // (The chat keeps what is typed for next time: let it go, so the next test's box starts empty.)
    await fireEvent.changeText(screen.getByLabelText("Message"), "");
  });

  it("keeps Stop while a message is typed during a turn", async () => {
    await withSession(turn, {}, {}, { status: "working" });
    await fireEvent(screen.getByLabelText("Message"), "focus");
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("can still be searched while Claude works, from Tools", async () => {
    await withSession(turn, {}, {}, { status: "working" });
    await fireEvent.press(await plusItem("Search this chat"));
    expect(screen.getByLabelText("Search")).toBeTruthy();
  });

  it("queues what is typed while Claude works with Send", async () => {
    const { lastOf } = await withSession(turn, {}, {}, { status: "working" });
    await fireEvent.changeText(screen.getByLabelText("Message"), "and then run the tests");
    expect(screen.queryByRole("button", { name: "Queue message" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" }).props.accessibilityHint).toBe("Sends it once Claude has finished");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", slot: "a", text: "and then run the tests" }));
    await waitFor(() => expect(screen.getByLabelText("Message").props.value).toBe(""));
  });

  describe("the tools", () => {
    it("hold Cruise: nothing hangs over the box until it is turned on from the tray", async () => {
      const { controller } = makeController();
      attachSession(controller, {}, ["cruise"]);
      await renderWith(<ChatScreen {...handlers()} />, { chats: [chat()], events: { a: turn }, connection: connectedWith(["cruise"]) }, controller);
      await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
      expect(screen.queryByRole("button", { name: /Cruise/ })).toBeNull();
      await fireEvent.press(await plusItem("Cruise"));
      // On, its card shows over the box, with its way to stop.
      await waitFor(() => expect(screen.getByRole("button", { name: "Stop Cruise" })).toBeTruthy());
    });

    it("are in the + menu: Search, Compact and Clear, beside the photos, with Send kept in the row", async () => {
      await withSession(turn);
      for (const name of ["Search this chat", "Compact", "Clear"]) expect(await plusItem(name)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
      expect(screen.getByLabelText("Message")).toBeTruthy();
    });

    it("compacts: Compact sends /compact", async () => {
      const { lastOf } = await withSession(turn);
      await fireEvent.press(await plusItem("Compact"));
      await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", slot: "a", text: "/compact" }));
      await waitFor(() => expect(screen.getByRole("menu", { name: "Attach and tools" })).toBeTruthy());
    });

    it("asks before Clear, as the Mac does, and sends /clear only when it is confirmed", async () => {
      const { Alert } = jest.requireActual<typeof import("react-native")>("react-native");
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      const { lastOf } = await withSession(turn);
      await fireEvent.press(await plusItem("Clear"));
      expect(alert).toHaveBeenCalledTimes(1);
      expect(lastOf("send")).toBeUndefined();
      const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
      await act(async () => buttons.find((b) => b.text === "Clear")?.onPress?.());
      await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", slot: "a", text: "/clear" }));
      alert.mockRestore();
    });

    it("has no Compact or Clear in Step by step, whose pages they would cut across, but the circle is still the tools circle, not a search circle", async () => {
      await withSession(turn, {}, {}, { workflow: "steps" });
      expect(screen.queryByRole("button", { name: "Search this chat" })).toBeNull();
      expect(await plusItem("Search this chat")).toBeTruthy();
      expect(await maybePlusItem("Compact")).toBeNull();
    });

    it("opens the tools while Claude works in Step by step too", async () => {
      await withSession(turn, {}, {}, { workflow: "steps", status: "working" });
      expect(await plusItem("Search this chat")).toBeTruthy();
    });

    it("is the tools circle in a sleeping chat too, with Compact and Clear waiting for it to wake", async () => {
      const { lastOf } = await withSession(turn, {}, {}, { status: "asleep" });
      await fireEvent.press(screen.getByRole("button", { name: "Tools" }));
      expect(screen.getByRole("button", { name: "Compact" }).props.accessibilityState).toMatchObject({ disabled: true });
      expect(screen.getByRole("button", { name: "Clear" }).props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByRole("button", { name: "Compact" }));
      expect(lastOf("send")).toBeUndefined();
    });

    it("waits for the turn to end before Compact or Clear, as the Mac does", async () => {
      const { lastOf } = await withSession(turn, {}, {}, { status: "working" });
      expect((await plusItem("Compact")).props.accessibilityState).toMatchObject({ disabled: true });
      expect((await plusItem("Clear")).props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(await plusItem("Compact"));
      expect(lastOf("send")).toBeUndefined();
    });

    it("offers Rename only from a Mac that can, asks for the name with the chat's own in the box, and sends it trimmed", async () => {
      const { Alert } = jest.requireActual<typeof import("react-native")>("react-native");
      const prompt = jest.spyOn(Alert, "prompt").mockImplementation(() => {});
      const old = await withSession(turn);
      expect(await maybePlusItem("Rename")).toBeNull();
      await old.unmount();
      const { controller } = makeController();
      const { lastOf } = attachSession(controller, { rename: null }, ["rename"]);
      await renderWith(<ChatScreen {...handlers()} />, { chats: [chat({ title: "Old name" })], events: { a: turn }, connection: connectedWith(["rename"]) }, controller);
      await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
      await fireEvent.press(await plusItem("Rename"));
      expect(prompt).toHaveBeenCalledTimes(1);
      expect(prompt.mock.calls[0][0]).toBe("Rename this chat");
      expect(prompt.mock.calls[0][3]).toBe("plain-text");
      expect(prompt.mock.calls[0][4]).toBe("Old name");
      const buttons = prompt.mock.calls[0][2] as { text: string; onPress?: (name?: string) => void }[];
      // Nothing typed, or only spaces: nothing is sent.
      await act(async () => buttons.find((b) => b.text === "Rename")?.onPress?.("   "));
      expect(lastOf("rename")).toBeUndefined();
      await act(async () => buttons.find((b) => b.text === "Rename")?.onPress?.("  Release 0.1.84 "));
      await waitFor(() => expect(lastOf("rename")).toEqual({ op: "rename", slot: "a", title: "Release 0.1.84" }));
      prompt.mockRestore();
    });

    it("offers To-dos only from a Mac that keeps them, and opens this chat's list in its sheet, beside Changes", async () => {
      const quiet = await withSession(turn);
      expect(await maybePlusItem("To-dos")).toBeNull();
      await quiet.unmount();
      const { controller } = makeController();
      // ("another" comes first by name: the list opened is the chat's own project's, not the first.)
      const projects = [
        { id: "/Users/me/another", name: "another" },
        { id: "/Users/me/lantern", name: "lantern" },
      ];
      const { lastOf } = attachSession(controller, { projects, todos: { project: "/Users/me/lantern", name: "lantern", items: [] } }, ["todos"]);
      await renderWith(<ChatScreen {...handlers()} />, { chats: [chat()], events: { a: turn }, connection: connectedWith(["todos"]) }, controller);
      await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
      await fireEvent.press(await plusItem("To-dos"));
      await waitFor(() => expect(lastOf("todos")).toEqual({ op: "todos", project: "/Users/me/lantern" }));
      expect(await screen.findByRole("button", { name: "To-dos of lantern" })).toBeTruthy();
      // The sheet's heading is a segmented control, which goes back to the changes.
      expect(screen.getByRole("tab", { name: "To-dos", selected: true })).toBeTruthy();
      await fireEvent.press(screen.getByRole("tab", { name: "Changes" }));
      expect(screen.getByTestId("changes-pane")).toBeTruthy();
      expect(screen.queryByTestId("todos-pane")).toBeNull();
    });
  });

  it("has no queue link when Claude is not working: Send does that", async () => {
    await withSession(turn);
    await fireEvent.changeText(screen.getByLabelText("Message"), "hello");
    expect(screen.queryByRole("button", { name: "Queue message" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("wakes a sleeping chat before it can be messaged", async () => {
    const { lastOf } = await withSession(turn, {}, {}, { status: "asleep" });
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.getByText(/asleep to save memory/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Wake this chat" }));
    await waitFor(() => expect(lastOf("wake")).toEqual({ op: "wake", slot: "a" }));
  });

  it("keeps saying Waking… after the Mac accepts the wake, until the chat is awake, and then offers the message box", async () => {
    const { controller } = await withSession(turn, {}, {}, { status: "asleep" });
    await fireEvent.press(screen.getByRole("button", { name: "Wake this chat" }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(screen.getByRole("button", { name: "Waking…" })).toBeTruthy();
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "chats", chats: [chat({ status: "idle" })] } }));
    expect(screen.queryByRole("button", { name: "Waking…" })).toBeNull();
    expect(screen.getByLabelText("Message")).toBeTruthy();
  });

  it("brings the button back when the wake is refused", async () => {
    await withSession(turn, {}, { wake: new Error("That chat isn't asleep.") }, { status: "asleep" });
    await fireEvent.press(screen.getByRole("button", { name: "Wake this chat" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Wake this chat" })).toBeTruthy());
  });

  it("takes a message while the Mac is out of reach, shows it waiting, and sends it once a connection is up", async () => {
    const { controller } = makeController();
    await renderWith(<ChatScreen {...handlers()} />, { chats: [chat()], events: { a: turn }, connection: { kind: "offline", reason: "x", retryInMs: 1000 } }, controller);
    // It had spoken to this run of the Mac before the link went.
    const asked: unknown[] = [];
    const session = { welcome: { epoch: 0 }, ask: async (r: unknown) => (asked.push(r), null) } as never;
    await act(async () => controller.sync.onSession(session));
    expect(screen.queryByText(/Not connected to your Mac/)).toBeNull();
    expect(screen.getByLabelText("Message").props.editable).not.toBe(false);
    await fireEvent.changeText(screen.getByLabelText("Message"), "Carry on when you can");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    await act(async () => controller.sync.flush());
    expect(screen.getByText("Waiting for your Mac · sends when it's back")).toBeTruthy();
    await act(async () => {
      controller.sync.onSession(session);
      // The Mac's chat list comes first on a connection: what waited is checked against it.
      controller.sync.onPushed({ type: "chats", chats: [chat()] });
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => controller.sync.flush());
    expect(asked).toContainEqual(expect.objectContaining({ op: "send", slot: "a", text: "Carry on when you can" }));
    expect(screen.queryByText("Waiting for your Mac · sends when it's back")).toBeNull();
  });

  it("draws a chat that comes in pages once, when it is whole, keeping what it showed until then", async () => {
    const { controller } = await withSession(turn);
    const later: RemoteEvent[] = [{ kind: "user_text", text: "And the changelog.", at: 2_000_000, sent_by: "desktop" }];
    // A catch-up starts the chat over: the messages already there stay while its pages come.
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 30, page: 0, done: false, hidden: 0, events: turn.slice(0, 1) } }));
    expect(screen.getByText("Read 1 file · edited 1 · ran tests")).toBeTruthy();
    // Something sent from here meanwhile shows at once.
    await act(async () => void controller.sync.send("a", "Quick one."));
    expect(screen.getByText("Quick one.")).toBeTruthy();
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 31, page: 1, done: false, hidden: 0, events: turn.slice(1) } }));
    expect(screen.queryByText("And the changelog.")).toBeNull();
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 32, page: 2, done: true, hidden: 0, events: later } }));
    expect(screen.getByText("And the changelog.")).toBeTruthy();
    expect(screen.getByText("Read 1 file · edited 1 · ran tests")).toBeTruthy();
  });

  it("opens a long chat on the shape of a chat until all its pages have come", async () => {
    const { controller } = await withSession([]);
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 9, page: 0, done: false, hidden: 0, events: turn } }));
    expect(screen.queryByText("Read 1 file · edited 1 · ran tests")).toBeNull();
    expect(screen.getByLabelText("Loading this chat")).toBeTruthy();
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 10, page: 1, done: true, hidden: 0, events: [] } }));
    expect(screen.getByText("Read 1 file · edited 1 · ran tests")).toBeTruthy();
  });

  it("stops holding a chat back when its pages stop coming on a link that stays up, and holds it again with the next page", async () => {
    const { controller } = await withSession([]);
    jest.useFakeTimers();
    try {
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 9, page: 0, done: false, hidden: 0, events: turn } }));
      expect(screen.queryByText("Read 1 file · edited 1 · ran tests")).toBeNull();
      await act(async () => void jest.advanceTimersByTime(PAGES_STALL_MS + 100));
      expect(screen.getByText("Read 1 file · edited 1 · ran tests")).toBeTruthy();
      // A page that does come after that is held until the chat is whole, as before.
      const later: RemoteEvent[] = [{ kind: "user_text", text: "And the changelog.", at: 2_000_000, sent_by: "desktop" }];
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 10, page: 1, done: false, hidden: 0, events: later } }));
      expect(screen.queryByText("And the changelog.")).toBeNull();
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 11, page: 2, done: true, hidden: 0, events: [] } }));
      expect(screen.getByText("And the changelog.")).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("doesn't pull a reader who scrolls while a long chat's pages come back down with each page, and follows the end once it is whole", async () => {
    const { controller } = await withSession([]);
    const threshold = () => screen.getByTestId("chat-list").props.maintainVisibleContentPosition?.autoscrollToBottomThreshold;
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 9, page: 0, done: false, hidden: 0, events: turn } }));
    expect(threshold()).toBe(0.2);
    await act(async () => fireEvent(screen.getByTestId("chat-list"), "scrollBeginDrag", { nativeEvent: {} }));
    expect(threshold()).toBe(0);
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 12, page: 1, done: true, hidden: 0, events: [] } }));
    expect(threshold()).toBe(0.2);
  });

  it("says how much a catch-up covered, for a moment", async () => {
    // Set up with real timers (the screen settles on one), then take the clock over for the banner's four seconds.
    const { controller } = await withSession(turn);
    jest.useFakeTimers();
    try {
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 24, page: 0, done: true, hidden: 0, events: turn } }));
      expect(screen.getByText("Caught up on 15 events from while you were away")).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(4500));
      expect(screen.queryByText(/Caught up on/)).toBeNull();
      // What streams in after it doesn't bring it back.
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 25, event: { kind: "text_delta", block_id: "late", text: "more" } } }));
      expect(screen.queryByText(/Caught up on/)).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it("brings earlier turns when there are some", async () => {
    const { controller, lastOf } = await withSession(turn, {}, { earlier: { events: [{ kind: "user_text", text: "the very first thing", at: 1, sent_by: null }], hidden: 0 } });
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 9, page: 0, done: true, hidden: 3, events: turn } }));
    await fireEvent.press(screen.getByRole("button", { name: "Show earlier messages (3 turns)" }));
    await waitFor(() => expect(lastOf("earlier")).toEqual({ op: "earlier", slot: "a", hidden: 3 }));
    await waitFor(() => expect(screen.getByText("the very first thing")).toBeTruthy());
  });
});

describe("while more of a chat is coming", () => {
  /** A session whose answers to `pending` ops wait until released. */
  const slow = async (ops: string[], events: RemoteEvent[]) => {
    const { controller } = makeController();
    const releases: Record<string, (v: unknown) => void> = {};
    controller.sync.onSession({
      welcome: { type: "welcome", protocol: 1, app_version: "t", mac_name: "Mac", epoch: 1 },
      ask: (r: { op: string }) => (ops.includes(r.op) ? new Promise((res) => (releases[r.op] = res)) : Promise.resolve(null)),
    } as never);
    await renderWith(<ChatScreen {...handlers()} />, { chats: [chat()] }, controller);
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 9, page: 0, done: true, hidden: 3, events } }));
    return { controller, releases };
  };

  it("shows the shape of the earlier messages while they come, then they are there", async () => {
    const { releases } = await slow(["earlier"], turn);
    await fireEvent.press(screen.getByRole("button", { name: "Show earlier messages (3 turns)" }));
    expect(screen.getByLabelText("Loading earlier messages")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Show earlier messages/ })).toBeNull();
    await act(async () => releases.earlier({ events: [{ kind: "user_text", text: "the very first thing", at: 1, sent_by: "desktop" }], hidden: 0 }));
    await waitFor(() => expect(screen.getByText("the very first thing")).toBeTruthy());
    expect(screen.queryByLabelText("Loading earlier messages")).toBeNull();
  });

  it("goes back to the button when the earlier messages couldn't be loaded", async () => {
    const { controller } = await slow([], turn);
    controller.sync.onSession({ welcome: { type: "welcome", protocol: 1, app_version: "t", mac_name: "Mac", epoch: 1 }, ask: () => Promise.reject(new Error("The Mac is busy.")) } as never);
    await fireEvent.press(screen.getByRole("button", { name: "Show earlier messages (3 turns)" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Show earlier messages (3 turns)" })).toBeTruthy());
    expect(screen.getByText("The Mac is busy.")).toBeTruthy();
  });

  it("shows the shape of a diff while it comes, in the sheet", async () => {
    const { releases } = await slow(["diff"], turn);
    await waitFor(() => expect(screen.getByRole("button", { name: /Open what happened/ })).toBeTruthy(), { timeout: 3000 });
    await openEdit("Cargo.toml");
    await waitFor(() => expect(screen.getByLabelText("Loading the changes")).toBeTruthy(), { timeout: 3000 });
    await act(async () => releases.diff("--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n"));
    await waitFor(() => expect(screen.getByLabelText("Added, line 1: new")).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByLabelText("Loading the changes")).toBeNull();
  });
});

describe("a chat that has nothing to show yet", () => {
  const open = async (answers = {}) => {
    const { controller } = makeController();
    const session = attachSession(controller, answers);
    const view = await renderWith(<ChatScreen {...handlers()} />, { chats: [chat()] }, controller);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    return { ...view, ...session, controller };
  };

  it("shows the shape of a chat, breathing, until the Mac sends the chat: no spinner, no bare words", async () => {
    await open();
    expect(screen.getByLabelText("Loading this chat")).toBeTruthy();
    expect(screen.queryByText("Nothing in this chat yet.")).toBeNull();
    expect(screen.queryByText("Loading this chat…")).toBeNull();
  });

  it("says nothing is there only once the Mac has sent a chat with nothing in it", async () => {
    const { controller } = await open();
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 0, page: 0, done: true, hidden: 0, events: [] } }));
    expect(screen.getByText("Nothing in this chat yet.")).toBeTruthy();
    expect(screen.queryByLabelText("Loading this chat")).toBeNull();
  });

  it("says it is loading while the pages of a long chat are still coming", async () => {
    const { controller } = await open();
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 0, page: 0, done: false, hidden: 0, events: [] } }));
    expect(screen.getByLabelText("Loading this chat")).toBeTruthy();
  });

  it("says why it couldn't be loaded, and asks again when told to", async () => {
    const { asked } = await open({ subscribe: new Error("That chat isn't open on your Mac any more.") });
    await waitFor(() => expect(screen.getByText("Couldn't load this chat")).toBeTruthy());
    expect(screen.getByText("That chat isn't open on your Mac any more.")).toBeTruthy();
    expect(screen.queryByLabelText("Loading this chat")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(asked.filter((r) => r.op === "subscribe")).toHaveLength(2));
  });

  it("goes from the error to the chat when a retry works", async () => {
    const { controller } = await open({ subscribe: new Error("Slow Mac.") });
    await waitFor(() => expect(screen.getByText("Couldn't load this chat")).toBeTruthy());
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 2, page: 0, done: true, hidden: 0, events: [{ kind: "user_text", text: "Hello there", at: 1, sent_by: "desktop" }] } }));
    expect(screen.queryByText("Couldn't load this chat")).toBeNull();
    expect(screen.getByText("Hello there")).toBeTruthy();
  });

  it("keeps a chat it showed when asking again fails, but says it may be out of date, with Try again", async () => {
    const { controller } = await open();
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 2, page: 0, done: true, hidden: 0, events: [{ kind: "user_text", text: "Hello there", at: 1, sent_by: "desktop" }] } }));
    await act(async () => controller.sync.apply({ type: "load_failed", slot: "a", why: "Your Mac didn't answer in time." }));
    expect(screen.getByText("Hello there")).toBeTruthy();
    expect(screen.getByText("This may be out of date: Your Mac didn't answer in time.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    // Brought up to date, it says nothing more.
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 3, page: 0, done: true, hidden: 0, events: [{ kind: "user_text", text: "Hello there", at: 1, sent_by: "desktop" }] } }));
    expect(screen.queryByTestId("stale-chat")).toBeNull();
  });

  it("says it is waiting for the Mac, not that it failed, while the phone is not connected", async () => {
    const { controller } = makeController();
    await renderWith(<ChatScreen {...handlers()} />, { chats: [chat()], connection: { kind: "offline", reason: "No route to the Mac", retryInMs: 2000 } }, controller);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(screen.queryByText("Couldn't load this chat")).toBeNull();
    expect(screen.getByLabelText("Waiting for your Mac")).toBeTruthy();
  });

  it("tells an asleep chat's emptiness from a loading one, and points at waking it", async () => {
    const { controller } = makeController();
    attachSession(controller);
    await renderWith(<ChatScreen {...handlers()} />, { chats: [chat({ status: "asleep" })] }, controller);
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "reset", slot: "a", seq: 0, page: 0, done: true, hidden: 0, events: [] } }));
    expect(screen.getByText("Nothing to show yet. Wake this chat to pick up where it left off.")).toBeTruthy();
  });
});

describe("what waits on you, in a chat", () => {
  const asked: RemoteEvent = { kind: "permission_requested", request_id: "p1", tool_name: "Bash", input: { command: "git push", description: "Push the branch" } };

  const allow = (name = "Allow") => fireEvent.press(screen.getByRole("button", { name }));

  it("docks something to run where the message box was, as the Mac does, with Deny, Allow, Reply instead, and Details for the whole screen", async () => {
    const { h } = await withSession([...turn.slice(0, 2), asked]);
    // In the chat, only a line pointing down to it.
    expect(screen.getByTestId("approval-pointer")).toBeTruthy();
    expect(screen.getByText("Claude needs your OK below ↓")).toBeTruthy();
    // The message box gives its place to it: what runs, and the buttons.
    expect(screen.getByTestId("approval-dock")).toBeTruthy();
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.getByText("Push the branch")).toBeTruthy();
    expect(screen.getByText("$ git push")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deny" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reply instead" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Details" }));
    expect(h.onReview).toHaveBeenCalledWith("p1");
  });

  it("replies instead from the dock: a denial with your words for Claude, sent from Send", async () => {
    const { lastOf } = await withSession([...turn.slice(0, 2), asked]);
    await fireEvent.press(screen.getByRole("button", { name: "Reply instead" }));
    // Nothing to send until something is written.
    expect(screen.getByRole("button", { name: "Send" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(screen.getByLabelText("Your reply to Claude"), "Push to a draft branch first");
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Send" })));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ request_id: "p1", allow: false, message: "Push to a draft branch first" }));
    expect(screen.getByRole("button", { name: "Replied" })).toBeTruthy();
  });

  it("keeps an answered dock, its choice lit, for a beat before it eases away and the message box comes back", async () => {
    const { controller } = await withSession([...turn.slice(0, 2), asked]);
    await act(async () => allow());
    motion.instant = false;
    try {
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 50, event: { kind: "permission_resolved", request_id: "p1", allow: true, by: "phone-x" } } }));
      // Still there, saying what was chosen, with the other choice dimmed.
      expect(screen.getByTestId("approval-dock")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Allowed" }).props.accessibilityState).toMatchObject({ selected: true });
      expect(screen.queryByLabelText("Message")).toBeNull();
      // Then it goes, and the box is back.
      await waitFor(() => expect(screen.queryByTestId("approval-dock")).toBeNull(), { timeout: 3000 });
      expect(screen.getByLabelText("Message")).toBeTruthy();
    } finally {
      motion.instant = true;
    }
  });

  it("leaves a plan, an approval asked for by name, and a change too long to read there in the chat as a card", async () => {
    await withSession([{ kind: "permission_requested", request_id: "ap", tool_name: "mcp__lantern__request_approval", input: { action: "merge the PR", why: "It is green." } }]);
    expect(screen.queryByTestId("approval-dock")).toBeNull();
    expect(screen.getByLabelText("Message")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("allows it from the chat with Allow, which says Allowed until the Mac says so", async () => {
    const { lastOf, h } = await withSession([...turn.slice(0, 2), asked]);
    await act(async () => allow());
    await waitFor(() => expect(lastOf("answer")).toEqual({ op: "answer", slot: "a", request_id: "p1", allow: true, message: null, answers: null }));
    expect(screen.getByRole("button", { name: "Allowed" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    // It does not leave the chat.
    expect(h.onReview).not.toHaveBeenCalled();
  });

  it("allows once, however often it is pressed", async () => {
    const { asked: sent } = await withSession([...turn.slice(0, 2), asked]);
    const button = screen.getByRole("button", { name: "Allow" });
    await fireEvent.press(button);
    await fireEvent.press(button);
    await waitFor(() => expect(sent.filter((r) => r.op === "answer")).toHaveLength(1));
  });

  it("denies it from the chat with Deny", async () => {
    const { lastOf } = await withSession([...turn.slice(0, 2), asked]);
    await act(async () => allow("Deny"));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ request_id: "p1", allow: false }));
    expect(screen.getByRole("button", { name: "Denied" })).toBeTruthy();
  });

  it("says why when it couldn't be answered, and gives Allow back to try again", async () => {
    const { lastOf } = await withSession([...turn.slice(0, 2), asked], {}, { answer: new Error("That was answered already, or Claude stopped asking.") });
    await act(async () => allow());
    await waitFor(() => expect(screen.getByText("That was answered already, or Claude stopped asking.")).toBeTruthy());
    await waitFor(() => expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Allowed" })).toBeNull();
    expect(lastOf("answer")).toMatchObject({ allow: true });
  });

  it("says it approves, for an approval", async () => {
    await withSession([{ kind: "permission_requested", request_id: "ap", tool_name: "mcp__lantern__request_approval", input: { action: "merge the PR", why: "It is green." } }]);
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("shows an approval that comes while the chat is open, after one an earlier run of the Mac asked and was answered", async () => {
    const earlier: RemoteEvent[] = [
      { kind: "permission_requested", request_id: "perm-1", tool_name: "Approval", input: { action: "Push the branch" } },
      { kind: "permission_resolved", request_id: "perm-1", allow: true, by: "desktop" },
    ];
    const { controller } = await withSession([...turn.slice(0, 2), ...earlier], {}, {}, { status: "working" });
    const approval: RemoteEvent = { kind: "permission_requested", request_id: "perm-5f2a9c01b3e4-1", tool_name: "Approval", input: { action: "Push tag v1" } };
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 999, event: approval } }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(screen.getByText("Approve Push tag v1?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("minimizes a question to one line from its grabber, and brings it back with what was picked kept", async () => {
    const q = { kind: "permission_requested" as const, request_id: "q3", tool_name: "AskUserQuestion", input: { questions: [
      { question: "Which channel?", header: "Channel", options: [{ label: "Stable", description: "" }, { label: "Beta", description: "" }], multiSelect: true },
      { question: "Which day?", header: "Day", options: [{ label: "Today", description: "" }, { label: "Monday", description: "" }], multiSelect: false },
    ] } };
    await withSession([q]);
    await fireEvent.press(screen.getByRole("checkbox", { name: "Beta" }));
    await fireEvent.press(screen.getByRole("button", { name: "Minimize the question" }));
    // One line: what is asked, and a tap to answer; the options are out of sight.
    const bar = screen.getByRole("button", { name: "Claude is asking 2 questions: Channel" });
    expect(screen.queryByRole("checkbox", { name: "Beta" })).toBeNull();
    await fireEvent.press(bar);
    expect(screen.getByRole("checkbox", { name: "Beta" }).props.accessibilityState).toMatchObject({ checked: true });
  });

  it("scrolls a long question with its answers where the message box was, set smaller, so it can't run off the top of the screen", async () => {
    const long = "The chat settings sheet on the phone stacks up to four segmented controls. I drew three ways to calm it on the canvas. In all three, Effort and Workflow become menu rows like Model. Which sheet do you want?";
    const q = { kind: "permission_requested" as const, request_id: "q2", tool_name: "AskUserQuestion", input: { questions: [{ question: long, header: "", options: [{ label: "A", description: "" }, { label: "B", description: "" }], multiSelect: false }] } };
    await withSession([q]);
    const title = screen.getByRole("header", { name: long });
    // Inside the scrolling part of the panel, with the answers.
    let up = title.parent;
    while (up && up.type !== "RCTScrollView") up = up.parent;
    expect(up).toBeTruthy();
    expect(within(up!).getByRole("radio", { name: "A" })).toBeTruthy();
    expect(StyleSheet.flatten(title.props.style).fontSize).toBe(20);
  });

  it("asks a question where the message box was, as the Claude app does, and gives the box back once it is answered", async () => {
    const q = { kind: "permission_requested" as const, request_id: "q1", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which channel?", header: "", options: [{ label: "Stable", description: "" }, { label: "Beta", description: "" }], multiSelect: false }] } };
    const { controller, lastOf } = await withSession([q]);
    // In the chat, only a line pointing down to it: no Allow, no Review.
    expect(screen.getByTestId("question-pointer")).toBeTruthy();
    expect(screen.getByText(/Claude is asking a question below/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
    // The message box gives its place to the question.
    expect(screen.getByTestId("question-dock")).toBeTruthy();
    expect(screen.queryByLabelText("Message")).toBeNull();
    await fireEvent.press(screen.getByRole("radio", { name: /Beta/ }));
    // What was picked shows in a recap first; it goes from Send.
    await waitFor(() => expect(screen.getByLabelText("Check your answer")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ request_id: "q1", allow: true, answers: { "Which channel?": "Beta" } }));
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 50, event: { kind: "permission_resolved", request_id: "q1", allow: true, by: "phone-x" } } }));
    await waitFor(() => expect(screen.queryByTestId("question-dock")).toBeNull());
  });

  it("says who answered it afterwards, on a small card: the Mac, this phone, or another", async () => {
    for (const [by, words] of [["desktop", "Allowed on your Mac"], ["phone-other", "Allowed on another phone"]] as const) {
      const { unmount } = await withSession([...turn.slice(0, 2), asked, { kind: "permission_resolved", request_id: "p1", allow: true, by }]);
      expect(screen.getByText("Push the branch")).toBeTruthy();
      expect(screen.getByText(words)).toBeTruthy();
      // Decided: nothing left to allow or expand.
      expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Expand" })).toBeNull();
      await unmount();
    }
  });

  // A card that stays in the chat (an approval asked for by name), which closes in once it is decided.
  const named: RemoteEvent = { kind: "permission_requested", request_id: "p1", tool_name: "Approval", input: { action: "Push the branch" } };

  it("closes the open card in to the small one once it is decided, keeping the open card while it does", async () => {
    const { controller } = await withSession([named]);
    const withLayout = (text: string, height: number) => {
      let n = screen.getByText(text).parent;
      while (n && !n.props.onLayout) n = n.parent;
      return fireEvent(n!, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
    };
    // Laid out as it was open: its height is what the card closes in from.
    await withLayout("Approve Push the branch?", 170);
    motion.instant = false;
    try {
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 50, event: { kind: "permission_resolved", request_id: "p1", allow: true, by: "desktop" } } }));
      // Mid-way: the open card is still there, and the small one is arriving beside it.
      expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
      expect(screen.getByText("Allowed on your Mac")).toBeTruthy();
      await withLayout("Allowed on your Mac", 52);
      // And then only the small card is left.
      await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull(), { timeout: 3000 });
      expect(screen.getByText("Allowed on your Mac")).toBeTruthy();
    } finally {
      motion.instant = true;
    }
  });

  it("settles even if the small card is never laid out", async () => {
    const { controller } = await withSession([named]);
    let n = screen.getByText("Approve Push the branch?").parent;
    while (n && !n.props.onLayout) n = n.parent;
    await fireEvent(n!, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 170 } } });
    motion.instant = false;
    try {
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 50, event: { kind: "permission_withdrawn", request_id: "p1" } } }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull(), { timeout: 3000 });
      expect(screen.getByText("No longer pending")).toBeTruthy();
    } finally {
      motion.instant = true;
    }
  });

  it("shows a denial as a small card too", async () => {
    await withSession([asked, { kind: "permission_resolved", request_id: "p1", allow: false, by: "desktop" }]);
    expect(screen.getByText("Push the branch")).toBeTruthy();
    expect(screen.getByText("Denied on your Mac")).toBeTruthy();
  });

  it("opens a decided card to what was asked: a command's fields, or the change", async () => {
    const ran = { kind: "prompt" as const, id: "p2", toolName: "Bash", input: { command: "git push origin feat/x", description: "Push the branch" }, state: "denied" as const, by: "desktop" };
    await render(<PromptRow item={ran} me="phone-x" onReview={() => {}} />);
    expect(screen.queryByText("git push origin feat/x")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Push the branch, Denied on your Mac" }));
    expect(screen.getByText("git push origin feat/x")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Push the branch, Denied on your Mac" }));
    expect(screen.queryByText("git push origin feat/x")).toBeNull();
    await screen.unmount();

    const edit = { kind: "prompt" as const, id: "p3", toolName: "Edit", input: { file_path: "/p/a.ts", old_string: "let a = 1;", new_string: "let a = 2;" }, state: "allowed" as const, by: "phone-x" };
    await render(<PromptRow item={edit} me="phone-x" onReview={() => {}} />);
    await fireEvent.press(screen.getByRole("button", { name: /Change a\.ts/ }));
    expect(screen.getByText(/let a = 2;/)).toBeTruthy();
  });

  it("shows what this phone answered a question with, as the answer, not as JSON or only 'answered'", async () => {
    const item = { kind: "prompt" as const, id: "q1", toolName: "AskUserQuestion", input: { questions: [{ question: "Which channel?", header: "", options: [{ label: "Stable", description: "" }], multiSelect: false }] }, state: "allowed" as const, by: "phone-x", answer: "Stable" };
    await render(<PromptRow item={item} me="phone-x" onReview={() => {}} />);
    expect(screen.getByText("Which channel")).toBeTruthy();
    expect(screen.getByText("Stable")).toBeTruthy();
    expect(screen.queryByText(/Answered/)).toBeNull();
    expect(screen.queryByText(/[{}"]/)).toBeNull();
  });

  it("keeps a long answer inside the chat: the chip can't be wider than the screen, and its words wrap beside the check", async () => {
    const long = "Use the staged rollout with a ten percent first wave, watch the crash rate for a day, then widen it to everyone if it holds, and keep the old build on hand";
    const item = { kind: "prompt" as const, id: "q1", toolName: "AskUserQuestion", input: { questions: [{ question: "How should we roll it out?", header: "", options: [{ label: long, description: "" }], multiSelect: false }] }, state: "allowed" as const, by: "phone-x", answer: long };
    await render(<PromptRow item={item} me="phone-x" onReview={() => {}} />);
    const chip = screen.getByTestId("answer-chip");
    expect(StyleSheet.flatten(chip.props.style).maxWidth).toBe("100%");
    expect(StyleSheet.flatten(chip.parent!.props.style).maxWidth).toBe("100%");
    expect(StyleSheet.flatten(screen.getByText(long).props.style).flexShrink).toBe(1);
  });

  it("says Claude stopped asking when it withdraws", async () => {
    await withSession([asked, { kind: "permission_withdrawn", request_id: "p1" }]);
    expect(screen.getByText("Push the branch")).toBeTruthy();
    expect(screen.getByText("No longer pending")).toBeTruthy();
  });

  it("says what only the Mac can answer, instead of hiding it", async () => {
    await withSession([{ kind: "needs_desktop", what: "Builder wants to merge its branch." }]);
    expect(screen.getByText("Answer this on your Mac")).toBeTruthy();
    expect(screen.getByText("Builder wants to merge its branch.")).toBeTruthy();
  });
});

describe("Step by step's pages", () => {
  const page: RemoteEvent[] = [{ kind: "assistant_text", block_id: "pg", text: "# Step 2 of 4 — Bump the version\n\npackage.json and Cargo.toml go from 0.1.52 to 0.1.53." }];

  it("shows a page as a card, with the Mac's own buttons while it is the live one", async () => {
    const { lastOf } = await withSession(page);
    expect(screen.getByText("Step 2 of 4")).toBeTruthy();
    expect(screen.getByText("Bump the version")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Commit, next" }));
    await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", text: "Next. Commit this step first." }));
    // Answered: its buttons are gone.
    expect(screen.queryByRole("button", { name: "Commit, next" })).toBeNull();
  });

  it("sends Don't commit as the Mac does", async () => {
    const { lastOf } = await withSession(page);
    await fireEvent.press(screen.getByRole("button", { name: "Don't commit" }));
    await waitFor(() => expect(lastOf("send")).toMatchObject({ text: "Next. Don't commit this step." }));
  });

  it("takes the buttons off a page that has been answered, in the history", async () => {
    await withSession([...page, { kind: "user_text", text: "Next", at: 5, sent_by: "desktop" }, { kind: "assistant_text", block_id: "pg2", text: "# Step 3 of 4 — Open the PR" }]);
    expect(screen.getAllByRole("button", { name: "Commit, next" })).toHaveLength(1);
  });

  describe("the Done page", () => {
    const done: RemoteEvent[] = [{ kind: "assistant_text", block_id: "d", text: "# Done — built it" }];

    it("has no Next, but what to do next that the phone does itself: Start something new opens a new chat on the project, and sends nothing", async () => {
      const onStartNew = jest.fn();
      const { lastOf } = await withSession(done, { onStartNew });
      expect(screen.getByText("Done")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Start something new" }));
      expect(onStartNew).toHaveBeenCalledWith("lantern");
      expect(lastOf("send")).toBeUndefined();
      // Not answered: it can be pressed again.
      expect(screen.getByRole("button", { name: "Start something new" })).toBeTruthy();
    });

    it("opens everything the chat changed from Review the changes", async () => {
      const more: RemoteEvent[] = [...turn, { kind: "assistant_text", block_id: "d", text: "# Done — built it" }];
      const { lastOf } = await withSession(more);
      await fireEvent.press(screen.getAllByRole("button", { name: "Review the changes" })[0]);
      expect(screen.getByLabelText("This chat: 1 file, 1 added, 1 removed")).toBeTruthy();
      expect(lastOf("send")).toBeUndefined();
    });

    it("shows the Changes pane instead of a sheet where there is one", async () => {
      const onToggle = jest.fn();
      await withSession(done, { changesPane: { shown: false, onToggle } });
      await fireEvent.press(screen.getByRole("button", { name: "Review the changes" }));
      expect(onToggle).toHaveBeenCalledTimes(1);
    });

    it("is there in a Step by step chat on its own page, and stays when the post-hook has run after it", async () => {
      const onStartNew = jest.fn();
      await withSession([...done, { kind: "hook_turn", text: "Update the brain" }, { kind: "assistant_text", block_id: "h", text: "The brain is updated." }, { kind: "turn_done", is_error: false, result: "ok", duration_ms: 900, context_window: null }], { onStartNew }, {}, { workflow: "steps" });
      expect(screen.getByTestId("step-pager")).toBeTruthy();
      expect(screen.getByRole("header", { name: "Done, page 1 of 1" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Start something new" }));
      expect(onStartNew).toHaveBeenCalledWith("lantern");
    });

    it("waits while Claude is at work", async () => {
      await withSession(done, {}, {}, { workflow: "steps", status: "working" });
      expect(screen.queryByRole("button", { name: "Start something new" })).toBeNull();
    });
  });

  describe("in a Step by step chat, a page at a time", () => {
    const run: RemoteEvent[] = [
      { kind: "user_text", text: "Cut 0.1.53", at: 1, sent_by: "desktop" },
      { kind: "assistant_text", block_id: "p1", text: "# Step 1 of 2 — Bump the version\n\nTo 0.1.53." },
      { kind: "user_text", text: "Next. Commit this step first.", at: 2, sent_by: "desktop" },
      { kind: "assistant_text", block_id: "p2", text: "# Step 2 of 2 — Open the PR\n\nWith the changelog." },
    ];
    const steps = (events: RemoteEvent[] = run) => withSession(events, {}, {}, { workflow: "steps" });

    it("lays the pages side by side and opens on the newest, saying which it is", async () => {
      await steps();
      expect(screen.getByTestId("step-pager")).toBeTruthy();
      expect(screen.queryByTestId("chat-list")).toBeNull();
      expect(screen.getByRole("header", { name: "Step 2 of 2, page 3 of 3" })).toBeTruthy();
      // The newest page's buttons are there, on it.
      expect(screen.getByRole("button", { name: "Commit, next" })).toBeTruthy();
    });

    it("goes to the page before and after with its arrows", async () => {
      await steps();
      expect(screen.getByRole("button", { name: "Next page" }).props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByRole("button", { name: "Previous page" }));
      expect(screen.getByRole("header", { name: "Step 1 of 2, page 2 of 3" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Previous page" }));
      expect(screen.getByRole("header", { name: "Start, page 1 of 3" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Previous page" }).props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByRole("button", { name: "Next page" }));
      expect(screen.getByRole("header", { name: "Step 1 of 2, page 2 of 3" })).toBeTruthy();
    });

    it("follows a new page when on the newest, and says one came when reading an older one", async () => {
      const { controller } = await steps(run.slice(0, 2));
      expect(screen.getByRole("header", { name: "Step 1 of 2, page 2 of 2" })).toBeTruthy();
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 100, event: run[2] } }));
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 101, event: run[3] } }));
      await waitFor(() => expect(screen.getByRole("header", { name: "Step 2 of 2, page 3 of 3" })).toBeTruthy());
      await fireEvent.press(screen.getByRole("button", { name: "Previous page" }));
      await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "event", slot: "a", seq: 102, event: { kind: "assistant_text", block_id: "p3", text: "# Done — shipped" } } }));
      // Still on the page being read; the way to the new one says so.
      await waitFor(() => expect(screen.getByRole("button", { name: "New page" })).toBeTruthy());
      expect(screen.getByRole("header", { name: "Step 1 of 2, page 2 of 4" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "New page" }));
      expect(screen.getByRole("header", { name: "Done, page 4 of 4" })).toBeTruthy();
    });

    it("can be read as one list, and back as pages, from the chat's settings (no button for it beside the pages)", async () => {
      const { controller } = makeController();
      attachSession(controller, { controls: { allow_auto: false, presets: [] } }, ["controls", "workflow"]);
      const c = chat({ workflow: "steps", permissions: "ask" });
      await renderWith(<ChatScreen {...handlers()} />, { chats: [c], events: { a: run }, connection: connectedWithControls }, controller);
      await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
      expect(screen.queryByRole("button", { name: /Show as/ })).toBeNull();
      // The sheet stays up after a choice: it is opened once, and the choice is made in place.
      const show = async (label: string) => {
        if (!screen.queryByText("On this phone")) {
          await fireEvent.press(screen.getByRole("button", { name: "Chat settings" }));
          await waitFor(() => expect(screen.getByText("On this phone")).toBeTruthy());
        }
        // "Shown as" is a row whose menu has Pages and One list.
        await fireEvent.press(screen.getByRole("menuitem", { name: label }));
      };
      await show("One list");
      await waitFor(() => expect(screen.getByTestId("chat-list")).toBeTruthy());
      expect(screen.queryByTestId("step-pager")).toBeNull();
      await show("Pages");
      await waitFor(() => expect(screen.getByTestId("step-pager")).toBeTruthy());
    });

    it("shows a long page whole: it has the screen to itself", async () => {
      const long = `${"The tests cover the context menu fix and the release notes. ".repeat(8)}And the last line.`;
      await steps([{ kind: "assistant_text", block_id: "p1", text: `# Step 1 of 2 — Bump the version\n\n${long}` }]);
      expect(screen.getByText(/And the last line\./)).toBeTruthy();
      expect(screen.queryByText("Show the whole page")).toBeNull();
    });

    it("keeps the newest page's buttons floating while the step is talked about", async () => {
      const { lastOf } = await steps([
        ...run,
        { kind: "user_text", text: "Why the changelog?", at: 3, sent_by: "desktop" },
        { kind: "assistant_text", block_id: "r", text: "So the release notes have it." },
        { kind: "turn_done", is_error: false, result: "ok", duration_ms: 900, context_window: null },
      ]);
      expect(screen.getByRole("header", { name: "Step 2 of 2, page 3 of 3" })).toBeTruthy();
      // Once: floating, not in its heading card as well.
      expect(screen.getAllByRole("button", { name: "Commit, next" })).toHaveLength(1);
      await fireEvent.press(screen.getByRole("button", { name: "Commit, next" }));
      await waitFor(() => expect(lastOf("send")).toMatchObject({ text: "Next. Commit this step first." }));
      expect(screen.queryByRole("button", { name: "Commit, next" })).toBeNull();
    });

    it("floats the newest page's buttons above the message box, not on the page, and has none on an older page", async () => {
      await steps();
      expect(within(screen.getByTestId("step-page-2")).queryByRole("button", { name: "Commit, next" })).toBeNull();
      expect(within(screen.getByLabelText("This page's buttons")).getByRole("button", { name: "Commit, next" })).toBeTruthy();
      expect(within(screen.getByLabelText("This page's buttons")).getByRole("button", { name: "Don't commit" })).toBeTruthy();
      // Beside the buttons, touches reach the page under them.
      expect(screen.getByTestId("page-actions").props.pointerEvents).toBe("box-none");
      expect(StyleSheet.flatten(screen.getByTestId("page-actions").parent?.props.style)).toMatchObject({ pointerEvents: "box-none" });
      await fireEvent.press(screen.getByRole("button", { name: "Previous page" }));
      expect(screen.queryByRole("button", { name: "Commit, next" })).toBeNull();
    });

    it("opens again on the page it was left on, and says when a new one came meanwhile", async () => {
      const first = await steps(run.slice(0, 2));
      await fireEvent.press(screen.getByRole("button", { name: "Previous page" }));
      expect(screen.getByRole("header", { name: "Start, page 1 of 2" })).toBeTruthy();
      await first.unmount();
      const again = await steps(run.slice(0, 2));
      expect(screen.getByRole("header", { name: "Start, page 1 of 2" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "New page" })).toBeNull();
      // Back on the newest, then away while Claude writes the next page.
      await fireEvent.press(screen.getByRole("button", { name: "Next page" }));
      await again.unmount();
      await steps();
      expect(screen.getByRole("header", { name: "Step 1 of 2, page 2 of 3" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "New page" })).toBeTruthy();
    });

    it("has no buttons while Claude is at work on the page", async () => {
      await withSession(run, {}, {}, { workflow: "steps", status: "working" });
      expect(screen.queryByRole("button", { name: "Commit, next" })).toBeNull();
    });

    it("links the files a step changed: named in its words, and listed under it", async () => {
      const built: RemoteEvent[] = [
        { kind: "user_text", text: "Next. Commit this step first.", at: 2, sent_by: "desktop" },
        { kind: "tool_started", tool_use_id: "e1", name: "Edit", summary: "TimeoutScheduler.swift" },
        { kind: "file_edited", tool_use_id: "e1", path: "/p/App/Sources/TimeoutScheduler.swift", created: false, added: 9, removed: 2 },
        { kind: "tool_finished", tool_use_id: "e1", is_error: false },
        { kind: "assistant_text", block_id: "s5", text: "# Step 5 of 14 — Move the timeout scheduler\n\nIt now lives in `Sources/TimeoutScheduler.swift`." },
        { kind: "turn_done", is_error: false, result: "ok", duration_ms: 900, context_window: null },
      ];
      const { lastOf } = await withSession(built, {}, { diff: "--- a\n+++ b\n+moved" }, { workflow: "steps" });
      await fireEvent.press(screen.getByText("Sources/TimeoutScheduler.swift"));
      await waitFor(() => expect(lastOf("diff")).toEqual({ op: "diff", slot: "a", path: "/p/App/Sources/TimeoutScheduler.swift" }));
      await fireEvent.press(screen.getByRole("button", { name: "Close" }));
      expect(screen.getByText("Changed in this step")).toBeTruthy();
      await fireEvent.press(screen.getByRole("link", { name: "TimeoutScheduler.swift" }));
      await waitFor(() => expect(screen.getByLabelText("Added: moved")).toBeTruthy());
    });

    it("moves a page up with the keyboard as the chat's list does, so the messages after the summary stay above the bar", async () => {
      await steps();
      const page = screen.getByTestId("step-page-2");
      expect(page.props.keyboardLiftBehavior).toBe("always");
      expect(page.props.offset).toBe(barRoom(0) - KEYBOARD_GAP);
    });

    it("is a plain chat in any other workflow", async () => {
      await withSession(run);
      expect(screen.getByTestId("chat-list")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Previous page" })).toBeNull();
    });
  });
});

describe("a Review, a file page at a time", () => {
  const filePage = (n: number, path: string) =>
    `# File ${n} of 2 — ${path} (+12 −3)\n\n### What changed\nThe token is checked before it is used.\n\n### Findings\n⚠ line 42 (blocker): The token is never refreshed.\n⚠ line 50 (nit): A typo in the message.\n\n### Notes\nChecked the tests too.`;
  const review = async (events: RemoteEvent[], features: string[] = ["reviewdiff"], answers = {}) => {
    const { controller } = makeController();
    const session = attachSession(controller, answers, features);
    await renderWith(<ChatScreen {...handlers()} />, { chats: [chat({ workflow: "steps" })], events: { a: events }, connection: connectedWith(features) }, controller);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    return session;
  };
  const one: RemoteEvent[] = [{ kind: "assistant_text", block_id: "f1", text: filePage(1, "src/lib/auth.ts") }];

  it("lays a file page out with its file, what changed, its findings and notes", async () => {
    await review(one);
    expect(screen.getByRole("link", { name: "src/lib/auth.ts" })).toBeTruthy();
    expect(screen.getByText("The token is checked before it is used.")).toBeTruthy();
    expect(screen.getByText("Blocker")).toBeTruthy();
    expect(screen.getByText("Nit")).toBeTruthy();
    expect(screen.getByText("Checked the tests too.")).toBeTruthy();
  });

  it("sends your verdicts with Next, as the Mac does", async () => {
    const { lastOf } = await review(one);
    await fireEvent.press(within(screen.getByTestId("finding-0")).getByRole("button", { name: "Agree" }));
    await fireEvent.press(within(screen.getByTestId("finding-1")).getByRole("button", { name: "Reject" }));
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(lastOf("send")).toMatchObject({ text: "Next. Agreed: line 42. Rejected: line 50." }));
    // Sent: the verdicts can't be changed any more.
    expect(screen.queryByRole("button", { name: "Agree" })).toBeNull();
  });

  it("sends a plain Next with no verdict, and a verdict pressed twice is taken back", async () => {
    const { lastOf } = await review(one);
    const agree = () => within(screen.getByTestId("finding-0")).getByRole("button", { name: "Agree" });
    await fireEvent.press(agree());
    await fireEvent.press(agree());
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(lastOf("send")).toMatchObject({ text: "Next" }));
  });

  it("opens the change in the file from its name and from a finding's line, read from what is reviewed", async () => {
    const { lastOf } = await review(one, ["reviewdiff"], { review_diff: "--- a\n+++ b\n-old\n+new" });
    await fireEvent.press(screen.getByRole("link", { name: "src/lib/auth.ts" }));
    await waitFor(() => expect(lastOf("review_diff")).toEqual({ op: "review_diff", slot: "a", path: "src/lib/auth.ts" }));
    await waitFor(() => expect(screen.getByLabelText("Added: new")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    await fireEvent.press(screen.getByRole("link", { name: "line 42" }));
    await waitFor(() => expect(screen.getByLabelText("Added: new")).toBeTruthy());
  });

  it("opens a path named in a page's words, or in what Claude says between pages, as the review reads it; a turn's edited file stays the chat's own change", async () => {
    const named: RemoteEvent[] = [
      { kind: "assistant_text", block_id: "f1", text: filePage(1, "src/lib/auth.ts").replace("The token is checked before it is used.", "The token is checked before it is used.\n- `src/lib/session.ts:12`: where it is read.") },
      { kind: "user_text", text: "why?", at: 2, sent_by: "desktop" },
      { kind: "tool_started", tool_use_id: "e1", name: "Edit", summary: "auth.ts" },
      { kind: "file_edited", tool_use_id: "e1", path: "/p/src/lib/auth.ts", created: false, added: 1, removed: 0 },
      { kind: "tool_finished", tool_use_id: "e1", is_error: false },
      { kind: "assistant_text", block_id: "a1", text: "Because `/wt/stack/src/lib/token.ts:7` is on the branch below." },
      { kind: "turn_done", is_error: false, result: "ok", duration_ms: 900, context_window: null },
    ];
    const { lastOf } = await review(named, ["reviewdiff"], { review_diff: "--- a\n+++ b\n-old\n+new", diff: "--- a\n+++ b\n+mine" });
    await fireEvent.press(screen.getByRole("button", { name: "Previous page" }));
    await fireEvent.press(screen.getByText("src/lib/session.ts:12"));
    await waitFor(() => expect(lastOf("review_diff")).toEqual({ op: "review_diff", slot: "a", path: "src/lib/session.ts" }));
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    await fireEvent.press(screen.getByRole("button", { name: "Next page" }));
    await fireEvent.press(screen.getByText("/wt/stack/src/lib/token.ts:7"));
    await waitFor(() => expect(lastOf("review_diff")).toEqual({ op: "review_diff", slot: "a", path: "/wt/stack/src/lib/token.ts" }));
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    await openEdit("auth.ts");
    await waitFor(() => expect(lastOf("diff")).toEqual({ op: "diff", slot: "a", path: "/p/src/lib/auth.ts" }));
  });

  it("opens a file the chat edited as its own change, named in a page's words or listed under it, even where the Mac reads reviews", async () => {
    const built: RemoteEvent[] = [
      { kind: "user_text", text: "Commit it.", at: 2, sent_by: "desktop" },
      { kind: "tool_started", tool_use_id: "e1", name: "Edit", summary: "TimeoutScheduler.swift" },
      { kind: "file_edited", tool_use_id: "e1", path: "/p/App/Sources/TimeoutScheduler.swift", created: false, added: 9, removed: 2 },
      { kind: "tool_finished", tool_use_id: "e1", is_error: false },
      { kind: "assistant_text", block_id: "s5", text: "# Step 5 of 14 — Move the timeout scheduler\n\nIt now lives in `Sources/TimeoutScheduler.swift`." },
      { kind: "turn_done", is_error: false, result: "ok", duration_ms: 900, context_window: null },
    ];
    const { lastOf, asked } = await review(built, ["reviewdiff"], { diff: "--- a\n+++ b\n+moved", review_diff: "--- a\n+++ b\n+range" });
    await fireEvent.press(screen.getByText("Sources/TimeoutScheduler.swift"));
    await waitFor(() => expect(lastOf("diff")).toEqual({ op: "diff", slot: "a", path: "/p/App/Sources/TimeoutScheduler.swift" }));
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    await fireEvent.press(screen.getByRole("link", { name: "TimeoutScheduler.swift" }));
    await waitFor(() => expect(screen.getByLabelText("Added: moved")).toBeTruthy());
    expect(asked.some((r) => r.op === "review_diff")).toBe(false);
  });

  it("asks an older Mac for the chat's own change instead, which it knows", async () => {
    const { lastOf, asked } = await review(one, [], { diff: "--- a\n+++ b\n+mine" });
    await fireEvent.press(screen.getByRole("link", { name: "src/lib/auth.ts" }));
    await waitFor(() => expect(lastOf("diff")).toEqual({ op: "diff", slot: "a", path: "src/lib/auth.ts" }));
    expect(asked.some((r) => r.op === "review_diff")).toBe(false);
  });

  it("shows an answered page's verdicts, read back from the Next that carried them", async () => {
    await review([...one, { kind: "user_text", text: "Next. Agreed: line 42.", at: 2, sent_by: "desktop" }, { kind: "assistant_text", block_id: "f2", text: filePage(2, "src/lib/api.ts") }]);
    await fireEvent.press(screen.getByRole("button", { name: "Previous page" }));
    expect(within(screen.getByTestId("step-page-0")).getByText("Agreed")).toBeTruthy();
    expect(within(screen.getByTestId("step-page-0")).queryByRole("button", { name: "Agree" })).toBeNull();
  });

  describe("what the Mac's review desk added", () => {
    const frame: RemoteEvent = {
      kind: "assistant_text",
      block_id: "fr",
      text: '# Frame — Retry the client\n\nRetries with backoff.\n\n### Units\n1. `src/lib/auth.ts` (+12 −3) — the token\n2. src/lib/api.ts (+4 −0) — the call\n\n### Risks\n- **Stale token**: it may be reused (units 1, 2)\n\nSay "Next" to start.',
    };
    const diff = "--- a/src/lib/auth.ts\n+++ b/src/lib/auth.ts\n@@ -40,4 +40,4 @@\n context one\n context two\n-const old = refresh();\n+const fresh = refresh(token);\n context three\n";
    const unit = (name: RegExp | string) => screen.getByRole("button", { name });

    it("draws the Frame as its totals, risks and route, and a unit opens its page once it is written", async () => {
      await review([frame, ...one]);
      await fireEvent.press(screen.getByRole("button", { name: "Previous page" }));
      expect(screen.getByLabelText("This review: 2 units, 16 lines added, 3 removed, 1 risk")).toBeTruthy();
      expect(within(screen.getByTestId("review-risk-0")).getByText("Stale token")).toBeTruthy();
      // Unit 2 has no page yet: it is there, and says so, but doesn't open.
      expect(screen.getAllByLabelText("2. api.ts: the call, not reached yet").length).toBeGreaterThan(0);
      expect(screen.queryByRole("link", { name: "2. api.ts: the call" })).toBeNull();
      await fireEvent.press(screen.getByRole("link", { name: "1. auth.ts: the token" }));
      await waitFor(() => expect(unit(/^Unit 1, src\/lib\/auth\.ts.*the page on screen/).props.accessibilityState).toMatchObject({ selected: true }));
    });

    it("walks a Review along its route: the Frame, every planned unit, the Summary", async () => {
      await review([frame, ...one]);
      expect(screen.getByLabelText("Review route")).toBeTruthy();
      expect(unit(/^Unit 1, src\/lib\/auth\.ts, 2 findings, 2 without a verdict, the page on screen/).props.accessibilityState).toMatchObject({ selected: true });
      expect(unit(/^Unit 2, src\/lib\/api\.ts, not reached yet/).props.accessibilityState).toMatchObject({ disabled: true });
      expect(unit(/^The Summary.*not reached yet/).props.accessibilityState).toMatchObject({ disabled: true });
      await fireEvent.press(unit(/^The Frame/));
      await waitFor(() => expect(unit(/^The Frame.*the page on screen/).props.accessibilityState).toMatchObject({ selected: true }));
    });

    it("counts the verdicts given on a unit as they are given, and once they are sent", async () => {
      await review(one);
      expect(unit(/^Unit 1, src\/lib\/auth\.ts, 2 findings, 2 without a verdict/)).toBeTruthy();
      await fireEvent.press(within(screen.getByTestId("finding-0")).getByRole("button", { name: "Agree" }));
      await waitFor(() => expect(unit(/^Unit 1, src\/lib\/auth\.ts, 2 findings, 1 without a verdict/)).toBeTruthy());
      await fireEvent.press(within(screen.getByTestId("finding-1")).getByRole("button", { name: "Reject" }));
      await waitFor(() => expect(unit(/^Unit 1, src\/lib\/auth\.ts, 2 findings, the page on screen/)).toBeTruthy());
    });

    it("reads the verdicts a Next carried, for the unit it left", async () => {
      await review([...one, { kind: "user_text", text: "Next. Agreed: line 42.", at: 2, sent_by: "desktop" }, { kind: "assistant_text", block_id: "f2", text: filePage(2, "src/lib/api.ts") }]);
      expect(unit(/^Unit 1, src\/lib\/auth\.ts, 2 findings, 1 without a verdict/)).toBeTruthy();
    });

    it("reads another flavour's Frame as written, even with a Risks section: no cards, no route", async () => {
      await review([{ kind: "assistant_text", block_id: "d1", text: "# Frame — A new cache\n\nWhat is in scope.\n\n### Risks\n- **Coupling**: the layers lean on each other" }]);
      expect(screen.queryByLabelText("Review route")).toBeNull();
      expect(screen.queryByTestId("review-risk-0")).toBeNull();
      expect(screen.getByText("What is in scope.")).toBeTruthy();
    });

    it("has no route in a Step by step chat that isn't a Review", async () => {
      await review([{ kind: "assistant_text", block_id: "s1", text: "# Step 1 of 2 — Bump the version\n\nDone." }]);
      expect(screen.queryByLabelText("Review route")).toBeNull();
    });

    it("shows the diff of the page's file, shut until opened, read from what is reviewed", async () => {
      const { lastOf, asked } = await review(one, ["reviewdiff"], { review_diff: diff });
      expect(asked.some((r) => r.op === "review_diff")).toBe(false);
      await fireEvent.press(screen.getByRole("button", { name: "Show the diff" }));
      await waitFor(() => expect(lastOf("review_diff")).toEqual({ op: "review_diff", slot: "a", path: "src/lib/auth.ts" }));
      await waitFor(() => expect(screen.getByLabelText("Added, line 42: const fresh = refresh(token);")).toBeTruthy());
      expect(screen.getByRole("button", { name: "Hide the diff" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Hide the diff" }));
      expect(screen.queryByLabelText("Added, line 42: const fresh = refresh(token);")).toBeNull();
    });

    it("shows the lines a finding names, marked, and says when the diff doesn't have them", async () => {
      const { lastOf } = await review(one, ["reviewdiff"], { review_diff: diff });
      await fireEvent.press(within(screen.getByTestId("finding-0")).getByRole("button", { name: "Show the code, line 42" }));
      await waitFor(() => expect(lastOf("review_diff")).toEqual({ op: "review_diff", slot: "a", path: "src/lib/auth.ts" }));
      await waitFor(() => expect(within(screen.getByTestId("finding-0")).getByLabelText("Named by the finding. Added, line 42: const fresh = refresh(token);")).toBeTruthy());
      // The lines around it are shown, not marked.
      expect(within(screen.getByTestId("finding-0")).getByLabelText("Unchanged, line 41: context two")).toBeTruthy();
      // Line 50 is further from the change than the diff reaches.
      await fireEvent.press(within(screen.getByTestId("finding-1")).getByRole("button", { name: "Show the code, line 50" }));
      await waitFor(() => expect(within(screen.getByTestId("finding-1")).getByText("Line 50 isn't near a change in this diff.")).toBeTruthy());
    });

    it("opens the whole change from a card", async () => {
      await review(one, ["reviewdiff"], { review_diff: diff });
      await fireEvent.press(screen.getByRole("button", { name: "Show the diff" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Open the whole change" })).toBeTruthy());
      await fireEvent.press(screen.getByRole("button", { name: "Open the whole change" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Close" })).toBeTruthy());
    });

    it("says why when the diff can't be read", async () => {
      const { controller } = makeController();
      attachSession(controller, {}, ["reviewdiff"]);
      await renderWith(<ChatScreen {...handlers()} />, { chats: [chat({ workflow: "steps" })], events: { a: one }, connection: connectedWith(["reviewdiff"]) }, controller);
      await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
      await fireEvent.press(screen.getByRole("button", { name: "Show the diff" }));
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    });

    it("offers no diff or code card to a Mac that can't read a reviewed file's diff", async () => {
      await review(one, [], { diff });
      expect(screen.queryByRole("button", { name: "Show the diff" })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Show the code/ })).toBeNull();
    });

    describe("a page for a group of files", () => {
      const group: RemoteEvent[] = [{ kind: "assistant_text", block_id: "g1", text: "# File 1 of 1 — #548 Retry the client (+16 −3)\n\nFiles: `src/lib/auth.ts`, src/lib/api.ts\n\n### What changed\nBoth sides.\n\n### Findings\n⚠ src/lib/api.ts:5 (nit): Odd name.\n\n### Notes\nFine." }];

      it("has the group's title, not as a file, and each file as a link to its change", async () => {
        const { lastOf } = await review(group, ["reviewdiff"], { review_diff: diff });
        expect(screen.getByText("#548 Retry the client")).toBeTruthy();
        expect(screen.queryByRole("link", { name: /#548/ })).toBeNull();
        expect(screen.getByRole("link", { name: "src/lib/auth.ts" })).toBeTruthy();
        await fireEvent.press(screen.getByRole("link", { name: "src/lib/api.ts" }));
        await waitFor(() => expect(lastOf("review_diff")).toEqual({ op: "review_diff", slot: "a", path: "src/lib/api.ts" }));
      });

      it("has a diff for each file and the code of a finding from its own file", async () => {
        const { lastOf } = await review(group, ["reviewdiff"], { review_diff: diff });
        expect(screen.getAllByRole("button", { name: "Show the diff" })).toHaveLength(2);
        await fireEvent.press(within(screen.getByTestId("finding-0")).getByRole("button", { name: "Show the code, line 5" }));
        await waitFor(() => expect(lastOf("review_diff")).toEqual({ op: "review_diff", slot: "a", path: "src/lib/api.ts" }));
      });
    });
  });
});

describe("what a turn changed", () => {
  it("opens the diff of an edited file from its row in the Activity sheet, with added and removed lines told apart", async () => {
    const { lastOf } = await withSession(turn, {}, { diff: "--- /p/Cargo.toml\n+++ /p/Cargo.toml\n@@ -3 +3 @@\n-version = \"0.1.52\"\n+version = \"0.1.53\"\n" });
    await openEdit("Cargo.toml");
    await waitFor(() => expect(screen.getByLabelText("Added, line 3: version = \"0.1.53\"")).toBeTruthy());
    expect(lastOf("diff")).toEqual({ op: "diff", slot: "a", path: "/p/Cargo.toml" });
    expect(screen.getByText("What changed")).toBeTruthy();
    // The diff is a page of the Activity sheet: its pill goes back to the list.
    await fireEvent.press(screen.getByRole("button", { name: "Activity" }));
    await waitFor(() => expect(screen.queryByText("What changed")).toBeNull());
    expect(screen.getByText("Edited Cargo.toml")).toBeTruthy();
  });

  it("lists every file the chat changed from the title bar, each opening its diff", async () => {
    const more: RemoteEvent[] = [...turn, { kind: "tool_started", tool_use_id: "t9", name: "Write", summary: "notes.md" }, { kind: "file_edited", tool_use_id: "t9", path: "/p/docs/notes.md", created: true, added: 4, removed: 0 }];
    const { lastOf } = await withSession(more, {}, { diff: "--- /p/Cargo.toml\n+++ /p/Cargo.toml\n@@ -3 +3 @@\n-version = \"0.1.52\"\n+version = \"0.1.53\"\n" });
    await fireEvent.press(screen.getByRole("button", { name: "Changes" }));
    // As the board draws it: what it shows, counted, then the files, newest first, each opening its diff on a page of its own.
    expect(screen.getByLabelText("This chat: 2 files, 5 added, 1 removed")).toBeTruthy();
    // With nothing else to show, no segments.
    expect(screen.queryAllByRole("tab").filter((t) => t.props.accessibilityLabel === "Changes")).toEqual([]);
    const rows = screen.getAllByRole("button").map((b) => b.props.accessibilityLabel as string).filter((l) => /added/.test(l));
    expect(rows).toEqual(["notes.md, new, 4 added, 0 removed", "Cargo.toml, 1 added, 1 removed"]);
    await fireEvent.press(screen.getByRole("button", { name: "Cargo.toml, 1 added, 1 removed" }));
    await waitFor(() => expect(lastOf("diff")).toEqual({ op: "diff", slot: "a", path: "/p/Cargo.toml" }));
    await waitFor(() => expect(screen.getByLabelText("Added, line 3: version = \"0.1.53\"")).toBeTruthy());
    expect(screen.getByText("· 2 of 2")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Previous file" }));
    await waitFor(() => expect(lastOf("diff")).toEqual({ op: "diff", slot: "a", path: "/p/docs/notes.md" }));
    await fireEvent.press(screen.getByRole("button", { name: "Back to Changes" }));
    expect(screen.getByLabelText("This chat: 2 files, 5 added, 1 removed")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByLabelText("This chat: 2 files, 5 added, 1 removed")).toBeNull());
  });

  it("offers the folder's artifacts from the sheet's menu only on a Mac that lists them, and the chat opens on them again, another chat on its changes", async () => {
    forgetPanels();
    const { controller } = makeController();
    const features = ["artifacts"];
    const { lastOf } = attachSession(controller, { artifacts: [{ name: "map.md", kind: "markdown", modified: 5, size: 9 }], artifact_read: "# The map" }, features);
    const state = { chats: [chat(), chat({ slot: "b" })], events: { a: turn, b: turn }, connection: connectedWith(features) };
    const first = await renderWith(<ChatScreen {...handlers()} />, state, controller);
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    await fireEvent.press(screen.getByRole("button", { name: "Changes" }));
    expect(screen.getAllByRole("tab").filter((t) => ["Changes", "Artifacts"].includes(t.props.accessibilityLabel)).map((t) => t.props.accessibilityState)).toEqual([{ selected: true }, { selected: false }]);
    await fireEvent.press(screen.getByRole("tab", { name: "Artifacts" }));
    // As the board has it: a grid of the folder's artifacts, each opening across the sheet.
    expect(await screen.findByLabelText("1 artifact in this folder, newest first")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "map, Notes" }));
    expect(await screen.findByText("The map")).toBeTruthy();
    expect(lastOf("artifact_read")).toEqual({ op: "artifact_read", slot: "a", name: "map.md" });
    await fireEvent.press(screen.getByRole("button", { name: "Back to Artifacts" }));
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    await fireEvent.press(screen.getByRole("button", { name: "Changes" }));
    expect(screen.getByRole("tab", { name: "Artifacts", selected: true })).toBeTruthy();
    await first.unmount();
    // Another chat has its own: nothing picked there, so its changes.
    const second = await renderWith(<ChatScreen {...handlers()} slot="b" />, state, controller);
    await fireEvent.press(screen.getByRole("button", { name: "Changes" }));
    expect(screen.getByRole("tab", { name: "Changes", selected: true })).toBeTruthy();
    await second.unmount();
    // The first chat opened again: its artifacts.
    await renderWith(<ChatScreen {...handlers()} />, state, controller);
    await fireEvent.press(screen.getByRole("button", { name: "Changes" }));
    expect(screen.getByRole("tab", { name: "Artifacts", selected: true })).toBeTruthy();
    forgetPanels();
  });

  it("has the Changes icon before anything changed, and says so in it", async () => {
    await withSession(turn.slice(0, 2));
    await fireEvent.press(screen.getByRole("button", { name: "Changes" }));
    expect(screen.getByText("Nothing changed in this chat yet.")).toBeTruthy();
  });

  it("shows and hides a pane beside the chat from the Changes button, instead of opening a sheet, where there is one", async () => {
    const onToggle = jest.fn();
    await withSession(turn, { changesPane: { shown: true, onToggle } });
    const button = screen.getByRole("button", { name: "Changes" });
    expect(button.props.accessibilityState).toMatchObject({ expanded: true });
    await fireEvent.press(button);
    expect(onToggle).toHaveBeenCalled();
    expect(screen.queryByLabelText(/^This chat: /)).toBeNull();
  });

  it("says why a diff couldn't be read", async () => {
    await withSession(turn, {}, { diff: new Error("That file wasn't changed in this chat.") });
    await openEdit("Cargo.toml");
    await waitFor(() => expect(screen.getByText("That file wasn't changed in this chat.")).toBeTruthy());
  });
});

it("is a connected chat: the seeded connection is the one the screen reads", async () => {
  const { controller } = makeController();
  await renderWith(<ChatScreen {...handlers()} />, { chats: [chat()] }, controller);
  expect(controller.getConnection()).toEqual(connected);
});

describe("a chat on iOS 26, where its header and message box are glass over the list", () => {
  beforeEach(() => (isLiquidGlassAvailable as jest.Mock).mockReturnValue(true));
  afterEach(() => (isLiquidGlassAvailable as jest.Mock).mockReturnValue(false));

  it("still shows the rows, goes back, and sends what is typed", async () => {
    const { h, lastOf } = await withSession(turn);
    expect(screen.getByText("Release 0.1.53")).toBeTruthy();
    expect(screen.getByText("Bumping the version, then running the tests.")).toBeTruthy();
    // The list's room above and below is what the glass covers, taken from where those are laid out.
    const list = screen.getByTestId("chat-list");
    expect(list.props.contentContainerStyle).toMatchObject({ paddingTop: 0, paddingBottom: 0 });
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(h.onBack).toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("Message"), "ship it");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(lastOf("send")).toMatchObject({ op: "send", text: "ship it" }));
  });

  it("has a message box with a surface of its own when the chat wakes, and the sleeping notice on the same glass, with no ground under it", async () => {
    const { controller } = await withSession(turn, {}, {}, { status: "asleep" });
    // Over a list that runs under it, the notice and its button would otherwise sit on bare words: they are on the box's glass,
    // and the bar they float in lays nothing behind it.
    const notice = screen.getByText(/asleep to save memory/);
    let surface = notice.parent;
    while (surface && StyleSheet.flatten(surface.props.style)?.backgroundColor !== `${lightColors.card}${COMPOSER_FILL}`) surface = surface.parent;
    expect(surface).toBeTruthy();
    expect(StyleSheet.flatten(surface!.parent!.props.style).backgroundColor).toBe("transparent");
    await fireEvent.press(screen.getByRole("button", { name: "Wake this chat" }));
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "chats", chats: [chat({ status: "idle" })] } }));
    // The surface is the message box's nearest ancestor with its fill: enough of the card to type on, not the faint tint of the rest.
    let box = screen.getByLabelText("Message").parent;
    while (box && StyleSheet.flatten(box.props.style)?.backgroundColor !== `${lightColors.card}${COMPOSER_FILL}`) box = box.parent;
    expect(box).toBeTruthy();
    expect(StyleSheet.flatten(box!.props.style).borderColor).toBe(lightColors.rule);
  });
});

describe("a chat that is open", () => {
  it("is seen as far as it has gone, and again as it moves on, so Home doesn't call it unread", async () => {
    const { controller } = await withSession(turn, {}, {}, { active_at: 5_000 });
    const seen = await renderHook(() => useSeen());
    await waitFor(() => expect(seen.result.current).toEqual({ a: 5_000 }));
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "chats", chats: [chat({ active_at: 9_000 })] } }));
    await waitFor(() => expect(seen.result.current).toEqual({ a: 9_000 }));
  });

  it("is seen as far as it had gone when it was left", async () => {
    const { unmount, controller } = await withSession(turn, {}, {}, { active_at: 5_000 });
    const seen = await renderHook(() => useSeen());
    await act(async () => controller.sync.apply({ type: "pushed", msg: { type: "chats", chats: [chat({ active_at: 7_000 })] } }));
    await unmount();
    await waitFor(() => expect(seen.result.current).toEqual({ a: 7_000 }));
  });
});
