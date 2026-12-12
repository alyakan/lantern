import { expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { AgentPlanSheet } from "./AgentPlanSheet";
import { MessageInput } from "./MessageInput";
import type { AgentTodo } from "../types";

const todos: AgentTodo[] = [
  { content: "Read the code", status: "completed", active_form: "Reading the code" },
  { content: "Fix the input", status: "in_progress", active_form: "Fixing the input" },
  { content: "Check the result", status: "pending", active_form: "Checking the result" },
];

it("opens the current chat's checklist and collapses it with Escape", () => {
  render(<AgentPlanSheet todos={todos} />);
  const handle = screen.getByRole("button", { name: "Plan, 1 of 3 done, now: Fixing the input" });
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
  fireEvent.click(handle);
  expect(handle).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("listitem", { name: "Done: Read the code" })).toBeInTheDocument();
  expect(screen.getByRole("listitem", { name: "Doing: Fix the input" })).toBeInTheDocument();
  expect(screen.getByRole("listitem", { name: "To do: Check the result" })).toBeInTheDocument();
  fireEvent.keyDown(handle, { key: "Escape" });
  expect(handle).toHaveAttribute("aria-expanded", "false");
});

it("is one slim line closed: progress filled to what is done, the step now and the count, opening above it", () => {
  const view = render(<AgentPlanSheet todos={todos} />);
  const handle = screen.getByRole("button", { name: /^Plan,/ });
  expect(handle).not.toHaveAttribute("title");
  expect(handle.textContent).toContain("Fixing the input");
  expect(handle.textContent).toContain("1 of 3");
  expect((view.container.querySelector(".agent-plan-fill") as HTMLElement).style.width).toMatch(/^33\.33/);
  // The card comes before the line, so it opens upward and the line stays against the composer.
  const section = screen.getByRole("region", { name: "Agent checklist" });
  expect(section.lastElementChild).toBe(handle);
  fireEvent.click(handle);
  expect(section).toHaveClass("open");
  // Open, the step now is in the card only: the line doesn't say it twice.
  expect(handle.textContent).not.toContain("Fixing the input");
  expect(view.container.querySelector(".agent-plan-step.in_progress .agent-plan-mark.ring")).not.toBeNull();
  expect(view.container.querySelector(".agent-plan-step.completed svg.agent-plan-mark")).not.toBeNull();
});

it("shows nothing without steps or when they are all complete", () => {
  const view = render(<AgentPlanSheet todos={[]} />);
  expect(screen.queryByRole("region")).not.toBeInTheDocument();
  view.rerender(<AgentPlanSheet todos={todos.map((t) => ({ ...t, status: "completed" }))} />);
  expect(screen.queryByRole("region")).not.toBeInTheDocument();
});

it("keeps the sheet outside the input's working border and resets it for another chat", () => {
  const props = { status: "running" as const, onSend: () => {}, onStop: () => {} };
  const view = render(<MessageInput key="a" {...props} todos={todos} />);
  const sheet = screen.getByRole("region", { name: "Agent checklist" });
  const box = view.container.querySelector(".composer-box.working")!;
  expect(box).toBeInTheDocument();
  expect(box.contains(sheet)).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: /^Plan,/ }));
  view.rerender(<MessageInput key="b" {...props} todos={[{ content: "Other work", status: "pending", active_form: "Working" }]} />);
  expect(screen.getByRole("button", { name: /Plan,.*Other work/ })).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Fixing the input")).not.toBeInTheDocument();
});
