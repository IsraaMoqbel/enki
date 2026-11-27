import { describe, expect, test } from 'vitest';
import attinyCheckHex from '../../firmware/attiny85-check/attiny85-check.hex?raw';
import blinkHex from '../../firmware/blink/blink.hex?raw';
import leonardoCheckHex from '../../firmware/leonardo-check/leonardo-check.hex?raw';
import timer4CheckHex from '../../firmware/timer4-check/timer4-check.hex?raw';
import type { BoardId } from '../../shared/compileApi';
import type { Board, PinName } from './board';
import { BOARDS, samePin, serialPorts } from './boards';
import { pinToggleTimes } from './measure';

describe('ATtiny85', () => {
  test('timer 0 interrupts toggle PB0 every 78 × 1024 clocks at 8 MHz', () => {
    const toggles = pinToggleTimes(BOARDS.attiny85.create(attinyCheckHex), 'PB0', 0.1);
    expect(toggles.length).toBeGreaterThanOrEqual(9);
    for (let i = 1; i < toggles.length; i++) {
      expect(toggles[i] - toggles[i - 1]).toBeCloseTo((78 * 1024) / 8_000_000, 3);
    }
  });

  test('the ADC reads PB3 as ADC3', () => {
    const board = BOARDS.attiny85.create(attinyCheckHex);
    board.setVoltage('PB3', 4);
    board.run(0.01);
    expect(board.isHigh('PB1')).toBe(true);
    board.setVoltage('PB3', 1);
    board.run(0.01);
    expect(board.isHigh('PB1')).toBe(false);
  });

  test('the debugger registers are at the ATtiny85’s own addresses', () => {
    const board = BOARDS.attiny85.create(attinyCheckHex);
    const reported: number[] = [];
    board.onBlock((index) => {
      reported.push(index);
      return reported.length === 3;
    });
    expect(board.run(0.1)).toBe(true);
    expect(reported).toEqual([7, 7, 7]);
  });
});

/** How much of the next `seconds` `pin` is HIGH. */
function highFraction(board: Board, pin: PinName, seconds: number): number {
  let high = 0;
  let since = board.timeSeconds;
  let level = board.isHigh(pin);
  const stop = board.watch(pin, (now) => {
    if (level) high += board.timeSeconds - since;
    since = board.timeSeconds;
    level = now === 'high';
  });
  board.run(seconds);
  if (level) high += board.timeSeconds - since;
  stop();
  return high / seconds;
}

