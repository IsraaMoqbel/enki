import { expect, test } from 'vitest';
import {
  explainLinkError,
  explainMissingHeaders,
  parseDiagnostics,
  parseLines,
  parsePicLines,
  parsePicSymbols,
  parseSdccDiagnostics,
  parseSymbols,
} from './compile.ts';

test('parseSymbols reads data variables and skips code and markers', () => {
  const output = [
    '00800109 00000004 b count',
    '00800104 00000004 d speed',
    '00800108 D _edata',
    '000000d4 0000001c T loop',
  ].join('\n');
  expect(parseSymbols(output)).toEqual({ count: { address: 0x109, size: 4 }, speed: { address: 0x104, size: 4 } });
});

test('parseLines reads the sketch’s lines, in words, the last of those at one address, and skips other files', () => {
  const output = [
    '/tmp/enki-x/sketch/sketch.ino:',
    'sketch.ino                                     5               0x2b0',
    'sketch.ino                                     6               0x2b0',
    'sketch.ino                                     7               0x2b8',
    'sketch.ino                                     1               0x2a0',
    '/opt/arduino/data/packages/arduino/hardware/avr/1.8.8/cores/arduino/main.cpp:',
    'main.cpp                                      34               0x652',
  ].join('\n');
  expect(parseLines(output)).toEqual([
    { address: 0x150, line: 1 },
    { address: 0x158, line: 6 },
    { address: 0x15c, line: 7 },
  ]);
});

// Roadmap week 60.
test('parseLines reads the user’s own files’ lines too, by their folder, not a library’s file of the same name', () => {
  const output = [
    '/tmp/enki-x/sketch/sketch.ino:',
    'sketch.ino                                     7               0x2b0',
    '/tmp/enki-x/sketch/lights.cpp:',
    'lights.cpp                                     4               0x2c0',
    'lights.cpp                                     5               0x2c8',
    '/tmp/enki-x/sketch/lights.h:',
    'lights.h                                       2               0x2d0',
    '/opt/arduino/data/packages/arduino/hardware/avr/1.8.8/libraries/Lights/lights.cpp:',
    'lights.cpp                                    12               0x400',
    '/tmp/enki-x/sketch/other.cpp:',
    'other.cpp                                      1               0x500',
  ].join('\n');
  expect(parseLines(output, ['lights.cpp', 'lights.h'])).toEqual([
    { address: 0x158, line: 7 },
    { address: 0x160, line: 4, file: 'lights.cpp' },
    { address: 0x164, line: 5, file: 'lights.cpp' },
    { address: 0x168, line: 2, file: 'lights.h' },
  ]);
});

test('parsePicLines reads the user’s own C files’ lines too, but not Enki’s library’s', () => {
  const listing = [
    '                                           ;	.line	13; "sketch.c"	blink(2);',
    '0000d5   1683     bsf     0x03, 0x5        ',
    '                                           ;	.line	4; "lights.c"	PORTB = times;',
    '0000f1   01af     clrf    0x2f             ',
    '                                           ;	.line	9; "delay.c"	while (--count);',
    '000120   0b8c     decfsz  0x0c, 0x1        ',
    '                                           ;	.line	5; lights.c	return times + 1;',
    '000130   0b8c     decfsz  0x0c, 0x1        ',
  ].join('\n');
  expect(parsePicLines(listing, ['lights.c', 'lights.h'])).toEqual([
    { address: 0xd5, line: 13 },
    { address: 0xf1, line: 4, file: 'lights.c' },
    { address: 0x130, line: 5, file: 'lights.c' },
  ]);
});

