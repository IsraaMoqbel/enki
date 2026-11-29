import { describe, expect, test } from 'vitest';
import type { PartConfig } from '../parts/types';
import { BOARDS, samePin } from '../sim/boards';
import { changePins, type Block, type Flowchart } from './model';
import { placeCompileErrors, validateChart } from './validate';

const PARTS: PartConfig[] = [
  { id: 'p1', kind: 'led', name: 'red', pins: { pin: '2' } },
  { id: 'p2', kind: 'button', name: 'button1', pins: { pin: '3' } },
  { id: 'p3', kind: 'lcd', name: 'lcd1', pins: {} },
  { id: 'p4', kind: 'led', name: 'dimmer', pins: { pin: '9' } },
];

function partProblems(blocks: Block[], parts = PARTS) {
  return [...validateChart({ variables: [], setup: [], loop: blocks }, uno, parts).blocks.values()];
}

const uno = BOARDS.uno;

function problemsOf(blocks: Block[], variables: Flowchart['variables'] = []) {
  const problems = validateChart({ variables, setup: [], loop: blocks }, uno);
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
  const problems = validateChart(chart, uno);
  expect([...problems.blocks.values(), ...problems.variables.values()]).toEqual([]);
});

// Roadmap week 76: C can't take a decimal's remainder, so the Pico doesn't either, and a flowchart works on every board.
test('% takes whole numbers only, on every board', () => {
  const variables: Flowchart['variables'] = [
    { name: 'count', type: 'whole', initial: '0' },
    { name: 'level', type: 'decimal', initial: '0.5' },
  ];
  const loop: Block[] = [
    { id: 'whole', type: 'setVariable', variable: 'count', value: 'count % 2 + -7 % 3' },
    { id: 'decimal', type: 'setVariable', variable: 'count', value: 'count + level % 2' },
    { id: 'point', type: 'delay', milliseconds: '1000 + 7 % 2.0' },
  ];
  const problem = '% is what’s left after dividing whole numbers, so both its sides must be whole numbers';
  for (const id of ['uno', 'pic16f877a', 'pico'] as const) {
    expect([...validateChart({ variables, setup: [], loop }, BOARDS[id]).blocks], id).toEqual([
      ['decimal', problem],
      ['point', problem],
    ]);
  }
});

