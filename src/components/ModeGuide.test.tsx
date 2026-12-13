import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ModeGuide } from "./ModeGuide";
import { PermissionsMenu, WorkflowMenu } from "./ModeMenu";
import { StartScreen } from "./StartScreen";
import { ModeGuideContext } from "../lib/modeGuide";

describe("ModeGuide", () => {
  it("explains Codex Auto as sandbox review", () => {
    render(<ModeGuide open="auto" permissions="auto" workflow="chat" flavour={null} codex onClose={() => {}} />);
    expect(screen.getByText(/separate reviewer to decide sandbox approval requests/)).toBeInTheDocument();
    expect(screen.getByText(/sandbox and approval policy stay the same/)).toBeInTheDocument();
  });
  it("opens on a page, moves between modes and flavours, and switches to one", () => {
    const onUse = vi.fn();
    render(<ModeGuide open="review" permissions="ask" workflow="steps" flavour="review" onUse={onUse} onClose={() => {}} />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Review");
    expect(screen.getByText("You're in this flavour")).toBeInTheDocument();
    expect(screen.getByText(/rejected finding is dropped for good/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Debug/ }));
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Debug");
    fireEvent.click(screen.getByRole("button", { name: "Start Debug" }));
    expect(onUse).toHaveBeenLastCalledWith("debug");
    fireEvent.click(screen.getByRole("button", { name: /^Auto/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use Auto" }));
    expect(onUse).toHaveBeenLastCalledWith("auto");
    fireEvent.click(screen.getByRole("button", { name: /^Chat/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use Chat" }));
    expect(onUse).toHaveBeenLastCalledWith("chat");
  });

  it("lists Permissions, Workflows, four flavours and Explain as you go, marks what the chat is on, and says what to ask for it", () => {
    render(<ModeGuide open="explain" permissions="ask" workflow="chat" flavour={null} onClose={() => {}} />);
    const nav = screen.getByRole("navigation", { name: "Modes" });
    expect([...nav.querySelectorAll(".mode-guide-group-title")].map((t) => t.textContent)).toEqual(["Permissions", "Workflow", "Step by step's flavours"]);
    expect([...nav.querySelectorAll(".mode-guide-tab")].map((t) => t.textContent)).toEqual(["AskNow", "Auto", "ChatNow", "Step by step", "Build", "Review", "Debug", "Design", "Explain as you go"]);
    expect(screen.getByText(/Try: .*interview/)).toBeInTheDocument();
    // No switch offered while the chat can't change.
    expect(screen.queryByRole("button", { name: /^(Use|Start) / })).toBeNull();
  });

  it("turns Explain as you go on from its page, and names Design for the architecture flavour", () => {
    const onUse = vi.fn();
    render(<ModeGuide open="explain" permissions="ask" workflow="steps" flavour="debug" onUse={onUse} onClose={() => {}} />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Explain as you go");
    expect(document.querySelector(".mode-guide-eyebrow")).toHaveTextContent("Step by step");
    fireEvent.click(screen.getByRole("button", { name: "Turn it on" }));
    expect(onUse).toHaveBeenLastCalledWith("explain");
    fireEvent.click(screen.getByRole("button", { name: /^Design/ }));
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Design");
    expect(screen.getByRole("button", { name: "Start Design" })).toBeInTheDocument();
  });

  it("describes Chat with its threads, and each Permissions setting in the new vocabulary", () => {
    render(<ModeGuide open="chat" permissions="auto" workflow="steps" flavour={null} onClose={() => {}} />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Chat");
    expect(document.querySelector(".mode-guide-eyebrow")).toHaveTextContent("Workflow");
    expect(screen.getByText(/Starts threads when the work splits into independent parts, or when you ask/)).toBeInTheDocument();
    expect(screen.getByText(/New Thread \(⇧⌘N\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Auto/ }));
    expect(document.querySelector(".mode-guide-eyebrow")).toHaveTextContent("Permissions");
    expect(screen.getByText(/never has more freedom than the chat that started it/)).toBeInTheDocument();
  });

  it("is opened from the Permissions and Workflow menus and the start screen", () => {
    const open = vi.fn();
    render(
      <ModeGuideContext.Provider value={open}>
        <PermissionsMenu permissions="auto" onChange={() => {}} />
        <WorkflowMenu workflow="steps" flavour="review" onChange={() => {}} />
        <StartScreen picked={null} onFlavour={() => {}} onReview={() => {}} />
      </ModeGuideContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Permissions: Auto/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /How the modes work/ }));
    // The Workflow chip names Step by step's flavour too.
    fireEvent.click(screen.getByRole("button", { name: /Step by step · Review/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /How the modes work/ }));
    fireEvent.click(screen.getByRole("button", { name: "How they work" }));
    expect(open.mock.calls).toEqual([["auto"], ["review"], ["steps"]]);
  });
});
