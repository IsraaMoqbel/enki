import type { PicBoardId } from '../../shared/compileApi';
import { usesI2c, wiredToPins } from '../parts/lcd';
import { isWired } from '../parts/partTypes';
import type { PartConfig } from '../parts/types';
import { SKIP_WAIT, type PinInfo, type PinName } from '../sim/board';
import { TYPED, expressionsOf, generate, mapValues, usedParts, usesSerial, type Dialect, type GeneratedCode } from './codegen';
import { namesIn, parseExpression, type Expression } from './expression';
import { allBlocks, type Block, type Flowchart, type VariableType } from './model';
import { PART_CODE, isQuotedText } from './partCode';
import { PIC_PART_CODE, trisBit } from './picPartCode';

// Flowcharts as C for SDCC on the PIC boards, with Enki's library (server/pic/include/enki.h). The code reads like the
// Arduino version: setup() and loop(), with pins written as the chip's own bits (RB0 = HIGH; or LATB0 = HIGH;).

/** What the code generator and checks need to know about each PIC chip. */
interface PicChip {
  name: string;
  header: string;
  /** The configuration bits, with a comment. */
  config: string[];
  timer1: boolean;
  i2c: boolean;
  /** Whether Enki's LCD code fits in the chip's RAM. */
  lcd: boolean;
  /**
   * The A/D's ADCON1 settings that keep VDD and VSS as its references, fewest analog channels first: the value, and
   * the channels it makes analog (bit n for AN<n>). A setting makes a group analog, not just the channels a flowchart
   * reads. `comment` says what a setting does, by the channels it makes analog. Null on a chip without an A/D.
   */
  adc: { settings: [number, number][]; comment: (analog: string[]) => string } | null;
  /** The bit that sets a pin's output: the port bit on a PIC16 (RB0), the output latch on a PIC18 (LATB0). */
  output: (pin: PinName) => string;
}

const CHIPS: Record<PicBoardId, PicChip> = {
  pic16f877a: {
    name: 'PIC16F877A',
    header: '#include <pic16f877a.h>',
    config: [
      '// XT oscillator for the 4 MHz crystal; the watchdog timer, brown-out reset and low-voltage programming off.',
      '__code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF;',
    ],
    timer1: true,
    i2c: true,
    lcd: true,
    // Register 11-2: PCFG in the low four bits, and ADFM (bit 7) right justifies the result.
    adc: {
      settings: [
        [0x06, 0x00],
        [0x8e, 0x01],
        [0x84, 0x0b],
        [0x82, 0x1f],
        [0x89, 0x3f],
        [0x80, 0xff],
      ],
      comment: (analog) =>
        analog.length ? `${listed(analog)} analog, right justified; the rest digital` : 'PORTA and PORTE digital',
    },
    output: (pin) => pin,
  },
  pic16f84a: {
    name: 'PIC16F84A',
    header: '#include <pic16f84a.h>',
    config: [
      '// XT oscillator for the 4 MHz crystal, and the watchdog timer off.',
      '__code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON;',
    ],
    timer1: false,
    i2c: false,
    lcd: false,
    adc: null,
    output: (pin) => pin,
  },
  pic18f4550: {
    name: 'PIC18F4550',
    header: '#include <pic18f4550.h>',
    config: [
      '// XT oscillator for the 4 MHz crystal; the watchdog timer, low-voltage programming, PORTB\'s analog inputs and the',
      '// extended instruction set off.',
      '#pragma config FOSC = XT_XT, WDT = OFF, LVP = OFF, PBADEN = OFF, XINST = OFF',
    ],
    timer1: true,
    i2c: true,
    lcd: true,
    // Register 21-2: PCFG makes AN0 up to some channel analog; analog_read() right justifies the result, in ADCON2.
    adc: {
      settings: [0x0f, 0x0e, 0x0d, 0x0c, 0x0b, 0x0a, 0x09, 0x08, 0x07].map((pcfg): [number, number] => [pcfg, (1 << (15 - pcfg)) - 1]),
      comment: (analog) => (analog.length ? `${listed(analog)} analog; the rest digital` : 'all pins digital'),
    },
    // Writing a PIC18's port bit reads the whole port and writes it back to the latch; the latch is written alone.
    output: (pin) => `LAT${pin.slice(1)}`,
  },
};

