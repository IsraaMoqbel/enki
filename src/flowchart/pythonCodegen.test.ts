import { describe, expect, test } from 'vitest';
import type { PartConfig } from '../parts/types';
import { BOARDS } from '../sim/boards';
import type { Block, Flowchart } from './model';
import { generatePython } from './pythonCodegen';
import { validateChart } from './validate';

// Roadmap week 45: flowcharts as MicroPython for the Pico. picoFlowchart.test.ts and the server tests' "flowcharts on
// the pico" run the code.

const pins = BOARDS.pico.pins;
const chart = (loop: Block[], extra: Partial<Flowchart> = {}): Flowchart => ({ variables: [], setup: [], loop, ...extra });
const python = (flowchart: Flowchart, parts: PartConfig[] = []) => generatePython(flowchart, parts, { pins });

/** The body of the `while True:` loop, without its indentation. */
function loopBody(code: string): string[] {
  const lines = code.trimEnd().split('\n');
  return lines.slice(lines.indexOf('while True:') + 1).map((line) => line.replace(/^ {4}/, ''));
}

/** The Python an expression becomes, as a Set variable block's value for `x`, of `type`. */
function expression(text: string, type: Flowchart['variables'][number]['type'] = 'whole', more: Flowchart['variables'] = []) {
  const variables = [{ name: 'x', type, initial: type === 'boolean' ? 'false' : '0' }, ...more];
  const [line] = loopBody(python(chart([{ id: 's', type: 'setVariable', variable: 'x', value: text }], { variables })).code);
  return line.replace(/^x = /, '');
}

