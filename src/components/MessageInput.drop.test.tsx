import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { onFileDrop, type DroppedFile, type FileDrop } from "../lib/drop";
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
});
