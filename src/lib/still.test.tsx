import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { looksSame, still } from "./still";

afterEach(cleanup);

describe("looksSame", () => {
  it("compares data by what is in it, and lets one closure stand for another", () => {
    expect(looksSame({ a: [1, { b: "x" }], go: () => 1 }, { a: [1, { b: "x" }], go: () => 2 })).toBe(true);
    expect(looksSame({ a: 1 }, { a: 2 })).toBe(false);
    expect(looksSame({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(looksSame({ go: () => 1 }, { go: undefined })).toBe(false);
    expect(looksSame(new Set([1]), new Set([1]))).toBe(false);
  });

  it("takes a closure in a list to be a change: it is passed on as it is, and would go stale", () => {
    const run = () => 1;
    expect(looksSame([{ run }], [{ run }])).toBe(true);
    expect(looksSame([{ run }], [{ run: () => 1 }])).toBe(false);
  });

  it("looks into elements", () => {
    expect(looksSame(<b title="a">x</b>, <b title="a">x</b>)).toBe(true);
    expect(looksSame(<b title="a">x</b>, <b title="b">x</b>)).toBe(false);
  });
});

describe("still", () => {
  const draws = vi.fn();
  function Row({ label, act, extra, read }: { label: string; act: { go: () => void }; extra?: React.ReactNode; read?: () => string }) {
    draws();
    return (
      <div>
        <button type="button" onClick={act.go}>
          {label}
        </button>
        {extra}
        {read?.()}
      </div>
    );
  }
  const Still = still(Row, ["read"]);

  it("draws again only for a change that shows, and calls the latest function, nested ones and an element's too", () => {
    draws.mockClear();
    const first = vi.fn();
    const second = vi.fn();
    const read = () => "one";
    const el = (go: () => void) => <Still label="Go" act={{ go }} read={read} extra={<button type="button" onClick={go}>Also</button>} />;
    const { rerender } = render(el(first));
    rerender(el(second));
    expect(draws).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    fireEvent.click(screen.getByRole("button", { name: "Also" }));
    expect(second).toHaveBeenCalledTimes(2);
    expect(first).not.toHaveBeenCalled();
    rerender(<Still label="Stop" act={{ go: second }} read={read} />);
    expect(draws).toHaveBeenCalledTimes(2);
  });

  it("hands the same functions, objects and elements on from one drawing to the next, so what is below can stay as it is", () => {
    type P = { words: string; onPick: () => void; restore: { points: number; run: () => void }; top: React.ReactNode; where: { folder: string } };
    const got: P[] = [];
    const Take = still(function Take(props: P) {
      got.push(props);
      return null;
    });
    const run = vi.fn();
    const same = () => {};
    const el = (words: string) => <Take words={words} onPick={same} restore={{ points: 1, run: () => run(words) }} top={<b onClick={() => run(words)}>x</b>} where={{ folder: "/p" }} />;
    const { rerender } = render(el("a"));
    rerender(el("ab"));
    rerender(el("abc"));
    expect(got.map((p) => p.words)).toEqual(["a", "ab", "abc"]);
    const [first, second, third] = got;
    for (const now of [second, third]) {
      expect(now.onPick).toBe(first.onPick);
      expect(now.restore).toBe(first.restore);
      expect(now.top).toBe(first.top);
      expect(now.where).toBe(first.where);
    }
    // And they still call what is there now.
    third.restore.run();
    expect(run).toHaveBeenCalledWith("abc");
  });

  it("draws again for a new function it reads while drawing", () => {
    draws.mockClear();
    const act = { go: () => {} };
    const { rerender, container } = render(<Still label="Go" act={act} read={() => "one"} />);
    rerender(<Still label="Go" act={act} read={() => "two"} />);
    expect(draws).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("two");
  });
});
