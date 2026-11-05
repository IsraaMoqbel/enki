import { beforeAll, expect, test } from 'vitest';
import type { Flowchart } from '../../flowchart/model';
import { generatePython } from '../../flowchart/pythonCodegen';
import { placeProgramError, validateChart } from '../../flowchart/validate';
import { BOARDS } from '../boards';
import { pythonProgramHex, type LittleFsModule } from './flash';
import { loadPicoForTests } from './testAssets';
import { programError } from './traceback';

// Roadmap week 45: flowcharts on the Pico, as MicroPython. The server tests' "flowcharts on the pico" run the same
// flowcharts as on the other boards; these are the Pico's own.

let littlefs: LittleFsModule;
beforeAll(async () => {
  littlefs = await loadPicoForTests();
});

/** The flowchart's MicroPython running on a Pico for `seconds`, and what it printed. */
function run(chart: Flowchart, seconds: number) {
  const problems = validateChart(chart, BOARDS.pico, []);
  expect([...problems.blocks.values(), ...problems.variables.values()]).toEqual([]);
  const generated = generatePython(chart, [], { pins: BOARDS.pico.pins });
  const board = BOARDS.pico.create(pythonProgramHex(littlefs, generated.code));
  let output = '';
  board.onSerialOutput((byte) => (output += String.fromCharCode(byte)));
  board.run(seconds);
  return { generated, output: output.replaceAll('\r', '') };
}

test('an error MicroPython stops at shows on its block', () => {
  const chart: Flowchart = {
    variables: [
      { name: 'count', type: 'whole', initial: '3' },
      { name: 'zero', type: 'whole', initial: '0' },
    ],
    setup: [],
    loop: [
      { id: 'show', type: 'print', text: 'count', newLine: true },
      { id: 'divide', type: 'setVariable', variable: 'count', value: 'count / zero' },
      { id: 'wait', type: 'delay', milliseconds: '10' },
    ],
  };
  const { generated, output } = run(chart, 0.3);
  const error = programError(output)!;
  expect(output).toMatch(/^3\nTraceback/);
  expect(placeProgramError(error, generated.lineOwners)?.blocks).toEqual(
    new Map([['divide', 'MicroPython says: ZeroDivisionError: divide by zero']]),
  );
});

test('an error in one of Enki’s functions shows on the block that called it', () => {
  const chart: Flowchart = {
    variables: [{ name: 'x', type: 'whole', initial: '0' }],
    setup: [{ id: 'scale', type: 'setVariable', variable: 'x', value: 'map(x, 5, 5, 0, 10)' }],
    loop: [],
  };
  const { generated, output } = run(chart, 0.3);
  const error = programError(output)!;
  // The innermost frame is in map_range, which no block wrote.
  expect(generated.lineOwners[error.line - 1]).toBeUndefined();
  expect(placeProgramError(error, generated.lineOwners)?.blocks).toEqual(
    new Map([['scale', 'MicroPython says: ZeroDivisionError: divide by zero']]),
  );
});

test('decimals print as the Uno prints them: two places, rounded', () => {
  // What the Uno prints for each, as the server tests check the PICs print it too.
  const values = ['0.0', '0.5', '3.14159', '-2.5', '123.456', '9999.994', '0.126', '-0.004', '42.0'];
  const shown = ['0.00', '0.50', '3.14', '-2.50', '123.46', '9999.99', '0.13', '-0.00', '42.00'];
  const chart: Flowchart = {
    variables: [],
    setup: values.map((value, index) => ({ id: `p${index}`, type: 'print', text: value, newLine: true })),
    loop: [{ id: 'wait', type: 'delay', milliseconds: '1000' }],
  };
  expect(run(chart, 0.3).output).toBe(shown.map((line) => `${line}\n`).join(''));
});
