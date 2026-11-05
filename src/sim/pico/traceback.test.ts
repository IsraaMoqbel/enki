import { expect, test } from 'vitest';
import { programError } from './traceback';

// As MicroPython 1.29.0 prints them (picoBoard.test.ts runs the real thing).
const BANNER = 'MicroPython v1.29.0 on 2026-08-24; Raspberry Pi Pico with RP2040\nType "help()" for more information.\n>>> ';
const traceback = (frames: string[], error: string) =>
  `Traceback (most recent call last):\n${frames.map((frame) => `  File ${frame}\n`).join('')}${error}\n`;

test('an error in main.py shows at its line', () => {
  const output = `hello\n${traceback(['"main.py", line 3, in <module>'], "NameError: name 'y' isn't defined")}${BANNER}`;
  expect(programError(output)).toEqual({
    line: 3,
    lines: [3],
    column: 1,
    severity: 'error',
    message: "NameError: name 'y' isn't defined",
  });
});

test('a syntax error has only its line', () => {
  const output = traceback(['"main.py", line 2'], 'IndentationError: unexpected indent') + BANNER;
  expect(programError(output)).toMatchObject({ line: 2, message: 'IndentationError: unexpected indent' });
});

test('an error inside a function shows where it happened, not where it was called', () => {
  const frames = ['"main.py", line 4, in <module>', '"main.py", line 2, in f'];
  expect(programError(traceback(frames, 'ZeroDivisionError: divide by zero') + BANNER)).toMatchObject({ line: 2, lines: [4, 2] });
});

test('an error in another module shows at the line of main.py that called it', () => {
  const frames = ['"main.py", line 7, in <module>', '"lcd.py", line 30, in show'];
  expect(programError(traceback(frames, 'OSError: [Errno 5] EIO'))).toMatchObject({ line: 7 });
});

// Roadmap week 48.
test('an error in a module of the user’s own shows at its line there', () => {
  const frames = ['"main.py", line 7, in <module>', '"tunes.py", line 3, in play', '"lcd.py", line 30, in show'];
  expect(programError(traceback(frames, 'OSError: [Errno 5] EIO'), ['tunes.py'])).toEqual({
    file: 'tunes.py',
    line: 3,
    lines: [7],
    column: 1,
    severity: 'error',
    message: 'OSError: [Errno 5] EIO',
  });
  // Only modules of the user's own count: Enki's don't.
  expect(programError(traceback(frames, 'OSError: [Errno 5] EIO'))).toMatchObject({ line: 7 });
  const syntax = traceback(['"main.py", line 1, in <module>', '"tunes.py", line 4'], 'SyntaxError: invalid syntax');
  expect(programError(syntax, ['tunes.py'])).toMatchObject({ file: 'tunes.py', line: 4 });
  const typed = traceback(['"<stdin>", line 1, in <module>', '"tunes.py", line 2, in play'], 'ZeroDivisionError: divide by zero');
  expect(programError(`${BANNER}play()\n${typed}`, ['tunes.py'])).toMatchObject({ file: 'tunes.py', line: 2, lines: [] });
});

test('code typed at the prompt counts only where it goes into main.py', () => {
  const ran = `${BANNER}f()\n`;
  const typed = traceback(['"<stdin>", line 1, in <module>'], "NameError: name 'g' isn't defined");
  expect(programError(ran + typed)).toBeNull();
  const intoMain = traceback(['"<stdin>", line 1, in <module>', '"main.py", line 2, in f'], 'ZeroDivisionError: divide by zero');
  expect(programError(ran + intoMain)).toMatchObject({ line: 2 });
  // A later mistake at the prompt leaves the program's error showing.
  expect(programError(ran + intoMain + BANNER + typed)).toMatchObject({ line: 2 });
});

test('nothing until the error line has arrived whole', () => {
  expect(programError('all fine\n>>> ')).toBeNull();
  const whole = traceback(['"main.py", line 3, in <module>'], "NameError: name 'y' isn't defined");
  expect(programError(whole.slice(0, -20))).toBeNull();
  expect(programError(whole.slice(0, whole.indexOf('NameError') + 5))).toBeNull();
});
