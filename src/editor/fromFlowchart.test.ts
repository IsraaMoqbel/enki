import { expect, test } from 'vitest';
import { EXAMPLES, exampleOn, picStarter } from '../examples/examples';
import { generateArduino } from '../flowchart/codegen';
import { generatePic } from '../flowchart/picCodegen';
import { BOARDS } from '../sim/boards';
import { takeChartCode } from './fromFlowchart';

const BLINK = EXAMPLES.find((example) => example.flowchart && example.boards.includes('pic16f877a'))!;

test('the flowchart’s code becomes the board’s program in the Code tab, leaving the other boards’ programs', () => {
  const uno = exampleOn(BLINK, BOARDS.uno);
  const code = generateArduino(uno.flowchart, uno.parts, { pins: BOARDS.uno.pins }).code;
  const sources = { arduino: 'void setup() {}\nvoid loop() {}\n', pic16f877a: 'void main(void) {}\n' };
  const taken = takeChartCode({ sources, key: 'arduino', starter: '' }, code);
  expect(taken.sources).toEqual({ arduino: code, pic16f877a: sources.pic16f877a });
  expect(sources.arduino).toBe('void setup() {}\nvoid loop() {}\n');

  // A PIC with nothing typed yet gets a program of its own.
  const pic = exampleOn(BLINK, BOARDS.pic16f877a);
  const picCode = generatePic(pic.flowchart, pic.parts, { pins: BOARDS.pic16f877a.pins, chip: 'pic16f877a' }).code;
  const starter = picStarter('pic16f877a');
  expect(takeChartCode({ sources: {}, key: 'pic16f877a', starter }, picCode)).toEqual({
    sources: { pic16f877a: picCode },
    replaces: false,
  });
});

test('it asks first only when that replaces a program of the user’s own', () => {
  const starter = picStarter('pic16f877a');
  const code = '// made from the flowchart\nvoid main(void) {}\n';
  const replaces = (current: string | undefined, example?: string) =>
    takeChartCode({ sources: current === undefined ? {} : { pic16f877a: current }, key: 'pic16f877a', starter, example }, code)
      .replaces;
  // Nothing typed, the starter, an empty program, the open example's program, or this code already: nothing is lost.
  expect(replaces(undefined)).toBe(false);
  expect(replaces(starter)).toBe(false);
  expect(replaces('  \n')).toBe(false);
  expect(replaces('// the example\n', '// the example\n')).toBe(false);
  expect(replaces(`${code}\n`)).toBe(false);
  // A program the user changed is theirs.
  expect(replaces(`${starter}// mine\n`)).toBe(true);
  expect(replaces('// the example, changed\n', '// the example\n')).toBe(true);
  // On the Arduino boards, whose starter is empty.
  expect(takeChartCode({ sources: { arduino: 'void loop() {}' }, key: 'arduino', starter: '' }, code).replaces).toBe(true);
  expect(takeChartCode({ sources: {}, key: 'arduino', starter: '' }, code).replaces).toBe(false);
});
