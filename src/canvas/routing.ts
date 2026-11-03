import type { Point } from '../parts/types';
import type { Rect, Size } from './layout';
import type { PinSpot, Side } from './pins';

// How wires run on the canvas: out of the board pin to a lane around the board, along the lane to the side the part
// is on, then across to the part and into its pin, in straight lines with rounded bends. Each wire has a lane of its
// own, so wires side by side don't overlap, and wires from pins nearer the side they go to run nearer the board.

/** How far out from the board the first lane is, and how far apart lanes are. */
const LANE_START = 10;
const LANE_GAP = 6;
/** How far out from a part's frame a wire turns to its pin, and how much farther for each of the part's next pins. */
const PART_CLEARANCE = 8;
const PART_STEP = 5;

export interface WireEnds {
  /** The board pin's spot, on the board's picture, whose top left corner is at (0, 0). */
  board: PinSpot;
  /** The part pin's spot, on the canvas. */
  part: PinSpot;
  /** The part's frame, which the wire goes round to reach the pin from the way it faces. */
  frame: Rect;
  /** The pin's place among the part's pins facing the same way, from the left or the top (0 for the first). */
  step: number;
}

type Walk = 'clockwise' | 'anticlockwise' | 'none';

/** The board's rectangle grown by `by` on every side. */
function around(board: Size, by: number): Rect {
  return { x: -by, y: -by, width: board.width + 2 * by, height: board.height + 2 * by };
}

/** Where a wire leaves the pin at `spot` and meets the edge of `lane`, going the way the pin faces. */
function exitPoint(spot: PinSpot, lane: Rect): Point {
  switch (spot.side) {
    case 'up':
      return { x: spot.x, y: lane.y };
    case 'down':
      return { x: spot.x, y: lane.y + lane.height };
    case 'left':
      return { x: lane.x, y: spot.y };
    case 'right':
      return { x: lane.x + lane.width, y: spot.y };
  }
}

/** Where a wire turns towards the part's pin: out from its frame, the way the pin faces. */
function approachPoint({ part, frame, step }: WireEnds): Point {
  const out = PART_CLEARANCE + step * PART_STEP;
  switch (part.side) {
    case 'up':
      return { x: part.x, y: frame.y - out };
    case 'down':
      return { x: part.x, y: frame.y + frame.height + out };
    case 'left':
      return { x: frame.x - out, y: part.y };
    case 'right':
      return { x: frame.x + frame.width + out, y: part.y };
  }
}

/** The side of `lane` that faces `point`, or null if the point is inside it. */
function facingSide(point: Point, lane: Rect): Side | null {
  if (point.x >= lane.x + lane.width) return 'right';
  if (point.x <= lane.x) return 'left';
  if (point.y <= lane.y) return 'up';
  if (point.y >= lane.y + lane.height) return 'down';
  return null;
}

/** Where on the edge of `lane`, `point` (just outside it on `side`) is nearest. */
function edgePoint(point: Point, side: Side, lane: Rect): Point {
  const clampX = Math.min(Math.max(point.x, lane.x), lane.x + lane.width);
  const clampY = Math.min(Math.max(point.y, lane.y), lane.y + lane.height);
  if (side === 'left') return { x: lane.x, y: clampY };
  if (side === 'right') return { x: lane.x + lane.width, y: clampY };
  if (side === 'up') return { x: clampX, y: lane.y };
  return { x: clampX, y: lane.y + lane.height };
}

/** How far round `lane`'s edge `point` is, clockwise from the top left corner. */
function edgeDistance(point: Point, side: Side, lane: Rect): number {
  const { x, y, width: w, height: h } = lane;
  if (side === 'up') return point.x - x;
  if (side === 'right') return w + (point.y - y);
  if (side === 'down') return w + h + (x + w - point.x);
  return 2 * w + h + (y + h - point.y);
}

/** Which way round the board a wire from `from` to `to` (both on `lane`'s edge) goes, and the corners it passes. */
function walkRound(from: Point, fromSide: Side, to: Point, toSide: Side, lane: Rect): { walk: Walk; corners: Point[] } {
  const { x, y, width: w, height: h } = lane;
  const perimeter = 2 * (w + h);
  const start = edgeDistance(from, fromSide, lane);
  const clockwise = (edgeDistance(to, toSide, lane) - start + perimeter) % perimeter;
  if (clockwise === 0) return { walk: 'none', corners: [] };
  const goClockwise = clockwise <= perimeter - clockwise;
  const length = goClockwise ? clockwise : perimeter - clockwise;
  const corners = [
    { at: 0, point: { x, y } },
    { at: w, point: { x: x + w, y } },
    { at: w + h, point: { x: x + w, y: y + h } },
    { at: 2 * w + h, point: { x, y: y + h } },
  ]
    .map(({ at, point }) => ({ point, along: ((goClockwise ? at - start : start - at) + perimeter) % perimeter }))
    .filter(({ along }) => along > 0 && along < length)
    .sort((a, b) => a.along - b.along);
  return { walk: goClockwise ? 'clockwise' : 'anticlockwise', corners: corners.map((corner) => corner.point) };
}

