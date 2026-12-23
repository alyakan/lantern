import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VariationsCard } from "./VariationsCard";
import { api } from "../api";

const input = { title: "Readiness card", variations: [{ label: "Ring", width: 200, height: 100 }, { label: "Bar", width: 200, height: 100, note: "Flat" }] };
const open = { type: "permission" as const, id: "v1", toolName: "Variations", input, decision: null };

beforeEach(() => {
  vi.spyOn(api, "permissionImage").mockImplementation(async (_slot, _id, i) => ({ media_type: "image/jpeg", data: `pic${i}` }));
});
afterEach(() => vi.restoreAllMocks());

const said = (call: unknown[]) => JSON.parse(call[2] as string);

describe("VariationsCard", () => {
  it("fetches each picture by its index, then uses the version on show", async () => {
    const onDecide = vi.fn();
    render(<VariationsCard item={open} onDecide={onDecide} />);
    await waitFor(() => expect(screen.getByAltText("Ring")).toHaveAttribute("src", "data:image/jpeg;base64,pic0"));
    expect(screen.getByAltText("Bar: Flat")).toHaveAttribute("src", "data:image/jpeg;base64,pic1");
    expect(api.permissionImage).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Use Ring" }));
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide.mock.calls[0].slice(0, 2)).toEqual(["v1", true]);
    expect(said(onDecide.mock.calls[0])).toEqual({ choice: "use", index: 0 });
  });

  it("a tap on a picture selects that version and points at the spot, which goes with the answer", async () => {
    const onDecide = vi.fn();
    render(<VariationsCard item={open} onDecide={onDecide} />);
    const bar = await screen.findByAltText("Bar: Flat");
    bar.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.click(bar, { clientX: 50, clientY: 25 });
    expect(screen.getByLabelText("The spot you pointed at")).toBeInTheDocument();
    expect(screen.getByText(/You pointed at Bar/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use Bar" }));
    expect(said(onDecide.mock.calls[0])).toEqual({ choice: "use", index: 1, point: { variation: 1, x: 0.25, y: 0.25 } });
  });

  it("a picture that fails says so for itself with a Retry, and the others carry on", async () => {
    let tries = 0;
    vi.spyOn(api, "permissionImage").mockImplementation(async (_slot, _id, i) => {
      if (i === 1 && tries++ === 0) throw new Error("not connected");
      return { media_type: "image/jpeg", data: `pic${i}` };
    });
    render(<VariationsCard item={open} onDecide={vi.fn()} />);
    expect(await screen.findByAltText("Ring")).toBeInTheDocument();
    expect(await screen.findByText("This picture didn’t load.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByAltText("Bar: Flat")).toHaveAttribute("src", "data:image/jpeg;base64,pic1");
    // Only the failed one was asked for again.
    expect(api.permissionImage).toHaveBeenCalledTimes(3);
  });

  it("a mix needs words, and goes with them", async () => {
    const onDecide = vi.fn();
    render(<VariationsCard item={open} onDecide={onDecide} />);
    await screen.findByAltText("Ring");
    fireEvent.click(screen.getByRole("button", { name: "Mix…" }));
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByText(/Say what to mix/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/note for Claude/), { target: { value: "Ring with the bar's colour" } });
    fireEvent.click(screen.getByRole("button", { name: "Mix…" }));
    expect(said(onDecide.mock.calls[0])).toEqual({ choice: "mix", note: "Ring with the bar's colour" });
  });

  it("Not these sends none, with the note if there is one", async () => {
    const onDecide = vi.fn();
    render(<VariationsCard item={open} onDecide={onDecide} />);
    await screen.findByAltText("Ring");
    fireEvent.change(screen.getByPlaceholderText(/note for Claude/), { target: { value: "Too busy" } });
    fireEvent.click(screen.getByRole("button", { name: "Not these" }));
    expect(said(onDecide.mock.calls[0])).toEqual({ choice: "none", note: "Too busy" });
  });

  it("an answered card is a line in words and fetches nothing", () => {
    const pick = JSON.stringify({ choice: "use", index: 1 });
    render(<VariationsCard item={{ ...open, decision: "allowed", note: pick }} onDecide={() => {}} />);
    expect(api.permissionImage).not.toHaveBeenCalled();
    expect(screen.getByText(/Readiness card/)).toBeInTheDocument();
    expect(screen.getByText(/Bar/)).toBeInTheDocument();
  });

  it("a card it can't read says so instead of showing nothing", () => {
    render(<VariationsCard item={{ ...open, input: { title: 3 } }} onDecide={() => {}} />);
    expect(screen.getByText(/couldn't be read/)).toBeInTheDocument();
  });
});
