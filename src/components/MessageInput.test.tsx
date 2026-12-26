import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MessageInput } from "./MessageInput";
import { encodeDraft, placeholder } from "../lib/paste";

describe("MessageInput", () => {
  it("shows a ready update under the box, even with no mode or branch to show", () => {
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} update={{ version: "0.1.2", busy: 0, onRestart: () => {}, onLater: () => {} }} />);
    expect(screen.getByRole("button", { name: /Update ready/ })).toBeInTheDocument();
  });

  it("sends trimmed text on Enter and clears", () => {
    const onSend = vi.fn();
    render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} />);
    const box = screen.getByPlaceholderText("Ask Claude…");
    fireEvent.change(box, { target: { value: "  fix it  " } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("fix it", expect.anything());
    expect(box).toHaveValue("");
  });

  it("sends what you typed on Enter while a grey prediction shows, but lets an input method confirm", () => {
    const onSend = vi.fn();
    render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} />);
    const box = screen.getByPlaceholderText("Ask Claude…");
    // A prediction: a composition with no input-method keys (keyCode 229) before it, its text marked in the box.
    fireEvent.keyDown(box, { key: "y", keyCode: 89 });
    fireEvent.change(box, { target: { value: "add a retry" } });
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: "add a retry loop" } });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(onSend).toHaveBeenCalledWith("add a retry", expect.anything());
    fireEvent.compositionEnd(box);
    // Japanese input: its keys arrive as 229, and Enter confirms the characters instead of sending.
    fireEvent.keyDown(box, { key: "Process", keyCode: 229 });
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: "にほん" } });
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229, isComposing: true });
    expect(onSend).toHaveBeenCalledTimes(1);
    fireEvent.compositionEnd(box);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenLastCalledWith("にほん", expect.anything());
  });

  it("doesn't send on the Enter that WebKit delivers after compositionend, still composing (keyCode 229)", () => {
    const onSend = vi.fn();
    render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} />);
    const box = screen.getByPlaceholderText("Ask Claude…");
    fireEvent.keyDown(box, { key: "Process", keyCode: 229 });
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: "にほん" } });
    fireEvent.compositionEnd(box);
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveValue("にほん");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("にほん", expect.anything());
  });

  const type = (box: HTMLElement, value: string) => {
    fireEvent.change(box, { target: { value } });
    fireEvent.keyDown(box, { key: "Enter" });
  };

  it("queues messages it holds while running instead of sending them", () => {
    const onSend = vi.fn();
    render(<MessageInput status="running" holds onSend={onSend} onStop={() => {}} />);
    const box = screen.getByPlaceholderText("Queue a message…");
    type(box, " then add tests ");
    type(box, "and update the docs");
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveValue("");
    expect(screen.getByText("then add tests")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Remove queued message" })[1]);
    expect(screen.queryByText("and update the docs")).toBeNull();
  });

  it("uses the chat's queue when given one", () => {
    const set = vi.fn();
    render(<MessageInput status="running" holds onSend={() => {}} onStop={() => {}} queue={{ items: ["first"], set }} />);
    expect(screen.getByText("first")).toBeInTheDocument();
    type(screen.getByPlaceholderText("Queue a message…"), "second");
    expect(set).toHaveBeenCalledWith(["first", "second"]);
  });

  it("puts the queue back into the box on Stop instead of sending it", () => {
    const onSend = vi.fn();
    const onStop = vi.fn();
    const { rerender } = render(<MessageInput status="running" holds onSend={onSend} onStop={onStop} />);
    const box = screen.getByPlaceholderText("Queue a message…");
    type(box, "first");
    fireEvent.change(box, { target: { value: "half-typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalled();
    expect(box).toHaveValue("first\n\nhalf-typed");
    rerender(<MessageInput status="idle" onSend={onSend} onStop={onStop} />);
    expect(onSend).not.toHaveBeenCalled();
  });

  const commands = [
    { name: "compact", description: "Clear history but keep a summary", argument_hint: "<instructions>" },
    { name: "context", description: "Show context usage", argument_hint: "" },
    { name: "clear", description: "Clear conversation history", argument_hint: "" },
  ];

  it("offers slash commands as you type, and runs one with Enter", () => {
    const onSend = vi.fn();
    render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} commands={commands} />);
    const box = screen.getByPlaceholderText("Ask Claude…");
    fireEvent.change(box, { target: { value: "/c" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "/clearClear conversation historyBuilt-in",
      "/compact<instructions>Clear history but keep a summaryBuilt-in",
      "/contextShow context usageBuilt-in",
    ]);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[2]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("/context", expect.anything());
    expect(box).toHaveValue("");
  });

  describe("anywhere in the message", () => {
    const withSkills = [...commands, { name: "grill-me", description: "Interview the user (user)", argument_hint: "" }, { name: "mcp__github__review", description: "Review a PR (MCP)", argument_hint: "" }];
    const index = [{ name: "grill-me", kind: "skill" as const, source: "user" as const, plugin: null, path: "/h/SKILL.md", description: "Interview the user", disabled: false }];
    const type = (box: HTMLElement, value: string) => {
      fireEvent.change(box, { target: { value, selectionStart: value.length } });
    };

    it("sorts the menu into sections, and mid-message offers skills and MCP prompts but not commands", () => {
      render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} commands={withSkills} skillIndex={index} />);
      const box = screen.getByPlaceholderText("Ask Claude…");
      type(box, "/");
      const menu = screen.getByRole("listbox", { name: "Commands" });
      expect(menu).toHaveTextContent("Skills");
      expect(menu).toHaveTextContent("Commands");
      expect(menu).toHaveTextContent("MCP prompts");
      type(box, "plan this, then /");
      const names = screen.getAllByRole("option").map((o) => o.querySelector(".slash-name")?.textContent);
      expect(names).toEqual(["/grill-me", "/mcp__github__review"]);
    });

    it("mid-sentence, Enter sends a / that's just text, unless the user has arrowed into the menu", () => {
      const onSend = vi.fn();
      render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} commands={withSkills} skillIndex={index} />);
      const box = screen.getByPlaceholderText("Ask Claude…") as HTMLTextAreaElement;
      type(box, "re-run the checks on /gri");
      expect(screen.getByRole("listbox", { name: "Commands" })).toBeInTheDocument();
      fireEvent.keyDown(box, { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith("re-run the checks on /gri", expect.anything());
      type(box, "re-run the checks on /gri");
      fireEvent.keyDown(box, { key: "ArrowDown" });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(onSend).toHaveBeenCalledTimes(1);
      expect(box).toHaveValue("re-run the checks on /grill-me ");
    });

    it("puts a picked skill where the / was, and the caret after it", () => {
      const onSend = vi.fn();
      render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} commands={withSkills} skillIndex={index} />);
      const box = screen.getByPlaceholderText("Ask Claude…") as HTMLTextAreaElement;
      type(box, "design the cache, /gri");
      fireEvent.keyDown(box, { key: "Tab" });
      expect(onSend).not.toHaveBeenCalled();
      expect(box).toHaveValue("design the cache, /grill-me ");
      expect(box.selectionStart).toBe("design the cache, /grill-me ".length);
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("isn't fooled by paths", () => {
      render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} commands={withSkills} />);
      const box = screen.getByPlaceholderText("Ask Claude…");
      type(box, "look at src/c");
      expect(screen.queryByRole("listbox")).toBeNull();
      type(box, "/Users/c");
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("says No files match only once the search is back, and Enter waits for it", async () => {
      let answer: (files: { path: string; rel: string; hits: [] }[]) => void = () => {};
      const findFiles = vi.fn(() => new Promise<{ path: string; rel: string; hits: [] }[]>((resolve) => (answer = resolve)));
      const onSend = vi.fn();
      render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} findFiles={findFiles} />);
      const box = screen.getByPlaceholderText("Ask Claude…");
      type(box, "see @zzz");
      await waitFor(() => expect(findFiles).toHaveBeenCalledWith("zzz"));
      expect(screen.queryByText("No files match")).toBeNull();
      fireEvent.keyDown(box, { key: "Enter" });
      expect(onSend).not.toHaveBeenCalled();
      await act(async () => answer([]));
      expect(screen.getByText("No files match")).toBeInTheDocument();
      fireEvent.keyDown(box, { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith("see @zzz", expect.anything());
    });

    it("warns about MCP servers that need you, linking to Settings", () => {
      const onOpenSettings = vi.fn();
      render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} commands={withSkills} mcpIssues={[{ name: "sentry", problem: "needs you to log in" }]} onOpenSettings={onOpenSettings} />);
      type(screen.getByPlaceholderText("Ask Claude…"), "/");
      fireEvent.click(screen.getByRole("button", { name: /sentry needs you to log in/ }));
      expect(onOpenSettings).toHaveBeenCalled();
    });

    it("offers files after @ and puts the picked one in", async () => {
      const findFiles = vi.fn().mockResolvedValue([{ path: "/p/src/net/fetchJson.ts", rel: "src/net/fetchJson.ts", hits: [] }]);
      render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} findFiles={findFiles} />);
      const box = screen.getByPlaceholderText("Ask Claude…");
      type(box, "why does @fetch");
      const option = await screen.findByRole("option", { name: "@src/net/fetchJson.ts" });
      expect(findFiles).toHaveBeenCalledWith("fetch");
      fireEvent.click(option.querySelector("button")!);
      expect(box).toHaveValue("why does @src/net/fetchJson.ts ");
    });
  });

  it("completes a command that takes arguments instead of running it, and Escape hides the menu", () => {
    const onSend = vi.fn();
    render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} commands={commands} />);
    const box = screen.getByPlaceholderText("Ask Claude…");
    fireEvent.change(box, { target: { value: "/comp" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveValue("/compact ");
    expect(screen.queryByRole("listbox", { name: "Commands" })).toBeNull();

    fireEvent.change(box, { target: { value: "/" } });
    expect(screen.getByRole("listbox", { name: "Commands" })).toBeInTheDocument();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Commands" })).toBeNull();
    // With the menu hidden, Enter sends what's typed.
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("/", expect.anything());
  });

  it("starts from the chat's unsent text and saves what's typed", () => {
    const save = vi.fn();
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} draft={{ initial: "half a thought", save }} />);
    const box = screen.getByPlaceholderText("Ask Claude…");
    expect(box).toHaveValue("half a thought");
    fireEvent.change(box, { target: { value: "half a thought, finished" } });
    expect(save).toHaveBeenLastCalledWith("half a thought, finished");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(save).toHaveBeenLastCalledWith("");
  });

  it("focuses on ⌘L and stops on ⌘. while running", () => {
    const onStop = vi.fn();
    const { rerender } = render(<MessageInput status="idle" onSend={() => {}} onStop={onStop} />);
    fireEvent.keyDown(window, { key: "l", metaKey: true });
    expect(screen.getByPlaceholderText("Ask Claude…")).toHaveFocus();
    fireEvent.keyDown(window, { key: ".", metaKey: true });
    expect(onStop).not.toHaveBeenCalled();
    rerender(<MessageInput status="running" onSend={() => {}} onStop={onStop} />);
    fireEvent.keyDown(window, { key: ".", metaKey: true });
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("names the message box for screen readers", () => {
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} />);
    expect(screen.getByRole("textbox", { name: "Message to Claude" })).toBeInTheDocument();
  });

  it("is disabled while starting, with a way out if the chat gives one", () => {
    const { rerender } = render(<MessageInput status="starting" onSend={() => {}} onStop={() => {}} />);
    expect(screen.getByPlaceholderText("Starting Claude…")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    const onCancelStart = vi.fn();
    rerender(<MessageInput status="starting" onSend={() => {}} onStop={() => {}} onCancelStart={onCancelStart} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancelStart).toHaveBeenCalledOnce();
  });

  it("says why the box is off once Claude has stopped", () => {
    render(<MessageInput status="ended" onSend={() => {}} onStop={() => {}} />);
    expect(screen.getByPlaceholderText("Claude stopped — restart to continue")).toBeDisabled();
  });

  it("on a Step-by-step page, Enter stays on the step and ⌘Enter sends and moves on", () => {
    const onSend = vi.fn();
    const sendAndNext = vi.fn();
    render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} sendAndNext={sendAndNext} />);
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "why a Set?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("why a Set?", expect.anything());
    fireEvent.change(box, { target: { value: "rename it" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    expect(sendAndNext).toHaveBeenCalledWith("rename it");
    fireEvent.change(box, { target: { value: "and this" } });
    fireEvent.click(screen.getByRole("button", { name: "Send & next" }));
    expect(sendAndNext).toHaveBeenLastCalledWith("and this");
  });
  it("⌘Enter while Claude works queues a held message, as Enter does, instead of dropping it", () => {
    const set = vi.fn();
    const sendAndNext = vi.fn();
    render(<MessageInput status="running" holds onSend={() => {}} onStop={() => {}} sendAndNext={sendAndNext} queue={{ items: [], set }} />);
    const box = screen.getByPlaceholderText("Queue a message…");
    fireEvent.change(box, { target: { value: "rename it" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    expect(set).toHaveBeenCalledWith(["rename it"]);
    expect(sendAndNext).not.toHaveBeenCalled();
    expect(box).toHaveValue("");
  });

  describe("terminal mode", () => {
    it("turns on with \"!\", runs the command on Enter (even while Claude works) and leaves on Backspace", () => {
      const onRun = vi.fn();
      const onSend = vi.fn();
      const { container } = render(<MessageInput status="running" onSend={onSend} onStop={() => {}} onRun={onRun} folder="/Users/you/app" />);
      const box = screen.getByPlaceholderText("Add a message…");
      fireEvent.change(box, { target: { value: "!" } });
      expect(container.querySelector(".composer-box")).toHaveClass("terminal");
      expect(box).toHaveValue("");
      expect(box).toHaveAttribute("placeholder", "Run a command in app…");
      fireEvent.change(box, { target: { value: " git status " } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(onRun).toHaveBeenCalledWith("git status");
      expect(onSend).not.toHaveBeenCalled();
      expect(screen.queryByLabelText("Queued messages")).not.toBeInTheDocument();
      // Ran: the box is empty and back to normal.
      expect(container.querySelector(".composer-box")).not.toHaveClass("terminal");

      fireEvent.change(box, { target: { value: "!" } });
      fireEvent.keyDown(box, { key: "Backspace" });
      expect(container.querySelector(".composer-box")).not.toHaveClass("terminal");
      expect(box).toHaveValue("");
    });

    it("pasting \"!command\" starts it with the command in the box", () => {
      const onRun = vi.fn();
      render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} onRun={onRun} />);
      const box = screen.getByPlaceholderText("Ask Claude…");
      fireEvent.change(box, { target: { value: "!ls -la" } });
      expect(box).toHaveValue("ls -la");
      fireEvent.click(screen.getByRole("button", { name: "Run" }));
      expect(onRun).toHaveBeenCalledWith("ls -la");
    });

    it("pasting \"!command\" into a terminal already open doesn't run it with a second \"!\"", () => {
      const onRun = vi.fn();
      render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} onRun={onRun} />);
      const box = screen.getByPlaceholderText("Ask Claude…");
      fireEvent.change(box, { target: { value: "!" } });
      fireEvent.change(box, { target: { value: "!ls -la" } });
      expect(box).toHaveValue("ls -la");
      fireEvent.click(screen.getByRole("button", { name: "Run" }));
      expect(onRun).toHaveBeenCalledWith("ls -la");
    });

    it("is a plain \"!\" without a way to run commands", () => {
      const onSend = vi.fn();
      const { container } = render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} />);
      const box = screen.getByPlaceholderText("Ask Claude…");
      fireEvent.change(box, { target: { value: "!important" } });
      expect(container.querySelector(".composer-box")).not.toHaveClass("terminal");
      fireEvent.keyDown(box, { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith("!important", expect.anything());
    });
  });

  describe("big pastes", () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");
    // fireEvent returns false when the page cancelled the event: the paste isn't left to the browser.
    const paste = (box: HTMLElement, text: string) => !fireEvent.paste(box, { clipboardData: { getData: () => text } });
    const box = () => screen.getByPlaceholderText("Ask Claude…") as HTMLTextAreaElement;

    it("goes in as a placeholder and is sent in full, while a small paste is left to the browser", () => {
      const onSend = vi.fn();
      render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} />);
      expect(paste(box(), lines(5))).toBe(false);
      expect(paste(box(), lines(40))).toBe(true);
      expect(box()).toHaveValue("[Pasted text #1 · 40 lines]");
      fireEvent.keyDown(box(), { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith(lines(40), expect.anything());
      expect(box()).toHaveValue("");
    });

    it("goes where the caret is, between what you typed, and each paste has its own number", () => {
      const onSend = vi.fn();
      render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} />);
      fireEvent.change(box(), { target: { value: "why does\nfail?" } });
      box().setSelectionRange(8, 8);
      paste(box(), lines(8));
      expect(box()).toHaveValue("why does[Pasted text #1 · 8 lines]\nfail?");
      box().setSelectionRange(box().value.length, box().value.length);
      paste(box(), `${lines(7)}\r\nwindows`);
      expect(box().value.endsWith("fail?[Pasted text #2 · 8 lines]")).toBe(true);
      fireEvent.keyDown(box(), { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith(`why does${lines(8)}\nfail?${lines(7)}\nwindows`, expect.anything());
    });

    it("is taken away whole by Backspace right after it, and then isn't sent", () => {
      const onSend = vi.fn();
      render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} />);
      fireEvent.change(box(), { target: { value: "see " } });
      box().setSelectionRange(4, 4);
      paste(box(), lines(9));
      fireEvent.keyDown(box(), { key: "Backspace" });
      expect(box()).toHaveValue("see ");
      fireEvent.keyDown(box(), { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith("see", expect.anything());
    });

    it("is kept with the draft, so a box opened again has the placeholder and still sends the text", () => {
      const save = vi.fn();
      const first = render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} draft={{ initial: "", save }} />);
      paste(box(), lines(12));
      const saved = save.mock.calls[save.mock.calls.length - 1][0] as string;
      expect(saved).toContain("[Pasted text #1 · 12 lines]");
      first.unmount();
      const onSend = vi.fn();
      render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} draft={{ initial: saved, save }} />);
      expect(box()).toHaveValue("[Pasted text #1 · 12 lines]");
      fireEvent.keyDown(box(), { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith(lines(12), expect.anything());
    });

    it("is queued in full while Claude works", () => {
      const set = vi.fn();
      render(<MessageInput status="running" holds onSend={() => {}} onStop={() => {}} queue={{ items: [], set }} />);
      const queueBox = screen.getByPlaceholderText("Queue a message…");
      paste(queueBox, lines(10));
      fireEvent.keyDown(queueBox, { key: "Enter" });
      expect(set).toHaveBeenCalledWith([lines(10)]);
    });

    it("is queued as its placeholder, and Stop puts the placeholder back, still sent in full", () => {
      const onSend = vi.fn();
      const onStop = vi.fn();
      const { rerender } = render(<MessageInput status="running" holds onSend={onSend} onStop={onStop} />);
      const queueBox = screen.getByPlaceholderText("Queue a message…") as HTMLTextAreaElement;
      paste(queueBox, lines(10));
      fireEvent.keyDown(queueBox, { key: "Enter" });
      expect(screen.getByText("[Pasted text #1 · 10 lines]")).toBeInTheDocument();
      // A paste while the first waits gets a number of its own.
      paste(queueBox, lines(8));
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      expect(onStop).toHaveBeenCalled();
      expect(queueBox).toHaveValue("[Pasted text #1 · 10 lines]\n\n[Pasted text #2 · 8 lines]");
      rerender(<MessageInput status="idle" onSend={onSend} onStop={onStop} />);
      fireEvent.keyDown(box(), { key: "Enter" });
      expect(onSend).toHaveBeenCalledWith(`${lines(10)}\n\n${lines(8)}`, expect.anything());
    });

    it("is not made in a shell command", () => {
      render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} onRun={() => {}} />);
      fireEvent.change(box(), { target: { value: "!echo " } });
      const command = screen.getByLabelText("Shell command");
      expect(paste(command, lines(20))).toBe(false);
    });
  });
});

