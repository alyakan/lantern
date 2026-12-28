import { describe, expect, it } from "vitest";
import type { ChatItem } from "../store";
import { finishedReplies } from "./replyTimes";

const you = (id: string): ChatItem => ({ type: "user", id, text: id });
const said = (id: string, at?: number): ChatItem => ({ type: "assistant", id, text: id, at });
const step = (id: string): ChatItem => ({ type: "tool", id, name: "Read", summary: "a.ts", status: "done", children: [], edits: [] }) as unknown as ChatItem;
const end: ChatItem = { type: "turn", id: "t", isError: false, stopped: false, result: null, durationMs: 1000, denied: 0 };
const shown = (items: ChatItem[], live = false) => [...finishedReplies(items, live)];

describe("which replies say when they finished", () => {
  it("is the last reply of a turn, once", () => {
    expect(shown([you("u"), said("a", 10), step("s"), said("b", 20), end])).toEqual([["b", 20]]);
  });

  it("is each turn's, in a chat read back with no turn ends", () => {
    expect(shown([you("u1"), said("a", 10), you("u2"), said("b", 20)])).toEqual([["a", 10], ["b", 20]]);
  });

  it("is not said of a turn still going, nor of a remark a message was sent after", () => {
    expect(shown([you("u1"), said("a", 10), end, you("u2"), said("b", 20)], true)).toEqual([["a", 10]]);
    expect(shown([you("u1"), said("a", 10), step("s"), you("u2")], true)).toEqual([]);
  });

  it("is not guessed, and never an earlier reply's in its place", () => {
    expect(shown([you("u"), said("a", 10), step("s"), said("b"), end])).toEqual([]);
  });

  it("is the reply before a post-hook, not what the hook made Claude say", () => {
    const hook: ChatItem = { type: "hook", id: "h", text: "Update the notes" };
    expect(shown([you("u"), said("a", 10), hook, said("b", 20), end])).toEqual([["a", 10]]);
  });
});
