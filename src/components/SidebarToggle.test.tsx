import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SidebarToggle } from "./SidebarToggle";

describe("the sidebar's button", () => {
  it("says what pressing it does, with its shortcut", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<SidebarToggle state="shown" needs={0} onToggle={onToggle} />);
    const button = screen.getByRole("button", { name: "Hide sidebar" });
    expect(button.getAttribute("title")).toBe("Hide sidebar (⌃⌘S)");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(<SidebarToggle state="hidden" needs={0} onToggle={onToggle} />);
    expect(screen.getByRole("button", { name: "Show sidebar" })).toBe(button);
    rerender(<SidebarToggle state="peek" needs={0} onToggle={onToggle} />);
    expect(screen.getByRole("button", { name: "Keep sidebar open" })).toBe(button);
  });

  it("is the same bare icon in every state, and says whether the card is there to stay", () => {
    const { rerender } = render(<SidebarToggle state="shown" needs={0} onToggle={() => {}} />);
    const button = screen.getByRole("button");
    expect(button).toHaveAttribute("aria-expanded", "true");
    const look = button.className;
    for (const state of ["hidden", "peek"] as const) {
      rerender(<SidebarToggle state={state} needs={0} onToggle={() => {}} />);
      expect(button).toHaveAttribute("aria-expanded", "false");
      expect(button.className).toBe(look);
    }
  });

  it("is badged with how many chats need you, only while the sidebar is away", () => {
    const { rerender } = render(<SidebarToggle state="hidden" needs={1} onToggle={() => {}} />);
    expect(screen.getByRole("button", { name: "Show sidebar, 1 chat needs you" })).toHaveTextContent("1");
    rerender(<SidebarToggle state="hidden" needs={2} onToggle={() => {}} />);
    expect(screen.getByRole("button", { name: "Show sidebar, 2 chats need you" })).toHaveTextContent("2");
    // Slid in, the badge is still there, so it is still said.
    rerender(<SidebarToggle state="peek" needs={2} onToggle={() => {}} />);
    expect(screen.getByRole("button", { name: "Keep sidebar open, 2 chats need you" })).toHaveTextContent("2");
    // Shown, its rows say who needs you already.
    rerender(<SidebarToggle state="shown" needs={2} onToggle={() => {}} />);
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toHaveTextContent("");
  });
});
