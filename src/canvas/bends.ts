import type { PartConfig, Point, WireLook } from '../parts/types';
import type { PinName } from '../sim/board';
import type { Rect } from './layout';
import { partFrame, partPinSpots } from './pins';
import { PART_CLEARANCE, PART_STEP } from './routing';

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

/** Where a part's wires start, and what they keep off, for movedTo. */
export interface Surroundings {
  /** The board's pins, by name. */
  boardPins: ReadonlyMap<PinName, Point>;
  /** The board's frame and the other parts'. */
  keepOff: readonly Rect[];
}

/**
 * `part` moved to `at`, with its wires' bends: the last ones, as far back as they're within its reach (its frame grown
 * by as far as its wires turn out to its pins), move as it does, so a wire that goes round it still does; the bend
 * before them moves only along the line from it to them, so a line that went across, or up and down, still does. The
 * rest stay where they are, as does the wire's end at the board. A wire those bends would take over the board or a
 * part, its own or another, farther than it ran over them before, as one moved far can be, loses them instead, and
 * keeps only its colour, so Enki routes it.
 */
export function movedTo(part: PartConfig, at: Point, around: Surroundings): PartConfig {
  const from = part.at;
  if (!from || !part.wires || (from.x === at.x && from.y === at.y)) return { ...part, at };
  const moved = { ...part, at };
  const [dx, dy] = [at.x - from.x, at.y - from.y];
  const [pins, movedPins] = [partPinSpots(part), partPinSpots(moved)];
  const [frame, movedFrame] = [partFrame(part), partFrame(moved)];
  const reach = PART_CLEARANCE + PART_STEP * pins.size;
  const inReach = ({ x, y }: Point) =>
    x >= frame.x - reach && x <= frame.x + frame.width + reach && y >= frame.y - reach && y <= frame.y + frame.height + reach;
  const wires: Record<string, WireLook> = {};
  for (const [pinId, look] of Object.entries(part.wires)) {
    const end = pins.get(pinId);
    if (!look.bends || !end) {
      wires[pinId] = look;
      continue;
    }
    const bends = look.bends.map((bend) => ({ ...bend }));
    // Where the line from the bend that doesn't move all the way went to, before the move.
    let next: Point = end;
    let i = bends.length - 1;
    for (; i >= 0 && inReach(look.bends[i]); i--) {
      next = look.bends[i];
      bends[i] = { x: next.x + dx, y: next.y + dy };
    }
    if (i >= 0 && look.bends[i].x === next.x) bends[i].x += dx;
    else if (i >= 0 && look.bends[i].y === next.y) bends[i].y += dy;
    const start = around.boardPins.get(part.pins[pinId]);
    const before = start ? runsOver([start, ...look.bends, end], frame, around.keepOff) : 0;
    const after = start ? runsOver([start, ...bends, movedPins.get(pinId)!], movedFrame, around.keepOff) : 0;
    if (after <= before + 1) wires[pinId] = { ...look, bends };
    else if (look.colour) wires[pinId] = { colour: look.colour };
  }
  return Object.keys(wires).length ? { ...moved, wires } : (({ wires: _, ...rest }) => rest)(moved);
}

/**
 * How far a wire through `points` runs over `rects`, and over its own part's `frame`, but for its last line, which
 * goes in to its pin.
 */
function runsOver(points: readonly Point[], frame: Rect, rects: readonly Rect[]): number {
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    for (const rect of rects) total += lengthInside(points[i], points[i + 1], rect);
    if (i + 2 < points.length) total += lengthInside(points[i], points[i + 1], frame);
  }
  return total;
}

/** How much of the line from `a` to `b` is inside `rect`, not along its edges (Liang and Barsky's clipping). */
function lengthInside(a: Point, b: Point, rect: Rect): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  let [enter, leave] = [0, 1];
  const sides = [
    [-dx, a.x - rect.x - 0.5],
    [dx, rect.x + rect.width - 0.5 - a.x],
    [-dy, a.y - rect.y - 0.5],
    [dy, rect.y + rect.height - 0.5 - a.y],
  ];
  for (const [toward, room] of sides) {
    if (toward === 0) {
      if (room < 0) return 0;
    } else if (toward < 0) enter = Math.max(enter, room / toward);
    else leave = Math.min(leave, room / toward);
  }
  return leave > enter ? (leave - enter) * Math.hypot(dx, dy) : 0;
}
