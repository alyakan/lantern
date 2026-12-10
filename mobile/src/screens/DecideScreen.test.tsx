import { resetQuestionLayout } from "../questionLayout";
import { StyleSheet } from "react-native";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { attachSession } from "../test/fakeSession";
import { chat, makeController, renderWith, waiting } from "../test/render";
import { answersFrom, APPROVED_CLOSE_MS, CLOSE_AFTER_MS, DecideScreen, DONE_CLOSE_MS, PICK_BEAT_MS } from "./DecideScreen";
import { approvalOf } from "../view/prompts";

const push = waiting({ request_id: "p1" });
const question = waiting({
  request_id: "q1",
  tool_name: "AskUserQuestion",
  input: { questions: [{ question: "Which channel?", header: "Channel", options: [{ label: "Stable", description: "Everyone gets it" }, { label: "Beta", description: "Testers first" }], multiSelect: false }] },
});

const several = waiting({
  request_id: "q2",
  tool_name: "AskUserQuestion",
  input: {
    questions: [
      { question: "Which channel?", header: "Channel", options: [{ label: "Stable", description: "Everyone gets it" }, { label: "Beta", description: "Testers first" }], multiSelect: false },
      { question: "Which platforms?", header: "Platforms", options: [{ label: "iOS", description: "" }, { label: "Android", description: "" }], multiSelect: true },
    ],
  },
});

async function decide(w = push, answers: Parameters<typeof attachSession>[1] = {}) {
  const { controller } = makeController();
  const session = attachSession(controller, answers);
  const onClose = jest.fn();
  await renderWith(<DecideScreen slot="a" requestId={w.request_id} onClose={onClose} />, { chats: [chat()], waiting: [w] }, controller);
  return { controller, onClose, ...session };
}

const swipe = () => screen.getByLabelText("Swipe to allow");
const activate = (node = swipe()) => fireEvent(node, "accessibilityAction", { nativeEvent: { actionName: "activate" } });

