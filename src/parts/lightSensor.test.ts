import { expect, test } from 'vitest';
import type { Board, PinName } from '../sim/board';
import { aoVolts, isDark, lightLevel, lightSensor } from './lightSensor';

test('AO’s voltage falls as the light rises, as Wokwi’s table has it', () => {
  // docs.wokwi.com/parts/wokwi-photoresistor-sensor: lux, and AO's voltage with VCC at 5 V.
  const table = [[0.1, 4.96], [1, 4.81], [10, 4.17], [50, 3.09], [100, 2.5], [400, 1.37], [1000, 0.83], [10_000, 0.19], [100_000, 0.04]];
  for (const [lux, volts] of table) expect(aoVolts(lux), `${lux} lux`).toBeCloseTo(volts, 2);
});

test('DO goes HIGH below about 100 lux, and the level is 1023 less what analogRead gives at AO', () => {
  expect(isDark(99)).toBe(true);
  expect(isDark(100)).toBe(false);
  // Wokwi's table: analogRead gives 511 at 100 lux, 170 on an overcast day and 8 in direct sunlight. A/D converters
  // round down, so 1000 lux reads 169.
  expect([100, 1000, 100_000].map(lightLevel)).toEqual([1023 - 511, 1023 - 169, 1023 - 8]);
  expect(lightLevel(0.1)).toBe(1023 - 1015);
});

test('connected, it sets AO’s voltage and DO’s level for the light, and lets go of both when it’s taken away', () => {
  const volts = new Map<PinName, number | null>();
  const levels = new Map<PinName, boolean | null>();
  const board = {
    setVoltage: (pin: PinName, value: number | null) => volts.set(pin, value),
    drive: (pin: PinName, level: boolean | null) => levels.set(pin, level),
  } as unknown as Board;
  const sensor = lightSensor.connect(board, { id: 'l', kind: 'lightSensor', name: 'light1', pins: { do: '2', ao: 'A0' } });

  sensor.setInput!(500);
  expect(volts.get('A0')).toBeCloseTo(1.22, 2);
  expect(levels.get('2')).toBe(false);
  // The DO LED is lit in the light.
  expect(sensor.read!()).toBe(1);

  sensor.setInput!(20);
  expect(volts.get('A0')).toBeCloseTo(3.77, 2);
  expect(levels.get('2')).toBe(true);
  expect(sensor.read!()).toBe(0);

  sensor.disconnect();
  expect(volts.get('A0')).toBeNull();
  expect(levels.get('2')).toBeNull();
});
