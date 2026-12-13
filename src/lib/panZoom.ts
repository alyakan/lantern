/**
 * Pan and zoom for a map drawn bigger than its window (the architecture maps): how a `View` maps the content onto the
 * screen. Pure, so it can be tested without a DOM. A content point (wx, wy) is at (wx * zoom + x, wy * zoom + y) on screen.
 */

export interface Point {
  x: number;
  y: number;
}

export interface View extends Point {
  zoom: number;
}

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 1.6;

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export const toWorld = (view: View, p: Point): Point => ({ x: (p.x - view.x) / view.zoom, y: (p.y - view.y) / view.zoom });
export const toScreen = (view: View, p: Point): Point => ({ x: p.x * view.zoom + view.x, y: p.y * view.zoom + view.y });

/** Zooms by `factor` around `at` (a point in the canvas element): the world point under it stays under it. */
export function zoomAt(view: View, factor: number, at: Point): View {
  const zoom = clampZoom(view.zoom * factor);
  if (zoom === view.zoom) return view;
  const world = toWorld(view, at);
  return { zoom, x: at.x - world.x * zoom, y: at.y - world.y * zoom };
}

export const panBy = (view: View, dx: number, dy: number): View => ({ ...view, x: view.x + dx, y: view.y + dy });
