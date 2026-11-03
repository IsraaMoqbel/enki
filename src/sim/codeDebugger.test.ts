import { expect, test } from 'vitest';
import type { Board } from './board';
import { CodeDebugger } from './codeDebugger';

/** A board whose program reaches `path`'s addresses in turn, each run going on until the debugger stops it. */
function boardFollowing(path: number[]): Board {
  let listener: ((address: number) => boolean) | null = null;
  let next = 0;
  return {
    onAddress(heard: typeof listener) {
      listener = heard;
    },
    run() {
      while (next < path.length) if (listener!(path[next++])) return true;
      return false;
    },
  } as unknown as Board;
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
