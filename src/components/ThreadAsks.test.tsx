import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeAskOf, type AskCard } from "../lib/threads";
import type { MergeProposal } from "../store";
import { ThreadAsks, shownWay } from "./ThreadAsks";

// The sheet itself has its own tests; here only whether it stays.
vi.mock("./ThreadHeader", () => ({
  ReadyToMergeHost: ({ proposal, onClose }: { proposal: MergeProposal; onClose: () => void }) => (
    <div role="dialog" aria-label={`Ready to merge ${proposal.worker}`}>
      <span>status: {proposal.status}</span>
      <button type="button" onClick={onClose}>
        Close sheet
      </button>
    </div>
  ),
}));

afterEach(cleanup);

const proposal = (worker: string): MergeProposal => ({ worker, name: worker, branch: `lantern/${worker}`, into: "main", summary: "", commits: 1, files: [], uncommitted: 0, loose: [], status: "open", problem: null, attempts: 0 });
const card = (kind: AskCard["kind"], slot: string): AskCard => ({ key: `${kind}:${slot}`, kind, slot, name: slot.toUpperCase(), text: `${slot} words`, action: kind === "question" ? "Answer" : kind === "merge" ? "Merge…" : "Look", proposal: kind === "merge" ? proposal(slot) : null });

const stack = (cards: AskCard[], proposals: MergeProposal[] = []) => <ThreadAsks cards={cards} proposals={proposals} onAnswer={() => {}} onOpen={() => {}} />;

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

  it("keeps the merge sheet open after its card is gone, until the user closes it", () => {
    const m = mergeAskOf(proposal("w1"), "Login form");
    const { rerender } = render(stack([m]));
    fireEvent.click(within(screen.getByRole("region")).getByRole("button", { name: "Merge…" }));
    expect(screen.getByRole("dialog", { name: "Ready to merge w1" })).toBeTruthy();
    // The proposal is no longer open once merged: no card, and the sheet with the outcome is still there.
    rerender(stack([]));
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Ready to merge w1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close sheet" }));
    expect(screen.queryByRole("dialog")).toBeNull();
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

  it("gives the open sheet the proposal as it is now, so the merge's outcome shows in it", () => {
    const m = mergeAskOf(proposal("w1"), "Login form");
    const { rerender } = render(stack([m], [proposal("w1")]));
    fireEvent.click(within(screen.getByRole("region")).getByRole("button", { name: "Merge…" }));
    expect(screen.getByRole("dialog").textContent).toContain("status: open");
    rerender(stack([], [{ ...proposal("w1"), status: "merged" } as MergeProposal]));
    expect(screen.getByRole("dialog").textContent).toContain("status: merged");
  });
});

describe("ThreadAsks motion", () => {
  const card = (key: string): AskCard => ({ key, slot: key, name: key, kind: "question", text: `${key}?`, action: "Answer", proposal: null });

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
