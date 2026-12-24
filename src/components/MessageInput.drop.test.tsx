import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { onFileDrop, type DroppedFile, type FileDrop, type LateDrop } from "../lib/drop";
import { shrinkImage } from "../lib/images";
import { MessageInput } from "./MessageInput";

vi.mock("../api", () => ({ api: { takeDroppedPictures: vi.fn() } }));
vi.mock("../lib/drop", async (actual) => ({ ...(await actual<typeof import("../lib/drop")>()), onFileDrop: vi.fn(() => () => {}) }));
vi.mock("../lib/images", async (actual) => ({ ...(await actual<typeof import("../lib/images")>()), shrinkImage: vi.fn() }));

/** What the box listens with: the window's drops, as Tauri would hand them over. */
const dropper = (): FileDrop => vi.mocked(onFileDrop).mock.lastCall![0];

const box = (props: Partial<Parameters<typeof MessageInput>[0]> = {}) => <MessageInput status="idle" folder="/repo" onSend={() => {}} onStop={() => {}} {...props} />;
const area = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const thumbnails = () => screen.queryAllByRole("button", { name: /^Open picture \d+$/ });
const said = () => screen.queryByRole("status")?.textContent ?? null;

const file = (name: string, rest: object = { kind: "file" }) => ({ path: `/Users/r/${name}`, name, ...rest }) as DroppedFile;
const picture = (name: string) => file(name, { kind: "picture", media_type: "image/png", data: "iVBORw0KGgo=" });
const drop = (files: DroppedFile[]) => {
  vi.mocked(api.takeDroppedPictures).mockResolvedValue(files);
  return act(async () => dropper().drop(files.map((f) => f.path)));
};

