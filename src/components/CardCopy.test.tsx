import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatItem } from "../store";
import { PermissionCard } from "./PermissionCard";
import { ThreadAsks } from "./ThreadAsks";

type Item = Extract<ChatItem, { type: "permission" }>;

const writeText = vi.fn(() => Promise.resolve());
beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  window.getSelection()?.removeAllRanges();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ask = (toolName: string, input: unknown, more: Partial<Item> = {}): Item => ({ type: "permission", id: "p1", toolName, input, decision: null, ...more }) as Item;
const question = ask("AskUserQuestion", {
  questions: [{ question: "Which database?", header: "Store", multiSelect: false, options: [{ label: "SQLite", description: "One file." }, { label: "Postgres", description: "" }] }],
});
const whole = "Which database?\n- SQLite: One file.\n- Postgres";
const bash = ask("Bash", { command: "npm test", description: "Run the tests" });

const card = (item: Item, docked = false) => {
  const onDecide = vi.fn();
  render(<PermissionCard item={item} onDecide={onDecide} docked={docked} />);
  return onDecide;
};
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));
const rightClick = (on: Element) => {
  fireEvent.mouseDown(on, { button: 2 });
  return fireEvent.contextMenu(on);
};
const choose = (label: string) => act(async () => fireEvent.click(screen.getByRole("menuitem", { name: label })));
const select = (node: Node) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
};

describe("a question card", () => {
  it("copies whole from its head, without answering", async () => {
    const onDecide = card(question);
    await press("Copy question");
    expect(writeText).toHaveBeenCalledWith(whole);
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getAllByRole("radio").map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "false"]);
  });

  it("offers the option and the question on a right-click of an option, picking nothing", async () => {
    const onDecide = card(question);
    expect(rightClick(screen.getByText("One file."))).toBe(false);
    await choose("Copy option");
    expect(writeText).toHaveBeenLastCalledWith("SQLite: One file.");
    rightClick(screen.getByText("Which database?"));
    expect(screen.queryByRole("menuitem", { name: "Copy option" })).toBeNull();
    await choose("Copy question");
    expect(writeText).toHaveBeenLastCalledWith(whole);
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getAllByRole("radio").every((r) => r.getAttribute("aria-checked") === "false")).toBe(true);
  });

  it("leaves the system's menu over selected words", () => {
    card(question);
    const words = screen.getByText("Which database?");
    select(words);
    expect(rightClick(words)).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("takes no number for an answer while its menu is open", () => {
    card(question);
    rightClick(screen.getByText("Which database?"));
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Copy question" }), { key: "1" });
    expect(screen.getAllByRole("radio")[0]).toHaveAttribute("aria-checked", "false");
  });

  it("still copies once answered", async () => {
    card({ ...question, decision: "allowed", note: "Store: SQLite" } as Item);
    rightClick(screen.getByText("✓ Answered"));
    await choose("Copy question");
    expect(writeText).toHaveBeenCalledWith(whole);
  });
});

describe("an approval card", () => {
  it("copies the command from its head, without allowing it", async () => {
    const onDecide = card(bash, true);
    expect(document.activeElement).toBe(document.body);
    await press("Copy request");
    expect(writeText).toHaveBeenCalledWith("Claude wants to run\nnpm test\nRun the tests");
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("closes its menu on Escape, which is used up there and denies nothing", () => {
    const onDecide = card(bash, true);
    rightClick(screen.getByText("npm test"));
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => void screen.getByRole("menuitem", { name: "Copy request" }).dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("leaves the system's menu in the note field", () => {
    card(ask("Approval", { action: "Push v1.2.0", details: "git push origin v1.2.0" }));
    expect(rightClick(screen.getByPlaceholderText(/note/))).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("copies an approval in full, and again once answered", async () => {
    card(ask("Approval", { action: "Push v1.2.0", details: "git push origin v1.2.0\nStarts the build." }));
    await press("Copy request");
    expect(writeText).toHaveBeenLastCalledWith("Push v1.2.0\ngit push origin v1.2.0\nStarts the build.");
    cleanup();
    card(ask("Bash", { command: "echo one\necho two" }, { decision: "allowed" }));
    rightClick(screen.getByText("✓ Allowed"));
    await choose("Copy request");
    expect(writeText).toHaveBeenLastCalledWith("Claude wants to run\necho one\necho two");
  });

  it.each([
    ["a plan", ask("ExitPlanMode", { plan: "1. Do it" }), "Claude's plan\n1. Do it"],
    ["a bug to reproduce", ask("Reproduce", { steps: "Open it" }), "Reproduce the bug\nOpen it"],
    ["versions", ask("Variations", { title: "Home", variations: [{ label: "A" }, { label: "B" }] }), "Pick a version\nHome\n- A\n- B"],
  ])("has Copy in its head: %s", async (_, item, text) => {
    card(item);
    await press("Copy request");
    expect(writeText).toHaveBeenCalledWith(text);
  });
});

describe("a thread's card over the box", () => {
  it("copies who asks and the words on a right-click, without opening it", async () => {
    const onAnswer = vi.fn();
    render(<ThreadAsks cards={[{ key: "q", kind: "question", slot: "w1", name: "Ship card", text: "Keep the badge?", action: "Answer", proposal: null }]} onAnswer={onAnswer} onOpen={onAnswer} />);
    rightClick(screen.getByText("Keep the badge?"));
    await choose("Copy question");
    expect(writeText).toHaveBeenCalledWith("Ship card asks\nKeep the badge?");
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
