import type { VariableLocation } from '../../shared/compileApi';
import { isWired } from '../parts/partTypes';
import type { PartConfig } from '../parts/types';
import { SKIP_WAIT, type PinInfo, type PinName } from '../sim/board';
import { namesIn, parseExpression, type BinaryOperator, type Expression } from './expression';
import { allBlocks, type Block, type Flowchart, type Variable, type VariableType } from './model';
import { PART_CODE, isQuotedText, type CodePart } from './partCode';

/** What wrote a line of generated code: a block, by id, or a variable's declaration, by the variable's index. */
export type LineOwner = { block: string } | { variable: number };

export interface GeneratedCode {
  code: string;
  /** The line (from 1) where each block's code starts, by block id. */
  lines: Map<string, number>;
  /**
   * What wrote each line (index 0 is line 1), so the compiler's errors can be shown where they come from. The
   * program's own lines (includes, the parts' setup) have none.
   */
  lineOwners: (LineOwner | undefined)[];
  /** In debug mode, the block id for each number the program reports (see DEBUG_REPORT). */
  blockIds: string[];
  /**
   * In debug mode, where the program keeps each variable's value, where the compiler doesn't say: on the Pico, from
   * where its program says it keeps them (Board.variablesAt).
   */
  variableLocations?: VariableLocation[];
}

/**
 * How one language writes a flowchart: what the generator below asks of Arduino C++ (here) and of C for SDCC on PIC
 * chips (picCodegen.ts). Pins come as the board names them (PB3, RB0).
 */
export interface Dialect {
  /** The part with its pins named as this language refers to them. */
  codePart(part: PartConfig): CodePart;
  /** Groups of lines before the variables, such as includes and the parts' globals; empty groups are left out. */
  declarations(used: CodePart[], debug: boolean): string[][];
  types: Record<Variable['type'], string>;
  /** Functions the parts need, each a group of lines. */
  helpers(used: CodePart[]): string[][];
  setupHeader: string;
  loopHeader: string;
  /** Lines at the start of setup(): the parts' setup, and outputs for Set pin blocks. */
  setup(used: CodePart[], outputPins: PinName[], chart: Flowchart): string[];
  /** Groups of lines after loop(). */
  footer: string[][];
  /** A name in an expression: a pin, variable or constant. */
  name(name: string): string;
  /** A call in an expression, or undefined to write it as typed. `print` writes an argument. */
  call(name: string, args: Expression[], print: (argument: Expression) => string): string | undefined;
  /** A part's reading, with how tightly its code's top operator binds (none for a call). */
  reading(part: CodePart, id: string): { code: string; precedence?: number } | undefined;
  writePin(pin: PinName, level: 'HIGH' | 'LOW'): string;
  delay(milliseconds: string): string;
  /**
   * In debug mode, a Wait calls this instead, which ends at once when the debugger steps over it (Board.skipWait):
   * the call, and the function, written into the program for flowcharts with a Wait.
   */
  debugWait: { call(milliseconds: string): string; helper: string[] };
  /** A Print block's statements, given its text or value written as code, and as typed. */
  print(value: string, typed: string, newLine: boolean): string[];
  /** Groups of lines before setup() when the flowchart reads `typed`, such as a function that reads lines. */
  typedDeclarations: string[][];
  /** The statement that reads the line typed into `typed` (see usesTyped). */
  readTyped: string;
  /** `typed` compared with "text in quotes": == when `equal`, else !=; with how tightly its top operator binds. */
  typedIs(text: string, equal: boolean): { code: string; precedence?: number };
  /** The number the line typed starts with, as a variable of `type` takes it (see typedNumber). */
  typedNumber(type: 'whole' | 'decimal'): string;
  /** A part action's statements, given its settings already written as code ('' when left empty). */
  partAction(
    part: CodePart,
    action: string,
    values: Record<string, string>,
    typed: Record<string, string>,
  ): string[] | undefined;
  /** In debug mode, the statement that reports block number `index` (Arduino only). */
  report?(index: number): string;
}

