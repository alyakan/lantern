import { describe, expect, it } from "vitest";
import { messageParts } from "./messageParts";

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

  it("leaves an empty fence as text", () => {
    expect(messageParts("```\n\n```")).toEqual([prose("```\n\n```")]);
  });
});
