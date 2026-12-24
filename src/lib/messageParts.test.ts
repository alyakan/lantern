import { describe, expect, it } from "vitest";
import { bubbleLines, messageParts } from "./messageParts";

const swift = 'func something() {\n  print("testing")\n}';
const prose = (text: string) => ({ kind: "prose", text });
const code = (source: string) => ({ kind: "code", source });

describe("a message of yours, as its words and its code", () => {
  it("is one piece exactly as written when it has no fence", () => {
    const text = "  Run `npm test` — then “tell me”.\r\n\r\n\r\n```not a fence``` either\n";
    expect(messageParts(text)).toEqual([prose(text)]);
  });

  it("splits words from one fence, keeping the fence as written", () => {
    const fence = "```swift\n" + swift + "\n```";
    expect(messageParts("Why does this not build?\n\n" + fence)).toEqual([prose("Why does this not build?"), code(fence)]);
  });

  it("splits two fences with words between", () => {
    expect(messageParts("```swift\nlet a = 1\n```\n\nand\n\n```ts\nconst b = 2\n```")).toEqual([
      code("```swift\nlet a = 1\n```"),
      prose("and"),
      code("```ts\nconst b = 2\n```"),
    ]);
  });

  it("leaves an unclosed fence as text", () => {
    const text = "Look:\n```swift\nlet a = 1";
    expect(messageParts(text)).toEqual([prose(text)]);
  });

  it("finds a fence at the start and at the end", () => {
    expect(messageParts("```\nls -a\n```\nwhat is this?")).toEqual([code("```\nls -a\n```"), prose("what is this?")]);
    expect(messageParts("what is this?\n```\nls -a\n```")).toEqual([prose("what is this?"), code("```\nls -a\n```")]);
  });

  it("keeps a longer fence whole around code that holds backticks", () => {
    const fence = "````swift\nlet f = \"\"\"\n```\n\"\"\"\n````";
    expect(messageParts(fence)).toEqual([code(fence)]);
  });

  it("says which file and lines a quoted block is from", () => {
    const fence = "```ts src/net/link.ts:84-87\nretry();\n```";
    expect(messageParts(fence)).toEqual([{ kind: "code", source: fence, from: "src/net/link.ts:84-87" }]);
  });

  it("keeps a fence line of words whole, as what is above the block", () => {
    for (const info of ["npm install", "to fix, run:", "sh # install it", "see below."]) {
      expect(messageParts("```" + info + "\nx\n```"), info).toEqual([{ kind: "code", source: "```\nx\n```", from: info }]);
    }
  });

  it("reads a fence line that names a file as its language and the file", () => {
    for (const [fence, from] of [
      ["```py main.py", "main.py"],
      ["```sh .zshrc", ".zshrc"],
      ["```text Makefile:3-9", "Makefile:3-9"],
      ["```swift My App/a.swift:3-9", "My App/a.swift:3-9"],
      ['```rust title="lib.rs"', 'title="lib.rs"'],
    ]) {
      const source = fence + "\nx\n```";
      expect(messageParts(source), fence).toEqual([{ kind: "code", source, from }]);
    }
    expect(messageParts("```src/a.ts\nx\n```")).toEqual([{ kind: "code", source: "```\nx\n```", from: "src/a.ts" }]);
  });

  it("leaves an empty fence as text", () => {
    expect(messageParts("```\n\n```")).toEqual([prose("```\n\n```")]);
  });
});

describe("the lists in your own bubble", () => {
  const item = (marker: string, words: string, typed = marker, indent = "", depth = 0) => ({ kind: "item", marker, words, indent, typed, depth });
  const words = (text: string) => ({ kind: "words", text });

  it("finds a list in the middle of prose", () => {
    expect(bubbleLines("Please:\n- milk\n* eggs\n\nThanks")).toEqual([words("Please:"), item("•", "milk", "-"), item("•", "eggs", "*"), words(""), words("Thanks")]);
  });

  it("numbers a list that starts at 1 or goes on", () => {
    expect(bubbleLines("1. one\n2) two\nwhy:\n3. three\n\n1. again")).toEqual([item("1.", "one"), item("2)", "two"), words("why:"), item("3.", "three"), words(""), item("1.", "again")]);
  });

  it("leaves what only looks like a list as typed", () => {
    for (const text of ["a - b - c", "-", "- ", "1. ", "-5 degrees", "+ added line", "* * *", "- - -", "2026. A year", "3. third of nothing", "12345. no", "```\n- not an item\n1. nor this", "no list at all"]) {
      expect(bubbleLines(text), text).toBeNull();
    }
  });

  it("sits an indented item deeper", () => {
    expect(bubbleLines("- a\n  - b\n    1. c")).toEqual([item("•", "a", "-"), item("◦", "b", "-", "  ", 1), item("1.", "c", "1.", "    ", 2)]);
  });

  it("takes bullets already drawn and Windows line breaks", () => {
    expect(bubbleLines("• a 🍎\r\n• b")).toEqual([item("•", "a 🍎"), item("•", "b")]);
  });

  it("leaves code alone: tilde fences, longer fences and indented lines", () => {
    for (const text of ["~~~\n- a\n~~~", "````\n```\n- a\n```\n````", "~~~~\n~~~\n- a\n~~~~", "```\n~~~\n- a\n```", "words\n\n    - a\n    * b", "words\n\n\t- a"]) {
      expect(bubbleLines(text), text).toBeNull();
    }
    expect(bubbleLines("- a\n\n    - b")).toHaveLength(3);
    expect(bubbleLines("```x``` is inline\n- a")).toHaveLength(2);
    expect(bubbleLines("~~~\nx\n~~~\n- a")).toHaveLength(4);
  });

  it("draws a run of two or more that counts up, wherever it starts", () => {
    expect(bubbleLines("8. eight\n9. nine\n10. ten")).toEqual([item("8.", "eight"), item("9.", "nine"), item("10.", "ten")]);
    expect(bubbleLines("3. c\n   - sub\n4. d")).toHaveLength(3);
    for (const text of ["2024. was a year", "3. a\n7. b", "5. a\n\n9. b"]) expect(bubbleLines(text), text).toBeNull();
  });

  // A pasted log can be one numbered run of this length: copying the run for each of its lines takes seconds.
  it("reads a very long numbered list without slowing down", { timeout: 60_000 }, () => {
    const text = Array.from({ length: 60_000 }, () => "1. x").join("\n");
    const began = performance.now();
    expect(bubbleLines(text)).toHaveLength(60_000);
    expect(performance.now() - began).toBeLessThan(2_000);
  });
});
