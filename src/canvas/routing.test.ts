import { expect, test } from 'vitest';
import type { PartConfig, Point } from '../parts/types';
import { BOARDS } from '../sim/boards';
import { boardSize, frameSize, type Rect } from './layout';
import { boardPinSpots, partPinSpots } from './pins';
import { aroundBoard, halfway, roundedPath, routeWires, type WireEnds } from './routing';

const uno = BOARDS.uno;
const unoSpots = boardPinSpots(uno);

/** A wire from the board's pin `pin` to the one pin of a part of `kind` at `at`. */
function wireTo(boardPin: string, kind: PartConfig['kind'], at: Point, board = uno): WireEnds {
  const part: PartConfig = { id: 'p', kind, name: 'p', pins: {}, at };
  const [spot] = partPinSpots(part).values();
  const frame: Rect = { ...at, ...frameSize(kind) };
  return { board: boardPinSpots(board).get(boardPin)!, part: spot, frame, step: 0 };
}

/** Whether any line of the route but the first (out of the board pin) goes over the board. */
function overBoard(points: Point[], board = uno): boolean {
  const { width, height } = boardSize(board);
  return points.slice(1, -1).some((point, i) => {
    const next = points[i + 2];
    const [left, right] = [Math.min(point.x, next.x), Math.max(point.x, next.x)];
    const [top, bottom] = [Math.min(point.y, next.y), Math.max(point.y, next.y)];
    return left < width && right > 0 && top < height && bottom > 0;
  });
}

test('a wire goes up out of the header, round the board’s corner, and into an LED’s leg from below', () => {
  const [route] = routeWires([wireTo('13', 'led', { x: 300, y: 0 })], boardSize(uno));
  expect(route).toEqual([
    { x: 125, y: 9 },
    { x: 125, y: -10 },
    { x: 285, y: -10 },
    { x: 285, y: 106 },
    { x: 355, y: 106 },
    { x: 355, y: 67 },
  ]);
});

test('wires never cross the board: from the bottom header, or from a chip’s far side', () => {
  const [fromA0] = routeWires([wireTo('A0', 'potentiometer', { x: 300, y: 300 })], boardSize(uno));
  expect(fromA0![1]).toEqual({ x: 208, y: 216 });
  expect(overBoard(fromA0!)).toBe(false);
  const pic = BOARDS.pic16f877a;
  const [fromRa0] = routeWires([wireTo('RA0', 'led', { x: 380, y: 100 }, pic)], boardSize(pic));
  expect(fromRa0![1]).toEqual({ x: -10, y: boardPinSpots(pic).get('RA0')!.y });
  expect(overBoard(fromRa0!, pic)).toBe(false);
});

test('of wires going the same way round, the one from the pin nearest the corner runs nearest the board', () => {
  const routes = routeWires(
    [wireTo('13', 'led', { x: 300, y: 0 }), wireTo('12', 'led', { x: 300, y: 120 })],
    boardSize(uno),
  );
  expect(routes[0]![1]).toEqual({ x: 125, y: -16 });
  expect(routes[1]![1]).toEqual({ x: 134.5, y: -10 });
});

test('a part on the board gets no route, and is drawn straight', () => {
  expect(routeWires([wireTo('13', 'led', { x: 100, y: 50 })], boardSize(uno))).toEqual([null]);
});

test('bends are rounded, and the middle is half the length along', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 0, y: 20 },
    { x: 40, y: 20 },
  ];
  expect(roundedPath(points)).toBe('M 0 0 L 0 15 Q 0 20 5 20 L 40 20');
  expect(halfway(points)).toEqual({ x: 10, y: 20 });
});

test('pins go round the board clockwise from its top left corner', () => {
  const size = boardSize(uno);
  const order = ['2', '13', 'A5', 'A0'].map((pin) => aroundBoard(unoSpots.get(pin)!, size));
  // The top header from left to right is 13 … 2, then the right side, then the bottom from right to left.
  expect(order[1]).toBeLessThan(order[0]);
  expect(order[0]).toBeLessThan(order[2]);
  expect(order[2]).toBeLessThan(order[3]);
});