test('variables, Set pin, Print, If with Else, Repeat and While', () => {
  const { code, lines, lineOwners } = python(
    chart(
      [
        {
          id: 'if',
          type: 'if',
          condition: 'count >= 10 or not ready',
          then: [{ id: 'reset', type: 'setVariable', variable: 'count', value: '0' }],
          else: [{ id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' }],
        },
        {
          id: 'outer',
          type: 'repeat',
          times: '3',
          body: [{ id: 'inner', type: 'repeat', times: 'count', body: [{ id: 'w', type: 'delay', milliseconds: '10' }] }],
        },
        { id: 'while', type: 'while', condition: 'speed < 1.5', body: [] },
        { id: 'on', type: 'writePin', pin: 'GP15', level: 'HIGH' },
        { id: 'half', type: 'print', text: 'speed / 2', newLine: false },
        { id: 'flag', type: 'print', text: 'ready', newLine: true },
      ],
      {
        variables: [
          { name: 'count', type: 'whole', initial: '0' },
          { name: 'speed', type: 'decimal', initial: '1' },
          { name: 'ready', type: 'boolean', initial: 'false' },
        ],
        setup: [{ id: 'hello', type: 'print', text: '"Hello"', newLine: true }],
      },
    ),
  );
  expect(code).toBe(`# Made from a flowchart in Enki. Edits here don’t change the flowchart.

from machine import Pin
import time

count = 0
speed = 1.0
ready = False

# Setup: runs once, as the board starts.
Pin(15, Pin.OUT)  # GP15 is an output
print("Hello")

# Loop: runs again and again.
while True:
    if count >= 10 or not ready:
        count = 0
    else:
        count = count + 1
    for i in range(3):
        for j in range(count):
            time.sleep_ms(10)
    while speed < 1.5:
        pass
    Pin(15).value(1)
    print("%.2f" % (speed / 2), end="")
    print(int(ready))
`);
  const text = code.split('\n');
  expect(text[lines.get('hello')! - 1]).toBe('print("Hello")');
  expect(text[lines.get('inner')! - 1]).toBe('        for j in range(count):');
  expect(text[lines.get('flag')! - 1]).toBe('    print(int(ready))');
  // Each line a block wrote is its; `pass` is the While's.
  expect(lineOwners[text.indexOf('        pass')]).toEqual({ block: 'while' });
  expect(lineOwners[text.indexOf('speed = 1.0')]).toEqual({ variable: 1 });
  expect(lineOwners[text.indexOf('while True:')]).toBeUndefined();
});

test('an empty flowchart is a loop that does nothing', () => {
  expect(python(chart([])).code).toBe(`# Made from a flowchart in Enki. Edits here don’t change the flowchart.

# Loop: runs again and again.
while True:
    pass
`);
});

describe('expressions are written as Python', () => {
  test('and, or, not, True and False', () => {
    expect(expression('a && !b || c', 'boolean', [{ name: 'a', type: 'boolean', initial: 'true' }, { name: 'b', type: 'boolean', initial: 'true' }, { name: 'c', type: 'boolean', initial: 'true' }])).toBe('a and not b or c');
    expect(expression('true and false', 'boolean')).toBe('True and False');
    expect(expression('not (true or false)', 'boolean')).toBe('not (True or False)');
  });

  test('not binds looser than comparisons in Python, so it gets parentheses where C’s binds tighter', () => {
    expect(expression('!x == 0', 'boolean')).toBe('(not x) == 0');
    expect(expression('-!x', 'whole')).toBe('-(not x)');
    expect(expression('!(x == 0)', 'boolean')).toBe('not x == 0');
  });

  test('a comparison inside another gets parentheses, as Python chains them', () => {
    const more = [{ name: 'y', type: 'whole' as const, initial: '0' }];
    expect(expression('x < y == y < 3', 'boolean', more)).toBe('(x < y) == (y < 3)');
    expect(expression('1 < x < 3', 'boolean')).toBe('(1 < x) < 3');
  });

  // Roadmap week 76: Python's // and % round down, where C's / and % go toward 0, so below 0 they differ.
  test('whole numbers divide and give remainders toward 0, as C does, and decimals divide with /', () => {
    const more = [{ name: 'd', type: 'decimal' as const, initial: '0.5' }];
    // x can be below 0.
    expect(expression('x / 2 + 1', 'whole')).toBe('whole_divide(x, 2) + 1');
    expect(expression('-7 % 2', 'whole')).toBe('whole_remainder(-7, 2)');
    expect(expression('x - (x - 1) * 2 % 3')).toBe('x - whole_remainder((x - 1) * 2, 3)');
    // Neither side can be, so // and % give what C's / and % do.
    expect(expression('7 / 2 + millis() % 1000 + abs(x) / 2', 'whole')).toBe('7 // 2 + time.ticks_ms() % 1000 + abs(x) // 2');
    expect(expression('x / 2.0', 'decimal')).toBe('x / 2.0');
    expect(expression('d / 2', 'decimal', more)).toBe('d / 2');
    expect(expression('x - (x - 1)')).toBe('x - (x - 1)');
  });

  test('the functions that divide as C does come with the code, once', () => {
    const variables = [{ name: 'x', type: 'whole' as const, initial: '-7' }];
    const blocks: Block[] = [
      { id: 'half', type: 'setVariable', variable: 'x', value: 'x / 2' },
      { id: 'left', type: 'setVariable', variable: 'x', value: 'x % 2 + x / 3' },
    ];
    const { code } = python(chart(blocks, { variables }));
    expect(code.match(/^def whole_divide\(a, b\):$/gm)).toHaveLength(1);
    expect(code.match(/^def whole_remainder\(a, b\):$/gm)).toHaveLength(1);
  });

  test('pins are numbers, HIGH and LOW are 1 and 0, and a leading 0 is octal, as in C', () => {
    expect(expression('GP13 + HIGH - LOW')).toBe('13 + 1 - 0');
    expect(expression('010 + 09')).toBe('0o10 + 9');
  });

  test('Arduino’s functions as MicroPython calls them', () => {
    expect(expression('digitalRead(GP2) == HIGH', 'boolean')).toBe('Pin(2).value() == 1');
    expect(expression('analogRead(GP26) * 2')).toBe('ADC(26).read_u16() // 64 * 2');
    expect(expression('2 * analogRead(GP27)')).toBe('2 * (ADC(27).read_u16() // 64)');
    expect(expression('millis() + random(6) + random(1, 7)')).toBe('time.ticks_ms() + random.randrange(6) + random.randrange(1, 7)');
    expect(expression('constrain(x, 0, 10) + min(x, 1) + max(x, 2) + abs(x)')).toBe('min(max(x, 0), 10) + min(x, 1) + max(x, 2) + abs(x)');
    expect(expression('map(x, 0, 1023, 0, 255)')).toBe('map_range(x, 0, 1023, 0, 255)');
  });
});

test('a variable keeps its kind of value, as in C', () => {
  expect(expression('2.7', 'whole')).toBe('int(2.7)');
  expect(expression('x > 1', 'whole')).toBe('int(x > 1)');
  expect(expression('5', 'boolean')).toBe('bool(5)');
  expect(expression('5', 'decimal')).toBe('5');
  expect(expression('x + 1', 'whole')).toBe('x + 1');
});

test('values MicroPython takes as whole numbers are made whole, and decimals and true/false show as on the other boards', () => {
  const parts: PartConfig[] = [
    { id: 'lcd', kind: 'lcd', name: 'screen', pins: {}, variant: '0x27' },
    { id: 'bell', kind: 'buzzer', name: 'bell', pins: { pin: 'GP18' } },
  ];
  const { code } = python(
    chart(
      [
        { id: 'w', type: 'delay', milliseconds: 'level * 100' },
        { id: 'r', type: 'repeat', times: 'level', body: [] },
        { id: 'p', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: 'level', column: 'level', row: '1' } },
        { id: 't', type: 'partAction', partId: 'bell', action: 'tone', settings: { frequency: '440 * level' } },
        { id: 'b', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: 'level > 1', column: '', row: '' } },
      ],
      { variables: [{ name: 'level', type: 'decimal', initial: '1.5' }] },
    ),
    parts,
  );
  expect(loopBody(code)).toEqual([
    'time.sleep_ms(int(level * 100))',
    // The other boards count a decimal down, so 1.5 times is 2.
    'for i in range(math.ceil(level)):',
    '    pass',
    'screen.set_cursor(int(level), 1)',
    'screen.print("%.2f" % level)',
    'bell.freq(int(440 * level))',
    'bell.duty_u16(32768)',
    'screen.print(int(level > 1))',
  ]);
  expect(code).toContain('\nimport math\n');
});

