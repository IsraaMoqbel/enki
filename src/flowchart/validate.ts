import type { Diagnostic, PicBoardId } from '../../shared/compileApi';
import { isWired, unwiredPins } from '../parts/partTypes';
import type { PartConfig } from '../parts/types';
import { serialPins, type BoardModel } from '../sim/boards';
import { REGISTER_NAMES } from '../sim/pic/registers';
import type { ProgramError } from '../sim/pico/traceback';
import { TYPED, blockReadsTyped, typeReader, typedNumber, usedParts, type LineOwner } from './codegen';
import { namesIn, parseExpression, type Expression } from './expression';
import { allBlocks, type Block, type Flowchart, type Variable } from './model';
import { PART_CODE, isQuotedText, type PartAction } from './partCode';
import { picProblems } from './picCodegen';
import { PYTHON_RESERVED, picoProblems } from './pythonCodegen';

/** Arduino functions that flowchart expressions can call, with how many values each takes. */
export const FUNCTIONS: Record<string, { min: number; max: number }> = {
  digitalRead: { min: 1, max: 1 },
  analogRead: { min: 1, max: 1 },
  millis: { min: 0, max: 0 },
  random: { min: 1, max: 2 },
  map: { min: 5, max: 5 },
  constrain: { min: 3, max: 3 },
  min: { min: 2, max: 2 },
  max: { min: 2, max: 2 },
  abs: { min: 1, max: 1 },
};

const CONSTANTS = new Set(['HIGH', 'LOW']);

// Names a variable or part can't have: C++ keywords, and names that Arduino, the PIC's C (registers and Enki's library)
// or the generated code already use.
const RESERVED = new Set([
  ...'alignas alignof asm auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern float for friend goto if inline int long namespace new operator private protected public register return short signed sizeof static struct switch template this throw try typedef typename union unsigned using virtual void volatile while'.split(' '),
  ...'and or not true false HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN setup loop delay delayMicroseconds pinMode digitalWrite analogWrite tone noTone micros pulseIn bitRead Serial String Servo LiquidCrystal LiquidCrystal_I2C Wire byte word boolean'.split(' '),
  ...'readDistanceCm showDigit readTyped enkiAt enkiWait i j k m n'.split(' '),
  ...'matrixSend matrixRow matrixDot matrixClear matrixStart shiftOut'.split(' '),
  // Arduino.h's other macros: a variable named PI would become a number.
  ...'BIN CHANGE DEC DEFAULT DEG_TO_RAD DISPLAY EULER EXTERNAL FALLING HALF_PI HEX INTERNAL INTERNAL1V1 INTERNAL2V56 LSBFIRST MSBFIRST OCT PI RAD_TO_DEG RISING SERIAL TWO_PI PA PB PC PD PE PF PG PH PJ PK PL bit bitClear bitSet bitToggle bitWrite degrees highByte interrupts lowByte noInterrupts radians round sq'.split(' '),
  ...'main config enki_at enki_wait ENKI_BLOCK_LOW ENKI_BLOCK_HIGH ENKI_REPORT enki_start analog_read analog_write no_tone servo_attach servo_write read_distance_cm show_digit lcd_init lcd_init_pins LCD_PINS lcd_clear lcd_set_cursor lcd_print_text lcd_print_number lcd_print_decimal delay_ms delay_us'.split(' '),
  ...'matrix_send matrix_row matrix_dot matrix_clear matrix_start'.split(' '),
  ...'serial_begin serial_write serial_print_text serial_print_number serial_print_decimal serial_new_line serial_available serial_read serial_line serial_read_line serial_line_is serial_line_number serial_line_decimal'.split(' '),
  TYPED,
  ...REGISTER_NAMES,
  ...Object.keys(FUNCTIONS),
]);

const NO_SERIAL = 'This board has no serial port that the serial monitor shows';

// Text to show, as typed in a Print block or an LCD's print: "quoted text", or a value.
const QUOTED_TEXT = /^\s*"[^"]*"\s*$/;
const QUOTED_TEXT_PROBLEM = 'Text goes between two " marks, with no " inside';

const EMPTY_FIELD: Partial<Record<Block['type'], string>> = {
  delay: 'Type how many milliseconds to wait',
  setVariable: 'Type a value',
  if: 'Type a condition, such as count < 10',
  while: 'Type a condition, such as count < 10',
  repeat: 'Type how many times to repeat',
  partAction: 'Fill in every setting',
  print: 'Type "text" in quotes, or a value',
};

