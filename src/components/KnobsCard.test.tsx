import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { KnobsCard } from "./KnobsCard";
import { api } from "../api";
import { changedCount, choicesFor, chosenNow, keepWords, knobsOf, looseKnobs } from "../lib/shape";

const tweaks = [
  { id: "Card radius", kind: "number", min: 4, max: 32, default: 18, value: 18 },
  { id: "Spring bounce", kind: "number", min: 0, max: 0.6, default: 0.25, value: 0.25 },
];
const input = { title: "Readiness card", app: "Tweaks Example", tweaks };
const open = { type: "permission" as const, id: "k1", toolName: "Knobs", input, decision: null };

/** The same card as Claude would write it for someone who has never heard of a spring. */
const plain = {
  ...input,
  instructions: "Tap Send in the Simulator; watch the bubble travel",
  preview: true,
  hints: { "Spring bounce": "How far it overshoots before it settles." },
  animations: [
    {
      name: "How the bubble travels",
      watch: "the bubble fly up from the box",
      knobs: ["Spring bounce"],
      choices: [
        { label: "Snappier", values: { "Spring bounce": 0.1 } },
        { label: "Softer", values: { "Spring bounce": 0.5 } },
      ],
    },
  ],
};
const openPlain = { ...open, input: plain };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(api, "tweakSet").mockImplementation(async (_s, _r, _id, value) => ({ value }));
  vi.spyOn(api, "tweakReplay").mockResolvedValue(undefined);
  vi.spyOn(api, "tweakPreview").mockResolvedValue({ frames: [{ data: "AAAA", at_ms: 0 }] });
  // jsdom plays nothing and has no blobs for it: what the card asks of them is all that is looked at.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  URL.createObjectURL = vi.fn(() => `blob:clip-${++blobs}`);
  URL.revokeObjectURL = vi.fn();
});
let blobs = 0;
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const slider = (name: string) => screen.getByRole("slider", { name });
/** The animation's plain choices (the speed beside Replay is radios too). */
const choices = () => within(screen.getByRole("radiogroup", { name: "How the bubble travels" })).getAllByRole("radio");
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(600)));