describe("recalling earlier prompts", () => {
  const entries = ["first prompt", "second prompt"];
  const field = () => screen.getByPlaceholderText("Ask Claude…") as HTMLTextAreaElement;

  it("recalls the newest prompt with ↑ in an empty box, then older ones, and ↓ goes forward again", () => {
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} history={{ entries, remember: () => {} }} />);
    const box = field();
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("second prompt");
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("first prompt");
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("first prompt");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box).toHaveValue("second prompt");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box).toHaveValue("");
  });

  it("recalls with the caret at the start of the box, but not from the middle of the text", () => {
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} history={{ entries, remember: () => {} }} />);
    const box = field();
    fireEvent.change(box, { target: { value: "half a sentence" } });
    box.setSelectionRange(4, 4);
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("half a sentence");
    box.setSelectionRange(0, 0);
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("second prompt");
  });

  it("gives back what was being typed on Escape, and ↓ past the newest", () => {
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} history={{ entries, remember: () => {} }} />);
    const box = field();
    fireEvent.change(box, { target: { value: "draft" } });
    box.setSelectionRange(0, 0);
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("second prompt");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box).toHaveValue("draft");
    box.setSelectionRange(0, 0);
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box).toHaveValue("draft");
  });

  it("ends the recall once the recalled text is changed", () => {
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} history={{ entries, remember: () => {} }} />);
    const box = field();
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.change(box, { target: { value: "second prompt, edited" } });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box).toHaveValue("second prompt, edited");
  });

  it("keeps a recalled prompt's paste placeholder, and sends its text in full", () => {
    const big = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join("\n");
    const onSend = vi.fn();
    const kept = encodeDraft(`see ${placeholder(1, big)}`, { 1: big });
    render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} history={{ entries: [kept], remember: () => {} }} />);
    const box = field();
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("see [Pasted text #1 · 8 lines]");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith(`see ${big}`, expect.anything());
  });

  it("remembers a sent prompt, so ↑ brings it back", () => {
    const remembered: string[] = [];
    const onSend = vi.fn();
    const { rerender } = render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} history={{ entries: [], remember: (e) => remembered.push(e) }} />);
    fireEvent.change(field(), { target: { value: "ship it" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(remembered).toEqual(["ship it"]);
    rerender(<MessageInput status="idle" onSend={onSend} onStop={() => {}} history={{ entries: remembered, remember: () => {} }} />);
    fireEvent.keyDown(field(), { key: "ArrowUp" });
    expect(field()).toHaveValue("ship it");
  });

  it("leaves ↑ to the slash menu while it's open", () => {
    render(
      <MessageInput
        status="idle"
        onSend={() => {}}
        onStop={() => {}}
        commands={[{ name: "context", description: "Show context", argument_hint: "" }, { name: "clear", description: "Clear", argument_hint: "" }]}
        history={{ entries, remember: () => {} }}
      />,
    );
    const box = field();
    fireEvent.change(box, { target: { value: "/" } });
    box.setSelectionRange(0, 0);
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("/");
  });

  it("doesn't recall into a shell command (a ! box)", () => {
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} onRun={() => {}} history={{ entries, remember: () => {} }} />);
    const box = field();
    fireEvent.change(box, { target: { value: "!" } });
    box.setSelectionRange(0, 0);
    fireEvent.keyDown(box, { key: "ArrowUp" });
    expect(box).toHaveValue("");
  });
});