export interface ChartProblems {
  /** What's wrong with each block that has a problem, by block id. */
  blocks: Map<string, string>;
  /** What's wrong with each variable that has a problem, by its index. */
  variables: Map<number, string>;
  /** What's wrong with each part's name, by part id. */
  parts: Map<string, string>;
}

export function problemCount(problems: ChartProblems): number {
  return problems.blocks.size + problems.variables.size + problems.parts.size;
}

/**
 * Finds what would stop the flowchart from becoming working code on `board` with these parts. On a PIC it also checks
 * what only that chip can't do (picProblems), on the Pico what only it can't (picoProblems), and on an Arduino board
 * brightness on a pin whose timer a tone or a servo needs (timerProblems).
 */
export function validateChart(chart: Flowchart, board: BoardModel, parts: readonly PartConfig[] = []): ChartProblems {
  const { pins } = board;
  const pic = board.language === 'c' ? (board.id as PicBoardId) : undefined;
  const variableNames = new Set(chart.variables.map((variable) => variable.name));
  const pinNames = new Set(pins.map((pin) => pin.name));
  const partsByName = new Map(parts.map((part) => [part.name, part]));

  const checkName = (name: string): string | undefined => {
    if (name === TYPED) return board.serial ? undefined : NO_SERIAL;
    if (!name.includes('.')) {
      if (variableNames.has(name) || CONSTANTS.has(name) || pinNames.has(name)) return undefined;
      if (partsByName.has(name)) return `Use one of ${name}’s readings, such as ${name}.${readingsOf(name)[0] ?? '…'}`;
      return `There’s no variable called “${name}”`;
    }
    const [partName, reading] = name.split('.');
    const part = partsByName.get(partName);
    if (!part) return `There’s no part called “${partName}”`;
    const readings = readingsOf(partName);
    if (!readings.includes(reading)) {
      return readings.length
        ? `${partName} has no reading called “${reading}”; it has ${readings.join(', ')}`
        : `${partName} has no readings`;
    }
    return notWired(part);
  };
  const readingsOf = (partName: string) => PART_CODE[partsByName.get(partName)!.kind].readings.map((r) => r.id);

  /**
   * `takesTyped`: the value can be typed alone, as Print shows the text typed and a number variable is set to the
   * number it starts with (typedNumber).
   */
  const checkExpression = (block: Block, text: string, takesTyped = false): string | undefined => {
    if (!text.trim()) return EMPTY_FIELD[block.type];
    const result = parseExpression(text);
    if (!result.ok) return result.error;
    const { names, calls } = namesIn(result.expression);
    for (const name of names) {
      const problem = checkName(name);
      if (problem) return problem;
    }
    for (const call of calls) {
      const takes = FUNCTIONS[call.name];
      if (!takes) return `Enki doesn’t know a function called “${call.name}”`;
      if (call.args < takes.min || call.args > takes.max) {
        const count = takes.min === takes.max ? `${takes.min}` : `${takes.min} or ${takes.max}`;
        return `${call.name}(…) takes ${count} value${takes.max === 1 ? '' : 's'}`;
      }
    }
    return textProblem(result.expression, takesTyped) ?? remainderProblem(result.expression);
  };
  const typeOf = typeReader(chart, parts, pins);
  /** % with a decimal, which C can't work out, so it's a problem on every board, the Pico's too (roadmap week 76). */
  const remainderProblem = (e: Expression): string | undefined => {
    if (e.kind === 'binary' && e.operator === '%' && (typeOf(e.left) === 'decimal' || typeOf(e.right) === 'decimal')) {
      return '% is what’s left after dividing whole numbers, so both its sides must be whole numbers';
    }
    const inside = e.kind === 'call' ? e.args : e.kind === 'unary' ? [e.operand] : e.kind === 'binary' ? [e.left, e.right] : [];
    for (const part of inside) {
      const problem = remainderProblem(part);
      if (problem) return problem;
    }
    return undefined;
  };

  const checkPartAction = (block: Extract<Block, { type: 'partAction' }>): string | undefined => {
    const part = parts.find((p) => p.id === block.partId);
    if (!part) return 'This part isn’t in the project any more';
    const unwired = notWired(part);
    if (unwired) return unwired;
    const action: PartAction | undefined = PART_CODE[part.kind].actions.find((a) => a.id === block.action);
    if (!action) return `${part.name} can’t do that`;
    const problem = action.problem?.(part, pins);
    if (problem) return problem;
    for (const setting of action.settings) {
      const text = block.settings[setting.id] ?? '';
      if (!text.trim() && setting.optional) continue;
      if (setting.kind === 'text' && isQuotedText(text)) {
        if (!QUOTED_TEXT.test(text)) return QUOTED_TEXT_PROBLEM;
        continue;
      }
      const problem = checkExpression(block, text, setting.kind === 'text');
      if (problem) return `${setting.label}: ${problem}`;
    }
    const optional = action.settings.filter((setting) => setting.optional);
    const filled = optional.filter((setting) => (block.settings[setting.id] ?? '').trim());
    if (filled.length > 0 && filled.length < optional.length) {
      return `Fill in ${optional.map((s) => s.label.replace(/^at /, '')).join(' and ')}, or leave all empty`;
    }
    return undefined;
  };

  const checkBlock = (block: Block): string | undefined => {
    switch (block.type) {
      case 'writePin':
        return pins.some((pin) => pin.name === block.pin && pin.digital) ? undefined : `This board has no digital pin ${block.pin}`;
      case 'delay':
        return checkExpression(block, block.milliseconds);
      case 'setVariable':
        if (!block.variable) return 'Choose a variable, or add one under Variables';
        if (!variableNames.has(block.variable)) return `There’s no variable called “${block.variable}”`;
        return checkExpression(block, block.value, typedNumber(block, chart) !== undefined);
      case 'if':
      case 'while':
        return checkExpression(block, block.condition);
      case 'repeat':
        return checkExpression(block, block.times);
      case 'partAction':
        return checkPartAction(block);
      case 'print':
        if (!board.serial) return NO_SERIAL;
        if (!isQuotedText(block.text)) return checkExpression(block, block.text, true);
        return QUOTED_TEXT.test(block.text) ? undefined : QUOTED_TEXT_PROBLEM;
    }
  };

  const blocks = new Map<string, string>();
  for (const { block } of allBlocks(chart)) {
    const problem = checkBlock(block);
    if (problem) blocks.set(block.id, problem);
  }
  // What a PIC can't do, and who has the serial port's pins, are about the parts the code has: those wired.
  const wired = parts.filter(isWired);
  if (pic) {
    for (const [id, problem] of picProblems(chart, wired, pins, pic)) if (!blocks.has(id)) blocks.set(id, problem);
  }
  if (board.language === 'python') {
    for (const [id, problem] of picoProblems(chart, wired, pins)) if (!blocks.has(id)) blocks.set(id, problem);
  }
  for (const [id, problem] of timerProblems(chart, board, wired)) if (!blocks.has(id)) blocks.set(id, problem);
  const serialUser = serialPinUser(chart, board, wired);
  for (const { block } of allBlocks(chart)) {
    const serial = block.type === 'print' ? 'Print' : blockReadsTyped(block) ? TYPED : undefined;
    if (serial && serialUser && !blocks.has(block.id)) {
      blocks.set(block.id, `${serial} uses the serial port, on pins ${serialUser}. Move it to another pin.`);
    }
  }
  const python = board.language === 'python';
  return { blocks, variables: checkVariables(chart.variables, python), parts: checkPartNames(parts, variableNames, python) };
}

