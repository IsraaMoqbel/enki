import type { PartConfig } from '../parts/types';
import type { PinInfo } from '../sim/board';
import { namesIn, parseExpression, type BinaryOperator, type Expression } from './expression';
import { allBlocks, type Block, type Flowchart, type Variable } from './model';
import { PART_CODE, isQuotedText, type CodePart } from './partCode';

export interface GeneratedCode {
  code: string;
  /** The line (from 1) where each block's code starts, by block id. */
  lines: Map<string, number>;
  /** In debug mode, the block id for each number the program reports (see DEBUG_REPORT). */
  blockIds: string[];
}

// In debug mode the program reports each block before it runs, so the simulator can highlight it and pause there.
// The number goes in the general-purpose I/O registers, which the Arduino core doesn't use (see avrBoard.ts).
// Variables are volatile so that every change is in memory, where the debugger reads them.
const DEBUG_REPORT = `// Enki's debugger: reports which block runs next. Not part of your program.
#define enkiAt(block) (GPIOR1 = (block) & 0xFF, GPIOR2 = (block) >> 8, GPIOR0 = 1)`;

const C_TYPES: Record<Variable['type'], string> = { whole: 'long', decimal: 'float', boolean: 'bool' };

// As in C: higher binds tighter. Matches the parser's table.
const PRECEDENCE: Record<BinaryOperator, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
};
const UNARY_PRECEDENCE = 7;

// Repeat blocks count with these, innermost last, skipping any that a variable already uses.
const COUNTER_NAMES = ['i', 'j', 'k', 'm', 'n'];

/**
 * Turns a flowchart into an Arduino sketch. Expects a chart without problems (see validateChart); anything it can't
 * read is written out as typed, so the compiler reports it. `debug` adds block reports for the debugger. `pins` are
 * the board's, for boards whose code numbers pins differently from their names (bare chips); without them, pin
 * names are used as they are, which suits Arduino boards.
 */
