import { describe, expect, test } from 'vitest';
import type { PartConfig } from '../parts/types';
import { BOARDS } from '../sim/boards';
import type { Block, Flowchart } from './model';
import { validateChart } from './validate';

const PARTS: PartConfig[] = [
  { id: 'p1', kind: 'led', name: 'red', pins: { pin: '2' } },
  { id: 'p2', kind: 'button', name: 'button1', pins: { pin: '3' } },
  { id: 'p3', kind: 'lcd', name: 'lcd1', pins: {} },
  { id: 'p4', kind: 'led', name: 'dimmer', pins: { pin: '9' } },
];

function partProblems(blocks: Block[], parts = PARTS) {
  return [...validateChart({ variables: [], setup: [], loop: blocks }, pins, parts).blocks.values()];
}

const pins = BOARDS.uno.pins;

function problemsOf(blocks: Block[], variables: Flowchart['variables'] = []) {
  const problems = validateChart({ variables, setup: [], loop: blocks }, pins);
  return { blocks: [...problems.blocks.values()], variables: [...problems.variables.values()] };
}

test('a correct flowchart has no problems', () => {
  const chart: Flowchart = {
    variables: [{ name: 'count', type: 'whole', initial: '0' }],
    setup: [{ id: 'a', type: 'writePin', pin: '13', level: 'HIGH' }],
    loop: [
      { id: 'b', type: 'setVariable', variable: 'count', value: 'count + 1' },
      {
        id: 'c',
        type: 'if',
        condition: 'count > 10 and digitalRead(2) == LOW',
        then: [{ id: 'd', type: 'delay', milliseconds: 'analogRead(A0) * 2' }],
        else: [{ id: 'e', type: 'repeat', times: 'random(1, 4)', body: [] }],
      },
    ],
  };
  const problems = validateChart(chart, pins);
  expect([...problems.blocks.values(), ...problems.variables.values()]).toEqual([]);
});

test('points at the block with the problem, inside branches too', () => {
  const chart: Flowchart = {
    variables: [],
    setup: [],
    loop: [{ id: 'outer', type: 'while', condition: 'true', body: [{ id: 'inner', type: 'delay', milliseconds: 'speed' }] }],
  };
  expect([...validateChart(chart, pins).blocks]).toEqual([['inner', 'There’s no variable called “speed”']]);
});

test('explains each kind of block problem', () => {
  expect(
    problemsOf([
      { id: '1', type: 'writePin', pin: '44', level: 'HIGH' },
      { id: '2', type: 'delay', milliseconds: '' },
      { id: '3', type: 'setVariable', variable: '', value: '1' },
      { id: '4', type: 'if', condition: 'x = 1', then: [], else: [] },
      { id: '5', type: 'repeat', times: 'blink(3)', body: [] },
      { id: '6', type: 'while', condition: 'random()', body: [] },
    ]).blocks,
  ).toEqual([
    'This board has no digital pin 44',
    'Type how many milliseconds to wait',
    'Choose a variable, or add one under Variables',
    'Use == to compare two values',
    'Enki doesn’t know a function called “blink”',
    'random(…) takes 1 or 2 values',
  ]);
});

test('part blocks and readings: correct uses pass', () => {
  expect(
    partProblems([
      { id: '1', type: 'partAction', partId: 'p1', action: 'on', settings: {} },
      { id: '2', type: 'partAction', partId: 'p4', action: 'brightness', settings: { level: 'map(1, 0, 10, 0, 255)' } },
      { id: '3', type: 'partAction', partId: 'p3', action: 'print', settings: { text: '"Pressed!"', column: '0', row: '1' } },
      { id: '4', type: 'partAction', partId: 'p3', action: 'print', settings: { text: 'millis() / 1000', column: '', row: '' } },
      { id: '5', type: 'while', condition: 'button1.pressed', body: [] },
    ]),
  ).toEqual([]);
});

test('part blocks and readings: explains each problem', () => {
  expect(
    partProblems([
      { id: '1', type: 'partAction', partId: 'gone', action: 'on', settings: {} },
      { id: '2', type: 'partAction', partId: 'p1', action: 'brightness', settings: { level: '100' } },
      { id: '3', type: 'partAction', partId: 'p3', action: 'print', settings: { text: '"Hi', column: '0', row: '0' } },
      { id: '4', type: 'partAction', partId: 'p3', action: 'print', settings: { text: '"Hi"', column: '3', row: '' } },
      { id: '5', type: 'partAction', partId: 'p3', action: 'print', settings: { text: 'temperature', column: '', row: '' } },
      { id: '6', type: 'if', condition: 'button1.value', then: [], else: [] },
      { id: '7', type: 'if', condition: 'button1', then: [], else: [] },
      { id: '8', type: 'if', condition: 'knob1.position > 3', then: [], else: [] },
      { id: '9', type: 'if', condition: 'red.pressed', then: [], else: [] },
      { id: '10', type: 'if', condition: 'button1.pressed()', then: [], else: [] },
    ]),
  ).toEqual([
    'This part isn’t in the project any more',
    'Brightness needs the LED on a ~ pin; red is on 2',
    'Text goes between two " marks, with no " inside',
    'Fill in column and row, or leave all empty',
    'Text or value: There’s no variable called “temperature”',
    'button1 has no reading called “value”; it has pressed',
    'Use one of button1’s readings, such as button1.pressed',
    'There’s no part called “knob1”',
    'red has no readings',
    'Readings don’t take ( ): write button1.pressed',
  ]);
});

