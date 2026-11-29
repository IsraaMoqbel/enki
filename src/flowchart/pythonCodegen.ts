import { isWired } from '../parts/partTypes';
import type { PartConfig } from '../parts/types';
import { SKIP_WAIT, type PinInfo, type PinName } from '../sim/board';
import { REPORT_BLOCK, SKIP_WAIT_AT, VARIABLES_AT } from '../sim/pico/debugPort';
import {
  TYPED,
  expressionsOf,
  mapValues,
  typeReader,
  typedNumber,
  usedParts,
  usesTyped,
  type GeneratedCode,
  type LineOwner,
} from './codegen';
import { parseExpression, type BinaryOperator, type Expression } from './expression';
import { allBlocks, type Block, type Flowchart } from './model';
import { PART_CODE, isQuotedText, type CodePart } from './partCode';
import { PYTHON_PART_CODE, type PythonContext, type PythonHelper } from './pythonPartCode';

// Flowcharts as MicroPython for the Pico. The code reads like the Arduino version: Setup's blocks run once at the top
// of main.py, and Loop's in a `while True:` under them. Each part is an object named after it, and pins are written as
// their GPIO numbers. Numbers work as in C: whole numbers divide and give remainders toward 0, as C's / and % do (with
// Python's // and % only where neither side can be below 0, as there they agree), values given to MicroPython where it
// takes a whole number are made whole with int(), and decimals show with two places, as Arduino's print shows them.

// Python's operators, higher binding tighter. Unlike C, `not` binds looser than comparisons, and comparisons all bind
// alike and chain (a < b < c is a < b and b < c), so a comparison inside another is put in parentheses.
const OR = 1;
const AND = 2;
const NOT = 3;
const COMPARISON = 4;
const SUM = 5;
const PRODUCT = 6;
const NEGATIVE = 7;
const PRECEDENCE: Record<BinaryOperator, number> = {
  '||': OR,
  '&&': AND,
  '==': COMPARISON,
  '!=': COMPARISON,
  '<': COMPARISON,
  '<=': COMPARISON,
  '>': COMPARISON,
  '>=': COMPARISON,
  '+': SUM,
  '-': SUM,
  '*': PRODUCT,
  '/': PRODUCT,
  '%': PRODUCT,
};
const WORDS: Partial<Record<BinaryOperator, string>> = { '||': 'or', '&&': 'and' };

// Repeat blocks count with these, innermost last, skipping any that a variable already uses.
const COUNTER_NAMES = ['i', 'j', 'k', 'm', 'n'];

/** The names machine has, which the code imports from it. The other names it uses are modules, and Enki's LCD. */
const MACHINE = new Set(['ADC', 'I2C', 'PWM', 'Pin', 'mem32', 'time_pulse_us']);

const MAP_RANGE: PythonHelper = {
  code: `def map_range(value, from_low, from_high, to_low, to_high):
    # Arduino's map(): value moved from one range to another, dividing as C does, toward 0.
    scaled = (value - from_low) * (to_high - to_low)
    span = from_high - from_low
    quotient = abs(scaled) // abs(span)
    return (quotient if (scaled < 0) == (span < 0) else -quotient) + to_low`,
};

// Whole numbers divided as C divides them, where Python's // and % round down instead: -7 // 2 is -4 and -7 % 2 is 1.
const WHOLE_DIVIDE: PythonHelper = {
  code: `def whole_divide(a, b):
    # a / b as the other boards work it out with whole numbers, toward 0: -7 / 2 is -3.
    quotient = abs(a) // abs(b)
    return quotient if (a < 0) == (b < 0) else -quotient`,
};

const WHOLE_REMAINDER: PythonHelper = {
  code: `def whole_remainder(a, b):
    # a % b as the other boards work it out, with a's sign: -7 % 2 is -1.
    left = abs(a) % abs(b)
    return left if a >= 0 else -left`,
};