describe("the queue", () => {
  it("takes a queued message back into the box to edit, out of the queue", () => {
    const set = vi.fn();
    render(<MessageInput status="running" holds onSend={() => {}} onStop={() => {}} queue={{ items: ["first", "second"], set }} />);
    fireEvent.click(screen.getByRole("button", { name: "second" }));
    expect(set).toHaveBeenCalledWith(["first"]);
    expect(screen.getByRole("textbox", { name: "Message to Claude" })).toHaveValue("second");
  });

  it("stops and sends a queued message: it goes first, and the turn is stopped rather than the queue emptied", () => {
    const set = vi.fn();
    const onStop = vi.fn();
    render(<MessageInput status="running" holds onSend={() => {}} onStop={onStop} queue={{ items: ["first", "second"], set }} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Stop and send" })[1]);
    expect(set).toHaveBeenCalledWith(["second", "first"]);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("sends it straight away when Claude isn't running", () => {
    const set = vi.fn();
    const onSend = vi.fn();
    render(<MessageInput status="idle" onSend={onSend} onStop={() => {}} queue={{ items: ["first"], set }} />);
    fireEvent.click(screen.getByRole("button", { name: "Send now" }));
    expect(set).toHaveBeenCalledWith([]);
    expect(onSend).toHaveBeenCalledWith("first");
  });
});
