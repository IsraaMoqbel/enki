import { describe, expect, test } from 'vitest';
import type { PartConfig } from '../parts/types';
import { BOARDS } from '../sim/boards';
import { boardSize, clearOfBoard, contentBounds, dropSpot, frameSize, placeParts } from './layout';

const uno = boardSize(BOARDS.uno);
const part = (id: string, kind: PartConfig['kind'], at?: PartConfig['at']): PartConfig => ({
  id,
  kind,
  name: id,
  pins: {},
  ...(at && { at }),
});

/** Whether two placed parts' frames overlap. */
function overlap(a: PartConfig, b: PartConfig): boolean {
  const [sa, sb] = [frameSize(a.kind), frameSize(b.kind)];
  return a.at!.x < b.at!.x + sb.width && b.at!.x < a.at!.x + sa.width && a.at!.y < b.at!.y + sb.height && b.at!.y < a.at!.y + sa.height;
}

test('parts without a position go right of the board, top to bottom, clear of each other', () => {
  const placed = placeParts([part('a', 'led'), part('b', 'potentiometer'), part('c', 'lcd')], uno);
  expect(placed.map((p) => p.at)).toEqual([
    { x: 320, y: 0 },
    { x: 320, y: 120 },
    { x: 320, y: 270 },
  ]);
  // Past the column's height, a new column starts.
  const many = placeParts(Array.from({ length: 6 }, (_, i) => part(`p${i}`, 'servo')), uno);
  expect(many[0].at).toEqual({ x: 320, y: 0 });
  expect(many.at(-1)!.at!.x).toBeGreaterThan(320 + frameSize('servo').width);
  for (const a of many) for (const b of many) if (a !== b) expect(overlap(a, b)).toBe(false);
});

test('parts with a position stay there, and others find room around them', () => {
  const kept = part('kept', 'servo', { x: 320, y: 0 });
  const placed = placeParts([kept, part('new', 'led')], uno);
  expect(placed[0]).toBe(kept);
  expect(overlap(placed[0], placed[1])).toBe(false);
  // Nothing to place: the same array.
  expect(placeParts(placed, uno)).toBe(placed);
});

test('on a bigger board, parts that would be on it lose their position, to be placed again', () => {
  const parts = placeParts([part('a', 'led'), part('b', 'led', { x: 600, y: 0 })], uno);
  const mega = boardSize(BOARDS.mega);
  const cleared = clearOfBoard(parts, mega);
  expect(cleared[0]).not.toHaveProperty('at');
  expect(cleared[1]).toBe(parts[1]);
  expect(placeParts(cleared, mega)[0].at!.x).toBeGreaterThanOrEqual(mega.width);
  expect(clearOfBoard(cleared.slice(1), mega)).toEqual(cleared.slice(1));
});

test('bare chips are as big as ChipView draws them', () => {
  expect(boardSize(BOARDS.pic16f877a)).toEqual({ width: 332, height: 546 });
  expect(boardSize(BOARDS.attiny85)).toEqual({ width: 332, height: 162 });
});

test('the content is the board, every part and their wires’ bends', () => {
  const parts = [part('a', 'led', { x: -100, y: 300 })];
  expect(contentBounds(parts, uno)).toEqual({ x: -100, y: 0, width: 375, height: 300 + frameSize('led').height });
  // Roadmap week 54.
  parts[0].wires = { pin: { bends: [{ x: 500, y: -50 }] } };
  expect(contentBounds(parts, uno)).toEqual({ x: -100, y: -50, width: 600, height: 350 + frameSize('led').height });
});

// Roadmap week 58. An LED's frame is 100 × 98; the Uno is 275 × 206, at (0, 0).
describe('a part dropped on another goes where it’s clear of it', () => {
  const other = [{ x: 300, y: 50, ...frameSize('led') }];

  test('dropped clear of the others, even touching one, it stays there', () => {
    expect(dropSpot('led', { x: 400, y: 50 }, other, uno)).toEqual({ x: 400, y: 50 });
    expect(dropSpot('led', { x: 600, y: 600 }, other, uno)).toEqual({ x: 600, y: 600 });
  });

  test('dropped on another, it goes to the nearest spot 10 pixels clear of it, but not onto the board', () => {
    // Left would be nearer, but it's on the board; up is 120 away, right 120, and down 100.
    expect(dropSpot('led', { x: 290, y: 60 }, other, uno)).toEqual({ x: 290, y: 160 });
  });

  test('dropped on the board and another part, it can stay on the board', () => {
    expect(dropSpot('led', { x: 220, y: 60 }, other, uno)).toEqual({ x: 190, y: 60 });
  });

  test('moved by an arrow key onto another part, it goes on past it', () => {
    expect(dropSpot('led', { x: 210, y: 60 }, other, uno, { x: 10, y: 0 })).toEqual({ x: 410, y: 60 });
    expect(dropSpot('led', { x: 320, y: 140 }, other, uno, { x: 0, y: -10 })).toEqual({ x: 320, y: -60 });
  });
});
