import { describe, expect, it } from "vitest";
import { replySegments } from "./replyParts";

const view = (done = true) => ({ title: "Two sizes", source: "<p>x</p>", done });

describe("a reply around its views", () => {
  it("is all words without one", () => {
    expect(replySegments("Hello", undefined, false)).toBeNull();
    expect(replySegments("Hello", [{ text: "Hello" }], false)).toBeNull();
  });
  it("puts what the parts don't have at the end", () => {
    const parts = [{ text: "Two.\n\n" }, { text: "4 small, 2 large", widget: view() }];
    expect(replySegments("Two.\n\n4 small, 2 large\n\nThat's it.", parts, false)).toEqual([...parts, { text: "\n\nThat's it." }]);
    expect(replySegments("Two.\n\n4 small, 2 large", parts, false)).toEqual(parts);
    expect(replySegments("Two.\n\nAnd more", [parts[0]], false)).toBeNull();
    const words = [...parts, { text: "\n\nThat" }];
    expect(replySegments("Two.\n\n4 small, 2 large\n\nThat's it.", words, false)?.[2]).toEqual({ text: "\n\nThat's it." });
  });
  it("draws one still being written only while the reply is", () => {
    const parts = [{ text: "Two.\n\n" }, { text: "", widget: view(false) }];
    expect(replySegments("Two.\n\n", parts, true)).toEqual(parts);
    expect(replySegments("Two.\n\n", parts, false)).toBeNull();
  });
  it("is all words when the text isn't the parts'", () => {
    expect(replySegments("Something else", [{ text: "Two" }, { text: "x", widget: view() }], false)).toBeNull();
    // The layout comes before the words it lays out.
    expect(replySegments("Tw", [{ text: "Two" }, { text: "x", widget: view() }], true)).toHaveLength(2);
  });
});
