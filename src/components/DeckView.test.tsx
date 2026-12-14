import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { initialState, type ChatItem, type State } from "../store";
import type { Flavour } from "../lib/flavour";
import { StepsView } from "./StepsView";
import { rememberMarks } from "../lib/deck";

vi.mock("../api", () => ({ api: { userName: () => Promise.resolve("Ada Lovelace"), changeSummary: () => Promise.resolve([]), exportText: () => Promise.resolve(null) } }));

const turnEnd = (id: string): ChatItem => ({ type: "turn", id, isError: false, stopped: false, result: null, durationMs: 1, denied: 0 });
const PLAN = `# Plan deck — Phone reconnect after sleep
## Card 1 — Socket keeps its pairing
Reopening a socket reuses the pairing.
### Why
A fresh pairing would mean scanning the code again.
## Card 2 — Check the link on wake
Ping the Mac when the app wakes.
## Check 1 — What does the phone do when the ping fails?
A. Waits for the keep-alive timer
B. Opens a fresh socket, same pairing (right)
### Why
The pairing is kept.`;
const plan: ChatItem[] = [{ type: "user", id: "u1", text: "Reconnect the phone after sleep", turn: 0 }, { type: "assistant", id: "a1", text: PLAN }, turnEnd("t1")];
const state = (items: ChatItem[], extra: Partial<State> = {}): State => ({ ...initialState, folder: "/p", status: "idle", mode: "steps", items, ...extra });
const handlers = (flavour: Flavour | null = "build") => ({ onDecide: () => {}, onOpenFile: () => {}, onNext: vi.fn(), onSend: vi.fn(), flavour, onPickFlavour: vi.fn(), onPage: vi.fn() });
const nav = () => document.querySelector<HTMLElement>(".steps-nav")!;
const stage = () => document.querySelector<HTMLElement>('.step-page[aria-hidden="false"] .deck-stage')!;