describe("KnobsCard with only knobs", () => {
  it("shows a slider for each knob, with its range and where it is", () => {
    render(<KnobsCard item={open} onDecide={vi.fn()} />);
    expect(screen.getByText("Tune Tweaks Example")).toBeInTheDocument();
    const radius = slider("Card radius");
    expect(radius).toHaveAttribute("min", "4");
    expect(radius).toHaveAttribute("max", "32");
    expect(radius).toHaveValue("18");
    expect(screen.getByText("18")).toBeInTheDocument();
    expect(screen.getByText("0.25")).toBeInTheDocument();
  });

  it("turns the knob in the app as it moves, and shows the value the app has", async () => {
    vi.mocked(api.tweakSet).mockImplementation(async () => ({ value: 30 }));
    render(<KnobsCard item={open} onDecide={vi.fn()} />);
    fireEvent.change(slider("Card radius"), { target: { value: "31" } });
    await settle();
    expect(api.tweakSet).toHaveBeenCalledWith(expect.any(String), "k1", "Card radius", 31);
    expect(slider("Card radius")).toHaveValue("30");
  });

  it("sends the latest value while one is being dragged, never every step", async () => {
    render(<KnobsCard item={open} onDecide={vi.fn()} />);
    for (const v of ["19", "20", "21", "22", "23"]) fireEvent.change(slider("Card radius"), { target: { value: v } });
    await settle();
    const sent = vi.mocked(api.tweakSet).mock.calls.map((c) => c[3]);
    expect(sent[sent.length - 1]).toBe(23);
    expect(sent.length).toBeLessThanOrEqual(2);
  });

  it("Replay plays the animation again in the app when the card has no picture of it", async () => {
    render(<KnobsCard item={open} onDecide={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    await settle();
    expect(api.tweakReplay).toHaveBeenCalledWith(expect.any(String), "k1");
    expect(api.tweakPreview).not.toHaveBeenCalled();
  });

  it("Keep says what it will do, sends what is pending to the app first, then says only that it keeps", async () => {
    const onDecide = vi.fn();
    render(<KnobsCard item={open} onDecide={onDecide} />);
    expect(screen.getByRole("button", { name: "Keep it as it is" })).toBeInTheDocument();
    fireEvent.change(slider("Card radius"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this 1 change" }));
    await settle();
    expect(api.tweakSet).toHaveBeenCalledWith(expect.any(String), "k1", "Card radius", 12);
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith("k1", true, JSON.stringify({ choice: "keep" }));
    expect(vi.mocked(api.tweakSet).mock.invocationCallOrder[0]).toBeLessThan(onDecide.mock.invocationCallOrder[0]);
  });

  it("Put it back closes the card without keeping", async () => {
    const onDecide = vi.fn();
    render(<KnobsCard item={open} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Put it back as it was" }));
    expect(onDecide).toHaveBeenCalledWith("k1", false);
  });

  it("says plainly when the app doesn't answer, and does not keep", async () => {
    vi.mocked(api.tweakSet).mockRejectedValue("The app is gone.");
    const onDecide = vi.fn();
    render(<KnobsCard item={open} onDecide={onDecide} />);
    fireEvent.change(slider("Card radius"), { target: { value: "12" } });
    await settle();
    expect(screen.getByText(/The app is gone\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Use this 1 change/ }));
    await settle();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("is a line once answered", () => {
    render(<KnobsCard item={{ ...open, decision: "allowed", note: JSON.stringify({ choice: "keep" }) }} onDecide={vi.fn()} />);
    expect(screen.getByText(/You kept the knobs/)).toBeInTheDocument();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("is a line when its input can't be read", () => {
    render(<KnobsCard item={{ ...open, input: { nope: 1 } }} onDecide={vi.fn()} />);
    expect(screen.getByText(/couldn't be read/)).toBeInTheDocument();
  });
});

describe("KnobsCard in plain words", () => {
  it("says what to do, names the animation and what to watch, and offers plain choices with As is first", () => {
    render(<KnobsCard item={openPlain} onDecide={vi.fn()} />);
    expect(screen.getByText(/Tap Send in the Simulator; watch the bubble travel/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "How the bubble travels" })).toBeInTheDocument();
    expect(screen.getByText(/the bubble fly up from the box/)).toBeInTheDocument();
    const radios = choices().map((r) => r.textContent);
    expect(radios).toEqual(["As is", "Snappier", "Softer"]);
    expect(screen.getByRole("radio", { name: "As is" })).toHaveAttribute("aria-checked", "true");
  });

  it("keeps the sliders behind Fine-tune, with each knob's hint", () => {
    render(<KnobsCard item={openPlain} onDecide={vi.fn()} />);
    expect(screen.getByText("Fine-tune").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("How far it overshoots before it settles.")).toBeInTheDocument();
  });

  it("looks at the app when it opens, and shows the picture it gets", async () => {
    render(<KnobsCard item={openPlain} onDecide={vi.fn()} />);
    await settle();
    expect(api.tweakPreview).toHaveBeenCalledWith(expect.any(String), "k1", false);
    expect(screen.getByAltText(/Tweaks Example, as it looks now/)).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
  });

  it("picking a choice turns the knobs, then plays the animation in the picture", async () => {
    vi.mocked(api.tweakPreview).mockImplementation(async (_s, _r, replay) => ({ frames: replay ? [{ data: "F1", at_ms: 0 }, { data: "F2", at_ms: 80 }] : [{ data: "AAAA", at_ms: 0 }] }));
    render(<KnobsCard item={openPlain} onDecide={vi.fn()} />);
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: "Softer" }));
    await settle();
    expect(api.tweakSet).toHaveBeenCalledWith(expect.any(String), "k1", "Spring bounce", 0.5);
    expect(api.tweakPreview).toHaveBeenCalledWith(expect.any(String), "k1", true);
    expect(screen.getByAltText(/as it looks now/)).toHaveAttribute("src", "data:image/jpeg;base64,F2");
    expect(screen.getByRole("radio", { name: "Softer" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Use this 1 change" })).toBeInTheDocument();
  });

  it("moving a slider by hand leaves no choice picked and opens Fine-tune", async () => {
    render(<KnobsCard item={openPlain} onDecide={vi.fn()} />);
    fireEvent.change(slider("Spring bounce"), { target: { value: "0.33" } });
    await settle();
    for (const r of choices()) expect(r).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Set by hand below.")).toBeInTheDocument();
  });

  it("Replay films the app, and the app is looked at again after a slider settles", async () => {
    render(<KnobsCard item={openPlain} onDecide={vi.fn()} />);
    await settle();
    vi.mocked(api.tweakPreview).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    await settle();
    expect(api.tweakPreview).toHaveBeenCalledWith(expect.any(String), "k1", true);
    expect(api.tweakReplay).not.toHaveBeenCalled();
    vi.mocked(api.tweakPreview).mockClear();
    fireEvent.change(slider("Spring bounce"), { target: { value: "0.4" } });
    await settle();
    expect(api.tweakPreview).toHaveBeenCalledWith(expect.any(String), "k1", false);
  });

  it("says so when the app's screen doesn't come, and the choices still work", async () => {
    vi.mocked(api.tweakPreview).mockRejectedValue("That isn't a request this app understands.");
    render(<KnobsCard item={openPlain} onDecide={vi.fn()} />);
    await settle();
    expect(screen.getByText("This app can't show its screen here. Watch it in the Simulator.")).toBeInTheDocument();
    // It may only have failed just now.
    vi.mocked(api.tweakPreview).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(api.tweakPreview).toHaveBeenCalledWith(expect.any(String), "k1", false);
    fireEvent.click(screen.getByRole("radio", { name: "Snappier" }));
    await settle();
    expect(api.tweakSet).toHaveBeenCalledWith(expect.any(String), "k1", "Spring bounce", 0.1);
  });

  it("steps through several animations one at a time, and the knobs no animation owns are a step of sliders", () => {
    const two = {
      ...plain,
      animations: [...plain.animations, { name: "How a card is pressed", watch: "", knobs: ["Spring bounce"], choices: [] }],
    };
    render(<KnobsCard item={{ ...open, input: two }} onDecide={vi.fn()} />);
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next animation" }));
    expect(screen.getByRole("heading", { name: "How a card is pressed" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next animation" }));
    expect(screen.getByRole("heading", { name: "Other settings" })).toBeInTheDocument();
    expect(slider("Card radius")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next animation" })).toBeDisabled();
  });
});

describe("KnobsCard with a recorded replay", () => {
  const video = { data: "AAAAGGZ0eXA=", duration_ms: 1400, width: 414, height: 900 };
  const recorded = () =>
    vi.mocked(api.tweakPreview).mockImplementation(async (_s, _r, replay) => (replay ? { frames: [{ data: "SETTLED", at_ms: 0 }], video } : { frames: [{ data: "AAAA", at_ms: 0 }] }));
  const clip = () => screen.queryByLabelText("Tweaks Example's animation") as HTMLVideoElement | null;
  const picture = () => screen.getByAltText(/as it looks now/);
  const shown = async () => {
    render(<KnobsCard item={openPlain} onDecide={vi.fn()} />);
    await settle();
  };

  it("plays the video over the picture, which keeps its place until the video is on and then is what it ends on", async () => {
    recorded();
    await shown();
    fireEvent.click(screen.getByRole("radio", { name: "Softer" }));
    await settle();
    const v = clip()!;
    expect(v.src).toMatch(/^blob:/);
    expect(v.muted).toBe(true);
    expect(v).not.toHaveClass("on");
    expect(picture()).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
    fireEvent.playing(v);
    expect(v).toHaveClass("on");
    expect(picture()).toHaveAttribute("src", "data:image/jpeg;base64,SETTLED");
    // A re-render doesn't start it over.
    const plays = vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length;
    fireEvent.change(screen.getByRole("slider", { name: "Spring bounce" }), { target: { value: "0.5" } });
    expect(vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length).toBe(plays);
  });

  it("Replay starts the same recording again at once, and plays it in the app; after a change it records anew", async () => {
    recorded();
    await shown();
    fireEvent.click(screen.getByRole("radio", { name: "Softer" }));
    await settle();
    const v = clip()!;
    fireEvent.playing(v);
    vi.mocked(api.tweakPreview).mockClear();
    vi.mocked(HTMLMediaElement.prototype.play).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
    expect(api.tweakReplay).toHaveBeenCalledWith(expect.any(String), "k1");
    expect(api.tweakPreview).not.toHaveBeenCalled();
    // A knob turned by hand: what is on show is no longer of these values.
    fireEvent.change(screen.getByRole("slider", { name: "Spring bounce" }), { target: { value: "0.4" } });
    await settle();
    vi.mocked(api.tweakPreview).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    await settle();
    expect(api.tweakPreview).toHaveBeenCalledWith(expect.any(String), "k1", true);
  });

  it("plays at a quarter of the speed when asked, this recording and the ones after it", async () => {
    recorded();
    await shown();
    fireEvent.click(screen.getByRole("radio", { name: "Softer" }));
    await settle();
    fireEvent.playing(clip()!);
    expect(screen.getByRole("radio", { name: "Normal speed" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Quarter speed" }));
    expect(clip()!.playbackRate).toBe(0.25);
    fireEvent.click(screen.getByRole("radio", { name: "Snappier" }));
    await settle();
    expect(clip()!.playbackRate).toBe(0.25);
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it("keeps the last picture, with a quiet sign of work, while the next one is recorded", async () => {
    await shown();
    let give: (p: Awaited<ReturnType<typeof api.tweakPreview>>) => void = () => {};
    vi.mocked(api.tweakPreview).mockImplementation(() => new Promise((resolve) => (give = resolve)));
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    await settle();
    expect(picture()).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
    expect(picture().parentElement).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Replay" })).toBeDisabled();
    await act(async () => give({ frames: [] }));
    expect(picture()).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
    expect(picture().parentElement).toHaveAttribute("aria-busy", "false");
    expect(screen.getByRole("button", { name: "Replay" })).toBeEnabled();
  });

  it("says in the picture's place when the app can't show its screen, and where to watch it", () => {
    const { unmount } = render(<KnobsCard item={{ ...open, input: { ...plain, preview: false } }} onDecide={vi.fn()} />);
    expect(screen.getByText("This app can't show its screen here. Watch it in the Simulator.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Replay speed" })).toBeNull();
    unmount();
    render(<KnobsCard item={{ ...open, input: { ...plain, preview: false, device: true } }} onDecide={vi.fn()} />);
    expect(screen.getByText("This app can't show its screen here. Watch it on the device running it.")).toBeInTheDocument();
    expect(api.tweakPreview).not.toHaveBeenCalled();
  });
});

describe("the card's words", () => {
  it("reads instructions, hints, animations and the preview flag, and drops what names a knob the card doesn't have", () => {
    const view = knobsOf({ ...plain, hints: { "Spring bounce": "bouncy", Nope: "dropped" }, animations: [...plain.animations, { name: "Ghost", knobs: ["Nope"], choices: [] }] });
    expect(view?.instructions).toMatch(/Tap Send/);
    expect(view?.preview).toBe(true);
    expect(view?.hints).toEqual({ "Spring bounce": "bouncy" });
    expect(view?.animations.map((a) => a.name)).toEqual(["How the bubble travels"]);
  });

  it("an older call (no words) is the knobs as sliders, with no picture", () => {
    const view = knobsOf(input);
    expect(view).toMatchObject({ instructions: "", preview: false, animations: [], hints: {} });
    expect(looseKnobs(view!).map((k) => k.id)).toEqual(["Card radius", "Spring bounce"]);
  });

  it("As is is what the app had, each choice sets its own knobs on top, and the knobs say which choice they are on", () => {
    const view = knobsOf(plain)!;
    const choices = choicesFor(view.animations[0], view.tweaks);
    expect(choices.map((c) => c.label)).toEqual(["As is", "Snappier", "Softer"]);
    expect(choices[0].values).toEqual({ "Spring bounce": 0.25 });
    expect(chosenNow(choices, { "Spring bounce": 0.1 }, view.tweaks)).toBe(1);
    expect(chosenNow(choices, { "Spring bounce": 0.25 }, view.tweaks)).toBe(0);
    expect(chosenNow(choices, { "Spring bounce": 0.31 }, view.tweaks)).toBe(-1);
  });

  it("Keep counts what changed", () => {
    const view = knobsOf(plain)!;
    expect(changedCount(view.tweaks, { "Card radius": 18, "Spring bounce": 0.25 })).toBe(0);
    expect(changedCount(view.tweaks, { "Card radius": 30, "Spring bounce": 0.5 })).toBe(2);
    expect([keepWords(0), keepWords(1), keepWords(3)]).toEqual(["Keep it as it is", "Use this 1 change", "Use these 3 changes"]);
  });
});