test('points at the block with the problem, inside branches too', () => {
  const chart: Flowchart = {
    variables: [],
    setup: [],
    loop: [{ id: 'outer', type: 'while', condition: 'true', body: [{ id: 'inner', type: 'delay', milliseconds: 'speed' }] }],
  };
  expect([...validateChart(chart, uno).blocks]).toEqual([['inner', 'There’s no variable called “speed”']]);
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

test('a part with a pin that isn’t wired says so where it’s used', () => {
  const parts: PartConfig[] = [
    { id: 'l', kind: 'led', name: 'lamp', pins: {} },
    { id: 's', kind: 'ultrasonic', name: 'sensor1', pins: { trig: '12' } },
    { id: 'd', kind: 'lcd', name: 'screen', pins: { rs: '7', e: '8', d4: '9' }, variant: 'pins' },
  ];
  expect(
    partProblems(
      [
        { id: '1', type: 'partAction', partId: 'l', action: 'on', settings: {} },
        { id: '2', type: 'if', condition: 'sensor1.distance < 10', then: [], else: [] },
        { id: '3', type: 'partAction', partId: 'd', action: 'clear', settings: {} },
      ],
      parts,
    ),
  ).toEqual([
    'lamp isn’t wired: drag a wire from its pin to the board',
    'sensor1 isn’t wired: drag a wire from its ECHO pin to the board',
    'screen isn’t wired: drag a wire from its D5, D6 and D7 pins to the board',
  ]);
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
  expect([...validateChart(chart, uno, parts).parts]).toEqual([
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
  const { variables: problems } = validateChart({ variables, setup: [], loop: [] }, BOARDS.pic16f877a);
  expect(problems.size).toBe(variables.length);
});

describe('on the PIC', () => {
  const pic = BOARDS.pic16f877a;
  const knob: PartConfig = { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'RA3' } };

  test('a pin the A/D makes analog along with a knob can’t be written', () => {
    // Reading AN3 makes AN0, AN1 and AN3 analog together (PCFG 0100).
    const loop: Block[] = [
      { id: 'read', type: 'delay', milliseconds: 'knob1.position' },
      { id: 'ra1', type: 'writePin', pin: 'RA1', level: 'HIGH' },
      { id: 'ra2', type: 'writePin', pin: 'RA2', level: 'HIGH' },
    ];
    const { blocks } = validateChart({ variables: [], setup: [], loop }, pic, [knob]);
    expect([...blocks.keys()]).toEqual(['ra1']);
    expect(blocks.get('ra1')).toContain('RA1 is analog on the PIC while AN3 is read');
    // On an Arduino board the same chart has no problem of the kind.
    const unoLoop = changePins({ variables: [], setup: [], loop }, (pin) => samePin(pin, pic.pins, uno.pins)!);
    expect(validateChart(unoLoop, uno, [{ ...knob, pins: { pin: 'A3' } }]).blocks.size).toBe(0);
  });

  test('a knob’s pin can’t be read both as analog and with digitalRead', () => {
    const loop: Block[] = [
      { id: 'read', type: 'delay', milliseconds: 'knob1.position' },
      { id: 'both', type: 'if', condition: 'digitalRead(RA3) == HIGH', then: [], else: [] },
    ];
    const { blocks } = validateChart({ variables: [], setup: [], loop }, pic, [knob]);
    expect([...blocks.keys()]).toEqual(['both']);
    expect(blocks.get('both')).toContain('RA3 can’t be read both ways');
    // Read only digitally, RA3 stays digital and reads the knob's voltage, as on an Arduino.
    expect(validateChart({ variables: [], setup: [], loop: loop.slice(1) }, pic, [knob]).blocks.size).toBe(0);
  });

  // Roadmap week 77.
  test('a light sensor’s DO can’t be on a pin the A/D makes analog along with its AO', () => {
    // Reading AN4 (RA5) makes AN0 to AN4 analog together (PCFG 0010), RA2 among them.
    const light: PartConfig = { id: 'light', kind: 'lightSensor', name: 'light1', pins: { do: 'RA2', ao: 'RA5' } };
    const loop: Block[] = [{ id: 'level', type: 'delay', milliseconds: 'light1.level' }];
    const { blocks } = validateChart({ variables: [], setup: [], loop }, pic, [light]);
    expect(blocks.get('level')).toContain('RA2 is analog on the PIC while AN4 is read');
    // With AO on RA0, AN0 is analog alone (PCFG 1110), and DO can be on RA2.
    expect(validateChart({ variables: [], setup: [], loop }, pic, [{ ...light, pins: { do: 'RA2', ao: 'RA0' } }]).blocks.size).toBe(0);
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
    const { blocks } = validateChart({ variables: [], setup: [], loop }, pic, parts);
    expect(blocks.get('dim')).toContain('need CCP2');
    expect(blocks.has('turn')).toBe(false);
  });
});

// Roadmap week 38.
test('on an Arduino board, brightness can’t share a timer with tones or a servo', () => {
  const parts: PartConfig[] = [
    { id: 'lamp', kind: 'led', name: 'lamp', pins: { pin: '5' } },
    { id: 'glow', kind: 'led', name: 'glow', pins: { pin: '9' } },
    { id: 'bell', kind: 'buzzer', name: 'bell', pins: { pin: '8' } },
    { id: 'arm', kind: 'servo', name: 'arm', pins: { signal: '7' } },
  ];
  const dim = (id: string, partId: string): Block => ({ id, type: 'partAction', partId, action: 'brightness', settings: { level: '100' } });
  const ring: Block = { id: 'ring', type: 'partAction', partId: 'bell', action: 'tone', settings: { frequency: '440' } };
  const turn: Block = { id: 'turn', type: 'partAction', partId: 'arm', action: 'turn', settings: { angle: '90' } };
  const stop: Block = { id: 'stop', type: 'partAction', partId: 'bell', action: 'stop', settings: {} };
  const chart = (...loop: Block[]): Flowchart => ({ variables: [], setup: [], loop: [dim('dim', 'lamp'), dim('glow', 'glow'), ...loop] });

  expect(Object.fromEntries(validateChart(chart(ring, turn), BOARDS.leonardo, parts).blocks)).toEqual({
    dim: 'On the Arduino Leonardo, tones and brightness on pin 5 both need timer 3. Move the LED to another ~ pin.',
    glow: 'On the Arduino Leonardo, servos and brightness on pin 9 both need timer 1. Move the LED to another ~ pin.',
  });
  // On the Uno, tones take timer 2, which dims pins 3 and 11.
  expect([...validateChart(chart(ring, turn), BOARDS.uno, parts).blocks.keys()]).toEqual(['glow']);
  // Without tones or a servo, the timers are free; stopping the buzzer plays none.
  expect(validateChart(chart(stop), BOARDS.leonardo, parts).blocks.size).toBe(0);
});

test('on the PIC16F84A, parts and functions that need what it hasn’t got have a problem', () => {
  const parts: PartConfig[] = [
    { id: 'arm', kind: 'servo', name: 'arm', pins: { signal: 'RB3' } },
    { id: 'eye', kind: 'ultrasonic', name: 'eye', pins: { trig: 'RB4', echo: 'RB5' } },
    { id: 'screen', kind: 'lcd', name: 'screen', pins: {} },
    { id: 'wired', kind: 'lcd', name: 'wired', pins: { rs: 'RA0', e: 'RA1', d4: 'RA2', d5: 'RA3', d6: 'RB6', d7: 'RB7' }, variant: 'pins' },
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: 'RB0' } },
  ];
  const loop: Block[] = [
    { id: 'turn', type: 'partAction', partId: 'arm', action: 'turn', settings: { angle: '90' } },
    { id: 'far', type: 'if', condition: 'eye.distance > 10', then: [], else: [] },
    { id: 'time', type: 'delay', milliseconds: 'millis() % 100' },
    { id: 'show', type: 'partAction', partId: 'screen', action: 'clear', settings: {} },
    { id: 'print', type: 'partAction', partId: 'wired', action: 'clear', settings: {} },
    { id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} },
  ];
  const { blocks } = validateChart({ variables: [], setup: [], loop }, BOARDS.pic16f84a, parts);
  expect(Object.fromEntries(blocks)).toEqual({
    turn: 'The PIC16F84A has no Timer1, which servos need',
    far: 'The PIC16F84A has no Timer1, which distance readings need',
    time: 'The PIC16F84A has no Timer1, which millis() needs',
    // Wired either way: the library's LCD code needs more RAM than the chip has.
    show: 'The PIC16F84A has too little RAM for an LCD',
    print: 'The PIC16F84A has too little RAM for an LCD',
  });
});

