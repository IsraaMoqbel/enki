import { describe, expect, test } from 'vitest';
import { BOARDS } from '../sim/boards';
import {
  PART_TYPES,
  aPart,
  analogPinsOf,
  digitalPinsOf,
  fitPartToBoard,
  fitsOnBoard,
  isWired,
  keepWireLooks,
  newPart,
  pinMisfit,
  settingAt,
  sliderPosition,
  unwiredPins,
  withoutBends,
} from './partTypes';
import type { PartConfig } from './types';

describe('newPart', () => {
  test('puts each of a part’s pins on a different free pin that fits', () => {
    const part = newPart('sevenSegment', BOARDS.uno.pins, new Set(['0', '1', '2']), new Set());
    expect(Object.values(part.pins)).toEqual(['3', '4', '5', '6', '7', '8', '9', '10']);
    expect(part.variant).toBe('cathode');
  });

  test('names a part with the first free number', () => {
    expect(newPart('led', BOARDS.uno.pins, new Set(), new Set()).name).toBe('led1');
    expect(newPart('potentiometer', BOARDS.uno.pins, new Set(), new Set(['knob1', 'knob2'])).name).toBe('knob3');
  });

  test('starts adjustable parts at their initial setting', () => {
    expect(newPart('ultrasonic', BOARDS.uno.pins, new Set(), new Set()).value).toBe(100);
    expect(newPart('potentiometer', BOARDS.uno.pins, new Set(['A0']), new Set()).pins).toEqual({ pin: 'A1' });
  });

  test('reuses a pin when every fitting pin is taken', () => {
    const analog = BOARDS.uno.pins.filter((pin) => pin.analog).map((pin) => pin.name);
    expect(newPart('potentiometer', BOARDS.uno.pins, new Set(analog), new Set()).pins).toEqual({ pin: 'A0' });
  });
});

test('a button wired to 5 V fits any digital pin; wired to GND, only a pin with a pull-up', () => {
  const pins = BOARDS.pic16f877a.pins;
  const button = newPart('button', pins, new Set(), new Set());
  expect(button).toMatchObject({ pins: { pin: 'RB0' }, variant: 'gnd' });
  const toFiveVolts = { ...button, variant: '5v', pins: { pin: 'RC0' } };
  expect(fitPartToBoard(toFiveVolts, pins)).toEqual(toFiveVolts);
  // Wired to GND again, it moves to a free PORTB pin.
  expect(fitPartToBoard({ ...toFiveVolts, variant: 'gnd' }, pins, [], new Set(['RB0'])).pins).toEqual({ pin: 'RB1' });
  // A part saved before buttons had variants is wired to GND.
  expect(fitPartToBoard({ ...toFiveVolts, variant: undefined }, pins).pins).toEqual({ pin: 'RB0' });
});

test('fitPartToBoard keeps pins the new board has and moves the rest', () => {
  const sensor = { id: 's', kind: 'ultrasonic' as const, name: 'sensor1', pins: { trig: '9', echo: '44' } };
  expect(fitPartToBoard(sensor, BOARDS.uno.pins).pins).toEqual({ trig: '9', echo: '0' });
  expect(fitPartToBoard(sensor, BOARDS.mega.pins)).toEqual(sensor);
});

test('on a PIC, new parts take the pins standing in for an Uno’s, in the Uno’s order', () => {
  const pins = BOARDS.pic16f877a.pins;
  // RC7 and RC6, standing in for 0 and 1, are the serial port's, as on the Uno.
  const serial = new Set(['RC7', 'RC6']);
  expect(newPart('led', pins, serial, new Set()).pins).toEqual({ pin: 'RB0' });
  // Uno pins 2 to 9; RA4, first in the chip's order, can't drive HIGH.
  const display = newPart('sevenSegment', pins, serial, new Set());
  expect(Object.values(display.pins)).toEqual(['RB0', 'RB1', 'RB2', 'RC2', 'RC1', 'RB3', 'RB4', 'RB5']);
  expect(newPart('potentiometer', pins, serial, new Set()).pins).toEqual({ pin: 'RA0' });
});

test('an LCD on I2C has no pins of its own; wired to pins, it has six, which go when it’s back on I2C', () => {
  const uno = BOARDS.uno.pins;
  const onI2c = newPart('lcd', uno, new Set(['0', '1']), new Set());
  expect(onI2c).toMatchObject({ pins: {}, variant: '0x27' });
  const wired = newPart('lcd', uno, new Set(['0', '1']), new Set(), 'pins');
  expect(wired.pins).toEqual({ rs: '2', e: '3', d4: '4', d5: '5', d6: '6', d7: '7' });
  // Changed to be wired to pins, its six pins aren't wired yet.
  expect(fitPartToBoard({ ...onI2c, variant: 'pins' }, uno, [], new Set(['0', '1', '2'])).pins).toEqual({});
  expect(fitPartToBoard({ ...wired, variant: '0x3F' }, uno).pins).toEqual({});
});

test('fitsOnBoard needs a different pin for each of the part’s pins', () => {
  const tiny = BOARDS.attiny85.pins;
  expect(fitsOnBoard('lcd', tiny)).toBe(true);
  expect(fitsOnBoard('lcd', tiny, 'pins')).toBe(false);
  expect(fitsOnBoard('sevenSegment', tiny)).toBe(false);
  expect(fitsOnBoard('ultrasonic', tiny)).toBe(true);
  expect(fitsOnBoard('lcd', BOARDS.pic16f84a.pins, 'pins')).toBe(true);
});

