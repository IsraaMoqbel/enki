import { describe, expect, test } from 'vitest';
import eepromCheckHex from '../../../firmware/eeprom-check/eeprom-check.hex?raw';
import type { PinName } from '../board';
import { BOARDS } from '../boards';
import { erasedEeprom } from '../eeprom';

// Roadmap week 57: the AVRs' data EEPROM, as the ATmega328P's datasheet describes it, checked on the Uno with
// firmware/eeprom-check, whose comments say what it does and what each pin shows.

/** Runs the check on an Uno with `eeprom` until it's done, and how long each of pins 8–11 was last high. */
function check(eeprom = erasedEeprom(1024)) {
  const board = BOARDS.uno.create(eepromCheckHex, undefined, eeprom);
  const highFor = new Map<PinName, number>();
  for (const pin of ['8', '9', '10', '11']) {
    let since = 0;
    board.watch(pin, (level) => {
      if (level === 'high') since = board.timeSeconds;
      else if (level === 'low') highFor.set(pin, board.timeSeconds - since);
    });
  }
  for (let ran = 0; ran < 0.1 && !board.isHigh('13'); ran += 0.001) board.run(0.001);
  expect(board.isHigh('13'), 'the check ends').toBe(true);
  return { eeprom, highFor };
}

describe('the AVRs’ data EEPROM', () => {
  test('a write takes 3.4 ms to erase and write, and 1.8 ms to erase or write only, at any clock', () => {
    const { highFor } = check();
    expect(highFor.get('8')).toBeCloseTo(3.4e-3, 5);
    expect(highFor.get('9')).toBeCloseTo(1.8e-3, 5);
    expect(highFor.get('10')).toBeCloseTo(1.8e-3, 5);
  });

  test('an erase and write leaves the byte written, an erase only 0xFF, and a write only clears bits but sets none', () => {
    const { eeprom } = check();
    expect([...eeprom.subarray(1, 4)]).toEqual([0x5a, 0x30, 0xff]);
  });

  test('EEPE starts a write only in the 4 cycles after an earlier write set EEMPE', () => {
    expect(check().eeprom[4]).toBe(0x11);
  });

  test('EEAR has only the bits that address the EEPROM', () => {
    expect(check().eeprom[5]).toBe(0x77);
  });

  test('EE READY interrupts while no write is under way, so it can write a byte each time', () => {
    const { eeprom, highFor } = check();
    expect([...eeprom.subarray(6, 9)]).toEqual([0xa0, 0xa1, 0xa2]);
    expect(highFor.get('11')).toBeCloseTo(3 * 3.4e-3, 4);
  });

  test('while a write is under way, EEAR can’t change and EERE doesn’t read', () => {
    expect([...check().eeprom.subarray(10, 12)]).toEqual([0x99, 9]);
  });

  test('what the program writes is there when it runs again, and nothing else is written', () => {
    const eeprom = erasedEeprom(1024);
    // An erased byte is 0xFF, so the first count is 0.
    const counts = [0, 1, 2].map(() => check(eeprom).eeprom[0]);
    expect(counts).toEqual([0, 1, 2]);
    expect(eeprom.subarray(12).every((byte) => byte === 0xff)).toBe(true);
  });

  test('each AVR board has its chip’s EEPROM, and takes one only of that size', () => {
    const sizes = (['uno', 'nano', 'mega', 'leonardo', 'atmega328p', 'atmega328p8', 'attiny85'] as const).map(
      (id) => BOARDS[id].eepromBytes,
    );
    expect(sizes).toEqual([1024, 1024, 4096, 1024, 1024, 1024, 512]);
    expect(() => BOARDS.uno.create(eepromCheckHex, undefined, erasedEeprom(512))).toThrow(RangeError);
  });
});
