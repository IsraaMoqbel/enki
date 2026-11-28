import { describe, expect, test } from 'vitest';
import { COMPILED_BOARD_IDS } from '../../shared/compileApi';
import { BOARDS } from '../sim/boards';
import { softwareRxPins } from './softwareRx';

// Roadmap week 74: SoftwareSerial receives only on pins with a pin change interrupt, which on the Mega and the
// Leonardo not all have.

const sketch = (port: string) => `#include <SoftwareSerial.h>\n${port}\nvoid setup() { link.begin(9600); }\nvoid loop() {}\n`;
const warned = (port: string, board = BOARDS.mega) => softwareRxPins(sketch(port), [], board);

describe('a SoftwareSerial port whose RX can’t receive', () => {
  test('on the Mega, pin 2 is warned at the port, with the pins that can', () => {
    expect(warned('SoftwareSerial link(2, 3);')).toEqual([
      {
        line: 2,
        column: 1,
        severity: 'warning',
        message:
          'On the Arduino Mega 2560, SoftwareSerial can’t receive on pin 2, which has no pin change interrupt, so link ' +
          'reads nothing. Move its RX to pin 10–13, 50–53 or A8–A15.',
      },
    ]);
  });

  test('on the Mega, 14 and 15 are warned too: Arduino’s page lists them, but the core gives them no interrupt', () => {
    expect(warned('SoftwareSerial link(14, 15);')).toHaveLength(1);
    expect(warned('SoftwareSerial link(15, 14);')).toHaveLength(1);
  });

  test('pins that can receive aren’t warned, as numbers, analog names or names for them', () => {
    for (const port of ['SoftwareSerial link(10, 11);', 'SoftwareSerial link(52, 3);', 'SoftwareSerial link(A8, A9);']) {
      expect(warned(port), port).toEqual([]);
    }
    expect(warned('#define GPS_RX 51\nSoftwareSerial link(GPS_RX, 4);')).toEqual([]);
    expect(warned('#define GPS_RX 5\nSoftwareSerial link(GPS_RX, 4);').map(({ line }) => line)).toEqual([3]);
  });

  test('on the Leonardo, only 8 to 11 of its drawn pins can', () => {
    const [warning] = warned('SoftwareSerial link(2, 3);', BOARDS.leonardo);
    expect(warning.message).toBe(
      'On the Arduino Leonardo, SoftwareSerial can’t receive on pin 2, which has no pin change interrupt, so link reads ' +
        'nothing. Move its RX to pin 8–11.',
    );
    expect(warned('SoftwareSerial link(9, 3);', BOARDS.leonardo)).toEqual([]);
  });

  test('a port in a file of the user’s own is warned there, and one in a comment isn’t', () => {
    const files = [{ name: 'gps.h', text: '#pragma once\nSoftwareSerial gps(4, 5);\n' }];
    const warnings = softwareRxPins('#include "gps.h"\n// SoftwareSerial old(2, 3);\n', files, BOARDS.mega);
    expect(warnings.map(({ file, line, column }) => ({ file, line, column }))).toEqual([{ file: 'gps.h', line: 2, column: 1 }]);
  });

  test('boards whose every pin has a pin change interrupt are never warned', () => {
    for (const id of COMPILED_BOARD_IDS.filter((id) => !BOARDS[id].softwareRx)) {
      expect(warned('SoftwareSerial link(2, 3);', BOARDS[id]), id).toEqual([]);
    }
  });
});
