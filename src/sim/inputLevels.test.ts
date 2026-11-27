import { portCConfig, portFConfig } from 'avr8js';
import { describe, expect, test } from 'vitest';
import blinkHex from '../../firmware/blink/blink.hex?raw';
import type { Board, PinName } from './board';
import { BOARDS } from './boards';
import { readsHigh } from './inputs';
import { pic } from './pic/testBoard';
import { pythonProgramHex } from './pico/flash';
import type { PicoBoard } from './pico/picoBoard';
import { loadPicoForTests } from './pico/testAssets';
import { PIC18F4550 } from './pic18/chips';
import { Pic18Board, pic18f4550Ports } from './pic18/pic18Board';
import { emptyProgram } from './pic18/pic18Hex';
import { assemble } from './pic18/testAssembler';

// Roadmap weeks 68–69: each chip's digital inputs switch at the edges of their datasheet's band (decision 62): a
// Schmitt trigger at VIH min going up and VIL max going down, a TTL input at one level.

/** 0 V to 5 V and back in 0.1 V steps. */
const UP = Array.from({ length: 51 }, (_, step) => step / 10);
const DOWN = [...UP].reverse();

/** Where a reading switches as `volts` go by: the first voltage it reads HIGH at going up, or LOW at going down. */
function switchesAt(volts: readonly number[], read: (volts: number) => boolean): number | undefined {
  const before = read(volts[0]);
  return volts.find((v) => read(v) !== before);
}

test('a Schmitt trigger keeps what it read last between its levels; a TTL input has one', () => {
  /** What an input with `buffer` reads at each of `volts` in turn, from LOW. */
  const reads = (volts: number[], buffer: { rising: number; falling: number }) => {
    let high = false;
    return volts.map((v) => (high = readsHigh(v, high, buffer)));
  };
  expect(reads([0.5, 2.5, 4, 2.5, 1.1, 1, 2.5], { rising: 4, falling: 1 })).toEqual([false, false, true, true, true, false, false]);
  expect(reads([1.3, 1.4, 1.3], { rising: 1.4, falling: 1.4 })).toEqual([false, true, false]);
});

describe('the PIC16F877A (section 17.2)', () => {
  /** RA0 (TTL) and RE0 (a Schmitt trigger in I/O mode), with ADCON1 making them digital. */
  function board() {
    const pic16 = pic(' bsf status, rp0\n movlw 0x06\n movwf adcon1\n bcf status, rp0\n goto $');
    pic16.run(0.0001);
    return (pin: PinName, address: number, bit: number) => (volts: number) => {
      pic16.setVoltage(pin, volts);
      pic16.run(0.00001);
      return ((pic16.cpu.read(address) >> bit) & 1) === 1;
    };
  }

  test('a knob turned up and down on RE0, a Schmitt trigger input, switches it at 4.0 V and at 1.0 V', () => {
    const re0 = board()('RE0', 0x09, 0);
    expect(switchesAt(UP, re0)).toBe(4);
    expect(switchesAt(DOWN, re0)).toBe(1);
  });

  test('RA0, a TTL input, switches at 1.4 V both ways, the middle of its 0.8–2.0 V band', () => {
    const ra0 = board()('RA0', 0x05, 0);
    expect(switchesAt(UP, ra0)).toBe(1.4);
    expect(switchesAt(DOWN, ra0)).toBe(1.3);
  });
});

describe('the PIC18F4550 (section 28.3)', () => {
  /** XT crystal; the watchdog, low-voltage programming and PORTB's analog inputs off; CCP2 on RC1. */
  const CONFIG = [0x00, 0x00, 0x1f, 0x1e, 0x00, 0x81, 0x81, 0x00, 0x0f, 0xc0, 0x0f, 0xe0, 0x0f, 0x40];

  function board(source: string) {
    const program = emptyProgram(PIC18F4550);
    program.bytes.set(assemble(` movlw 0x0f\n movwf adcon1\n${source}\n bra $`).bytes);
    program.config.set(CONFIG);
    const pic18 = new Pic18Board(4_000_000, program);
    pic18.run(0.0001);
    return (pin: PinName, address: number, bit: number) => (volts: number) => {
      pic18.setVoltage(pin, volts);
      pic18.run(0.00001);
      return ((pic18.cpu.read(address) >> bit) & 1) === 1;
    };
  }

  test('RA0 is TTL and RE0 a Schmitt trigger, as on the PIC16F877A', () => {
    const read = board('');
    expect([switchesAt(UP, read('RA0', 0xf80, 0)), switchesAt(DOWN, read('RA0', 0xf80, 0))]).toEqual([1.4, 1.3]);
    expect([switchesAt(UP, read('RE0', 0xf84, 0)), switchesAt(DOWN, read('RE0', 0xf84, 0))]).toEqual([4, 1]);
  });

  test('RB0–RB2 are TTL, and Schmitt triggers while they’re INT0–INT2; RC4 and RC5 are TTL, the rest of PORTC not', () => {
    const { schmitt } = pic18f4550Ports(Uint8Array.from(CONFIG));
    const data = new Uint8Array(0x1000);
    expect(['RB0', 'RB1', 'RB2', 'RC0', 'RC4', 'RC5', 'RC7'].map((pin) => schmitt(data, pin))).toEqual([
      false, false, false, true, false, false, true,
    ]);
    data[0xff2] = 0x10; // INTCON's INT0IE
    data[0xff0] = 0x18; // INTCON3's INT1IE and INT2IE
    expect(['RB0', 'RB1', 'RB2'].map((pin) => schmitt(data, pin))).toEqual([true, true, true]);
  });
});

describe('the AVRs, whose I/O pins all have a Schmitt trigger', () => {
  /** `pin` on `board`, read from PIN `address` at `bit`. */
  const reader = (board: Board, pin: PinName, address: number, bit: number) => (volts: number) => {
    board.setVoltage(pin, volts);
    board.run(0.0001);
    return ((board.readMemory(address, 1)[0] >> bit) & 1) === 1;
  };

  test('the Uno’s ATmega328P switches at 0.6 VCC up and 0.3 VCC down: 3.0 V and 1.5 V', () => {
    const a0 = reader(BOARDS.uno.create(blinkHex), 'A0', portCConfig.PIN, 0);
    expect([switchesAt(UP, a0), switchesAt(DOWN, a0)]).toEqual([3, 1.5]);
  });

  test('the Leonardo’s ATmega32U4 has LVTTL levels: 0.2 VCC + 0.9 V up and 0.2 VCC − 0.1 V down', () => {
    // A0 is PF7.
    const a0 = reader(BOARDS.leonardo.create(blinkHex), 'A0', portFConfig.PIN, 7);
    expect([switchesAt(UP, a0), switchesAt(DOWN, a0)]).toEqual([1.9, 0.9]);
  });
});

test('the Pico’s RP2040 switches at 2.0 V up and 0.8 V down of its 3.3 V, with its pads’ Schmitt trigger', async () => {
  const littlefs = await loadPicoForTests();
  const board = BOARDS.pico.create(pythonProgramHex(littlefs, 'from machine import Pin\nimport time\npin = Pin(26, Pin.IN)\nwhile True:\n    time.sleep_ms(1)\n'));
  board.run(0.2);
  const gp26 = (volts: number) => {
    board.setVoltage('GP26', volts);
    board.run(0.001);
    return (board as PicoBoard).mcu.gpio[26].inputValue;
  };
  // In Enki's volts, which scale the Pico's 3.3 V to 5 V: 3.03 V and 1.21 V.
  expect([switchesAt(UP, gp26), switchesAt(DOWN, gp26)]).toEqual([3.1, 1.2]);
});
