import { expect, test } from 'vitest';
import recording from '../../../../firmware/pic18-comparison/mplab.json?raw';
import type { MplabRecording } from '../../pic/comparison/snapshot';
import { COMPARISON_PROGRAMS } from './programs';
import { PIC18_COMPARISON } from './snapshot';

// Each program ran on the simulator in MPLAB X (`npm run pic-comparison -- pic18`); Enki must end each one the same
// way, except where the datasheet says MPLAB X is wrong.

const mplab = JSON.parse(recording) as MplabRecording;

test('at least 100 programs, each with its own name, are expected to end as they do in MPLAB X', () => {
  expect(new Set(COMPARISON_PROGRAMS.map((program) => program.name)).size).toBe(COMPARISON_PROGRAMS.length);
  expect(COMPARISON_PROGRAMS.filter((program) => !program.mplabDiffers).length).toBeGreaterThanOrEqual(100);
});

test.each(COMPARISON_PROGRAMS)('$name', (program) => {
  const enki = PIC18_COMPARISON.runOnEnki(program);
  const recorded = mplab.programs[program.name];
  expect(recorded, 'MPLAB X has not run this program: run npm run pic-comparison -- pic18').toBeDefined();
  expect(recorded.fingerprint, 'the program changed after MPLAB X ran it: run npm run pic-comparison -- pic18').toBe(
    PIC18_COMPARISON.build(program).fingerprint,
  );
  const found = PIC18_COMPARISON.differences(recorded, enki);
  if (program.mplabDiffers) expect(found, 'MPLAB X now agrees: remove mplabDiffers').not.toEqual([]);
  else expect(found).toEqual([]);
});
