import { expect, test } from 'vitest';
import recording from '../../../../firmware/pic-comparison/mplab.json?raw';
import { COMPARISON_PROGRAMS } from './programs';
import { assembleProgram, differences, fingerprint, runOnEnki, type MplabRecording } from './snapshot';

// Each program ran on the simulator in MPLAB X (`npm run pic-comparison`); Enki must end each one the same way, except
// where the datasheet says MPLAB X is wrong.

const mplab = JSON.parse(recording) as MplabRecording;

test('at least 100 programs, each with its own name, are expected to end as they do in MPLAB X', () => {
  expect(new Set(COMPARISON_PROGRAMS.map((program) => program.name)).size).toBe(COMPARISON_PROGRAMS.length);
  expect(COMPARISON_PROGRAMS.filter((program) => !program.mplabDiffers).length).toBeGreaterThanOrEqual(100);
});

test.each(COMPARISON_PROGRAMS)('$name', (program) => {
  const enki = runOnEnki(program);
  const recorded = mplab.programs[program.name];
  expect(recorded, 'MPLAB X has not run this program: run npm run pic-comparison').toBeDefined();
  expect(recorded.fingerprint, 'the program changed after MPLAB X ran it: run npm run pic-comparison').toBe(
    fingerprint(assembleProgram(program).words),
  );
  const found = differences(recorded, enki);
  if (program.mplabDiffers) expect(found, 'MPLAB X now agrees: remove mplabDiffers').not.toEqual([]);
  else expect(found).toEqual([]);
});
