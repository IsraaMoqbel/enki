import { describe, expect, test } from 'vitest';
import attinyCheckHex from '../../firmware/attiny85-check/attiny85-check.hex?raw';
import blinkHex from '../../firmware/blink/blink.hex?raw';
import { BOARDS, samePin } from './boards';
import { pinToggleTimes } from './measure';

describe('ATtiny85', () => {
  test('timer 0 interrupts toggle PB0 every 78 × 1024 clocks at 8 MHz', () => {
    const toggles = pinToggleTimes(BOARDS.attiny85.create(attinyCheckHex), 'PB0', 0.1);
    expect(toggles.length).toBeGreaterThanOrEqual(9);
    for (let i = 1; i < toggles.length; i++) {
      expect(toggles[i] - toggles[i - 1]).toBeCloseTo((78 * 1024) / 8_000_000, 3);
    }
  });

  test('the ADC reads PB3 as ADC3', () => {
    const board = BOARDS.attiny85.create(attinyCheckHex);
    board.setVoltage('PB3', 4);
    board.run(0.01);
    expect(board.isHigh('PB1')).toBe(true);
    board.setVoltage('PB3', 1);
    board.run(0.01);
    expect(board.isHigh('PB1')).toBe(false);
  });

  test('the debugger registers are at the ATtiny85’s own addresses', () => {
    const board = BOARDS.attiny85.create(attinyCheckHex);
    const reported: number[] = [];
    board.onBlock((index) => {
      reported.push(index);
      return reported.length === 3;
    });
    expect(board.run(0.1)).toBe(true);
    expect(reported).toEqual([7, 7, 7]);
  });
});

test('samePin keeps a pin’s Arduino number across boards', () => {
  expect(samePin('3', BOARDS.uno.pins, BOARDS.attiny85.pins)).toBe('PB3');
  expect(samePin('13', BOARDS.uno.pins, BOARDS.atmega328p.pins)).toBe('PB5');
  expect(samePin('A0', BOARDS.uno.pins, BOARDS.atmega328p.pins)).toBe('PC0');
  expect(samePin('PD2', BOARDS.atmega328p.pins, BOARDS.mega.pins)).toBe('2');
  expect(samePin('13', BOARDS.uno.pins, BOARDS.attiny85.pins)).toBeUndefined();
});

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

  test('bare ATmega328P: the Uno’s pins, named by port, with the Uno’s numbers in code', () => {
    expect(BOARDS.atmega328p.pins.map((pin) => pin.code)).toEqual(BOARDS.uno.pins.map((pin) => pin.name));
    expect(names('atmega328p', 'pwm')).toEqual(['PD3', 'PD5', 'PD6', 'PB1', 'PB2', 'PB3']);
    expect(BOARDS.atmega328p.pins.find((pin) => pin.name === 'PC2')?.analogCode).toBe('A2');
  });

  test('ATtiny85: PB0–PB4, ADC on PB2, PB3, PB4', () => {
    expect(names('attiny85', 'digital')).toEqual(['PB0', 'PB1', 'PB2', 'PB3', 'PB4']);
    expect(BOARDS.attiny85.pins.filter((pin) => pin.analog).map((pin) => pin.analogCode)).toEqual(['A1', 'A3', 'A2']);
    expect(names('attiny85', 'pwm')).toEqual(['PB0', 'PB1', 'PB4']);
  });

  test('Mega: pins 0–53 and A0–A15, PWM on 2–13 and 44–46', () => {
    expect(names('mega', 'digital')).toHaveLength(70);
    expect(names('mega', 'analog')).toHaveLength(16);
    expect(names('mega', 'pwm')).toEqual(['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '44', '45', '46']);
  });
});