// What a flowchart that reads typed declares: the line, and a function that reads it without waiting.
const TYPED_DECLARATIONS = `# The line typed in the serial monitor, while the pass of the loop after it came runs; "" the rest of the time.
typed = ""
# What's come of the next line, when its last character came, and a poll that says whether more has.
_typing = ""
_last_came = 0
_serial_in = select.poll()
_serial_in.register(sys.stdin, select.POLLIN)`;

const READ_TYPED: PythonHelper = {
  code: `def read_typed():
    # Reads what has come from the serial monitor. Gives the line typed, up to 16 characters, once it has ended, or "".
    # A line ends with a newline or carriage return, or 100 ms after its last character, for a monitor that sends no
    # line ending.
    global _typing, _last_came
    ended = False
    while not ended and _serial_in.poll(0):
        c = sys.stdin.read(1)
        _last_came = time.ticks_ms()
        if c == "\\n" or c == "\\r":
            ended = len(_typing) > 0
        elif len(_typing) < 16:
            _typing += c
    if not ended and (not _typing or time.ticks_diff(time.ticks_ms(), _last_came) < 100):
        return ""
    line = _typing
    _typing = ""
    return line`,
  uses: ['time'],
};

// The number a line typed starts with, as Arduino's toInt() and toFloat() read it (see typedNumber).
const TYPED_NUMBER: PythonHelper = {
  code: `def typed_number(text, decimal=False):
    # The number the line typed starts with, after any spaces, as Arduino reads it: a whole number, or with decimal a
    # decimal, whose point can come anywhere among its digits. 0 if the line doesn't start with a number.
    i = 0
    while i < len(text) and text[i] in " \t":
        i += 1
    start = i
    if i < len(text) and text[i] in "+-":
        i += 1
    point = not decimal
    while i < len(text) and (text[i].isdigit() or (text[i] == "." and not point)):
        point = point or text[i] == "."
        i += 1
    try:
        return (float if decimal else int)(text[start:i])
    except ValueError:
        return 0.0 if decimal else 0`,
};

// In debug mode the program reports each block before it runs, so the simulator can highlight it and pause there, and
// keeps the variables' values where the debugger reads them. It reports at the watchdog's scratch registers
// (src/sim/pico/debugPort.ts), which a real Pico leaves to programs.
const hex = (address: number) => `0x${address.toString(16).toUpperCase()}`;
const VALUE_FORMATS: Record<Flowchart['variables'][number]['type'], { format: string; size: number }> = {
  whole: { format: 'i', size: 4 },
  decimal: { format: 'f', size: 4 },
  boolean: { format: 'B', size: 1 },
};

/** The function that reports a block, with the variables' values packed in `_enki_values` first, if there are any. */
const debugReport = (variables: Flowchart['variables']): PythonHelper => {
  const format = variables.map((v) => VALUE_FORMATS[v.type].format).join('');
  return {
    code: [
      'def _enki_at(block):',
      '    # Enki\'s debugger: reports which block runs next, with the variables\' values. Not part of your program.',
      ...(variables.length ? [`    struct.pack_into("<${format}", _enki_values, 0, ${variables.map((v) => v.name).join(', ')})`] : []),
      `    mem32[${hex(REPORT_BLOCK)}] = block  # the watchdog's SCRATCH0`,
    ].join('\n'),
    uses: ['mem32', ...(variables.length ? ['struct'] : [])],
  };
};

// In debug mode a Wait checks the watchdog's SCRATCH1 as it waits, which reads SKIP_WAIT when the debugger steps over
// it, until the next report.
const DEBUG_WAIT: PythonHelper = {
  code: `def _enki_wait(ms):
    # Enki's debugger: waits as time.sleep_ms does, but stops when the debugger steps over the Wait. Not part of your
    # program.
    start = time.ticks_ms()
    while time.ticks_diff(time.ticks_ms(), start) < ms and mem32[${hex(SKIP_WAIT_AT)}] != ${SKIP_WAIT}:
        time.sleep_ms(1)`,
  uses: ['time', 'mem32'],
};

/**
 * Names a variable or part can't have on the Pico, as the MicroPython made from a flowchart uses them: Python's
 * keywords, the functions and modules it calls, and Enki's own.
 */
