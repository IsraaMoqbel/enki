import { describe, expect, test } from 'vitest';
import type { PartConfig } from '../../parts/types';
import { Circuit } from '../circuit';
import { seededRandom } from '../inputs';
import { PIC16F84A, PIC16F877A } from './chips';
import { PicBoard } from './picBoard';
import { ERASED } from './picHex';
import { INTCON, STATUS } from './picCpu';
import { assemble } from './testAssembler';
import { CONFIG, changes, intervals, pic, withInterrupts } from './testBoard';
import { TMR0 } from './timer0';

// Section numbers are from the PIC16F87XA datasheet (DS39582B). Timing tests run a 4 MHz crystal, so an instruction
// cycle is 1 µs, unless they say otherwise.

const PORTB = 0x06;
const RBIF = 0x01;
const TO = 0x10;
const PD = 0x08;

// Timer2 counts 250 × 16 instruction cycles (PR2 = 249, prescaler 1:16) five times (postscaler 1:5) between
// interrupts: 20 ms. Every 25th interrupt toggles RB0.
const BLINK = withInterrupts(
  `
    bsf status, rp0
    bcf trisb, 0
    movlw 249
    movwf pr2
    bsf pie1, tmr2ie
    bcf status, rp0
    movlw 25
    movwf 0x70
    movlw 0x26 ; postscaler 1:5, Timer2 on, prescaler 1:16
    movwf t2con
    bsf intcon, peie
    bsf intcon, gie`,
  `
    bcf pir1, tmr2if
    decfsz 0x70, f
    goto restore
    movlw 25
    movwf 0x70
    movlw 0x01
    xorwf portb, f`,
);

describe('an LED blinking from a timer interrupt', () => {
  test('RB0 toggles every 500 ms from Timer2', () => {
    // The first change is RB0 becoming an output.
    const toggles = changes(pic(BLINK), 'RB0', 2.1).slice(1);
    expect(toggles).toHaveLength(4);
    expect(toggles[0]).toBeCloseTo(0.5, 4);
    // To the instruction cycle (1 µs): an interrupt that comes during a 2-cycle GOTO starts a cycle later.
    for (const interval of intervals(toggles)) expect(interval).toBeCloseTo(0.5, 5);
  });

  test('an LED part on RB0 lights and goes out with it', () => {
    const board = pic(BLINK);
    const circuit = new Circuit(board, [{ id: 'led', kind: 'led', name: 'led1', pins: { pin: 'RB0' } }]);
    const led = () => circuit.readOutputs().get('led');
    board.run(0.25);
    expect(led()).toBe(0);
    board.run(0.5);
    expect(led()).toBe(1);
    board.run(0.5);
    expect(led()).toBe(0);
  });

  test('the crystal sets the speed: at 20 MHz the same program toggles every 100 ms', () => {
    const toggles = changes(pic(BLINK, { clockHz: 20_000_000 }), 'RB0', 0.45).slice(1);
    expect(toggles).toHaveLength(4);
    for (const interval of intervals(toggles)) expect(interval).toBeCloseTo(0.1, 6);
  });

  test('Timer0 with a 1:256 prescaler overflows every 256 × 256 instruction cycles', () => {
    const board = pic(
      withInterrupts(
        `
          bsf status, rp0
          bcf trisb, 0
          movlw 0x07 ; Timer0 counts instruction cycles, prescaler 1:256
          movwf option_reg
          bcf status, rp0
          bsf intcon, tmr0ie
          bsf intcon, gie`,
        `
          bcf intcon, tmr0if
          movlw 0x01
          xorwf portb, f`,
      ),
      { clockHz: 20_000_000 },
    );
    const toggles = changes(board, 'RB0', 0.1).slice(1);
    expect(toggles).toHaveLength(7);
    for (const interval of intervals(toggles)) expect(interval).toBeCloseTo((256 * 256 * 4) / 20_000_000, 6);
  });

  // Timer1 counts a 32.768 kHz watch crystal; setting TMR1H's top bit after each overflow leaves 32768 counts to the
  // next one.
  const CLOCK = withInterrupts(
    `
      bsf status, rp0
      bcf trisb, 0
      bsf pie1, tmr1ie
      bcf status, rp0
      movlw 0x0f ; Timer1 oscillator on, not synchronized, external clock, Timer1 on
      movwf t1con
      bsf intcon, peie
      bsf intcon, gie`,
    `
      bsf tmr1h, 7
      bcf pir1, tmr1if
      movlw 0x01
      xorwf portb, f`,
  );

  test.each([4_000_000, 20_000_000])('Timer1 on a watch crystal toggles RB0 every second, with a %i Hz crystal', (clockHz) => {
    const toggles = changes(pic(CLOCK, { clockHz }), 'RB0', 4.5).slice(1);
    expect(toggles).toHaveLength(3);
    expect(toggles[0]).toBeCloseTo(2, 3);
    for (const interval of intervals(toggles)) expect(interval).toBeCloseTo(1, 4);
  });

  test('Timer1 on the watch crystal keeps counting during SLEEP and wakes the chip', () => {
    const board = pic(`
        bsf status, rp0
        bsf pie1, tmr1ie
        bcf status, rp0
        bsf intcon, peie
        movlw 0x0f
        movwf t1con
        bsf tmr1h, 7
      loop:
        sleep
        incf 0x70, f
        bcf pir1, tmr1if
        bsf tmr1h, 7
        goto loop`);
    board.run(3.5);
    expect(board.cpu.read(0x70)).toBe(3);
  });
});