test('a part’s object, and what its blocks and readings do', () => {
  const parts: PartConfig[] = [
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: 'GP5' } },
    { id: 'plain', kind: 'led', name: 'light', pins: { pin: 'GP6' } },
    { id: 'button', kind: 'button', name: 'button1', pins: { pin: 'GP2' } },
    { id: 'up', kind: 'button', name: 'button2', pins: { pin: 'GP3' }, variant: '5v' },
    { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'GP26' }, value: 0 },
    { id: 'servo', kind: 'servo', name: 'arm', pins: { signal: 'GP16' } },
    { id: 'sensor', kind: 'ultrasonic', name: 'sonar', pins: { trig: 'GP14', echo: 'GP15' } },
    { id: 'digit', kind: 'sevenSegment', name: 'face', pins: { a: 'GP7', b: 'GP8', c: 'GP9', d: 'GP10', e: 'GP11', f: 'GP12', g: 'GP13', dp: 'GP17' }, variant: 'anode' },
    { id: 'lcd', kind: 'lcd', name: 'screen', pins: { rs: 'GP20', e: 'GP21', d4: 'GP22', d5: 'GP27', d6: 'GP28', d7: 'GP19' }, variant: 'pins' },
  ];
  const action = (id: string, partId: string, act: string, settings: Record<string, string> = {}): Block => ({ id, type: 'partAction', partId, action: act, settings });
  const { code } = python(
    chart([
      action('dim', 'led', 'brightness', { level: 'knob1.position / 4' }),
      action('full', 'led', 'on'),
      action('light', 'plain', 'on'),
      { id: 'if', type: 'if', condition: 'button1.pressed and not button2.pressed', then: [action('turn', 'servo', 'turn', { angle: 'sonar.distance' })], else: [] },
      action('show', 'digit', 'show', { digit: '3' }),
      action('clear', 'lcd', 'clear'),
    ]),
    parts,
  );
  expect(code).toContain(`from machine import ADC, PWM, Pin, time_pulse_us
import time
from lcd import LCD

lamp = PWM(Pin(5), freq=1000, duty_u16=0)  # brightness 0 to 65535
light = Pin(6, Pin.OUT)
button1 = Pin(2, Pin.IN, Pin.PULL_UP)
button2 = Pin(3, Pin.IN)
knob1 = ADC(26)  # read_u16() // 64 is 0 to 1023, as Arduino's analogRead gives
arm = PWM(Pin(16), freq=50, duty_ns=1_500_000)  # 90 degrees, as Arduino's Servo starts
sonar_trig = Pin(14, Pin.OUT, value=0)
sonar_echo = Pin(15, Pin.IN)
face = [Pin(n, Pin.OUT) for n in (7, 8, 9, 10, 11, 12, 13, 17)]  # A to G, decimal point
screen = LCD(rs=20, e=21, d4=22, d5=27, d6=28, d7=19)


def turn_servo(servo, degrees):`);
  expect(code).toContain('\n\n\ndef read_distance_cm(trig, echo):');
  expect(code).toContain('# Setup: runs once, as the board starts.\nshow_digit(face, -1, True)\n');
  expect(loopBody(code)).toEqual([
    'lamp.duty_u16(knob1.read_u16() // 64 // 4 * 257)',
    // A dimmed LED's pin is a PWM output, so on is full brightness.
    'lamp.duty_u16(65535)',
    'light.value(1)',
    'if button1.value() == 0 and not button2.value() == 1:',
    '    turn_servo(arm, read_distance_cm(sonar_trig, sonar_echo))',
    'show_digit(face, 3, True)',
    'screen.clear()',
  ]);
});

