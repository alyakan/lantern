import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FromLead } from "./FromLead";

const at = (el: Element, top: number) => vi.spyOn(el, "getBoundingClientRect").mockReturnValue({ top } as DOMRect);

describe("the coordinator's brief in a thread beside its chat", () => {
  // (jsdom sizes nothing: an observer that reports as soon as it observes.)
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private told: () => void) {}
        observe() {
          this.told();
        }
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is brought back to its start when opening it sent the chat past it", () => {
    render(
      <div className="chat">
        <FromLead text="Build the form." />
      </div>,
    );
    const chat = document.querySelector<HTMLElement>(".chat")!;
    const line = screen.getByRole("button", { name: "From coordinator" });
    at(chat, 100);
    at(line, -200);
    chat.scrollTop = 500;
    fireEvent.click(line);
    expect(chat.scrollTop).toBe(192);
  });

  it("leaves the chat where it is while its start is in view", () => {
    render(
      <div className="chat">
        <FromLead text="Build the form." />
      </div>,
    );
    const chat = document.querySelector<HTMLElement>(".chat")!;
    const line = screen.getByRole("button", { name: "From coordinator" });
    at(chat, 100);
    at(line, 140);
    chat.scrollTop = 500;
    fireEvent.click(line);
    expect(chat.scrollTop).toBe(500);
  });
});