/** Whether the line from `a` to `b` (across or up and down) passes through the inside of `rect`. */
function crosses(a: Point, b: Point, rect: Rect): boolean {
  const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
  const [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return left < rect.x + rect.width && right > rect.x && top < rect.y + rect.height && bottom > rect.y;
}

/** The points a wire `out` from the board passes, from the board pin to the part pin, or null if it can't be routed. */
function route(wire: WireEnds, board: Size, out: number): Point[] | null {
  const lane = around(board, out);
  const exit = exitPoint(wire.board, lane);
  const approach = approachPoint(wire);
  const side = facingSide(approach, lane);
  if (!side) return null;
  const turn = edgePoint(approach, side, lane);
  const { corners } = walkRound(exit, wire.board.side, turn, side, lane);
  // From the lane to the part: straight out from the board, then across to the approach point, unless that goes
  // through the part.
  const away = side === 'left' || side === 'right' ? { x: approach.x, y: turn.y } : { x: turn.x, y: approach.y };
  const across = side === 'left' || side === 'right' ? { x: turn.x, y: approach.y } : { x: approach.x, y: turn.y };
  const { x, y, width, height } = wire.frame;
  const inner = { x: x + 1, y: y + 1, width: width - 2, height: height - 2 };
  const bend = crosses(turn, away, inner) || crosses(away, approach, inner) ? across : away;
  const ends = [wire.board, wire.part].map(({ x, y }) => ({ x, y }));
  const points = simplify([ends[0], exit, ...corners, turn, bend, approach, ends[1]]);
  // Only the ends may be on the board: its pin's, out to the lane.
  const onBoard = { x: 0, y: 0, ...board };
  for (let i = 1; i < points.length - 1; i++) if (crosses(points[i], points[i + 1], onBoard)) return null;
  return points;
}

/** The points without repeats, and without those in the middle of a straight line. */
function simplify(points: Point[]): Point[] {
  const kept: Point[] = [];
  for (const point of points) {
    const last = kept.at(-1);
    if (last && last.x === point.x && last.y === point.y) continue;
    const before = kept.at(-2);
    if (before && last && ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))) {
      kept[kept.length - 1] = point;
    } else {
      kept.push(point);
    }
  }
  return kept;
}

/** How far from the board a lane on `side` can go before it reaches `point`. */
function roomTo(point: Point, side: Side, board: Size): number {
  if (side === 'right') return point.x - board.width;
  if (side === 'left') return -point.x;
  if (side === 'up') return -point.y;
  return point.y - board.height;
}

/**
 * The points each wire passes, in order, or null for a wire that can't go round the board (a part on the board, or
 * too near it), which is drawn straight instead. Wires leaving the same side of the board for the same way round get
 * lanes in order: the one whose pin is nearest the corner they turn at runs nearest the board. Lanes are closer
 * together where a part is too near the board for them all.
 */
export function routeWires(wires: readonly WireEnds[], board: Size): (Point[] | null)[] {
  const first = around(board, LANE_START);
  const groups = new Map<string, { index: number; distance: number; room: number }[]>();
  wires.forEach((wire, index) => {
    const exit = exitPoint(wire.board, first);
    const approach = approachPoint(wire);
    const side = facingSide(approach, first);
    if (!side) return;
    const turn = edgePoint(approach, side, first);
    const { walk, corners } = walkRound(exit, wire.board.side, turn, side, first);
    const towards = corners[0] ?? turn;
    const key = `${wire.board.side} ${walk}`;
    const distance = Math.abs(towards.x - exit.x) + Math.abs(towards.y - exit.y);
    groups.set(key, [...(groups.get(key) ?? []), { index, distance, room: roomTo(approach, side, board) - 1 }]);
  });
  const outs = new Map<number, number>();
  for (const group of groups.values()) {
    const room = Math.min(...group.map((wire) => wire.room));
    const gap = group.length > 1 ? Math.min(LANE_GAP, (room - LANE_START) / (group.length - 1)) : LANE_GAP;
    group.sort((a, b) => a.distance - b.distance).forEach(({ index }, lane) => outs.set(index, LANE_START + lane * gap));
  }
  return wires.map((wire, index) => (outs.has(index) ? route(wire, board, outs.get(index)!) : null));
}

/** The points as an SVG path of straight lines, with each bend rounded. */
export function roundedPath(points: readonly Point[], radius = 5): string {
  const round = (n: number) => Math.round(n * 10) / 10;
  let path = `M ${round(points[0].x)} ${round(points[0].y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [before, at, after] = [points[i - 1], points[i], points[i + 1]];
    const r = Math.min(radius, length(before, at) / 2, length(at, after) / 2);
    const into = towards(at, before, r);
    const out = towards(at, after, r);
    path += ` L ${round(into.x)} ${round(into.y)} Q ${round(at.x)} ${round(at.y)} ${round(out.x)} ${round(out.y)}`;
  }
  const last = points.at(-1)!;
  return `${path} L ${round(last.x)} ${round(last.y)}`;
}

/** The point halfway along the lines through `points`. */
export function halfway(points: readonly Point[]): Point {
  const total = points.slice(1).reduce((sum, point, i) => sum + length(points[i], point), 0);
  let left = total / 2;
  for (let i = 1; i < points.length; i++) {
    const step = length(points[i - 1], points[i]);
    if (step >= left) return towards(points[i - 1], points[i], left);
    left -= step;
  }
  return points.at(-1)!;
}

/**
 * Where a board pin is round the board's edge, clockwise from its top left corner, for placing parts in the order of
 * the pins they're wired to, so their wires don't cross.
 */
export function aroundBoard(spot: PinSpot, board: Size): number {
  return edgeDistance(spot, spot.side, { x: 0, y: 0, ...board });
}

function length(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** The point `distance` from `from` towards `to`. */
function towards(from: Point, to: Point, distance: number): Point {
  const total = length(from, to) || 1;
  return { x: from.x + ((to.x - from.x) * distance) / total, y: from.y + ((to.y - from.y) * distance) / total };
}
