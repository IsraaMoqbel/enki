import type { LineAddress, SketchFunction } from '../../shared/compileApi';
import type { Board } from './board';
import type { GlobalVariable } from './declarations';
import type { DebugMode } from './flowchartDebugger';
import { evaluate, evaluateAddress, formatBytes, formatNumber, locatedAt, sizeOf } from './values';

/** What the debugger needs to know about typed code compiled for it. */
export interface CodeDebugInfo {
  /** Where each of the program's lines starts (CompileResponse.lines). */
  lines: readonly LineAddress[];
  globals?: readonly GlobalVariable[];
  /** The program's functions, with their local variables (CompileResponse.functions). */
  functions?: readonly SketchFunction[];
}

/** A variable in the watch: its value as text, or null where the debugger can't read it. */
export interface WatchedVariable {
  name: string;
  value: string | null;
}

export interface CodeWatch {
  globals: WatchedVariable[];
  /** While paused in one of the program's functions the debugger knows the locals of: its name and its variables. */
  locals: { function: string; variables: WatchedVariable[] } | null;
}

/** A call of one of the program's functions that hasn't returned: how deep in calls it is, and its line. */
interface Frame {
  depth: number;
  line: number | null;
  /** Where the program last reached a line's start in it. */
  last: number;
  /** While the call is at its function's opening line, before the function's prologue has run: the function. */
  opening: SketchFunction | null;
}

/**
 * Follows a board running typed code compiled for the debugger (CompileRequest.lines): knows which line runs, pauses
 * at breakpoints, and steps a line at a time, over calls or out of them. The board tells it each time the program
 * reaches an address a line's code starts at, and how deep in calls it is there. The program comes to a line when it's
 * another line than the last in the same call, or when it went back to get there, as a loop does for its next turn,
 * so a line whose code is in pieces, as around a call, stops only once.
 */
export class CodeDebugger {
  /** The line running now, or about to run when paused; null until the program reaches one. */
  current: number | null = null;
  mode: DebugMode = 'running';
  private readonly board: Board;
  private readonly info: CodeDebugInfo;
  /** The program's lines that have code, in order. */
  private readonly codeLines: number[];
  /** The lines the program pauses before: those with a breakpoint, or the next with code after one without. */
  private stops: ReadonlySet<number> = new Set();
  private breakpointLines: ReadonlySet<number> = new Set();
  /** Where the program last reached a line's start. */
  private last = -1;
  /** The calls of the program's functions it's in, outermost first, as far as it has been seen in them. */
  private readonly frames: Frame[] = [];
  /** While stepping, the program pauses at the next line it comes to in this many calls or fewer. */
  private stepFrames = Infinity;

  constructor(board: Board, info: CodeDebugInfo) {
    const { lines } = info;
    this.board = board;
    this.info = info;
    this.codeLines = [...new Set(lines.map(({ line }) => line))].sort((a, b) => a - b);
    const lineAt = new Map(lines.map(({ address, line }) => [address, line]));
    const starts = new Map((info.functions ?? []).map((function_) => [function_.from, function_]));
    board.onAddress((address) => {
      const line = lineAt.get(address)!;
      const depth = board.callDepth;
      const started = starts.get(address);
      // Calls that have returned since, and at a function's start, the call before it from the same depth, as
      // setup()'s before loop()'s.
      const ended = (frame: Frame) => frame.depth > depth || (started !== undefined && frame.depth === depth);
      // setup() runs once, from main(), after the global objects' constructors: on the ATtiny85 those run before
      // main(), where the stack is shallower than setup()'s, so by depth they'd look like setup()'s callers.
      if (started?.name === 'setup') this.frames.length = 0;
      while (this.frames.length && ended(this.frames.at(-1)!)) this.frames.pop();
      let frame = this.frames.at(-1);
      if (frame?.opening && depth > frame.depth && address >= frame.opening.from && address < frame.opening.to) {
        // On an AVR, the function's prologue has saved registers on the stack since its opening line.
        frame.depth = depth;
      } else if (!frame || frame.depth !== depth) {
        frame = { depth, line: null, last: -1, opening: started ?? null };
        this.frames.push(frame);
      }
      if (address !== frame.opening?.from) frame.opening = null;
      const arrived = line !== frame.line || address <= frame.last;
      frame.line = line;
      frame.last = address;
      this.current = line;
      this.last = address;
      if (!arrived) return false;
      const stop = (this.mode === 'stepping' && this.frames.length <= this.stepFrames) || this.stops.has(line);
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

  /** Runs the current line, then pauses before the next one the program comes to, in a function it calls if any. */
  step(): void {
    this.stepTo(Infinity);
  }

  /** Runs the current line, and the program's functions it calls, then pauses before the next line in this one. */
  stepOver(): void {
    this.stepTo(this.frames.length || Infinity);
  }

  /** Whether the program is in a function its own code called, which Step out can return from. */
  get canStepOut(): boolean {
    return this.frames.length > 1;
  }

  /** Runs to the end of the function the program is in, then pauses before the next line where it was called from. */
  stepOut(): void {
    if (this.canStepOut) this.stepTo(this.frames.length - 1);
  }

  private stepTo(frames: number): void {
    this.mode = 'stepping';
    this.stepFrames = frames;
  }

  /**
   * The global variables' values, and while paused, those of the local variables in scope where it paused. Locals
   * are in registers and on the stack, which change as the program runs on into code the debugger knows nothing of.
   */
  readWatch(): CodeWatch {
    const globals = (this.info.globals ?? []).map(({ name, type, location }) => ({
      name,
      value: location ? formatBytes(type, this.board.readMemory(location.address, location.size)) : null,
    }));
    const at = this.last;
    const inside = this.mode === 'paused' && this.info.functions?.find(({ from, to }) => at >= from && at < to);
    if (!inside) return { globals, locals: null };
    const memory = { read: (address: number, length: number) => this.board.readMemory(address, length) };
    const frameBase = () => {
      const base = locatedAt(inside.frameBase, at);
      return base ? evaluateAddress(base.expression, memory) : null;
    };
    const variables = inside.locals
      .filter(({ from, to }) => at >= from && at < to)
      .map(({ name, type, locations }) => {
        const where = locatedAt(locations, at);
        const found = where && evaluate(where.expression, sizeOf(type), memory, frameBase);
        if (!found) return { name, value: null };
        const value = 'bytes' in found ? formatBytes(type, found.bytes) : formatNumber(type, found.value, found.float);
        return { name, value };
      });
    return { globals, locals: { function: inside.name, variables } };
  }
}