describe('unwired pins', () => {
  const sensor = { id: 's', kind: 'ultrasonic', name: 'sensor1', pins: { trig: '12' } } as const;

  test('a part works only once every one of its pins is wired', () => {
    expect(unwiredPins(sensor).map((pin) => pin.label)).toEqual(['ECHO']);
    expect(isWired(sensor)).toBe(false);
    expect(isWired({ ...sensor, pins: { trig: '12', echo: '11' } })).toBe(true);
    // An LCD on I2C has no pins of its own to wire.
    expect(isWired({ id: 'l', kind: 'lcd', name: 'lcd1', pins: {} })).toBe(true);
  });

  test('stay unwired on another board', () => {
    expect(fitPartToBoard(sensor, BOARDS.pic16f877a.pins, BOARDS.uno.pins).pins).toEqual({ trig: 'RD0' });
  });
});

test('a pin that doesn’t fit says why', () => {
  const pin = (board: keyof typeof BOARDS, name: string) => BOARDS[board].pins.find((p) => p.name === name)!;
  const misfit = (kind: 'led' | 'button' | 'potentiometer', board: keyof typeof BOARDS, name: string, variant?: string) =>
    pinMisfit(PART_TYPES[kind].pins[0], pin(board, name), variant);
  expect(misfit('potentiometer', 'uno', '7')).toBe('Pin 7 can’t measure a voltage: a knob needs an analog pin');
  expect(misfit('potentiometer', 'uno', 'A0')).toBeNull();
  expect(misfit('led', 'nano', 'A6')).toBe('Pin A6 is an analog input only, without HIGH and LOW');
  expect(misfit('button', 'pic16f877a', 'RD0')).toBe(
    'Pin RD0 has no pull-up. Wire the button to 5 V, in its settings, to use it',
  );
  expect(misfit('button', 'pic16f877a', 'RD0', '5v')).toBeNull();
  // An LED fits any digital pin, and says whether it can dim there.
  expect(PART_TYPES.led.pins[0].note!(pin('uno', '9'))).toBe('PWM: it can dim');
  expect(PART_TYPES.led.pins[0].note!(pin('uno', '13'))).toBe('No PWM: it’s on or off');
});

// Roadmap week 51.
test('a part’s name reads in a sentence, its capitals kept', () => {
  expect(Object.values(PART_TYPES).map((type) => aPart(type.name))).toEqual([
    'an LED',
    'a push button',
    'a potentiometer',
    'a buzzer',
    'a servo motor',
    'an ultrasonic sensor (HC-SR04)',
    'a seven-segment display',
    'an LCD 16×2',
    'an LED matrix (8×8, MAX7219)',
    'a light sensor (LDR)',
  ]);
});

// Roadmap week 77.
test('a light sensor takes a pin for DO and an analog pin for AO, which the PIC16F84A hasn’t got', () => {
  const light = newPart('lightSensor', BOARDS.uno.pins, new Set(['0', '1']), new Set());
  expect(light).toMatchObject({ name: 'light1', pins: { do: '2', ao: 'A0' }, value: 500 });
  expect(analogPinsOf(light)).toEqual(['A0']);
  expect(digitalPinsOf(light)).toEqual(['2']);
  expect(analogPinsOf({ id: 'k', kind: 'potentiometer', name: 'knob1', pins: { pin: 'A3' } })).toEqual(['A3']);
  expect(fitsOnBoard('lightSensor', BOARDS.pic16f877a.pins)).toBe(true);
  expect(fitsOnBoard('lightSensor', BOARDS.pic16f84a.pins)).toBe(false);
  expect(pinMisfit(PART_TYPES.lightSensor.pins[1], BOARDS.uno.pins.find((pin) => pin.name === '7')!)).toBe(
    'Pin 7 can’t measure a voltage: AO needs an analog pin',
  );
});

test('a slider moves a setting that spans powers of ten by the same share at each step, to two figures', () => {
  const lux = PART_TYPES.lightSensor.value!;
  expect([0, 1, 2, 3, 20, 54, 60, 74, 120].map((position) => settingAt(lux, position))).toEqual([
    0.1, 0.11, 0.13, 0.14, 1, 50, 100, 500, 100_000,
  ]);
  expect(sliderPosition(lux, lux.min)).toBe(0);
  expect(sliderPosition(lux, lux.max)).toBe(120);
  expect(sliderPosition(lux, 500)).toBe(74);
  // Every step moves it.
  const settings = Array.from({ length: 121 }, (_, position) => settingAt(lux, position));
  expect(new Set(settings).size).toBe(121);
  expect(settings.every((setting, position) => sliderPosition(lux, setting) === position)).toBe(true);
  // A knob's slider is its position.
  const knob = PART_TYPES.potentiometer.value!;
  expect(sliderPosition(knob, 512)).toBe(512);
  expect(settingAt(knob, 512)).toBe(512);
});

// Roadmap week 54.
test('a wire keeps its colour when its pin moves, and its bends only while it stays; unplugged, it keeps neither', () => {
  const before: PartConfig = {
    id: 'd',
    kind: 'sevenSegment',
    name: 'digit',
    pins: { a: '2', b: '3', c: '4' },
    wires: { a: { bends: [{ x: 1, y: 2 }], colour: 'red' }, b: { bends: [{ x: 3, y: 4 }] }, c: { colour: 'blue' } },
  };
  const after = keepWireLooks({ ...before, pins: { a: '5', b: '3' } }, before);
  expect(after.wires).toEqual({ a: { colour: 'red' }, b: { bends: [{ x: 3, y: 4 }] } });
  expect(withoutBends(before).wires).toEqual({ a: { colour: 'red' }, c: { colour: 'blue' } });
  expect(keepWireLooks({ ...before, pins: {} }, before)).not.toHaveProperty('wires');
});
