import { useState } from "react";
import { resetQuestionLayout } from "../questionLayout";
import { StyleSheet, Text } from "react-native";
import { AnimatedStack, type StackItem } from "../ui/AnimatedStack";
import { motion } from "../ui/motion";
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

const allow = () => fireEvent.press(screen.getByRole("button", { name: "Allow" }));

describe("deciding", () => {
  it("says, as the Approve board does, that it needs your OK, what it does, where, the command, and the tool, folder and wait", async () => {
    await decide();
    expect(screen.getByText("Needs your OK")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Push the release branch" })).toBeTruthy();
    expect(screen.getByText("Release 0.1.53 · lantern")).toBeTruthy();
    expect(screen.getByLabelText("Command")).toBeTruthy();
    expect(screen.getByText("git push origin release/0.1.53")).toBeTruthy();
    expect(screen.getByLabelText("Tool: Bash")).toBeTruthy();
    expect(screen.getByLabelText("Folder: lantern")).toBeTruthy();
    expect(screen.getByLabelText(/^Waiting: /)).toBeTruthy();
  });

  it("is a sheet over the chat, with the chat dimmed above it", async () => {
    await decide();
    expect(StyleSheet.flatten(screen.getByTestId("decide-sheet").props.style)).toMatchObject({ borderRadius: 40 });
    // The dimming is a layer of its own behind the card, so it can fade where it is while the card moves.
    expect(StyleSheet.flatten(screen.getByTestId("decide-dim", { includeHiddenElements: true }).props.style).backgroundColor).toBe("#00000099");
    expect(StyleSheet.flatten(screen.getByRole("button", { name: "Minimize" }).props.style).backgroundColor).toBeUndefined();
  });

  afterEach(() => {
    motion.instant = true;
  });

  it("risen by the stack, goes back down by moving its card, while the stack leaves the dimming in place to fade", async () => {
    motion.instant = false;
    const { controller } = makeController();
    attachSession(controller, {});
    const items = (open: boolean): StackItem[] => [{ key: "home", kind: "push", element: <Text>home</Text> }, ...(open ? [{ key: "decide", kind: "modal" as const, element: <DecideScreen slot="a" requestId="p1" onClose={() => {}} /> }] : [])];
    // One stack, re-rendered with or without the decision, inside the providers renderWith gives.
    let setOpen: (open: boolean) => void = () => {};
    function Holder() {
      const [open, set] = useState(true);
      setOpen = set;
      return <AnimatedStack items={items(open)} />;
    }
    const view = await renderWith(<Holder />, { chats: [chat()], waiting: [push] }, controller);
    await act(async () => setOpen(false));
    // Still there as it leaves: the screen holding it isn't slid away as a whole (the dimming would slide down with it)...
    const dim = screen.getByTestId("decide-dim", { includeHiddenElements: true });
    let holder = dim.parent;
    while (holder && !(holder.props.style && StyleSheet.flatten(holder.props.style).position === "absolute" && holder.props.pointerEvents === "none")) holder = holder.parent;
    expect(StyleSheet.flatten(holder?.props.style).transform).toBeUndefined();
    // ...only its card moves.
    expect(StyleSheet.flatten(screen.getByTestId("decide-sheet", { includeHiddenElements: true }).props.style).transform).toEqual(expect.arrayContaining([expect.objectContaining({ translateY: expect.anything() })]));
    await view.unmount();
  });

  it("allows with a tap on Allow, once", async () => {
    const { lastOf, asked } = await decide();
    const button = screen.getByRole("button", { name: "Allow" });
    await fireEvent.press(button);
    await fireEvent.press(button);
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    expect(lastOf("answer")).toEqual({ op: "answer", slot: "a", request_id: "p1", allow: true, message: null, answers: null });
    expect(asked.filter((r) => r.op === "answer")).toHaveLength(1);
  });

  it("once allowed, has Done in place of Deny and Allow, and closes by itself after a second", async () => {
    expect(APPROVED_CLOSE_MS).toBe(1000);
    expect(DONE_CLOSE_MS).toBeLessThan(APPROVED_CLOSE_MS);
    expect(CLOSE_AFTER_MS).toBe(1500);
    const { onClose } = await decide();
    await allow();
    await waitFor(() => expect(screen.getByText("Allowed.")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    const allowedAt = Date.now();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1), { timeout: APPROVED_CLOSE_MS + 1500 });
    expect(Date.now() - allowedAt).toBeGreaterThanOrEqual(APPROVED_CLOSE_MS - 250);
    expect(Date.now() - allowedAt).toBeLessThan(CLOSE_AFTER_MS);
  });

  it("an answer to a question, or a denial, closes sooner than an approval does, by itself", async () => {
    const { onClose } = await decide(question);
    await fireEvent.press(screen.getByText("Stable"));
    await waitFor(() => expect(screen.getByLabelText("Check your answer")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByText("Answer sent.")).toBeTruthy());
    const sentAt = Date.now();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1), { timeout: APPROVED_CLOSE_MS });
    expect(Date.now() - sentAt).toBeLessThan(APPROVED_CLOSE_MS);
  });

  it("says why it failed, keeps Deny and Allow, and can be tried again", async () => {
    await decide(push, { answer: new Error("That was answered already, or Claude stopped asking.") });
    await allow();
    await waitFor(() => expect(screen.getByText("That was answered already, or Claude stopped asking.")).toBeTruthy());
    expect(screen.queryByText("Allowed.")).toBeNull();
    await allow();
    await waitFor(() => expect(screen.getAllByText("That was answered already, or Claude stopped asking.").length).toBeGreaterThan(0));
    expect(screen.getByRole("button", { name: "Deny" })).toBeTruthy();
  });

  it("denies with one tap", async () => {
    const { lastOf } = await decide();
    await fireEvent.press(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(screen.getByText("Denied.")).toBeTruthy());
    expect(lastOf("answer")).toMatchObject({ allow: false, answers: null, message: null });
  });

  it("denies and tells Claude why, from the link under the buttons", async () => {
    const { lastOf } = await decide();
    expect(screen.queryByLabelText("Why, for Claude")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Deny and tell Claude why" }));
    await fireEvent.changeText(screen.getByLabelText("Why, for Claude"), "  push after the review  ");
    await fireEvent.press(screen.getByRole("button", { name: "Deny and tell" }));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ allow: false, message: "push after the review" }));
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
    await waitFor(() => expect(screen.getByLabelText("Check your answer")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByText("No reply from your Mac.")).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Minimize" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("an answer whose reply was lost (a timeout) is closed once the Mac stops listing it, not left with Allow up", async () => {
    const { controller, onClose } = await decide(push, { answer: new Error("No reply from your Mac.") });
    await allow();
    await waitFor(() => expect(screen.getByText("No reply from your Mac.")).toBeTruthy());
    // The Mac had the answer after all: the prompt leaves its list.
    await act(async () => controller.sync.apply({ type: "waiting", list: [] }));
    expect(screen.getByText("It isn't waiting any more.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.queryByText("No reply from your Mac.")).toBeNull();
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: CLOSE_AFTER_MS + 1500 });
  });

  it("a reply that fails after the prompt is gone doesn't bring Allow back", async () => {
    let fail: (e: Error) => void = () => {};
    const { controller } = makeController();
    attachSession(controller);
    // The answer hangs until we say it failed.
    const live = (controller.sync as unknown as { session: { ask: (r: { op: string }) => Promise<unknown> } }).session;
    const ask = live.ask;
    live.ask = (r) => (r.op === "answer" ? new Promise((_, reject) => (fail = reject)) : ask(r));
    await renderWith(<DecideScreen slot="a" requestId="p1" onClose={jest.fn()} />, { chats: [chat()], waiting: [push] }, controller);
    await allow();
    await act(async () => controller.sync.apply({ type: "waiting", list: [] }));
    expect(screen.getByText("It isn't waiting any more.")).toBeTruthy();
    await act(async () => fail(new Error("No reply from your Mac.")));
    expect(screen.getByText("It isn't waiting any more.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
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

  it("an approval says what it approves, and is approved with a tap", async () => {
    const approval = waiting({ request_id: "ap", tool_name: "mcp__lantern__request_approval", input: { action: "merge PR 12", reason: "CI is green" } });
    const { lastOf } = await decide(approval);
    expect(screen.getByText("Needs your OK")).toBeTruthy();
    expect(screen.getByText("Approve merge PR 12?")).toBeTruthy();
    expect(screen.getByText("CI is green")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Deny and tell Claude why" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(lastOf("answer")).toMatchObject({ request_id: "ap", allow: true }));
    expect(approvalOf("Bash", {})).toBeNull();
  });

  it("an approval as the Mac sends it shows all of what Claude says about it, and sends a note with the answer", async () => {
    const details = "CI is green on both checks.\nSquash merge, then delete the branch.";
    const approval = waiting({ request_id: "ap", tool_name: "Approval", input: { action: "Merge PR #144", details } });
    const { lastOf } = await decide(approval);
    expect(screen.getByText("Approve Merge PR #144?")).toBeTruthy();
    expect(screen.getByLabelText("What Claude says")).toBeTruthy();
    expect(screen.getByText(details)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("A note for Claude"), "  after lunch  ");
    await fireEvent.press(screen.getByRole("button", { name: "Approve" }));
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
    expect(screen.getByLabelText("What it is given")).toBeTruthy();
    expect(screen.getByText("alyakan/lantern")).toBeTruthy();
    expect(screen.getByText("Bug")).toBeTruthy();
    expect(screen.getByText(/"mobile"/)).toBeTruthy();
    expect(screen.queryByLabelText("A note for Claude")).toBeNull();
  });
});

describe("a question", () => {
  it("shows its options, and sends the chosen one as the answer", async () => {
    const { lastOf } = await decide(question);
    expect(screen.getByText("Which channel?")).toBeTruthy();
    expect(screen.getByText("Testers first")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    await fireEvent.press(screen.getByText("Beta"));
    // The pick holds, the others dimmed, then a recap of it: nothing has gone yet.
    await waitFor(() => expect(screen.getByLabelText("Check your answer")).toBeTruthy());
    expect(screen.getByRole("button", { name: /Which channel\?: Beta/ })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByText("Answer sent.")).toBeTruthy());
    expect(lastOf("answer")).toEqual({ op: "answer", slot: "a", request_id: "q1", allow: true, message: null, answers: { "Which channel?": "Beta" } });
  });

  it("a lone question's pick shows in a recap that can go back to change it, and goes from Send, once", async () => {
    const { asked } = await decide(question);
    // One question: no bars.
    expect(screen.queryByRole("button", { name: /^Question 1 of/ })).toBeNull();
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

  it("asks several questions one at a time: a pick moves on, the bars go back and on with the answers kept, and a recap sends them all", async () => {
    const { asked, lastOf } = await decide(several);
    const bar = (n: number) => screen.getByRole("button", { name: `Question ${n} of 2` });
    expect(bar(1).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByText("Which channel?")).toBeTruthy();
    expect(screen.queryByText("Which platforms?")).toBeNull();
    // A question with one answer has no Next: a pick moves on. The second can't be gone to before it is reached.
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(bar(2).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByText("Beta"));
    await waitFor(() => expect(screen.getByText("Which platforms?")).toBeTruthy());
    expect(screen.queryByText("Which channel?")).toBeNull();
    expect(bar(2).props.accessibilityState).toMatchObject({ selected: true });
    // Several can be picked here: nothing moves on until Next.
    expect(screen.getByRole("button", { name: "Next" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByText("iOS"));
    await fireEvent.press(screen.getByText("Android"));
    expect(asked.some((r) => r.op === "answer")).toBe(false);
    await fireEvent.press(bar(1));
    expect(screen.getByText("Which channel?")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Beta/ }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(bar(2));
    expect(screen.getByText("Which platforms?")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Android/ }).props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Check your answers")).toBeTruthy();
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
    await fireEvent.press(screen.getByRole("button", { name: "Question 1 of 2" }));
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
    expect(screen.getByPlaceholderText("Something else")).toBeTruthy();
  });

  it("shows a few short options as tiles where the phone asks for them, Claude's pick dotted, and opens Something else to its field", async () => {
    resetQuestionLayout("tiles");
    const recommended = waiting({ request_id: "q3", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which channel?", header: "Channel", options: [{ label: "Stable (Recommended)", description: "Everyone gets it" }, { label: "Beta", description: "Testers first" }], multiSelect: false }] } });
    await decide(recommended);
    expect(screen.getByTestId("answer-tiles")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Stable, Claude's pick" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Beta" })).toBeTruthy();
    expect(screen.queryByPlaceholderText("Something else")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Write your own answer" }));
    expect(screen.getByPlaceholderText("Something else")).toBeTruthy();
  });

  it("opens with Claude's pick picked where the phone asks for it, and goes on from a tap on it", async () => {
    resetQuestionLayout("tiles", true);
    try {
      const recommended = waiting({ request_id: "q5", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which channel?", header: "Channel", options: [{ label: "Stable (Recommended)", description: "Everyone gets it" }, { label: "Beta", description: "Testers first" }], multiSelect: false }] } });
      await decide(recommended);
      expect(screen.getByRole("radio", { name: "Stable, Claude's pick" })).toBeSelected();
      expect(screen.getByRole("radio", { name: "Beta" })).not.toBeSelected();
      await fireEvent.press(screen.getByRole("radio", { name: "Stable, Claude's pick" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Send answer" })).toBeEnabled());
    } finally {
      resetQuestionLayout("tiles");
    }
  });

  it("keeps rows for a question with more than four options, tiles or not", async () => {
    resetQuestionLayout("tiles");
    const five = waiting({ request_id: "q4", tool_name: "AskUserQuestion", input: { questions: [{ question: "Which?", header: "Which", options: ["A", "B", "C", "D", "E"].map((label) => ({ label, description: "" })), multiSelect: false }] } });
    await decide(five);
    expect(screen.queryByTestId("answer-tiles")).toBeNull();
    expect(screen.getByPlaceholderText("Something else")).toBeTruthy();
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
