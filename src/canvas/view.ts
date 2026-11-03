import type { Point } from '../parts/types';

/** What part of the canvas shows: where its (0, 0) is in the viewport, and how many screen pixels a canvas pixel takes. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** `view` at `zoom`, with the canvas position at `at` in the viewport still there. */
export function zoomedAt(view: View, zoom: number, at: Point): View {
  const to = clampZoom(zoom);
  return { x: at.x - ((at.x - view.x) * to) / view.zoom, y: at.y - ((at.y - view.y) * to) / view.zoom, zoom: to };
}

/**
 * `view` after two fingers moved from `from` to `to` (in the viewport): zoomed by how much farther apart they are, and
 * moved so the canvas position that was midway between them still is.
 */
export function pinched(view: View, from: readonly [Point, Point], to: readonly [Point, Point]): View {
  const apart = ([a, b]: readonly [Point, Point]) => Math.hypot(b.x - a.x, b.y - a.y);
  const middle = ([a, b]: readonly [Point, Point]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const zoom = clampZoom(view.zoom * (apart(to) / (apart(from) || 1)));
  const [was, now] = [middle(from), middle(to)];
  const canvas = { x: (was.x - view.x) / view.zoom, y: (was.y - view.y) / view.zoom };
  return { x: now.x - canvas.x * zoom, y: now.y - canvas.y * zoom, zoom };
}
