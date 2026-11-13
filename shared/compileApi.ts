// Request and response types of the compile server, shared by the server and the app.

import type { ProgramFile } from './programFiles';

export const BOARD_IDS = [
  'uno', 'nano', 'mega', 'leonardo', 'atmega328p', 'atmega328p8', 'attiny85',
  'pic16f877a', 'pic16f84a', 'pic18f4550', 'pico',
] as const;
export type BoardId = (typeof BOARD_IDS)[number];

/** The boards whose programs the compile server builds: all but the Pico, whose MicroPython runs Python as it is. */
export type CompiledBoardId = Exclude<BoardId, 'pico'>;
export const COMPILED_BOARD_IDS = BOARD_IDS.filter((id): id is CompiledBoardId => id !== 'pico');

/**
 * The crystal on each PIC board. The compile server sets _XTAL_FREQ to it, so delays come out right, and the
 * simulator runs at it.
 */
export const PIC_CLOCK_HZ = { pic16f877a: 4_000_000, pic16f84a: 4_000_000, pic18f4550: 4_000_000 } as const;
export type PicBoardId = keyof typeof PIC_CLOCK_HZ;

export interface CompileRequest {
  board: CompiledBoardId;
  /** An Arduino sketch, or a C program for SDCC on PIC boards. */
  source: string;
  /** Also return where the program's global variables are in memory, for the debugger. */
  symbols?: boolean;
  /**
   * Compile it for the debugger to step through by line, and return where each line's code is (`lines`) and its
   * functions' local variables. An Arduino sketch is then compiled with -Og instead of -Os, which leaves too few lines;
   * a PIC program without SDCC's induction-variable optimization, which loses some locals. A program that then doesn't
   * fit the chip is compiled as usual instead (CompileResponse.tooBigToDebug).
   */
  lines?: boolean;
  /** Files of the user's own to put beside the program: .h and .cpp beside a sketch, .c and .h beside a PIC program. */
  files?: ProgramFile[];
}

/** How to compile a program, besides its board and source. */
export type CompileOptions = Pick<CompileRequest, 'symbols' | 'lines' | 'files'>;

/** Where the code for one of the program's lines starts in program memory. */
export interface LineAddress {
  /** In the units of the chip's program counter: words on an AVR or a PIC16, bytes on a PIC18. */
  address: number;
  line: number;
  /** The file of the user's own it's in (CompileRequest.files); none in the program itself. */
  file?: string;
}

/** Where a global variable is in the chip's data memory. */
export interface VariableLocation {
  address: number;
  size: number;
}

/** A compiler message about one place in the sketch. Lines and columns start at 1. */
export interface Diagnostic {
  /** The file of the user's own it's in (CompileRequest.files); none in the program itself. */
  file?: string;
  line: number;
  column: number;
  severity: 'error' | 'warning';
  message: string;
}

/** How a value is stored, so the debugger can read it from the chip's memory. Both families store numbers low byte first. */
export type ValueType =
  | { kind: 'int'; size: number; signed: boolean }
  /** A char, shown as the letter it stands for. */
  | { kind: 'char' }
  | { kind: 'bool' }
  | { kind: 'float'; size: number }
  | { kind: 'array'; of: ValueType; count: number }
  /** A type the debugger doesn't read, such as a pointer or a Servo. */
  | { kind: 'other'; name: string };

/**
 * A step of a DWARF expression, which says where a local variable is or works its value out; from the compiler's
 * debug information. Registers are numbered as the compiler numbers them: on an AVR, r0–r31 and 32 for SP. A PIC's
 * locals are at addresses in data memory, a byte a piece when SDCC keeps them in its registers.
 */
export type DwarfOperation =
  | { op: 'register'; register: number }
  /** The bytes so far make the next `size` bytes of the value. */
  | { op: 'piece'; size: number }
  /** The value in a register, plus `offset`: usually an address. */
  | { op: 'baseRegister'; register: number; offset: number }
  /** The function's frame base (SketchFunction.frameBase) plus `offset`. */
  | { op: 'frameBase'; offset: number }
  /** An address in data memory. */
  | { op: 'address'; address: number }
  | { op: 'constant'; value: number; float?: boolean }
  /** Turns the number on top of the stack into `to`, as a cast does. */
  | { op: 'convert'; to: ValueType }
  /** The number on top of the stack is the value itself, not where it is. */
  | { op: 'stackValue' }
  | { op: 'arithmetic'; operator: 'plus' | 'minus' | 'mul' | 'div' | 'mod' | 'and' | 'or' | 'xor' | 'shl' | 'shr' | 'shra' }
  | { op: 'unary'; operator: 'neg' | 'not' }
  | { op: 'plusConstant'; value: number };

/** Where something is, by an expression, while the program runs the code from `from` up to `to`. */
export interface Located {
  /** In the units of the chip's program counter, as LineAddress. */
  from: number;
  to: number;
  expression: DwarfOperation[];
}

/** One of the program's functions, with its local variables (and parameters), for the debugger's watch. */
export interface SketchFunction {
  name: string;
  /** Its code in program memory: from `from` up to `to`, in the units of the chip's program counter. */
  from: number;
  to: number;
  /** Where its frame base is, which variables on its stack are counted from. */
  frameBase: Located[];
  locals: LocalVariable[];
}

export interface LocalVariable {
  name: string;
  type: ValueType;
  /** The code it's in scope over: its function's, or its block's, as `{ … }` around a for loop. */
  from: number;
  to: number;
  /** Where its value is over parts of that code; elsewhere the compiler hasn't kept it. */
  locations: Located[];
}

export type CompileResponse =
  | {
      ok: true;
      hex: string;
      diagnostics: Diagnostic[];
      symbols?: Record<string, VariableLocation>;
      /** By address, one for each address the program's own lines start at. */
      lines?: LineAddress[];
      /** With `lines`, the program's functions with their local variables. */
      functions?: SketchFunction[];
      /** With `lines`: the program fits the chip only compiled as usual, so it was, without lines. */
      tooBigToDebug?: true;
    }
  // `output` is the full compiler output, for errors that have no line (such as linker errors).
  | { ok: false; diagnostics: Diagnostic[]; output: string };
