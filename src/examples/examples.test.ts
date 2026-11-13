import { describe, expect, test } from 'vitest';
import { BOARD_IDS } from '../../shared/compileApi';
import { boardSize, placeParts } from '../canvas/layout';
import { boardPinSpots } from '../canvas/pins';
import { aroundBoard } from '../canvas/routing';
import { behind, routed } from '../canvas/testRoutes';
import { validateChart } from '../flowchart/validate';
import { usesI2c } from '../parts/lcd';
import { boardPinsUsed, isWired, partPins } from '../parts/partTypes';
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
      partPins(part).map((partPin) => {
        const pin = board.pins.find((p) => p.name === part.pins[partPin.id]);
        expect(pin && partPin.fits(pin, part.variant), `${part.name}'s ${partPin.label} on ${part.pins[partPin.id]}`).toBe(true);
        return part.pins[partPin.id];
      }),
    );
    expect(new Set(used).size).toBe(used.length);
  });

  test('its flowchart has no problems, and its Code tab is in the board’s language', () => {
    const problems = validateChart(flowchart, board, parts);
    expect([...problems.blocks.values(), ...problems.variables.values(), ...problems.parts.values()]).toEqual([]);
    expect(code).toContain({ c: 'void main(void)', arduino: 'void setup()', python: 'from machine import' }[board.language]);
  });

  // Roadmap weeks 31 and 55.
  test('it opens wired, its parts placed round the board in the order of their pins, its wires round the parts', () => {
    const spots = boardPinSpots(board);
    const size = boardSize(board);
    const rank = (part: (typeof parts)[number]) => aroundBoard(spots.get(boardPinsUsed(part, board)[0])!, size);
    const placed = placeParts(parts, size, rank);
    const wires = routed(board, placed);
    const count = parts.reduce((sum, part) => sum + (usesI2c(part) ? 2 : partPins(part).length), 0);
    expect(parts.every(isWired)).toBe(true);
    expect(wires).toHaveLength(count);
    for (const { wire, route } of wires) {
      expect(route, wire.key).not.toBeNull();
      expect(behind(route!, placed, wire.part), wire.key).toEqual([]);
    }
  });
});