describe('pins', () => {
  test('are named by port: RA0–RA5, RB0–RB7, RC0–RC7, RD0–RD7, RE0–RE2', () => {
    const names = pic('goto $').pins.map((pin) => pin.name);
    expect(names).toHaveLength(33);
    expect(names.slice(0, 7)).toEqual(['RA0', 'RA1', 'RA2', 'RA3', 'RA4', 'RA5', 'RB0']);
    expect(names.slice(-3)).toEqual(['RE0', 'RE1', 'RE2']);
  });

  test('start as inputs; TRIS makes them outputs that drive their PORT latch bit', () => {
    const board = pic(`
        bsf status, rp0
        clrf trisd
        bcf status, rp0
        movlw 0xa5
        movwf portd
        goto $`);
    expect(board.level('RD0')).toBe('input');
    board.run(0.001);
    expect(['RD0', 'RD1', 'RD2', 'RD7'].map((pin) => board.level(pin))).toEqual(['high', 'low', 'high', 'high']);
    expect(board.level('RC0')).toBe('input');
  });

  // Reads PORTA and PORTB into 0x20 and 0x21 over and over.
  const COPY_PORTS = `
      movf porta, w
      movwf 0x20
      movf portb, w
      movwf 0x21
      goto loop`;

  test('inputs read what parts drive them to, else low', () => {
    const board = pic(`
        bsf status, rp0
        movlw 0x06
        movwf adcon1 ; PORTA digital
        bcf status, rp0
      loop:
        ${COPY_PORTS}`);
    board.drive('RB6', true);
    board.drive('RA1', true);
    board.run(0.001);
    expect(board.cpu.read(0x21)).toBe(0x40);
    expect(board.cpu.read(0x20)).toBe(0x02);
  });

  test('on a board that floats them, inputs with nothing holding them read at random; pull-ups and parts hold them', () => {
    const { words } = assemble(`
        bsf status, rp0
        movlw 0x06
        movwf adcon1 ; PORTA digital
        bcf option_reg, 7 ; PORTB's pull-ups on
        bcf status, rp0
      loop:
        ${COPY_PORTS}`);
    const board = new PicBoard({ chip: PIC16F877A, clockHz: 4_000_000 }, { words, config: CONFIG }, seededRandom(1));
    const parts: PartConfig[] = [
      { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'RA0' }, value: 1023 },
      { id: 'button', kind: 'button', name: 'button1', pins: { pin: 'RA1' }, variant: '5v' },
    ];
    const circuit = new Circuit(board, parts);
    /** PORTA and PORTB as the program reads them, every 10 ms for a second. */
    const reads = () =>
      Array.from({ length: 100 }, () => {
        board.run(0.01);
        return [board.cpu.read(0x20), board.cpu.read(0x21)];
      });

    let ports = reads();
    // The knob at 5 V reads high, and the released button's pull-down holds RA1 low; RA2–RA5 float.
    expect(new Set(ports.map(([porta]) => porta & 0x03))).toEqual(new Set([0x01]));
    expect(new Set(ports.map(([porta]) => porta >> 2)).size).toBeGreaterThan(4);
    expect(new Set(ports.map(([, portb]) => portb))).toEqual(new Set([0xff]));

    // Below 1.4 V, where RA0's TTL input switches, the knob reads low; the pressed button reads high.
    circuit.setInput('knob', 250);
    circuit.setInput('button', 1);
    ports = reads();
    expect(new Set(ports.map(([porta]) => porta & 0x03))).toEqual(new Set([0x02]));
  });

  test('PORTA’s analog pins read as 0 until ADCON1 makes them digital (section 4.1)', () => {
    const board = pic(`
      loop:
        ${COPY_PORTS}`);
    board.drive('RA1', true);
    board.drive('RA4', true);
    board.run(0.001);
    expect(board.cpu.read(0x20)).toBe(0x10);
  });

  test('BSF on PORTA clears the latch of analog pins, which read as 0', () => {
    const program = (adcon1: number) => `
        bsf status, rp0
        clrf trisa
        movlw ${adcon1}
        movwf adcon1
        bcf status, rp0
        movlw 0x0f
        movwf porta
        bsf porta, 5
        goto $`;
    const analog = pic(program(0x00));
    analog.run(0.001);
    expect(analog.level('RA0')).toBe('low');
    expect(analog.level('RA5')).toBe('high');
    const digital = pic(program(0x06));
    digital.run(0.001);
    expect(digital.level('RA0')).toBe('high');
  });

  test('RA4 is open drain: written high, it floats', () => {
    const board = pic(`
        bsf status, rp0
        bcf trisa, 4
        bcf status, rp0
        bcf porta, 4
        bsf porta, 4
        goto $`);
    board.cpu.step();
    board.cpu.step();
    board.cpu.step();
    board.cpu.step();
    expect(board.level('RA4')).toBe('low');
    board.cpu.step();
    expect(board.level('RA4')).toBe('input');
  });

  test('PORTB’s pull-ups make its inputs read high, and a pressed button reads low', () => {
    const board = pic(`
        bsf status, rp0
        bcf option_reg, rbpu
        movlw 0x0f
        movwf trisb
        bcf status, rp0
        clrf portb
      loop:
        ${COPY_PORTS}`);
    const circuit = new Circuit(board, [{ id: 'button', kind: 'button', name: 'button1', pins: { pin: 'RB2' } }]);
    board.run(0.001);
    // RB4–RB7 are outputs, driven low: their pull-ups are off.
    expect(board.cpu.read(0x21)).toBe(0x0f);
    circuit.setInput('button', 1);
    board.run(0.001);
    expect(board.cpu.read(0x21)).toBe(0x0b);
  });
});