describe("a deck", () => {
  // Unsent marks outlive the view (like review verdicts), so each test starts with none.
  beforeEach(() => rememberMarks("s1", {}));

  it("names Cards' stages, deals the first card, and lists every card beside it", () => {
    render(<StepsView state={state(plan)} {...handlers()} />);
    const names = [...document.querySelectorAll(".steps-phase-name")].map((n) => n.textContent);
    expect(names).toEqual(["Plan", "Build", "Done"]);
    expect(within(stage()).getByRole("heading", { name: "Socket keeps its pairing" })).toBeInTheDocument();
    expect(within(stage()).getByText("Reconnect the phone after sleep")).toBeInTheDocument();
    const strip = screen.getByRole("navigation", { name: "Plan deck" });
    expect(within(strip).getAllByRole("button").map((b) => b.getAttribute("title") ?? b.textContent)).toEqual(["Socket keeps its pairing", "Check the link on wake", "What does the phone do when the ping fails?", expect.stringContaining("The end of the deck")]);
  });

  it("flips a card to its back", () => {
    render(<StepsView state={state(plan)} {...handlers()} />);
    fireEvent.click(within(stage()).getByRole("button", { name: /Why this way/ }));
    expect(within(stage()).getByText("A fresh pairing would mean scanning the code again.")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: " " });
    expect(within(stage()).getByText("Reopening a socket reuses the pairing.")).toBeInTheDocument();
  });

  it("marks cards, picks a check's answer, and sends the whole deck once with how to build", () => {
    const h = handlers();
    render(<StepsView state={state(plan)} {...h} />);
    fireEvent.click(within(nav()).getByRole("button", { name: "Got it →" }));
    expect(within(stage()).getByRole("heading", { name: "Check the link on wake" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "y" });
    fireEvent.click(within(stage()).getByRole("radio", { name: /Waits for the keep-alive timer/ }));
    expect(within(stage()).getByText(/Not quite: it's B/)).toBeInTheDocument();
    fireEvent.click(within(nav()).getByRole("button", { name: "Next card →" }));
    expect(within(stage()).getByText("2 got it")).toBeInTheDocument();
    fireEvent.click(within(stage()).getByRole("radio", { name: /A card after each step/ }));
    fireEvent.click(within(nav()).getByRole("button", { name: "Lock plan & build →" }));
    expect(h.onNext).toHaveBeenCalledWith("Deck answers — Plan deck\nCard 1: Got it.\nCard 2: Got it.\nCheck 1: picked A (wrong).\nThen: lock the plan and build, a card after each step.");
  });

  it("keeps a change on its card and sends it instead of locking the plan", () => {
    const h = handlers();
    render(<StepsView state={state(plan)} {...h} />);
    fireEvent.click(within(nav()).getByRole("button", { name: "Change…" }));
    fireEvent.click(within(stage()).getByRole("button", { name: "Do it first" }));
    fireEvent.click(within(stage()).getByRole("button", { name: "Keep it on the card" }));
    // A change moves on, like Got it.
    expect(within(stage()).getByRole("heading", { name: "Check the link on wake" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "y" });
    fireEvent.keyDown(window, { key: "b" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(stage()).getByText(/Claude rewrites the cards you changed/)).toBeInTheDocument();
    fireEvent.click(within(nav()).getByRole("button", { name: "Send 1 change →" }));
    expect(h.onNext).toHaveBeenCalledWith("Deck answers — Plan deck\nCard 1: Change: Do it first.\nCard 2: Got it.\nCheck 1: picked B (right).");
  });

  it("can't be sent until every card has a mark", () => {
    render(<StepsView state={state(plan)} {...handlers()} />);
    fireEvent.click(screen.getByRole("button", { name: /The end of the deck/ }));
    expect(within(nav()).getByRole("button", { name: "Lock plan & build →" })).toBeDisabled();
    expect(within(nav()).getByText("3 cards still to mark")).toBeInTheDocument();
  });

  it("asks about a card from its back, and shows the answer there", () => {
    const h = handlers();
    const { rerender } = render(<StepsView state={state(plan)} {...h} />);
    fireEvent.click(within(stage()).getByRole("button", { name: /Why this way/ }));
    fireEvent.change(within(stage()).getByRole("textbox", { name: "Ask about this card" }), { target: { value: "What about a Mac that sleeps?" } });
    fireEvent.click(within(stage()).getByRole("button", { name: "Ask" }));
    expect(h.onSend).toHaveBeenCalledWith("About card 1 — Socket keeps its pairing: What about a Mac that sleeps?");
    const asked: ChatItem[] = [...plan, { type: "user", id: "u2", text: "About card 1 — Socket keeps its pairing: What about a Mac that sleeps?", turn: 1 }, { type: "assistant", id: "a2", text: "The Mac keeps the pairing too." }, turnEnd("t2")];
    rerender(<StepsView state={state(asked)} {...h} />);
    const asks = within(stage()).getByRole("region", { name: "You asked" });
    expect(within(asks).getByText("What about a Mac that sleeps?")).toBeInTheDocument();
    expect(within(asks).getByText("The Mac keeps the pairing too.")).toBeInTheDocument();
    // It stays on the deck's page, not a page of its own.
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument();
  });

  it("shows a sent deck's marks, and a rewritten deck keeps the unchanged cards' marks", () => {
    const answers = "Deck answers — Plan deck\nCard 1: Got it.\nCard 2: Change: Also cover a Mac that sleeps.\nCheck 1: picked B (right).";
    const revised = PLAN.replace("Check the link on wake", "Check the link on wake (changed)");
    const items: ChatItem[] = [...plan, { type: "user", id: "u2", text: answers, turn: 1 }, { type: "assistant", id: "a2", text: revised }, turnEnd("t2")];
    render(<StepsView state={state(items)} {...handlers()} />);
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument();
    // The deck opens on the card that changed, with the others still marked.
    expect(within(stage()).getByRole("heading", { name: "Check the link on wake" })).toBeInTheDocument();
    const strip = screen.getByRole("navigation", { name: "Plan deck" });
    expect(within(strip).getByText("2 of 3")).toBeInTheDocument();
  });

  it("goes on to the next deck once sent with no changes, and the sent one shows what went", () => {
    const answers = "Deck answers — Plan deck\nCard 1: Got it.\nCard 2: Got it.\nCheck 1: picked B (right).\nThen: lock the plan and build straight through.";
    const built = "# Built deck — Reconnect after sleep\n## Card 1 — Reopen keeps the pairing\nDone in socket.ts.";
    const items: ChatItem[] = [...plan, { type: "user", id: "u2", text: answers, turn: 1 }, { type: "assistant", id: "a2", text: built }, turnEnd("t2")];
    render(<StepsView state={state(items)} {...handlers()} />);
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent("Build");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Plan deck" })).getByText("Sent")).toBeInTheDocument();
  });

  it("agrees and rejects findings", () => {
    const h = handlers("review");
    const findings = "# Findings deck — Fix the wake ping\n## Card 1 — Ping never times out\nThe timeout is never armed.\nSeverity: should-fix\n## Card 2 — A name\nRename it.\nSeverity: nit";
    render(<StepsView state={state([{ type: "user", id: "u1", text: "Review it", turn: 0 }, { type: "assistant", id: "a1", text: findings }, turnEnd("t1")])} {...h} />);
    fireEvent.click(within(nav()).getByRole("button", { name: "Agree →" }));
    fireEvent.keyDown(window, { key: "r" });
    fireEvent.click(within(nav()).getByRole("button", { name: "Send the deck →" }));
    expect(h.onNext).toHaveBeenCalledWith("Deck answers — Findings deck\nCard 1: Agree.\nCard 2: Reject.");
  });
});
