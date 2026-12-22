import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { KnobsCard } from "./KnobsCard";
import { api } from "../api";

const input = {
  title: "Readiness card",
  app: "Tweaks Example",
  tweaks: [
    { id: "Card radius", kind: "number", min: 4, max: 32, default: 18, value: 18 },
    { id: "Spring bounce", kind: "number", min: 0, max: 0.6, default: 0.25, value: 0.25 },
  ],
};
const open = { type: "permission" as const, id: "k1", toolName: "Knobs", input, decision: null };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(api, "tweakSet").mockImplementation(async (_s, _r, _id, value) => ({ value }));
  vi.spyOn(api, "tweakReplay").mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const slider = (name: string) => screen.getByRole("slider", { name });
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(200)));

describe("KnobsCard", () => {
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

  it("Replay plays the animation again", async () => {
    render(<KnobsCard item={open} onDecide={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    await settle();
    expect(api.tweakReplay).toHaveBeenCalledWith(expect.any(String), "k1");
  });

  it("Keep sends what is pending to the app first, then says only that it keeps", async () => {
    const onDecide = vi.fn();
    render(<KnobsCard item={open} onDecide={onDecide} />);
    fireEvent.change(slider("Card radius"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await settle();
    expect(api.tweakSet).toHaveBeenCalledWith(expect.any(String), "k1", "Card radius", 12);
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith("k1", true, JSON.stringify({ choice: "keep" }));
    expect(vi.mocked(api.tweakSet).mock.invocationCallOrder[0]).toBeLessThan(onDecide.mock.invocationCallOrder[0]);
  });

  it("Put it back closes the card without keeping", async () => {
    const onDecide = vi.fn();
    render(<KnobsCard item={open} onDecide={onDecide} />);
    fireEvent.click(screen.getByRole("button", { name: "Put it back" }));
    expect(onDecide).toHaveBeenCalledWith("k1", false);
  });

  it("says plainly when the app doesn't answer, and does not keep", async () => {
    vi.mocked(api.tweakSet).mockRejectedValue("The app is gone.");
    const onDecide = vi.fn();
    render(<KnobsCard item={open} onDecide={onDecide} />);
    fireEvent.change(slider("Card radius"), { target: { value: "12" } });
    await settle();
    expect(screen.getByText(/The app is gone\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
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
