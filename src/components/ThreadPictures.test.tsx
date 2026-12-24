// A thread's pictures, opened from its header or from Ready to merge: the same viewer as sent pictures, with the whole row.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { Thumbnails } from "./ThreadStory";

vi.mock("../api", async (orig) => {
  const real = await orig<typeof import("../api")>();
  return { ...real, api: { ...real.api, threadPicture: vi.fn(), savePicture: vi.fn(() => Promise.resolve(null)) } };
});

const picture = (id: string) => ({ media_type: "image/png", data: btoa(id) });
/** Five pictures of their own for each test (what has been fetched is kept). */
let run = 0;
const five = () => {
  run++;
  return ["a", "b", "c", "d", "e"].map((n) => ({ id: `${n}${run}`, name: `${n}.png` }));
};
const fetched = vi.mocked(api.threadPicture);

beforeEach(() => {
  fetched.mockReset();
  fetched.mockImplementation((_, id) => Promise.resolve(picture(id)));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

const flush = () => act(async () => {});
const viewer = () => screen.getByRole("dialog");
const at = () => viewer().getAttribute("aria-label");
const shown = () => within(viewer()).getByRole("img").getAttribute("alt");
const key = (name: string) => fireEvent.keyDown(viewer(), { key: name });

async function open(name = "c.png", images = five()) {
  const view = render(<Thumbnails slot="w1" images={images} />);
  await flush();
  fireEvent.click(screen.getByRole("button", { name: `Open ${name} full size` }));
  await flush();
  return { ...view, images };
}

/** A swipe of two fingers: it pushes, then its momentum dies away, a wheel event every 16ms. */
function swipe(sign: 1 | -1, deltas = [4, 14, 30, 48, 44, 40, 31, 24, 18, 13, 9, 6, 4, 2, 1]) {
  for (const d of deltas) {
    fireEvent.wheel(viewer(), { deltaX: sign * d, deltaY: 1 });
    act(() => void vi.advanceTimersByTime(16));
  }
}
const rest = () => act(() => void vi.advanceTimersByTime(400));
const clock = () => vi.useFakeTimers({ toFake: ["performance"] });

describe("a thread's pictures, opened", () => {
  it("open on the one clicked, with the whole row in the row's order, and move both ways", async () => {
    await open();
    expect(at()).toBe("Picture 3 of 5");
    expect(shown()).toBe("c.png");
    expect(within(viewer()).getByText("3 of 5")).toBeInTheDocument();
    expect(within(viewer()).getByText("c.png")).toBeInTheDocument();
    key("ArrowLeft");
    expect(shown()).toBe("b.png");
    fireEvent.click(within(viewer()).getByRole("button", { name: "Previous picture" }));
    expect(shown()).toBe("a.png");
    key("ArrowRight");
    fireEvent.click(within(viewer()).getByRole("button", { name: "Next picture" }));
    fireEvent.click(within(viewer()).getByRole("button", { name: "Next picture" }));
    expect(shown()).toBe("d.png");
  });

  it("keep the arrow keys working when the on-screen arrow that had the keyboard reaches the end", async () => {
    await open("d.png");
    const next = within(viewer()).getByRole("button", { name: "Next picture" });
    next.focus();
    fireEvent.click(next);
    expect(next).toBeDisabled();
    expect(document.activeElement).toBe(viewer());
  });

  it("move one picture for one swipe, however long its momentum goes on", async () => {
    await open("b.png");
    clock();
    swipe(1);
    expect(shown()).toBe("c.png");
    rest();
    swipe(1);
    expect(shown()).toBe("d.png");
    rest();
    swipe(-1);
    expect(shown()).toBe("c.png");
  });

  it("take a second swipe made before the first one's momentum has ended, either way", async () => {
    await open("b.png");
    clock();
    swipe(1, [4, 14, 30, 48, 40, 24, 12, 6]);
    swipe(1, [8, 26, 50, 40, 22, 10]);
    expect(shown()).toBe("d.png");
    swipe(-1, [12, 28, 40]);
    expect(shown()).toBe("c.png");
  });

  it("aren't moved by scrolling up and down, or while zoomed in", async () => {
    await open();
    clock();
    for (let i = 0; i < 20; i++) fireEvent.wheel(viewer(), { deltaX: 3, deltaY: 40 });
    expect(shown()).toBe("c.png");
    rest();
    fireEvent.keyDown(viewer(), { key: "=", metaKey: true });
    swipe(1);
    expect(shown()).toBe("c.png");
    // Back to its size: the next swipe moves again.
    fireEvent.keyDown(viewer(), { key: "0", metaKey: true });
    rest();
    swipe(1);
    expect(shown()).toBe("d.png");
  });

  it("show one still coming as loading, and mark one that's gone, without stopping you moving on", async () => {
    const images = five();
    const later: Record<string, { give: () => void; fail: () => void }> = {};
    fetched.mockImplementation((_, id) => (/^[de]/.test(id) ? new Promise((resolve, reject) => (later[id[0]] = { give: () => resolve(picture(id)), fail: () => reject("gone") })) : Promise.resolve(picture(id))));
    await open("c.png", images);
    key("ArrowRight");
    expect(within(viewer()).getByRole("status", { name: "Loading picture" })).toBeInTheDocument();
    key("ArrowRight");
    expect(at()).toBe("Picture 5 of 5");
    await act(async () => later.e.fail());
    expect(within(viewer()).getByText("That picture isn’t there any more.")).toBeInTheDocument();
    key("ArrowLeft");
    await act(async () => later.d.give());
    expect(shown()).toBe("d.png");
    // Each was asked for once, by the row and the viewer together.
    for (const image of images.slice(0, 4)) expect(fetched.mock.calls.filter((c) => c[1] === image.id)).toHaveLength(1);
  });

  it("stay as they were when it opened, whatever the story says since", async () => {
    const view = await open();
    view.rerender(<Thumbnails slot="w1" images={[...view.images.slice(3), { id: "new", name: "new.png" }]} />);
    await flush();
    expect(at()).toBe("Picture 3 of 5");
    expect(shown()).toBe("c.png");
    view.rerender(<Thumbnails slot="w1" images={[]} />);
    expect(shown()).toBe("c.png");
  });

  it("save the one on screen as it was fetched", async () => {
    const { images } = await open();
    key("ArrowRight");
    fireEvent.contextMenu(within(viewer()).getByRole("img"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save Image As…" }));
    await flush();
    expect(api.savePicture).toHaveBeenCalledWith(picture(images[3].id));
  });

  it("close on Escape, and give the keyboard back to the thumbnail of the one on screen", async () => {
    await open();
    key("ArrowRight");
    key("Escape");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open d.png full size" }));
  });
});
