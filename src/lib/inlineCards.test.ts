import { describe, expect, it } from "vitest";
import type { Row } from "./activity";
import { placeCards, type InlineCard } from "./inlineCards";

const user = (id: string, at?: number) => ({ type: "user", id, text: id, at }) as Row;
const said = (id: string) => ({ type: "assistant", id, text: id }) as Row;
const work = (...ids: string[]) => ({ type: "activity", id: `a:${ids[0]}`, steps: [], entries: ids.map((id) => ({ type: "tool", id })), live: false }) as unknown as Row;
const card = (over: Partial<InlineCard>): InlineCard => ({ key: "c", node: null, ...over });
const place = (rows: Row[], over: Partial<InlineCard>) => [...placeCards(rows, [card(over)]).keys()];

describe("where a card stands in the conversation", () => {
  const rows = [user("u1", 100), work("t1", "t2"), said("r1"), user("u2", 500), said("r2")];

  it("is after what the chat had come to, also a step folded into a line of work", () => {
    expect(place(rows, { after: "r1", at: 300 })).toEqual([2]);
    expect(place(rows, { after: "t2", at: 200 })).toEqual([1]);
  });

  it("stays there while the chat grows", () => {
    expect(place([...rows, user("u3", 900), said("r3")], { after: "r1", at: 300 })).toEqual([2]);
  });

  it("is before the first message sent since, when the chat was opened again without what it stood after", () => {
    expect(place(rows, { after: "gone", at: 300 })).toEqual([2]);
    expect(place(rows, { at: 50 })).toEqual([-1]);
  });

  it("is the latest thing when nothing was sent since", () => {
    expect(place(rows, { after: "gone", at: 900 })).toEqual([4]);
  });

  it("keeps two that came at the same moment, in order", () => {
    expect(placeCards(rows, [card({ key: "a", after: "r2" }), card({ key: "b", after: "r2" })]).get(4)!.map((c) => c.key)).toEqual(["a", "b"]);
  });
});