/** What a block that uses `part` says while any of its pins isn't wired. */
function notWired(part: PartConfig): string | undefined {
  const pins = unwiredPins(part);
  if (!pins.length) return undefined;
  const labels = pins.map((pin) => pin.label);
  const which =
    labels.length === 1 && labels[0] === 'Pin'
      ? 'pin'
      : `${labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}` : labels[0]} pin${labels.length > 1 ? 's' : ''}`;
  return `${part.name} isn’t wired: drag a wire from its ${which} to the board`;
}

/**
 * On an Arduino board, brightness on a pin whose timer tone() or the Servo library takes, in a flowchart that plays
 * tones or turns a servo, by block id: the pin doesn't dim while the timer does the other job (BoardModel.timers).
 */
function timerProblems(chart: Flowchart, board: BoardModel, parts: readonly PartConfig[]): Map<string, string> {
  const problems = new Map<string, string>();
  if (!board.timers) return problems;
  const partsById = new Map(parts.map((part) => [part.id, part]));
  const actions = allBlocks(chart).flatMap(({ block }) =>
    block.type === 'partAction' && partsById.has(block.partId) ? [{ block, part: partsById.get(block.partId)! }] : [],
  );
  const tones = actions.some(({ block, part }) => part.kind === 'buzzer' && block.action !== 'stop');
  const used = usedParts(chart, parts);
  const servos = parts.some((part) => part.kind === 'servo' && used.has(part.id));
  const { tone, servo } = board.timers;
  const name = board.name.replace(' (bare chip)', '');
  for (const { block, part } of actions) {
    if (part.kind !== 'led' || block.action !== 'brightness') continue;
    const pin = part.pins.pin;
    const clash =
      tones && tone.pins.includes(pin)
        ? { by: 'tones', timer: tone.timer }
        : servos && servo?.pins.includes(pin)
          ? { by: 'servos', timer: servo.timer }
          : undefined;
    if (!clash) continue;
    const problem = `On the ${name}, ${clash.by} and brightness on pin ${pin} both need timer ${clash.timer}.`;
    problems.set(block.id, `${problem} Move the LED to another ~ pin.`);
  }
  return problems;
}

/**
 * When a flowchart prints or reads typed, the serial port has its pins, as on a real board: a Set pin block or a part
 * the flowchart uses on one of them is a problem. Says which: "0 and 1, but led1 uses pin 0".
 */
function serialPinUser(chart: Flowchart, board: BoardModel, parts: readonly PartConfig[]): string | undefined {
  const taken = serialPins(board);
  if (!taken.length) return undefined;
  const used = usedParts(chart, parts);
  const users = [
    ...allBlocks(chart).flatMap(({ block }) => (block.type === 'writePin' ? [{ name: 'A Set pin block', pin: block.pin }] : [])),
    ...parts.filter((part) => used.has(part.id)).flatMap((part) => Object.values(part.pins).map((pin) => ({ name: part.name, pin }))),
  ];
  const user = users.find(({ pin }) => taken.includes(pin));
  if (!user) return undefined;
  return `${taken.join(' and ')}, but ${user.name} uses pin ${user.pin}`;
}

/**
 * Where typed and "text in quotes" can go: typed compared with text (typed == "on"), or typed alone where a block
 * `takesTyped`, as Print shows it and a number variable is set to the number it starts with. They're text, so they
 * can't be worked out with, or be a condition on their own.
 */
function textProblem(e: Expression, takesTyped: boolean): string | undefined {
  const isTyped = (side: Expression) => side.kind === 'name' && side.name === TYPED;
  if (takesTyped && isTyped(e)) return undefined;
  if (e.kind === 'binary' && (e.operator === '==' || e.operator === '!=')) {
    if ((isTyped(e.left) && e.right.kind === 'text') || (e.left.kind === 'text' && isTyped(e.right))) return undefined;
  }
  if (isTyped(e)) return 'typed is text: compare it with text in quotes, as in typed == "on", or set a number variable to it for the number typed';
  if (e.kind === 'text') return 'Text in quotes is for comparing with typed, as in typed == "on"';
  const parts = e.kind === 'call' ? e.args : e.kind === 'unary' ? [e.operand] : e.kind === 'binary' ? [e.left, e.right] : [];
  for (const part of parts) {
    const problem = textProblem(part, false);
    if (problem) return problem;
  }
  return undefined;
}

/**
 * Puts the compiler's errors on the blocks and variables whose code they're in, using the generated code's
 * `lineOwners`. Returns them as problems, with the errors that aren't in any block's code. Code made from a flowchart
 * without problems should compile, so these are rare: a variable named after a macro in the board's headers, such as
 * the AVR's TCCR1A. avr-gcc reports some of those only in the header, as an error "in definition of macro" in the
 * compiler's `output`, so a variable with that macro's name gets it.
 */
export function placeCompileErrors(
  diagnostics: readonly Diagnostic[],
  lineOwners: readonly (LineOwner | undefined)[],
  chart: Flowchart,
  output = '',
): { problems: ChartProblems; unplaced: Diagnostic[] } {
  const problems: ChartProblems = { blocks: new Map(), variables: new Map(), parts: new Map() };
  const unplaced: Diagnostic[] = [];
  for (const diagnostic of diagnostics.filter((d) => d.severity === 'error')) {
    const owner = lineOwners[diagnostic.line - 1];
    const says = `The compiler says: ${diagnostic.message}`;
    if (owner && 'block' in owner) {
      if (!problems.blocks.has(owner.block)) problems.blocks.set(owner.block, says);
    } else if (owner && !problems.variables.has(owner.variable)) {
      // Start values are checked, so it's the name.
      const name = chart.variables[owner.variable]?.name;
      problems.variables.set(owner.variable, `“${name}” may already mean something in the board’s code; try another name. ${says}`);
    } else if (!owner) {
      unplaced.push(diagnostic);
    }
  }
  const macro = /error: (.*)\n(?:.*\n){0,3}?.*note: in definition of macro '(\w+)'/.exec(output);
  const index = macro ? chart.variables.findIndex((variable) => variable.name === macro[2]) : -1;
  if (macro && index >= 0 && !problems.variables.has(index)) {
    problems.variables.set(index, `“${macro[2]}” already means something in the board’s code; try another name. The compiler says: ${macro[1]}`);
  }
  return { problems, unplaced };
}

/**
 * Puts an error MicroPython reports as it runs code made from a flowchart on the block or variable whose code it's in,
 * using the code's `lineOwners`: the innermost line of the traceback that one wrote, so an error in a function of
 * Enki's shows on the block that called it. Null if none wrote any of them.
 */
export function placeProgramError(error: ProgramError, lineOwners: readonly (LineOwner | undefined)[]): ChartProblems | null {
  const says = `MicroPython says: ${error.message}`;
  for (const line of [...error.lines].reverse()) {
    const owner = lineOwners[line - 1];
    if (!owner) continue;
    const problems: ChartProblems = { blocks: new Map(), variables: new Map(), parts: new Map() };
    if ('block' in owner) problems.blocks.set(owner.block, says);
    else problems.variables.set(owner.variable, says);
    return problems;
  }
  return null;
}

/** Both sets of problems; where both have one for the same thing, the first's. */
export function mergeProblems(first: ChartProblems, second: ChartProblems): ChartProblems {
  const merge = <K,>(a: Map<K, string>, b: Map<K, string>) => new Map([...b, ...a]);
  return {
    blocks: merge(first.blocks, second.blocks),
    variables: merge(first.variables, second.variables),
    parts: merge(first.parts, second.parts),
  };
}

/**
 * Why `name` can't be used for a variable or part, if it can't. On the Pico (`python`), names MicroPython's code uses
 * can't be either, nor a pin's (GP13).
 */
function nameProblem(name: string, python: boolean): string | undefined {
  if (!name) return 'Give it a name';
  if (!/^[A-Za-z_]\w*$/.test(name)) return 'Names use letters, digits and _, and can’t start with a digit';
  if (RESERVED.has(name) || /^A\d+$/.test(name)) return `“${name}” already means something in Arduino or PIC code; pick another name`;
  if (python && (PYTHON_RESERVED.has(name) || /^GP\d+$/.test(name))) return `“${name}” already means something in MicroPython; pick another name`;
  return undefined;
}

const INITIAL_VALUE: Record<Variable['type'], { pattern: RegExp; problem: string }> = {
  whole: { pattern: /^-?\d+$/, problem: 'Start value must be a whole number, such as 0' },
  decimal: { pattern: /^-?(\d+\.?\d*|\.\d+)$/, problem: 'Start value must be a number, such as 0.5' },
  boolean: { pattern: /^(true|false)$/, problem: 'Start value must be true or false' },
};

function checkVariables(variables: Variable[], python: boolean): Map<number, string> {
  const problems = new Map<number, string>();
  variables.forEach((variable, index) => {
    const { name } = variable;
    let problem = nameProblem(name, python);
    if (!problem && variables.findIndex((other) => other.name === name) < index) problem = `Another variable is already called “${name}”`;
    if (!problem && !INITIAL_VALUE[variable.type].pattern.test(variable.initial.trim())) problem = INITIAL_VALUE[variable.type].problem;
    if (problem) problems.set(index, problem);
  });
  return problems;
}

function checkPartNames(parts: readonly PartConfig[], variableNames: ReadonlySet<string>, python: boolean): Map<string, string> {
  const problems = new Map<string, string>();
  parts.forEach((part, index) => {
    let problem = nameProblem(part.name, python);
    if (!problem && parts.findIndex((other) => other.name === part.name) < index) problem = `Another part is already called “${part.name}”`;
    if (!problem && variableNames.has(part.name)) problem = `A variable is already called “${part.name}”`;
    if (problem) problems.set(part.id, problem);
  });
  return problems;
}
