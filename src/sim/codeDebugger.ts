import type { LineAddress, SketchFunction } from '../../shared/compileApi';
import type { Board } from './board';
import type { GlobalVariable } from './declarations';
import type { DebugMode } from './flowchartDebugger';
import { WATCH_BYTES } from './pico/debugPort';
import { evaluate, evaluateAddress, formatBytes, formatNumber, locatedAt, sizeOf } from './values';

/** How often, in chip time, the watch asks typed MicroPython for its variables while it runs. */
const PYTHON_WATCH_SECONDS = 0.1;

/** What the debugger needs to know about typed code compiled for it. */
export interface CodeDebugInfo {
  /** Where each of the program's lines starts (CompileResponse.lines). */
  lines: readonly LineAddress[];
  /** The lines a breakpoint pauses at, if not all of `lines`: one on another line pauses at the next of these. */
  stopLines?: readonly number[];
  globals?: readonly GlobalVariable[];
  /** The program's functions, with their local variables (CompileResponse.functions). */
  functions?: readonly SketchFunction[];
  /**
   * For MicroPython on the Pico, the program's text. It reports its lines itself, by number (each LineAddress's
   * address is its line), and writes its global variables out for the watch when asked (board.requestWatch), in no
   * order, so the watch lists them as they first come in the text.
   */
  python?: string;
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
  /** When the watch last asked MicroPython for its variables, in chip time. */
  private asked = -Infinity;

  constructor(board: Board, info: CodeDebugInfo) {
    const { lines } = info;
    this.board = board;
    this.info = info;
    this.codeLines = [...new Set(info.stopLines ?? lines.map(({ line }) => line))].sort((a, b) => a - b);
    const lineAt = new Map(lines.map(({ address, line }) => [address, line]));
    const starts = new Map((info.functions ?? []).map((function_) => [function_.from, function_]));
    board.onAddress((address) => {
      const line = lineAt.get(address);
      if (line === undefined) return false;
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

  /**
   * Pauses where the program is. MicroPython is somewhere in a line, with its variables last written out a moment ago,
   * so it runs on to its next line, where it writes them, and pauses there, as a step would.
   */
  pause(): void {
    if (this.info.python === undefined) this.mode = 'paused';
    else this.stepTo(Infinity);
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
    if (this.info.python !== undefined) return this.readPythonWatch(this.info.python);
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

  /**
   * MicroPython's global variables, as it last wrote them out, in the order they first come in `source`. While it runs,
   * the watch asks for them again from time to time; when it pauses, it has just written them.
   */
  private readPythonWatch(source: string): CodeWatch {
    const { board } = this;
    if (this.mode !== 'paused' && board.timeSeconds - this.asked >= PYTHON_WATCH_SECONDS) {
      board.requestWatch?.();
      this.asked = board.timeSeconds;
    }
    const at = board.variablesAt;
    if (!at) return { globals: [], locals: null };
    const bytes = board.readMemory(at, WATCH_BYTES);
    const end = bytes.indexOf(0);
    const text = new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end));
    const firstIn = (name: string) => source.search(new RegExp(`\\b${name}\\b`)) >>> 0;
    const globals = text
      .split('\n')
      .filter((line) => line.includes('\t'))
      .map((line) => ({ name: line.slice(0, line.indexOf('\t')), value: line.slice(line.indexOf('\t') + 1) }))
      .filter(({ name }) => name)
      .sort((a, b) => firstIn(a.name) - firstIn(b.name) || a.name.localeCompare(b.name));
    return { globals, locals: null };
  }
}
