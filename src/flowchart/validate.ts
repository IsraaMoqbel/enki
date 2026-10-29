import type { PinInfo } from '../sim/board';
import { namesIn, parseExpression } from './expression';
import { allBlocks, type Block, type Flowchart, type Variable } from './model';

/** Arduino functions that flowchart expressions can call, with how many values each takes. */
export const FUNCTIONS: Record<string, { min: number; max: number }> = {
  digitalRead: { min: 1, max: 1 },
  analogRead: { min: 1, max: 1 },
  millis: { min: 0, max: 0 },
  random: { min: 1, max: 2 },
};

const CONSTANTS = new Set(['HIGH', 'LOW']);

// Names a variable can't have: C++ keywords, and names that Arduino or the generated code already use.
const RESERVED = new Set([
  ...'alignas alignof asm auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern float for friend goto if inline int long namespace new operator private protected public register return short signed sizeof static struct switch template this throw try typedef typename union unsigned using virtual void volatile while'.split(' '),
  ...'and or not true false HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN setup loop delay delayMicroseconds pinMode digitalWrite analogWrite tone noTone micros Serial String byte word boolean'.split(' '),
  ...Object.keys(FUNCTIONS),
]);

const EMPTY_FIELD: Record<string, string> = {
  delay: 'Type how many milliseconds to wait',
  setVariable: 'Type a value',
  if: 'Type a condition, such as count < 10',
  while: 'Type a condition, such as count < 10',
  repeat: 'Type how many times to repeat',
};

export interface ChartProblems {
  /** What's wrong with each block that has a problem, by block id. */
  blocks: Map<string, string>;
  /** What's wrong with each variable that has a problem, by its index. */
  variables: Map<number, string>;
}

/** Finds what would stop the flowchart from becoming working code on a board with these pins. */
export function validateChart(chart: Flowchart, pins: readonly PinInfo[]): ChartProblems {
  const variableNames = new Set(chart.variables.map((variable) => variable.name));
  const pinNames = new Set(pins.map((pin) => pin.name));

  const checkExpression = (block: Block, text: string): string | undefined => {
    if (!text.trim()) return EMPTY_FIELD[block.type];
    const result = parseExpression(text);
    if (!result.ok) return result.error;
    const { names, calls } = namesIn(result.expression);
    const unknown = names.find((name) => !variableNames.has(name) && !CONSTANTS.has(name) && !pinNames.has(name));
    if (unknown) return `There’s no variable called “${unknown}”`;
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
    }
  };

  const blocks = new Map<string, string>();
  for (const { block } of allBlocks(chart)) {
    const problem = checkBlock(block);
    if (problem) blocks.set(block.id, problem);
  }
  return { blocks, variables: checkVariables(chart.variables) };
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
    let problem: string | undefined;
    if (!name) problem = 'Give the variable a name';
    else if (!/^[A-Za-z_]\w*$/.test(name)) problem = 'Names use letters, digits and _, and can’t start with a digit';
    else if (RESERVED.has(name) || /^A\d+$/.test(name)) problem = `“${name}” already means something in Arduino code; pick another name`;
    else if (variables.findIndex((other) => other.name === name) < index) problem = `Another variable is already called “${name}”`;
    else if (!INITIAL_VALUE[variable.type].pattern.test(variable.initial.trim())) problem = INITIAL_VALUE[variable.type].problem;
    if (problem) problems.set(index, problem);
  });
  return problems;
}
