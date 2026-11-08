import { describe, expect, test } from 'vitest';
import { PIC18F4550 } from '../pic18/chips';
import { Pic18Board } from '../pic18/pic18Board';
import { emptyProgram } from '../pic18/pic18Hex';
import { assemble as assemble18 } from '../pic18/testAssembler';
import { pic } from './testBoard';

// Roadmap week 53. How each mode wires the comparators, CVREF's steps and CMIF's timing are checked against MPLAB X
// in ./comparison.

const CMCON = 0x9c;
const PIR2 = 0x0d;
const CMIF = 0x40;

/**
 * Lights RB0 from C1OUT, over and over: with CVREF at 2.5 V (CVRCON 0xAC) and CMCON's mode 110, C1 compares RA0 with
 * CVREF, and C1INV makes its output 1 while RA0 is above it.
 */
const KNOB_AGAINST_REFERENCE = `
    bsf status, rp0
    bcf trisb, 0
    movlw 0xac
    movwf cvrcon
    movlw 0x16
    movwf cmcon
  loop:
    btfss cmcon, c1out
    goto off
    bcf status, rp0
    bsf portb, 0
    bsf status, rp0
    goto loop
  off:
    bcf status, rp0
    bcf portb, 0
    bsf status, rp0
    goto loop`;

describe('the comparators', () => {
  test('a knob’s voltage compared with CVREF turns an LED on and off', () => {
    const board = pic(KNOB_AGAINST_REFERENCE);
    const lit = (volts: number) => {
      board.setVoltage('RA0', volts);
      board.run(0.001);
      return board.isHigh('RB0');
    };
    expect([0.5, 2.4, 2.6, 4.5, 1].map(lit)).toEqual([false, false, true, true, false]);
  });

  test('the pins a mode makes analog read as 0 from PORTA, and the outputs drive RA4 and RA5', () => {
    const board = pic(`
        bsf status, rp0
        movlw 0x06 ; ADCON1: every pin digital
        movwf adcon1
        movlw 0x0f ; RA4 and RA5 outputs
        movwf trisa
        movlw 0x05 ; two comparators with a common reference on RA3, with their outputs
        movwf cmcon
        bcf status, rp0
        movf porta, w
        movwf 0x20
        goto $`);
    for (const pin of ['RA0', 'RA1', 'RA2', 'RA3']) board.setVoltage(pin, 5);
    board.setVoltage('RA0', 1);
    board.run(0.0001);
    // RA0, RA1 and RA3 are analog; RA2 is digital, and high.
    expect(board.cpu.read(0x20) & 0x0f).toBe(0x04);
    // C1: RA3 (5 V) over RA0 (1 V); C2: RA3 at least RA1 (5 V). RA4 is open drain, so its 1 lets it float.
    expect([board.level('RA4'), board.level('RA5')]).toEqual(['input', 'high']);
    board.setVoltage('RA0', 5.5);
    board.run(0.0001);
    expect(board.level('RA4')).toBe('low');
  });

  test('a mismatch sets CMIF again after it’s cleared, until CMCON is read', () => {
    const board = pic(`
        bsf status, rp0
        movlw 0x02 ; two independent comparators
        movwf cmcon
        bcf status, rp0
        goto $`);
    board.setVoltage('RA3', 4);
    board.run(0.0001);
    board.cpu.write(PIR2, 0);
    board.setVoltage('RA0', 4.5);
    board.run(0.0001);
    expect(board.cpu.read(PIR2) & CMIF).toBe(CMIF);
    board.cpu.write(PIR2, 0);
    board.run(0.0001);
    expect(board.cpu.read(PIR2) & CMIF).toBe(CMIF);
    board.cpu.read(CMCON);
    board.cpu.write(PIR2, 0);
    board.run(0.0001);
    expect(board.cpu.read(PIR2) & CMIF).toBe(0);
  });

  test('a reset turns the comparators and CVREF off, and RA2 goes back to what’s connected to it', () => {
    const board = pic(`
        bsf status, rp0
        movlw 0xcf ; CVREF on RA2, at 3.6 V
        movwf cvrcon
        movlw 0x02
        movwf cmcon
        goto $`);
    board.run(0.0001);
    expect(board.cpu.read(CMCON)).toBe(0xc2);
    board.cpu.watchdogTimeout();
    expect(board.cpu.read(CMCON)).toBe(0x07);
    expect(board.cpu.read(0x9d)).toBe(0);
  });

  test('on the PIC18F4550, CVRSS takes CVREF’s ladder from VREF+ and VREF- (RA3 and RA2)', () => {
    const program = emptyProgram(PIC18F4550);
    const source = [' movlw 0x06', ' movwf cmcon', ' movlw 0xbf', ' movwf cvrcon', ' bra $'];
    program.bytes.set(assemble18(source.join('\n')).bytes);
    const board = new Pic18Board(4_000_000, program);
    // CVRSRC = 4 V − 2 V, so CVREF = 15/24 × 2 V = 1.25 V.
    board.setVoltage('RA3', 4);
    board.setVoltage('RA2', 2);
    const c1 = (volts: number) => {
      board.setVoltage('RA0', volts);
      board.run(0.0001);
      return (board.cpu.peek(0xfb4) & 0x40) !== 0;
    };
    expect([c1(1.2), c1(1.3)]).toEqual([true, false]);
  });
});