const MAIN = ['void main(void) {', '  enki_start();', '  setup();', '  while (1) loop();', '}'];

/** The serial port's print for each kind of value; whole numbers and true/false print as numbers, as in Arduino. */
const SERIAL_PRINT: Partial<Record<VariableType | 'text', string>> = { text: 'serial_print_text', decimal: 'serial_print_decimal' };

// In debug mode the program reports each block before it runs, at the chip's debug port: three unimplemented
// registers that a real chip ignores and the simulator watches (see picBoard.ts).
const DEBUG_REPORT = [
  '// Enki\'s debugger: reports which block runs next. Not part of your program.',
  '#define enki_at(block) (ENKI_BLOCK_LOW = (block) & 0xFF, ENKI_BLOCK_HIGH = (block) >> 8, ENKI_REPORT = 1)',
];

// In debug mode a Wait is delay() with a check: the debug port's third address reads SKIP_WAIT (a real chip's reads 0)
// when the debugger steps over it, until the next report.
const DEBUG_WAIT = [
  '// Enki\'s debugger: waits as delay() does, but stops when the debugger steps over the Wait. Not part of your program.',
  'void enki_wait(unsigned long ms) {',
  '  unsigned long start = micros();',
  `  while (ms && ENKI_REPORT != ${SKIP_WAIT}) {`,
  '    if (micros() - start < 1000) continue;',
  '    start += 1000;',
  '    ms--;',
  '  }',
  '}',
];
// Without Timer1 there's no micros(), so it waits 10 ms at a time.
const DEBUG_WAIT_NO_TIMER1 = [
  '// Enki\'s debugger: waits as delay() does, but stops when the debugger steps over the Wait. Not part of your program.',
  'void enki_wait(unsigned long ms) {',
  `  for (; ms >= 10 && ENKI_REPORT != ${SKIP_WAIT}; ms -= 10) delay(10);`,
  `  if (ENKI_REPORT != ${SKIP_WAIT}) delay(ms);`,
  '}',
];

/** Turns a flowchart into C for SDCC on the PIC board `chip`, with its `pins`; see generateArduino. */
export function generatePic(
  chart: Flowchart,
  parts: readonly PartConfig[],
  { pins, chip, debug = false }: { pins: readonly PinInfo[]; chip: PicBoardId; debug?: boolean },
): GeneratedCode {
  const wired = parts.filter(isWired);
  return generate(chart, wired, picDialect(chart, wired, pins, chip), debug);
}

