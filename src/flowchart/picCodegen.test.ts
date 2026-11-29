import { expect, test } from 'vitest';
import type { PartConfig } from '../parts/types';
import { BOARDS } from '../sim/boards';
import type { Block, Flowchart } from './model';
import { PART_CODE } from './partCode';
import { generatePic, picProblems } from './picCodegen';
import { PIC_PART_CODE } from './picPartCode';

const pins = BOARDS.pic16f877a.pins;
const chart = (loop: Block[], extra: Partial<Flowchart> = {}): Flowchart => ({ variables: [], setup: [], loop, ...extra });

/** The body of loop(), without its braces or indentation. */
function loopBody(code: string): string[] {
  const lines = code.split('\n');
  const start = lines.indexOf('void loop(void) {');
  return lines.slice(start + 1, lines.indexOf('}', start)).map((line) => line.replace(/^ {2}/, ''));
}

test('a traffic light: pins as the chip’s bits, setup() and loop() run from main()', () => {
  const { code } = generatePic(
    chart([
      { id: 'a', type: 'writePin', pin: 'RB0', level: 'HIGH' },
      { id: 'b', type: 'delay', milliseconds: '3000' },
      { id: 'c', type: 'writePin', pin: 'RB0', level: 'LOW' },
    ]),
    [],
    { pins, chip: 'pic16f877a' },
  );
  expect(code).toBe(`// Made from a flowchart in Enki. Edits here don’t change the flowchart.

#include <pic16f877a.h>
#include <enki.h>

// XT oscillator for the 4 MHz crystal; the watchdog timer, brown-out reset and low-voltage programming off.
__code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF;

void setup(void) {
  ADCON1 = 0x06;  // PORTA and PORTE digital
  TRISB0 = 0;  // RB0 is an output
}

void loop(void) {
  RB0 = HIGH;
  delay(3000);
  RB0 = LOW;
}

void main(void) {
  enki_start();
  setup();
  while (1) loop();
}
`);
});

test('every part action and reading has its C for the PIC', () => {
  for (const [kind, code] of Object.entries(PART_CODE)) {
    const pic = PIC_PART_CODE[kind as keyof typeof PART_CODE];
    expect(Object.keys(pic.actions), kind).toEqual(code.actions.map((action) => action.id));
    expect(Object.keys(pic.readings), kind).toEqual(code.readings.map((reading) => reading.id));
  }
});

test('parts: their library calls, globals and setup, and the A/D set up for the knob alone', () => {
  const parts: PartConfig[] = [
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: 'RC2' } },
    { id: 'b1', kind: 'button', name: 'button1', pins: { pin: 'RB0' } },
    { id: 'b2', kind: 'button', name: 'button2', pins: { pin: 'RB1' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'RA0' } },
    { id: 'arm', kind: 'servo', name: 'arm', pins: { signal: 'RB3' } },
    { id: 'screen', kind: 'lcd', name: 'screen', pins: {}, variant: '0x3F' },
  ];
  const { code } = generatePic(
    chart(
      [
        { id: 'dim', type: 'partAction', partId: 'led', action: 'brightness', settings: { level: 'knob1.position / 4' } },
        { id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} },
        { id: 'turn', type: 'partAction', partId: 'arm', action: 'turn', settings: { angle: 'map(knob1.position, 0, 1023, 0, 180)' } },
        { id: 't', type: 'partAction', partId: 'screen', action: 'print', settings: { text: '"Hi"', column: '0', row: '1' } },
        { id: 'n', type: 'partAction', partId: 'screen', action: 'print', settings: { text: 'count', column: '', row: '' } },
        { id: 'd', type: 'partAction', partId: 'screen', action: 'print', settings: { text: 'count / 2.0', column: '', row: '' } },
        { id: 'p', type: 'partAction', partId: 'screen', action: 'print', settings: { text: 'button1.pressed or button2.pressed', column: '', row: '' } },
      ],
      { variables: [{ name: 'count', type: 'whole', initial: '0' }] },
    ),
    parts,
    { pins, chip: 'pic16f877a' },
  );
  expect(code).toContain('const unsigned char arm = PIN_RB3;  // arm\'s signal pin\nconst unsigned char screen = 0x3F;  // screen\'s I2C address\n');
  // The buttons share one line for PORTB's pull-ups.
  expect(code).toContain(`void setup(void) {
  ADCON1 = 0x8E;  // AN0 analog, right justified; the rest digital
  TRISC2 = 0;  // lamp's pin is an output
  nRBPU = 0;  // PORTB's pull-ups, for buttons
  servo_attach(arm);
  lcd_init(screen);
}`);
  expect(loopBody(code)).toEqual([
    'analog_write(PIN_RC2, analog_read(0) / 4);',
    // Its brightness was set, so PWM has the pin: on is full brightness.
    'analog_write(PIN_RC2, 255);',
    'servo_write(arm, map(analog_read(0), 0, 1023, 0, 180));',
    'lcd_set_cursor(screen, 0, 1);',
    'lcd_print_text(screen, "Hi");',
    'lcd_print_number(screen, count);',
    'lcd_print_decimal(screen, count / 2.0);',
    'lcd_print_number(screen, RB0 == LOW || RB1 == LOW);',
  ]);
});

