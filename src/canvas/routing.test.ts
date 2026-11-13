import { describe, expect, test } from 'vitest';
import { PIN_WIRING } from '../parts/lcd';
import { partPins } from '../parts/partTypes';
import type { PartConfig, PartKind, Point } from '../parts/types';
import { BOARDS, type BoardModel } from '../sim/boards';
import { seededRandom } from '../sim/inputs';
import { boardSize, frameSize, snap, type Rect } from './layout';
import { boardPinSpots, partPinSpots } from './pins';
import { aroundBoard, halfway, roundedPath, routeWires, type WireEnds } from './routing';
import { behind, onTop, routed } from './testRoutes';

const uno = BOARDS.uno;
const unoSpots = boardPinSpots(uno);

/** A wire from the board's pin `pin` to the one pin of a part of `kind` at `at`. */
function wireTo(boardPin: string, kind: PartConfig['kind'], at: Point, board = uno): WireEnds {
  const part: PartConfig = { id: 'p', kind, name: 'p', pins: {}, at };
  const [spot] = partPinSpots(part).values();
  const frame: Rect = { ...at, ...frameSize(kind) };
  return { board: boardPinSpots(board).get(boardPin)!, part: spot, frame, step: 0, steps: 1 };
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
  // Straight down from the header, past the board, and into the knob's leg from below.
  expect(fromA0).toEqual([
    { x: 208, y: 191.5 },
    { x: 208, y: 436 },
    { x: 351, y: 436 },
    { x: 351, y: 393.5 },
  ]);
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

// Roadmap week 55.
describe('wires go round the parts', () => {
  /** A part of `kind` named `id`, at `at`, with its pins wired as `pins` says. */
  const part = (id: string, kind: PartKind, at: Point, pins: Record<string, string>, variant?: string): PartConfig => ({
    id,
    kind,
    name: id,
    pins,
    at,
    ...(variant && { variant }),
  });

  /** An LCD wired to pins as in the distance meter example. */
  const LCD_PINS = { rs: '12', e: '11', d4: '5', d5: '4', d6: '3', d7: '2' };

  test('a wire goes round a part in its way, between it and the next', () => {
    const parts = [
      part('knob', 'potentiometer', { x: 320, y: 60 }, { pin: 'A0' }),
      part('led', 'led', { x: 460, y: 40 }, { pin: '13' }),
    ];
    const [knob, led] = routed(BOARDS.uno, parts);
    // Along the top, down between the knob and the LED, and into the LED's leg from below.
    expect(led.route).toEqual([
      { x: 125, y: 9 },
      { x: 125, y: -10 },
      { x: 425, y: -10 },
      { x: 425, y: 146 },
      { x: 515, y: 146 },
      { x: 515, y: 107 },
    ]);
    expect(behind(knob.route!, parts, knob.wire.part)).toEqual([]);
  });

  test('wires going round the same part run apart, each nearest the board where it can', () => {
    const parts = [
      part('servo', 'servo', { x: 320, y: 0 }, { signal: '9' }),
      part('a', 'led', { x: 530, y: 0 }, { pin: '13' }),
      part('b', 'led', { x: 650, y: 0 }, { pin: '12' }),
    ];
    const routes = routed(BOARDS.uno, parts).map(({ wire, route }) => {
      expect(behind(route!, parts, wire.part)).toEqual([]);
      return route!;
    });
    // Each goes down the gap before its LED: past the servo, or past the other LED.
    expect(routes[1][3]).toEqual({ x: 510, y: 106 });
    expect(routes[2][3]).toEqual({ x: 635, y: 106 });
    expect(onTop(routes[1], routes[2])).toBe(0);
  });

  test('an LCD’s wires turn to its pins before reaching the part below it, without crossing', () => {
    const lcd = part('lcd', 'lcd', { x: 320, y: 0 }, LCD_PINS, PIN_WIRING);
    const parts = [lcd, part('button', 'button', { x: 320, y: 208 }, { pin: '7' })];
    const routes = routed(BOARDS.uno, parts);
    const turns = routes
      .filter(({ wire }) => wire.part === lcd)
      .map(({ wire, route }) => {
        expect(behind(route!, parts, wire.part)).toEqual([]);
        return route!.at(-2)!;
      });
    // From the left, each further one turns lower, in the 20 pixels between the LCD (188 high) and the button.
    const heights = turns.map((turn) => turn.y);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    expect(new Set(heights).size).toBe(6);
    expect(Math.min(...heights)).toBeGreaterThan(188);
    expect(Math.max(...heights)).toBeLessThan(208);
  });

  test('a part above the board has its wires turn to it before the board', () => {
    const lcd = part('lcd', 'lcd', { x: 0, y: -240 }, LCD_PINS, PIN_WIRING);
    for (const { wire, route } of routed(BOARDS.uno, [lcd])) {
      expect(route, wire.key).not.toBeNull();
      expect(behind(route!, [lcd], lcd)).toEqual([]);
      expect(overBoard(route!)).toBe(false);
    }
  });

  test('a part right against another’s pin leaves its wire going round the board, behind only that part', () => {
    const parts = [
      part('led', 'led', { x: 320, y: 240 }, { pin: '4' }),
      part('servo', 'servo', { x: 420, y: 240 }, { signal: '9' }),
    ];
    const [, servo] = routed(BOARDS.uno, parts);
    expect(overBoard(servo.route!)).toBe(false);
    expect(behind(servo.route!, parts, servo.wire.part)).toEqual(['led']);
  });

  const KINDS: PartKind[] = ['led', 'button', 'potentiometer', 'buzzer', 'servo', 'ultrasonic', 'sevenSegment', 'lcd'];

  /** Up to 6 parts of any kind, at random places on the grid clear of each other and the board, wired at random. */
  function randomLayout(board: BoardModel, random: () => number): PartConfig[] {
    const size = boardSize(board);
    const pins = [...boardPinSpots(board).keys()];
    const taken: Rect[] = [];
    const clear = (a: Rect, b: Rect, gap: number) =>
      a.x >= b.x + b.width + gap ||
      b.x >= a.x + a.width + gap ||
      a.y >= b.y + b.height + gap ||
      b.y >= a.y + a.height + gap;
    const parts: PartConfig[] = [];
    const count = 2 + Math.floor(random() * 5);
    for (let tries = 0; tries < 100 && parts.length < count; tries++) {
      const kind = KINDS[Math.floor(random() * KINDS.length)];
      const at = { x: snap(-450 + random() * (size.width + 900)), y: snap(-450 + random() * (size.height + 900)) };
      const frame = { ...at, ...frameSize(kind) };
      if (!clear(frame, { x: 0, y: 0, ...size }, 40) || !taken.every((rect) => clear(frame, rect, 20))) continue;
      taken.push(frame);
      const variant = kind === 'lcd' && random() < 0.5 ? PIN_WIRING : undefined;
      const placed = part(`p${parts.length}`, kind, at, {}, variant);
      for (const { id } of partPins(placed)) placed.pins[id] = pins[Math.floor(random() * pins.length)];
      parts.push(placed);
    }
    return parts;
  }

  test.each(['uno', 'mega', 'nano', 'attiny85', 'pic16f877a', 'pico'] as const)(
    'on the %s, no wire runs behind a part, wherever the parts are',
    (id) => {
      const board = BOARDS[id];
      const random = seededRandom(55);
      for (let layout = 0; layout < 40; layout++) {
        const parts = randomLayout(board, random);
        for (const { wire, route } of routed(board, parts)) {
          const where = `layout ${layout}: ${wire.key} to ${wire.pin}`;
          expect(route, where).not.toBeNull();
          expect(behind(route!, parts, wire.part), where).toEqual([]);
          expect(overBoard(route!, board), where).toBe(false);
        }
      }
    },
  );

  test('routing many parts’ wires is quick enough to follow a part as it’s dragged', () => {
    const parts = randomLayout(BOARDS.mega, seededRandom(1)).concat(randomLayout(BOARDS.mega, seededRandom(2)));
    const start = performance.now();
    for (let i = 0; i < 10; i++) routed(BOARDS.mega, parts);
    expect((performance.now() - start) / 10).toBeLessThan(50);
  });
});
