import { chipSize } from '../ChipView';
import { matrixModules } from '../parts/ledMatrix';
import type { PartConfig, PartKind, Point } from '../parts/types';
import type { BoardModel } from '../sim/boards';

// Where things are on the canvas: the board with its top left corner at (0, 0), and each part in a frame around its
// picture, with its name above and a reading below. Positions are CSS pixels at 100% zoom.

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Point, Size {}

/** Parts snap to this grid as they're dragged, and the arrow keys move them this far. */
export const GRID = 10;
/** The room left between parts when Enki places them, and between a part and the board, where wires run. */
const GAP = 20;
const BOARD_GAP = 40;
/** Parts go in columns right of the board, starting a new one past this height or the board's, whichever is more. */
const COLUMN_HEIGHT = 480;

/** The frame around a part's picture: its border, padding, the line with its name, and the line with its reading. */
export const FRAME = { border: 1, padding: 6, name: 18, reading: 16, minWidth: 100 };

/** The size of each part's picture, as the Wokwi element draws it, or Enki (the LED matrix, MatrixVisual). */
const PICTURES: Record<PartKind, Size> = {
  led: { width: 40, height: 50 },
  button: { width: 68, height: 49 },
  potentiometer: { width: 76, height: 80 },
  buzzer: { width: 75, height: 84 },
  servo: { width: 171, height: 123 },
  ultrasonic: { width: 171, height: 98 },
  sevenSegment: { width: 48, height: 87 },
  lcd: { width: 303, height: 140 },
  ledMatrix: { width: 160, height: 128 },
  lightSensor: { width: 174, height: 62 },
};

/** The Arduino boards' pictures; bare chips are drawn by ChipView. The Leonardo is drawn at the Uno's size. */
const BOARD_PICTURES: Partial<Record<string, Size>> = {
  uno: { width: 275, height: 206 },
  leonardo: { width: 275, height: 206 },
  nano: { width: 170, height: 71 },
  mega: { width: 388, height: 196 },
};

export function boardSize(board: BoardModel): Size {
  return BOARD_PICTURES[board.id] ?? chipSize(board.chip!.pins.length);
}

/**
 * A part as far as its picture's size goes: its kind, which is enough for a new part, or the part, as an LED matrix's
 * picture is as long as its row of modules.
 */
export type Pictured = PartKind | Pick<PartConfig, 'kind' | 'variant'>;

/** Each LED matrix module after the first adds its 120 px of dots and a gap before them (MatrixVisual). */
export const MATRIX_MODULE = { width: 120, gap: 4 };

export function pictureSize(part: Pictured): Size {
  if (typeof part === 'string') return PICTURES[part];
  const picture = PICTURES[part.kind];
  if (part.kind !== 'ledMatrix') return picture;
  return { ...picture, width: picture.width + (matrixModules(part) - 1) * (MATRIX_MODULE.width + MATRIX_MODULE.gap) };
}

/** The size of a part's frame on the canvas. */
export function frameSize(part: Pictured): Size {
  const picture = pictureSize(part);
  const edge = 2 * (FRAME.border + FRAME.padding);
  return { width: Math.max(FRAME.minWidth, picture.width + edge), height: picture.height + FRAME.name + FRAME.reading + edge };
}

/** Where a part's picture is in its frame: under its name, in the middle. */
export function pictureOffset(part: Pictured): Point {
  const inside = FRAME.border + FRAME.padding;
  return { x: inside + (frameSize(part).width - 2 * inside - pictureSize(part).width) / 2, y: inside + FRAME.name };
}

export function snap(value: number): number {
  return Math.round(value / GRID) * GRID;
}

function frameAt(part: PartConfig, at: Point): Rect {
  return { ...at, ...frameSize(part) };
}

/** Whether `a` and `b` come within `gap` of each other. */
function near(a: Rect, b: Rect, gap: number): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

/**
 * The first spot for a frame of `size` that's clear of `taken` (the board, then parts): in columns right of the board,
 * each top to bottom.
 */
