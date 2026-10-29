import type { Board, PinName } from './board';

/** Runs `board` for `seconds` of chip time, checking `pin` every millisecond, and returns the chip times at which it changed level. */
export function pinToggleTimes(board: Board, pin: PinName, seconds: number): number[] {
  const toggles: number[] = [];
  let high = board.isHigh(pin);
  for (let ms = 0; ms < seconds * 1000; ms++) {
    board.run(0.001);
    if (board.isHigh(pin) !== high) {
      high = !high;
      toggles.push(board.timeSeconds);
    }
  }
  return toggles;
}
