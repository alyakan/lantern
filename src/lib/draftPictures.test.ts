import { describe, expect, it } from "vitest";
import { draftKey, picturesSignature, picturesToKeep } from "./draftPictures";
import type { SavedChat } from "./restore";

const a = { media_type: "image/png", data: "AAAA" };
const b = { media_type: "image/png", data: "BBBB" };
const chat = (over: Partial<SavedChat>): SavedChat => ({ sessionId: "s", folder: "/p", title: "t", draft: "", active: false, ...over });

describe("the pictures of unsent text, kept for the next launch", () => {
  it("are those the saved text names, under the chat's conversation", () => {
    const kept = picturesToKeep([
      { saved: chat({ draft: "look [Image #2]" }), known: { 1: a, 2: b } },
      { saved: chat({ sessionId: "other", draft: "no pictures" }), known: { 1: a } },
    ]);
    expect(kept).toEqual({ s: { 2: b } });
  });

  it("tells a new chat apart by its folder and text", () => {
    expect(draftKey(chat({ sessionId: null, draft: "one" }))).not.toBe(draftKey(chat({ sessionId: null, draft: "two" })));
    expect(draftKey(chat({ draft: "one" }))).toBe(draftKey(chat({ draft: "two" })));
  });

  it("stay apart for two new chats in one folder with the same text", () => {
    const fresh = (draftId: string) => chat({ sessionId: null, draft: "[Image #1] ", draftId });
    const kept = picturesToKeep([
      { saved: fresh("one"), known: { 1: a } },
      { saved: fresh("two"), known: { 1: b } },
    ]);
    expect(kept[draftKey(fresh("one"))]).toEqual({ 1: a });
    expect(kept[draftKey(fresh("two"))]).toEqual({ 1: b });
  });

  it("are still found for a new chat saved before it had an id of its own", () => {
    expect(draftKey(chat({ sessionId: null, draft: "one" }))).toBe("/p\none");
  });

  it("are written again when a picture is replaced under the same number", () => {
    expect(picturesSignature({ s: { 1: a } })).not.toBe(picturesSignature({ s: { 1: b } }));
    expect(picturesSignature({ s: { 1: a } })).toBe(picturesSignature({ s: { 1: { ...a } } }));
  });
});
