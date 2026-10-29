import { describe, expect, test } from 'vitest';
import { BOARD_IDS } from '../../shared/compileApi';
import { validateChart } from '../flowchart/validate';
import { PART_TYPES } from '../parts/partTypes';
import { BOARDS } from '../sim/boards';
import { EXAMPLES, exampleOn, examplesFor } from './examples';

test.each(BOARD_IDS)('the %s has at least three examples, flowcharts first, each id once', (id) => {
  const examples = examplesFor(id);
  expect(examples.length).toBeGreaterThanOrEqual(3);
  expect(new Set(examples.map((example) => example.id)).size).toBe(examples.length);
  const flowcharts = examples.filter((example) => example.flowchart).length;
  expect(examples.slice(0, flowcharts).every((example) => example.flowchart)).toBe(true);
});

const onBoards = EXAMPLES.flatMap((example) => example.boards.map((id) => [example.name, id, example] as const));

describe.each(onBoards)('%s on the %s', (_name, id, example) => {
  const board = BOARDS[id];
  const { flowchart, parts, code } = exampleOn(example, board);

  test('its parts are on pins that fit them, a pin each', () => {
    const used = parts.flatMap((part) =>
      PART_TYPES[part.kind].pins.map((partPin) => {
        const pin = board.pins.find((p) => p.name === part.pins[partPin.id]);
        expect(pin && partPin.fits(pin), `${part.name}'s ${partPin.label} on ${part.pins[partPin.id]}`).toBe(true);
        return part.pins[partPin.id];
      }),
    );
    expect(new Set(used).size).toBe(used.length);
  });

  test('its flowchart has no problems, and its Code tab is in the board’s language', () => {
    const problems = validateChart(flowchart, board, parts);
    expect([...problems.blocks.values(), ...problems.variables.values(), ...problems.parts.values()]).toEqual([]);
    expect(code).toContain(board.language === 'c' ? 'void main(void)' : 'void setup()');
  });
});
