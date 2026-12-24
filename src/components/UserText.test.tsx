import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UserText } from "./UserText";

describe("what you sent", () => {
  it("shows code as a reply's code block, without its fences", () => {
    const { container } = render(<UserText text={'Why?\n\n```swift\nprint("testing")\n```'} />);
    const block = container.querySelector(".code-block");
    expect(block?.querySelector("pre")?.textContent).toContain('print("testing")');
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
    expect(container.textContent).not.toContain("```");
    expect(container.textContent).toContain("Why?");
  });

  it("names the file and lines a quoted block is from", () => {
    const { container } = render(<UserText text={"```ts src/net/link.ts:84-87\nretry();\n```"} />);
    expect(container.querySelector(".msg-code-from")?.textContent).toBe("src/net/link.ts:84-87");
  });

  it("keeps all of a block as code when a line in it ends with a lone carriage return", () => {
    const { container } = render(<UserText text={"```sh\necho x\r```\n[a link](https://example.com)\n```"} />);
    expect(container.querySelector("a")).toBeNull();
  });

  it("shows a diagram or plan-shaped block you sent as the code you typed", () => {
    const { container } = render(<UserText text={"```mermaid\ngraph TD; A-->B\n```\n\n```\nFile: src/a.ts\nChange: rename it\n```"} />);
    expect(container.querySelector(".plan-card, .diagram")).toBeNull();
    expect(container.querySelectorAll("pre")).toHaveLength(2);
  });

  it("leaves words with no code as they were written, not read as markdown", () => {
    const { container } = render(<UserText text={"**not bold**  and\n# not a heading"} />);
    expect(container.querySelector("strong, h1, .msg-parts")).toBeNull();
    expect(container.textContent).toBe("**not bold**  and\n# not a heading");
  });

  it("shows a list as a list, keeping every character as typed", () => {
    const text = "Please:\n- milk\n  * oat\n\n1. then\n2. this";
    const { container } = render(<UserText text={text} />);
    const items = container.querySelectorAll("li");
    expect(items).toHaveLength(4);
    expect([...items].map((li) => li.querySelector(".msg-mark")?.getAttribute("data-mark"))).toEqual(["•", "◦", "1.", "2."]);
    expect([...items].map((li) => li.querySelector(".msg-item-words")?.textContent)).toEqual(["milk", "oat", "then", "this"]);
    // Line by line (a copy takes each block as a line), the text is what was typed.
    const lines = [...container.querySelectorAll(".msg-lines > div, .msg-lines li")].map((el) => el.textContent?.replace(/\n$/, ""));
    expect(lines.join("\n")).toBe(text);
  });

  it("shows a list around a block of code", () => {
    const { container } = render(<UserText text={"- a\n\n```sh\n- not an item\n```"} />);
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.querySelector("pre")?.textContent).toContain("- not an item");
  });
});
