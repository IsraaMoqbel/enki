import type { LineAddress } from '../../shared/compileApi';
import type { Board } from './board';
import type { DebugMode } from './flowchartDebugger';

/**
 * Follows a board running typed code compiled for the debugger (CompileRequest.lines): knows which line runs, pauses
 * at breakpoints, and steps a line at a time. The board tells it each time the program reaches an address a line's
 * code starts at. The program comes to a line there when it's another line than the last, or when it went back to get
 * there, as a loop does for its next turn, so a line whose code is in pieces, as around a call, stops only once.
 */
export class CodeDebugger {
  /** The line running now, or about to run when paused; null until the program reaches one. */
  current: number | null = null;
  mode: DebugMode = 'running';
  private readonly board: Board;
  /** The program's lines that have code, in order. */
  private readonly codeLines: number[];
  /** The lines the program pauses before: those with a breakpoint, or the next with code after one without. */
  private stops: ReadonlySet<number> = new Set();
  private breakpointLines: ReadonlySet<number> = new Set();
  /** Where the program last reached a line's start. */
  private last = -1;

  constructor(board: Board, lines: readonly LineAddress[]) {
    this.board = board;
    this.codeLines = [...new Set(lines.map(({ line }) => line))].sort((a, b) => a - b);
    const lineAt = new Map(lines.map(({ address, line }) => [address, line]));
    board.onAddress((address) => {
      const line = lineAt.get(address)!;
      const arrived = line !== this.current || address <= this.last;
      this.last = address;
      if (!arrived) return false;
      this.current = line;
      const stop = this.mode === 'stepping' || this.stops.has(line);
      if (stop) this.mode = 'paused';
      return stop;
    }, [...lineAt.keys()]);
  }

  /** Lines to pause before. A breakpoint on a line without code, such as a comment, pauses at the next with code. */
  get breakpoints(): ReadonlySet<number> {
    return this.breakpointLines;
  }

  set breakpoints(lines: ReadonlySet<number>) {
    if (lines === this.breakpointLines) return;
    this.breakpointLines = lines;
    const next = (line: number) => this.codeLines.find((code) => code >= line);
    this.stops = new Set([...lines].map(next).filter((line) => line !== undefined));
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

  /** Runs the current line, then pauses before the next one the program comes to. */
  step(): void {
    this.mode = 'stepping';
  }
}