// Roadmap week 77.
test('a light sensor: an ADC for AO and a Pin for DO, its level 1023 less what AO reads', () => {
  const parts: PartConfig[] = [{ id: 'light', kind: 'lightSensor', name: 'light1', pins: { do: 'GP2', ao: 'GP27' }, value: 500 }];
  const { code } = python(
    chart([
      { id: 'if', type: 'if', condition: 'light1.dark', then: [{ id: 'on', type: 'writePin', pin: 'GP13', level: 'HIGH' }], else: [] },
      { id: 'quarter', type: 'print', text: 'light1.level / 4', newLine: true },
    ]),
    parts,
  );
  expect(code).toContain(`from machine import ADC, Pin

light1_ao = ADC(27)  # read_u16() // 64 is 0 to 1023, as Arduino's analogRead gives, less in brighter light
light1_do = Pin(2, Pin.IN)  # 1 while it's dark
`);
  expect(loopBody(code)).toEqual(['if light1_do.value() == 1:', '    Pin(13).value(1)', 'print((1023 - light1_ao.read_u16() // 64) // 4)']);
});

test('typed is read at the start of each pass, and each time round a loop', () => {
  const { code } = python(
    chart([
      { id: 'on', type: 'if', condition: 'typed == "on"', then: [{ id: 'a', type: 'writePin', pin: 'GP13', level: 'HIGH' }], else: [] },
      { id: 'w', type: 'while', condition: 'typed != "go"', body: [] },
    ]),
  );
  expect(code).toContain('\nimport select\nimport sys\nimport time\n');
  expect(code).toContain('\ntyped = ""\n');
  expect(code).toContain('\n\n\ndef read_typed():\n');
  expect(loopBody(code)).toEqual(['typed = read_typed()', 'if typed == "on":', '    Pin(13).value(1)', 'while typed != "go":', '    typed = read_typed()']);
});

test('a number variable set to typed gets the number the line starts with, as Arduino reads it', () => {
  const variables: Flowchart['variables'] = [
  { name: 'count', type: 'whole', initial: '0' },
  { name: 'price', type: 'decimal', initial: '0' },
];
  const loop: Block[] = [
    { id: 'c', type: 'setVariable', variable: 'count', value: 'typed' },
    { id: 'p', type: 'setVariable', variable: 'price', value: 'typed' },
  ];
  const { code } = python(chart(loop, { variables }));
  expect(code).toContain('\n\n\ndef typed_number(text, decimal=False):\n');
  expect(loopBody(code)).toEqual(['typed = read_typed()', 'count = typed_number(typed)', 'price = typed_number(typed, True)']);
});

