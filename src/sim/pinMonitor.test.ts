import { expect, test } from 'vitest';
import type { Board } from './board';
import { PinMonitor } from './pinMonitor';

/** A one-pin board whose level and time the test sets by hand. */
function fakeBoard() {
  const listeners = new Set<(high: boolean) => void>();
  let high = false;
  const board = {
    pins: [{ name: '9', digital: true, analog: false, pwm: true }],
    timeSeconds: 0,
    run() {},
    isHigh: () => high,
    watch(_pin: string, listener: (high: boolean) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    drive() {},
    setVoltage() {},
  } satisfies Board;
  /** Moves time to `t` seconds and sets the pin's level there. */
  const setAt = (t: number, level: boolean) => {
    board.timeSeconds = t;
    if (level === high) return;
    high = level;
    for (const listener of listeners) listener(level);
  };
  return { board, setAt };
}

/** Drives a square wave from `start` for `cycles` periods. */
function squareWave(setAt: (t: number, high: boolean) => void, start: number, period: number, duty: number, cycles: number) {
  for (let i = 0; i < cycles; i++) {
    setAt(start + i * period, true);
    setAt(start + i * period + duty * period, false);
  }
}

test('measures the duty cycle since the last read', () => {
  const { board, setAt } = fakeBoard();
  const monitor = new PinMonitor(board, '9');

  squareWave(setAt, 0, 0.002, 0.25, 10);
  board.timeSeconds = 0.02;
  expect(monitor.dutyCycle()).toBeCloseTo(0.25, 5);

  setAt(0.02, true);
  board.timeSeconds = 0.03;
  expect(monitor.dutyCycle()).toBe(1);
});

test('measures frequency and goes quiet when the pin stops', () => {
  const { board, setAt } = fakeBoard();
  const monitor = new PinMonitor(board, '9');

  squareWave(setAt, 0, 1 / 440, 0.5, 20);
  expect(monitor.frequency()).toBeCloseTo(440, 1);

  board.timeSeconds += 0.1;
  expect(monitor.frequency()).toBe(0);
});