// Roadmap week 77.
test('a light sensor: its level from Enki’s library on AO’s A/D channel, set up as analog, and DO an input bit', () => {
  const parts: PartConfig[] = [{ id: 'light', kind: 'lightSensor', name: 'light1', pins: { do: 'RB0', ao: 'RA1' }, value: 500 }];
  const loop: Block[] = [
    { id: 'if', type: 'if', condition: 'light1.dark', then: [{ id: 'on', type: 'writePin', pin: 'RD0', level: 'HIGH' }], else: [] },
    { id: 'quarter', type: 'delay', milliseconds: 'light1.level / 4' },
  ];
  const { code } = generatePic(chart(loop), parts, { pins, chip: 'pic16f877a' });
  expect(code).toContain(`void setup(void) {
  ADCON1 = 0x84;  // AN0, AN1 and AN3 analog, right justified; the rest digital
  TRISB0 = 1;  // light1's DO is an input, HIGH while it's dark
  TRISD0 = 0;  // RD0 is an output
}`);
  expect(loopBody(code)).toEqual(['if (RB0 == HIGH) {', '  RD0 = HIGH;', '}', 'delay(light_level(1) / 4);']);
  // The PIC16F84A has no A/D converter, so it can't read the light, nor have the sensor at all.
  const onF84a = picProblems(chart(loop), [{ ...parts[0], pins: { do: 'RB0', ao: 'RB1' } }], BOARDS.pic16f84a.pins, 'pic16f84a');
  expect(onF84a.get('if')).toBe('The PIC16F84A has no A/D converter');
});

test('expressions: digitalRead reads the pin’s bit, analogRead its A/D channel, and random(n) is random(0, n)', () => {
  const { code } = generatePic(
    chart([{ id: 'w', type: 'while', condition: 'digitalRead(RB2) == HIGH and analogRead(RE0) > random(6)', body: [] }]),
    [],
    { pins, chip: 'pic16f877a' },
  );
  expect(loopBody(code)).toEqual(['while (RB2 == HIGH && analog_read(5) > random(0, 6)) {', '}']);
  expect(code).toContain('ADCON1 = 0x89;  // AN0, AN1, AN2, AN3, AN4 and AN5 analog, right justified; the rest digital');
});

test('on the PIC16F84A: its own header and configuration word, and no A/D to set up', () => {
  const { code } = generatePic(chart([{ id: 'a', type: 'writePin', pin: 'RB0', level: 'HIGH' }]), [], {
    pins: BOARDS.pic16f84a.pins,
    chip: 'pic16f84a',
  });
  expect(code).toContain('#include <pic16f84a.h>\n#include <enki.h>\n');
  expect(code).toContain('config = _XT_OSC & _WDT_OFF & _PWRTE_ON;');
  expect(code).toContain('void setup(void) {\n  TRISB0 = 0;  // RB0 is an output\n}');
});

