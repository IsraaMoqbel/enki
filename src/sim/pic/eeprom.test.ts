import { describe, expect, test } from 'vitest';
import { BOARDS } from '../boards';
import { PIC18F4550 } from '../pic18/chips';
import { Pic18Board } from '../pic18/pic18Board';
import { emptyProgram } from '../pic18/pic18Hex';
import { assemble as assemble18 } from '../pic18/testAssembler';
import { PIC16F84A, PIC16F877A } from './chips';
import { erasedEeprom } from '../eeprom';
import { PicBoard } from './picBoard';
import { writePicHex } from './picHex';
import { assemble } from './testAssembler';
import { CONFIG } from './testBoard';

// Roadmap week 52. How writes start and end, cycle by cycle, is checked against MPLAB X in ./comparison.

const EECON1 = 0x18c;
const WRERR = 0x08;

/** A PIC16 running `source` on a 4 MHz crystal, so an instruction cycle is 1 µs. */
function pic16(chip: typeof PIC16F877A, source: string, config = CONFIG) {
  return new PicBoard({ chip, clockHz: 4_000_000 }, { words: assemble(source, chip.programWords).words, config });
}

/** HS oscillator, with the watchdog timer and the power-up timer off (Register 6-1 of DS35007). */
const CONFIG_84A = 0x3ffa;

/** Sets EEADR and EEDATA, then EECON2's unlock sequence and WR, as Example 3-2 does, in bank 3. */
const WRITE_877A = (address: number, value: number) => `
    bsf status, rp1
    movlw ${address}
    movwf eeadr
    movlw ${value}
    movwf eedata
    bsf status, rp0
    bsf eecon1, wren
    movlw 0x55
    movwf eecon2
    movlw 0xaa
    movwf eecon2
    bsf eecon1, wr`;

/**
 * Adds 1 to the EEPROM's byte at 0 (taking an erased byte as 0) and shows the count on PORTB, as a program that counts
 * its runs does. For the PIC16F877A.
 */
const COUNT_RUNS = `
    bsf status, rp0
    clrf trisb
    bsf status, rp1
    bsf eecon1, rd
    bcf status, rp0
    incf eedata, w
    btfsc status, z
    movlw 1
    movwf eedata
    bcf status, rp1
    movwf portb
    bsf status, rp1
    bsf status, rp0
    bsf eecon1, wren
    movlw 0x55
    movwf eecon2
    movlw 0xaa
    movwf eecon2
    bsf eecon1, wr
    goto $`;

describe('the data EEPROM', () => {
  test('keeps what a program wrote for the next board it’s given to, as a chip keeps it without power', () => {
    const hex = writePicHex(assemble(COUNT_RUNS).words, CONFIG);
    const eeprom = erasedEeprom(BOARDS.pic16f877a.eepromBytes!);
    const count = (eeprom?: Uint8Array) => {
      const board = BOARDS.pic16f877a.create(hex, undefined, eeprom);
      board.run(0.01);
      return ['RB0', 'RB1', 'RB2'].reduce((total, pin, bit) => total + (board.isHigh(pin) ? 1 << bit : 0), 0);
    };
    expect([1, 2, 3].map(() => count(eeprom))).toEqual([1, 2, 3]);
    expect(eeprom[0]).toBe(3);
    // A board not given it starts erased.
    expect(count()).toBe(1);
  });

  test('a write ends 8 ms after WR is set on the PIC16F877A, and 4 ms on the PIC16F84A and PIC18F4550', () => {
    const board877 = pic16(PIC16F877A, `${WRITE_877A(5, 0x42)}\n goto $`);
    board877.run(0.007_99);
    expect(board877.eeprom.memory[5]).toBe(0xff);
    board877.run(0.000_05);
    expect(board877.eeprom.memory[5]).toBe(0x42);

    const source84 = `
        movlw 5
        movwf 0x09
        movlw 0x42
        movwf 0x08
        bsf status, rp0
        bsf 0x88, 2
        movlw 0x55
        movwf 0x89
        movlw 0xaa
        movwf 0x89
        bsf 0x88, 1
        goto $`;
    const board84 = pic16(PIC16F84A, source84, CONFIG_84A);
    board84.run(0.003_99);
    expect(board84.eeprom.memory[5]).toBe(0xff);
    board84.run(0.000_05);
    expect(board84.eeprom.memory[5]).toBe(0x42);
    // EEIF is in EECON1.
    expect(board84.cpu.read(0x88) & 0x10).toBe(0x10);

    const program = emptyProgram(PIC18F4550);
    const source18 = [
      ...[' movlw 5', ' movwf eeadr', ' movlw 0x42', ' movwf eedata', ' bsf eecon1, wren'],
      ...[' movlw 0x55', ' movwf eecon2', ' movlw 0xaa', ' movwf eecon2', ' bsf eecon1, wr', ' bra $'],
    ];
    program.bytes.set(assemble18(source18.join('\n')).bytes);
    const board18 = new Pic18Board(4_000_000, program);
    board18.run(0.003_99);
    expect(board18.eeprom.memory[5]).toBe(0xff);
    board18.run(0.000_05);
    expect(board18.eeprom.memory[5]).toBe(0x42);
  });

  test('the PIC16F84A’s EEIE interrupts when a write ends, without PEIE, which it hasn’t got', () => {
    const source = `
        goto main
        org 4
        incf 0x20, f
        bcf status, rp0
        goto $
      main:
        movlw 0xc0 ; GIE and EEIE
        movwf intcon
        movlw 1
        movwf 0x09
        bsf status, rp0
        bsf 0x88, 2
        movlw 0x55
        movwf 0x89
        movlw 0xaa
        movwf 0x89
        bsf 0x88, 1
        goto $`;
    const board = pic16(PIC16F84A, source, CONFIG_84A);
    board.run(0.003_9);
    expect(board.cpu.read(0x20)).toBe(0);
    board.run(0.000_2);
    expect(board.cpu.read(0x20)).toBe(1);
  });

  test('a reset during a write stops it and sets WRERR, leaving the byte as it was', () => {
    const board = pic16(PIC16F877A, `${WRITE_877A(7, 0x11)}\n goto $`);
    board.run(0.001);
    board.cpu.watchdogTimeout();
    // The write would have ended 8 ms after it started; the program starts another as it runs again.
    board.run(0.0075);
    expect(board.eeprom.memory[7]).toBe(0xff);
    expect(board.cpu.read(EECON1) & WRERR).toBe(WRERR);
    board.run(0.002);
    expect(board.eeprom.memory[7]).toBe(0x11);
  });

  test('with EEPGD set, RD and WR stay set: program memory isn’t read or written', () => {
    const source = `
        bsf status, rp0
        bsf status, rp1
        bsf eecon1, eepgd
        bsf eecon1, rd
        bsf eecon1, wren
        movlw 0x55
        movwf eecon2
        movlw 0xaa
        movwf eecon2
        bsf eecon1, wr
        goto $`;
    const board = pic16(PIC16F877A, source);
    board.run(0.02);
    expect(board.cpu.read(EECON1)).toBe(0x87);
    expect([...board.eeprom.memory].every((byte) => byte === 0xff)).toBe(true);
  });
});