// In debug mode the program reports each block before it runs, so the simulator can highlight it and pause there.
// The number goes in the general-purpose I/O registers, which the Arduino core doesn't use (see avrBoard.ts).
// Variables are volatile so that every change is in memory, where the debugger reads them.
const DEBUG_REPORT = `// Enki's debugger: reports which block runs next. Not part of your program.
#define enkiAt(block) (GPIOR1 = (block) & 0xFF, GPIOR2 = (block) >> 8, GPIOR0 = 1)`;

// What a flowchart that reads typed declares: the line, and a function that reads it without waiting.
const READ_TYPED = [
  `// The line typed in the serial monitor, while the pass of loop() after it came runs; "" the rest of the time.
String typed;`,
  `// Reads what has come from the serial monitor. Gives the line typed, up to 16 characters, once it has ended, or "".
// A line ends with a newline or carriage return, or 100 ms after its last character, for a monitor that sends no line
// ending.
String readTyped() {
  static String typing;
  static unsigned long lastCame;
  bool ended = false;
  while (!ended && Serial.available()) {
    char c = Serial.read();
    lastCame = millis();
    if (c == '\\n' || c == '\\r') ended = typing.length() > 0;
    else if (typing.length() < 16) typing += c;
  }
  if (!ended && (typing.length() == 0 || millis() - lastCame < 100)) return "";
  String line = typing;
  typing = "";
  return line;
}`,
];

// In debug mode a Wait is delay() with a check: the simulator puts SKIP_WAIT in GPIOR0 when the debugger steps over
// it, and the next report writes 1 there, which ends that.
const DEBUG_WAIT = `// Enki's debugger: waits as delay() does, but stops when the debugger steps over the Wait. Not part of your program.
void enkiWait(unsigned long ms) {
  unsigned long start = micros();
  while (ms > 0 && GPIOR0 != ${SKIP_WAIT}) {
    if (micros() - start >= 1000) {
      ms--;
      start += 1000;
    }
  }
}`;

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
 * names are used as they are, which suits Arduino boards. `usbSerial` is for a board whose Serial is a USB port, as
 * the Leonardo's: what it sends before the computer opens the port is lost, so setup() waits for it.
 */
export function generateArduino(
  chart: Flowchart,
  parts: readonly PartConfig[],
  { debug = false, pins = [] as readonly PinInfo[], usbSerial = false } = {},
): GeneratedCode {
  // A part with a pin that isn't wired gets no code; blocks that use it have a problem (validateChart).
  return generate(chart, parts.filter(isWired), arduinoDialect(pins, usbSerial), debug);
}

