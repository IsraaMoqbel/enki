import { expect, test } from 'vitest';
import type { Board, PinLevel } from './board';
import { PinMonitor } from './pinMonitor';

/** A one-pin board whose level and time the test sets by hand. */
function fakeBoard() {
  const listeners = new Set<(level: PinLevel) => void>();
  let level: PinLevel = 'low';
  const board = {
    pins: [{ name: '9', digital: true, analog: false, pwm: true, code: '9' }],
    timeSeconds: 0,
    run: () => false,
    onBlock() {},
    skipWait() {},
    onAddress() {},
    callDepth: 0,
    readMemory: () => new Uint8Array(),
    level: () => level,
    isHigh: () => level === 'high',
    watch(_pin: string, listener: (level: PinLevel) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    drive() {},
    setVoltage() {},
    after() {},
    addI2cDevice: () => () => {},
    onSerialOutput: () => () => {},
    sendSerial() {},
  } satisfies Board;
  /** Moves time to `t` seconds and sets the pin's level there. */
  const setAt = (t: number, next: PinLevel) => {
    board.timeSeconds = t;
    if (next === level) return;
    level = next;
    for (const listener of listeners) listener(next);
  };
  return { board, setAt };
}

/** Drives a square wave from `start` for `cycles` periods. */
function squareWave(setAt: (t: number, level: PinLevel) => void, start: number, period: number, duty: number, cycles: number) {
  for (let i = 0; i < cycles; i++) {
    setAt(start + i * period, 'high');
    setAt(start + i * period + duty * period, 'low');
  }
}

test('measures the duty cycle since the last read', () => {
  const { board, setAt } = fakeBoard();
  const monitor = new PinMonitor(board, '9');

  squareWave(setAt, 0, 0.002, 0.25, 10);
  board.timeSeconds = 0.02;
  expect(monitor.dutyCycle()).toBeCloseTo(0.25, 5);

  setAt(0.02, 'high');
  board.timeSeconds = 0.03;
  expect(monitor.dutyCycle()).toBe(1);
});

test('a pin switched once shows where it is now, not its average', () => {
  const { board, setAt } = fakeBoard();
  const monitor = new PinMonitor(board, '9');
  setAt(0, 'high');
  monitor.dutyCycle();

  // On for 99% of the window, then switched off: an LED turned off just now looks off.
  setAt(0.0198, 'low');
  board.timeSeconds = 0.02;
  expect(monitor.dutyCycle()).toBe(0);
});

test('measures frequency and pulse length, and goes quiet when the pin stops', () => {
  const { board, setAt } = fakeBoard();
  const monitor = new PinMonitor(board, '9');

  squareWave(setAt, 0, 1 / 440, 0.5, 20);
  expect(monitor.frequency()).toBeCloseTo(440, 1);
  expect(monitor.lastPulseSeconds()).toBeCloseTo(0.5 / 440, 9);

  board.timeSeconds += 0.1;
  expect(monitor.frequency()).toBe(0);
});

test('averages the frequency over a few periods, so an edge another interrupt delays doesn’t show', () => {
  const { board, setAt } = fakeBoard();
  const monitor = new PinMonitor(board, '9');
  const period = 1 / 440;
  for (let i = 0; i < 20; i++) {
    // Every third edge is 4 µs late, as the Leonardo's USB interrupt makes tone()'s.
    const late = i % 3 === 2 ? 4e-6 : 0;
    setAt(i * period + late, 'high');
    setAt((i + 0.5) * period, 'low');
    expect(Math.round(monitor.frequency()), `after ${i + 1} periods`).toBe(i === 0 ? 0 : 440);
  }
  // A new note shows from its first period.
  squareWave(setAt, 20 * period, 1 / 880, 0.5, 2);
  expect(monitor.frequency()).toBeCloseTo(880, 1);
});

test('can measure time spent low, where an input pin does not count', () => {
  const { board, setAt } = fakeBoard();
  setAt(0, 'input');
  const monitor = new PinMonitor(board, '9', 'low');

  setAt(0.01, 'low');
  setAt(0.02, 'high');
  board.timeSeconds = 0.04;
  expect(monitor.dutyCycle()).toBeCloseTo(0.25, 5);
});