function picDialect(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[], chip: PicBoardId): Dialect {
  const pinsByName = new Map(pins.map((pin) => [pin.name, pin]));
  const channel = (name: string) => pinsByName.get(name)?.analogCode?.replace('AN', '') ?? name;
  const valueType = typeReader(chart, parts, pins);
  const dimmed = new Set(
    allBlocks(chart).flatMap(({ block }) =>
      block.type === 'partAction' && block.action === 'brightness' ? [block.partId] : [],
    ),
  );
  const { adc, output } = CHIPS[chip];
  const analog = analogUse(chart, parts, pins, chip);
  return {
    codePart: (part) => ({ ...part, analogPins: mapValues(part.pins, channel) }),
    declarations: (used, debug) => [
      [CHIPS[chip].header, '#include <enki.h>'],
      CHIPS[chip].config,
      debug ? DEBUG_REPORT : [],
      used.flatMap((part) => PIC_PART_CODE[part.kind].globals?.(part) ?? []),
    ],
    types: { whole: 'long', decimal: 'float', boolean: 'bool' },
    helpers: () => [],
    setupHeader: 'void setup(void)',
    loopHeader: 'void loop(void)',
    setup: (used, outputPins, chart) => {
      const analogChannels = [0, 1, 2, 3, 4, 5, 6, 7].filter((n) => analog.mask & (1 << n)).map((n) => `AN${n}`);
      const value = `0x${analog.adcon1.toString(16).toUpperCase().padStart(2, '0')}`;
      // A chip with an A/D starts with PORTA analog.
      const adcon1 = adc ? [`ADCON1 = ${value};  // ${adc.comment(analogChannels)}`] : [];
      const partSetup = used.flatMap((part) => PIC_PART_CODE[part.kind].setup?.(part) ?? []);
      const outputs = outputPins.map((pin) => `${trisBit(pin)} = 0;  // ${pin} is an output`);
      const serial = usesSerial(chart) ? ['serial_begin(9600);'] : [];
      return [...serial, ...adcon1, ...new Set(partSetup), ...outputs];
    },
    footer: [MAIN],
    // Enki's library keeps the line typed in serial_line.
    name: (name) => (name === TYPED ? 'serial_line' : name),
    call: (name, args, print) => {
      const [first] = args;
      const pin = first?.kind === 'name' && pinsByName.has(first.name) ? first.name : undefined;
      // A pin reads as its port bit, and the A/D reads it by channel.
      if (name === 'digitalRead' && pin) return pin;
      if (name === 'analogRead' && pin) return `analog_read(${channel(pin)})`;
      if (name === 'analogRead' && args.length === 1) return `analog_read(${print(first)})`;
      if (name === 'random' && args.length === 1) return `random(0, ${print(first)})`;
      return undefined;
    },
    reading: (part, id) => PIC_PART_CODE[part.kind].readings[id]?.(part),
    writePin: (pin, level) => `${output(pin)} = ${level};`,
    delay: (milliseconds) => `delay(${milliseconds});`,
    debugWait: { call: (milliseconds) => `enki_wait(${milliseconds});`, helper: CHIPS[chip].timer1 ? DEBUG_WAIT : DEBUG_WAIT_NO_TIMER1 },
    // C has no print that takes any type, so the value's type picks the function.
    print: (value, typed, newLine) => [
      `${SERIAL_PRINT[isQuotedText(typed) ? 'text' : valueType(typed)] ?? 'serial_print_number'}(${value});`,
      ...(newLine ? ['serial_new_line();'] : []),
    ],
    typedDeclarations: [],
    readTyped: 'serial_read_line();',
    typedIs: (text, equal) => ({ code: `${equal ? '' : '!'}serial_line_is(${text})` }),
    report: (index) => `enki_at(${index})`,
    partAction: (part, id, values, typed) => {
      const types: Record<string, VariableType | 'text'> = {};
      for (const [id, text] of Object.entries(typed)) types[id] = isQuotedText(text) ? 'text' : valueType(text);
      return PIC_PART_CODE[part.kind].actions[id]?.(part, values, { types, dimmed: dimmed.has(part.id), output });
    },
  };
}

/** "AN0", "AN0 and AN1", "AN0, AN1 and AN3". */
function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * Works out the kind of value an expression typed in a block gives, as C would: a decimal makes arithmetic decimal.
 * `typed` is text.
 */
function typeReader(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[]) {
  const variables = new Map(chart.variables.map((v) => [v.name, v.type]));
  const partsByName = new Map(parts.map((part) => [part.name, part]));
  const pinNames = new Set(pins.map((pin) => pin.name));
  const typeOf = (e: Expression): VariableType | 'text' => {
    switch (e.kind) {
      case 'number':
        return e.text.includes('.') ? 'decimal' : 'whole';
      case 'boolean':
        return 'boolean';
      case 'text':
        return 'text';
      case 'name': {
        if (variables.has(e.name)) return variables.get(e.name)!;
        if (e.name === TYPED) return 'text';
        if (pinNames.has(e.name) || !e.name.includes('.')) return 'whole';
        const [partName, readingId] = e.name.split('.');
        const part = partsByName.get(partName);
        return (part && PART_CODE[part.kind].readings.find((r) => r.id === readingId)?.type) ?? 'whole';
      }
      case 'call':
        // min, max, abs and constrain are macros, so a decimal argument gives a decimal.
        return ['min', 'max', 'abs', 'constrain'].includes(e.name) && e.args.some((arg) => typeOf(arg) === 'decimal')
          ? 'decimal'
          : 'whole';
      case 'unary':
        return e.operator === '!' ? 'boolean' : typeOf(e.operand) === 'decimal' ? 'decimal' : 'whole';
      case 'binary':
        if (!['+', '-', '*', '/', '%'].includes(e.operator)) return 'boolean';
        return typeOf(e.left) === 'decimal' || typeOf(e.right) === 'decimal' ? 'decimal' : 'whole';
    }
  };
  return (text: string): VariableType | 'text' => {
    const parsed = parseExpression(text);
    return parsed.ok ? typeOf(parsed.expression) : 'whole';
  };
}

