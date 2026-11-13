import type { Point } from '../parts/types';
import type { Rect, Size } from './layout';
import { cheapestPath } from './paths';
import type { PinSpot, Side } from './pins';

// How wires run on the canvas: out of the board pin to a lane around the board, then by the cheapest way to the
// part's pin that keeps out of the board's lane and every part, in straight lines with rounded bends. Each wire has a
// lane of its own, so wires side by side don't overlap, and wires from pins nearer the side they go to run nearer the
// board. The cheapest way is the shortest, with each bend costing as much as some length of wire, and wire on top of
// another's costing more; of ways that cost the same, the one nearest the board wins, so a wire keeps to its lane
// until it turns to the part, as a wire laid by hand would.

/** How far out from the board the first lane is, and how far apart lanes are, and wires going round a part. */
const LANE_START = 10;
const LANE_GAP = 6;
/** How far out from a part's frame a wire turns to its pin, and how much farther for each of the part's next pins. */
export const PART_CLEARANCE = 8;
export const PART_STEP = 5;
/**
 * How far wires keep from the frames of parts other than their own, and from their own, which a wire may have to go
 * round to reach its pin. Where there's no way that far from the parts, they keep just off them (TIGHT).
 */
const CLEARANCE = 5;
const OWN_CLEARANCE = 4;
const TIGHT = 1;
/** What a bend costs, as a length of wire; and each pixel of wire on top of another's, besides its length. */
const BEND_COST = 20;
const OVERLAP_COST = 2;
/**
 * How near two wires along the same line are on top of each other. Wires apart on purpose, in lanes or turning to a
 * part's pins, can be nearer than their lines are wide where there's little room, but never as near as this.
 */
const OVERLAP = 1;
/** What each pixel of wire costs for each pixel it is from the board: too little to matter, but for breaking a tie. */
const NEAR_BOARD = 1e-6;