describe('external interrupts', () => {
  // Pull-ups on, INT on a falling edge, Timer0 on T0CKI: OPTION_REG = 0011 1111.
  const BUTTON_SETUP = `
      bsf status, rp0
      bcf trisb, 1
      movlw 0x3f
      movwf option_reg
      bcf status, rp0`;

  test('a button on RB0/INT interrupts on each press, as INTEDG says', () => {
    const board = pic(
      withInterrupts(`${BUTTON_SETUP}\n bsf intcon, inte\n bsf intcon, gie`, `bcf intcon, intf\n movlw 0x02\n xorwf portb, f`),
    );
    const circuit = new Circuit(board, [{ id: 'button', kind: 'button', name: 'button1', pins: { pin: 'RB0' } }]);
    board.run(0.001);
    expect(board.isHigh('RB1')).toBe(false);
    circuit.setInput('button', 1);
    board.run(0.001);
    expect(board.isHigh('RB1')).toBe(true);
    circuit.setInput('button', 0);
    board.run(0.001);
    expect(board.isHigh('RB1')).toBe(true);
    circuit.setInput('button', 1);
    board.run(0.001);
    expect(board.isHigh('RB1')).toBe(false);
  });

  test('a change on RB4–RB7 interrupts on press and release', () => {
    const board = pic(
      withInterrupts(
        // Turning the pull-ups on changed RB4–RB7, so RBIF is set already.
        `${BUTTON_SETUP}\n movf portb, w\n bcf intcon, rbif\n bsf intcon, rbie\n bsf intcon, gie`,
        `movf portb, w\n bcf intcon, rbif\n incf 0x70, f`,
      ),
    );
    const circuit = new Circuit(board, [{ id: 'button', kind: 'button', name: 'button1', pins: { pin: 'RB5' } }]);
    board.run(0.001);
    circuit.setInput('button', 1);
    board.run(0.001);
    expect(board.cpu.read(0x70)).toBe(1);
    circuit.setInput('button', 0);
    board.run(0.001);
    expect(board.cpu.read(0x70)).toBe(2);
  });

  test('RBIF comes back after it is cleared until a read of PORTB ends the mismatch (section 4.2)', () => {
    const board = pic('loop: goto loop');
    board.drive('RB7', true);
    board.cpu.step();
    expect(board.cpu.read(INTCON) & RBIF).toBe(RBIF);
    board.cpu.write(INTCON, 0);
    board.cpu.step();
    expect(board.cpu.read(INTCON) & RBIF).toBe(RBIF);
    board.cpu.read(PORTB);
    board.cpu.write(INTCON, 0);
    board.cpu.step();
    expect(board.cpu.read(INTCON) & RBIF).toBe(0);
  });

  test('a button press on RB0/INT wakes the chip from SLEEP, with GIE clear', () => {
    const board = pic(`
        ${BUTTON_SETUP}
        bsf intcon, inte
      loop:
        sleep
        incf 0x70, f
        bcf intcon, intf
        goto loop`);
    const circuit = new Circuit(board, [{ id: 'button', kind: 'button', name: 'button1', pins: { pin: 'RB0' } }]);
    board.run(0.01);
    expect(board.cpu.sleeping).toBe(true);
    expect(board.cpu.read(0x70)).toBe(0);
    for (const pressed of [1, 0, 1, 0]) {
      circuit.setInput('button', pressed);
      board.run(0.01);
    }
    expect(board.cpu.read(0x70)).toBe(2);
  });

  test('Timer0 counts rising edges on T0CKI (RA4)', () => {
    const board = pic(`
        bsf status, rp0
        movlw 0xe8 ; T0CKI, rising edges, prescaler to the watchdog
        movwf option_reg
        bcf status, rp0
        clrf tmr0
        goto $`);
    board.run(0.001);
    for (let i = 0; i < 5; i++) {
      board.drive('RA4', true);
      board.run(0.001);
      board.drive('RA4', false);
      board.run(0.001);
    }
    expect(board.cpu.read(TMR0)).toBe(5);
  });
});

