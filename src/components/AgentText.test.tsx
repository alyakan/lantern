import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askCardsOf, type ThreadRow, type ThreadsView } from "../lib/threads";
import { AgentText } from "./AgentText";
import { LEAVE_MS, PICK_BEAT_MS, QuestionCard } from "./QuestionCard";
import { ThreadAsks } from "./ThreadAsks";

afterEach(cleanup);

const drawn = (text: string) => render(<AgentText>{text}</AgentText>).container;

describe("words an agent wrote, read in full", () => {
  it("draws bold, italics and code as such, with no marks left", () => {
    const c = drawn("Say **Sign in**, *never* `Log in`.");
    expect(c.textContent).toBe("Say Sign in, never Log in.");
    expect(c.querySelector("strong")?.textContent).toBe("Sign in");
    expect(c.querySelector("em")?.textContent).toBe("never");
    expect(c.querySelector("code")?.textContent).toBe("Log in");
  });

  it("leaves underscores as typed: they are part of names, not marks", () => {
    for (const text of ["Delete __init__.py?", "Is __dirname or __filename right?", "Call mcp__github__create_issue?", "Keep _private_ and ___all___ as they are", "Rename **__init__.py** first"]) {
      cleanup();
      const c = drawn(text);
      expect(c.textContent).toBe(text.replace(/\*\*/g, ""));
      expect(c.querySelector("em")).toBeNull();
    }
    cleanup();
    // The stars around a name with underscores still mark it.
    expect(drawn("Rename **__init__.py** first").querySelector("strong")?.textContent).toBe("__init__.py");
  });

  it("says where a very long text was cut", () => {
    const long = "word ".repeat(5000);
    expect(drawn(long).textContent).toBe(`${long.slice(0, 20_000).trimEnd()}…`);
    cleanup();
    expect(drawn("short").textContent).toBe("short");
  });

  it("keeps every word of what a block mark would have swallowed", () => {
    for (const text of ["> 500 ms is too slow?", "# of retries", "1. Keep the old one", "- None of them", "--- or not"]) {
      cleanup();
      expect(drawn(text).textContent).toBe(text);
    }
  });

  it("keeps code and HTML as typed", () => {
    expect(drawn("Rename `__init__` in `Array<string>`?").textContent).toBe("Rename __init__ in Array<string>?");
    cleanup();
    const c = drawn('Should the <div> be <img src="http://x/p.png"> centred?');
    expect(c.textContent).toBe('Should the <div> be <img src="http://x/p.png"> centred?');
    expect(c.querySelector("img, div div")).toBeNull();
  });

  it("has nothing that can be pressed or loaded", () => {
    const c = drawn("Read [the docs](http://x.test) and <http://y.test> ![shot](http://x.test/p.png) [j](javascript:alert(1))");
    expect(c.querySelector("a, img, button")).toBeNull();
    expect(c.textContent).toContain("Read the docs and http://y.test");
  });
});

describe("the chat's cards about threads", () => {
  const row = (over: Partial<ThreadRow>): ThreadRow => ({ slot: "w1", name: "Onboarding copy", status: "waiting", dot: "needs", pill: "", progress: null, label: "", line: "", branch: null, resolved: false, since: null, asks: null, askKind: "question", step: null, proposal: null, ...over });
  const question = "Should it say **Sign in** or `Log in`?";

  it("shows a thread's question without its marks on the card over the box", () => {
    const view = { lead: "l", groups: [{ key: "waiting", title: "Waiting on you", rows: [row({ asks: question })] }], counts: { total: 1, waiting: 1, ready: 0, working: 0, resolved: 0 } } as ThreadsView;
    const { container } = render(<ThreadAsks cards={askCardsOf(view)} onAnswer={vi.fn()} onOpen={vi.fn()} />);
    expect(container.querySelector(".ask-words")?.textContent).toBe("Should it say Sign in or Log in?");
  });

  it("keeps the card about anything but a question as plain text", () => {
    for (const [kind, text] of [["approval", "Asks to use mcp__github__create_issue"], ["approval", "Asks to use mcp__x__y **now**"], ["failed", "Couldn't run `npm test`"], ["merge", "Done: **all** green"]] as const) {
      cleanup();
      const { container } = render(<ThreadAsks cards={[{ key: "w1", slot: "w1", name: "Login form", kind, text, action: "Look", proposal: null }]} onAnswer={vi.fn()} onOpen={vi.fn()} />);
      expect(container.querySelector(".ask-words")?.textContent).toBe(text);
      expect(container.querySelector(".ask-words strong, .ask-words code, .ask-words em")).toBeNull();
    }
  });

  it("shows the question, its options and their notes without marks where it is answered", () => {
    const item = { type: "permission" as const, id: "q1", toolName: "AskUserQuestion", summary: "", decision: null, input: { questions: [{ question, header: "h", multiSelect: false, options: [{ label: "Use `Sign in`", description: "As the **App Store** does" }, { label: "> 5 words", description: "" }] }] } };
    const { container } = render(<QuestionCard item={item as never} onDecide={vi.fn()} docked />);
    expect(container.querySelector(".question-text")?.textContent).toBe("Should it say Sign in or Log in?");
    expect([...container.querySelectorAll(".question-label")].map((l) => l.textContent)).toEqual(["Use Sign in", "> 5 words"]);
    expect(container.querySelector(".question-desc")?.textContent).toBe("As the App Store does");
  });

  it("shows an answer the person typed exactly as typed, on the recap", () => {
    vi.useFakeTimers();
    const item = { type: "permission" as const, id: "q1", toolName: "AskUserQuestion", summary: "", decision: null, input: { questions: [{ question, header: "h", multiSelect: false, options: [{ label: "Sign in", description: "" }] }] } };
    const { container } = render(<QuestionCard item={item as never} onDecide={vi.fn()} />);
    const typed = "Keep __init__ and *all* of `my_var`";
    fireEvent.change(container.querySelector(".question-own input, .question-own textarea")!, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    act(() => void vi.advanceTimersByTime(PICK_BEAT_MS + LEAVE_MS + 1));
    expect(container.querySelector(".question-recap .question-label")?.textContent).toBe(typed);
    vi.useRealTimers();
  });
});
