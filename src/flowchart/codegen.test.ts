import { describe, expect, test } from 'vitest';
import type { PartConfig } from '../parts/types';
import { BOARDS } from '../sim/boards';
import { generateArduino } from './codegen';
import { generatePic } from './picCodegen';
import type { Block, Flowchart } from './model';

const chart = (loop: Block[], extra: Partial<Flowchart> = {}): Flowchart => ({ variables: [], setup: [], loop, ...extra });

/** The body of loop(), without its braces or indentation. */
function loopBody(code: string): string[] {
  const lines = code.split('\n');
  const start = lines.indexOf('void loop() {');
  return lines.slice(start + 1, lines.lastIndexOf('}')).map((line) => line.replace(/^ {2}/, ''));
}

test('a traffic light made of Set pin and Wait blocks', () => {
  const { code } = generateArduino(
    chart([
      { id: 'a', type: 'writePin', pin: '2', level: 'HIGH' },
      { id: 'b', type: 'delay', milliseconds: '3000' },
      { id: 'c', type: 'writePin', pin: '2', level: 'LOW' },
      { id: 'd', type: 'writePin', pin: 'A0', level: 'HIGH' },
    ]),
    [],
  );
  expect(code).toBe(`// Made from a flowchart in Enki. Edits here don’t change the flowchart.

void setup() {
  pinMode(2, OUTPUT);
  pinMode(A0, OUTPUT);
}

void loop() {
  digitalWrite(2, HIGH);
  delay(3000);
  digitalWrite(2, LOW);
  digitalWrite(A0, HIGH);
}
`);
});

test('variables, If with Else, Repeat and While', () => {
  const { code, lines } = generateArduino(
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
      ],
      {
        variables: [
          { name: 'count', type: 'whole', initial: '0' },
          { name: 'ready', type: 'boolean', initial: 'false' },
          { name: 'speed', type: 'decimal', initial: '0.5' },
          { name: 'i', type: 'whole', initial: '7' },
        ],
      },
    ),
    [],
  );

  expect(code).toContain('long count = 0;\nbool ready = false;\nfloat speed = 0.5;\nlong i = 7;\n');
  expect(loopBody(code)).toEqual([
    'if (count >= 10 || !ready) {',
    '  count = 0;',
    '} else {',
    '  count = count + 1;',
    '}',
    // "i" is taken by a variable, so the counters are j and k. Each counts down from its count, worked out once.
    'for (long j = 3; j > 0; j--) {',
    '  for (long k = count; k > 0; k--) {',
    '    delay(10);',
    '  }',
    '}',
    'while (speed < 1.5) {',
    '}',
  ]);
  const codeLines = code.split('\n');
  expect(codeLines[lines.get('add')! - 1].trim()).toBe('count = count + 1;');
  expect(codeLines[lines.get('w')! - 1].trim()).toBe('delay(10);');
});

// Roadmap week 76: as on the Pico, whose range() works its count out once.
test('a Repeat works its count out once, as it starts, and counts a decimal one down in decimals', () => {
  const variables: Flowchart['variables'] = [{ name: 'level', type: 'decimal', initial: '1.5' }];
  const repeat = (id: string, times: string): Block => ({ id, type: 'repeat', times, body: [] });
  const repeats = chart([repeat('dice', 'random(1, 7)'), repeat('half', 'level')], { variables });
  const pic = generatePic(repeats, [], { pins: BOARDS.pic16f877a.pins, chip: 'pic16f877a' });
  for (const { code } of [generateArduino(repeats, []), pic]) {
    expect(code.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('for ('))).toEqual([
      'for (long i = random(1, 7); i > 0; i--) {',
      // 1.5 times is 2, as with 1.5 and then 0.5.
      'for (float i = level; i > 0; i--) {',
    ]);
  }
});

describe('expressions', () => {
  const printed = (value: string) => loopBody(generateArduino(chart([{ id: 'x', type: 'delay', milliseconds: value }]), []).code)[0];

  test('keep only the parentheses that matter', () => {
    expect(printed('(1 + 2) * 3')).toBe('delay((1 + 2) * 3);');
    expect(printed('1 + (2 * 3)')).toBe('delay(1 + 2 * 3);');
    expect(printed('10 - (4 - 3)')).toBe('delay(10 - (4 - 3));');
    expect(printed('(10 - 4) - 3')).toBe('delay(10 - 4 - 3);');
    expect(printed('-(1 + 2)')).toBe('delay(-(1 + 2));');
    expect(printed('- -5')).toBe('delay(- -5);');
    expect(printed('map(random(1, 7), 1, 6, 100, 600)')).toBe('delay(map(random(1, 7), 1, 6, 100, 600));');
  });
});