describe('the watchdog timer', () => {
  // With the config word erased (0x3FFF) the watchdog is on, and OPTION_REG gives it the 1:128 postscaler at power-on:
  // 18 ms × 128 = 2.304 s (section 14.13).
  test('resets a program that never runs CLRWDT, every 2.3 s with the postscaler as at power-on', () => {
    const board = pic('incf 0x70, f\n loop: goto loop', { config: ERASED });
    board.run(2.3);
    expect(board.cpu.read(0x70)).toBe(1);
    expect(board.cpu.read(STATUS) & TO).toBe(TO);
    board.run(2.4);
    expect(board.cpu.read(0x70)).toBe(3);
    expect(board.cpu.read(STATUS) & (TO | PD)).toBe(PD);
  });

  test('leaves a program that runs CLRWDT alone', () => {
    const board = pic('incf 0x70, f\n loop: clrwdt\n goto loop', { config: ERASED });
    board.run(5);
    expect(board.cpu.read(0x70)).toBe(1);
  });

  test('is off when the config word says so', () => {
    const board = pic('incf 0x70, f\n loop: goto loop');
    board.run(5);
    expect(board.cpu.read(0x70)).toBe(1);
  });

  test('a reset makes the pins inputs again, until the program sets them up again', () => {
    const board = pic('bsf status, rp0\n bcf trisb, 0\n bcf status, rp0\n bsf portb, 0\n loop: goto loop', { config: ERASED });
    const levels: string[] = [];
    board.watch('RB0', (level) => levels.push(level));
    const times = changes(board, 'RB0', 2.31);
    // The output latch keeps its 1 through the reset (Table 14-6), so RB0 is high as soon as it is an output again.
    expect(levels).toEqual(['low', 'high', 'input', 'high']);
    expect(times[2]).toBeCloseTo(2.304, 6);
  });

  test('wakes the chip from SLEEP every 18 ms without the postscaler, clearing TO and PD', () => {
    const board = pic(
      `
        bsf status, rp0
        movlw 0x08 ; the prescaler is the watchdog's, at 1:1
        movwf option_reg
        bcf status, rp0
      loop:
        sleep
        movf status, w
        movwf 0x71
        incf 0x70, f
        goto loop`,
      { config: ERASED },
    );
    board.run(1);
    expect(board.cpu.read(0x70)).toBe(55);
    expect(board.cpu.read(0x71) & (TO | PD)).toBe(0);
  });
});

