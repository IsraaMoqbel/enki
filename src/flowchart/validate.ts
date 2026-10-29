import type { PicBoardId } from '../../shared/compileApi';
import type { PartConfig } from '../parts/types';
import type { PinInfo } from '../sim/board';
import { REGISTER_NAMES } from '../sim/pic/registers';
import { namesIn, parseExpression } from './expression';
import { allBlocks, type Block, type Flowchart, type Variable } from './model';
import { PART_CODE, isQuotedText, type PartAction } from './partCode';
import { picProblems } from './picCodegen';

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
  ...'and or not true false HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN setup loop delay delayMicroseconds pinMode digitalWrite analogWrite tone noTone micros pulseIn bitRead Serial String Servo Wire byte word boolean'.split(' '),
  ...'readDistanceCm showDigit i j k m n'.split(' '),
  ...'main config enki_at ENKI_BLOCK_LOW ENKI_BLOCK_HIGH ENKI_REPORT enki_start analog_read analog_write no_tone servo_attach servo_write read_distance_cm show_digit lcd_init lcd_clear lcd_set_cursor lcd_print_text lcd_print_number lcd_print_decimal delay_ms delay_us'.split(' '),
  ...REGISTER_NAMES,
  ...Object.keys(FUNCTIONS),
]);

const EMPTY_FIELD: Partial<Record<Block['type'], string>> = {
  delay: 'Type how many milliseconds to wait',
  setVariable: 'Type a value',
  if: 'Type a condition, such as count < 10',
  while: 'Type a condition, such as count < 10',
  repeat: 'Type how many times to repeat',
  partAction: 'Fill in every setting',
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
 * Finds what would stop the flowchart from becoming working code on a board with these pins and parts. On a PIC
 * (`pic`) it also checks what only that chip can't do (picProblems).
 */
export function validateChart(
  chart: Flowchart,
  pins: readonly PinInfo[],
  parts: readonly PartConfig[] = [],
  pic?: PicBoardId,
): ChartProblems {
  const variableNames = new Set(chart.variables.map((variable) => variable.name));
  const pinNames = new Set(pins.map((pin) => pin.name));
  const partsByName = new Map(parts.map((part) => [part.name, part]));

  const checkName = (name: string): string | undefined => {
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
    return undefined;
  };
  const readingsOf = (partName: string) => PART_CODE[partsByName.get(partName)!.kind].readings.map((r) => r.id);

  const checkExpression = (block: Block, text: string): string | undefined => {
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
    return undefined;
  };

  const checkPartAction = (block: Extract<Block, { type: 'partAction' }>): string | undefined => {
    const part = parts.find((p) => p.id === block.partId);
    if (!part) return 'This part isn’t in the project any more';
    const action: PartAction | undefined = PART_CODE[part.kind].actions.find((a) => a.id === block.action);
    if (!action) return `${part.name} can’t do that`;
    const problem = action.problem?.(part, pins);
    if (problem) return problem;
    for (const setting of action.settings) {
      const text = block.settings[setting.id] ?? '';
      if (!text.trim() && setting.optional) continue;
      if (setting.kind === 'text' && isQuotedText(text)) {
        if (!/^\s*"[^"]*"\s*$/.test(text)) return 'Text goes between two " marks, with no " inside';
        continue;
      }
      const problem = checkExpression(block, text);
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
        return checkExpression(block, block.value);
      case 'if':
      case 'while':
        return checkExpression(block, block.condition);
      case 'repeat':
        return checkExpression(block, block.times);
      case 'partAction':
        return checkPartAction(block);
    }
  };

  const blocks = new Map<string, string>();
  for (const { block } of allBlocks(chart)) {
    const problem = checkBlock(block);
    if (problem) blocks.set(block.id, problem);
  }
  if (pic) {
    for (const [id, problem] of picProblems(chart, parts, pins, pic)) if (!blocks.has(id)) blocks.set(id, problem);
  }
  return { blocks, variables: checkVariables(chart.variables), parts: checkPartNames(parts, variableNames) };
}

/** Why `name` can't be used for a variable or part, if it can't. */
function nameProblem(name: string): string | undefined {
  if (!name) return 'Give it a name';
  if (!/^[A-Za-z_]\w*$/.test(name)) return 'Names use letters, digits and _, and can’t start with a digit';
  if (RESERVED.has(name) || /^A\d+$/.test(name)) return `“${name}” already means something in Arduino or PIC code; pick another name`;
  return undefined;
}

const INITIAL_VALUE: Record<Variable['type'], { pattern: RegExp; problem: string }> = {
  whole: { pattern: /^-?\d+$/, problem: 'Start value must be a whole number, such as 0' },
  decimal: { pattern: /^-?(\d+\.?\d*|\.\d+)$/, problem: 'Start value must be a number, such as 0.5' },
  boolean: { pattern: /^(true|false)$/, problem: 'Start value must be true or false' },
};

function checkVariables(variables: Variable[]): Map<number, string> {
  const problems = new Map<number, string>();
  variables.forEach((variable, index) => {
    const { name } = variable;
    let problem = nameProblem(name);
    if (!problem && variables.findIndex((other) => other.name === name) < index) problem = `Another variable is already called “${name}”`;
    if (!problem && !INITIAL_VALUE[variable.type].pattern.test(variable.initial.trim())) problem = INITIAL_VALUE[variable.type].problem;
    if (problem) problems.set(index, problem);
  });
  return problems;
}

function checkPartNames(parts: readonly PartConfig[], variableNames: ReadonlySet<string>): Map<string, string> {
  const problems = new Map<string, string>();
  parts.forEach((part, index) => {
    let problem = nameProblem(part.name);
    if (!problem && parts.findIndex((other) => other.name === part.name) < index) problem = `Another part is already called “${part.name}”`;
    if (!problem && variableNames.has(part.name)) problem = `A variable is already called “${part.name}”`;
    if (problem) problems.set(part.id, problem);
  });
  return problems;
}