test('pins digitalRead reads start as inputs, unless a part or a Set pin block has them', () => {
  const parts: PartConfig[] = [{ id: 'b', kind: 'button', name: 'button1', pins: { pin: 'GP2' } }];
  const { code } = python(
    chart([
      { id: 'r', type: 'setVariable', variable: 'x', value: 'digitalRead(GP26) + digitalRead(GP2) + digitalRead(GP3) + button1.pressed' },
      { id: 'w', type: 'writePin', pin: 'GP3', level: 'LOW' },
    ], { variables: [{ name: 'x', type: 'whole', initial: '0' }] }),
    parts,
  );
  expect(code).toContain('# Setup: runs once, as the board starts.\nPin(3, Pin.OUT)  # GP3 is an output\nPin(26, Pin.IN)  # GP26 is an input\n\n');
});

describe('what doesn’t work on the Pico', () => {
  const problems = (flowchart: Flowchart, parts: PartConfig[] = []) => {
    const found = validateChart(flowchart, BOARDS.pico, parts);
    return { blocks: Object.fromEntries(found.blocks), variables: [...found.variables.values()], parts: [...found.parts.values()] };
  };
  const action = (id: string, partId: string, act: string, settings: Record<string, string> = {}): Block => ({ id, type: 'partAction', partId, action: act, settings });

  test('two PWM outputs of one slice at different frequencies, or one output on two pins', () => {
    const parts: PartConfig[] = [
      { id: 'servo', kind: 'servo', name: 'arm', pins: { signal: 'GP9' } },
      { id: 'bell', kind: 'buzzer', name: 'bell', pins: { pin: 'GP8' } },
      { id: 'lamp', kind: 'led', name: 'lamp', pins: { pin: 'GP0' } },
      { id: 'glow', kind: 'led', name: 'glow', pins: { pin: 'GP16' } },
      { id: 'dim', kind: 'led', name: 'dim', pins: { pin: 'GP1' } },
    ];
    const flowchart = chart([
      action('turn', 'servo', 'turn', { angle: '90' }),
      action('ring', 'bell', 'tone', { frequency: '440' }),
      action('quiet', 'bell', 'stop'),
      action('a', 'lamp', 'brightness', { level: '10' }),
      action('b', 'glow', 'brightness', { level: '20' }),
      action('c', 'dim', 'brightness', { level: '30' }),
    ]);
    expect(problems(flowchart, parts).blocks).toEqual({
      ring: 'On the Pico, GP9 and GP8 share a PWM slice, which has one frequency, so arm and bell can’t have their own. Move bell off GP8 and GP9.',
      b: 'On the Pico, GP0 and GP16 are one PWM output, so lamp and glow can’t both use it. Move glow to another pin.',
    });
  });

  test('a light sensor’s AO is read as a voltage, so it can’t be read with digitalRead too', () => {
    const parts: PartConfig[] = [{ id: 'light', kind: 'lightSensor', name: 'light1', pins: { do: 'GP3', ao: 'GP26' }, value: 500 }];
    const flowchart = chart(
      [
        { id: 'a', type: 'setVariable', variable: 'x', value: 'light1.level + digitalRead(GP26)' },
        { id: 'b', type: 'setVariable', variable: 'x', value: 'digitalRead(GP3)' },
      ],
      { variables: [{ name: 'x', type: 'whole', initial: '0' }] },
    );
    expect(problems(flowchart, parts).blocks).toEqual({
      a: 'On the Pico, GP26 can’t be read both ways: reading its voltage turns its digital input off.',
    });
  });

  test('a pin read as a voltage that has no ADC, or that’s read both ways', () => {
    const parts: PartConfig[] = [{ id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'GP27' }, value: 0 }];
    const flowchart = chart(
      [
        { id: 'a', type: 'setVariable', variable: 'x', value: 'analogRead(GP2)' },
        { id: 'b', type: 'setVariable', variable: 'x', value: 'knob1.position + digitalRead(GP27)' },
        { id: 'c', type: 'setVariable', variable: 'x', value: 'analogRead(GP26) + digitalRead(GP28)' },
      ],
      { variables: [{ name: 'x', type: 'whole', initial: '0' }] },
    );
    expect(problems(flowchart, parts).blocks).toEqual({
      a: 'GP2 can’t read a voltage: on the Pico, analogRead takes GP26, GP27 or GP28',
      b: 'On the Pico, GP27 can’t be read both ways: reading its voltage turns its digital input off.',
    });
  });

  test('names MicroPython’s code uses, which the other boards allow', () => {
    const flowchart = chart([], {
      variables: [
        { name: 'time', type: 'whole', initial: '0' },
        { name: 'GP2', type: 'whole', initial: '0' },
        { name: 'pass', type: 'whole', initial: '0' },
      ],
    });
    const parts: PartConfig[] = [{ id: 'led', kind: 'led', name: 'Pin', pins: { pin: 'GP2' } }];
    expect(problems(flowchart, parts)).toMatchObject({
      variables: [
        '“time” already means something in MicroPython; pick another name',
        '“GP2” already means something in MicroPython; pick another name',
        '“pass” already means something in MicroPython; pick another name',
      ],
      parts: ['“Pin” already means something in MicroPython; pick another name'],
    });
    const onUno = validateChart(flowchart, BOARDS.uno, [{ ...parts[0], pins: { pin: '2' } }]);
    expect([...onUno.variables.values(), ...onUno.parts.values()]).toEqual([]);
  });
});

