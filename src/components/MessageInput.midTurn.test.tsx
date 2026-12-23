import { fireEvent, render, screen } from "@testing-library/react";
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

  it("is held until restart after a crash, with nothing to send it with", () => {
    held("ended");
    expect(screen.getByText("Held until restart")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Send now|Stop and send)$/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove queued message" })).toBeInTheDocument();
  });
});
