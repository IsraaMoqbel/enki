// Request and response types of the compile server, shared by the server and the app.

export const BOARD_IDS = ['uno', 'nano', 'mega', 'atmega328p', 'attiny85'] as const;
export type BoardId = (typeof BOARD_IDS)[number];

export interface CompileRequest {
  board: BoardId;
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
