import { expect, test } from 'vitest';
import blinkHex from '../../firmware/blink/blink.hex?raw';
import { pinToggleTimes } from './measure';
import { Uno } from './uno';

test('blink toggles pin 13 every 500 ms', () => {
  const toggles = pinToggleTimes(new Uno(blinkHex), 13, 1.6);

  expect(toggles).toHaveLength(4);
  for (let i = 1; i < toggles.length; i++) {
    expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 2);
  }
});
