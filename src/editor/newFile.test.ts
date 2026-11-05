import { expect, test } from 'vitest';
import { newFileText } from './newFile';

// Roadmap week 48.
test('a new file starts with what it needs to include, and its own header if there is one', () => {
  expect(newFileText('tunes.h', 'arduino', 'uno', [])).toBe('#pragma once\n\n#include <Arduino.h>\n\n');
  expect(newFileText('tunes.cpp', 'arduino', 'uno', ['tunes.h'])).toBe('#include <Arduino.h>\n#include "tunes.h"\n\n');
  expect(newFileText('tunes.cpp', 'arduino', 'uno', ['notes.h'])).toBe('#include <Arduino.h>\n\n');
  expect(newFileText('motor.h', 'c', 'pic18f4550', [])).toBe('#pragma once\n\n');
  expect(newFileText('motor.c', 'c', 'pic18f4550', ['motor.h'])).toBe(
    '#include <pic18f4550.h>  // the chip\'s registers\n#include "motor.h"\n\n',
  );
  expect(newFileText('tunes.py', 'python', 'pico', [])).toBe('');
});
