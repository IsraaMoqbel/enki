import { describe, expect, test } from 'vitest';
import type { PartConfig, Point, WireLook } from '../parts/types';
import { bendAt, closestPair, movedTo } from './bends';
import { partPinSpots } from './pins';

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

// Roadmap week 58.
describe('a part’s wires’ bends move with it', () => {
  // An LED at (300, 0): its frame is 100 × 98, and its pin, facing down, at (355, 67). Its wires turn out to its pin
  // within 13 pixels of its frame. Its wire starts at the board's pin 13, at (0, 300), with nothing in the way.
  const led = (bends: Point[], at = { x: 300, y: 0 }): PartConfig => ({
    id: 'led',
    kind: 'led',
    name: 'led',
    pins: { pin: '13' },
    at,
    wires: { pin: { bends, colour: 'red' } },
  });
  const open = { boardPins: new Map([['13', { x: 0, y: 300 }]]), keepOff: [] };
  const bendsOf = (part: PartConfig) => part.wires?.pin.bends;

  test('the pin is where the tests say', () => {
    expect(partPinSpots(led([])).get('pin')).toEqual({ x: 355, y: 67, side: 'down' });
  });

  test('the bend under the part goes with it, and the one before moves along its line, so the wire stays square', () => {
    // From the board's pin: up, across under the LED, and up into its pin.
    const moved = movedTo(led([{ x: 0, y: 108 }, { x: 355, y: 108 }]), { x: 350, y: 30 }, open);
    expect(moved.at).toEqual({ x: 350, y: 30 });
    expect(bendsOf(moved)).toEqual([{ x: 0, y: 138 }, { x: 405, y: 138 }]);
    expect(moved.wires!.pin.colour).toBe('red');
  });

  test('a wire that goes round the part close to it still does', () => {
    // Down past the LED's left side, under it, and up into its pin.
    const moved = movedTo(led([{ x: 290, y: -100 }, { x: 290, y: 108 }, { x: 355, y: 108 }]), { x: 200, y: 0 }, open);
    expect(bendsOf(moved)).toEqual([{ x: 190, y: -100 }, { x: 190, y: 108 }, { x: 255, y: 108 }]);
  });

  test('a bend far from the part, on a slanting line to it, stays where it is', () => {
    expect(bendsOf(movedTo(led([{ x: 0, y: 500 }]), { x: 320, y: 0 }, open))).toEqual([{ x: 0, y: 500 }]);
  });

  test('a wire its bends would take over its own part loses them, and keeps its colour, so Enki routes it', () => {
    // Round the LED's right side, 16 pixels out: moved right, the LED would be on that line.
    const moved = movedTo(led([{ x: 416, y: -100 }, { x: 416, y: 108 }, { x: 355, y: 108 }]), { x: 400, y: 0 }, open);
    expect(moved.wires).toEqual({ pin: { colour: 'red' } });
    // Without a colour, it has nothing left.
    const plain = { ...led([]), wires: { pin: { bends: [{ x: 416, y: -100 }, { x: 416, y: 108 }, { x: 355, y: 108 }] } } };
    expect(movedTo(plain, { x: 400, y: 0 }, open).wires).toBeUndefined();
  });

  // The traffic light's red LED, at (320, 0) beside the Uno, with its wire as Enki routed it from pin 4: up out of the
  // board, along its top, down left of the LED, under it, and up into its pin.
  const uno = { x: 0, y: 0, width: 275, height: 206 };
  const traffic = {
    boardPins: new Map([['4', { x: 217.5, y: 9 }]]),
    keepOff: [uno, { x: 320, y: 120, width: 100, height: 98 }, { x: 320, y: 240, width: 100, height: 98 }],
  };
  const red = (): PartConfig => ({
    ...led([], { x: 320, y: 0 }),
    pins: { pin: '4' },
    wires: { pin: { bends: [{ x: 217.5, y: -22 }, { x: 297, y: -22 }, { x: 297, y: 106 }, { x: 375, y: 106 }] } },
  });

  test('moved along a little, a routed wire keeps its shape', () => {
    expect(bendsOf(movedTo(red(), { x: 370, y: 0 }, traffic))).toEqual([
      { x: 217.5, y: -22 },
      { x: 297, y: -22 },
      { x: 297, y: 106 },
      { x: 425, y: 106 },
    ]);
  });

  test('moved far down, past the other LEDs, it still goes down beside them, under it and into its pin', () => {
    expect(bendsOf(movedTo(red(), { x: 370, y: 350 }, traffic))).toEqual([
      { x: 217.5, y: -22 },
      { x: 297, y: -22 },
      { x: 297, y: 456 },
      { x: 425, y: 456 },
    ]);
  });

  test('moved to the board’s other side, it would cross the board, so Enki routes it again', () => {
    expect(movedTo(red(), { x: -150, y: 0 }, traffic).wires).toBeUndefined();
  });

  test('a wire with only a colour, and a part that hasn’t moved, keep what they had', () => {
    const coloured: WireLook = { colour: 'blue' };
    const part = { ...led([]), wires: { pin: coloured } };
    expect(movedTo(part, { x: 400, y: 0 }, open).wires).toEqual({ pin: coloured });
    const bent = led([{ x: 0, y: 108 }]);
    expect(movedTo(bent, bent.at!, open)).toEqual(bent);
  });
});
