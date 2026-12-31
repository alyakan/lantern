import { afterEach, describe, expect, it, vi } from "vitest";
import { spanAt } from "./liveViewPlace";

const box = { left: 100, top: 200, width: 400, height: 300 };

/** A page where `over` says what else stands at a point. */
function page(over: (x: number, y: number) => boolean) {
  const stage = document.createElement("div");
  const other = document.createElement("div");
  document.elementFromPoint = vi.fn((x: number, y: number) => (over(x, y) ? other : y >= box.top && y < box.top + box.height ? stage : document.body));
  return stage;
}

afterEach(() => void delete (document as { elementFromPoint?: unknown }).elementFromPoint);

describe("where a view may stand over its picture", () => {
  it("is all of it when nothing covers it", () => {
    expect(spanAt(page(() => false), box, { y: 300 })).toEqual({ from: 0, to: 300 });
  });
  it("ends where the message box or a pinned prompt begins", () => {
    expect(spanAt(page((_, y) => y >= 431), box, { y: 300 })).toMatchObject({ from: 0, to: 230 });
    expect(spanAt(page((_, y) => y < 243), box, { y: 300 })).toMatchObject({ from: 43, to: 300 });
  });
  it("is nowhere under a menu or a dialog", () => {
    expect(spanAt(page(() => true), box, { y: 300 })).toBeNull();
    // Beside the pointer, not under it: the view would still cover it.
    expect(spanAt(page((x) => x > 450), box, { y: 300 })).toBeNull();
  });
  it("is only what is in the window", () => {
    const tall = { ...box, top: -100, height: 5000 };
    const stage = document.createElement("div");
    document.elementFromPoint = () => stage;
    expect(spanAt(stage, tall, { y: 300 })).toMatchObject({ from: 100, to: 100 + window.innerHeight - 1 });
  });
});
