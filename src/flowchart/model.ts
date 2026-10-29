import type { PartConfig } from '../parts/types';
import type { PinName } from '../sim/board';
import { PART_CODE, isQuotedText } from './partCode';

// A flowchart is stored as a tree: Setup and Loop each hold a list of blocks, and If, Repeat and While blocks hold
// lists of their own. Expressions (conditions, times, values) are kept as the text the user typed; see expression.ts.

export interface WritePinBlock {
  id: string;
  type: 'writePin';
  pin: PinName;
  level: 'HIGH' | 'LOW';
}

export interface DelayBlock {
  id: string;
  type: 'delay';
  milliseconds: string;
}

export interface SetVariableBlock {
  id: string;
  type: 'setVariable';
  variable: string;
  value: string;
}

export interface IfBlock {
  id: string;
  type: 'if';
  condition: string;
  then: Block[];
  else: Block[];
}

export interface RepeatBlock {
  id: string;
  type: 'repeat';
  times: string;
  body: Block[];
}

export interface WhileBlock {
  id: string;
  type: 'while';
  condition: string;
  body: Block[];
}

/** Makes a part do something, such as turn an LED on. See partCode.ts for each part's actions. */
export interface PartActionBlock {
  id: string;
  type: 'partAction';
  partId: string;
  action: string;
  /** What the user typed for each of the action's settings, by setting id. */
  settings: Record<string, string>;
}

/** Shows text or a value in the serial monitor, as Arduino's Serial.print and println do. */
export interface PrintBlock {
  id: string;
  type: 'print';
  /** "Quoted text", or a value. */
  text: string;
  /** Whether a new line starts after it (println). */
  newLine: boolean;
}

export type Block =
  | WritePinBlock
  | DelayBlock
  | SetVariableBlock
  | IfBlock
  | RepeatBlock
  | WhileBlock
  | PartActionBlock
  | PrintBlock;
export type BlockType = Block['type'];

export type VariableType = 'whole' | 'decimal' | 'boolean';

export interface Variable {
  name: string;
  type: VariableType;
  initial: string;
}

export interface Flowchart {
  variables: Variable[];
  /** Runs once when the board starts. */
  setup: Block[];
  /** Runs again and again after Setup. */
  loop: Block[];
}

/**
 * Names a list of blocks: "setup", "loop", or a block's id and branch, as in "<id>.then", "<id>.else", "<id>.body".
 */
export type ListKey = string;

export const EMPTY_FLOWCHART: Flowchart = { variables: [], setup: [], loop: [] };

/** A new block with starting values. A part action block needs `defaults.part`, and starts with its first action. */
export function newBlock(type: BlockType, defaults: { pin: PinName; variable: string; part?: PartConfig }): Block {
  const id = crypto.randomUUID();
  switch (type) {
    case 'partAction': {
      const part = defaults.part!;
      const action = PART_CODE[part.kind].actions[0];
      const settings = Object.fromEntries(action.settings.map((setting) => [setting.id, setting.initial]));
      return { id, type, partId: part.id, action: action.id, settings };
    }
    case 'writePin':
      return { id, type, pin: defaults.pin, level: 'HIGH' };
    case 'delay':
      return { id, type, milliseconds: '1000' };
    case 'setVariable':
      return { id, type, variable: defaults.variable, value: '0' };
    case 'if':
      return { id, type, condition: '', then: [], else: [] };
    case 'repeat':
      return { id, type, times: '3', body: [] };
    case 'while':
      return { id, type, condition: '', body: [] };
    case 'print':
      return { id, type, text: '"Hello"', newLine: true };
  }
}

/** The lists a block holds, by key. */
export function childLists(block: Block): [ListKey, Block[]][] {
  switch (block.type) {
    case 'if':
      return [
        [`${block.id}.then`, block.then],
        [`${block.id}.else`, block.else],
      ];
    case 'repeat':
    case 'while':
      return [[`${block.id}.body`, block.body]];
    default:
      return [];
  }
}