function freeSpot(size: Size, taken: readonly Rect[], board: Size): Point {
  const bottom = Math.max(board.height, COLUMN_HEIGHT);
  for (let x = Math.ceil((board.width + BOARD_GAP) / GRID) * GRID; ; x += GRID) {
    for (let y = 0; y === 0 || y + size.height <= bottom; y += GRID) {
      const spot = { x, y, ...size };
      if (!near(taken[0], spot, BOARD_GAP) && !taken.slice(1).some((rect) => near(rect, spot, GAP))) return { x, y };
    }
  }
}

/**
 * Where a part of `kind` dropped at `at` goes: there, unless its frame would overlap another's (`others`' frames), when
 * it goes to the nearest spot on the grid that's GRID clear of them, and of the board unless it was dropped on that.
 * With `way` (an arrow key's step), it goes on that way instead, to the first such spot past what's in its way.
 */
export function dropSpot(kind: Pictured, at: Point, others: readonly Rect[], board: Size, way?: Point): Point {
  const size = frameSize(kind);
  const boardRect = { x: 0, y: 0, ...board };
  if (!others.some((rect) => near(rect, { ...at, ...size }, 0))) return at;
  const onBoard = near(boardRect, { ...at, ...size }, 0);
  const clear = (spot: Point) => {
    const rect = { ...spot, ...size };
    return !others.some((other) => near(other, rect, GRID)) && (onBoard || !near(boardRect, rect, GRID));
  };
  if (way) {
    for (let step = 1; ; step++) {
      const spot = { x: at.x + way.x * step, y: at.y + way.y * step };
      if (clear(spot)) return spot;
    }
  }
  // Rings of spots round `at`, each a step farther out: a spot on ring n is at least n steps away.
  let best = at;
  let distance = Infinity;
  for (let ring = 1; ring * GRID <= distance; ring++) {
    for (let i = -ring; i <= ring; i++) {
      for (const [x, y] of [[i, -ring], [i, ring], [-ring, i], [ring, i]]) {
        const spot = { x: at.x + x * GRID, y: at.y + y * GRID };
        const far = Math.hypot(x, y) * GRID;
        if (far < distance && clear(spot)) [best, distance] = [spot, far];
      }
    }
  }
  return best;
}

/**
 * The parts, each with a position: those without one (from an example, or a project saved before the canvas) get a
 * spot clear of the board and the other parts, in the order of `rank` (lowest first), else as they're listed. The
 * same array if every part has one.
 */
export function placeParts(parts: readonly PartConfig[], board: Size, rank?: (part: PartConfig) => number): PartConfig[] {
  if (parts.every((part) => part.at)) return parts as PartConfig[];
  const taken: Rect[] = [{ x: 0, y: 0, ...board }, ...parts.filter((p) => p.at).map((p) => frameAt(p, p.at!))];
  const unplaced = parts.filter((part) => !part.at);
  if (rank) unplaced.sort((a, b) => rank(a) - rank(b));
  const placed = new Map<PartConfig, Point>();
  for (const part of unplaced) {
    const at = freeSpot(frameSize(part), taken, board);
    taken.push(frameAt(part, at));
    placed.set(part, at);
  }
  return parts.map((part) => (part.at ? part : { ...part, at: placed.get(part)! }));
}

/** The parts, without the positions of those that would be on the board, so placeParts finds them room. */
export function clearOfBoard(parts: readonly PartConfig[], board: Size): PartConfig[] {
  const onBoard = (part: PartConfig) => part.at && near(frameAt(part, part.at), { x: 0, y: 0, ...board }, 0);
  if (!parts.some(onBoard)) return parts as PartConfig[];
  return parts.map((part) => {
    if (!onBoard(part)) return part;
    const moved = { ...part };
    delete moved.at;
    return moved;
  });
}

/** The smallest rectangle around the board, the placed parts and the bends of their wires. */
export function contentBounds(parts: readonly PartConfig[], board: Size): Rect {
  const bends = parts.flatMap((part) => Object.values(part.wires ?? {}).flatMap((look) => look.bends ?? []));
  const rects = [
    { x: 0, y: 0, ...board },
    ...parts.filter((p) => p.at).map((p) => frameAt(p, p.at!)),
    ...bends.map((bend) => ({ ...bend, width: 0, height: 0 })),
  ];
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}