/** Turns a flowchart into code in `dialect`; see generateArduino. */
export function generate(chart: Flowchart, parts: readonly PartConfig[], dialect: Dialect, debug = false): GeneratedCode {
  const partsById = new Map(parts.map((part) => [part.id, dialect.codePart(part)]));
  const partsByName = new Map([...partsById.values()].map((part) => [part.name, part]));
  const variableNames = new Set(chart.variables.map((variable) => variable.name));
  const counters = COUNTER_NAMES.filter((name) => !variableNames.has(name));
  // A pin's name is a whole number, as are names that aren't a variable's or a part's, so the pins aren't needed.
  const typeOfText = textTypeReader(chart, parts, []);
  const usedIds = usedParts(chart, parts);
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
      case 'text':
        return e.text;
      case 'name': {
        if (!e.name.includes('.')) return dialect.name(e.name);
        const [partName, readingId] = e.name.split('.');
        const part = partsByName.get(partName);
        const reading = part && dialect.reading(part, readingId);
        if (!reading) return e.name;
        return reading.precedence !== undefined && reading.precedence < outer ? `(${reading.code})` : reading.code;
      }
      case 'call': {
        const argument = (arg: Expression) => print(arg, 0);
        return dialect.call(e.name, e.args, argument) ?? `${e.name}(${e.args.map(argument).join(', ')})`;
      }
      case 'unary': {
        const operand = print(e.operand, UNARY_PRECEDENCE);
        // "- -x" must not become "--x".
        return `${e.operator}${e.operator === '-' && operand.startsWith('-') ? ' ' : ''}${operand}`;
      }
      case 'binary': {
        const quoted = [e.left, e.right].find((side) => side.kind === 'text');
        if (quoted && (e.operator === '==' || e.operator === '!=')) {
          const compared = dialect.typedIs(quoted.text, e.operator === '==');
          return compared.precedence !== undefined && compared.precedence < outer ? `(${compared.code})` : compared.code;
        }
        const precedence = PRECEDENCE[e.operator];
        // Operators group left to right, so a right operand of equal precedence needs parentheses: a - (b - c).
        const text = `${print(e.left, precedence)} ${e.operator} ${print(e.right, precedence + 1)}`;
        return precedence < outer ? `(${text})` : text;
      }
    }
  };

  const out: string[] = [];
  const lines = new Map<string, number>();
  const lineOwners: (LineOwner | undefined)[] = [];
  let owner: LineOwner | undefined;
  const blockIds: string[] = [];
  const write = (depth: number, line: string) => {
    out.push(line ? '  '.repeat(depth) + line : '');
    lineOwners.push(owner);
  };
  const section = (group: string[]) => {
    if (!group.length) return;
    write(0, '');
    for (const line of group) write(0, line);
  };
  const report = debug ? dialect.report : undefined;

  const writeBlocks = (blocks: Block[], depth: number, repeatDepth: number) => {
    for (const block of blocks) {
      const outer = owner;
      owner = { block: block.id };
      // Loops report inside their condition, so the debugger sees every check, not just the first.
      const reported = report ? report(blockIds.push(block.id) - 1) : '';
      const isLoop = block.type === 'repeat' || block.type === 'while';
      if (reported && !isLoop) write(depth, `${reported};`);
      lines.set(block.id, out.length + 1);
      writeBlock(block, depth, repeatDepth, reported ? `${reported}, ` : '');
      owner = outer;
    }
  };
  const readsTyped = usesTyped(chart);
  const writeBody = (header: string, blocks: Block[], depth: number, repeatDepth: number) => {
    write(depth, `${header} {`);
    writeBlocks(blocks, depth + 1, repeatDepth);
    // Each time round a loop, as at the start of each pass of Loop.
    if (readsTyped) write(depth + 1, dialect.readTyped);
    write(depth, '}');
  };
  const writeBlock = (block: Block, depth: number, repeatDepth: number, loopReport: string) => {
    switch (block.type) {
      case 'writePin':
        return write(depth, dialect.writePin(block.pin, block.level));
      case 'delay': {
        const milliseconds = expression(block.milliseconds);
        return write(depth, debug ? dialect.debugWait.call(milliseconds) : dialect.delay(milliseconds));
      }
      case 'setVariable': {
        const number = typedNumber(block, chart);
        return write(depth, `${block.variable} = ${number ? dialect.typedNumber(number) : expression(block.value)};`);
      }
      case 'if':
        write(depth, `if (${expression(block.condition)}) {`);
        writeBlocks(block.then, depth + 1, repeatDepth);
        if (block.else.length) {
          write(depth, '} else {');
          writeBlocks(block.else, depth + 1, repeatDepth);
        }
        return write(depth, '}');
      case 'repeat': {
        // The count is worked out once, as the loop starts, and counted down, as on every board (the Pico's range()
        // works it out once too), so a count changed inside the loop, or random(…), doesn't change how many times it
        // runs. A decimal count counts down in decimals, so 2.5 times is 3.
        const counter = counters[repeatDepth] ?? `count${repeatDepth + 1}`;
        const type = dialect.types[typeOfText(block.times) === 'decimal' ? 'decimal' : 'whole'];
        const header = `for (${type} ${counter} = ${expression(block.times)}; ${loopReport}${counter} > 0; ${counter}--)`;
        return writeBody(header, block.body, depth, repeatDepth + 1);
      }
      case 'while':
        return writeBody(`while (${loopReport}${expression(block.condition)})`, block.body, depth, repeatDepth);
      case 'partAction': {
        const part = partsById.get(block.partId);
        const action = part && PART_CODE[part.kind].actions.find((a) => a.id === block.action);
        if (!part || !action) return write(depth, '// (a block for a part that isn’t in the project, or isn’t wired)');
        const values = Object.fromEntries(
          action.settings.map((setting) => {
            const text = block.settings[setting.id] ?? '';
            if (!text.trim()) return [setting.id, ''];
            return [setting.id, setting.kind === 'text' && isQuotedText(text) ? text.trim() : expression(text)];
          }),
        );
        for (const line of dialect.partAction(part, action.id, values, block.settings) ?? []) write(depth, line);
        return;
      }
      case 'print': {
        const text = block.text.trim();
        for (const line of dialect.print(isQuotedText(text) ? text : expression(text), text, block.newLine)) write(depth, line);
        return;
      }
    }
  };

  write(0, '// Made from a flowchart in Enki. Edits here don’t change the flowchart.');
  for (const group of dialect.declarations(used, debug)) section(group);
  if (chart.variables.length) write(0, '');
  chart.variables.forEach((v, index) => {
    owner = { variable: index };
    write(0, `${debug ? 'volatile ' : ''}${dialect.types[v.type]} ${v.name} = ${v.initial.trim()};`);
  });
  owner = undefined;
  for (const helper of dialect.helpers(used)) section(helper);
  if (readsTyped) for (const group of dialect.typedDeclarations) section(group);
  if (debug && allBlocks(chart).some(({ block }) => block.type === 'delay')) section(dialect.debugWait.helper);

  // Pins that Set pin blocks drive need to be outputs.
  const outputPins = [...new Set(allBlocks(chart).flatMap(({ block }) => (block.type === 'writePin' ? [block.pin] : [])))];
  write(0, '');
  write(0, `${dialect.setupHeader} {`);
  for (const line of dialect.setup(used, outputPins, chart)) write(1, line);
  writeBlocks(chart.setup, 1, 0);
  write(0, '}');
  write(0, '');
  write(0, `${dialect.loopHeader} {`);
  if (readsTyped) write(1, dialect.readTyped);
  writeBlocks(chart.loop, 1, 0);
  write(0, '}');
  for (const group of dialect.footer) section(group);

  return { code: out.join('\n') + '\n', lines, lineOwners, blockIds };
}

