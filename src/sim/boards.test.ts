import { describe, expect, test } from 'vitest';
import blinkHex from '../../firmware/blink/blink.hex?raw';
import { BOARDS } from './boards';
import { pinToggleTimes } from './measure';

test('blink toggles pin 13 every 500 ms on the Uno', () => {
  const toggles = pinToggleTimes(BOARDS.uno.create(blinkHex), '13', 1.6);

  expect(toggles).toHaveLength(4);
  for (let i = 1; i < toggles.length; i++) {
    expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 2);
  }
});

describe('pin tables', () => {
  const names = (id: keyof typeof BOARDS, filter: 'digital' | 'analog' | 'pwm') =>
    BOARDS[id].pins.filter((pin) => pin[filter]).map((pin) => pin.name);

  test('Uno: pins 0–13 and A0–A5, PWM on 3, 5, 6, 9, 10, 11', () => {
    expect(names('uno', 'digital')).toHaveLength(20);
    expect(names('uno', 'analog')).toEqual(['A0', 'A1', 'A2', 'A3', 'A4', 'A5']);
    expect(names('uno', 'pwm')).toEqual(['3', '5', '6', '9', '10', '11']);
  });

  test('Nano: like the Uno, plus analog-only A6 and A7', () => {
    expect(names('nano', 'digital')).toEqual(names('uno', 'digital'));
    expect(names('nano', 'analog')).toEqual([...names('uno', 'analog'), 'A6', 'A7']);
  });

  test('Mega: pins 0–53 and A0–A15, PWM on 2–13 and 44–46', () => {
    expect(names('mega', 'digital')).toHaveLength(70);
    expect(names('mega', 'analog')).toHaveLength(16);
    expect(names('mega', 'pwm')).toEqual(['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '44', '45', '46']);
  });
});