describe('the PIC16F84A', () => {
  const pic84 = (source: string) => {
    const { words } = assemble(source, PIC16F84A.programWords);
    return new PicBoard({ chip: PIC16F84A, clockHz: 4_000_000 }, { words, config: 0x3ff1 });
  };

  test('its 68 bytes of RAM appear in both banks, and banks 2 and 3 reach banks 0 and 1', () => {
    const board = pic84('goto $');
    board.cpu.write(0x20, 0x5a);
    expect(board.cpu.read(0xa0)).toBe(0x5a);
    expect(board.cpu.read(0x120)).toBe(0x5a);
    expect(board.cpu.read(0x1a0)).toBe(0x5a);
    board.cpu.write(0x186, 0x0f);
    expect(board.cpu.read(0x86)).toBe(0x0f); // TRISB
    // Past the RAM (0x50–0x7F) nothing answers.
    board.cpu.write(0x50, 0x12);
    expect(board.cpu.read(0x50)).toBe(0);
  });

  test('Timer0 and PORTB blink an LED on RB0', () => {
    // W and STATUS are saved in the last two bytes of its RAM, as withInterrupts' 0x7C and 0x7D aren't there.
    const board = pic84(`
        org 0
        goto main
        org 4
        movwf 0x4f
        swapf status, w
        movwf 0x4e
        bcf intcon, tmr0if
        movlw 0x01
        xorwf portb, f
        swapf 0x4e, w
        movwf status
        swapf 0x4f, f
        swapf 0x4f, w
        retfie
      main:
        bsf status, rp0
        bcf trisb, 0
        movlw 0x07 ; Timer0 counts instruction cycles, prescaler 1:256
        movwf option_reg
        bcf status, rp0
        bsf intcon, tmr0ie
        bsf intcon, gie
      loop:
        goto loop`);
    // The first change is RB0 becoming an output; then it toggles every 256 × 256 µs.
    const toggles = changes(board, 'RB0', 0.4).slice(1);
    expect(toggles.length).toBe(6);
    for (const interval of intervals(toggles)) expect(interval).toBeCloseTo(0.065536, 5);
  });
});
