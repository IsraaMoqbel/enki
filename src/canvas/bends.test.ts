import { expect, test } from 'vitest';
import { bendAt, closestPair } from './bends';

// Roadmap week 54.
test('grabbing a wire adds a bend on the line nearest the pointer, keeping the corners it had as bends', () => {
  // A routed wire: from the board's pin up, across, and down into the part's pin.
  const route = [
    { x: 0, y: 0 },
    { x: 0, y: -20 },
    { x: 100, y: -20 },
    { x: 100, y: 10 },
  ];
  expect(bendAt(route, { x: 50, y: -40 })).toEqual({
    bends: [
      { x: 0, y: -20 },
      { x: 50, y: -40 },
      { x: 100, y: -20 },
    ],
    index: 1,
  });
  expect(bendAt(route, { x: 120, y: 0 }).index).toBe(2);
  // A wire drawn straight between its ends gets its first bend.
  expect(bendAt([route[0], route[3]], { x: 30, y: 30 })).toEqual({ bends: [{ x: 30, y: 30 }], index: 0 });
});

test('the closest two points are found, for how big a board pin can be to grab', () => {
  const pins = [
    { x: 0, y: 0 },
    { x: 9.6, y: 0 },
    { x: 30, y: 4 },
  ];
  expect(closestPair(pins)).toBeCloseTo(9.6);
  expect(closestPair(pins.slice(0, 1))).toBe(Infinity);
});
