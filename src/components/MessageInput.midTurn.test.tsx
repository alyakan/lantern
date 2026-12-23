import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageInput } from "./MessageInput";

const type = (box: HTMLElement, value: string) => {
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: "Enter" });
};

describe("a message typed while Claude works", () => {
  it("goes to Claude at once, and isn't queued", () => {
    const onSend = vi.fn();
    const set = vi.fn();
    render(<MessageInput status="running" onSend={onSend} onStop={() => {}} queue={{ items: [], set }} />);
    const box = screen.getByPlaceholderText("Add a message…");
    type(box, " and add tests ");
    expect(onSend).toHaveBeenCalledWith("and add tests", expect.anything());
    expect(set).not.toHaveBeenCalled();
    expect(box).toHaveValue("");
    expect(screen.queryByLabelText("Queued messages")).toBeNull();
  });

  it("goes on ⌘Enter too", () => {
    const onSend = vi.fn();
    const sendAndNext = vi.fn();
    render(<MessageInput status="running" onSend={onSend} onStop={() => {}} sendAndNext={sendAndNext} />);
    const box = screen.getByPlaceholderText("Add a message…");
    fireEvent.change(box, { target: { value: "rename it" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    expect(onSend).toHaveBeenCalledWith("rename it", expect.anything());
    expect(sendAndNext).not.toHaveBeenCalled();
  });

  it("is queued when it is a command: that is a turn of its own", () => {
    const onSend = vi.fn();
    const set = vi.fn();
    render(<MessageInput status="running" onSend={onSend} onStop={() => {}} queue={{ items: [], set }} />);
    type(screen.getByPlaceholderText("Add a message…"), "/compact");
    expect(set).toHaveBeenCalledWith(["/compact"]);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("isn't brought back by Stop: it has gone", () => {
    const onStop = vi.fn();
    render(<MessageInput status="running" onSend={() => {}} onStop={onStop} />);
    const box = screen.getByPlaceholderText("Add a message…");
    type(box, "and add tests");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalled();
    expect(box).toHaveValue("");
  });
});

describe("a held message's row", () => {
  const held = (status: "idle" | "ended", onSend = () => {}) => render(<MessageInput status={status} onSend={onSend} onStop={() => {}} queue={{ items: ["first"], set: () => {} }} />);

  it("offers Send now once Claude is free: there is nothing to stop", () => {
    const onSend = vi.fn();
    held("idle", onSend);
    expect(screen.queryByRole("button", { name: "Stop and send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send now" }));
    expect(onSend).toHaveBeenCalledWith("first");
  });

  it("says it goes when the turn ends, unless a restart sends it", () => {
    held("idle");
    expect(screen.getByText("Queued")).toHaveAttribute("title", "Sent when the next turn ends");
    cleanup();
    held("ended");
    expect(screen.getByText("Queued")).toHaveAttribute("title", "Sent when the next turn ends");
    cleanup();
    render(<MessageInput status="running" onSend={() => {}} onStop={() => {}} queue={{ items: ["first"], set: () => {} }} />);
    expect(screen.getByText("Queued")).toHaveAttribute("title", "Sent when the turn ends");
  });

  it("says what it waits for when that is not a turn's end", () => {
    render(<MessageInput status="idle" onSend={() => {}} onStop={() => {}} queue={{ items: ["first"], set: () => {}, heldUntil: "Sent after you resume" }} />);
    expect(screen.getByText("Queued")).toHaveAttribute("title", "Sent after you resume");
  });

  it("is held until restart after a crash that sends it again, with nothing to send it with", () => {
    render(<MessageInput status="ended" onSend={() => {}} onStop={() => {}} queue={{ items: ["first"], set: () => {}, resend: ["first"] }} />);
    expect(screen.getByText("Held until restart")).toHaveAttribute("title", "Sent once Claude is restarted");
    expect(screen.queryByRole("button", { name: /^(Send now|Stop and send)$/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove queued message" })).toBeInTheDocument();
  });
});

describe("a held click's row", () => {
  const clicked = (status: "idle" | "running", over: Partial<NonNullable<Parameters<typeof MessageInput>[0]["queue"]>> = {}, onSend = vi.fn(), onStop = () => {}) => {
    const queue = { items: ["summarize it", "and docs"], set: vi.fn(), clicks: ["summarize it"], sendClick: vi.fn(), ...over };
    render(<MessageInput status={status} onSend={onSend} onStop={onStop} queue={queue} />);
    return { queue, onSend };
  };

  it("sends as a click, not as what was typed", () => {
    const { queue, onSend } = clicked("idle");
    fireEvent.click(screen.getAllByRole("button", { name: "Send now" })[0]);
    expect(queue.sendClick).toHaveBeenCalledWith("summarize it");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("isn't offered to the box, by Edit or by Stop: only what was typed is", () => {
    const { queue } = clicked("running");
    expect(screen.queryByRole("button", { name: "summarize it" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("textbox")).toHaveValue("and docs");
    expect(queue.set).toHaveBeenCalledWith([]);
  });
});
