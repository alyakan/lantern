import { afterEach, describe, expect, it, vi } from "vitest";
import { batchOf, disown, renumbered, fitted, imagesIn, imageToken, nextImage, picturesIn, shrinkImage, type PastedImage } from "./images";

const a: PastedImage = { media_type: "image/png", data: "AAA" };
const b: PastedImage = { media_type: "image/jpeg", data: "BBB" };

describe("pasted pictures", () => {
  it("are numbered past the highest in the box or kept", () => {
    expect(nextImage("", {})).toBe(1);
    expect(nextImage(`look ${imageToken(1)}`, { 1: a })).toBe(2);
    expect(nextImage("", { 3: a })).toBe(4);
  });

  it("go in the order the box shows them, and only while their token is still there", () => {
    expect(imagesIn("[Image #2] then [Image #1]", { 1: a, 2: b })).toEqual([b, a]);
    expect(imagesIn("only [Image #2]", { 1: a, 2: b })).toEqual([b]);
    expect(imagesIn("[Image #1] and again [Image #1]", { 1: a })).toEqual([a]);
    expect(imagesIn("[Image #9]", { 1: a })).toEqual([]);
  });

  it("are scaled so the long side is at most 1568", () => {
    expect(fitted(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitted(3024, 1964)).toEqual({ width: 1568, height: 1018 });
    expect(fitted(1000, 4000)).toEqual({ width: 392, height: 1568 });
  });
});

describe("pictures of messages that wait", () => {
  it("are the ones their words name", () => {
    expect(picturesIn("[Image #2] and words", { 1: a, 2: b })).toEqual({ 2: b });
    expect(picturesIn("no tokens", { 1: a })).toEqual({});
  });

  it("go together only as far as one message can carry", () => {
    const kept = { 1: a, 2: a, 3: a, 4: a, 5: a };
    expect(batchOf(["x", "y"], kept)).toBe(2);
    expect(batchOf(["[Image #1] [Image #2] [Image #3]", "[Image #4]", "[Image #5]", "z"], kept)).toBe(2);
    // One over the limit on its own still goes by itself (the backend says why it can't).
    expect(batchOf(["[Image #1][Image #2][Image #3][Image #4][Image #5]", "z"], kept)).toBe(1);
  });
});

describe("shrinking a picture", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps each small enough that a message of four is never too big together", async () => {
    // The backend takes 5 MB a message: a PNG over a quarter of that goes as JPEG instead.
    const chars = (bytes: number) => "A".repeat(Math.ceil(bytes / 3) * 4);
    vi.stubGlobal("createImageBitmap", async () => ({ width: 100, height: 100, close: () => {} }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => {} } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation((type) => `data:${type};base64,${chars(type === "image/png" ? 2 << 20 : 1 << 20)}`);
    const image = await shrinkImage(new Blob(["x"]));
    expect(image?.media_type).toBe("image/jpeg");
    expect((image!.data.length / 4) * 3 * 4).toBeLessThanOrEqual(5 << 20);
  });
});

describe("a token with no picture of its own", () => {
  const a = { media_type: "image/png", data: "AAAA" };
  it("is reworded so it can't take a picture another message holds, and its own stays", () => {
    expect(disown("look [Image #1] and [Image #2]", { 2: a }, { 1: a, 2: a })).toBe("look (Image #1) and [Image #2]");
  });

  it("is left as typed when no message holds a picture by that number", () => {
    expect(disown("what is [Image #7]?", {}, { 1: a })).toBe("what is [Image #7]?");
  });

  it("is reworded whatever is held when the message can't have its pictures at all", () => {
    expect(disown("like [Image #1]", {})).toBe("like (Image #1)");
  });
});

describe("a message sent again with its pictures", () => {
  const shot = (data: string) => ({ media_type: "image/png", data });

  it("names them by new numbers, so none takes another\x27s place", () => {
    const { text, pictures } = renumbered("[Image #1] against [Image #2]", [shot("A"), shot("B")], 5);
    expect(text).toBe("[Image #5] against [Image #6]");
    expect(pictures).toEqual({ 5: shot("A"), 6: shot("B") });
  });

  it("names ones that came with no token after the words (from a phone)", () => {
    expect(renumbered("what is this", [shot("A")], 1).text).toBe("what is this [Image #1]");
    expect(renumbered("", [shot("A")], 1).text).toBe("[Image #1]");
  });

  it("leaves a token with no picture as words", () => {
    expect(renumbered("[Image #1] and [Image #2]", [shot("A")], 2).text).toBe("[Image #2] and (Image #2)");
  });
});