// Roadmap week 46. The server tests' "flowcharts on the pico" step through it.
test('in debug mode, each block reports before it runs, loops each time round, and the variables’ values go where the debugger reads them', () => {
  const { code, blockIds, variableLocations, lines } = generatePython(
    chart(
      [
        { id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' },
        { id: 'twice', type: 'repeat', times: '2', body: [{ id: 'halve', type: 'setVariable', variable: 'half', value: 'count / 2.0' }] },
        { id: 'wait', type: 'delay', milliseconds: '100' },
      ],
      {
        variables: [
          { name: 'count', type: 'whole', initial: '0' },
          { name: 'half', type: 'decimal', initial: '0' },
          { name: 'even', type: 'boolean', initial: 'true' },
        ],
      },
    ),
    [],
    { pins, debug: true },
  );
  expect(code).toBe(`# Made from a flowchart in Enki. Edits here don’t change the flowchart.

from machine import mem32
import struct
import time
import uctypes

# Enki's debugger: where the variables' values go, for it to read. Not part of your program.
_enki_values = bytearray(9)
mem32[0x40058014] = uctypes.addressof(_enki_values)  # the watchdog's SCRATCH2


def _enki_at(block):
    # Enki's debugger: reports which block runs next, with the variables' values. Not part of your program.
    struct.pack_into("<ifB", _enki_values, 0, count, half, even)
    mem32[0x4005800C] = block  # the watchdog's SCRATCH0


def _enki_wait(ms):
    # Enki's debugger: waits as time.sleep_ms does, but stops when the debugger steps over the Wait. Not part of your
    # program.
    start = time.ticks_ms()
    while time.ticks_diff(time.ticks_ms(), start) < ms and mem32[0x40058010] != 2:
        time.sleep_ms(1)


count = 0
half = 0.0
even = True

# Loop: runs again and again.
while True:
    _enki_at(0)
    count = count + 1
    _enki_at(1)
    for i in range(2):
        _enki_at(2)
        half = count / 2.0
        _enki_at(1)
    _enki_at(3)
    _enki_wait(100)
`);
  expect(blockIds).toEqual(['add', 'twice', 'halve', 'wait']);
  expect(variableLocations).toEqual([
    { address: 0, size: 4 },
    { address: 4, size: 4 },
    { address: 8, size: 1 },
  ]);
  // A block's line is its own code's, after its report.
  expect(code.split('\n')[lines.get('twice')! - 1]).toBe('    for i in range(2):');
});