test('part blocks and readings bring in only the parts they use', () => {
  const parts: PartConfig[] = [
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: '9' } },
    { id: 'button', kind: 'button', name: 'button1', pins: { pin: '2' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'A0' } },
    { id: 'servo', kind: 'servo', name: 'arm', pins: { signal: '6' } },
    { id: 'lcd', kind: 'lcd', name: 'screen', pins: {}, variant: '0x3F' },
    { id: 'unused', kind: 'buzzer', name: 'buzzer1', pins: { pin: '8' } },
  ];
  const { code } = generateArduino(
    chart([
      {
        id: 'if',
        type: 'if',
        condition: 'button1.pressed',
        then: [{ id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} }],
        else: [{ id: 'dim', type: 'partAction', partId: 'led', action: 'brightness', settings: { level: 'knob1.position / 4' } }],
      },
      { id: 'arm', type: 'partAction', partId: 'servo', action: 'turn', settings: { angle: '90' } },
      { id: 'title', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: '"Knob:"', column: '0', row: '0' } },
      { id: 'value', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: 'knob1.position', column: '', row: '' } },
    ]),
    parts,
  );

  expect(code).toContain('#include <Servo.h>\n#include <LiquidCrystal_I2C.h>\n');
  expect(code).toContain('Servo arm;\nLiquidCrystal_I2C screen(0x3F, 16, 2);\n');
  expect(code).toContain(
    'void setup() {\n  pinMode(9, OUTPUT);\n  pinMode(2, INPUT_PULLUP);\n  arm.attach(6);\n  screen.init();\n  screen.backlight();\n}',
  );
  expect(code).not.toContain('buzzer');
  expect(code).not.toContain('pinMode(8');
  expect(loopBody(code)).toEqual([
    'if (digitalRead(2) == LOW) {',
    '  digitalWrite(9, HIGH);',
    '} else {',
    '  analogWrite(9, analogRead(A0) / 4);',
    '}',
    'arm.write(90);',
    'screen.setCursor(0, 0);',
    'screen.print("Knob:");',
    'screen.print(analogRead(A0));',
  ]);
});

test('a part with a pin that isn’t wired gets no code', () => {
  const parts: PartConfig[] = [
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: '9' } },
    { id: 'sensor', kind: 'ultrasonic', name: 'sensor1', pins: { trig: '12' } },
  ];
  const blocks: Block[] = [
    { id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} },
    { id: 'show', type: 'print', text: 'sensor1.distance', newLine: true },
  ];
  const { code } = generateArduino(chart(blocks), parts);
  expect(code).toContain('pinMode(9, OUTPUT);');
  expect(code).not.toContain('pinMode(12');
  expect(code).not.toContain('readDistanceCm');
  const pic = generatePic(chart(blocks), parts, { pins: BOARDS.pic16f877a.pins, chip: 'pic16f877a' }).code;
  expect(pic).not.toContain('read_distance_cm');
});

test('a reading keeps its meaning inside a bigger expression', () => {
  const parts: PartConfig[] = [{ id: 'b', kind: 'button', name: 'button1', pins: { pin: '2' } }];
  const condition = (text: string) =>
    loopBody(generateArduino(chart([{ id: 'x', type: 'while', condition: text, body: [] }]), parts).code)[0];
  expect(condition('not button1.pressed')).toBe('while (!(digitalRead(2) == LOW)) {');
  expect(condition('button1.pressed and millis() > 10')).toBe('while (digitalRead(2) == LOW && millis() > 10) {');
});

