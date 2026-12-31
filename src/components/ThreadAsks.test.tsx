import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AskCard } from "../lib/threads";
import { ThreadAsks, shownWay } from "./ThreadAsks";

afterEach(cleanup);

const card = (kind: AskCard["kind"], slot: string): AskCard => ({ key: `${kind}:${slot}`, kind, slot, name: slot.toUpperCase(), text: `${slot} words`, action: kind === "question" ? "Answer" : "Look" });

const stack = (cards: AskCard[]) => <ThreadAsks cards={cards} onAnswer={() => {}} onOpen={() => {}} />;

describe("the stack of ask cards", () => {
  it("stays on the card the user is on when an earlier one is answered", () => {
    const q = card("question", "w2");
    const m = card("merge", "w1");
    const f = card("failed", "w3");
    const { rerender } = render(stack([q, m, f]));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("region").textContent).toContain("W1 · Ready to merge");
    rerender(stack([m, f]));
    expect(screen.getByRole("region").textContent).toContain("W1 · Ready to merge");
    expect(screen.getByRole("region").textContent).toContain("1 of 2");
  });

  it("stays on it when a new ask arrives before it", () => {
    const m = card("merge", "w1");
    const f = card("failed", "w3");
    const { rerender } = render(stack([m, f]));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    rerender(stack([card("question", "w2"), m, f]));
    expect(screen.getByRole("region").textContent).toContain("W3 · Stopped");
    expect(screen.getByRole("region").textContent).toContain("3 of 3");
  });

  it("shows the nearest card when the one on show goes", () => {
    const [a, b, c] = [card("question", "w1"), card("question", "w2"), card("question", "w3")];
    const { rerender } = render(stack([a, b, c]));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    rerender(stack([a, c]));
    expect(screen.getByRole("region").textContent).toContain("W3 asks");
    rerender(stack([a]));
    expect(screen.getByRole("region").textContent).toContain("W1 asks");
  });

  it("is one line when its words are cut short, and opens to all of them", () => {
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(60);
    const seen = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(18);
    try {
      const { rerender } = render(stack([card("merge", "w1")]));
      const more = screen.getByRole("button", { name: "Show all of it" });
      expect(more).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(more);
      expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
      // Look stays in reach, open or not, and a press on the words closes it again.
      expect(screen.getByRole("button", { name: "Look" })).toBeInTheDocument();
      fireEvent.click(screen.getByText("w1 words"));
      expect(screen.getByRole("button", { name: "Show all of it" })).toBeInTheDocument();
      // The next card starts as one line.
      fireEvent.click(screen.getByText("w1 words"));
      rerender(stack([card("failed", "w3")]));
      expect(screen.getByRole("button", { name: "Show all of it" })).toBeInTheDocument();
    } finally {
      tall.mockRestore();
      seen.mockRestore();
    }
  });

  it("has nothing to open when all its words fit", () => {
    render(stack([card("merge", "w1")]));
    expect(screen.queryByRole("button", { name: "Show all of it" })).toBeNull();
  });

  it("stays on the first card too when a new ask arrives ahead of it, without an arrow ever pressed", () => {
    const m = card("merge", "w1");
    const { rerender } = render(stack([m]));
    rerender(stack([card("question", "w2"), m]));
    expect(screen.getByRole("region").textContent).toContain("W1 · Ready to merge");
    expect(screen.getByRole("region").textContent).toContain("2 of 2");
  });

  it("keeps following the card through one removal after another", () => {
    const [a, b, c, d] = [card("question", "w1"), card("question", "w2"), card("question", "w3"), card("question", "w4")];
    const { rerender } = render(stack([a, b, c, d]));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    // b goes: its neighbour c shows. Then a goes: c is still the one on show, not d.
    rerender(stack([a, c, d]));
    expect(screen.getByRole("region").textContent).toContain("W3 asks");
    rerender(stack([c, d]));
    expect(screen.getByRole("region").textContent).toContain("W3 asks");
    expect(screen.getByRole("region").textContent).toContain("1 of 2");
  });
});

describe("ThreadAsks motion", () => {
  const card = (key: string): AskCard => ({ key, slot: key, name: key, kind: "question", text: `${key}?`, action: "Answer" });

  it("says which way the stack went, and rises for anything else", () => {
    expect(shownWay(0, 1, 3)).toBe("next");
    expect(shownWay(2, 1, 3)).toBe("prev");
    expect(shownWay(1, 1, 3)).toBe("rise");
    expect(shownWay(0, 0, 1)).toBe("rise");
  });

  it("slides the words in from the side the user went, and keeps that while the card stays", () => {
    const cards = [card("a"), card("b")];
    const { rerender } = render(<ThreadAsks cards={cards} onAnswer={() => {}} onOpen={() => {}} />);
    expect(document.querySelector(".ask-text")?.className).toContain("rise");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(document.querySelector(".ask-text")?.className).toContain("next");
    // A redraw with the same card on show must not change the class (that would play the slide again).
    rerender(<ThreadAsks cards={[...cards]} onAnswer={() => {}} onOpen={() => {}} />);
    expect(document.querySelector(".ask-text")?.className).toContain("next");
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(document.querySelector(".ask-text")?.className).toContain("prev");
  });
});
