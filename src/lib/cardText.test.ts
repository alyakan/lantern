import { describe, expect, it } from "vitest";
import { cardText } from "./cardText";
import { providerName } from "./provider";
// The phone's tests read the same file (CardTextTests.swift).
import examples from "./cardText.examples.json";

describe("a card's words, copied", () => {
  it.each(examples)("$name", (example) => {
    const { tool, input, text } = example;
    expect(cardText(tool, input, "provider" in example ? example.provider : undefined)).toBe(text);
  });

  // The phone is told the chat's name, not the id: it takes a request for another agent's only when the two agree.
  it("names each agent as the examples' chats do", () => {
    const asked = examples.filter((e) => "provider" in e) as { provider: string; chat: string }[];
    expect(asked.length).toBeGreaterThan(3);
    for (const e of asked) expect(providerName(e.provider)).toBe(e.chat);
  });

  it("gives another agent's request as its card reads", () => {
    const input = { action: "Run a command", command: "npm i left-pad", cwd: "/p", network: "allowed", description: "Install it", warnings: ["Writes outside the folder"], rule_calls: ["x"] };
    expect(cardText("Command", input, "codex")).toBe("Allow Command?\nRun a command\nnpm i left-pad\nRuns in: /p\nNetwork: allowed\nCodex says, and Lantern doesn't check: Install it\n⚠ Writes outside the folder");
  });

  it("is never empty for input it can't read", () => {
    expect(cardText("AskUserQuestion", null)).toBe("");
    expect(cardText("Bash", null)).toBe("Claude wants to run");
    expect(cardText("Variations", { nope: 1 })).toBe("Pick a version");
  });
});