test('debug mode reports every block before it runs, and every loop check', () => {
  const { code, blockIds } = generateArduino(
    chart(
      [
        { id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' },
        { id: 'loop', type: 'repeat', times: '2', body: [{ id: 'wait', type: 'delay', milliseconds: '10' }] },
        { id: 'check', type: 'while', condition: 'count < 5', body: [] },
      ],
      { variables: [{ name: 'count', type: 'whole', initial: '0' }], setup: [{ id: 'first', type: 'delay', milliseconds: '1' }] },
    ),
    [],
    { debug: true },
  );

  expect(code).toContain('#define enkiAt(block) (GPIOR1 = (block) & 0xFF, GPIOR2 = (block) >> 8, GPIOR0 = 1)');
  expect(code).toContain('volatile long count = 0;');
  expect(blockIds).toEqual(['first', 'add', 'loop', 'wait', 'check']);
  expect(loopBody(code)).toEqual([
    'enkiAt(1);',
    'count = count + 1;',
    'for (long i = 2; enkiAt(2), i > 0; i--) {',
    '  enkiAt(3);',
    '  enkiWait(10);',
    '}',
    'while (enkiAt(4), count < 5) {',
    '}',
  ]);
  // A Wait checks GPIOR0, where the simulator says when the debugger steps over it.
  expect(code).toContain('void enkiWait(unsigned long ms) {\n  unsigned long start = micros();\n  while (ms > 0 && GPIOR0 != 2) {\n');
  // Without debug mode the code is clean.
  const clean = generateArduino(chart([{ id: 'x', type: 'delay', milliseconds: '1' }]), []).code;
  expect(clean).not.toContain('enkiAt');
  expect(clean).not.toContain('enkiWait');
  // Nor is a debug build without a Wait given the function.
  expect(generateArduino(chart([]), [], { debug: true }).code).not.toContain('enkiWait');
});

test('on a bare chip, pins become the numbers its Arduino core uses', () => {
  const parts: PartConfig[] = [
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: 'PB0' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'PB3' } },
  ];
  const { code } = generateArduino(
    chart([
      { id: 'a', type: 'writePin', pin: 'PB4', level: 'HIGH' },
      { id: 'b', type: 'partAction', partId: 'led', action: 'brightness', settings: { level: 'knob1.position / 4' } },
      { id: 'c', type: 'delay', milliseconds: 'analogRead(PB2) + digitalRead(PB2)' },
    ]),
    parts,
    { pins: BOARDS.attiny85.pins },
  );
  expect(code).toContain('void setup() {\n  pinMode(0, OUTPUT);\n  pinMode(4, OUTPUT);\n}');
  expect(loopBody(code)).toEqual(['digitalWrite(4, HIGH);', 'analogWrite(0, analogRead(A3) / 4);', 'delay(analogRead(A1) + digitalRead(2));']);
});

