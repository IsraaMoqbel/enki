import { describe, expect, test } from 'vitest';
import { BOARDS } from '../sim/boards';
import { fitPartToBoard, newPart } from './partTypes';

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