/** Returns the chart with `change` applied to every list of blocks, innermost lists first. */
function mapLists(chart: Flowchart, change: (key: ListKey, blocks: Block[]) => Block[]): Flowchart {
  const mapList = (key: ListKey, blocks: Block[]) => change(key, blocks.map(mapBlock));
  const mapBlock = (block: Block): Block => {
    switch (block.type) {
      case 'if':
        return { ...block, then: mapList(`${block.id}.then`, block.then), else: mapList(`${block.id}.else`, block.else) };
      case 'repeat':
      case 'while':
        return { ...block, body: mapList(`${block.id}.body`, block.body) };
      default:
        return block;
    }
  };
  return { ...chart, setup: mapList('setup', chart.setup), loop: mapList('loop', chart.loop) };
}

/** Every block in the chart with the list it's in, outer blocks before the blocks inside them. */
export function allBlocks(chart: Flowchart): { block: Block; list: ListKey; index: number }[] {
  const found: { block: Block; list: ListKey; index: number }[] = [];
  const visit = (list: ListKey, blocks: Block[]) =>
    blocks.forEach((block, index) => {
      found.push({ block, list, index });
      for (const [key, children] of childLists(block)) visit(key, children);
    });
  visit('setup', chart.setup);
  visit('loop', chart.loop);
  return found;
}

export function findBlock(chart: Flowchart, id: string) {
  return allBlocks(chart).find((entry) => entry.block.id === id);
}

export function insertBlock(chart: Flowchart, list: ListKey, index: number, block: Block): Flowchart {
  return mapLists(chart, (key, blocks) => (key === list ? [...blocks.slice(0, index), block, ...blocks.slice(index)] : blocks));
}

export function removeBlock(chart: Flowchart, id: string): Flowchart {
  return mapLists(chart, (_key, blocks) => blocks.filter((block) => block.id !== id));
}

export function updateBlock(chart: Flowchart, id: string, update: (block: Block) => Block): Flowchart {
  return mapLists(chart, (_key, blocks) => blocks.map((block) => (block.id === id ? update(block) : block)));
}

/** Whether `list` is one of the lists inside block `id`, at any depth. A block can't be moved into itself. */
export function isInside(chart: Flowchart, id: string, list: ListKey): boolean {
  const block = findBlock(chart, id)?.block;
  if (!block) return false;
  const inner = allBlocks({ variables: [], setup: [block], loop: [] }).flatMap(({ block }) => childLists(block));
  return inner.some(([key]) => key === list);
}

/**
 * Changes name `from` to `to` in Set variable blocks and in every expression. Renaming a part uses this too, for
 * its readings (knob1.position).
 */
export function renameVariable(chart: Flowchart, from: string, to: string): Flowchart {
  const isName = /^[A-Za-z_]\w*$/;
  if (!isName.test(from) || !isName.test(to)) return chart;
  const word = new RegExp(`\\b${from}\\b`, 'g');
  const rename = (text: string) => text.replace(word, to);
  return mapLists(chart, (_key, blocks) =>
    blocks.map((block): Block => {
      switch (block.type) {
        case 'setVariable':
          return { ...block, variable: block.variable === from ? to : block.variable, value: rename(block.value) };
        case 'delay':
          return { ...block, milliseconds: rename(block.milliseconds) };
        case 'if':
        case 'while':
          return { ...block, condition: rename(block.condition) };
        case 'repeat':
          return { ...block, times: rename(block.times) };
        case 'partAction':
          return { ...block, settings: Object.fromEntries(Object.entries(block.settings).map(([id, text]) => [id, rename(text)])) };
        case 'print':
          return { ...block, text: isQuotedText(block.text) ? block.text : rename(block.text) };
        default:
          return block;
      }
    }),
  );
}

/** Changes the pin of every Set pin block, as when the board changes. */
export function changePins(chart: Flowchart, change: (pin: PinName) => PinName): Flowchart {
  return mapLists(chart, (_key, blocks) =>
    blocks.map((block) => (block.type === 'writePin' ? { ...block, pin: change(block.pin) } : block)),
  );
}

/** Moves block `id` so that it ends up at `index` in `list`, as counted before the move. */
export function moveBlock(chart: Flowchart, id: string, list: ListKey, index: number): Flowchart {
  const from = findBlock(chart, id);
  if (!from || isInside(chart, id, list)) return chart;
  const target = from.list === list && from.index < index ? index - 1 : index;
  return insertBlock(removeBlock(chart, id), list, target, from.block);
}