/**
 * The A/D channels a flowchart reads (potentiometers and analogRead), the ADCON1 setting that makes the fewest pins
 * analog for them, and the channels that setting makes analog.
 */
function analogUse(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[], chip: PicBoardId) {
  const pinsByName = new Map(pins.map((pin) => [pin.name, pin]));
  const channelOf = (name: string) => {
    const code = pinsByName.get(name)?.analogCode;
    return code ? Number(code.replace('AN', '')) : undefined;
  };
  const used = usedParts(chart, parts);
  let wanted = 0;
  for (const part of parts) {
    const channel = part.kind === 'potentiometer' && used.has(part.id) ? channelOf(part.pins.pin) : undefined;
    if (channel !== undefined) wanted |= 1 << channel;
  }
  for (const expression of allExpressions(chart)) {
    for (const call of callsIn(expression)) {
      const [first] = call.args;
      const channel = call.name === 'analogRead' && first?.kind === 'name' ? channelOf(first.name) : undefined;
      if (channel !== undefined) wanted |= 1 << channel;
    }
  }
  // A chip without an A/D has no analog pins, so no channel is wanted.
  const settings = CHIPS[chip].adc?.settings ?? [[0, 0]];
  const [adcon1, mask] = settings.find(([, channels]) => (channels & wanted) === wanted)!;
  return { wanted, adcon1, mask, channelOf };
}

function allExpressions(chart: Flowchart): Expression[] {
  return allBlocks(chart).flatMap(({ block }) =>
    expressionsOf(block).flatMap((text) => {
      const parsed = parseExpression(text);
      return parsed.ok ? [parsed.expression] : [];
    }),
  );
}

function callsIn(expression: Expression): Extract<Expression, { kind: 'call' }>[] {
  const calls: Extract<Expression, { kind: 'call' }>[] = [];
  const visit = (e: Expression) => {
    if (e.kind === 'call') {
      calls.push(e);
      e.args.forEach(visit);
    } else if (e.kind === 'unary') visit(e.operand);
    else if (e.kind === 'binary') {
      visit(e.left);
      visit(e.right);
    }
  };
  visit(expression);
  return calls;
}

/**
 * What stops a flowchart working on a PIC as it does on an Arduino, by block id: a part or function the chip has no
 * peripheral for, a pin used digitally that the A/D's setting makes analog (or that's read as analog too, as an
 * Arduino can), brightness on RC1 alongside a servo, which both need CCP2, and a second LCD wired to pins, as Enki's
 * library keeps one LCD's pins.
 */
