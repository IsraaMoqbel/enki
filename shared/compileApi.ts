// Request and response types of the compile server, shared by the server and the app.

export const BOARD_IDS = [
  'uno', 'nano', 'mega', 'atmega328p', 'attiny85',
  'pic16f877a', 'pic16f84a', 'pic18f4550',
] as const;
export type BoardId = (typeof BOARD_IDS)[number];

/**
 * The crystal on each PIC board. The compile server sets _XTAL_FREQ to it, so delays come out right, and the
 * simulator runs at it.
 */
export const PIC_CLOCK_HZ = { pic16f877a: 4_000_000, pic16f84a: 4_000_000, pic18f4550: 4_000_000 } as const;
export type PicBoardId = keyof typeof PIC_CLOCK_HZ;

export interface CompileRequest {
  board: BoardId;
  /** An Arduino sketch, or a C program for SDCC on PIC boards. */
  source: string;
  /** Also return where the program's global variables are in memory, for the debugger. */
  symbols?: boolean;
  /**
   * Compile it for the debugger to step through by line, and return where each line's code is (`lines`). An Arduino
   * sketch is then compiled with -Og instead of -Os, which leaves too few lines.
   */
  lines?: boolean;
}

/** How to compile a program, besides its board and source. */
export type CompileOptions = Pick<CompileRequest, 'symbols' | 'lines'>;

/** Where the code for one of the program's lines starts in program memory. */
export interface LineAddress {
  /** In the units of the chip's program counter: words on an AVR or a PIC16, bytes on a PIC18. */
  address: number;
  line: number;
}

/** Where a global variable is in the chip's data memory. */
export interface VariableLocation {
  address: number;
  size: number;
}

/** A compiler message about one place in the sketch. Lines and columns start at 1. */
export interface Diagnostic {
  line: number;
  column: number;
  severity: 'error' | 'warning';
  message: string;
}

export type CompileResponse =
  | {
      ok: true;
      hex: string;
      diagnostics: Diagnostic[];
      symbols?: Record<string, VariableLocation>;
      /** By address, one for each address the program's own lines start at. */
      lines?: LineAddress[];
    }
  // `output` is the full compiler output, for errors that have no line (such as linker errors).
  | { ok: false; diagnostics: Diagnostic[]; output: string };
