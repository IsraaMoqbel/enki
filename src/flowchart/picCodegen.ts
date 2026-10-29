import type { PartConfig } from '../parts/types';
import type { PinInfo, PinName } from '../sim/board';
import { expressionsOf, generate, mapValues, usedParts, type Dialect, type GeneratedCode } from './codegen';
import { namesIn, parseExpression, type Expression } from './expression';
import { allBlocks, type Flowchart, type VariableType } from './model';
import { PART_CODE, isQuotedText } from './partCode';
import { PIC_PART_CODE, trisBit } from './picPartCode';

// Flowcharts as C for SDCC on the PIC16F877A, with Enki's library (server/pic/include/enki.h). The code reads like
// the Arduino version: setup() and loop(), with pins written as the chip's own bits (RB0 = HIGH;).

const CONFIG = [
  '// XT oscillator for the 4 MHz crystal; the watchdog timer, brown-out reset and low-voltage programming off.',
  '__code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF;',
];

const MAIN = ['void main(void) {', '  enki_start();', '  setup();', '  while (1) loop();', '}'];

/**
 * ADCON1's PCFG settings that keep VDD and VSS as the A/D's references, by which channels they make analog (bit n for
 * AN<n>), fewest first (Register 11-2). A setting makes a whole group analog, not just the channels a flowchart reads.
 */
const PCFG: [number, number][] = [
  [0b0110, 0x00],
  [0b1110, 0x01],
  [0b0100, 0x0b],
  [0b0010, 0x1f],
  [0b1001, 0x3f],
  [0b0000, 0xff],
];

/** Turns a flowchart into C for SDCC on a PIC board with `pins`; see generateArduino. Debugging comes in week 15. */
export function generatePic(
  chart: Flowchart,
  parts: readonly PartConfig[],
  { pins }: { pins: readonly PinInfo[] },
): GeneratedCode {
  return generate(chart, parts, picDialect(chart, parts, pins));
}

function picDialect(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[]): Dialect {
  const pinsByName = new Map(pins.map((pin) => [pin.name, pin]));
  const channel = (name: string) => pinsByName.get(name)?.analogCode?.replace('AN', '') ?? name;
  const valueType = typeReader(chart, parts, pins);
  const dimmed = new Set(
    allBlocks(chart).flatMap(({ block }) =>
      block.type === 'partAction' && block.action === 'brightness' ? [block.partId] : [],
    ),
  );
  const analog = analogUse(chart, parts, pins);
  return {
    codePart: (part) => ({ ...part, analogPins: mapValues(part.pins, channel) }),
    declarations: (used) => [
      ['#include <pic16f877a.h>', '#include <enki.h>'],
      CONFIG,
      used.flatMap((part) => PIC_PART_CODE[part.kind].globals?.(part) ?? []),
    ],
    types: { whole: 'long', decimal: 'float', boolean: 'bool' },
    helpers: () => [],
    setupHeader: 'void setup(void)',
    loopHeader: 'void loop(void)',
    setup: (used, outputPins) => {
      const analogChannels = [0, 1, 2, 3, 4, 5, 6, 7].filter((n) => analog.mask & (1 << n)).map((n) => `AN${n}`);
      const value = `0x${(0x80 | analog.pcfg).toString(16).toUpperCase()}`;
      const adcon1 = analogChannels.length
        ? `ADCON1 = ${value};  // ${listed(analogChannels)} analog, right justified; the rest digital`
        : 'ADCON1 = 0x06;  // PORTA and PORTE digital';
      const partSetup = used.flatMap((part) => PIC_PART_CODE[part.kind].setup?.(part) ?? []);
      return [adcon1, ...new Set(partSetup), ...outputPins.map((pin) => `${trisBit(pin)} = 0;  // ${pin} is an output`)];
    },
    footer: [MAIN],
    name: (name) => name,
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
    writePin: (pin, level) => `${pin} = ${level};`,
    delay: (milliseconds) => `delay(${milliseconds});`,
    partAction: (part, id, values, typed) => {
      const types: Record<string, VariableType | 'text'> = {};
      for (const [id, text] of Object.entries(typed)) types[id] = isQuotedText(text) ? 'text' : valueType(text);
      return PIC_PART_CODE[part.kind].actions[id]?.(part, values, { types, dimmed: dimmed.has(part.id) });
    },
  };
}

/** "AN0", "AN0 and AN1", "AN0, AN1 and AN3". */
function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Works out the kind of value an expression typed in a block gives, as C would: a decimal makes arithmetic decimal. */
function typeReader(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[]) {
  const variables = new Map(chart.variables.map((v) => [v.name, v.type]));
  const partsByName = new Map(parts.map((part) => [part.name, part]));
  const pinNames = new Set(pins.map((pin) => pin.name));
  const typeOf = (e: Expression): VariableType => {
    switch (e.kind) {
      case 'number':
        return e.text.includes('.') ? 'decimal' : 'whole';
      case 'boolean':
        return 'boolean';
      case 'name': {
        if (variables.has(e.name)) return variables.get(e.name)!;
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
  return (text: string): VariableType => {
    const parsed = parseExpression(text);
    return parsed.ok ? typeOf(parsed.expression) : 'whole';
  };
}

/**
 * The A/D channels a flowchart reads (potentiometers and analogRead), the ADCON1 PCFG setting that makes the fewest
 * pins analog for them, and the channels that setting makes analog.
 */
function analogUse(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[]) {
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
  const [pcfg, mask] = PCFG.find(([, channels]) => (channels & wanted) === wanted)!;
  return { wanted, pcfg, mask, channelOf };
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
 * What stops a flowchart working on a PIC as it does on an Arduino, by block id: a pin used digitally that the A/D's
 * setting makes analog, and brightness on RC1 alongside a servo, which both need CCP2.
 */
export function picProblems(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[]): Map<string, string> {
  const problems = new Map<string, string>();
  const analog = analogUse(chart, parts, pins);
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
  const servo = parts.some((part) => part.kind === 'servo' && used.has(part.id));

  for (const { block } of allBlocks(chart)) {
    const digitalPins: PinName[] = [];
    if (block.type === 'writePin') digitalPins.push(block.pin);
    if (block.type === 'partAction') {
      const part = partsById.get(block.partId);
      if (part && part.kind !== 'potentiometer') digitalPins.push(...Object.values(part.pins));
      if (part && block.action === 'brightness' && part.pins.pin === 'RC1' && servo) {
        problems.set(block.id, 'On the PIC, servos and brightness on RC1 both need CCP2. Move the LED to RC2.');
        continue;
      }
    }
    for (const text of expressionsOf(block)) {
      const parsed = parseExpression(text);
      if (!parsed.ok) continue;
      for (const name of namesIn(parsed.expression).names) {
        const part = partsByName.get(name.split('.')[0]);
        if (name.includes('.') && part && part.kind !== 'potentiometer') digitalPins.push(...Object.values(part.pins));
        else if (!name.includes('.')) digitalPins.push(name);
      }
    }
    const pin = digitalPins.find(madeAnalog);
    if (pin) problems.set(block.id, analogProblem(pin));
  }
  return problems;
}
