import { describe, expect, test } from 'vitest';
import { BOARDS } from '../sim/boards';
import { fitPartToBoard, newPart } from './partTypes';

describe('newPart', () => {
  test('puts each of a part’s pins on a different free pin that fits', () => {
    const part = newPart('sevenSegment', BOARDS.uno.pins, new Set(['0', '1', '2']));
    expect(Object.values(part.pins)).toEqual(['3', '4', '5', '6', '7', '8', '9', '10']);
    expect(part.variant).toBe('cathode');
  });

  test('starts adjustable parts at their initial setting', () => {
    expect(newPart('ultrasonic', BOARDS.uno.pins, new Set()).value).toBe(100);
    expect(newPart('potentiometer', BOARDS.uno.pins, new Set(['A0'])).pins).toEqual({ pin: 'A1' });
  });

  test('reuses a pin when every fitting pin is taken', () => {
    const analog = BOARDS.uno.pins.filter((pin) => pin.analog).map((pin) => pin.name);
    expect(newPart('potentiometer', BOARDS.uno.pins, new Set(analog)).pins).toEqual({ pin: 'A0' });
  });
});

test('fitPartToBoard keeps pins the new board has and moves the rest', () => {
  const sensor = { id: 's', kind: 'ultrasonic' as const, pins: { trig: '9', echo: '44' } };
  expect(fitPartToBoard(sensor, BOARDS.uno.pins).pins).toEqual({ trig: '9', echo: '0' });
  expect(fitPartToBoard(sensor, BOARDS.mega.pins)).toEqual(sensor);
});