/** Whether the flowchart prints to the serial monitor or reads what's typed there, so its program starts the serial port. */
export function usesSerial(chart: Flowchart): boolean {
  return allBlocks(chart).some(({ block }) => block.type === 'print') || usesTyped(chart);
}

/**
 * Whether the flowchart reads `typed`, the line typed in the serial monitor. Its program then reads the line at the
 * start of each pass of Loop and each time round a loop, so `typed` holds a line while the code after it runs once.
 */
export function usesTyped(chart: Flowchart): boolean {
  return allBlocks(chart).some(({ block }) => blockReadsTyped(block));
}

/** Whether one of the block's expressions reads `typed`. */
export function blockReadsTyped(block: Block): boolean {
  return expressionsOf(block).some((text) => {
    const parsed = parseExpression(text);
    return parsed.ok && namesIn(parsed.expression).names.includes(TYPED);
  });
}

/** The reading for the line typed in the serial monitor. */
export const TYPED = 'typed';

/**
 * The kind of number a Set variable block reads from the line typed, when its value is `typed` alone and its variable
 * is a whole number or a decimal: the number the line starts with, after any spaces, as Arduino's toInt() and toFloat()
 * read it, or 0 if it doesn't start with one. Undefined for any other block.
 */
export function typedNumber(block: Block, chart: Flowchart): 'whole' | 'decimal' | undefined {
  if (block.type !== 'setVariable') return undefined;
  const parsed = parseExpression(block.value);
  if (!parsed.ok || parsed.expression.kind !== 'name' || parsed.expression.name !== TYPED) return undefined;
  const type = chart.variables.find((variable) => variable.name === block.variable)?.type;
  return type === 'whole' || type === 'decimal' ? type : undefined;
}

/** The ids of the parts the flowchart uses, in a part block or a reading. Only their code goes in the program. */
export function usedParts(chart: Flowchart, parts: readonly PartConfig[]): Set<string> {
  const byName = new Map(parts.map((part) => [part.name, part]));
  const used = new Set<string>();
  for (const { block } of allBlocks(chart)) {
    if (block.type === 'partAction') used.add(block.partId);
    for (const text of expressionsOf(block)) {
      const parsed = parseExpression(text);
      if (!parsed.ok) continue;
      for (const name of namesIn(parsed.expression).names) {
        const part = byName.get(name.split('.')[0]);
        if (name.includes('.') && part) used.add(part.id);
      }
    }
  }
  return used;
}