export function generateArduino(
  chart: Flowchart,
  parts: readonly PartConfig[],
  { debug = false, pins = [] as readonly PinInfo[] } = {},
): GeneratedCode {
  // Pins are named as Arduino code refers to them on this board: PB3 is 3 on the ATtiny85, and A3 in analogRead.
  const pinsByName = new Map(pins.map((pin) => [pin.name, pin]));
  const pinCode = (name: string) => pinsByName.get(name)?.code ?? name;
  const analogCode = (name: string) => pinsByName.get(name)?.analogCode ?? pinCode(name);
  const toCodePart = (part: PartConfig): CodePart => ({
    ...part,
    pins: mapValues(part.pins, pinCode),
    analogPins: mapValues(part.pins, analogCode),
  });

  const partsById = new Map(parts.map((part) => [part.id, toCodePart(part)]));
  const partsByName = new Map([...partsById.values()].map((part) => [part.name, part]));
  const variableNames = new Set(chart.variables.map((variable) => variable.name));
  const counters = COUNTER_NAMES.filter((name) => !variableNames.has(name));

  // Parts the flowchart uses, in project order: only their libraries, objects and setup go in the sketch.
  const usedIds = new Set<string>();
  for (const { block } of allBlocks(chart)) {
    if (block.type === 'partAction') usedIds.add(block.partId);
    for (const text of expressionsOf(block)) {
      const parsed = parseExpression(text);
      if (!parsed.ok) continue;
      for (const name of namesIn(parsed.expression).names) {
        const part = partsByName.get(name.split('.')[0]);
        if (name.includes('.') && part) usedIds.add(part.id);
      }
    }
  }
  const used = [...partsById.values()].filter((part) => usedIds.has(part.id));

  const expression = (text: string): string => {
    const parsed = parseExpression(text);
    return parsed.ok ? print(parsed.expression, 0) : text.trim();
  };
  const print = (e: Expression, outer: number): string => {
    switch (e.kind) {
      case 'number':
        return e.text;
      case 'boolean':
        return String(e.value);
      case 'name': {
        if (!e.name.includes('.')) return pinCode(e.name);
        const [partName, readingId] = e.name.split('.');
        const part = partsByName.get(partName);
        const reading = part && PART_CODE[part.kind].readings.find((r) => r.id === readingId);
        if (!part || !reading) return e.name;
        const code = reading.code(part);
        return reading.precedence !== undefined && reading.precedence < outer ? `(${code})` : code;
      }
      case 'call': {
        // A pin in analogRead takes its analog name.
        const [first] = e.args;
        if (e.name === 'analogRead' && e.args.length === 1 && first.kind === 'name' && pinsByName.has(first.name)) {
          return `analogRead(${analogCode(first.name)})`;
        }
        return `${e.name}(${e.args.map((arg) => print(arg, 0)).join(', ')})`;
      }
      case 'unary': {
        const operand = print(e.operand, UNARY_PRECEDENCE);
        // "- -x" must not become "--x".
        return `${e.operator}${e.operator === '-' && operand.startsWith('-') ? ' ' : ''}${operand}`;
      }
      case 'binary': {
        const precedence = PRECEDENCE[e.operator];
        // Operators group left to right, so a right operand of equal precedence needs parentheses: a - (b - c).
        const text = `${print(e.left, precedence)} ${e.operator} ${print(e.right, precedence + 1)}`;
        return precedence < outer ? `(${text})` : text;
      }
    }
  };

  const out: string[] = [];
  const lines = new Map<string, number>();
  const blockIds: string[] = [];
  const write = (depth: number, line: string) => out.push(line ? '  '.repeat(depth) + line : '');

  const writeBlocks = (blocks: Block[], depth: number, repeatDepth: number) => {
    for (const block of blocks) {
      // Loops report inside their condition, so the debugger sees every check, not just the first.
      const report = debug ? `enkiAt(${blockIds.push(block.id) - 1})` : '';
      const isLoop = block.type === 'repeat' || block.type === 'while';
      if (report && !isLoop) write(depth, `${report};`);
      lines.set(block.id, out.length + 1);
      writeBlock(block, depth, repeatDepth, report ? `${report}, ` : '');
    }
  };
  const writeBody = (header: string, blocks: Block[], depth: number, repeatDepth: number) => {
    write(depth, `${header} {`);
    writeBlocks(blocks, depth + 1, repeatDepth);
    write(depth, '}');
  };
  const writeBlock = (block: Block, depth: number, repeatDepth: number, loopReport: string) => {
    switch (block.type) {
      case 'writePin':
        return write(depth, `digitalWrite(${pinCode(block.pin)}, ${block.level});`);
      case 'delay':
        return write(depth, `delay(${expression(block.milliseconds)});`);
      case 'setVariable':
        return write(depth, `${block.variable} = ${expression(block.value)};`);
      case 'if':
        write(depth, `if (${expression(block.condition)}) {`);
        writeBlocks(block.then, depth + 1, repeatDepth);
        if (block.else.length) {
          write(depth, '} else {');
          writeBlocks(block.else, depth + 1, repeatDepth);
        }
        return write(depth, '}');
      case 'repeat': {
        const counter = counters[repeatDepth] ?? `count${repeatDepth + 1}`;
        const header = `for (long ${counter} = 0; ${loopReport}${counter} < ${expression(block.times)}; ${counter}++)`;
        return writeBody(header, block.body, depth, repeatDepth + 1);
      }
      case 'while':
        return writeBody(`while (${loopReport}${expression(block.condition)})`, block.body, depth, repeatDepth);
      case 'partAction': {
        const part = partsById.get(block.partId);
        const action = part && PART_CODE[part.kind].actions.find((a) => a.id === block.action);
        if (!part || !action) return write(depth, '// (a block for a part that is no longer in the project)');
        const values = Object.fromEntries(
          action.settings.map((setting) => {
            const text = block.settings[setting.id] ?? '';
            if (!text.trim()) return [setting.id, ''];
            return [setting.id, setting.kind === 'text' && isQuotedText(text) ? text.trim() : expression(text)];
          }),
        );
        for (const line of action.code(part, values)) write(depth, line);
        return;
      }
    }
  };

  write(0, '// Made from a flowchart in Enki. Edits here don’t change the flowchart.');
  const includes = [...new Set(used.flatMap((part) => PART_CODE[part.kind].includes ?? []))];
  if (includes.length) {
    write(0, '');
    for (const include of includes) write(0, `#include ${include}`);
  }
  if (debug) {
    write(0, '');
    for (const line of DEBUG_REPORT.split('\n')) write(0, line);
  }

  const globals = used.flatMap((part) => PART_CODE[part.kind].globals?.(part) ?? []);
  if (globals.length) {
    write(0, '');
    for (const line of globals) write(0, line);
  }
  if (chart.variables.length) {
    write(0, '');
    for (const variable of chart.variables) {
      write(0, `${debug ? 'volatile ' : ''}${C_TYPES[variable.type]} ${variable.name} = ${variable.initial.trim()};`);
    }
  }

  const helpers = new Map(used.flatMap((part) => Object.entries(PART_CODE[part.kind].helpers ?? {})));
  for (const helper of helpers.values()) {
    write(0, '');
    for (const line of helper.split('\n')) write(0, line);
  }

  // Pins that Set pin blocks drive need to be outputs.
  const outputPins = [...new Set(allBlocks(chart).flatMap(({ block }) => (block.type === 'writePin' ? [block.pin] : [])))];
  write(0, '');
  write(0, 'void setup() {');
  for (const part of used) for (const line of PART_CODE[part.kind].setup?.(part) ?? []) write(1, line);
  for (const pin of outputPins) write(1, `pinMode(${pinCode(pin)}, OUTPUT);`);
  writeBlocks(chart.setup, 1, 0);
  write(0, '}');
  write(0, '');
  write(0, 'void loop() {');
  writeBlocks(chart.loop, 1, 0);
  write(0, '}');

  return { code: out.join('\n') + '\n', lines, blockIds };
}

/** The expressions a block holds, as typed. */
function expressionsOf(block: Block): string[] {
  switch (block.type) {
    case 'delay':
      return [block.milliseconds];
    case 'setVariable':
      return [block.value];
    case 'if':
    case 'while':
      return [block.condition];
    case 'repeat':
      return [block.times];
    case 'partAction':
      return Object.values(block.settings).filter((text) => !isQuotedText(text));
    case 'writePin':
      return [];
  }
}

function mapValues(record: Record<string, string>, change: (value: string) => string): Record<string, string> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, change(value)]));
}