export function picProblems(
  chart: Flowchart,
  parts: readonly PartConfig[],
  pins: readonly PinInfo[],
  chip: PicBoardId,
): Map<string, string> {
  const problems = new Map<string, string>();
  const { name, timer1, adc, i2c, lcd } = CHIPS[chip];
  const missing = (block: Block): string | undefined => {
    const kinds = new Set<string>();
    if (block.type === 'partAction') {
      const part = parts.find((p) => p.id === block.partId);
      kinds.add(part && usesI2c(part) ? 'i2c' : (part?.kind ?? ''));
    }
    for (const text of expressionsOf(block)) {
      const parsed = parseExpression(text);
      if (!parsed.ok) continue;
      const found = namesIn(parsed.expression);
      for (const reading of found.names.filter((n) => n.includes('.'))) kinds.add(parts.find((part) => part.name === reading.split('.')[0])?.kind ?? '');
      for (const call of found.calls) kinds.add(call.name);
    }
    if (!timer1 && kinds.has('servo')) return `The ${name} has no Timer1, which servos need`;
    if (!timer1 && kinds.has('ultrasonic')) return `The ${name} has no Timer1, which distance readings need`;
    if (!timer1 && kinds.has('millis')) return `The ${name} has no Timer1, which millis() needs`;
    if (!adc && (kinds.has('potentiometer') || kinds.has('analogRead'))) return `The ${name} has no A/D converter`;
    if (!lcd && (kinds.has('lcd') || kinds.has('i2c'))) return `The ${name} has too little RAM for an LCD`;
    if (!i2c && kinds.has('i2c')) return `The ${name} has no I2C, which the LCD needs. Wire it to 6 pins instead.`;
    return undefined;
  };
  for (const { block } of allBlocks(chart)) {
    const problem = missing(block);
    if (problem) problems.set(block.id, problem);
  }
  const analog = analogUse(chart, parts, pins, chip);
  const partsById = new Map(parts.map((part) => [part.id, part]));
  const partsByName = new Map(parts.map((part) => [part.name, part]));
  const used = usedParts(chart, parts);
  const analogChannels = [0, 1, 2, 3, 4, 5, 6, 7].filter((n) => analog.wanted & (1 << n)).map((n) => `AN${n}`);
  const madeAnalog = (pin: PinName) => {
    const channel = analog.channelOf(pin);
    return channel !== undefined && analog.mask & (1 << channel) && !(analog.wanted & (1 << channel));
  };
  const analogProblem = (pin: PinName) =>
    `${pin} is analog on the PIC while ${listed(analogChannels)} ${analogChannels.length > 1 ? 'are' : 'is'} read: ` +
    'the A/D makes a group of pins analog together. Use another pin.';
  const readAsAnalog = (pin: PinName) => {
    const channel = analog.channelOf(pin);
    return channel !== undefined && (analog.wanted & (1 << channel)) !== 0;
  };
  const servo = parts.some((part) => part.kind === 'servo' && used.has(part.id));
  // Enki's library keeps one LCD's pins.
  const [pinLcd, ...morePinLcds] = parts.filter((part) => wiredToPins(part) && used.has(part.id));

  for (const { block } of allBlocks(chart)) {
    const digitalPins: PinName[] = [];
    if (block.type === 'writePin') digitalPins.push(block.pin);
    if (block.type === 'partAction') {
      const part = partsById.get(block.partId);
      if (part && part.kind !== 'potentiometer') digitalPins.push(...Object.values(part.pins));
      if (part && block.action === 'brightness' && part.pins.pin === 'RC1' && servo && !problems.has(block.id)) {
        problems.set(block.id, 'On the PIC, servos and brightness on RC1 both need CCP2. Move the LED to RC2.');
        continue;
      }
      if (part && morePinLcds.includes(part) && !problems.has(block.id)) {
        problems.set(block.id, `On the PIC, one LCD can be wired to pins, and ${pinLcd.name} is. Put ${part.name} on I2C.`);
        continue;
      }
    }
    const readBothWays: PinName[] = [];
    for (const text of expressionsOf(block)) {
      const parsed = parseExpression(text);
      if (!parsed.ok) continue;
      for (const name of namesIn(parsed.expression).names) {
        const part = partsByName.get(name.split('.')[0]);
        if (name.includes('.') && part && part.kind !== 'potentiometer') digitalPins.push(...Object.values(part.pins));
        else if (!name.includes('.')) digitalPins.push(name);
      }
      for (const call of callsIn(parsed.expression)) {
        const [first] = call.args;
        if (call.name === 'digitalRead' && first?.kind === 'name' && readAsAnalog(first.name)) readBothWays.push(first.name);
      }
    }
    const pin = digitalPins.find(madeAnalog);
    if (pin && !problems.has(block.id)) problems.set(block.id, analogProblem(pin));
    if (readBothWays.length && !problems.has(block.id)) {
      problems.set(
        block.id,
        `On the PIC, ${readBothWays[0]} can’t be read both ways: reading its voltage makes it analog, and digitalRead ` +
          'reads an analog pin as LOW.',
      );
    }
  }
  return problems;
}
