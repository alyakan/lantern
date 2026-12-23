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
});
