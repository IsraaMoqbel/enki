import { expect, test } from 'vitest';
import { BOARDS } from '../sim/boards';
import type { Block, Flowchart } from './model';
import { validateChart } from './validate';

const pins = BOARDS.uno.pins;

function problemsOf(blocks: Block[], variables: Flowchart['variables'] = []) {
  const problems = validateChart({ variables, setup: [], loop: blocks }, pins);
  return { blocks: [...problems.blocks.values()], variables: [...problems.variables.values()] };
}

test('a correct flowchart has no problems', () => {
  const chart: Flowchart = {
    variables: [{ name: 'count', type: 'whole', initial: '0' }],
    setup: [{ id: 'a', type: 'writePin', pin: '13', level: 'HIGH' }],
    loop: [
      { id: 'b', type: 'setVariable', variable: 'count', value: 'count + 1' },
      {
        id: 'c',
        type: 'if',
        condition: 'count > 10 and digitalRead(2) == LOW',
        then: [{ id: 'd', type: 'delay', milliseconds: 'analogRead(A0) * 2' }],
        else: [{ id: 'e', type: 'repeat', times: 'random(1, 4)', body: [] }],
      },
    ],
  };
  const problems = validateChart(chart, pins);
  expect([...problems.blocks.values(), ...problems.variables.values()]).toEqual([]);
});

test('points at the block with the problem, inside branches too', () => {
  const chart: Flowchart = {
    variables: [],
    setup: [],
    loop: [{ id: 'outer', type: 'while', condition: 'true', body: [{ id: 'inner', type: 'delay', milliseconds: 'speed' }] }],
  };
  expect([...validateChart(chart, pins).blocks]).toEqual([['inner', 'There’s no variable called “speed”']]);
});

test('explains each kind of block problem', () => {
  expect(
    problemsOf([
      { id: '1', type: 'writePin', pin: '44', level: 'HIGH' },
      { id: '2', type: 'delay', milliseconds: '' },
      { id: '3', type: 'setVariable', variable: '', value: '1' },
      { id: '4', type: 'if', condition: 'x = 1', then: [], else: [] },
      { id: '5', type: 'repeat', times: 'blink(3)', body: [] },
      { id: '6', type: 'while', condition: 'random()', body: [] },
    ]).blocks,
  ).toEqual([
    'This board has no digital pin 44',
    'Type how many milliseconds to wait',
    'Choose a variable, or add one under Variables',
    'Use == to compare two values',
    'Enki doesn’t know a function called “blink”',
    'random(…) takes 1 or 2 values',
  ]);
});

test('checks variable names and start values', () => {
  expect(
    problemsOf(
      [],
      [
        { name: '', type: 'whole', initial: '0' },
        { name: '2fast', type: 'whole', initial: '0' },
        { name: 'delay', type: 'whole', initial: '0' },
        { name: 'speed', type: 'decimal', initial: '1.5' },
        { name: 'speed', type: 'decimal', initial: '2' },
        { name: 'ready', type: 'boolean', initial: 'yes' },
        { name: 'count', type: 'whole', initial: '1.5' },
      ],
    ).variables,
  ).toEqual([
    'Give the variable a name',
    'Names use letters, digits and _, and can’t start with a digit',
    '“delay” already means something in Arduino code; pick another name',
    'Another variable is already called “speed”',
    'Start value must be true or false',
    'Start value must be a whole number, such as 0',
  ]);
});
