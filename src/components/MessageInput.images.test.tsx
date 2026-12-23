import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { shrinkImage, type PastedImage } from "../lib/images";
import { MessageInput } from "./MessageInput";

vi.mock("../api", () => ({ api: {} }));
vi.mock("../lib/images", async (actual) => ({ ...(await actual<typeof import("../lib/images")>()), shrinkImage: vi.fn() }));

const shot: PastedImage = { media_type: "image/png", data: "iVBORw0KGgo=" };
const box = (props: Partial<Parameters<typeof MessageInput>[0]> = {}) => <MessageInput status="idle" folder="/repo" onSend={() => {}} onStop={() => {}} {...props} />;
const area = () => screen.getByRole("textbox") as HTMLTextAreaElement;

/** ⌘V with a screenshot on the clipboard, and the picture made ready to send. */
async function pasteScreenshot() {
  const file = new File(["png"], "image.png", { type: "image/png" });
  await act(async () => {
    fireEvent.paste(area(), { clipboardData: { files: [file], getData: () => "" } });
  });
}

describe("a picture pasted into the box", () => {
  beforeEach(() => vi.mocked(shrinkImage).mockReset().mockResolvedValue(shot));

  it("shows as [Image #1] and goes to Claude with the message", async () => {
    const onSend = vi.fn();
    render(box({ onSend }));
    fireEvent.change(area(), { target: { value: "what's wrong here " } });
    await pasteScreenshot();
    expect(area().value).toBe("what's wrong here [Image #1]");
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("what's wrong here [Image #1]", expect.anything(), { 1: shot });
  });

  it("isn't sent once its token is deleted from the box", async () => {
    const onSend = vi.fn();
    render(box({ onSend }));
    await pasteScreenshot();
    fireEvent.change(area(), { target: { value: "never mind" } });
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("never mind", expect.anything());
  });

  it("is queued with its picture while messages are held", async () => {
    const onSend = vi.fn();
    const set = vi.fn();
    render(box({ onSend, status: "running", holds: true, queue: { items: [], set } }));
    await pasteScreenshot();
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(["[Image #1]"], { 1: shot });
    expect(area().value).toBe("");
    expect(screen.queryByText(/Pictures go once/)).toBeNull();
  });

  it("is queued with a slash command typed while Claude works", async () => {
    const set = vi.fn();
    render(box({ status: "running", queue: { items: [], set } }));
    fireEvent.change(area(), { target: { value: "/review " } });
    await pasteScreenshot();
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(set).toHaveBeenCalledWith(["/review [Image #1]"], { 1: shot });
  });

  it("comes back with a queued message taken back to edit, or given back by Stop", async () => {
    for (const take of [() => fireEvent.click(screen.getByRole("button", { name: "like [Image #1]" })), () => fireEvent.click(screen.getByRole("button", { name: "Stop" }))]) {
      const onSend = vi.fn();
      const queue = { items: ["like [Image #1]"], set: vi.fn(), pictures: { 1: shot } };
      const view = render(box({ onSend, status: "running", queue }));
      take();
      expect(area().value).toBe("like [Image #1]");
      view.rerender(box({ onSend, status: "idle", queue: { ...queue, items: [], pictures: {} } }));
      fireEvent.keyDown(area(), { key: "Enter" });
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
    render(box({ status: "running", queue: { items: [], set: vi.fn(), pictures: { 3: shot } } }));
    await pasteScreenshot();
    expect(area().value).toBe("[Image #4]");
  });

  it("goes to Claude mid-turn with a message sent while it works", async () => {
    const onSend = vi.fn();
    render(box({ onSend, status: "running" }));
    fireEvent.change(area(), { target: { value: "and this " } });
    await pasteScreenshot();
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("and this [Image #1]", expect.anything(), { 1: shot });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("is still there after switching to another chat and back", async () => {
    let text = "";
    let images: Record<number, PastedImage> = {};
    const draft = () => ({ initial: text, save: (t: string) => (text = t), images, saveImages: (i: Record<number, PastedImage>) => (images = i) });
    const { unmount } = render(box({ draft: draft() }));
    fireEvent.change(area(), { target: { value: "look " } });
    await pasteScreenshot();
    unmount();
    // The box is drawn anew for the chat it comes back to.
    const onSend = vi.fn();
    render(box({ onSend, draft: draft() }));
    expect(area().value).toBe("look [Image #1]");
    fireEvent.keyDown(area(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("look [Image #1]", expect.anything(), { 1: shot });
    expect(images).toEqual({});
  });

  it("is numbered past every number the chat has named, so an old message's token never names it", async () => {
    render(box({ queue: { items: [], set: vi.fn(), lastPicture: () => 5 } }));
    await pasteScreenshot();
    expect(area().value).toBe("[Image #6]");
  });

  it("goes with a message sent with ⌘Enter from a page", async () => {
    const sendAndNext = vi.fn();
    render(box({ sendAndNext }));
    await pasteScreenshot();
    fireEvent.keyDown(area(), { key: "Enter", metaKey: true });
    expect(sendAndNext).toHaveBeenCalledWith("[Image #1]", { 1: shot });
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
  });
});
