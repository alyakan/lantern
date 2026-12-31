import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { initialState, reducer } from "../store";
import type { HighlightCard } from "../types";
import { ChatStream } from "./ChatStream";

const card: HighlightCard = {
  headline: "The release is ready, once you say so.",
  lines: [
    { kind: "ask", text: "Publish version 2.4 now?" },
    { kind: "problem", text: "Not tried on a real phone yet" },
    { kind: "point", text: "Login form: merged, all 48 tests pass" },
    { kind: "point", text: "API: docs \u2014 3 pages fixed" },
    { kind: "point", text: "Somebody else: tidied up" },
  ],
};
const slots: Record<string, string> = { "Login form": "w1", "API: docs": "w2" };

function draw(coordinator: boolean, c: HighlightCard | undefined = card, text = "Everything is in, in **full**.") {
  const onOpenThread = vi.fn();
  render(
    <ChatStream
      items={[{ type: "assistant", id: "a", text, card: c }]}
      folder={null}
      onDecide={() => {}}
      onOpenFile={() => {}}
      threadNamed={(n) => slots[n] ?? null}
      onOpenThread={onOpenThread}
      coordinator={coordinator}
    />,
  );
  return onOpenThread;
}

describe("a coordinator's update", () => {
  it("shows what is done and what needs you, and the words on a click", () => {
    draw(true);
    expect(screen.getByText(card.headline)).toBeInTheDocument();
    const needs = within(screen.getByRole("region", { name: "Needs you" }));
    expect(needs.getAllByRole("listitem")).toHaveLength(2);
    expect(needs.getByRole("img", { name: "Still open" })).toBeInTheDocument();
    expect(screen.queryByText("full")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("full")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide details" }));
    expect(screen.queryByText("full")).toBeNull();
  });

  it("a line opens the thread whose name it starts with, a colon in the name too", () => {
    const open = draw(true);
    const done = within(screen.getByRole("region", { name: "Done" }));
    fireEvent.click(done.getByRole("button", { name: /Login form/ }));
    fireEvent.click(done.getByRole("button", { name: /API: docs/ }));
    expect(open.mock.calls).toEqual([["w1"], ["w2"]]);
    expect(done.getByText(/Somebody else: tidied up/).closest("button")).toBeNull();
  });

  it("commits are left to the details", () => {
    draw(true, { headline: "In.", lines: [{ kind: "point", text: "Login form: merged as 4a21dedb, all 48 tests pass" }] });
    expect(screen.getByRole("button", { name: /Login form/ })).toHaveTextContent("Login form merged, all 48 tests pass");
    cleanup();
    draw(true, { headline: "In.", lines: [{ kind: "point", text: "merged as 4a21dedb" }] }, "");
    expect(screen.getByText(/4a21dedb/)).toBeInTheDocument();
  });

  it("with only problems left, says they are still open", () => {
    draw(true, { headline: "Nearly.", lines: [{ kind: "problem", text: "One test fails" }] });
    expect(screen.getByRole("region", { name: "Still open" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
  });

  // The same words as the phone's UpdateTests.swift.
  it.each(["", "  ", "none", "None.", "N/A", "n/a", "-", "\u2014", "none \u2014 everything is merged", "N/A - nothing to test", "API: docs: none"])("a question or a to-do that says %j is not one", (text) => {
    draw(true, { headline: "In.", lines: [{ kind: "ask", text }, { kind: "todo", text }, { kind: "problem", text: "Docs not checked" }, { kind: "point", text: "Merged" }] });
    expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Still open" })).getAllByRole("listitem")).toHaveLength(1);
    cleanup();
    draw(true, { headline: "In.", lines: [{ kind: "ask", text }, { kind: "point", text: "Merged" }] });
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["Done"]);
  });

  it.each(["None of the tests pass, look?", "Nonetheless, publish?", "n/a shows on the phone, fix it?", "-2 GB is left, clear the cache?", "None-interactive mode, keep it?"])("%j is still a question", (text) => {
    draw(true, { headline: "In.", lines: [{ kind: "ask", text }] });
    expect(within(screen.getByRole("region", { name: "Needs you" })).getByText(text)).toBeInTheDocument();
  });

  it("any other chat's reply is its words", () => {
    draw(false);
    expect(screen.queryByText(card.headline)).toBeNull();
    expect(screen.getByText("full")).toBeInTheDocument();
  });

  it("a card whose words haven't come yet", () => {
    draw(true, card, "");
    expect(screen.getByText(card.headline)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Details" })).toBeNull();
    cleanup();
    draw(false, card, "");
    expect(document.querySelector(".msg.assistant")).toBeNull();
  });

  it("the card comes before the words, and stays with them", () => {
    let s = reducer(initialState, { type: "ui_event", event: { kind: "highlights", block_id: "b", card } });
    expect(s.items).toEqual([{ type: "assistant", id: "b", text: "", card }]);
    s = reducer(s, { type: "ui_event", event: { kind: "text_delta", parent: null, block_id: "b", text: "Hi" } });
    s = reducer(s, { type: "ui_event", event: { kind: "assistant_text", parent: null, block_id: "b", text: "Hi there" } });
    expect(s.items).toEqual([{ type: "assistant", id: "b", text: "Hi there", card }]);
  });
});
