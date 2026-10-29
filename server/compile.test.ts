import { expect, test } from 'vitest';
import { parseDiagnostics } from './compile.ts';

test('parseDiagnostics reads sketch errors and drops duplicates and other files', () => {
  const output = [
    "sketch/sketch.ino: In function 'void setup()':",
    "sketch/sketch.ino:2:3: error: 'pinModee' was not declared in this scope",
    "sketch/sketch.ino:2:3: error: 'pinModee' was not declared in this scope",
    "sketch/sketch.ino:2:3: note: suggested alternative: 'pinMode'",
    'sketch/sketch.ino:1:10: fatal error: Missing.h: No such file or directory',
    "/opt/arduino/cores/arduino/main.cpp:43:1: error: something in the core",
  ].join('\n');

  expect(parseDiagnostics(output)).toEqual([
    { line: 2, column: 3, severity: 'error', message: "'pinModee' was not declared in this scope" },
    { line: 1, column: 10, severity: 'error', message: 'Missing.h: No such file or directory' },
  ]);
});