test('checks part names', () => {
  const parts: PartConfig[] = [
    { id: 'a', kind: 'led', name: 'led1', pins: { pin: '2' } },
    { id: 'b', kind: 'led', name: 'led1', pins: { pin: '3' } },
    { id: 'c', kind: 'led', name: 'count', pins: { pin: '4' } },
    { id: 'd', kind: 'servo', name: 'Servo', pins: { signal: '5' } },
  ];
  const chart: Flowchart = { variables: [{ name: 'count', type: 'whole', initial: '0' }], setup: [], loop: [] };
  expect([...validateChart(chart, pins, parts).parts]).toEqual([
    ['b', 'Another part is already called “led1”'],
    ['c', 'A variable is already called “count”'],
    ['d', '“Servo” already means something in Arduino or PIC code; pick another name'],
  ]);
});

test('checks variable names and start values', () => {
  expect(
    problemsOf(
      [],
      [
        { name: '', type: 'whole', initial: '0' },
        { name: '2fast', type: 'whole', initial: '0' },
        { name: 'delay', type: 'whole', initial: '0' },
        { name: 'speed', type: 'decimal', initial: '1.5' },
        { name: 'speed', type: 'decimal', initial: '2' },
        { name: 'ready', type: 'boolean', initial: 'yes' },
        { name: 'count', type: 'whole', initial: '1.5' },
      ],
    ).variables,
  ).toEqual([
    'Give it a name',
    'Names use letters, digits and _, and can’t start with a digit',
    '“delay” already means something in Arduino or PIC code; pick another name',
    'Another variable is already called “speed”',
    'Start value must be true or false',
    'Start value must be a whole number, such as 0',
  ]);
});

test('variables can’t take the names of PIC registers and their bits', () => {
  const names = ['PORTB', 'GIE', 'TRISB0', 'RB0', 'ADCON0bits', 'lcd_init'];
  const variables = names.map((name) => ({ name, type: 'whole' as const, initial: '0' }));
  const { variables: problems } = validateChart({ variables, setup: [], loop: [] }, BOARDS.pic16f877a.pins, [], 'pic16f877a');
  expect(problems.size).toBe(variables.length);
});

describe('on the PIC', () => {
  const pins = BOARDS.pic16f877a.pins;
  const knob: PartConfig = { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'RA3' } };

  test('a pin the A/D makes analog along with a knob can’t be written', () => {
    // Reading AN3 makes AN0, AN1 and AN3 analog together (PCFG 0100).
    const loop: Block[] = [
      { id: 'read', type: 'delay', milliseconds: 'knob1.position' },
      { id: 'ra1', type: 'writePin', pin: 'RA1', level: 'HIGH' },
      { id: 'ra2', type: 'writePin', pin: 'RA2', level: 'HIGH' },
    ];
    const { blocks } = validateChart({ variables: [], setup: [], loop }, pins, [knob], 'pic16f877a');
    expect([...blocks.keys()]).toEqual(['ra1']);
    expect(blocks.get('ra1')).toContain('RA1 is analog on the PIC while AN3 is read');
    // On an Arduino board the same chart has no problem of the kind.
    expect(validateChart({ variables: [], setup: [], loop }, pins, [knob]).blocks.size).toBe(0);
  });

  test('brightness on RC1 can’t share CCP2 with a servo', () => {
    const parts: PartConfig[] = [
      { id: 'led', kind: 'led', name: 'lamp', pins: { pin: 'RC1' } },
      { id: 'servo', kind: 'servo', name: 'arm', pins: { signal: 'RB3' } },
    ];
    const loop: Block[] = [
      { id: 'dim', type: 'partAction', partId: 'led', action: 'brightness', settings: { level: '100' } },
      { id: 'turn', type: 'partAction', partId: 'servo', action: 'turn', settings: { angle: '90' } },
    ];
    const { blocks } = validateChart({ variables: [], setup: [], loop }, pins, parts, 'pic16f877a');
    expect(blocks.get('dim')).toContain('need CCP2');
    expect(blocks.has('turn')).toBe(false);
  });
});

test('on the PIC16F84A, parts and functions that need what it hasn’t got have a problem', () => {
  const parts: PartConfig[] = [
    { id: 'arm', kind: 'servo', name: 'arm', pins: { signal: 'RB3' } },
    { id: 'eye', kind: 'ultrasonic', name: 'eye', pins: { trig: 'RB4', echo: 'RB5' } },
    { id: 'screen', kind: 'lcd', name: 'screen', pins: {} },
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: 'RB0' } },
  ];
  const loop: Block[] = [
    { id: 'turn', type: 'partAction', partId: 'arm', action: 'turn', settings: { angle: '90' } },
    { id: 'far', type: 'if', condition: 'eye.distance > 10', then: [], else: [] },
    { id: 'time', type: 'delay', milliseconds: 'millis() % 100' },
    { id: 'show', type: 'partAction', partId: 'screen', action: 'clear', settings: {} },
    { id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} },
  ];
  const { blocks } = validateChart({ variables: [], setup: [], loop }, BOARDS.pic16f84a.pins, parts, 'pic16f84a');
  expect(Object.fromEntries(blocks)).toEqual({
    turn: 'The PIC16F84A has no Timer1, which servos need',
    far: 'The PIC16F84A has no Timer1, which distance readings need',
    time: 'The PIC16F84A has no Timer1, which millis() needs',
    show: 'The PIC16F84A has no I2C, which the LCD needs',
  });
});
