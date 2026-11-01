// Request and response types of the compile server, shared by the server and the app.

export const BOARD_IDS = ['uno', 'nano', 'mega', 'atmega328p', 'attiny85', 'pic16f877a', 'pic16f84a'] as const;
export type BoardId = (typeof BOARD_IDS)[number];

/** What the compile server compiles for: the boards, and the PIC18F4550, which gets a board in roadmap week 21. */
export const TARGET_IDS = [...BOARD_IDS, 'pic18f4550'] as const;
export type TargetId = (typeof TARGET_IDS)[number];

/**
 * The crystal on each PIC board. The compile server sets _XTAL_FREQ to it, so delays come out right, and the
 * simulator runs at it.
 */
export const PIC_CLOCK_HZ = { pic16f877a: 4_000_000, pic16f84a: 4_000_000, pic18f4550: 4_000_000 } as const;
/** A PIC the compile server compiles for. */
export type PicTargetId = keyof typeof PIC_CLOCK_HZ;
/** A PIC board in the app. */
export type PicBoardId = Extract<PicTargetId, BoardId>;

export interface CompileRequest {
  board: TargetId;
  /** An Arduino sketch, or a C program for SDCC on PIC boards. */
  source: string;
  /** Also return where the program's global variables are in memory, for the debugger. */
  symbols?: boolean;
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
  | { ok: true; hex: string; diagnostics: Diagnostic[]; symbols?: Record<string, VariableLocation> }
  // `output` is the full compiler output, for errors that have no line (such as linker errors).
  | { ok: false; diagnostics: Diagnostic[]; output: string };
