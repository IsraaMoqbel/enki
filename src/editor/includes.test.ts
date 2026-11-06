import { Text } from '@codemirror/state';
import { expect, test } from 'vitest';
import { includeSpot } from './CodeEditor';
import { includes } from './LibraryList';

// Roadmap week 49: where Include puts a library's #include, and whether a file has it already.

/** The text of `lines` with `added` where includeSpot puts it. */
function withInclude(lines: string[], added = '#include <Servo.h>\n') {
  const doc = Text.of(lines);
  const at = includeSpot(doc);
  return (doc.sliceString(0, at) + added + doc.sliceString(at)).split('\n');
}

test('after the last #include at the top', () => {
  expect(withInclude(['#include <Wire.h>', '#include "tunes.h"', '', 'void setup() {}'])).toEqual([
    '#include <Wire.h>',
    '#include "tunes.h"',
    '#include <Servo.h>',
    '',
    'void setup() {}',
  ]);
  // Not after one further down.
  expect(withInclude(['int x;', '#include <Wire.h>'])).toEqual(['#include <Servo.h>', 'int x;', '#include <Wire.h>']);
});

test('after the comments that describe a sketch, if it includes nothing', () => {
  expect(withInclude(['// Blinks an LED.', '/* on pin 13', '   every second */', '', 'void setup() {}'])).toEqual([
    '// Blinks an LED.',
    '/* on pin 13',
    '   every second */',
    '#include <Servo.h>',
    '',
    'void setup() {}',
  ]);
  expect(withInclude([''])).toEqual(['#include <Servo.h>', '']);
  // A header's #pragma once stays first.
  expect(withInclude(['#pragma once', '', 'void play();'])).toEqual(['#pragma once', '#include <Servo.h>', '', 'void play();']);
});

test('a library counts as included with <> or "", and spaces', () => {
  expect(includes('#include <Servo.h>\n', 'Servo.h')).toBe(true);
  expect(includes('  # include "Servo.h"\n', 'Servo.h')).toBe(true);
  expect(includes('// #include <Servo.h>\n', 'Servo.h')).toBe(false);
  expect(includes('#include <ServoXh>\n', 'Servo.h')).toBe(false);
});