describe('Leonardo (ATmega32U4)', () => {
  test('it starts once its PLL locks, and timer 0’s overflow interrupt toggles pin 13 every 1024 × 256 clocks', () => {
    const board = BOARDS.leonardo.create(leonardoCheckHex);
    const toggles: number[] = [];
    board.watch('13', () => toggles.push(board.timeSeconds));
    board.run(0.1);
    expect(toggles.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < toggles.length; i++) {
      expect(toggles[i] - toggles[i - 1]).toBeCloseTo((1024 * 256) / 16_000_000, 5);
    }
  });

  test('timer 3 makes PWM on pin 5 (OC3A)', () => {
    const board = BOARDS.leonardo.create(leonardoCheckHex);
    board.run(0.01);
    expect(highFraction(board, '5', 0.05)).toBeCloseTo(64 / 255, 2);
  });

  test('the ADC reads pin 4 as ADC8 (A6), which MUX5 selects', () => {
    const board = BOARDS.leonardo.create(leonardoCheckHex);
    board.setVoltage('4', 4);
    board.run(0.01);
    expect(board.isHigh('8')).toBe(true);
    board.setVoltage('4', 1);
    board.run(0.01);
    expect(board.isHigh('8')).toBe(false);
  });

  test('INT6 on pin 7 sees a falling edge', () => {
    const board = BOARDS.leonardo.create(leonardoCheckHex);
    board.run(0.01);
    expect(board.isHigh('9')).toBe(false);
    board.drive('7', false);
    board.run(0.01);
    expect(board.isHigh('9')).toBe(true);
  });

  /** The chip times `pin` changes level at over the next `seconds`. */
  const changeTimes = (board: Board, pin: PinName, seconds: number) => {
    const times: number[] = [];
    const stop = board.watch(pin, () => times.push(board.timeSeconds));
    board.run(seconds);
    stop();
    return times;
  };

  test.each([
    ['phase and frequency correct', true, 64 / 255, 192 / 255, (2 * 255 * 64) / 16e6],
    ['fast', false, 65 / 256, 193 / 256, (256 * 64) / 16e6],
  ] as const)('timer 4 makes %s PWM on pins 13 and 6, with 6’s inverse on 12', (_, phaseCorrect, a, d, period) => {
    const board = BOARDS.leonardo.create(timer4CheckHex);
    if (!phaseCorrect) board.drive('7', false);
    board.run(0.01);
    // Over a whole number of periods.
    expect(highFraction(board, '13', 25 * period)).toBeCloseTo(a, 3);
    expect(highFraction(board, '6', 25 * period)).toBeCloseTo(d, 3);
    expect(highFraction(board, '12', 25 * period)).toBeCloseTo(1 - d, 3);
    // An overflow each period; a compare match on channel A each time the counter passes 64.
    const overflows = changeTimes(board, '8', 0.05);
    for (let i = 1; i < overflows.length; i++) expect(overflows[i] - overflows[i - 1]).toBeCloseTo(period, 6);
    const matches = changeTimes(board, '9', 0.05).length;
    expect(matches).toBeCloseTo(((phaseCorrect ? 2 : 1) * 0.05) / period, -0.5);
  });

  test('the debugger registers are at the ATmega32U4’s addresses', () => {
    const board = BOARDS.leonardo.create(leonardoCheckHex);
    const reported: number[] = [];
    board.onBlock((index) => {
      reported.push(index);
      return reported.length === 3;
    });
    expect(board.run(0.1)).toBe(true);
    expect(reported).toEqual([7, 7, 7]);
  });
});

test('samePin moves a pin to the PIC pin that stands in for its Arduino number, and back', () => {
  expect(samePin('2', BOARDS.uno.pins, BOARDS.pic16f877a.pins)).toBe('RB0');
  expect(samePin('5', BOARDS.uno.pins, BOARDS.pic16f877a.pins)).toBe('RC2');
  expect(samePin('A0', BOARDS.uno.pins, BOARDS.pic16f877a.pins)).toBe('RA0');
  expect(samePin('RB0', BOARDS.pic16f877a.pins, BOARDS.uno.pins)).toBe('2');
  expect(samePin('RB0', BOARDS.pic16f877a.pins, BOARDS.pic16f84a.pins)).toBe('RB0');
  expect(samePin('RD5', BOARDS.pic16f877a.pins, BOARDS.pic16f877a.pins)).toBe('RD5');
  expect(samePin('5', BOARDS.uno.pins, BOARDS.pic16f84a.pins)).toBeUndefined();
});

test('samePin keeps a pin’s Arduino number across boards', () => {
  expect(samePin('3', BOARDS.uno.pins, BOARDS.attiny85.pins)).toBe('PB3');
  expect(samePin('13', BOARDS.uno.pins, BOARDS.atmega328p.pins)).toBe('PB5');
  expect(samePin('A0', BOARDS.uno.pins, BOARDS.atmega328p.pins)).toBe('PC0');
  expect(samePin('PD2', BOARDS.atmega328p.pins, BOARDS.mega.pins)).toBe('2');
  expect(samePin('13', BOARDS.uno.pins, BOARDS.attiny85.pins)).toBeUndefined();
});

test('blink toggles pin 13 every 500 ms on the Uno', () => {
  const toggles = pinToggleTimes(BOARDS.uno.create(blinkHex), '13', 1.6);

  expect(toggles).toHaveLength(4);
  for (let i = 1; i < toggles.length; i++) {
    expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 2);
  }
});