export const PYTHON_RESERVED = new Set([
  ...'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '),
  ...'print range int float bool str len enumerate min max abs machine time random math select sys LCD'.split(' '),
  ...MACHINE,
  ...'map_range whole_divide whole_remainder turn_servo read_distance_cm show_digit read_typed typed_number'.split(' '),
  ...'_typing _last_came _serial_in'.split(' '),
  ...'matrix_send matrix_row matrix_dot matrix_clear matrix_start'.split(' '),
  ...'mem32 struct uctypes _enki_at _enki_wait _enki_values'.split(' '),
]);

/** Turns a flowchart into MicroPython for the Pico, with its `pins`; see generateArduino. */
export function generatePython(
  chart: Flowchart,
  parts: readonly PartConfig[],
  { pins, debug = false }: { pins: readonly PinInfo[]; debug?: boolean },
): GeneratedCode {
  // A part with a pin that isn't wired gets no code; blocks that use it have a problem (validateChart).
  const wired = parts.filter(isWired);
  const pinsByName = new Map(pins.map((pin) => [pin.name, pin]));
  const gpio = (name: string) => pinsByName.get(name)?.code ?? name;
  const partsById = new Map(
    wired.map((part): [string, CodePart] => [part.id, { ...part, pins: mapValues(part.pins, gpio), analogPins: mapValues(part.pins, gpio) }]),
  );
  const partsByName = new Map([...partsById.values()].map((part) => [part.name, part]));
  const variables = new Map(chart.variables.map((v) => [v.name, v.type]));
  const counters = COUNTER_NAMES.filter((name) => !variables.has(name));
  const typeOf = typeReader(chart, wired, pins);
  const dimmed = new Set(
    allBlocks(chart).flatMap(({ block }) => (block.type === 'partAction' && block.action === 'brightness' ? [block.partId] : [])),
  );
  const imports = new Set<string>();
  const use = (name: string) => imports.add(name);
  const helpers = new Map<string, PythonHelper>();
  const context = (part: CodePart): PythonContext => ({ dimmed: dimmed.has(part.id), use });

  /**
   * Whether a whole number can't be below 0, so Python's // and % give what C's / and % do: numbers as typed, HIGH and
   * LOW, pins, parts' readings (never below 0, PartReading.type), what's read from pins and millis(), and sums,
   * products and quotients of those. A variable can be anything.
   */
  const neverNegative = (e: Expression): boolean => {
    switch (e.kind) {
      case 'number':
      case 'boolean':
        return true;
      case 'name':
        return !variables.has(e.name);
      case 'call':
        return ['analogRead', 'digitalRead', 'millis', 'abs'].includes(e.name);
      case 'unary':
        return e.operator === '!';
      case 'binary':
        return ['+', '*', '/', '%'].includes(e.operator) && neverNegative(e.left) && neverNegative(e.right);
      default:
        return false;
    }
  };

  const print = (e: Expression, outer: number): string => {
    const wrap = (text: string, precedence: number) => (precedence < outer ? `(${text})` : text);
    switch (e.kind) {
      case 'number':
        return pythonNumber(e.text);
      case 'boolean':
        return e.value ? 'True' : 'False';
      case 'text':
        return e.text;
      case 'name': {
        if (variables.has(e.name) || e.name === TYPED) return e.name;
        if (e.name === 'HIGH' || e.name === 'LOW') return e.name === 'HIGH' ? '1' : '0';
        if (pinsByName.has(e.name)) return gpio(e.name);
        const [partName, readingId] = e.name.split('.');
        const part = partsByName.get(partName);
        const reading = part && readingId ? PYTHON_PART_CODE[part.kind].readings[readingId]?.(part) : undefined;
        if (!reading) return e.name;
        return reading.precedence === undefined ? reading.code : wrap(reading.code, reading.precedence);
      }
      case 'call': {
        const args = e.args.map((arg) => print(arg, 0));
        const [first] = e.args;
        // A pin is its GPIO number. A call with too few values is written as typed (validateChart says why).
        const pin = () => (first?.kind === 'name' && pinsByName.has(first.name) ? gpio(first.name) : first ? whole(first) : '');
        switch (e.name) {
          case 'digitalRead':
            use('Pin');
            return `Pin(${pin()}).value()`;
          case 'analogRead':
            use('ADC');
            return wrap(`ADC(${pin()}).read_u16() // 64`, PRODUCT);
          case 'millis':
            use('time');
            return 'time.ticks_ms()';
          case 'random':
            use('random');
            return `random.randrange(${e.args.map((arg) => whole(arg)).join(', ')})`;
          case 'map':
            helpers.set('map_range', MAP_RANGE);
            return `map_range(${args.join(', ')})`;
          case 'constrain':
            return args.length === 3 ? `min(max(${args[0]}, ${args[1]}), ${args[2]})` : `constrain(${args.join(', ')})`;
          default:
            return `${e.name}(${args.join(', ')})`;
        }
      }
      case 'unary': {
        if (e.operator === '!') return wrap(`not ${print(e.operand, NOT)}`, NOT);
        const operand = print(e.operand, NEGATIVE);
        // "- -x" must not become "--x".
        return wrap(`-${operand.startsWith('-') ? ' ' : ''}${operand}`, NEGATIVE);
      }
      case 'binary': {
        const precedence = PRECEDENCE[e.operator];
        const decimal = typeOf(e.left) === 'decimal' || typeOf(e.right) === 'decimal';
        if ((e.operator === '/' || e.operator === '%') && !decimal && !(neverNegative(e.left) && neverNegative(e.right))) {
          const [name, helper] = e.operator === '/' ? ['whole_divide', WHOLE_DIVIDE] : ['whole_remainder', WHOLE_REMAINDER];
          helpers.set(name, helper);
          return `${name}(${print(e.left, 0)}, ${print(e.right, 0)})`;
        }
        const operator = WORDS[e.operator] ?? (e.operator === '/' && !decimal ? '//' : e.operator);
        // Operators group left to right, so a right operand of equal precedence needs parentheses: a - (b - c). A
        // comparison needs them on both sides.
        const left = print(e.left, precedence === COMPARISON ? COMPARISON + 1 : precedence);
        return wrap(`${left} ${operator} ${print(e.right, precedence + 1)}`, precedence);
      }
    }
  };
  /** The value as a whole number, for MicroPython's functions that take only those. */
  const whole = (e: Expression, outer = 0) => (typeOf(e) === 'decimal' ? `int(${print(e, 0)})` : print(e, outer));
  /** The value as the other boards' print shows it: decimals with two places, true and false as 1 and 0. */
  const shown = (e: Expression) => {
    const type = typeOf(e);
    if (type === 'decimal') return `"%.2f" % ${print(e, NEGATIVE)}`;
    return type === 'boolean' ? `int(${print(e, 0)})` : print(e, 0);
  };
  /** An expression as typed in a block, written by `as`; as typed if it can't be read (validateChart says why). */
  const parsed = (text: string, as: (e: Expression) => string) => {
    const result = parseExpression(text);
    return result.ok ? as(result.expression) : text.trim();
  };
  const shownText = (text: string) => (isQuotedText(text) ? text.trim() : parsed(text, shown));

  // The blocks are written first, as they find the helpers and imports the code needs.
  const out: string[] = [];
  const owners: (LineOwner | undefined)[] = [];
  const starts = new Map<string, number>();
  const blockIds: string[] = [];
  let owner: LineOwner | undefined;
  const write = (depth: number, line: string) => {
    out.push(line ? '    '.repeat(depth) + line : '');
    owners.push(owner);
  };
  const readsTyped = usesTyped(chart);

  const writeBlocks = (blocks: Block[], depth: number, repeatDepth: number) => {
    for (const block of blocks) {
      const outer = owner;
      owner = { block: block.id };
      // A loop reports again at the end of each time round, so the debugger sees every check, as in C.
      const report = debug ? `_enki_at(${blockIds.push(block.id) - 1})` : '';
      if (report) write(depth, report);
      starts.set(block.id, out.length);
      writeBlock(block, depth, repeatDepth, report);
      owner = outer;
    }
  };
  /** A block's list: Python needs a statement there, so an empty one gets `pass`. */
  const writeList = (blocks: Block[], depth: number, repeatDepth: number) => {
    if (!blocks.length) write(depth, 'pass');
    writeBlocks(blocks, depth, repeatDepth);
  };
  // Each time round a loop, as at the start of each pass of Loop; then, in debug mode, the loop's report.
  const writeBody = (blocks: Block[], depth: number, repeatDepth: number, report: string) => {
    if (!readsTyped && !report) return writeList(blocks, depth, repeatDepth);
    writeBlocks(blocks, depth, repeatDepth);
    if (readsTyped) write(depth, 'typed = read_typed()');
    if (report) write(depth, report);
  };
  const writeBlock = (block: Block, depth: number, repeatDepth: number, report: string) => {
    switch (block.type) {
      case 'writePin':
        use('Pin');
        return write(depth, `Pin(${gpio(block.pin)}).value(${block.level === 'HIGH' ? 1 : 0})`);
      case 'delay': {
        const milliseconds = parsed(block.milliseconds, (e) => whole(e));
        if (debug) {
          helpers.set('_enki_wait', DEBUG_WAIT);
          return write(depth, `_enki_wait(${milliseconds})`);
        }
        use('time');
        return write(depth, `time.sleep_ms(${milliseconds})`);
      }
      case 'setVariable': {
        // A variable keeps its kind of value, as in C: a whole number made from a decimal drops what's after the point,
        // and true/false made from a number is whether it isn't 0. A decimal can hold a whole number, as the code
        // reads it as a decimal.
        const type = variables.get(block.variable);
        const number = typedNumber(block, chart);
        if (number) {
          helpers.set('typed_number', TYPED_NUMBER);
          return write(depth, `${block.variable} = typed_number(typed${number === 'decimal' ? ', True' : ''})`);
        }
        const value = parsed(block.value, (e) => {
          const convert = type === 'whole' ? 'int' : type === 'boolean' ? 'bool' : undefined;
          return convert && typeOf(e) !== type ? `${convert}(${print(e, 0)})` : print(e, 0);
        });
        return write(depth, `${block.variable} = ${value}`);
      }
      case 'if':
        write(depth, `if ${parsed(block.condition, (e) => print(e, 0))}:`);
        writeList(block.then, depth + 1, repeatDepth);
        if (block.else.length) {
          write(depth, 'else:');
          writeList(block.else, depth + 1, repeatDepth);
        }
        return;
      case 'repeat': {
        const counter = counters[repeatDepth] ?? `count${repeatDepth + 1}`;
        // range() works the count out once, as the other boards do; they count a decimal down, so 2.5 times is 3.
        const times = parsed(block.times, (e) => {
          if (typeOf(e) !== 'decimal') return print(e, 0);
          use('math');
          return `math.ceil(${print(e, 0)})`;
        });
        write(depth, `for ${counter} in range(${times}):`);
        return writeBody(block.body, depth + 1, repeatDepth + 1, report);
      }
      case 'while':
        write(depth, `while ${parsed(block.condition, (e) => print(e, 0))}:`);
        return writeBody(block.body, depth + 1, repeatDepth, report);
      case 'partAction': {
        const part = partsById.get(block.partId);
        const action = part && PYTHON_PART_CODE[part.kind].actions[block.action];
        const settings = part && PART_CODE[part.kind].actions.find((a) => a.id === block.action)?.settings;
        if (!part || !action || !settings) return write(depth, 'pass  # (a block for a part that isn’t in the project, or isn’t wired)');
        const value = (id: string, outer = 0) => {
          const text = (block.settings[id] ?? '').trim();
          if (!text) return '';
          return settings.find((setting) => setting.id === id)?.kind === 'text' ? shownText(text) : parsed(text, (e) => whole(e, outer));
        };
        for (const line of action(part, value, context(part))) write(depth, line);
        return;
      }
      case 'print': {
        const text = shownText(block.text);
        return write(depth, block.newLine ? `print(${text})` : `print(${text}, end="")`);
      }
    }
  };

  const used = [...partsById.values()].filter((part) => usedParts(chart, wired).has(part.id));
  const outputPins = [...new Set(allBlocks(chart).flatMap(({ block }) => (block.type === 'writePin' ? [block.pin] : [])))];
  // Pins digitalRead reads start as inputs, as an Arduino's do (MicroPython turns GP26 to GP28's off as it starts),
  // unless a Set pin block or a part has them.
  const partPins = new Set(used.flatMap((part) => Object.values(wired.find((p) => p.id === part.id)!.pins)));
  const read = allBlocks(chart).flatMap(({ block }) => pinsReadBy(block, pinsByName, 'digitalRead'));
  const inputPins = [...new Set(read)].filter((pin) => !outputPins.includes(pin) && !partPins.has(pin));
  if (outputPins.length || inputPins.length) use('Pin');
  const setup = [
    ...outputPins.map((pin) => `Pin(${gpio(pin)}, Pin.OUT)  # ${pin} is an output`),
    ...inputPins.map((pin) => `Pin(${gpio(pin)}, Pin.IN)  # ${pin} is an input`),
    ...used.flatMap((part) => PYTHON_PART_CODE[part.kind].setup?.(part) ?? []),
  ];
  for (const line of setup) write(0, line);
  writeBlocks(chart.setup, 0, 0);
  const setupLines = out.length;
  write(0, 'while True:');
  if (readsTyped) write(1, 'typed = read_typed()');
  writeList(chart.loop, 1, 0);
  const blocks = { out, owners, starts, setupLines };

  // Then what goes above them: the parts' objects and functions, then those the blocks call.
  const globals = used.flatMap((part) => PYTHON_PART_CODE[part.kind].globals(part, context(part)));
  const functions = new Map(used.flatMap((part) => Object.entries(PYTHON_PART_CODE[part.kind].helpers ?? {})));
  for (const [name, helper] of helpers) functions.set(name, helper);
  if (readsTyped) {
    functions.set('read_typed', READ_TYPED);
    use('select');
    use('sys');
  }
  // The debugger's report goes first, with the place the variables' values go.
  const reports = debug ? [debugReport(chart.variables), ...functions.values()] : [...functions.values()];
  const values = debug && chart.variables.length ? debugValues(chart.variables) : undefined;
  if (values) use('uctypes');
  for (const helper of reports) for (const name of helper.uses ?? []) use(name);
  const generated = assemble(chart, { imports, globals, values: values?.lines ?? [], helpers: reports, readsTyped }, blocks);
  return { ...generated, blockIds, ...(debug && { variableLocations: values?.locations ?? [] }) };
}