test('parsePicLines gives each line the first instruction after its note, on both of SDCC’s PIC ports', () => {
  // A PIC16's listing, with word addresses: line 4 has no instruction before line 6's note.
  const pic16 = [
    '                                           ;	.line	13; "sketch.c"	TRISB = 0;',
    '0000d5   1683     bsf     0x03, 0x5        	BANKSEL	_TRISB',
    '0000d6   1303     bcf     0x03, 0x6        ',
    '                                           _00117_DS_:',
    '                                           ;	.line	4; "sketch.c"	void blink(unsigned char times) {',
    '                                           ;	.line	6; "sketch.c"	for (i = 0; i < times; i++) {',
    '0000f1   01af     clrf    0x2f             	CLRF	r0x1003',
    '                                           ;	.line	9; "delay.c"	while (--count);',
    '000120   0b8c     decfsz  0x0c, 0x1        ',
  ].join('\n');
  expect(parsePicLines(pic16)).toEqual([
    { address: 0xd5, line: 13 },
    { address: 0xf1, line: 6 },
  ]);

  // A PIC18's, with byte addresses and the file's name without quotes.
  const pic18 = [
    '                                           ;	.line	7; sketch.c	TRISB0 = 0;  // RB0 is an output',
    '000208   9093     bcf     0x93, 0x0, 0x0   	BCF	_TRISBbits, 0',
    '                                           ;	.line	9; sketch.c	LATB0 = 1;',
    '00020a   808a     bsf     0x8a, 0x0, 0x0   	BSF	_LATBbits, 0',
  ].join('\n');
  expect(parsePicLines(pic18)).toEqual([
    { address: 0x208, line: 7 },
    { address: 0x20a, line: 9 },
  ]);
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

// Roadmap week 48: as arduino-cli prints them, with the sketch's folder's path taken off.
test('parseDiagnostics names the file of the user’s own an error is in, once for a header two files include', () => {
  const output = [
    'In file included from sketch/sketch.ino:1:0:',
    "sketch/helpers.h:3:14: error: expected primary-expression before ';' token",
    'In file included from sketch/helpers.cpp:2:0:',
    "sketch/helpers.h:3:14: error: expected primary-expression before ';' token",
    "sketch/helpers.cpp:3:47: error: expected ';' before '}' token",
  ].join('\n');

  expect(parseDiagnostics(output)).toEqual([
    { file: 'helpers.h', line: 3, column: 14, severity: 'error', message: "expected primary-expression before ';' token" },
    { file: 'helpers.cpp', line: 3, column: 47, severity: 'error', message: "expected ';' before '}' token" },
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

test('parseSdccDiagnostics names the file of the user’s own an error is in, once for a header two files include', () => {
  // SDCC compiles each .c file on its own, and its messages are put together in order.
  const output = [
    "helpers.h:4: syntax error: token -> ';' ; column 12",
    "helpers.h:4: syntax error: token -> ';' ; column 12",
    "helpers.c:3: error 20: Undefined identifier 'RB9'",
  ].join('\n');

  expect(parseSdccDiagnostics(output)).toEqual([
    { file: 'helpers.h', line: 4, column: 12, severity: 'error', message: "syntax error: token -> ';'" },
    { file: 'helpers.c', line: 3, column: 1, severity: 'error', message: "Undefined identifier 'RB9'" },
  ]);
});

test('parsePicSymbols takes addresses from the map and sizes from the assembly, for the program’s own variables', () => {
  const map = [
    '                   _count   0x000131       data     extern sketch.asm',
    '                    _even   0x00014d       data     extern sketch.asm',
    '                    _zero   0x000129       data     extern sketch.asm',
    '        _enki_servo_count   0x000155       data     extern isr.asm',
    '                    _main   0x000123    program     extern sketch.asm',
  ].join('\n');
  const assembly = [
    'UD_sketch_0\tudata',
    '_zero\tres\t4',
    '',
    'IDD_sketch_0\tidata',
    '_count',
    '\tdb\t0xfd, 0xff, 0xff, 0xff\t; -3',
    '',
    'IDD_sketch_2\tidata',
    '_even',
    '\tdb\t0x01\t;  1',
    '',
  ].join('\n');
  expect(parsePicSymbols(map, assembly)).toEqual({
    count: { address: 0x131, size: 4 },
    even: { address: 0x14d, size: 1 },
    zero: { address: 0x129, size: 4 },
  });
});

test('parsePicSymbols reads a PIC18 program’s variables, whose start values begin on their own line', () => {
  const map = [
    '                     _big   0x000060       data     extern sketch.asm',
    '                   _small   0x000074       data     extern sketch.asm',
    '                 _nothing   0x000076       data     extern sketch.asm',
    '                _sram_end   0x0007ff       data     extern sketch.asm',
  ].join('\n');
  const assembly = [
    '\tidata',
    '_big\tdb\t0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c',
    '\tdb\t0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14',
    '_small\tdb\t0x07, 0x00',
    '',
    'udata_sketch_0\tudata',
    '_nothing\tres\t4',
    'ustat_sketch_00\tudata\t0X07FF',
    '_sram_end      \tres\t0',
  ].join('\n');
  expect(parsePicSymbols(map, assembly)).toEqual({
    big: { address: 0x60, size: 20 },
    small: { address: 0x74, size: 2 },
    nothing: { address: 0x76, size: 4 },
  });
});

// Roadmap week 49.
test('explainMissingHeaders names the board’s libraries, or the header that differs only in capitals', () => {
  const missing = (header: string) => ({ line: 1, column: 10, severity: 'error' as const, message: `${header}: No such file or directory` });
  const [onUno, onLeonardo, capitals, own, other] = [
    ...explainMissingHeaders([missing('Adafruit_GFX.h')], 'uno'),
    ...explainMissingHeaders([missing('Adafruit_GFX.h')], 'leonardo'),
    ...explainMissingHeaders([missing('servo.h')], 'uno'),
    ...explainMissingHeaders([missing('Tunes.h')], 'uno', [{ name: 'tunes.h', text: '' }]),
    ...explainMissingHeaders([{ ...missing('x'), message: "expected ';' before '}' token" }], 'uno'),
  ];
  expect(onUno.message).toBe(
    'There’s no Adafruit_GFX.h, beside the sketch or in a library Enki has. Enki has these libraries: Servo, ' +
      'LiquidCrystal, LiquidCrystal I2C, Ultrasonic, Bounce2, ezButton, SevSeg, LedControl, TimerOne, elapsedMillis, ' +
      'Wire, SPI, SoftwareSerial and EEPROM.',
  );
  expect(onLeonardo.message).toContain('elapsedMillis, Keyboard, Mouse, Wire');
  expect(capitals).toEqual({ ...missing('servo.h'), message: 'There’s no servo.h: did you mean Servo.h? Capitals count.' });
  expect(own.message).toBe('There’s no Tunes.h: did you mean tunes.h? Capitals count.');
  expect(other.message).toBe("expected ';' before '}' token");
});

test('explainLinkError says whether a PIC program ran out of RAM or of program memory', () => {
  const ram = 'error: No target memory available for section "UDL_isr_0".';
  expect(explainLinkError(ram, 'pic16f84a')).toMatch(/^The program needs more RAM than the PIC16F84A has \(68 bytes\)\..*\n\nerror: No target/s);
  const code = 'error: No target memory available for section "S__fslt____fslt".';
  expect(explainLinkError(code, 'pic16f877a')).toMatch(/^The program doesn't fit in the PIC16F877A's program memory \(8192 words\)/);
  expect(explainLinkError('error: something else', 'pic16f84a')).toBe('error: something else');
});
