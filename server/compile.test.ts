import { expect, test } from 'vitest';
import { parseDiagnostics, parseSdccDiagnostics, parseSymbols } from './compile.ts';

test('parseSymbols reads data variables and skips code and markers', () => {
  const output = [
    '00800109 00000004 b count',
    '00800104 00000004 d speed',
    '00800108 D _edata',
    '000000d4 0000001c T loop',
  ].join('\n');
  expect(parseSymbols(output)).toEqual({ count: { address: 0x109, size: 4 }, speed: { address: 0x104, size: 4 } });
});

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

test('parseSdccDiagnostics reads SDCC and preprocessor messages, with a column where there is one', () => {
  const output = [
    "sketch.c:2: error 20: Undefined identifier 'PORTX'",
    "sketch.c:5: warning 158: overflow in implicit constant conversion",
    "sketch.c:7: syntax error: token -> ';' ; column 11",
    'sketch.c:1:10: fatal error: missing.h: No such file or directory',
    "/opt/sdcc/share/sdcc/include/pic14/stdio.h:3: warning 1: something in a header",
  ].join('\n');

  expect(parseSdccDiagnostics(output)).toEqual([
    { line: 2, column: 1, severity: 'error', message: "Undefined identifier 'PORTX'" },
    { line: 5, column: 1, severity: 'warning', message: 'overflow in implicit constant conversion' },
    { line: 7, column: 11, severity: 'error', message: "syntax error: token -> ';'" },
    { line: 1, column: 10, severity: 'error', message: 'missing.h: No such file or directory' },
  ]);
});