test('helpers are written once however many parts need them', () => {
  const parts: PartConfig[] = [
    { id: 'a', kind: 'ultrasonic', name: 'front', pins: { trig: '2', echo: '3' } },
    { id: 'b', kind: 'ultrasonic', name: 'back', pins: { trig: '4', echo: '5' } },
  ];
  const { code } = generateArduino(
    chart([{ id: 'x', type: 'if', condition: 'front.distance < back.distance', then: [], else: [] }]),
    parts,
  );
  expect(code.match(/long readDistanceCm\(/g)).toHaveLength(1);
  expect(loopBody(code)[0]).toBe('if (readDistanceCm(2, 3) < readDistanceCm(4, 5)) {');
});

test('Print starts the serial port and prints with println, or print to stay on the line', () => {
  const { code } = generateArduino(
    chart([
      { id: 'label', type: 'print', text: '"Count: "', newLine: false },
      { id: 'value', type: 'print', text: 'count * 2', newLine: true },
    ]),
    [],
  );
  expect(code).toContain('void setup() {\n  Serial.begin(9600);\n}');
  expect(loopBody(code)).toEqual(['Serial.print("Count: ");', 'Serial.println(count * 2);']);
});

// Roadmap week 39.
test('on a board whose Serial is USB, setup() waits for the computer to open the port', () => {
  const printing = chart([{ id: 'hello', type: 'print', text: '"Hello"', newLine: true }]);
  const { code } = generateArduino(printing, [], { usbSerial: true });
  expect(code).toContain('  Serial.begin(9600);\n  while (!Serial) {}  // Serial is USB: wait for the computer to open it\n');
  // Without Print, it doesn't wait.
  expect(generateArduino(chart([]), [], { usbSerial: true }).code).not.toContain('Serial');
});

test('each line of code knows the block or variable that wrote it, report lines too', () => {
  const { code, lineOwners } = generateArduino(
    chart(
      [
        {
          id: 'if',
          type: 'if',
          condition: 'count > 2',
          then: [{ id: 'reset', type: 'setVariable', variable: 'count', value: '0' }],
          else: [{ id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' }],
        },
      ],
      { variables: [{ name: 'count', type: 'whole', initial: '0' }] },
    ),
    [],
    { debug: true },
  );
  const owned = code
    .split('\n')
    .map((line, index) => [line.trim(), lineOwners[index]] as const)
    .filter(([, owner]) => owner);
  expect(owned).toEqual([
    ['volatile long count = 0;', { variable: 0 }],
    ['enkiAt(0);', { block: 'if' }],
    ['if (count > 2) {', { block: 'if' }],
    ['enkiAt(1);', { block: 'reset' }],
    ['count = 0;', { block: 'reset' }],
    ['} else {', { block: 'if' }],
    ['enkiAt(2);', { block: 'add' }],
    ['count = count + 1;', { block: 'add' }],
    ['}', { block: 'if' }],
  ]);
});

test('a button wired to 5 V reads HIGH while pressed, with no pull-up', () => {
  const parts: PartConfig[] = [{ id: 'button', kind: 'button', name: 'button1', pins: { pin: '7' }, variant: '5v' }];
  const press = chart([{ id: 'if', type: 'if', condition: 'button1.pressed', then: [{ id: 'on', type: 'writePin', pin: '13', level: 'HIGH' }], else: [] }]);
  const { code } = generateArduino(press, parts);
  expect(code).toContain('  pinMode(7, INPUT);\n');
  expect(loopBody(code)[0]).toBe('if (digitalRead(7) == HIGH) {');
  // Wired to GND, as before.
  const toGround = generateArduino(press, [{ ...parts[0], variant: 'gnd' }]).code;
  expect(toGround).toContain('  pinMode(7, INPUT_PULLUP);\n');
  expect(loopBody(toGround)[0]).toBe('if (digitalRead(7) == LOW) {');
});

// Roadmap week 77.
test('a light sensor’s level is 1023 less what analogRead gives at AO, and it’s dark while DO is HIGH', () => {
  const parts: PartConfig[] = [{ id: 'light', kind: 'lightSensor', name: 'light1', pins: { do: '7', ao: 'A2' }, value: 500 }];
  const loop: Block[] = [
    { id: 'if', type: 'if', condition: 'light1.dark', then: [{ id: 'on', type: 'writePin', pin: '13', level: 'HIGH' }], else: [] },
    { id: 'quarter', type: 'print', text: 'light1.level / 4', newLine: true },
    { id: 'less', type: 'print', text: '100 - light1.level', newLine: true },
  ];
  const { code } = generateArduino(chart(loop), parts);
  expect(code).toContain("  pinMode(7, INPUT);  // light1's DO, HIGH while it's dark\n");
  expect(loopBody(code)).toEqual([
    'if (digitalRead(7) == HIGH) {',
    '  digitalWrite(13, HIGH);',
    '}',
    'Serial.println((1023 - analogRead(A2)) / 4);',
    'Serial.println(100 - (1023 - analogRead(A2)));',
  ]);
});

test('an LCD wired to pins is Arduino’s LiquidCrystal, started with begin', () => {
  const pins = { rs: '12', e: '11', d4: '5', d5: '4', d6: '3', d7: '2' };
  const parts: PartConfig[] = [{ id: 'lcd', kind: 'lcd', name: 'screen', pins, variant: 'pins' }];
  const print = chart([{ id: 'p', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: '"Hi"', column: '0', row: '1' } }]);
  const { code } = generateArduino(print, parts);
  expect(code).toContain('#include <LiquidCrystal.h>\n');
  expect(code).not.toContain('LiquidCrystal_I2C');
  expect(code).toContain('LiquidCrystal screen(12, 11, 5, 4, 3, 2);  // RS, E, D4 to D7\n');
  expect(code).toContain('void setup() {\n  screen.begin(16, 2);\n}');
  expect(loopBody(code)).toEqual(['screen.setCursor(0, 1);', 'screen.print("Hi");']);
});

test('typed: read at the start of each pass of Loop and each time round a loop, and compared as a String', () => {
  const chart = {
    variables: [],
    setup: [],
    loop: [
      { id: 'on', type: 'if', condition: 'typed == "on"', then: [{ id: 'a', type: 'writePin', pin: '13', level: 'HIGH' }], else: [] },
      { id: 'w', type: 'while', condition: 'typed != "go"', body: [] },
      { id: 'p', type: 'print', text: 'typed', newLine: true },
    ],
  } satisfies Flowchart;
  const { code } = generateArduino(chart, []);
  expect(code).toContain('String typed;\n');
  expect(code).toContain('String readTyped() {\n');
  expect(code).toContain("    if (c == '\\n' || c == '\\r') ended = typing.length() > 0;\n");
  expect(code).toContain('void setup() {\n  Serial.begin(9600);\n  pinMode(13, OUTPUT);\n}');
  expect(loopBody(code)).toEqual([
    'typed = readTyped();',
    'if (typed == "on") {',
    '  digitalWrite(13, HIGH);',
    '}',
    'while (typed != "go") {',
    '  typed = readTyped();',
    '}',
    'Serial.println(typed);',
  ]);
  expect(generateArduino({ ...chart, loop: [{ id: 'p', type: 'print', text: '"Hi"', newLine: true }] }, []).code).not.toContain('typed');
});

test('typed: a number variable set to it gets the number the line starts with, as toInt() and toFloat() read it', () => {
  const chart = {
    variables: [
      { name: 'count', type: 'whole', initial: '0' },
      { name: 'price', type: 'decimal', initial: '0' },
    ],
    setup: [],
    loop: [
      { id: 'c', type: 'setVariable', variable: 'count', value: 'typed' },
      { id: 'p', type: 'setVariable', variable: 'price', value: 'typed' },
      { id: 'd', type: 'print', text: 'count * 2', newLine: true },
    ],
  } satisfies Flowchart;
  expect(loopBody(generateArduino(chart, []).code)).toEqual([
    'typed = readTyped();',
    'count = typed.toInt();',
    'price = typed.toFloat();',
    'Serial.println(count * 2);',
  ]);
});
