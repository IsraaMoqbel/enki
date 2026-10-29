import type { Uno } from './uno';

/** Runs `uno` for `seconds` of chip time, checking `pin` every millisecond, and returns the chip times at which it changed level. */
export function pinToggleTimes(uno: Uno, pin: number, seconds: number): number[] {
  const toggles: number[] = [];
  let high = uno.isHigh(pin);
  for (let ms = 0; ms < seconds * 1000; ms++) {
    uno.run(0.001);
    if (uno.isHigh(pin) !== high) {
      high = !high;
      toggles.push(uno.timeSeconds);
    }
  }
  return toggles;
}
