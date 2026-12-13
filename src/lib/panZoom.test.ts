import { describe, expect, it } from "vitest";
import { clampZoom, MAX_ZOOM, MIN_ZOOM, panBy, toScreen, toWorld, zoomAt, type View } from "./panZoom";

const view: View = { x: 100, y: 50, zoom: 0.5 };

describe("the view", () => {
  it("maps the world onto the screen and back", () => {
    expect(toScreen(view, { x: 200, y: 200 })).toEqual({ x: 200, y: 150 });
    expect(toWorld(view, { x: 200, y: 150 })).toEqual({ x: 200, y: 200 });
    const p = { x: -37.5, y: 812 };
    const round = toWorld(view, toScreen(view, p));
    expect(round.x).toBeCloseTo(p.x);
    expect(round.y).toBeCloseTo(p.y);
  });

  it("zooms around the cursor, which keeps the world point under it", () => {
    const at = { x: 300, y: 220 };
    const before = toWorld(view, at);
    const z = zoomAt(view, 1.5, at);
    expect(z.zoom).toBeCloseTo(0.75);
    const after = toWorld(z, at);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("stops zooming at the limits, and a zoom that changes nothing returns the same view", () => {
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    const max: View = { x: 1, y: 2, zoom: MAX_ZOOM };
    expect(zoomAt(max, 2, { x: 10, y: 10 })).toBe(max);
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, 100, { x: 0, y: 0 }).zoom).toBe(MAX_ZOOM);
  });

  it("pans in screen pixels", () => {
    expect(panBy(view, -30, 12)).toEqual({ x: 70, y: 62, zoom: 0.5 });
  });
});
