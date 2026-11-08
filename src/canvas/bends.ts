import type { Point } from '../parts/types';

// Bends the user adds to a wire by dragging it (PartConfig.wires): a wire with bends runs straight from one to the
// next, from the board's pin to the part's, instead of round the board.

/** How far `at` is from the line between `a` and `b`. */
function distanceToSegment(at: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.min(Math.max(((at.x - a.x) * dx + (at.y - a.y) * dy) / lengthSquared, 0), 1) : 0;
  return Math.hypot(at.x - (a.x + t * dx), at.y - (a.y + t * dy));
}

/**
 * The bends of a wire drawn through `points` (its two ends and what's between them) with one more where it's grabbed
 * at `at`, on the line nearest it, and that bend's place among them. The points between the ends become bends, so a
 * routed wire keeps its shape as it's first bent by hand.
 */
export function bendAt(points: readonly Point[], at: Point): { bends: Point[]; index: number } {
  let nearest = 0;
  for (let i = 1; i < points.length - 1; i++) {
    if (distanceToSegment(at, points[i], points[i + 1]) < distanceToSegment(at, points[nearest], points[nearest + 1])) {
      nearest = i;
    }
  }
  const bends = points.slice(1, -1).map((point) => ({ ...point }));
  bends.splice(nearest, 0, { ...at });
  return { bends, index: nearest };
}

/** The shortest distance between any two of `points`, or Infinity with fewer than two. */
export function closestPair(points: readonly Point[]): number {
  let closest = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      closest = Math.min(closest, Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y));
    }
  }
  return closest;
}