/** The expressions a block holds, as typed. */
export function expressionsOf(block: Block): string[] {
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
    case 'print':
      return isQuotedText(block.text) ? [] : [block.text];
    case 'writePin':
      return [];
  }
}

/**
 * Works out the kind of value an expression gives, as C would: a decimal makes arithmetic decimal. `typed` is text.
 * A pin's name is its number.
 */
export function typeReader(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[]) {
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
  return typeOf;
}

/** The kind of value an expression typed in a block gives (see typeReader); 'whole' if it can't be read. */
export function textTypeReader(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[]) {
  const typeOf = typeReader(chart, parts, pins);
  return (text: string): VariableType | 'text' => {
    const parsed = parseExpression(text);
    return parsed.ok ? typeOf(parsed.expression) : 'whole';
  };
}

export function mapValues(record: Record<string, string>, change: (value: string) => string): Record<string, string> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, change(value)]));
}

/** Arduino C++, with pins named as Arduino code refers to them on the board: PB3 is 3 on the ATtiny85, A3 in analogRead. */
function arduinoDialect(pins: readonly PinInfo[], usbSerial: boolean): Dialect {
  const pinsByName = new Map(pins.map((pin) => [pin.name, pin]));
  const pinCode = (name: string) => pinsByName.get(name)?.code ?? name;
  const analogCode = (name: string) => pinsByName.get(name)?.analogCode ?? pinCode(name);
  return {
    codePart: (part) => ({ ...part, pins: mapValues(part.pins, pinCode), analogPins: mapValues(part.pins, analogCode) }),
    declarations: (used, debug) => [
      [...new Set(used.flatMap((part) => PART_CODE[part.kind].includes?.(part) ?? []))].map((include) => `#include ${include}`),
      debug ? DEBUG_REPORT.split('\n') : [],
      used.flatMap((part) => PART_CODE[part.kind].globals?.(part) ?? []),
    ],
    types: { whole: 'long', decimal: 'float', boolean: 'bool' },
    helpers: (used) => {
      const helpers = new Map(used.flatMap((part) => Object.entries(PART_CODE[part.kind].helpers ?? {})));
      return [...helpers.values()].map((helper) => helper.split('\n'));
    },
    setupHeader: 'void setup()',
    loopHeader: 'void loop()',
    setup: (used, outputPins, chart) => [
      ...(usesSerial(chart) ? ['Serial.begin(9600);'] : []),
      ...(usesSerial(chart) && usbSerial ? ['while (!Serial) {}  // Serial is USB: wait for the computer to open it'] : []),
      ...used.flatMap((part) => PART_CODE[part.kind].setup?.(part) ?? []),
      ...outputPins.map((pin) => `pinMode(${pinCode(pin)}, OUTPUT);`),
    ],
    footer: [],
    name: pinCode,
    call: (name, args) => {
      // A pin in analogRead takes its analog name.
      const [first] = args;
      if (name === 'analogRead' && args.length === 1 && first.kind === 'name' && pinsByName.has(first.name)) {
        return `analogRead(${analogCode(first.name)})`;
      }
      return undefined;
    },
    reading: (part, id) => {
      const reading = PART_CODE[part.kind].readings.find((r) => r.id === id);
      return reading && { code: reading.code(part), precedence: reading.precedence };
    },
    writePin: (pin, level) => `digitalWrite(${pinCode(pin)}, ${level});`,
    delay: (milliseconds) => `delay(${milliseconds});`,
    debugWait: { call: (milliseconds) => `enkiWait(${milliseconds});`, helper: DEBUG_WAIT.split('\n') },
    print: (value, _typed, newLine) => [`Serial.${newLine ? 'println' : 'print'}(${value});`],
    typedDeclarations: READ_TYPED.map((group) => group.split('\n')),
    readTyped: 'typed = readTyped();',
    typedIs: (text, equal) => ({ code: `typed ${equal ? '==' : '!='} ${text}`, precedence: PRECEDENCE['=='] }),
    typedNumber: (type) => (type === 'whole' ? 'typed.toInt()' : 'typed.toFloat()'),
    partAction: (part, id, values) => PART_CODE[part.kind].actions.find((a) => a.id === id)?.code(part, values),
    report: (index) => `enkiAt(${index})`,
  };
}
