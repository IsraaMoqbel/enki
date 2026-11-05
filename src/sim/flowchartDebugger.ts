import type { VariableLocation } from '../../shared/compileApi';
import type { VariableType } from '../flowchart/model';
import type { Board } from './board';

/** What the debugger needs to know about a program made from a flowchart in debug mode. */
export interface DebugInfo {
  /** The flowchart block for each number the program reports (GeneratedCode.blockIds). */
  blockIds: string[];
  /** The flowchart's variables and where the compiler put them. A variable the compiler dropped has no location. */
  variables: { name: string; type: VariableType; location?: VariableLocation }[];
}

/** Running: until a breakpoint. Stepping: until the next block. Paused: not running. */
export type DebugMode = 'running' | 'stepping' | 'paused';

export type VariableValue = number | boolean | undefined;

/**
 * Follows a board running code made from a flowchart in debug mode: knows which block runs, pauses at breakpoints,
 * steps one block at a time, and reads the flowchart's variables from the chip's memory.
 */
export class FlowchartDebugger {
  /** The block running now, or about to run when paused. */
  current: string | null = null;
  mode: DebugMode = 'running';
  breakpoints: ReadonlySet<string> = new Set();
  private readonly board: Board;
  private readonly info: DebugInfo;

  constructor(board: Board, info: DebugInfo) {
    this.board = board;
    this.info = info;
    board.onBlock((index) => {
      const id = info.blockIds[index] ?? null;
      this.current = id;
      const stop = this.mode === 'stepping' || (id !== null && this.breakpoints.has(id));
      if (stop) this.mode = 'paused';
      return stop;
    });
  }

  /** Simulates up to `seconds` of chip time, stopping early at a breakpoint or the end of a step. Nothing while paused. */
  run(seconds: number): void {
    if (this.mode !== 'paused') this.board.run(seconds);
  }

  pause(): void {
    this.mode = 'paused';
  }

  resume(): void {
    this.mode = 'running';
  }

  /** Runs the current block, then pauses before the next one. A Wait ends at once rather than being waited out. */
  step(): void {
    this.mode = 'stepping';
    this.board.skipWait();
  }

  readVariables(): Record<string, VariableValue> {
    return Object.fromEntries(this.info.variables.map((variable) => [variable.name, this.readVariable(variable)]));
  }

  private readVariable({ type, location }: DebugInfo['variables'][number]): VariableValue {
    const base = this.board.variablesAt;
    if (!location || base === null) return undefined;
    const bytes = this.board.readMemory((base ?? 0) + location.address, location.size);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // AVR stores values little-endian, as the Pico's code does: long is 4 bytes, float is IEEE 754 single precision,
    // bool is 1 byte.
    if (type === 'boolean') return bytes[0] !== 0;
    if (bytes.length < 4) return undefined;
    return type === 'decimal' ? view.getFloat32(0, true) : view.getInt32(0, true);
  }
}