/** The program, from its parts: the imports, the parts' objects, the helpers, the variables, then Setup and Loop. */
function assemble(
  chart: Flowchart,
  top: { imports: Set<string>; globals: string[]; values: string[]; helpers: PythonHelper[]; readsTyped: boolean },
  blocks: { out: string[]; owners: (LineOwner | undefined)[]; starts: Map<string, number>; setupLines: number },
): GeneratedCode {
  const out: string[] = ['# Made from a flowchart in Enki. Edits here don’t change the flowchart.'];
  const lineOwners: (LineOwner | undefined)[] = [undefined];
  // Python's style has two blank lines around a function.
  let blankLines = 1;
  const section = (group: string[], owners: (LineOwner | undefined)[] = [], functions = false) => {
    if (!group.length) return;
    for (let i = Math.max(blankLines, functions ? 2 : 1); i > 0; i--) {
      out.push('');
      lineOwners.push(undefined);
    }
    group.forEach((line, index) => {
      out.push(line);
      lineOwners.push(owners[index]);
    });
    blankLines = functions ? 2 : 1;
  };

  const machine = [...top.imports].filter((name) => MACHINE.has(name)).sort();
  const modules = [...top.imports].filter((name) => !MACHINE.has(name) && name !== 'LCD').sort();
  section([
    ...(machine.length ? [`from machine import ${machine.join(', ')}`] : []),
    ...modules.map((name) => `import ${name}`),
    ...(top.imports.has('LCD') ? ['from lcd import LCD'] : []),
  ]);
  section(top.globals);
  if (top.readsTyped) section(TYPED_DECLARATIONS.split('\n'));
  section(top.values);
  for (const helper of top.helpers) section(helper.code.split('\n'), [], true);
  section(
    chart.variables.map((v) => `${v.name} = ${initialValue(v.initial, v.type)}`),
    chart.variables.map((_, index) => ({ variable: index })),
  );

  const setup = blocks.out.slice(0, blocks.setupLines);
  const loop = blocks.out.slice(blocks.setupLines);
  if (setup.length) section(['# Setup: runs once, as the board starts.', ...setup], [undefined, ...blocks.owners.slice(0, blocks.setupLines)]);
  const setupAt = out.length - setup.length;
  section(['# Loop: runs again and again.', ...loop], [undefined, ...blocks.owners.slice(blocks.setupLines)]);
  const loopAt = out.length - loop.length;

  const lines = new Map<string, number>();
  for (const [id, start] of blocks.starts) {
    lines.set(id, (start < blocks.setupLines ? setupAt + start : loopAt + start - blocks.setupLines) + 1);
  }
  return { code: out.join('\n') + '\n', lines, lineOwners, blockIds: [] };
}

