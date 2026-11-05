import { beforeAll, expect, test } from 'vitest';
import type { ProgramFile } from '../../../shared/programFiles';
import { BOARDS } from '../boards';
import { pythonProgramHex, type LittleFsModule } from './flash';
import { loadPicoForTests } from './testAssets';
import { programError } from './traceback';

// Roadmap week 48: modules of the user's own beside main.py on the Pico.

let littlefs: LittleFsModule;
beforeAll(async () => {
  littlefs = await loadPicoForTests();
});

/** `main` running on a Pico with `files` beside it for `seconds`, and what it printed. */
function run(main: string, files: ProgramFile[], seconds = 0.3) {
  const board = BOARDS.pico.create(pythonProgramHex(littlefs, main, files));
  let output = '';
  board.onSerialOutput((byte) => (output += String.fromCharCode(byte)));
  board.run(seconds);
  return { board, output: output.replaceAll('\r', '') };
}

const TUNES: ProgramFile = {
  name: 'tunes.py',
  text: `from machine import Pin

NOTES = [262, 294, 330]

def light(pin):
    Pin(pin, Pin.OUT).value(1)
`,
};

test('main.py imports a module of the user’s own beside it', () => {
  const { board, output } = run('import tunes\nfrom tunes import NOTES\n\nprint(sum(NOTES))\ntunes.light(15)\n', [TUNES]);
  // Then MicroPython's prompt, as main.py has ended.
  expect(output).toMatch(/^886\nMicroPython v1\.29\.0/);
  expect(board.isHigh('GP15')).toBe(true);
});

test('an error in the user’s module shows at its line there', () => {
  const broken = { ...TUNES, text: TUNES.text.replace('value(1)', 'value(1 / 0)') };
  const { output } = run('import tunes\ntunes.light(15)\n', [broken]);
  expect(programError(output, ['tunes.py'])).toMatchObject({
    file: 'tunes.py',
    line: 6,
    lines: [2],
    message: 'ZeroDivisionError: divide by zero',
  });
});
