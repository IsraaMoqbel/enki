import { describe, expect, test } from 'vitest';
import {
  EMPTY_FLOWCHART,
  allBlocks,
  insertBlock,
  isInside,
  moveBlock,
  newBlock,
  removeBlock,
  renameVariable,
  updateBlock,
  type Block,
  type BlockType,
  type Flowchart,
} from './model';

const DEFAULTS = { pin: '13', variable: '' };

function add(chart: Flowchart, list: string, type: BlockType, change: Partial<Block> = {}) {
  const block = { ...newBlock(type, DEFAULTS), ...change } as Block;
  const index = allBlocks(chart).filter((entry) => entry.list === list).length;
  return { chart: insertBlock(chart, list, index, block), id: block.id };
}

/** One line per block, indented by depth, for readable expectations. */
function outline(blocks: Block[], depth = 0): string[] {
  return blocks.flatMap((block) => {
    const line = '  '.repeat(depth) + describe(block);
    if (block.type === 'if') return [line, ...outline(block.then, depth + 1), '  '.repeat(depth) + 'else', ...outline(block.else, depth + 1)];
    if (block.type === 'repeat' || block.type === 'while') return [line, ...outline(block.body, depth + 1)];
    return [line];
  });
  function describe(block: Block) {
    switch (block.type) {
      case 'writePin':
        return `pin ${block.pin} ${block.level}`;
      case 'delay':
        return `wait ${block.milliseconds}`;
      default:
        return block.type;
    }
  }
}

test('builds a traffic light from blocks', () => {
  let chart = EMPTY_FLOWCHART;
  const steps: [string, Partial<Block>][] = [
    ['writePin', { pin: '2', level: 'HIGH' }],
    ['delay', { milliseconds: '3000' }],
    ['writePin', { pin: '2', level: 'LOW' }],
    ['writePin', { pin: '3', level: 'HIGH' }],
    ['delay', { milliseconds: '1000' }],
    ['writePin', { pin: '3', level: 'LOW' }],
  ];
  for (const [type, change] of steps) chart = add(chart, 'loop', type as BlockType, change).chart;

  expect(outline(chart.loop)).toEqual(['pin 2 HIGH', 'wait 3000', 'pin 2 LOW', 'pin 3 HIGH', 'wait 1000', 'pin 3 LOW']);
  expect(chart.setup).toEqual([]);
});

describe('moving blocks', () => {
  function threeWaits() {
    let chart = EMPTY_FLOWCHART;
    const ids = ['1', '2', '3'].map((ms) => {
      const added = add(chart, 'loop', 'delay', { milliseconds: ms });
      chart = added.chart;
      return added.id;
    });
    return { chart, ids };
  }

  test('down within the same list, counting positions before the move', () => {
    const { chart, ids } = threeWaits();
    expect(outline(moveBlock(chart, ids[0], 'loop', 2).loop)).toEqual(['wait 2', 'wait 1', 'wait 3']);
    expect(outline(moveBlock(chart, ids[0], 'loop', 3).loop)).toEqual(['wait 2', 'wait 3', 'wait 1']);
  });

  test('up within the same list, and into another list', () => {
    const { chart, ids } = threeWaits();
    expect(outline(moveBlock(chart, ids[2], 'loop', 0).loop)).toEqual(['wait 3', 'wait 1', 'wait 2']);
    const moved = moveBlock(chart, ids[1], 'setup', 0);
    expect(outline(moved.setup)).toEqual(['wait 2']);
    expect(outline(moved.loop)).toEqual(['wait 1', 'wait 3']);
  });

  test('into a branch, but never into the block itself', () => {
    let { chart, id: ifId } = add(EMPTY_FLOWCHART, 'loop', 'if');
    const repeat = add(chart, `${ifId}.then`, 'repeat');
    chart = repeat.chart;
    const wait = add(chart, 'loop', 'delay');
    chart = moveBlock(wait.chart, wait.id, `${repeat.id}.body`, 0);
    expect(outline(chart.loop)).toEqual(['if', '  repeat', '    wait 1000', 'else']);

    expect(isInside(chart, ifId, `${repeat.id}.body`)).toBe(true);
    expect(moveBlock(chart, ifId, `${repeat.id}.body`, 0)).toBe(chart);
    expect(moveBlock(chart, ifId, `${ifId}.else`, 0)).toBe(chart);
  });
});

test('renaming a variable updates the blocks that use it, and only whole names', () => {
  const chart: Flowchart = {
    variables: [{ name: 'counter', type: 'whole', initial: '0' }],
    setup: [],
    loop: [
      { id: 'a', type: 'setVariable', variable: 'count', value: 'count + count2' },
      { id: 'b', type: 'while', condition: 'count < 10 and my_count', body: [{ id: 'c', type: 'delay', milliseconds: 'count * 2' }] },
    ],
  };
  const renamed = renameVariable(chart, 'count', 'counter');
  expect(renamed.loop[0]).toMatchObject({ variable: 'counter', value: 'counter + count2' });
  expect(renamed.loop[1]).toMatchObject({ condition: 'counter < 10 and my_count' });
  expect((renamed.loop[1] as { body: Block[] }).body[0]).toMatchObject({ milliseconds: 'counter * 2' });
});

test('updates and removes blocks at any depth', () => {
  const { chart: withIf, id: ifId } = add(EMPTY_FLOWCHART, 'loop', 'if');
  const { chart, id: waitId } = add(withIf, `${ifId}.else`, 'delay');

  const updated = updateBlock(chart, waitId, (block) => ({ ...block, milliseconds: '250' }) as Block);
  expect(outline(updated.loop)).toEqual(['if', 'else', '  wait 250']);
  expect(outline(removeBlock(updated, waitId).loop)).toEqual(['if', 'else']);
  expect(removeBlock(updated, ifId).loop).toEqual([]);
});
