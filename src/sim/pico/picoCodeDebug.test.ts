import { beforeAll, describe, expect, test } from 'vitest';
import type { ProgramFile } from '../../../shared/programFiles';
import { BOARDS } from '../boards';
import { CodeDebugger } from '../codeDebugger';
import { pythonDebugInfo } from './codeLines';
import { LINE_DEPTH, REPORT_LINE, WATCH_ASK, WATCH_AT, WATCH_BYTES, WATCH_READY } from './debugPort';
import { pythonProgramHex, type LittleFsModule } from './flash';
import DEBUG_PY from './python/_enki_debug.py?raw';
import { loadPicoForTests } from './testAssets';
import { programError } from './traceback';

// Roadmap week 56: the Code tab's MicroPython steps line by line on the Pico, with its global variables in the watch.

let littlefs: LittleFsModule;
beforeAll(async () => {
  littlefs = await loadPicoForTests();
});

/** `source` running on a Pico with Enki's debugger, as the Code tab runs it, with `files`, and what it prints. */
function debugging(source: string, files: ProgramFile[] = []) {
  const board = BOARDS.pico.create(pythonProgramHex(littlefs, source, files, true));
  const debug = new CodeDebugger(board, pythonDebugInfo(source, files));
  const output = { text: '' };
  board.onSerialOutput((byte) => (output.text += String.fromCharCode(byte)));
  return { board, debug, output };
}

/** Runs the debugger until it pauses, in slices of chip time, as the app does while a step runs. */
function untilPaused(debug: CodeDebugger, seconds = 2) {
  for (let ran = 0; ran < seconds && debug.mode !== 'paused'; ran += 0.01) debug.run(0.01);
  expect(debug.mode).toBe('paused');
}

/**
 * Where `count` steps (or Step overs, or Step outs) pause: each line, and how deep in the program's calls it is; in
 * another file than main.py, its name too.
 */
function stepping(debug: CodeDebugger, board: { callDepth: number }, count: number, how = () => debug.step()) {
  return Array.from({ length: count }, () => {
    how();
    untilPaused(debug);
    return `${debug.currentFile ? `${debug.currentFile}:` : ''}${debug.current}@${board.callDepth}`;
  });
}

const BLINK = `from machine import Pin
import time

led = Pin(25, Pin.OUT)
count = 0

def blink(times):
    global count
    for i in range(times):
        led.toggle()
        count += 1
    return count

while True:
    blink(2)
    print(count)
    time.sleep(0.1)
`;

describe('stepping through typed MicroPython', () => {
  test('a breakpoint pauses before its line, and Step goes line by line into calls, round loops as CPython does', () => {
    const { board, debug } = debugging(BLINK);
    debug.breakpoints = new Set([15]);
    untilPaused(debug);
    expect([debug.current, board.callDepth]).toEqual([15, 1]);
    // The for line comes on each turn and once more as the loop ends; while True's line on each turn too.
    expect(stepping(debug, board, 12)).toEqual([
      '9@2', '10@2', '11@2', '9@2', '10@2', '11@2', '9@2', '12@2', '16@1', '17@1', '14@1', '15@1',
    ]);
  });

  test('Step over runs a call to its end, and Step out returns to the line after the call', () => {
    const { board, debug } = debugging(BLINK);
    debug.breakpoints = new Set([15]);
    untilPaused(debug);
    debug.breakpoints = new Set();
    expect(stepping(debug, board, 3, () => debug.stepOver())).toEqual(['16@1', '17@1', '14@1']);
    expect(stepping(debug, board, 3)).toEqual(['15@1', '9@2', '10@2']);
    expect(debug.canStepOut).toBe(true);
    expect(stepping(debug, board, 1, () => debug.stepOut())).toEqual(['16@1']);
    expect(debug.canStepOut).toBe(false);
  });

  test('a breakpoint on a line without code pauses at the next with code, and Continue runs on to the next', () => {
    const { debug, output } = debugging(BLINK);
    // Line 13 is blank, before the loop; line 8 is global count, which compiles to nothing.
    debug.breakpoints = new Set([8, 13]);
    const pauses = Array.from({ length: 6 }, () => {
      debug.resume();
      untilPaused(debug);
      return debug.current;
    });
    // The for line comes on each of blink(2)'s turns and as its loop ends, then again on the next time round.
    expect(pauses).toEqual([14, 9, 9, 9, 14, 9]);
    expect(output.text).toBe('2\r\n');
  });

  test('Pause stops at the next line the program comes to', () => {
    const { debug } = debugging(BLINK);
    debug.run(0.3);
    expect(debug.mode).toBe('running');
    debug.pause();
    untilPaused(debug);
    expect([9, 10, 11, 12, 14, 15, 16, 17]).toContain(debug.current);
  });

  test('the watch shows main.py’s globals in the order the program names them, but not modules, functions or classes', () => {
    const { debug } = debugging(`import time
from machine import Pin
class Thing:
    pass
_hidden = 1
total = 0
name = "Enki"
values = [1, 2.5, True]
led = Pin(25, Pin.OUT)
while True:
    total += 1
    time.sleep(0.01)
`);
    debug.breakpoints = new Set([11]);
    untilPaused(debug);
    expect(debug.readWatch()).toEqual({
      globals: [
        { name: 'total', value: '0' },
        { name: 'name', value: "'Enki'" },
        { name: 'values', value: '[1, 2.5, True]' },
        { name: 'led', value: 'Pin(GPIO25, mode=OUT)' },
      ],
      locals: null,
    });
    debug.resume();
    untilPaused(debug);
    expect(debug.readWatch().globals[0]).toEqual({ name: 'total', value: '1' });
  });

  test('while it runs, the watch keeps asking for the variables, and they change', () => {
    const { debug } = debugging(`import time
count = 0
while True:
    count += 1
    time.sleep(0.05)
`);
    const counts = Array.from({ length: 3 }, () => {
      for (let i = 0; i < 30; i++) {
        debug.readWatch();
        debug.run(0.01);
      }
      return Number(debug.readWatch().globals.find(({ name }) => name === 'count')?.value);
    });
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts[1]).toBeGreaterThan(counts[0]);
    expect(counts[2]).toBeGreaterThan(counts[1]);
  });

  test('a long value is cut short', () => {
    const { debug } = debugging(`text = "x" * 100\nprint(text)\n`);
    debug.breakpoints = new Set([2]);
    untilPaused(debug);
    expect(debug.readWatch().globals).toEqual([{ name: 'text', value: `'${'x'.repeat(58)}…` }]);
  });

  test('an error still stops the program with its traceback, at its line', () => {
    const { debug, output } = debugging('x = 1\ny = x / 0\n');
    debug.run(0.3);
    const error = programError(output.text.replaceAll('\r', ''));
    expect(error).toMatchObject({ line: 2, message: 'ZeroDivisionError: divide by zero' });
  });

  test('calls don’t get slower as the program runs on, while it’s traced', () => {
    const { board, output } = debugging(`import time
def f(x):
    return x + 1
total = 0
for batch in range(5):
    start = time.ticks_us()
    for i in range(200):
        total = f(total)
    print(time.ticks_diff(time.ticks_us(), start))
`);
    board.run(3);
    const times = output.text.split('\r\n').filter((line) => /^\d+$/.test(line)).map(Number);
    expect(times).toHaveLength(5);
    expect(Math.max(...times)).toBeLessThan(1.2 * Math.min(...times));
  });
});