describe('Print', () => {
  const print = (text: string): Block => ({ id: 'p', type: 'print', text, newLine: true });

  test('takes quoted text or a value', () => {
    const problems = (text: string) => [...validateChart({ variables: [], setup: [], loop: [print(text)] }, uno).blocks.values()];
    expect(problems('"Hello"')).toEqual([]);
    expect(problems('millis() / 1000')).toEqual([]);
    expect(problems('"Say "hi""')).toEqual(['Text goes between two " marks, with no " inside']);
    expect(problems('')).toEqual(['Type "text" in quotes, or a value']);
    expect(problems('speed')).toEqual(['There’s no variable called “speed”']);
  });

  test('needs a serial port the serial monitor shows', () => {
    const { blocks } = validateChart({ variables: [], setup: [], loop: [print('"Hi"')] }, BOARDS.pic16f84a);
    expect(blocks.get('p')).toBe('This board has no serial port that the serial monitor shows');
    // The ATtiny85's is in software (roadmap week 62).
    expect(validateChart({ variables: [], setup: [], loop: [print('"Hi"')] }, BOARDS.attiny85).blocks.get('p')).toBeUndefined();
  });

  test('can’t share the serial port’s pins with a part or a Set pin block', () => {
    const loop: Block[] = [print('"Hi"'), { id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} }];
    const led: PartConfig = { id: 'led', kind: 'led', name: 'lamp', pins: { pin: '1' } };
    expect(validateChart({ variables: [], setup: [], loop }, uno, [led]).blocks.get('p')).toBe(
      'Print uses the serial port, on pins 1 and 0, but lamp uses pin 1. Move it to another pin.',
    );
    const pinBlock: Block = { id: 'rx', type: 'writePin', pin: 'RC7', level: 'HIGH' };
    expect(validateChart({ variables: [], setup: [], loop: [print('"Hi"'), pinBlock] }, BOARDS.pic16f877a).blocks.get('p')).toBe(
      'Print uses the serial port, on pins RC6 and RC7, but A Set pin block uses pin RC7. Move it to another pin.',
    );
    // The ATtiny85's Serial has its pins only while the program uses it, but a flowchart that prints uses it.
    const tinyLed: PartConfig = { ...led, pins: { pin: 'PB0' } };
    expect(validateChart({ variables: [], setup: [], loop }, BOARDS.attiny85, [tinyLed]).blocks.get('p')).toBe(
      'Print uses the serial port, on pins PB0 and PB1, but lamp uses pin PB0. Move it to another pin.',
    );
  });
});

