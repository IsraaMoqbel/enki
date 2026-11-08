import { expect, test } from 'vitest';
import recording from '../../../../firmware/pic16f84a-comparison/mplab.json?raw';
import { PIC16F84A_COMPARISON, PIC16F84A_PROGRAMS } from './pic16f84a';
import type { MplabRecording } from './snapshot';

// Each program ran on the simulator in MPLAB X (`npm run pic-comparison -- pic16f84a`); Enki must end each one the
// same way, except where the datasheet says MPLAB X is wrong.

const mplab = JSON.parse(recording) as MplabRecording;

test('each program has its own name', () => {
  expect(new Set(PIC16F84A_PROGRAMS.map((program) => program.name)).size).toBe(PIC16F84A_PROGRAMS.length);
});

test.each(PIC16F84A_PROGRAMS)('$name', (program) => {
  const enki = PIC16F84A_COMPARISON.runOnEnki(program);
  const recorded = mplab.programs[program.name];
  const rerun = 'npm run pic-comparison -- pic16f84a';
  expect(recorded, `MPLAB X has not run this program: run ${rerun}`).toBeDefined();
  expect(recorded.fingerprint, `the program changed after MPLAB X ran it: run ${rerun}`).toBe(
    PIC16F84A_COMPARISON.build(program).fingerprint,
  );
  const found = PIC16F84A_COMPARISON.differences(recorded, enki);
  if (program.mplabDiffers) expect(found, 'MPLAB X now agrees: remove mplabDiffers').not.toEqual([]);
  else expect(found).toEqual([]);
});
