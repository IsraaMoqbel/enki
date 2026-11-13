import { describe, expect, test } from 'vitest';
import type { Board } from './board';
import { CodeDebugger } from './codeDebugger';

/**
 * A board whose program reaches `path`'s addresses in turn, each run going on until the debugger stops it. An address
 * can come with how deep in calls the program is there; otherwise it's 0.
 */
function boardFollowing(path: (number | [number, number])[]): Board {
  let listener: ((address: number) => boolean) | null = null;
  let next = 0;
  const board = {
    callDepth: 0,
    onAddress(heard: typeof listener) {
      listener = heard;
    },
    run() {
      while (next < path.length) {
        const [address, depth] = [path[next++]].flat();
        board.callDepth = depth ?? 0;
        if (listener!(address)) return true;
      }
      return false;
    },
  };
  return board as unknown as Board;
}

// setup() is lines 2 and 3; loop() is lines 6 to 9, with line 7's code in two pieces, as around a call.
const LINES = [
  { address: 10, line: 2 },
  { address: 12, line: 3 },
  { address: 20, line: 6 },
  { address: 22, line: 7 },
  { address: 24, line: 7 },
  { address: 26, line: 8 },
  { address: 28, line: 9 },
];
const LOOP = [20, 22, 24, 26, 28];
const PATH = [10, 12, ...LOOP, ...LOOP, ...LOOP];

function steps(debug: CodeDebugger, count: number): (number | null)[] {
  return Array.from({ length: count }, () => {
    debug.step();
    debug.run(1);
    return debug.current;
  });
}

test('Step pauses at each line the program comes to, once for a line in pieces, and again on the next turn', () => {
  const debug = new CodeDebugger(boardFollowing(PATH), { lines: LINES });
  expect(steps(debug, 8)).toEqual([2, 3, 6, 7, 8, 9, 6, 7]);
  expect(debug.mode).toBe('paused');
});

test('a loop on one line pauses at it each turn', () => {
  const debug = new CodeDebugger(boardFollowing([40, 40, 40]), { lines: [{ address: 40, line: 5 }] });
  expect(steps(debug, 3)).toEqual([5, 5, 5]);
});

test('a breakpoint pauses before its line each time, and one on a line without code at the next with code', () => {
  const debug = new CodeDebugger(boardFollowing(PATH), { lines: LINES });
  debug.breakpoints = new Set([8]);
  const paused = () => {
    debug.resume();
    debug.run(1);
    return [debug.mode, debug.current];
  };
  expect([paused(), paused()]).toEqual([
    ['paused', 8],
    ['paused', 8],
  ]);

  const blank = new CodeDebugger(boardFollowing(PATH), { lines: LINES });
  blank.breakpoints = new Set([4]);
  blank.run(1);
  expect([blank.mode, blank.current]).toEqual(['paused', 6]);
});

test('running on without breakpoints follows the line running', () => {
  const debug = new CodeDebugger(boardFollowing([10, 12, 20, 22]), { lines: LINES });
  debug.run(1);
  expect([debug.mode, debug.current]).toEqual(['running', 7]);
});

// loop() is lines 6 to 9 two bytes deep in calls, and line 7 calls blink(), lines 12 and 13, two bytes deeper; the
// rest of line 7 runs after it returns.
const CALLING = [...LINES, { address: 40, line: 12 }, { address: 42, line: 13 }];
const TURN: [number, number][] = [
  [20, 2],
  [22, 2],
  [40, 4],
  [42, 4],
  [24, 2],
  [26, 2],
  [28, 2],
];

function stepping(debug: CodeDebugger, count: number, step: () => void): (number | null)[] {
  return Array.from({ length: count }, () => {
    step();
    debug.run(1);
    return debug.current;
  });
}

test('Step into goes into the program’s own functions, and back to the line after the call', () => {
  const debug = new CodeDebugger(boardFollowing([...TURN, ...TURN]), { lines: CALLING });
  expect(stepping(debug, 7, () => debug.step())).toEqual([6, 7, 12, 13, 8, 9, 6]);
});

test('Step over runs a call as part of its line, and pauses at a breakpoint inside it', () => {
  const debug = new CodeDebugger(boardFollowing([...TURN, ...TURN, ...TURN]), { lines: CALLING });
  expect(stepping(debug, 5, () => debug.stepOver())).toEqual([6, 7, 8, 9, 6]);
  debug.breakpoints = new Set([13]);
  expect(stepping(debug, 2, () => debug.stepOver())).toEqual([7, 13]);
});

test('Step out returns to the line after the call, and only from a function the program called', () => {
  const debug = new CodeDebugger(boardFollowing([...TURN, ...TURN]), { lines: CALLING });
  expect(stepping(debug, 3, () => debug.step())).toEqual([6, 7, 12]);
  expect(debug.canStepOut).toBe(true);
  expect(stepping(debug, 1, () => debug.stepOut())).toEqual([8]);
  expect(debug.canStepOut).toBe(false);
  debug.stepOut();
  expect(debug.mode).toBe('paused');
});

