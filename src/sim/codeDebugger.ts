import type { LineAddress, SketchFunction } from '../../shared/compileApi';
import type { ProgramFile } from '../../shared/programFiles';
import type { Board } from './board';
import type { GlobalVariable } from './declarations';
import type { DebugMode } from './flowchartDebugger';
import { WATCH_BYTES } from './pico/debugPort';
import { evaluate, evaluateAddress, formatBytes, formatNumber, locatedAt, sizeOf } from './values';

/** How often, in chip time, the watch asks typed MicroPython for its variables while it runs. */
const PYTHON_WATCH_SECONDS = 0.1;

/** One of the program's lines: in its own file, or with `file`, in one of the user's own beside it. */
export interface CodeLine {
  line: number;
  file?: string;
}

/** What the debugger needs to know about typed code compiled for it. */
export interface CodeDebugInfo {
  /** Where each of the program's lines starts (CompileResponse.lines), its own and its other files'. */
  lines: readonly LineAddress[];
  /** The lines a breakpoint pauses at, if not all of `lines`: one on another line pauses at the next of these. */
  stopLines?: readonly CodeLine[];
  globals?: readonly GlobalVariable[];
  /** The program's functions, with their local variables (CompileResponse.functions). */
  functions?: readonly SketchFunction[];
  /**
   * For MicroPython on the Pico, the program's text, and its other files'. It reports its lines itself, by number,
   * with the file's number (pythonDebugInfo), and writes its global variables out for the watch when asked
   * (board.requestWatch), in no order, so the watch lists them as they first come in the text: main.py's, then each
   * other file's, by the file's name, as `lights.count`.
   */
  python?: string;
  pythonFiles?: readonly ProgramFile[];
}

/** How many lines a file can have: the debugger tells files apart by this many lines each (`place`). */
const FILE_LINES = 1 << 20;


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

/** A call of one of the program's functions that hasn't returned: how deep in calls it is, and its line (`place`). */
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
  /** The file of the user's own that line is in, or null for the program's own. */
  currentFile: string | null = null;
  mode: DebugMode = 'running';
  private readonly board: Board;
  private readonly info: CodeDebugInfo;
  /** The program's files: its own (''), then the user's others with lines, in the order they come in `lines`. */
  private readonly files: string[];
  /** The program's lines that have code, by `place`, in order. */
  private readonly codeLines: number[];
  /** The lines the program pauses before, by `place`: those with a breakpoint, or the next with code after one without. */
  private stops: ReadonlySet<number> = new Set();
  private breakpointLines: ReadonlySet<number> = new Set();
  private fileBreakpointLines: ReadonlyMap<string, ReadonlySet<number>> = new Map();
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
    this.files = [...new Set(['', ...lines.map(({ file }) => file ?? '')])];
    this.codeLines = [...new Set((info.stopLines ?? lines).map((code) => this.place(code)))].sort((a, b) => a - b);
    const lineAt = new Map(lines.map((code) => [code.address, this.place(code)]));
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
      this.current = line % FILE_LINES;
      this.currentFile = this.files[Math.floor(line / FILE_LINES)] || null;
      this.last = address;
      if (!arrived) return false;
      const stop = (this.mode === 'stepping' && this.frames.length <= this.stepFrames) || this.stops.has(line);
      if (stop) this.mode = 'paused';
      return stop;
    }, [...lineAt.keys()]);
  }

  /**
   * Lines of the program's own file to pause before. A breakpoint on a line without code, such as a comment, pauses at
   * the next with code in its file.
   */
  get breakpoints(): ReadonlySet<number> {
    return this.breakpointLines;
  }

  set breakpoints(lines: ReadonlySet<number>) {
    if (lines === this.breakpointLines) return;
    this.breakpointLines = lines;
    this.findStops();
  }

  /** Lines to pause before in the user's other files, by file name, as `breakpoints` are in the program's own. */
  get fileBreakpoints(): ReadonlyMap<string, ReadonlySet<number>> {
    return this.fileBreakpointLines;
  }

  set fileBreakpoints(lines: ReadonlyMap<string, ReadonlySet<number>>) {
    if (lines === this.fileBreakpointLines) return;
    this.fileBreakpointLines = lines;
    this.findStops();
  }

  /** A line as the debugger counts them: each file's lines after the last file's (FILE_LINES). */
  private place({ line, file }: CodeLine): number {
    const index = this.files.indexOf(file ?? '');
    return index < 0 ? -1 : index * FILE_LINES + line;
  }

  private findStops(): void {
    const next = (place: number) => {
      const end = (Math.floor(place / FILE_LINES) + 1) * FILE_LINES;
      return this.codeLines.find((code) => code >= place && code < end);
    };
    const breakpoints = [
      ...[...this.breakpointLines].map((line) => this.place({ line })),
      ...[...this.fileBreakpointLines].flatMap(([file, lines]) => [...lines].map((line) => this.place({ line, file }))),
    ];
    this.stops = new Set(breakpoints.filter((place) => place >= 0).map(next).filter((place) => place !== undefined));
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
    if (this.info.python !== undefined) return this.readPythonWatch(this.info.python, this.info.pythonFiles ?? []);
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
   * MicroPython's global variables, as it last wrote them out, in the order they first come in `source` (main.py), then
   * each of its other `files`', as `lights.count`, in the order they first come in it. While it runs, the watch asks
   * for them again from time to time; when it pauses, it has just written them.
   */
  private readPythonWatch(source: string, files: readonly ProgramFile[]): CodeWatch {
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
    const texts = new Map(files.map((file) => [file.name.replace(/\.py$/, ''), file.text]));
    const modules = [...texts.keys()];
    /** Where a name comes in its file: main.py's first, then each other file's, in order. */
    const order = (name: string) => {
      const dot = name.indexOf('.');
      const [module, own] = dot < 0 ? ['', name] : [name.slice(0, dot), name.slice(dot + 1)];
      const text = module ? (texts.get(module) ?? '') : source;
      return [modules.indexOf(module) + 1, text.search(new RegExp(`\\b${own}\\b`)) >>> 0];
    };
    const globals = text
      .split('\n')
      .filter((line) => line.includes('\t'))
      .map((line) => ({ name: line.slice(0, line.indexOf('\t')), value: line.slice(line.indexOf('\t') + 1) }))
      .filter(({ name }) => name)
      .map((variable) => ({ variable, at: order(variable.name) }))
      .sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.variable.name.localeCompare(b.variable.name))
      .map(({ variable }) => variable);
    return { globals, locals: null };
  }
}
