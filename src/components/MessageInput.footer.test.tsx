import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageInput } from "./MessageInput";

const caps = { supports_auto_mode: true, supports_advisor: true, reports_cost_usd: true, supports_skills: true, supports_effort: true, model_switchable: true, supports_lantern_tools: true, can_lead_team: true, phone_approvals: true, auto_bypasses_permissions: false };
const several = {
  providers: { options: [{ id: "claude", name: "Claude", capabilities: caps }, { id: "codex", name: "Codex", capabilities: { ...caps, supports_auto_mode: false } }], chosen: "claude", onChoose: vi.fn() },
  accounts: { list: [{ id: "personal", name: "Personal (Sam)" }, { id: "work", name: "Acme Engineering" }], chosen: "personal", onChoose: vi.fn() },
};
const base = {
  status: "idle" as const,
  folder: "/p",
  model: "claude-opus-5-5",
  onSend: () => {},
  onStop: () => {},
  permissions: "auto" as const,
  onPermissionsChange: () => {},
  workflow: "chat" as const,
  onWorkflowChange: () => {},
  models: { chosen: null, onChoose: vi.fn() },
  effort: { chosen: null, onChoose: () => {} },
  usage: { used: 60_000, window: 200_000, lastTurnMs: null },
};
const foot = () => document.querySelector<HTMLElement>(".composer-footer")!;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the message box's foot with several providers and accounts", () => {
  it("has one control for what the chat runs on, then Permissions and Workflow, and Send last", () => {
    render(<MessageInput {...base} {...several} />);
    expect(within(foot()).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Add to the message", "Opus 5.5 · Runs on Claude · Signed in as Personal (Sam)", "Permissions: Auto", "Workflow: Chat", "Ask a side question", "Send"]);
    expect(foot().querySelector(".composer-end")?.lastElementChild).toBe(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByLabelText("30% of context used")).toBeInTheDocument();
  });

  it("holds the provider, the account, the model and the effort in that control's menu, by keyboard too", () => {
    render(<MessageInput {...base} {...several} />);
    const chip = screen.getByRole("button", { name: /^Opus 5.5/ });
    fireEvent.click(chip);
    const menu = screen.getByRole("menu", { name: "Model" });
    expect(within(menu).getByText("Thinking effort")).toBeInTheDocument();
    // From the model in use up to the account's row, which opens its options in place.
    expect(document.activeElement).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: /^Account/ }));
    fireEvent.click(document.activeElement!);
    for (let i = 0; i < 3; i++) fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toHaveTextContent("Acme Engineering");
    fireEvent.click(document.activeElement!);
    expect(several.accounts.onChoose).toHaveBeenCalledWith("work");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it("names no provider or account when there is one of each", () => {
    render(<MessageInput {...base} providers={{ ...several.providers, options: several.providers.options.slice(0, 1) }} accounts={{ ...several.accounts, list: [] }} />);
    expect(screen.getByRole("button", { name: "Opus 5.5" })).toBeInTheDocument();
    expect(foot().querySelector(".model-hint")).toBeNull();
  });
});

describe("how the foot stays on one row", () => {
  /** Widths by what is shown, as styles.css hides it: 460 with everything, 330 with no account, 250 with icons alone. */
  const lay = (room: { now: number }) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("composer-footer") ? room.now : 0;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const lead = [360, 230, 150, 150][Number(this.closest<HTMLElement>(".composer-footer")?.dataset.fit ?? 0)];
      return { width: this.classList.contains("composer-lead") ? lead : this.classList.contains("composer-end") ? 100 : 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
  };

  it.each([[600, "0"], [400, "1"], [300, "2"], [200, "3"]])("in %d px it gives up as little as it needs to (%s)", (width, fit) => {
    lay({ now: width });
    render(<MessageInput {...base} {...several} />);
    expect(foot().dataset.fit).toBe(fit);
    // Whatever it gave up, every control is there and named.
    expect(within(foot()).getAllByRole("button")).toHaveLength(6);
  });

  it("is measured again when what is in it changes", async () => {
    const room = { now: 600 };
    lay(room);
    const { rerender } = render(<MessageInput {...base} {...several} />);
    expect(foot().dataset.fit).toBe("0");
    room.now = 300;
    await act(async () => rerender(<MessageInput {...base} {...several} accounts={{ ...several.accounts, chosen: "work" }} />));
    expect(foot().dataset.fit).toBe("2");
  });
});

describe("the box's +", () => {
  it("offers what can go in a message, and types the mark that opens each list", () => {
    render(<MessageInput {...base} />);
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "look at" } });
    box.setSelectionRange(7, 7);
    fireEvent.click(screen.getByRole("button", { name: "Add to the message" }));
    const menu = screen.getByRole("menu", { name: "Add to the message" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.querySelector(".menu-row-title")?.textContent)).toEqual(["Add pictures…", "Mention a file", "Use a command or skill"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Mention a file/ }));
    expect(box.value).toBe("look at @");
    expect(screen.queryByRole("menu", { name: "Add to the message" })).toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it("closes on Escape, back to the button", () => {
    render(<MessageInput {...base} />);
    const add = screen.getByRole("button", { name: "Add to the message" });
    fireEvent.click(add);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(add);
  });
});