describe("deciding", () => {
  it("says what is asked and where it runs, with the command to read before allowing it", async () => {
    await decide();
    expect(screen.getByText("Run a command")).toBeTruthy();
    expect(screen.getByText("Push the release branch")).toBeTruthy();
    // Where: the project, the chat, and how long it has waited.
    expect(screen.getByText("lantern")).toBeTruthy();
    expect(screen.getByText("Release 0.1.53")).toBeTruthy();
    expect(screen.getByText(/ ago$|^just now$/)).toBeTruthy();
    expect(screen.getByText("COMMAND")).toBeTruthy();
    expect(screen.getByText("git push origin release/0.1.53")).toBeTruthy();
    expect(screen.getByText(/This runs on/)).toBeTruthy();
  });

  it("floats its buttons over the decision, with nothing laid behind them, and keeps room under the decision's last words", async () => {
    await decide();
    const buttons = screen.getByTestId("decide-buttons");
    const style = StyleSheet.flatten(buttons.props.style);
    expect(style).toMatchObject({ position: "absolute", bottom: 0 });
    expect(style.backgroundColor).toBeUndefined();
    await act(async () => fireEvent(buttons, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 120 } } }));
    expect(StyleSheet.flatten(screen.getByTestId("decide-scroll").props.contentContainerStyle).paddingBottom).toBe(136);
  });

  it("a tap on the swipe does not allow anything", async () => {
    const { asked } = await decide();
    await fireEvent.press(swipe());
    await fireEvent.press(screen.getByTestId("swipe-knob"));
    expect(asked.filter((r) => r.op === "answer")).toEqual([]);
    expect(screen.queryByText("Allowed.")).toBeNull();
  });

  it("a screen reader's Allow action allows, once", async () => {
    const { lastOf, asked } = await decide();
    const bar = swipe();
    await activate(bar);
    await activate(bar);
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    expect(lastOf("answer")).toEqual({ op: "answer", slot: "a", request_id: "p1", allow: true, message: null, answers: null });
    expect(asked.filter((r) => r.op === "answer")).toHaveLength(1);
  });

  it("keeps the bar on screen once allowed, closed in to a check circle that goes back to the chat, in place of Deny and Done", async () => {
    const { onClose } = await decide();
    await act(async () => activate());
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    expect(screen.queryByLabelText("Swipe to allow")).toBeNull();
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Allowed" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("an approval closes by itself after a second, the circle sooner, and what else this phone did after less", async () => {
    expect(APPROVED_CLOSE_MS).toBe(1000);
    expect(DONE_CLOSE_MS).toBeLessThan(APPROVED_CLOSE_MS);
    expect(CLOSE_AFTER_MS).toBe(1500);
    const { onClose } = await decide();
    await activate();
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    const allowedAt = Date.now();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1), { timeout: APPROVED_CLOSE_MS + 1500 });
    expect(Date.now() - allowedAt).toBeGreaterThanOrEqual(APPROVED_CLOSE_MS - 250);
    expect(Date.now() - allowedAt).toBeLessThan(CLOSE_AFTER_MS);
  });

  it("closes in to the check and shows nothing going out over the screen: no ripple, for an approval or anything else", async () => {
    await decide();
    await act(async () => activate());
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    // Not even once the circle has been laid out, which is when the ripple used to start.
    await act(async () => fireEvent(screen.getByTestId("approved"), "layout", { nativeEvent: { layout: { x: 22, y: 500, width: 346, height: 110 } } }));
    expect(screen.queryByTestId("approve-ripple", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId("approve-frame", { includeHiddenElements: true })).toBeNull();
  });

  it("an answer to a question, or a denial, closes sooner than an approval does, by itself", async () => {
    const { onClose } = await decide(question);
    await fireEvent.press(screen.getByText("Stable"));
    await waitFor(() => expect(screen.getByText("Check your answer")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByText("Answer sent.")).toBeTruthy());
    const sentAt = Date.now();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1), { timeout: APPROVED_CLOSE_MS });
    expect(Date.now() - sentAt).toBeLessThan(APPROVED_CLOSE_MS);
  });

  it("says what it came to in small, regular text, not a line of its own voice", async () => {
    await decide();
    await act(async () => activate());
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    const style = StyleSheet.flatten(screen.getByText("Allowed.").props.style);
    expect(style).toMatchObject({ fontSize: 13 });
    expect(style.fontWeight).toBeUndefined();
  });

  it("keeps the circle where the bar was: Deny's place is held, unseen, not given up", async () => {
    await decide();
    await act(async () => activate());
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    // Not there to a reader or a finger…
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull();
    // …but still taking its room under the circle.
    expect(screen.getByText("Deny", { includeHiddenElements: true })).toBeTruthy();
  });

  it("the circle can't be tapped away before the answer has gone", async () => {
    let release: (v: unknown) => void = () => {};
    const { controller } = makeController();
    controller.sync.onSession({ welcome: { type: "welcome", protocol: 1, app_version: "t", mac_name: "Mac", epoch: 1 }, ask: () => new Promise((r) => (release = r)) } as never);
    const onClose = jest.fn();
    await renderWith(<DecideScreen slot="a" requestId="p1" onClose={onClose} />, { chats: [chat()], waiting: [waiting()] }, controller);
    await act(async () => activate());
    // The bar says it was allowed, but it is not yet something to press.
    await fireEvent.press(screen.getByRole("button", { name: "Allowed" }));
    expect(onClose).not.toHaveBeenCalled();
    release(null);
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Allowed" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("brings a fresh swipe back when the answer failed, not one that looks allowed", async () => {
    await decide(push, { answer: new Error("That was answered already, or Claude stopped asking.") });
    await act(async () => activate());
    await waitFor(() => expect(screen.getByText("That was answered already, or Claude stopped asking.")).toBeTruthy());
    expect(screen.getByLabelText("Swipe to allow")).toBeTruthy();
    expect(screen.queryByLabelText("Allowed")).toBeNull();
    // And it can be tried again.
    await act(async () => activate(screen.getByLabelText("Swipe to allow")));
    await waitFor(() => expect(screen.getAllByText("That was answered already, or Claude stopped asking.").length).toBeGreaterThan(0));
  });

  it("denies with one tap", async () => {
    const { lastOf } = await decide();
    await fireEvent.press(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(screen.getByText("Denied.")).toBeTruthy());
    expect(lastOf("answer")).toMatchObject({ allow: false, answers: null });
  });

  it("says why when it can't be answered (it was answered already), and stays so it can be closed", async () => {
    await decide(push, { answer: new Error("That was answered already, or Claude stopped asking.") });
    await fireEvent.press(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(screen.getByText("That was answered already, or Claude stopped asking.")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Deny" })).toBeTruthy();
  });

  it("closes by itself a moment after it is answered", async () => {
    const { onClose } = await decide();
    await fireEvent.press(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: CLOSE_AFTER_MS + 1500 });
  });

  it("when the Mac answers first, says so and closes, without having sent anything", async () => {
    const { controller, onClose, asked } = await decide();
    await act(async () => controller.sync.apply({ type: "waiting", list: [] }));
    expect(screen.getByText("Answered on your Mac.")).toBeTruthy();
    expect(screen.getByText("Push the release branch")).toBeTruthy();
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: CLOSE_AFTER_MS + 1500 });
    expect(asked.filter((r) => r.op === "answer")).toEqual([]);
  });

  it("can be minimized at any point, back to the chat, without answering", async () => {
    const { onClose, asked } = await decide();
    await fireEvent.press(screen.getByRole("button", { name: "Minimize" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(asked.filter((r) => r.op === "answer")).toEqual([]);
  });

  it("can be minimized once the answer failed, and for a question", async () => {
    const { onClose } = await decide(question, { answer: new Error("No reply from your Mac.") });
    await fireEvent.press(screen.getByText("Stable"));
    await waitFor(() => expect(screen.getByText("Check your answer")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByText("No reply from your Mac.")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Minimize" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("an answer whose reply was lost (a timeout) is closed once the Mac stops listing it, not left with the swipe up", async () => {
    const { controller, onClose } = await decide(push, { answer: new Error("No reply from your Mac.") });
    await act(async () => activate());
    await waitFor(() => expect(screen.getByText("No reply from your Mac.")).toBeTruthy());
    expect(screen.getByLabelText("Swipe to allow")).toBeTruthy();
    // The Mac had the answer after all: the prompt leaves its list.
    await act(async () => controller.sync.apply({ type: "waiting", list: [] }));
    expect(screen.getByText("It isn't waiting any more.")).toBeTruthy();
    expect(screen.queryByLabelText("Swipe to allow")).toBeNull();
    expect(screen.queryByText("No reply from your Mac.")).toBeNull();
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: CLOSE_AFTER_MS + 1500 });
  });

  it("a reply that fails after the prompt is gone doesn't bring the swipe back", async () => {
    let fail: (e: Error) => void = () => {};
    const { controller } = makeController();
    attachSession(controller);
    // The answer hangs until we say it failed.
    const live = (controller.sync as unknown as { session: { ask: (r: { op: string }) => Promise<unknown> } }).session;
    const ask = live.ask;
    live.ask = (r) => (r.op === "answer" ? new Promise((_, reject) => (fail = reject)) : ask(r));
    await renderWith(<DecideScreen slot="a" requestId="p1" onClose={jest.fn()} />, { chats: [chat()], waiting: [push] }, controller);
    await act(async () => activate());
    await act(async () => controller.sync.apply({ type: "waiting", list: [] }));
    expect(screen.getByText("It isn't waiting any more.")).toBeTruthy();
    await act(async () => fail(new Error("No reply from your Mac.")));
    expect(screen.getByText("It isn't waiting any more.")).toBeTruthy();
    expect(screen.queryByLabelText("Swipe to allow")).toBeNull();
  });

  it("says a prompt already gone was answered already", async () => {
    const { controller } = makeController();
    const onClose = jest.fn();
    await renderWith(<DecideScreen slot="a" requestId="nope" onClose={onClose} />, { chats: [chat()], waiting: [] }, controller);
    expect(screen.getByText("This was answered already")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("opened before the phone knows what waits (from a notification, as the app starts), waits for that instead of saying it was answered", async () => {
    const { controller } = makeController();
    await renderWith(<DecideScreen slot="a" requestId="p1" onClose={jest.fn()} />, {}, controller);
    expect(screen.queryByText("This was answered already")).toBeNull();
    expect(screen.getByLabelText("Loading the decision")).toBeTruthy();
    // It can be closed while it waits.
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    await act(async () => controller.sync.apply({ type: "waiting", list: [] }));
    expect(screen.getByText("This was answered already")).toBeTruthy();
  });

  it("an approval says what it approves, and is approved with a swipe", async () => {
    const approval = waiting({ request_id: "ap", tool_name: "mcp__lantern__request_approval", input: { action: "merge PR 12", reason: "CI is green" } });
    const { lastOf } = await decide(approval);
    expect(screen.getByText("Approval")).toBeTruthy();
    expect(screen.getByText("Approve merge PR 12?")).toBeTruthy();
    expect(screen.getByText("CI is green")).toBeTruthy();
    await act(async () => void activate(screen.getByLabelText("Swipe to approve")));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ request_id: "ap", allow: true }));
    expect(approvalOf("Bash", {})).toBeNull();
  });

  it("an approval as the Mac sends it shows all of what Claude says about it, and sends a note with the answer", async () => {
    const details = "CI is green on both checks.\nSquash merge, then delete the branch.";
    const approval = waiting({ request_id: "ap", tool_name: "Approval", input: { action: "Merge PR #144", details } });
    const { lastOf } = await decide(approval);
    expect(screen.getByText("Approve Merge PR #144?")).toBeTruthy();
    expect(screen.getByText("WHAT CLAUDE SAYS")).toBeTruthy();
    expect(screen.getByText(details)).toBeTruthy();
    expect(screen.queryByText(/This runs on/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("A note for Claude"), "  after lunch  ");
    await act(async () => void activate(screen.getByLabelText("Swipe to approve")));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ request_id: "ap", allow: true, message: "after lunch" }));
  });

  it("an approval with no details says so, and a denial goes without a blank note", async () => {
    const { lastOf } = await decide(waiting({ request_id: "ap", tool_name: "Approval", input: { action: "Push tag v1" } }));
    expect(screen.getByText(/Claude gave no details/)).toBeTruthy();
    await act(async () => void fireEvent.press(screen.getByText("Don't approve")));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ request_id: "ap", allow: false, message: null }));
  });

  it("an MCP tool lists everything it is given, not only its first line", async () => {
    await decide(waiting({ request_id: "t", tool_name: "mcp__github__create_issue", input: { repo: "alyakan/lantern", title: "Bug", labels: ["mobile"] } }));
    expect(screen.getByText("WHAT IT IS GIVEN")).toBeTruthy();
    expect(screen.getByText("alyakan/lantern")).toBeTruthy();
    expect(screen.getByText("Bug")).toBeTruthy();
    expect(screen.getByText(/"mobile"/)).toBeTruthy();
    expect(screen.queryByLabelText("A note for Claude")).toBeNull();
  });
});