describe('pin tables', () => {
  const names = (id: keyof typeof BOARDS, filter: 'digital' | 'analog' | 'pwm') =>
    BOARDS[id].pins.filter((pin) => pin[filter]).map((pin) => pin.name);

  test('Uno: pins 0–13 and A0–A5, PWM on 3, 5, 6, 9, 10, 11', () => {
    expect(names('uno', 'digital')).toHaveLength(20);
    expect(names('uno', 'analog')).toEqual(['A0', 'A1', 'A2', 'A3', 'A4', 'A5']);
    expect(names('uno', 'pwm')).toEqual(['3', '5', '6', '9', '10', '11']);
  });

  test('Nano: like the Uno, plus analog-only A6 and A7', () => {
    expect(names('nano', 'digital')).toEqual(names('uno', 'digital'));
    expect(names('nano', 'analog')).toEqual([...names('uno', 'analog'), 'A6', 'A7']);
  });

  test('Leonardo: the Uno’s pin names, with A6–A11 on pins 4, 6, 8, 9, 10 and 12, and PWM on 3, 5, 6, 9, 10, 11, 13', () => {
    expect(names('leonardo', 'digital')).toEqual(names('uno', 'digital'));
    expect(BOARDS.leonardo.pins.filter((pin) => pin.analog).map((pin) => `${pin.name} ${pin.analogCode}`)).toEqual(
      ['4 A6', '6 A7', '8 A8', '9 A9', '10 A10', '12 A11', 'A0 A0', 'A1 A1', 'A2 A2', 'A3 A3', 'A4 A4', 'A5 A5'],
    );
    expect(names('leonardo', 'pwm')).toEqual(['3', '5', '6', '9', '10', '11', '13']);
  });

  test('bare ATmega328P: the Uno’s pins, named by port, with the Uno’s numbers in code', () => {
    expect(BOARDS.atmega328p.pins.map((pin) => pin.code)).toEqual(BOARDS.uno.pins.map((pin) => pin.name));
    expect(names('atmega328p', 'pwm')).toEqual(['PD3', 'PD5', 'PD6', 'PB1', 'PB2', 'PB3']);
    expect(BOARDS.atmega328p.pins.find((pin) => pin.name === 'PC2')?.analogCode).toBe('A2');
  });

  test('PIC16F877A: RA0–RE2 named by port, AN0–AN7, PWM on CCP1 and CCP2, all on its DIP-40 package', () => {
    const { pins, chip } = BOARDS.pic16f877a;
    expect(names('pic16f877a', 'digital')).toHaveLength(33);
    expect(pins.filter((pin) => pin.analog).map((pin) => `${pin.name} ${pin.analogCode}`)).toEqual(
      ['RA0 AN0', 'RA1 AN1', 'RA2 AN2', 'RA3 AN3', 'RA5 AN4', 'RE0 AN5', 'RE1 AN6', 'RE2 AN7'],
    );
    expect(names('pic16f877a', 'pwm')).toEqual(['RC1', 'RC2']);
    const onPackage = chip!.pins.map((label) => label.split(' ')[0]);
    expect(onPackage).toHaveLength(40);
    for (const pin of pins) expect(onPackage.filter((name) => name === pin.name), pin.name).toHaveLength(1);
  });

  test('PIC16F84A: RA0–RA4 and RB0–RB7 on its DIP-18 package, with pull-ups on PORTB only', () => {
    const { pins, chip } = BOARDS.pic16f84a;
    expect(pins.map((pin) => pin.name).join(' ')).toBe('RA0 RA1 RA2 RA3 RA4 RB0 RB1 RB2 RB3 RB4 RB5 RB6 RB7');
    expect(pins.filter((pin) => pin.analog || pin.pwm)).toEqual([]);
    expect(pins.filter((pin) => pin.pullUp).map((pin) => pin.name)).toEqual(names('pic16f84a', 'digital').slice(5));
    const onPackage = chip!.pins.map((label) => label.split(' ')[0]);
    expect(onPackage).toHaveLength(18);
    for (const pin of pins) expect(onPackage.filter((name) => name === pin.name), pin.name).toHaveLength(1);
  });

  test('ATtiny85: PB0–PB4, ADC on PB2, PB3, PB4', () => {
    expect(names('attiny85', 'digital')).toEqual(['PB0', 'PB1', 'PB2', 'PB3', 'PB4']);
    expect(BOARDS.attiny85.pins.filter((pin) => pin.analog).map((pin) => pin.analogCode)).toEqual(['A1', 'A3', 'A2']);
    expect(names('attiny85', 'pwm')).toEqual(['PB0', 'PB1', 'PB4']);
  });

  test('Mega: pins 0–53 and A0–A15, PWM on 2–13 and 44–46', () => {
    expect(names('mega', 'digital')).toHaveLength(70);
    expect(names('mega', 'analog')).toHaveLength(16);
    expect(names('mega', 'pwm')).toEqual(['2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '44', '45', '46']);
  });
  // Roadmap week 50.
  test('serial ports: the Mega’s Serial1–3 on 18 and 19, 16 and 17, 14 and 15, the Leonardo’s Serial1 on 1 and 0, the ATtiny85’s on PB0 and PB1', () => {
    const ports = (id: BoardId) =>
      serialPorts(BOARDS[id]).map(({ number, name, pins }) => `${number} ${name} ${pins === 'usb' ? 'USB' : `${pins.tx}/${pins.rx}`}`);
    expect(ports('mega')).toEqual(['0 Serial 1/0', '1 Serial1 18/19', '2 Serial2 16/17', '3 Serial3 14/15']);
    expect(ports('leonardo')).toEqual(['0 Serial USB', '1 Serial1 1/0']);
    expect(ports('uno')).toEqual(['0 Serial 1/0']);
    expect(ports('pico')).toEqual(['0 Serial USB']);
    expect(ports('attiny85')).toEqual(['0 Serial PB0/PB1']);
    expect(ports('pic16f84a')).toEqual([]);
  });
});

describe('inputs on the Uno', () => {
  // Blink leaves every pin but 13 an input without its pull-up. The program would read them from PIND and PINC.
  const PIND = 0x29;
  const PINC = 0x26;
  /** What `bit` of the register at `address` reads, every 10 ms for `seconds`. */
  const samples = (board: Board, address: number, bit: number, seconds: number) =>
    Array.from({ length: Math.round(seconds * 100) }, () => {
      board.run(0.01);
      return (board.readMemory(address, 1)[0] >> bit) & 1;
    });
  const changes = (levels: number[]) => levels.filter((level, i) => i > 0 && level !== levels[i - 1]).length;

  test('a pin with nothing connected floats, reading HIGH and LOW at random', () => {
    const levels = samples(BOARDS.uno.create(blinkHex), PIND, 2, 2);
    // A new level at most every 50 ms.
    expect(changes(levels)).toBeGreaterThan(5);
    expect(changes(levels)).toBeLessThanOrEqual(40);
    // The same each time for the same random numbers.
    expect(samples(BOARDS.uno.create(blinkHex), PIND, 2, 2)).toEqual(levels);
  });

  test('a part holds a pin at its level, and a knob’s voltage switches the Schmitt trigger at 3.0 V up and 1.5 V down', () => {
    const board = BOARDS.uno.create(blinkHex);
    board.drive('2', false);
    expect(samples(board, PIND, 2, 0.5)).not.toContain(1);
    board.drive('2', true);
    expect(samples(board, PIND, 2, 0.5)).not.toContain(0);
    board.drive('2', null);
    expect(changes(samples(board, PIND, 2, 1))).toBeGreaterThan(0);

    // Roadmap weeks 68–69: VIH min 0.6 VCC going up, VIL max 0.3 VCC going down, and in between what it read last.
    for (const [volts, high] of [[2.9, 0], [3.0, 1], [2.0, 1], [1.6, 1], [1.5, 0], [2.9, 0]] as const) {
      board.setVoltage('A0', volts);
      expect(samples(board, PINC, 0, 0.1), `${volts} V`).not.toContain(high ? 0 : 1);
    }
  });
});