test('with stopLines, a breakpoint on another line pauses at the next of them, though the program reports it', () => {
  // As MicroPython on the Pico reports its lines: each one's "address" is the line itself.
  const lines = [5, 6, 7, 8].map((line) => ({ address: line, line }));
  const debug = new CodeDebugger(boardFollowing([5, 6, 7, 8, 5, 6, 7, 8]), { lines, stopLines: [{ line: 5 }, { line: 7 }, { line: 8 }] });
  debug.breakpoints = new Set([6]);
  expect(stepping(debug, 2, () => debug.resume())).toEqual([7, 7]);
});

test('a breakpoint on a line that calls a function pauses there once a turn', () => {
  const debug = new CodeDebugger(boardFollowing([...TURN, ...TURN]), { lines: CALLING });
  debug.breakpoints = new Set([7]);
  // Two turns: after the second pause, the program runs on to its end.
  expect(stepping(debug, 3, () => debug.resume())).toEqual([7, 7, 9]);
  expect(debug.mode).toBe('running');
});

test('a function’s opening line and its body are one call, though its prologue pushes registers between them', () => {
  // blink() opens at line 11, then its prologue saves two registers: its body, lines 12 and 13, is two bytes deeper.
  const lines = [...LINES, { address: 38, line: 11 }, { address: 40, line: 12 }, { address: 42, line: 13 }];
  const blink = { name: 'blink', from: 38, to: 44, frameBase: [], locals: [] };
  const turn: [number, number][] = [[20, 2], [22, 2], [38, 4], [40, 6], [42, 6], [24, 2], [26, 2], [28, 2]];
  const debug = new CodeDebugger(boardFollowing([...turn, ...turn]), { lines, functions: [blink] });
  expect(stepping(debug, 4, () => debug.step())).toEqual([6, 7, 11, 12]);
  expect(stepping(debug, 1, () => debug.stepOver())).toEqual([13]);
  expect(stepping(debug, 1, () => debug.stepOut())).toEqual([8]);
});

// Roadmap week 51.
test('Step over from a global object’s constructor, run before main() where the stack is shallower, pauses in setup()', () => {
  // ATTinyCore runs constructors before main(): the one at the sketch's last line (40) runs 2 bytes deep, then
  // setup() 4 bytes deep, called from main().
  const lines = [...LINES, { address: 40, line: 12 }];
  const functions = [
    { name: '_GLOBAL__sub_I_pointer', from: 40, to: 42, frameBase: [], locals: [] },
    { name: 'setup', from: 10, to: 14, frameBase: [], locals: [] },
  ];
  const path: [number, number][] = [[40, 2], [10, 4], [12, 4], [20, 4], [22, 4]];
  const debug = new CodeDebugger(boardFollowing(path), { lines, functions });
  expect(stepping(debug, 4, () => debug.stepOver())).toEqual([12, 2, 3, 6]);
});

// Roadmap week 60: the user's own files step and stop as the program's own does.
describe('the user’s other files', () => {
  // loop() is lines 6 and 7 of the program, line 7 calling blink(), lines 3 to 5 of lights.cpp, one deeper.
  const lines = [
    { address: 20, line: 6 },
    { address: 22, line: 7 },
    { address: 30, line: 3, file: 'lights.cpp' },
    { address: 32, line: 5, file: 'lights.cpp' },
    { address: 40, line: 2, file: 'other.cpp' },
  ];
  const turn: [number, number][] = [
    [20, 1],
    [22, 1],
    [30, 2],
    [32, 2],
  ];
  const path = [...turn, ...turn, ...turn];
  const where = (debug: CodeDebugger) => `${debug.currentFile ?? 'sketch'}:${debug.current}`;

  test('Step goes into a function in another file, and says which file each line is in', () => {
    const debug = new CodeDebugger(boardFollowing(path), { lines });
    const places = Array.from({ length: 6 }, () => {
      debug.step();
      debug.run(1);
      return where(debug);
    });
    expect(places).toEqual(['sketch:6', 'sketch:7', 'lights.cpp:3', 'lights.cpp:5', 'sketch:6', 'sketch:7']);
  });

  test('Step over runs the call to the other file to its end', () => {
    const debug = new CodeDebugger(boardFollowing(path), { lines });
    debug.step();
    debug.run(1);
    const places = Array.from({ length: 3 }, () => {
      debug.stepOver();
      debug.run(1);
      return where(debug);
    });
    expect(places).toEqual(['sketch:7', 'sketch:6', 'sketch:7']);
  });

  test('a breakpoint in another file pauses there; one on a line without code, at the next with code in that file only', () => {
    const debug = new CodeDebugger(boardFollowing(path), { lines });
    // Line 4 of lights.cpp has no code: it pauses at line 5. Line 3 of other.cpp, after its last code, pauses nowhere.
    debug.fileBreakpoints = new Map([
      ['lights.cpp', new Set([4])],
      ['other.cpp', new Set([3])],
    ]);
    const stops = Array.from({ length: 3 }, () => {
      debug.resume();
      debug.run(1);
      return where(debug);
    });
    expect(stops).toEqual(['lights.cpp:5', 'lights.cpp:5', 'lights.cpp:5']);
    // The program's own breakpoints are its own lines, not the other files'.
    const own = new CodeDebugger(boardFollowing(path), { lines });
    own.breakpoints = new Set([5]);
    own.run(1);
    expect(where(own)).toBe('sketch:6');
  });
});
