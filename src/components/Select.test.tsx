import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Select, SEARCH_FROM } from "./Select";

function Harness({ options = ["Off", "Ask me", "Automatically", "After a day"], start = "Ask me", onChange = () => {}, disabled }: { options?: string[]; start?: string; onChange?: (v: string) => void; disabled?: boolean }) {
  const [value, setValue] = useState(start);
  return (
    <label>
      <span>Tidy up</span>
      <Select
        value={value}
        disabled={disabled}
        onChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      >
        {options.map((o) => (
          <option key={o} value={o} disabled={o === "Automatically"}>
            {o}
          </option>
        ))}
      </Select>
    </label>
  );
}
const control = () => screen.getByLabelText("Tidy up", { selector: "button" });
const active = () => document.getElementById(document.activeElement!.getAttribute("aria-activedescendant") ?? "")?.textContent;
const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });

describe("Select", () => {
  it("shows what is chosen, and lists the rest with it ticked when pressed", () => {
    render(<Harness />);
    expect(control()).toHaveTextContent("Ask me");
    expect(control()).toHaveAttribute("role", "combobox");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(control());
    expect(control()).toHaveAttribute("aria-expanded", "true");
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Off", "Ask me", "Automatically", "After a day"]);
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Ask me");
  });

  it("chooses on a click, says it once, and goes back to the control, even inside a label", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(control());
    fireEvent.click(screen.getByRole("option", { name: "Off" }));
    expect(onChange.mock.calls).toEqual([["Off"]]);
    expect(control()).toHaveTextContent("Off");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(control());
  });

  it("can't choose a disabled option, and says nothing for the one already chosen", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(control());
    fireEvent.click(screen.getByRole("option", { name: "Automatically" }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Ask me" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("works from the keyboard: arrows skip what is disabled, Home and End, Return chooses", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    control().focus();
    key("ArrowDown");
    expect(active()).toBe("Ask me");
    key("ArrowDown");
    expect(active()).toBe("After a day");
    key("ArrowDown");
    expect(active()).toBe("After a day");
    key("Home");
    expect(active()).toBe("Off");
    key("End");
    expect(active()).toBe("After a day");
    key("Enter");
    expect(onChange.mock.calls).toEqual([["After a day"]]);
    expect(document.activeElement).toBe(control());
  });

  it("jumps to what is typed: open it moves, closed it chooses, and one letter again goes on to the next", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    control().focus();
    key("Enter");
    key("a");
    expect(active()).toBe("After a day");
    key("a");
    expect(active()).toBe("Ask me");
    key("Escape");
    expect(onChange).not.toHaveBeenCalled();
    key("o");
    expect(onChange.mock.calls).toEqual([["Off"]]);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps its Escape to itself, so what it stands in stays open", () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    render(<Harness />);
    control().focus();
    key("Enter");
    outer.mockClear();
    key("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(control());
    document.removeEventListener("keydown", outer);
  });

  it("goes when something else is pressed, and never opens while disabled", () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(control());
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
    rerender(<Harness disabled />);
    expect(control()).toBeDisabled();
    fireEvent.click(control());
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("gives only a long list a search box, which Return chooses from", () => {
    const onChange = vi.fn();
    const many = Array.from({ length: SEARCH_FROM + 1 }, (_, i) => `Project ${i + 1}`);
    render(<Harness options={many} start="Project 1" onChange={onChange} />);
    fireEvent.click(control());
    const search = screen.getByRole("combobox", { name: "Search Tidy up" });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: "13" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Project 13"]);
    key("Enter");
    expect(onChange.mock.calls).toEqual([["Project 13"]]);
    fireEvent.click(control());
    fireEvent.change(screen.getByRole("combobox", { name: "Search Tidy up" }), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing found")).toBeInTheDocument();
  });
});
