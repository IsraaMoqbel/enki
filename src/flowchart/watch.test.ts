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