/**
 * Where a debug build keeps the variables' values for the debugger: a bytearray, whose address it reports as it starts
 * (Board.variablesAt), with each value packed in at its offset, as FlowchartDebugger reads them.
 */
function debugValues(variables: Flowchart['variables']) {
  let offset = 0;
  const locations = variables.map((v) => {
    const { size } = VALUE_FORMATS[v.type];
    offset += size;
    return { address: offset - size, size };
  });
  const lines = [
    '# Enki\'s debugger: where the variables\' values go, for it to read. Not part of your program.',
    `_enki_values = bytearray(${offset})`,
    `mem32[${hex(VARIABLES_AT)}] = uctypes.addressof(_enki_values)  # the watchdog's SCRATCH2`,
  ];
  return { lines, locations };
}

/**
 * A number as Python writes it. In C a whole number with a leading 0 is octal, as 0o is in Python, which doesn't take
 * a leading 0.
 */
function pythonNumber(text: string): string {
  if (!/^0\d+$/.test(text)) return text;
  return /^0[0-7]+$/.test(text) ? `0o${text.slice(1)}` : String(Number(text));
}

/** A variable's start value (checked by validateChart) as Python: a decimal has its point, so it stays a float. */
function initialValue(text: string, type: Flowchart['variables'][number]['type']): string {
  const value = text.trim();
  if (type === 'boolean') return value === 'true' ? 'True' : 'False';
  const sign = value.startsWith('-') ? '-' : '';
  const number = pythonNumber(value.slice(sign.length));
  return sign + (type === 'decimal' && !number.includes('.') ? `${number}.0` : number);
}

