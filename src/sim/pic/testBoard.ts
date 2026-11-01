import type { Board } from '../board';
import { PIC16F877A } from './chips';
import { PicBoard } from './picBoard';
import { assemble } from './testAssembler';

// Helpers for tests that run assembly programs on a PIC16F877A board.

/** HS oscillator, with the watchdog timer, brown-out reset and low-voltage programming off. */
export const CONFIG = 0x3f3a;

/** A board running `source`, on a 4 MHz crystal (1 µs per instruction cycle) unless `clockHz` says otherwise. */
export function pic(source: string, { clockHz = 4_000_000, config = CONFIG } = {}): PicBoard {
  const { words } = assemble(source);
  return new PicBoard({ chip: PIC16F877A, clockHz }, { words, config });
}

/** A program whose interrupt routine saves and restores W and STATUS around `routine`, which may `goto restore`. */
export function withInterrupts(main: string, routine: string): string {
  return `
    org 0
    goto main
    org 4
    movwf 0x7d
    swapf status, w
    movwf 0x7c
    ${routine}
  restore:
    swapf 0x7c, w
    movwf status
    swapf 0x7d, f
    swapf 0x7d, w
    retfie
  main:
    ${main}
  loop:
    goto loop`;
}

/** Runs `board` for `seconds` and returns the chip times at which `pin` changed level. */
export function changes(board: Board, pin: string, seconds: number): number[] {
  const times: number[] = [];
  const stop = board.watch(pin, () => times.push(board.timeSeconds));
  board.run(seconds);
  stop();
  return times;
}

export function intervals(times: number[]): number[] {
  return times.slice(1).map((time, index) => time - times[index]);
}
