import { expect, test } from 'vitest';
import type { PartConfig } from '../parts/types';
import type { Flowchart } from './model';
import { readingsNow } from './watch';

test('the watch shows the readings the flowchart uses, worked out from their parts’ inputs', () => {
  const parts: PartConfig[] = [
    { id: 'b', kind: 'button', name: 'button1', pins: { pin: '2' } },
    { id: 's', kind: 'ultrasonic', name: 'sensor', pins: { trig: '9', echo: '10' }, value: 100 },
    { id: 'k', kind: 'potentiometer', name: 'knob1', pins: { pin: 'A0' } },
  ];
  const chart: Flowchart = {
    variables: [{ name: 'far', type: 'boolean', initial: 'false' }],
    setup: [],
    loop: [
      { id: 'set', type: 'setVariable', variable: 'far', value: 'sensor.distance > 50 and far' },
      { id: 'if', type: 'if', condition: 'button1.pressed or sensor.distance < 10', then: [], else: [] },
    ],
  };
  expect(readingsNow(chart, parts, { s: 120 })).toEqual([
    { name: 'sensor.distance', value: 120 },
    { name: 'button1.pressed', value: false },
  ]);
  expect(readingsNow(chart, parts, { s: 30, b: 1 })[1]).toEqual({ name: 'button1.pressed', value: true });
});

// Roadmap week 77.
test('a light sensor’s level and whether it’s dark, from the light set on it', () => {
  const parts: PartConfig[] = [{ id: 'l', kind: 'lightSensor', name: 'light1', pins: { do: '2', ao: 'A0' }, value: 500 }];
  const chart: Flowchart = {
    variables: [],
    setup: [],
    loop: [{ id: 'if', type: 'if', condition: 'light1.dark or light1.level < 300', then: [], else: [] }],
  };
  expect(readingsNow(chart, parts, { l: 500 })).toEqual([
    { name: 'light1.dark', value: false },
    { name: 'light1.level', value: 773 },
  ]);
  expect(readingsNow(chart, parts, { l: 50 })).toEqual([
    { name: 'light1.dark', value: true },
    { name: 'light1.level', value: 390 },
  ]);
});