export interface WireEnds {
  /** The board pin's spot, on the board's picture, whose top left corner is at (0, 0). */
  board: PinSpot;
  /** The part pin's spot, on the canvas. */
  part: PinSpot;
  /** The part's frame, which the wire goes round to reach the pin from the way it faces. */
  frame: Rect;
  /** The pin's place among the part's pins facing the same way, from the left or the top (0 for the first). */
  step: number;
  /** How many of the part's pins face that way. */
  steps: number;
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

/** How far `rect` is in front of `frame`'s side that faces `side` (beyond it, and across from it), or Infinity. */
function inFront(frame: Rect, rect: Rect, side: Side): number {
  const facing =
    side === 'up' || side === 'down'
      ? rect.x < frame.x + frame.width && rect.x + rect.width > frame.x
      : rect.y < frame.y + frame.height && rect.y + rect.height > frame.y;
  if (!facing) return Infinity;
  const gap = {
    up: frame.y - (rect.y + rect.height),
    down: rect.y - (frame.y + frame.height),
    left: frame.x - (rect.x + rect.width),
    right: rect.x - (frame.x + frame.width),
  }[side];
  return gap >= 0 ? gap : Infinity;
}

/**
 * How far out from the part's frame the wire turns to its pin: farther for each of the part's next pins, so their
 * wires don't cross on the way in, but nearer together where another part is too near for them all, so they turn
 * before they reach it (`clearance` from it).
 */
function approachDistance({ part, frame, step, steps }: WireEnds, others: readonly Rect[], clearance: number): number {
  const room = Math.min(...others.map((rect) => inFront(frame, rect, part.side))) - clearance - 1;
  const fits = PART_CLEARANCE + (steps - 1) * PART_STEP <= room;
  if (fits || room <= OWN_CLEARANCE) return PART_CLEARANCE + step * PART_STEP;
  return OWN_CLEARANCE + ((room - OWN_CLEARANCE) * (step + 1)) / steps;
}

/** Where a wire turns towards the part's pin: out from its frame, the way the pin faces. */
function approachPoint(wire: WireEnds, others: readonly Rect[], clearance: number): Point {
  const { part, frame } = wire;
  const out = approachDistance(wire, others, clearance);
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

const OPPOSITE: Record<Side, Side> = { up: 'down', down: 'up', left: 'right', right: 'left' };

/** `rect` grown by `by` on every side. */
function grow(rect: Rect, by: number): Rect {
  return { x: rect.x - by, y: rect.y - by, width: rect.width + 2 * by, height: rect.height + 2 * by };
}

/** How far `point` is from the board. */
function fromBoard(point: Point, board: Size): number {
  const dx = Math.max(-point.x, 0, point.x - board.width);
  const dy = Math.max(-point.y, 0, point.y - board.height);
  return Math.hypot(dx, dy);
}

/**
 * The points a wire `out` from the board passes, from the board pin to the part pin, keeping out of the lanes nearer
 * the board and `clearance` from the `others` parts' frames; or null if there's no way.
 */
function route(wire: WireEnds, board: Size, out: number, others: readonly Rect[], taken: Taken, clearance: number) {
  const lane = around(board, out);
  const goal = approachPoint(wire, [...others, around(board, LANE_START)], clearance);
  const keepOut = [lane, grow(wire.frame, OWN_CLEARANCE), ...others.map((rect) => grow(rect, clearance))];
  // Lines a lane's width out from each, so a wire can run beside another round them.
  const beside = (from: number, to: number) => [from - LANE_GAP, from - 2 * LANE_GAP, to + LANE_GAP, to + 2 * LANE_GAP];
  const path = cheapestPath({
    start: exitPoint(wire.board, lane),
    startSide: wire.board.side,
    goal,
    goalSide: OPPOSITE[wire.part.side],
    keepOut,
    xs: keepOut.flatMap((rect) => beside(rect.x, rect.x + rect.width)),
    ys: keepOut.flatMap((rect) => beside(rect.y, rect.y + rect.height)),
    bend: BEND_COST,
    extra: (vertical, at, from, to) => {
      const middle = vertical ? { x: at, y: (from + to) / 2 } : { x: (from + to) / 2, y: at };
      return taken.along(vertical, at, from, to) * OVERLAP_COST + (to - from) * fromBoard(middle, board) * NEAR_BOARD;
    },
  });
  if (!path) return null;
  const ends = [wire.board, wire.part].map(({ x, y }) => ({ x, y }));
  return simplify([ends[0], ...path, ends[1]]);
}

/** The lines wires already run along, so the next ones keep off them. */
class Taken {
  /** Each line's start and end along it, by which way it runs and where it is across, to the pixel. */
  private readonly lines = new Map<string, [at: number, from: number, to: number][]>();

  add(points: readonly Point[]): void {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const vertical = a.x === b.x;
      if (!vertical && a.y !== b.y) continue;
      const [at, from, to] = vertical ? [a.x, a.y, b.y] : [a.y, a.x, b.x];
      const id = `${vertical} ${Math.round(at)}`;
      this.lines.set(id, [...(this.lines.get(id) ?? []), [at, Math.min(from, to), Math.max(from, to)]]);
    }
  }

  /** How much of the line at `at`, from `from` to `to`, runs on top of lines already taken. */
  along(vertical: boolean, at: number, from: number, to: number): number {
    let length = 0;
    for (let near = Math.round(at) - OVERLAP; near <= Math.round(at) + OVERLAP; near++) {
      for (const line of this.lines.get(`${vertical} ${near}`) ?? []) {
        if (Math.abs(line[0] - at) < OVERLAP) length += Math.max(0, Math.min(to, line[2]) - Math.max(from, line[1]));
      }
    }
    return length;
  }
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
 * The points each wire passes, in order, or null for a wire that can't go round the board (from a part on the board,
 * or too near it), which is drawn straight instead. Wires keep out of the frames of `parts` (all of them, wired or
 * not), their own included but for the last line into the pin, unless a part is in the way of the pin, too near it
 * for a wire to pass: then the wire goes round the board alone, behind that part. Wires leaving the same side of the
 * board for the same way round get lanes in order: the one whose pin is nearest the corner they turn at runs nearest
 * the board. Lanes are closer together where a part is too near the board for them all. Wires are routed in order,
 * each keeping off the ones before it where it can.
 */
export function routeWires(wires: readonly WireEnds[], board: Size, parts: readonly Rect[] = []): (Point[] | null)[] {
  const first = around(board, LANE_START);
  const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  const others = wires.map((wire) => parts.filter((rect) => !same(rect, wire.frame)));
  const groups = new Map<string, { index: number; distance: number; room: number }[]>();
  wires.forEach((wire, index) => {
    const exit = exitPoint(wire.board, first);
    const approach = approachPoint(wire, [...others[index], first], CLEARANCE);
    const side = facingSide(approach, first);
    if (!side) return;
    const turn = edgePoint(approach, side, first);
    const { walk, corners } = walkRound(exit, wire.board.side, turn, side, first);
    const towards = corners[0] ?? turn;
    const key = `${wire.board.side} ${walk}`;
    const distance = Math.abs(towards.x - exit.x) + Math.abs(towards.y - exit.y);
    groups.set(key, [...(groups.get(key) ?? []), { index, distance, room: roomTo(approach, side, board) - 1 }]);
  });
  // Lanes stay clear of the parts across from the board's sides, as well as turning before their own parts.
  const onBoard = { x: 0, y: 0, ...board };
  const sides = ['up', 'down', 'left', 'right'] as const;
  const clear = Math.min(...parts.flatMap((rect) => sides.map((side) => inFront(onBoard, rect, side)))) - CLEARANCE - 1;
  const outs = new Map<number, number>();
  for (const group of groups.values()) {
    const room = Math.min(clear, ...group.map((wire) => wire.room));
    const gap = group.length > 1 ? Math.max(0, Math.min(LANE_GAP, (room - LANE_START) / (group.length - 1))) : 0;
    group.sort((a, b) => a.distance - b.distance);
    group.forEach(({ index }, lane) => outs.set(index, LANE_START + lane * gap));
  }
  const taken = new Taken();
  return wires.map((wire, index) => {
    const out = outs.get(index);
    if (out === undefined) return null;
    // Failing a way round the parts, it goes round the board alone, behind the part in its way.
    const points =
      route(wire, board, out, others[index], taken, CLEARANCE) ??
      route(wire, board, out, others[index], taken, TIGHT) ??
      route(wire, board, out, [], taken, TIGHT);
    if (points) taken.add(points);
    return points;
  });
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