/**
 * What stops a flowchart working on the Pico as it does on an Arduino, by block id: two PWM outputs that the RP2040
 * can't give different frequencies, or is the same output of (two pins of one PWM slice, or GPn and GPn+16), and a pin
 * read as a voltage that has no ADC, or that's read both ways, as MicroPython's ADC turns its pin's digital input off.
 */
export function picoProblems(chart: Flowchart, parts: readonly PartConfig[], pins: readonly PinInfo[]): Map<string, string> {
  const problems = new Map<string, string>();
  const used = usedParts(chart, parts);
  const pinsByName = new Map(pins.map((pin) => [pin.name, pin]));
  const actions = allBlocks(chart).flatMap(({ block }) => (block.type === 'partAction' ? [block] : []));

  // The PWM outputs: dimmed LEDs at 1000 Hz, servos at 50 Hz, and buzzers at their notes.
  const pwmBlocks = new Map<string, Block[]>();
  for (const block of actions) {
    const part = parts.find((p) => p.id === block.partId);
    const pwm =
      (part?.kind === 'led' && block.action === 'brightness') ||
      (part?.kind === 'buzzer' && block.action !== 'stop') ||
      part?.kind === 'servo';
    if (part && pwm) pwmBlocks.set(part.id, [...(pwmBlocks.get(part.id) ?? []), block]);
  }
  const dimmed = new Set([...pwmBlocks.keys()].filter((id) => parts.find((p) => p.id === id)?.kind === 'led'));
  const outputs = parts.flatMap((part) => {
    if (!used.has(part.id) || !(dimmed.has(part.id) || part.kind === 'servo' || (part.kind === 'buzzer' && pwmBlocks.has(part.id)))) return [];
    const pin = part.kind === 'servo' ? part.pins.signal : part.pins.pin;
    const gpio = Number(pinsByName.get(pin)?.code);
    return Number.isNaN(gpio) ? [] : [{ part, pin, slice: (gpio >> 1) & 7, channel: gpio & 1 }];
  });
  outputs.forEach((output, index) => {
    const other = outputs.slice(0, index).find((earlier) => {
      if (earlier.slice !== output.slice) return false;
      const sameFrequency = earlier.part.kind === output.part.kind && output.part.kind !== 'buzzer';
      return earlier.channel === output.channel || !sameFrequency;
    });
    if (!other) return;
    const { part, pin } = output;
    const slicePins = pins.filter((p) => (Number(p.code) >> 1 & 7) === output.slice).map((p) => p.name);
    const problem =
      other.channel === output.channel
        ? `On the Pico, ${other.pin} and ${pin} are one PWM output, so ${other.part.name} and ${part.name} can’t both ` +
          `use it. Move ${part.name} to another pin.`
        : `On the Pico, ${other.pin} and ${pin} share a PWM slice, which has one frequency, so ${other.part.name} and ` +
          `${part.name} can’t have their own. Move ${part.name} off ${listed(slicePins)}.`;
    // A servo's turns, a buzzer's tones and an LED's brightness.
    for (const block of pwmBlocks.get(part.id) ?? []) if (!problems.has(block.id)) problems.set(block.id, problem);
  });

  // Pins read as a voltage, by analogRead or a knob's position.
  const analog = new Set(parts.filter((part) => part.kind === 'potentiometer' && used.has(part.id)).map((part) => part.pins.pin));
  for (const { block } of allBlocks(chart)) for (const pin of pinsReadBy(block, pinsByName, 'analogRead')) analog.add(pin);
  for (const { block } of allBlocks(chart)) {
    const noAdc = pinsReadBy(block, pinsByName, 'analogRead').find((pin) => !pinsByName.get(pin)?.analog);
    const both = pinsReadBy(block, pinsByName, 'digitalRead').find((pin) => analog.has(pin));
    if (noAdc && !problems.has(block.id)) {
      const adcPins = pins.filter((pin) => pin.analog).map((pin) => pin.name);
      problems.set(block.id, `${noAdc} can’t read a voltage: on the Pico, analogRead takes ${listed(adcPins, 'or')}`);
    } else if (both && !problems.has(block.id)) {
      problems.set(block.id, `On the Pico, ${both} can’t be read both ways: reading its voltage turns its digital input off.`);
    }
  }
  return problems;
}

/** "GP8 and GP9", "GP10, GP11, GP26 and GP27". */
function listed(names: string[], last = 'and'): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}`;
}

/** The pins a block's expressions pass to `fn` (digitalRead or analogRead) by name, each time they do. */
function pinsReadBy(block: Block, pins: ReadonlyMap<PinName, PinInfo>, fn: string): PinName[] {
  const calls = (e: Expression): Extract<Expression, { kind: 'call' }>[] =>
    e.kind === 'call'
      ? [e, ...e.args.flatMap(calls)]
      : e.kind === 'unary'
        ? calls(e.operand)
        : e.kind === 'binary'
          ? [...calls(e.left), ...calls(e.right)]
          : [];
  return expressionsOf(block).flatMap((text) => {
    const result = parseExpression(text);
    return (result.ok ? calls(result.expression) : []).flatMap((call) => {
      const [first] = call.args;
      return call.name === fn && first?.kind === 'name' && pins.has(first.name) ? [first.name] : [];
    });
  });
}
