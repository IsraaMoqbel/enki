import { expect, test } from 'vitest';
import { BOARD_IDS } from '../../shared/compileApi';
import { PIN_WIRING } from '../parts/lcd';
import { PART_TYPES } from '../parts/partTypes';
import type { PartConfig } from '../parts/types';
import { BOARDS } from '../sim/boards';
import { boardSize, frameSize } from './layout';
import { boardPinSpots, partPinSpots, wireMiddle, wirePath } from './pins';

test('every pin a part can use, on every board, has a spot on the board’s picture for a wire', () => {
  for (const id of BOARD_IDS) {
    const board = BOARDS[id];
    const spots = boardPinSpots(board);
    const size = boardSize(board);
    expect([...spots.keys()], id).toEqual(board.pins.map((pin) => pin.name));
    for (const spot of spots.values()) {
      expect(spot.x).toBeGreaterThanOrEqual(0);
      expect(spot.x).toBeLessThanOrEqual(size.width);
      expect(spot.y).toBeGreaterThanOrEqual(0);
      expect(spot.y).toBeLessThanOrEqual(size.height);
    }
  }
});

test('Arduino pins face out of the header they’re on, and a chip’s out of its side', () => {
  const uno = boardPinSpots(BOARDS.uno);
  expect(uno.get('13')).toEqual({ x: 125, y: 9, side: 'up' });
  expect(uno.get('A0')).toEqual({ x: 208, y: 191.5, side: 'down' });
  const pic = boardPinSpots(BOARDS.pic16f877a);
  // Pin 2 is the second on the left, and pin 40 the first on the right.
  expect(pic.get('RA0')).toMatchObject({ x: 92, side: 'left' });
  expect(pic.get('RB7')).toMatchObject({ x: 240, side: 'right', y: pic.get('RA0')!.y - 24 });
});

test('every part’s pins have a spot inside its frame, wherever the part is', () => {
  for (const type of Object.values(PART_TYPES)) {
    const variant = type.kind === 'lcd' ? PIN_WIRING : undefined;
    const part: PartConfig = { id: 'p', kind: type.kind, name: 'p', pins: {}, variant, at: { x: 100, y: 50 } };
    const spots = partPinSpots(part);
    const frame = frameSize(type.kind);
    expect(spots.size, type.kind).toBe(type.pins.length);
    for (const spot of spots.values()) {
      expect(spot.x).toBeGreaterThan(100);
      expect(spot.x).toBeLessThan(100 + frame.width);
      expect(spot.y).toBeGreaterThan(50);
      expect(spot.y).toBeLessThan(50 + frame.height);
    }
  }
});

test('a wire leaves each pin the way it faces', () => {
  const from = { x: 0, y: 0, side: 'down' as const };
  const to = { x: 90, y: 0, side: 'up' as const };
  expect(wirePath(from, to)).toBe('M 0 0 C 0 30, 90 -30, 90 0');
  expect(wireMiddle(from, to)).toEqual({ x: 45, y: 0 });
  // Still being dragged, it ends at the pointer.
  expect(wirePath(from, { x: 0, y: 60 })).toBe('M 0 0 C 0 24, 0 60, 0 60');
});