// Roadmap week 60.
describe('stepping into the user’s own files', () => {
  const MAIN = `import lights
import time
count = 0
while True:
    count = lights.blink(count)
    time.sleep(0.05)
`;
  const LIGHTS = [
    {
      name: 'lights.py',
      text: `from machine import Pin
led = Pin(25, Pin.OUT)
blinks = 0

def blink(times):
    global blinks
    led.toggle()
    blinks += 1
    return times + 1
`,
    },
  ];

  test('Step goes into a function in another file, and back', () => {
    const { board, debug } = debugging(MAIN, LIGHTS);
    debug.breakpoints = new Set([5]);
    untilPaused(debug);
    expect([debug.currentFile, debug.current, board.callDepth]).toEqual([null, 5, 1]);
    expect(stepping(debug, board, 7)).toEqual([
      'lights.py:7@2', 'lights.py:8@2', 'lights.py:9@2', '6@1', '4@1', '5@1', 'lights.py:7@2',
    ]);
    expect(stepping(debug, board, 1, () => debug.stepOut())).toEqual(['6@1']);
  });

  test('a breakpoint in another file pauses there, and the watch shows its globals by its name', () => {
    const { debug } = debugging(MAIN, LIGHTS);
    debug.fileBreakpoints = new Map([['lights.py', new Set([8])]]);
    untilPaused(debug);
    expect([debug.currentFile, debug.current]).toEqual(['lights.py', 8]);
    expect(debug.readWatch().globals).toEqual([
      { name: 'count', value: '0' },
      { name: 'lights.led', value: 'Pin(GPIO25, mode=OUT)' },
      { name: 'lights.blinks', value: '0' },
    ]);
    debug.resume();
    untilPaused(debug);
    expect(debug.readWatch().globals).toEqual([
      { name: 'count', value: '1' },
      { name: 'lights.led', value: 'Pin(GPIO25, mode=OUT)' },
      { name: 'lights.blinks', value: '1' },
    ]);
  });
});

test('the debugger module on the Pico uses the debug port’s registers and sizes', () => {
  const hex = (address: number) => `0x${address.toString(16).toUpperCase()}`;
  expect(DEBUG_PY).toContain(`_LINE = const(${hex(REPORT_LINE)})`);
  expect(DEBUG_PY).toContain(`_WATCH_AT = const(${hex(WATCH_AT)})`);
  expect(DEBUG_PY).toContain(`_ASK = const(${hex(WATCH_ASK)})`);
  expect(DEBUG_PY).toContain(`_DEPTH = const(1 << ${Math.log2(LINE_DEPTH)})`);
  expect(DEBUG_PY).toContain(`_READY = const(${hex(WATCH_READY)})`);
  expect(DEBUG_PY).toContain(`bytearray(${WATCH_BYTES})`);
});

test('without the debugger, a program reports no lines', () => {
  const board = BOARDS.pico.create(pythonProgramHex(littlefs, 'x = 1\nwhile True:\n    x += 1\n'));
  const heard: number[] = [];
  board.onAddress((line) => {
    heard.push(line);
    return false;
  });
  board.run(0.2);
  expect(heard).toEqual([]);
});
