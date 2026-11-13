import type { PartConfig, Point } from '../parts/types';
import type { BoardModel } from '../sim/boards';
import { boardSize, type Rect } from './layout';
import { boardPinSpots, partFrame, wireEnds, wiresOf, type CanvasWire } from './pins';
import { routeWires } from './routing';

/** Each wire of `parts` (at their positions) on `board`, with the points Enki routes it through, or null. */
export function routed(board: BoardModel, parts: readonly PartConfig[]): { wire: CanvasWire; route: Point[] | null }[] {
  const wires = wiresOf(parts, boardPinSpots(board), board.i2c);
  const routes = routeWires(wires.map(wireEnds), boardSize(board), parts.map(partFrame));
  return wires.map((wire, i) => ({ wire, route: routes[i] }));
}

/** Whether the line from `a` to `b` (across or up and down) runs inside `rect`. */
function inside(a: Point, b: Point, rect: Rect): boolean {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return left < rect.x + rect.width && right > rect.x && top < rect.y + rect.height && bottom > rect.y;
}

/**
 * The frames of `parts` that a wire through `route` runs behind: any part's for each line but the last, which goes
 * into the pin of the wire's own part.
 */
export function behind(route: readonly Point[], parts: readonly PartConfig[], own: PartConfig): string[] {
  const names = new Set<string>();
  for (let i = 1; i < route.length; i++) {
    for (const part of parts) {
      if (i === route.length - 1 && part === own) continue;
      if (inside(route[i - 1], route[i], partFrame(part))) names.add(part.name);
    }
  }
  return [...names];
}

/** How far the ranges from `a` to `b` and from `c` to `d` overlap. */
function overlap(a: number, b: number, c: number, d: number): number {
  return Math.max(0, Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d)));
}

/** How long two routes run on top of each other: along the same line, nearer than `near` pixels. */
export function onTop(a: readonly Point[], b: readonly Point[], near = 1): number {
  let length = 0;
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      const [p, q, r, s] = [a[i - 1], a[i], b[j - 1], b[j]];
      if (p.x === q.x && r.x === s.x && Math.abs(p.x - r.x) < near) length += overlap(p.y, q.y, r.y, s.y);
      if (p.y === q.y && r.y === s.y && Math.abs(p.y - r.y) < near) length += overlap(p.x, q.x, r.x, s.x);
    }
  }
  return length;
}
