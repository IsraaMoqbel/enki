import { describe, expect, test } from 'vitest';
import { BOARDS } from '../sim/boards';
import { fitPartToBoard, fitsOnBoard, newPart } from './partTypes';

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
  expect(fitPartToBoard({ ...onI2c, variant: 'pins' }, uno, [], new Set(['0', '1', '2'])).pins).toEqual({
    rs: '3', e: '4', d4: '5', d5: '6', d6: '7', d7: '8',
  });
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
