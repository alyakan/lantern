import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { shrinkImage, type PastedImage } from "../lib/images";
import { MessageInput } from "./MessageInput";

vi.mock("../api", () => ({ api: {} }));
vi.mock("../lib/images", async (actual) => ({ ...(await actual<typeof import("../lib/images")>()), shrinkImage: vi.fn() }));

const shot: PastedImage = { media_type: "image/png", data: "iVBORw0KGgo=" };
const box = (props: Partial<Parameters<typeof MessageInput>[0]> = {}) => <MessageInput status="idle" folder="/repo" onSend={() => {}} onStop={() => {}} {...props} />;
const area = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const enter = () => fireEvent.keyDown(area(), { key: "Enter" });
const thumbnails = () => screen.queryAllByRole("button", { name: /^Open picture \d+$/ });
const said = () => screen.queryByRole("status")?.textContent ?? null;
const png = (name = "image.png") => new File(["png"], name, { type: "image/png" });

/** ⌘V with `files` on the clipboard, and the pictures made ready to send. */
async function paste(...files: File[]) {
  await act(async () => {
    fireEvent.paste(area(), { clipboardData: { files, getData: () => "" } });
  });
}
const pasteScreenshot = () => paste(png());

describe("a picture pasted into the box", () => {
  beforeEach(() => vi.mocked(shrinkImage).mockReset().mockResolvedValue(shot));

  it("shows as a thumbnail above the text, not as [Image #1], and goes to Claude with the message", async () => {
    const onSend = vi.fn();
    render(box({ onSend }));
    fireEvent.change(area(), { target: { value: "what's wrong here" } });
    await pasteScreenshot();
    expect(area().value).toBe("what's wrong here");
    const list = screen.getByRole("list", { name: "Pictures to send" });
    expect(list.querySelector("img")?.getAttribute("src")).toBe(`data:image/png;base64,${shot.data}`);
    enter();
    // Claude is told which picture is which.
    expect(onSend).toHaveBeenCalledWith("what's wrong here [Image #1]", expect.anything(), { 1: shot });
    expect(thumbnails()).toHaveLength(0);
  });

  it("goes alone, with no words", async () => {
    const onSend = vi.fn();
    render(box({ onSend }));
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await pasteScreenshot();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledWith("[Image #1]", expect.anything(), { 1: shot });
  });

  it("isn't sent once it is removed, by its button or the Delete key", async () => {
    const onSend = vi.fn();
    render(box({ onSend }));
    await paste(png(), png());
    fireEvent.click(screen.getByRole("button", { name: "Remove picture 2" }));
    fireEvent.keyDown(thumbnails()[0], { key: "Backspace" });
    expect(thumbnails()).toHaveLength(0);
    fireEvent.change(area(), { target: { value: "never mind" } });
    enter();
    expect(onSend).toHaveBeenCalledWith("never mind", expect.anything());
  });

  it("opens large from its thumbnail", async () => {
    render(box());
    await pasteScreenshot();
    fireEvent.click(thumbnails()[0]);
    expect(screen.getByRole("dialog", { name: "Picture 1 of 1" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Picture 1 of 1" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("holds its place while it is made ready, and the message waits for it", async () => {
    let ready!: (image: PastedImage) => void;
    vi.mocked(shrinkImage).mockReturnValue(new Promise((resolve) => (ready = resolve)));
    const onSend = vi.fn();
    render(box({ onSend }));
    fireEvent.change(area(), { target: { value: "look" } });
    await pasteScreenshot();
    expect(screen.getByRole("img", { name: "Adding a picture" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    enter();
    expect(onSend).not.toHaveBeenCalled();
    await act(async () => ready(shot));
    expect(screen.queryByRole("img", { name: "Adding a picture" })).toBeNull();
    enter();
    expect(onSend).toHaveBeenCalledWith("look [Image #1]", expect.anything(), { 1: shot });
  });

  it("is the first four of more, and says so", async () => {
    render(box());
    await paste(png(), png(), png());
    await paste(png(), png(), png());
    expect(thumbnails()).toHaveLength(4);
    expect(said()).toBe("A message carries 4 pictures at most. The first 4 were added.");
    expect(shrinkImage).toHaveBeenCalledTimes(4);
  });

  it("is named when it can't be read, and the others are kept", async () => {
    vi.mocked(shrinkImage).mockResolvedValueOnce(null).mockResolvedValue(shot);
    render(box());
    await paste(png("broken.png"), png("fine.png"));
    expect(thumbnails()).toHaveLength(1);
    expect(said()).toBe("Couldn’t read broken.png.");
  });

  it("is queued with its picture while messages are held, and the row shows it", async () => {
    const onSend = vi.fn();
    const set = vi.fn();
    render(box({ onSend, status: "running", holds: true, queue: { items: [], set } }));
    await pasteScreenshot();
    enter();
    expect(onSend).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(["[Image #1]"], { 1: shot });
    expect(thumbnails()).toHaveLength(0);
    expect(screen.queryByText(/Pictures go once/)).toBeNull();
  });

  it("is queued with a slash command typed while Claude works", async () => {
    const set = vi.fn();
    render(box({ status: "running", queue: { items: [], set } }));
    fireEvent.change(area(), { target: { value: "/review " } });
    await pasteScreenshot();
    enter();
    expect(set).toHaveBeenCalledWith(["/review [Image #1]"], { 1: shot });
  });

  it("is shown beside its queued message, without the token", () => {
    render(box({ status: "running", queue: { items: ["like [Image #1]"], set: vi.fn(), pictures: { 1: shot } } }));
    const row = screen.getByRole("list", { name: "Queued messages" });
    expect(within(row).getByRole("button", { name: "like" })).toBeTruthy();
    expect(row.querySelector("img")?.getAttribute("src")).toContain(shot.data);
  });

  it("comes back with a queued message taken back to edit, or given back by Stop", async () => {
    for (const take of [() => fireEvent.click(screen.getByRole("button", { name: "like" })), () => fireEvent.click(screen.getByRole("button", { name: "Stop" }))]) {
      const onSend = vi.fn();
      const queue = { items: ["like [Image #1]"], set: vi.fn(), pictures: { 1: shot } };
      const view = render(box({ onSend, status: "running", queue }));
      take();
      expect(area().value).toBe("like");
      expect(thumbnails()).toHaveLength(1);
      view.rerender(box({ onSend, status: "idle", queue: { ...queue, items: [], pictures: {} } }));
      enter();
      expect(onSend).toHaveBeenCalledWith("like [Image #1]", expect.anything(), { 1: shot });
      view.unmount();
    }
  });

  it("is sent with its queued message by Send now", () => {
    const onSend = vi.fn();
    render(box({ onSend, status: "idle", queue: { items: ["like [Image #1]"], set: vi.fn(), pictures: { 1: shot } } }));
    fireEvent.click(screen.getByRole("button", { name: "Send now" }));
    expect(onSend).toHaveBeenCalledWith("like [Image #1]", undefined, { 1: shot });
  });

  it("never takes the number of a picture still waiting to be sent or read", async () => {
    const onSend = vi.fn();
    render(box({ onSend, status: "running", queue: { items: [], set: vi.fn(), pictures: { 3: shot } } }));
    await pasteScreenshot();
    enter();
    expect(onSend).toHaveBeenCalledWith("[Image #4]", expect.anything(), { 4: shot });
  });

  it("goes to Claude mid-turn with a message sent while it works", async () => {
    const onSend = vi.fn();
    render(box({ onSend, status: "running" }));
    fireEvent.change(area(), { target: { value: "and this " } });
    await pasteScreenshot();
    enter();
    expect(onSend).toHaveBeenCalledWith("and this [Image #1]", expect.anything(), { 1: shot });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("is still there after switching to another chat and back", async () => {
    let text = "";
    let images: Record<number, PastedImage> = {};
    const draft = () => ({ initial: text, save: (t: string) => (text = t), images, saveImages: (i: Record<number, PastedImage>) => (images = i) });
    const { unmount } = render(box({ draft: draft() }));
    fireEvent.change(area(), { target: { value: "look" } });
    await pasteScreenshot();
    // What a restart keeps still names it (see lib/draftPictures.ts).
    expect(text).toBe("look [Image #1]");
    unmount();
    // The box is drawn anew for the chat it comes back to.
    const onSend = vi.fn();
    render(box({ onSend, draft: draft() }));
    expect(area().value).toBe("look");
    expect(thumbnails()).toHaveLength(1);
    enter();
    expect(onSend).toHaveBeenCalledWith("look [Image #1]", expect.anything(), { 1: shot });
    expect(images).toEqual({});
    expect(text).toBe("");
  });

  it("from a draft of before, with its token in the words, shows as a picture alone", () => {
    render(box({ draft: { initial: "compare [Image #2] with this", save: () => {}, images: { 2: shot }, saveImages: () => {} } }));
    expect(area().value).toBe("compare with this");
    expect(thumbnails()).toHaveLength(1);
  });

  it("is numbered past every number the chat has named, so an old message's token never names it", async () => {
    const onSend = vi.fn();
    render(box({ onSend, queue: { items: [], set: vi.fn(), lastPicture: () => 5 } }));
    await pasteScreenshot();
    enter();
    expect(onSend).toHaveBeenCalledWith("[Image #6]", expect.anything(), { 6: shot });
  });

  it("goes with a message sent with ⌘Enter from a page", async () => {
    const sendAndNext = vi.fn();
    render(box({ sendAndNext }));
    await pasteScreenshot();
    fireEvent.keyDown(area(), { key: "Enter", metaKey: true });
    expect(sendAndNext).toHaveBeenCalledWith("[Image #1]", { 1: shot });
  });

  it("says why Send is grey with more pictures than a message carries, and how many to remove", () => {
    // An edited or a returned message brings its pictures to a box that already holds some.
    render(box({ draft: { initial: "look", save: () => {}, images: { 1: shot, 2: shot, 3: shot, 4: shot, 5: shot, 6: shot }, saveImages: () => {} } }));
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(said()).toBe("4 pictures at most. Remove 2 to send.");
    fireEvent.click(screen.getByRole("button", { name: "Remove picture 1" }));
    expect(said()).toBe("4 pictures at most. Remove 1 to send.");
    fireEvent.click(screen.getByRole("button", { name: "Remove picture 1" }));
    expect(said()).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("says so when the text names a picture that isn't there, as after a restart that lost it", () => {
    render(box({ draft: { initial: "look [Image #1]", save: () => {} } }));
    expect(screen.getByRole("status").textContent).toBe("The picture for [Image #1] wasn't kept. Add it again.");
  });

  it("is left to the page for a provider that can't take pictures", async () => {
    render(box({ provider: { id: "codex", capabilities: { supports_images: false } } as Parameters<typeof MessageInput>[0]["provider"] }));
    await pasteScreenshot();
    expect(shrinkImage).not.toHaveBeenCalled();
    expect(area().value).toBe("");
    expect(thumbnails()).toHaveLength(0);
  });
});