test('on the PIC18F4550: its own header and configuration, outputs through the latch, and its ADCON1 settings', () => {
  const parts: PartConfig[] = [
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: 'RD0' } },
    { id: 'button', kind: 'button', name: 'button', pins: { pin: 'RB2' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'RA2' } },
  ];
  const { code } = generatePic(
    chart([
      { id: 'a', type: 'writePin', pin: 'RB0', level: 'HIGH' },
      { id: 'b', type: 'if', condition: 'button.pressed and knob.position > 500', then: [], else: [] },
      { id: 'c', type: 'partAction', partId: 'led', action: 'on', settings: {} },
    ]),
    parts,
    { pins: BOARDS.pic18f4550.pins, chip: 'pic18f4550' },
  );
  expect(code).toContain('#include <pic18f4550.h>\n#include <enki.h>\n');
  expect(code).toContain('#pragma config FOSC = XT_XT, WDT = OFF, LVP = OFF, PBADEN = OFF, XINST = OFF\n');
  // PCFG makes AN0 to AN2 analog together.
  expect(code).toContain(`void setup(void) {
  ADCON1 = 0x0C;  // AN0, AN1 and AN2 analog; the rest digital
  TRISD0 = 0;  // lamp's pin is an output
  nRBPU = 0;  // PORTB's pull-ups, for buttons
  TRISB0 = 0;  // RB0 is an output
}`);
  // Pins read through the port and are written through the latch.
  expect(loopBody(code)).toEqual(['LATB0 = HIGH;', 'if (RB2 == LOW && analog_read(2) > 500) {', '}', 'LATD0 = HIGH;']);

  const digital = generatePic(chart([{ id: 'a', type: 'delay', milliseconds: '1' }]), [], {
    pins: BOARDS.pic18f4550.pins,
    chip: 'pic18f4550',
  });
  expect(digital.code).toContain('ADCON1 = 0x0F;  // all pins digital');
});

