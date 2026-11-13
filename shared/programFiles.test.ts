import { expect, test } from 'vitest';
import { MAX_FILES, fileNameProblem, programFilesProblem } from './programFiles';

// Roadmap week 48.

test('each program takes files of its own language beside it', () => {
  expect(fileNameProblem('helpers.h', 'arduino')).toBeNull();
  expect(fileNameProblem('motor_2.cpp', 'arduino')).toBeNull();
  expect(fileNameProblem('helpers.c', 'arduino')).toBe('helpers.c needs to end in .h or .cpp.');
  expect(fileNameProblem('helpers.c', 'c')).toBeNull();
  expect(fileNameProblem('helpers.cpp', 'c')).toBe('helpers.cpp needs to end in .c or .h.');
  expect(fileNameProblem('_helpers.py', 'python')).toBeNull();
  expect(fileNameProblem('helpers', 'python')).toBe('helpers needs to end in .py.');
  expect(fileNameProblem('', 'python')).toBe('Give the file a name, such as helpers.py.');
});

test('a name is letters, digits and _ before its ending, so it can’t be a path', () => {
  for (const name of ['../helpers.h', 'sub/helpers.h', '2wheels.h', 'my helpers.h', 'my-helpers.h', '.h', 'a.b.h']) {
    expect(fileNameProblem(name, 'arduino'), name).toMatch(/^A file’s name is letters, digits and _/);
  }
  expect(fileNameProblem(`${'x'.repeat(39)}.h`, 'arduino')).toBe('A file’s name can be up to 40 characters long.');
});

test('the program’s own file, and Enki’s and MicroPython’s modules, keep their names', () => {
  expect(fileNameProblem('Sketch.c', 'c')).toBe('sketch.c is the program’s own file.');
  expect(fileNameProblem('main.py', 'python')).toBe('main.py is the program’s own file.');
  expect(fileNameProblem('lcd.py', 'python')).toBe('MicroPython or Enki has a module called lcd. Choose another name.');
  expect(fileNameProblem('_enki_debug.py', 'python')).toMatch(/^MicroPython or Enki has a module called _enki_debug\./);
  expect(fileNameProblem('machine.py', 'python')).toBe('MicroPython or Enki has a module called machine. Choose another name.');
  expect(fileNameProblem('class.py', 'python')).toBe('class is a Python word, so a module can’t be called that.');
  // A header of the user's own is found before a library's only where it's included with quotes.
  expect(fileNameProblem('lcd.h', 'arduino')).toBeNull();
});

test('two files can’t have names that differ only in capitals', () => {
  expect(fileNameProblem('Helpers.h', 'arduino', ['helpers.h'])).toBe('There’s already a file called Helpers.h.');
  expect(fileNameProblem('helpers.cpp', 'arduino', ['helpers.h'])).toBeNull();
  expect(programFilesProblem([{ name: 'a.py', text: '' }, { name: 'A.py', text: '' }], 'python')).toBe(
    'There’s already a file called A.py.',
  );
  const many = Array.from({ length: MAX_FILES + 1 }, (_, index) => ({ name: `f${index}.h`, text: '' }));
  expect(programFilesProblem(many.slice(0, MAX_FILES), 'c')).toBeNull();
  expect(programFilesProblem(many, 'c')).toBe(`A program can have up to ${MAX_FILES} files beside it.`);
});
