import { describe, expect, it } from "vitest";
import type { ThreadSuggestion } from "../types";
import { answered, fold, lapse, listed, press, refused, remove, shelfOf, type Shelf } from "./suggestionShelf";

const s = (id: string): ThreadSuggestion => ({ id, name: id, why: "", brief: "" });
const [a, b, c] = [s("s1"), s("s2"), s("s3")];
const seen = (shelf: Shelf) => shelf.rows.map((r) => `${r.suggestion.id}:${r.phase}`);

describe("the rows of the suggested threads", () => {
  it("draws what was there at first as it is, and marks only what arrives later", () => {
    const first = shelfOf([a]);
    expect(first.cardArrived).toBe(false);
    expect(first.rows[0].arrived).toBe(false);
    const more = listed(first, [a, b]);
    expect(more.rows.map((r) => r.arrived)).toEqual([false, true]);
    expect(more.cardArrived).toBe(false);
  });

  it("brings the whole card in when the first one arrives, not a row in it", () => {
    const card = listed(shelfOf([]), [a]);
    expect(card.cardArrived).toBe(true);
    expect(card.rows[0].arrived).toBe(false);
    // A second one joins the card that is there, and the card does not come in again.
    const two = listed(card, [a, b]);
    expect(two.cardArrived).toBe(true);
    expect(two.rows[1].arrived).toBe(true);
  });

  it("holds the pressed row when the list drops it before the Mac has replied, and ticks only on the reply", () => {
    let shelf = press(shelfOf([a, b]), "s1", "start");
    shelf = listed(shelf, [b]);
    expect(seen(shelf)).toEqual(["s1:pressed", "s2:resting"]);
    shelf = answered(shelf, "s1");
    expect(seen(shelf)).toEqual(["s1:started", "s2:resting"]);
    shelf = fold(shelf, "s1");
    expect(seen(shelf)).toEqual(["s1:leaving", "s2:resting"]);
    expect(seen(remove(shelf, "s1"))).toEqual(["s2:resting"]);
  });

  it("lets a dismissed row go at the Mac's yes, with no tick", () => {
    const shelf = answered(press(shelfOf([a]), "s1", "dismiss"), "s1");
    expect(seen(shelf)).toEqual(["s1:leaving"]);
    expect(shelf.rows[0].choice).toBe("dismiss");
  });

  it("does not bring an answered row back while the list still carries it", () => {
    let shelf = remove(answered(press(shelfOf([a, b]), "s1", "dismiss"), "s1"), "s1");
    shelf = listed(shelf, [a, b]);
    expect(seen(shelf)).toEqual(["s2:resting"]);
    // Once the list has dropped it, the same id is a new suggestion (the Mac counts from 1 again when it restarts).
    shelf = listed(listed(shelf, [b]), [b, a]);
    expect(seen(shelf)).toEqual(["s2:resting", "s1:resting"]);
  });

  it("takes one press at a time", () => {
    const shelf = press(press(shelfOf([a, b]), "s1", "start"), "s2", "dismiss");
    expect(seen(shelf)).toEqual(["s1:pressed", "s2:resting"]);
  });

  it("puts a refused row back where it was, though the Mac lists it first again", () => {
    let shelf = press(shelfOf([a, b, c]), "s2", "start");
    shelf = listed(shelf, [a, c]);
    shelf = refused(shelf, "s2", "No room");
    shelf = listed(shelf, [b, a, c]);
    expect(seen(shelf)).toEqual(["s1:resting", "s2:resting", "s3:resting"]);
    expect(shelf.rows[1].choice).toBeNull();
  });

  it("fades a row that was answered somewhere else, without a tick", () => {
    const shelf = listed(shelfOf([a, b]), [b]);
    expect(seen(shelf)).toEqual(["s1:leaving", "s2:resting"]);
    expect(shelf.rows[0].choice).toBeNull();
    // Listed again before it has gone (a start that failed elsewhere): it stays.
    expect(seen(listed(shelf, [a, b]))).toEqual(["s1:resting", "s2:resting"]);
  });

  it("lets a refused row go after a while when the list never has it again", () => {
    const shelf = refused(listed(press(shelfOf([a]), "s1", "start"), []), "s1", "No room");
    expect(seen(shelf)).toEqual(["s1:resting"]);
    expect(seen(lapse(shelf, "s1", []))).toEqual(["s1:leaving"]);
    expect(seen(lapse(shelf, "s1", [a]))).toEqual(["s1:resting"]);
  });

  it("starts over once the last row has gone", () => {
    const shelf = remove(listed(listed(shelfOf([]), [a]), []), "s1");
    expect(shelf.rows).toEqual([]);
    expect(shelf.cardArrived).toBe(false);
  });

  it("keeps a refusal only while its row is there, and only until the next press", () => {
    const shelf = refused(press(shelfOf([a, b]), "s1", "start"), "s1", "No room");
    expect(shelf.refusal?.why).toBe("No room");
    expect(listed(shelf, [a, b]).refusal?.why).toBe("No room");
    // Answered somewhere else: the reason goes with the row, though the row is still folding away.
    expect(listed(shelf, [b]).refusal).toBeNull();
    expect(press(shelf, "s2", "dismiss").refusal).toBeNull();
  });
});
