import { expect, test } from 'vitest';
import blinkHex from '../../firmware/blink/blink.hex?raw';
import { Uno } from './uno';

test('blink toggles pin 13 every 500 ms', () => {
  const uno = new Uno(blinkHex);
  const toggles: number[] = [];
  let high = uno.isHigh(13);

  // Sample pin 13 after every millisecond of chip time, for 1.6 seconds.
  for (let ms = 0; ms < 1600; ms++) {
    uno.run(0.001);
    if (uno.isHigh(13) !== high) {
      high = !high;
      toggles.push(uno.timeSeconds);
    }
  }

  expect(toggles).toHaveLength(4);
  for (let i = 1; i < toggles.length; i++) {
    expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 2);
  }
});
