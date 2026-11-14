import { expect, test } from 'vitest';
import { rateMismatch } from './SerialMonitor';

// Roadmap week 61: the serial monitor reads at its own rate, and says when the program's differs.

test('a chip’s rate a little off a standard one matches it, and names it when the monitor’s differs', () => {
  // 16 MHz / (16 × 104) is 9615 baud, and 16 MHz / (8 × 17) 117647, Arduino's 9600 and 115200.
  expect(rateMismatch(9615, 9600)).toBeNull();
  expect(rateMismatch(117647, 115200)).toBeNull();
  expect(rateMismatch(117647, 9600)).toBe(
    'The program’s serial port runs at 115200 baud, and the monitor at 9600, so what goes each way comes out garbled, ' +
      'as on a real board. Choose 115200 baud here.',
  );
});

test('a rate far from every standard one is given as it is', () => {
  expect(rateMismatch(62500, 9600)).toMatch(/^The program’s serial port runs at about 62500 baud, .* real board\.$/);
});