describe("files dropped on the window", () => {
  beforeEach(() => {
    vi.mocked(onFileDrop).mockClear();
    vi.mocked(api.takeDroppedPictures).mockReset().mockResolvedValue([]);
    vi.mocked(shrinkImage).mockReset().mockResolvedValue({ media_type: "image/png", data: "iVBORw0KGgo=" });
  });

  it("are refused out loud, not lost, by a box that can't be typed in", () => {
    const { rerender } = render(box({ status: "ended" }));
    act(() => dropper().drop(["/Users/r/plan.pdf"]));
    expect(said()).toBe("Files can’t be added to this chat right now.");
    expect(area().value).toBe("");
    // Said of the chat as it was: gone once it takes them again.
    rerender(box());
    expect(said()).toBeNull();
  });

  it("go into the box as their paths, at the caret, quoted when they have spaces", () => {
    render(box());
    fireEvent.change(area(), { target: { value: "what's in" } });
    act(() => dropper().drop(["/Users/r/Desktop/My notes.md", "/Users/r/plan.pdf"]));
    expect(area().value).toBe("what's in '/Users/r/Desktop/My notes.md' /Users/r/plan.pdf ");
    expect(api.takeDroppedPictures).not.toHaveBeenCalled();
  });

  it("are pictures in the box when they are pictures, and paths when they aren't", async () => {
    const onSend = vi.fn();
    render(box({ onSend }));
    await drop([picture("Screenshot 1.png"), file("plan.pdf")]);
    expect(thumbnails()).toHaveLength(1);
    expect(area().value).toBe("/Users/r/plan.pdf ");
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("/Users/r/plan.pdf [Image #1]", expect.anything(), { 1: { media_type: "image/png", data: "iVBORw0KGgo=" } });
  });

  it("name the one that couldn't be read, keep the others, and stop at four", async () => {
    render(box());
    await drop([file("broken.png", { kind: "unreadable" }), picture("a.png")]);
    expect(thumbnails()).toHaveLength(1);
    expect(said()).toBe("Couldn’t read broken.png.");
    await drop([picture("b.png"), picture("c.png"), picture("d.png"), file("e.png", { kind: "over_limit" })]);
    expect(thumbnails()).toHaveLength(4);
    expect(said()).toBe("A message carries 4 pictures at most. The first 4 were added.");
  });

  it("drop the line about one that couldn't be read at the next keystroke, paste or drop", async () => {
    render(box());
    const complain = async () => {
      await drop([file("broken.png", { kind: "unreadable" })]);
      expect(said()).toBe("Couldn’t read broken.png.");
    };
    await complain();
    fireEvent.change(area(), { target: { value: "a" } });
    expect(screen.queryByText("Couldn’t read broken.png.")).toBeNull();
    await complain();
    fireEvent.paste(area(), { clipboardData: { files: [], getData: () => "b" } });
    expect(screen.queryByText("Couldn’t read broken.png.")).toBeNull();
    await complain();
    await act(async () => dropper().drop(["/Users/r/plan.pdf"]));
    expect(screen.queryByText("Couldn’t read broken.png.")).toBeNull();
  });

  it("stay paths for a provider that can't take pictures, and when the Mac can't look", async () => {
    const view = render(box({ provider: { id: "codex", capabilities: { supports_images: false } } as Parameters<typeof MessageInput>[0]["provider"] }));
    act(() => dropper().drop(["/Users/r/shot.png"]));
    expect(area().value).toBe("/Users/r/shot.png ");
    view.unmount();
    render(box());
    vi.mocked(api.takeDroppedPictures).mockRejectedValue(new Error("no"));
    await act(async () => dropper().drop(["/Users/r/shot.png"]));
    expect(area().value).toBe("/Users/r/shot.png ");
  });

  it("mark the box while they're over the window", () => {
    const { container } = render(box());
    act(() => dropper().over(true));
    expect(container.querySelector(".composer-box.dropping")).not.toBeNull();
    act(() => dropper().over(false));
    expect(container.querySelector(".composer-box.dropping")).toBeNull();
  });

  it("are left alone while the box can't be typed in", () => {
    render(box({ status: "starting" }));
    act(() => dropper().drop(["/Users/r/plan.pdf"]));
    expect(area().value).toBe("");
  });

  /** The next look at a drop, answered when the test says. */
  const held = () => {
    let give!: (files: DroppedFile[]) => void;
    vi.mocked(api.takeDroppedPictures).mockReturnValue(new Promise((resolve) => (give = resolve)));
    return (files: DroppedFile[]) => act(async () => give(files));
  };
  /** A chat's draft as App keeps it, outside the box. */
  const kept = (waiting = 0) => {
    let n = waiting;
    return { initial: "", save: vi.fn(), saveImages: vi.fn(), add: vi.fn(), adding: (delta: number) => (n += delta) };
  };

  it("don't let the words go without them: Enter right after a drop waits", async () => {
    const onSend = vi.fn();
    render(box({ onSend }));
    fireEvent.change(area(), { target: { value: "look" } });
    const give = held();
    await act(async () => dropper().drop(["/Users/r/a.png"]));
    expect(screen.getByRole("img", { name: "Adding a picture" })).toBeTruthy();
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    await give([picture("a.png")]);
    expect(screen.queryByRole("img", { name: "Adding a picture" })).toBeNull();
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("look [Image #1]", expect.anything(), { 1: expect.anything() });
  });

  it("go to their own chat's draft when the box is gone by the time they're read, writing over nothing", async () => {
    const draft = kept();
    const view = render(box({ draft }));
    fireEvent.change(area(), { target: { value: "older words" } });
    const give = held();
    await act(async () => dropper().drop(["/Users/r/a.png", "/Users/r/plan.pdf"]));
    view.unmount();
    draft.save.mockClear();
    draft.saveImages.mockClear();
    await give([picture("a.png"), file("plan.pdf")]);
    expect(draft.save).not.toHaveBeenCalled();
    expect(draft.saveImages).not.toHaveBeenCalled();
    expect(draft.add).toHaveBeenCalledWith({ paths: ["/Users/r/plan.pdf"], pictures: [{ media_type: "image/png", data: "iVBORw0KGgo=" }] });
    expect(draft.adding(0)).toBe(0);
  });

  it("do the same for a picture still being shrunk when the box goes", async () => {
    let shrunk!: (image: { media_type: string; data: string }) => void;
    vi.mocked(shrinkImage).mockReturnValue(new Promise((resolve) => (shrunk = resolve)));
    const draft = kept();
    const view = render(box({ draft }));
    await drop([picture("a.png")]);
    view.unmount();
    draft.save.mockClear();
    await act(async () => shrunk({ media_type: "image/png", data: "iVBORw0KGgo=" }));
    expect(draft.save).not.toHaveBeenCalled();
    expect(draft.add).toHaveBeenCalledWith({ paths: [], pictures: [{ media_type: "image/png", data: "iVBORw0KGgo=" }] });
  });

  it("say so when more arrive late than the box has room left for", async () => {
    let receiver: ((late: LateDrop) => void) | null = null;
    render(box({ draft: { initial: "", save: vi.fn(), listen: (take) => ((receiver = take), () => {}) } }));
    await drop([picture("a.png")]);
    const late = { media_type: "image/png", data: "iVBORw0KGgo=" };
    await act(async () => receiver!({ paths: [], pictures: [late, late, late, late] }));
    expect(thumbnails()).toHaveLength(4);
    expect(said()).toBe("A message carries 4 pictures at most. The first 4 were added.");
  });

  it("are taken by the box that is on screen by then, which stops waiting and can send", async () => {
    const onSend = vi.fn();
    let n = 0;
    let receiver: ((late: LateDrop) => void) | null = null;
    const draft = {
      initial: "",
      save: vi.fn(),
      saveImages: vi.fn(),
      adding: (delta: number) => (n += delta),
      add: vi.fn((late: LateDrop) => receiver?.(late)),
      listen: (take: (late: LateDrop) => void) => {
        receiver = take;
        return () => {
          if (receiver === take) receiver = null;
        };
      },
    };
    // The box the drop was made on, drawn again while the drop is being read.
    const view = render(<div key="1">{box({ onSend, draft })}</div>);
    const give = held();
    await act(async () => dropper().drop(["/Users/r/a.png", "/Users/r/plan.pdf"]));
    view.rerender(<div key="2">{box({ onSend, draft: { ...draft, initial: "look" } })}</div>);
    expect(screen.getByRole("img", { name: "Adding a picture" })).toBeTruthy();
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    area().focus();
    area().setSelectionRange(2, 2);
    const typing = area();
    await give([picture("a.png"), file("plan.pdf"), { path: "/Users/r/broken.png", name: "broken.png", kind: "unreadable" }]);
    expect(area()).toBe(typing);
    expect(document.activeElement).toBe(typing);
    expect(screen.queryByRole("img", { name: "Adding a picture" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open picture 1" })).toBeTruthy();
    expect(area().value).toContain("/Users/r/plan.pdf");
    expect(screen.getByText("Couldn’t read broken.png.")).toBeTruthy();
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0][2]).toEqual({ 1: { media_type: "image/png", data: "iVBORw0KGgo=" } });
  });
});