describe('typed, the line typed in the serial monitor', () => {
  const when = (condition: string): Block => ({ id: 'if', type: 'if', condition, then: [], else: [] });
  const variables: Flowchart['variables'] = [
    { name: 'count', type: 'whole', initial: '0' },
    { name: 'price', type: 'decimal', initial: '0' },
    { name: 'ready', type: 'boolean', initial: 'false' },
  ];
  const problem = (block: Block, board = uno, parts: PartConfig[] = []) =>
    validateChart({ variables, setup: [], loop: [block] }, board, parts).blocks.get(block.id);

  test('is compared with text in quotes, or shown as it is', () => {
    expect(problem(when('typed == "on" or "off" == typed'))).toBeUndefined();
    expect(problem(when('typed != "" and count > 3'))).toBeUndefined();
    expect(problem({ id: 'p', type: 'print', text: 'typed', newLine: true })).toBeUndefined();
    const lcd: PartConfig = { id: 'lcd', kind: 'lcd', name: 'screen', pins: {} };
    const show: Block = { id: 'show', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: 'typed', column: '', row: '' } };
    expect(problem(show, uno, [lcd])).toBeUndefined();
  });

  test('sets a whole number or decimal variable to the number it starts with', () => {
    expect(problem({ id: 'set', type: 'setVariable', variable: 'count', value: 'typed' })).toBeUndefined();
    expect(problem({ id: 'set', type: 'setVariable', variable: 'price', value: ' typed ' })).toBeUndefined();
  });

  test('is text, so it can’t be worked out with or be a condition on its own', () => {
    const compare = 'typed is text: compare it with text in quotes, as in typed == "on", or set a number variable to it for the number typed';
    expect(problem({ id: 'set', type: 'setVariable', variable: 'ready', value: 'typed' })).toBe(compare);
    expect(problem(when('typed'))).toBe(compare);
    expect(problem(when('typed == 3'))).toBe(compare);
    expect(problem({ id: 'set', type: 'setVariable', variable: 'count', value: 'typed + 1' })).toBe(compare);
    const quoted = 'Text in quotes is for comparing with typed, as in typed == "on"';
    expect(problem(when('count == "3"'))).toBe(quoted);
    expect(problem(when('"on" == "on"'))).toBe(quoted);
    expect(problem({ id: 'p', type: 'print', text: 'typed + "!"', newLine: true })).toBe(compare);
  });

  test('needs a serial port the serial monitor shows, and its pins', () => {
    expect(problem(when('typed == "on"'), BOARDS.pic16f84a)).toBe('This board has no serial port that the serial monitor shows');
    const led: PartConfig = { id: 'led', kind: 'led', name: 'lamp', pins: { pin: '0' } };
    const on: Block = { id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} };
    const blocks = validateChart({ variables: [], setup: [], loop: [when('typed == "on"'), on] }, uno, [led]).blocks;
    expect(blocks.get('if')).toBe('typed uses the serial port, on pins 1 and 0, but lamp uses pin 0. Move it to another pin.');
  });

  test('isn’t a name variables or parts can have', () => {
    const { variables } = problemsOf([], [{ name: 'typed', type: 'whole', initial: '0' }]);
    expect(variables).toEqual(['“typed” already means something in Arduino or PIC code; pick another name']);
  });
});

test('compiler errors go on the block or variable whose code they’re in', () => {
  const chart: Flowchart = {
    variables: [{ name: 'PI', type: 'whole', initial: '0' }],
    setup: [],
    loop: [{ id: 'w', type: 'delay', milliseconds: '10' }],
  };
  const error = (line: number, message: string) => ({ line, column: 1, severity: 'error' as const, message });
  const owners = [undefined, { variable: 0 }, { block: 'w' }, { block: 'w' }];
  const { problems, unplaced } = placeCompileErrors(
    [
      error(2, 'expected unqualified-id before numeric constant'),
      error(3, '“x” was not declared'),
      error(4, 'a second error in the same block'),
      { ...error(3, 'unused value'), severity: 'warning' },
      error(1, 'in no block'),
    ],
    owners,
    chart,
  );
  expect(Object.fromEntries(problems.blocks)).toEqual({ w: 'The compiler says: “x” was not declared' });
  expect(problems.variables.get(0)).toBe(
    '“PI” may already mean something in the board’s code; try another name. The compiler says: expected unqualified-id before numeric constant',
  );
  expect(unplaced.map((d) => d.message)).toEqual(['in no block']);
});

test('a compiler error only in a header’s macro goes on the variable with the macro’s name', () => {
  // avr-gcc 7's report of `volatile long LED_ON = 0;` with Arduino.h's style of macro, colors left out.
  const output = [
    'In file included from /tmp/sketch/sketch.ino.cpp:1:0:',
    '/opt/arduino/Arduino.h:47:12: error: expected unqualified-id before numeric constant',
    ' #define LED_ON 3.1415926535897932384626433832795',
    '            ^',
    "/opt/arduino/Arduino.h:47:12: note: in definition of macro 'LED_ON'",
  ].join('\n');
  const chart: Flowchart = { variables: [{ name: 'speed', type: 'whole', initial: '0' }, { name: 'LED_ON', type: 'whole', initial: '0' }], setup: [], loop: [] };
  const { problems } = placeCompileErrors([], [], chart, output);
  expect(Object.fromEntries(problems.variables)).toEqual({
    1: '“LED_ON” already means something in the board’s code; try another name. The compiler says: expected unqualified-id before numeric constant',
  });
});