test('debug mode reports each block at the chip’s debug port, and makes variables volatile', () => {
  const { code, blockIds } = generatePic(
    chart([{ id: 'w', type: 'while', condition: 'count < 3', body: [{ id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' }] }], {
      variables: [{ name: 'count', type: 'whole', initial: '0' }],
    }),
    [],
    { pins, chip: 'pic16f877a', debug: true },
  );
  expect(code).toContain('#define enki_at(block) (ENKI_BLOCK_LOW = (block) & 0xFF, ENKI_BLOCK_HIGH = (block) >> 8, ENKI_REPORT = 1)');
  expect(code).toContain('volatile long count = 0;');
  expect(blockIds).toEqual(['w', 'add']);
  expect(loopBody(code)).toEqual(['while (enki_at(0), count < 3) {', '  enki_at(1);', '  count = count + 1;', '}']);
});

test('Print starts the serial port, and the value’s type picks the function', () => {
  const { code } = generatePic(
    chart(
      [
        { id: 'a', type: 'print', text: '"Speed: "', newLine: false },
        { id: 'b', type: 'print', text: 'speed / 2', newLine: true },
        { id: 'c', type: 'print', text: 'count', newLine: true },
        { id: 'd', type: 'print', text: 'count > 2', newLine: false },
      ],
      {
        variables: [
          { name: 'count', type: 'whole', initial: '0' },
          { name: 'speed', type: 'decimal', initial: '1.5' },
        ],
      },
    ),
    [],
    { pins, chip: 'pic16f877a' },
  );
  expect(code).toContain('void setup(void) {\n  serial_begin(9600);\n  ADCON1 = 0x06;');
  expect(loopBody(code)).toEqual([
    'serial_print_text("Speed: ");',
    'serial_print_decimal(speed / 2);',
    'serial_new_line();',
    'serial_print_number(count);',
    'serial_new_line();',
    'serial_print_number(count > 2);',
  ]);
});

test('a button wired to 5 V is an input on any pin, without PORTB’s pull-ups, and reads HIGH while pressed', () => {
  const parts: PartConfig[] = [{ id: 'button', kind: 'button', name: 'button1', pins: { pin: 'RD2' }, variant: '5v' }];
  const press = chart([{ id: 'if', type: 'if', condition: 'button1.pressed', then: [{ id: 'on', type: 'writePin', pin: 'RB0', level: 'HIGH' }], else: [] }]);
  const { code } = generatePic(press, parts, { pins, chip: 'pic16f877a' });
  expect(code).toContain("  TRISD2 = 1;  // button1's pin is an input\n");
  expect(code).not.toContain('nRBPU');
  expect(loopBody(code)[0]).toBe('if (RD2 == HIGH) {');
});

test('an LCD wired to pins starts with its pins, and its address is LCD_PINS; a second one has a problem', () => {
  const wiring = { rs: 'RD0', e: 'RD1', d4: 'RD4', d5: 'RD5', d6: 'RD6', d7: 'RD7' };
  const parts: PartConfig[] = [
    { id: 'lcd', kind: 'lcd', name: 'screen', pins: wiring, variant: 'pins' },
    { id: 'other', kind: 'lcd', name: 'other', pins: { ...wiring, rs: 'RC0', e: 'RC1' }, variant: 'pins' },
  ];
  const print = (partId: string): Block => ({ id: partId, type: 'partAction', partId, action: 'clear', settings: {} });
  const { code } = generatePic(chart([print('lcd')]), parts, { pins, chip: 'pic16f877a' });
  expect(code).toContain('const unsigned char screen = LCD_PINS;  // screen is wired to pins, not I2C\n');
  expect(code).toContain('  lcd_init_pins(PIN_RD0, PIN_RD1, PIN_RD4, PIN_RD5, PIN_RD6, PIN_RD7);  // RS, E, D4 to D7\n');
  expect(loopBody(code)).toEqual(['lcd_clear(screen);']);
  const problems = picProblems(chart([print('lcd'), print('other')]), parts, pins, 'pic16f877a');
  expect(Object.fromEntries(problems)).toEqual({ other: 'On the PIC, one LCD can be wired to pins, and screen is. Put other on I2C.' });
});

test('typed: Enki’s library reads the line into serial_line, and compares it with serial_line_is', () => {
  const lcd: PartConfig = { id: 'lcd', kind: 'lcd', name: 'screen', pins: {} };
  const chart: Flowchart = {
    variables: [],
    setup: [],
    loop: [
      { id: 'off', type: 'if', condition: 'typed != "off" and typed != ""', then: [{ id: 'a', type: 'writePin', pin: 'RB0', level: 'HIGH' }], else: [] },
      { id: 'r', type: 'repeat', times: '2', body: [{ id: 'p', type: 'print', text: 'typed', newLine: false }] },
      { id: 's', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: 'typed', column: '', row: '' } },
    ],
  };
  const { code } = generatePic(chart, [lcd], { pins, chip: 'pic16f877a' });
  expect(code).toContain('void setup(void) {\n  serial_begin(9600);\n');
  expect(loopBody(code)).toEqual([
    'serial_read_line();',
    'if (!serial_line_is("off") && !serial_line_is("")) {',
    '  RB0 = HIGH;',
    '}',
    'for (long i = 2; i > 0; i--) {',
    '  serial_print_text(serial_line);',
    '  serial_read_line();',
    '}',
    'lcd_print_text(screen, serial_line);',
  ]);
});

test('typed: a number variable set to it gets the number the line starts with, from Enki’s library', () => {
  const variables: Flowchart['variables'] = [
  { name: 'count', type: 'whole', initial: '0' },
  { name: 'price', type: 'decimal', initial: '0' },
];
  const loop: Block[] = [
    { id: 'c', type: 'setVariable', variable: 'count', value: 'typed' },
    { id: 'p', type: 'setVariable', variable: 'price', value: 'typed' },
  ];
  const { code } = generatePic(chart(loop, { variables }), [], { pins, chip: 'pic16f877a' });
  expect(loopBody(code)).toEqual(['serial_read_line();', 'count = serial_line_number();', 'price = serial_line_decimal();']);
});

test('debug mode: a Wait is enki_wait, which stops when the debug port says the debugger stepped over it', () => {
  const wait = chart([{ id: 'w', type: 'delay', milliseconds: '500' }]);
  const { code } = generatePic(wait, [], { pins, chip: 'pic16f877a', debug: true });
  expect(loopBody(code)).toEqual(['enki_at(0);', 'enki_wait(500);']);
  expect(code).toContain('  while (ms && ENKI_REPORT != 2) {\n    if (micros() - start < 1000) continue;\n');
  // The PIC16F84A has no micros(): 10 ms at a time.
  const bare = generatePic(wait, [], { pins: BOARDS.pic16f84a.pins, chip: 'pic16f84a', debug: true }).code;
  expect(bare).toContain('  for (; ms >= 10 && ENKI_REPORT != 2; ms -= 10) delay(10);\n  if (ENKI_REPORT != 2) delay(ms);\n');
  expect(generatePic(wait, [], { pins, chip: 'pic16f877a' }).code).not.toContain('enki_wait');
});