describe("a question", () => {
  it("shows its options, and sends the chosen one as the answer", async () => {
    const { lastOf } = await decide(question);
    expect(screen.getByText("Claude has a question")).toBeTruthy();
    expect(screen.getByText("Which channel?")).toBeTruthy();
    expect(screen.getByText("Testers first")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByText("Beta"));
    // The pick holds, the others dimmed, then a recap of it: nothing has gone yet.
    await waitFor(() => expect(screen.getByText("Check your answer")).toBeTruthy());
    expect(screen.getByRole("button", { name: /Which channel\?: Beta/ })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByText("Answer sent.")).toBeTruthy());
    expect(lastOf("answer")).toEqual({ op: "answer", slot: "a", request_id: "q1", allow: true, message: null, answers: { "Which channel?": "Beta" } });
  });

  it("a lone question's pick shows in a recap that can go back to change it, and goes from Send, once", async () => {
    const { asked } = await decide(question);
    expect(screen.queryByTestId("question-steps")).toBeNull();
    await fireEvent.press(screen.getByText("Stable"));
    await waitFor(() => expect(screen.getByTestId("question-recap")).toBeTruthy());
    expect(asked.some((r) => r.op === "answer")).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: /Which channel\?: Stable/ }));
    expect(screen.getByRole("radio", { name: /Stable/ }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByText("Beta"));
    await waitFor(() => expect(screen.getByRole("button", { name: /Which channel\?: Beta/ })).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByText("Answer sent.")).toBeTruthy());
    expect(asked.filter((r) => r.op === "answer")).toEqual([expect.objectContaining({ answers: { "Which channel?": "Beta" } })]);
  });

  it("asks several questions one at a time: a pick moves on, the arrows go back and on with the answers kept, and a recap sends them all", async () => {
    const { asked, lastOf } = await decide(several);
    expect(screen.getByText("Claude has questions")).toBeTruthy();
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(screen.getByText("Which channel?")).toBeTruthy();
    expect(screen.queryByText("Which platforms?")).toBeNull();
    expect(screen.getByRole("button", { name: "Next" }).props.accessibilityState).toMatchObject({ disabled: true });
    // The second can't be skipped to before it is reached, and there is none before the first.
    expect(screen.getByRole("button", { name: "Next question" }).props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByRole("button", { name: "Previous question" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByText("Beta"));
    await waitFor(() => expect(screen.getByText("Which platforms?")).toBeTruthy());
    expect(screen.queryByText("Which channel?")).toBeNull();
    expect(screen.getByText("2 of 2")).toBeTruthy();
    // Several can be picked here: nothing moves on until Next.
    expect(screen.getByRole("button", { name: "Next" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByText("iOS"));
    await fireEvent.press(screen.getByText("Android"));
    expect(asked.some((r) => r.op === "answer")).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: "Previous question" }));
    expect(screen.getByText("Which channel?")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Beta/ }).props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole("button", { name: "Previous question" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByRole("button", { name: "Next question" }));
    expect(screen.getByText("Which platforms?")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Android/ }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Check your answers")).toBeTruthy();
    expect(screen.getByText("Review")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Which platforms\?: iOS, Android/ })).toBeTruthy();
    expect(asked.some((r) => r.op === "answer")).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: "Send answers" }));
    await waitFor(() => expect(screen.getByText("Answer sent.")).toBeTruthy());
    expect(lastOf("answer")).toMatchObject({ allow: true, answers: { "Which channel?": "Beta", "Which platforms?": "iOS, Android" } });
  });

  it("moves on from something typed with Next, and from the keyboard's return", async () => {
    await decide(several);
    await fireEvent.changeText(screen.getByLabelText("Something else"), "Nightly");
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Which platforms?")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Previous question" }));
    await fireEvent(screen.getByLabelText("Something else"), "submitEditing");
    expect(screen.getByText("Which platforms?")).toBeTruthy();
  });

  it("takes something typed instead of an option", async () => {
    const { lastOf, asked } = await decide(question);
    await fireEvent.press(screen.getByText("Stable"));
    // Typing as soon as an option is picked: the pick doesn't send, what is typed does.
    await fireEvent.changeText(screen.getByLabelText("Something else"), "  Nightly only  ");
    await new Promise((r) => setTimeout(r, PICK_BEAT_MS + 100));
    expect(screen.queryByTestId("question-recap")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ answers: { "Which channel?": "Nightly only" } }));
    await new Promise((r) => setTimeout(r, 300));
    expect(asked.filter((r) => r.op === "answer")).toHaveLength(1);
  });

  it("shows its options as rows of their own, the last a row to write your own answer", async () => {
    await decide(question);
    expect(screen.getByRole("radio", { name: /Stable/ })).toHaveTextContent(/^StableEveryone gets it/);
    expect(screen.getByRole("radio", { name: /Beta/ })).toHaveTextContent(/^BetaTesters first/);
    expect(screen.getByPlaceholderText("Something else…")).toBeTruthy();
  });

  it("shows a few short options as tiles where the phone asks for them, Claude's pick dotted, and opens Something else to its field", async () => {
    resetQuestionLayout("tiles");
    const recommended = waiting({ request_id: "q3", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which channel?", header: "Channel", options: [{ label: "Stable (Recommended)", description: "Everyone gets it" }, { label: "Beta", description: "Testers first" }], multiSelect: false }] } });
    await decide(recommended);
    expect(screen.getByTestId("answer-tiles")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Stable, Claude's pick" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Beta" })).toBeTruthy();
    expect(screen.queryByPlaceholderText("Something else…")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Write your own answer" }));
    expect(screen.getByPlaceholderText("Something else…")).toBeTruthy();
  });

  it("keeps rows for a question with more than four options, tiles or not", async () => {
    resetQuestionLayout("tiles");
    const five = waiting({ request_id: "q4", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which?", header: "Which", options: ["A", "B", "C", "D", "E"].map((label) => ({ label, description: "" })), multiSelect: false }] } });
    await decide(five);
    expect(screen.queryByTestId("answer-tiles")).toBeNull();
    expect(screen.getByPlaceholderText("Something else…")).toBeTruthy();
  });

  it("can be skipped", async () => {
    const { lastOf } = await decide(question);
    await fireEvent.press(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(screen.getByText("Skipped.")).toBeTruthy());
    expect(lastOf("answer")).toMatchObject({ allow: false, answers: null });
  });
});

describe("a question's answers", () => {
  const qs = [
    { question: "One?", header: "", options: [], multiSelect: false },
    { question: "Many?", header: "", options: [], multiSelect: true },
  ];

  it("come to one string each, a multi-select joined", () => {
    expect(answersFrom(qs, { "One?": ["a"], "Many?": ["x", "y"] }, {})).toEqual({ "One?": "a", "Many?": "x, y" });
  });

  it("prefer what was typed, and are nothing until every question has one", () => {
    expect(answersFrom(qs, { "One?": ["a"], "Many?": ["x"] }, { "One?": " mine " })).toEqual({ "One?": "mine", "Many?": "x" });
    expect(answersFrom(qs, { "One?": ["a"] }, {})).toBeNull();
    expect(answersFrom(qs, {}, {})).toBeNull();
  });
});

describe("a file change", () => {
  const edit = waiting({ request_id: "e1", tool_name: "Edit", input: { file_path: "/p/a.ts", old_string: "let a = 1;", new_string: "let a = 2;" } });

  it("shows the diff it would make before it is allowed", async () => {
    await decide(edit);
    expect(screen.getByTestId("diff-preview")).toBeTruthy();
    expect(screen.getByText("What changes")).toBeTruthy();
    expect(screen.getByText("+1 −1")).toBeTruthy();
    expect(screen.getByText("let a = 1;")).toBeTruthy();
    expect(screen.getByText("let a = 2;")).toBeTruthy();
    expect(screen.queryByText(/Only part of this change/)).toBeNull();
  });

  it("says when only part of the change is shown", async () => {
    await decide(waiting({ request_id: "e2", tool_name: "Write", input: { file_path: "/p/b.ts", content: "x\n… (cut short: the rest is on your Mac)" } }));
    expect(screen.getByText(/Only part of this change is shown/)).toBeTruthy();
    expect(screen.getByText("What it writes")).toBeTruthy();
  });

  it("has no diff for a command", async () => {
    await decide();
    expect(screen.queryByTestId("diff-preview")).toBeNull();
  });
});
