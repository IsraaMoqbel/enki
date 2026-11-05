import { beforeAll, expect, test } from 'vitest';
import { PICO_BLINK, PICO_COUNTER, PICO_DISTANCE_METER, PICO_STARTER, exampleOn, examplesFor, type Example } from '../../examples/examples';
import type { LcdScreen } from '../../parts/hd44780';
import { BOARDS } from '../boards';
import { Circuit } from '../circuit';
import { pythonProgramHex, type LittleFsModule } from './flash';
import { loadPicoForTests } from './testAssets';
import { programError } from './traceback';

// Roadmap week 47: the Pico's examples, run without the compile server. The server tests' "flowcharts on the pico"
// check what each flowchart example does; these check the MicroPython ones as the server tests check their Arduino
// versions.

let littlefs: LittleFsModule;
beforeAll(async () => {
  littlefs = await loadPicoForTests();
});

/** Chip time from power on until the Pico runs main.py: MicroPython's start, then Enki's boot.py (about 66 ms). */
const BOOT_SECONDS = 0.1;

/** `example` as the app opens it on the Pico, once main.py has started, with what it has printed. */
function runExample(example: Example) {
  const { parts, code } = exampleOn(example, BOARDS.pico);
  const circuit = new Circuit(BOARDS.pico.create(pythonProgramHex(littlefs, code)), parts);
  let output = '';
  circuit.board.onSerialOutput((byte) => (output += String.fromCharCode(byte)));
  circuit.board.run(BOOT_SECONDS);
  return { circuit, output: () => output.replaceAll('\r', '') };
}

/** What the parts show after 0.1 s more, measured over its second half so a change in the first doesn't blur it. */
function settle(circuit: Circuit) {
  circuit.board.run(0.05);
  circuit.readOutputs();
  circuit.board.run(0.05);
  return circuit.readOutputs();
}

test.each(examplesFor('pico').map((example) => [example.name, example] as const))('%s runs on the Pico without an error', (_name, example) => {
  const { circuit, output } = runExample(example);
  circuit.board.run(1);
  expect(programError(output()), output()).toBeNull();
  // A loop that never sleeps, as the doorbell's and the dimmer's, runs at about half of real time.
}, 30_000);

test('blink: the LED on GP15 and the Pico’s own change every half second, and say so', () => {
  const { circuit, output } = runExample(PICO_BLINK);
  const lit = () => [circuit.board.isHigh('GP15'), circuit.board.isHigh('GP25')];
  circuit.board.run(0.2);
  expect(lit()).toEqual([true, true]);
  circuit.board.run(0.5);
  expect(lit()).toEqual([false, false]);
  expect(output()).toBe('on\noff\n');
});

test('the starter project: the knob dims the LED and the button plays 440 Hz', () => {
  const { circuit } = runExample(PICO_STARTER);
  for (const [knob, brightness] of [[0, 0], [512, 0.5], [1023, 1]]) {
    circuit.setInput('knob', knob);
    expect(settle(circuit).get('led'), `LED brightness with the knob at ${knob}`).toBeCloseTo(brightness, 1);
  }
  expect(settle(circuit).get('buzzer')).toBe(0);
  circuit.setInput('button', 1);
  expect(settle(circuit).get('buzzer')).toBeCloseTo(440, 0);
  circuit.setInput('button', 0);
  expect(settle(circuit).get('buzzer')).toBe(0);
});

test('the distance meter shows the distance on the LCD and turns the servo', () => {
  const { circuit } = runExample(PICO_DISTANCE_METER);
  const lcdRows = () => {
    const text = String.fromCharCode(...(circuit.readOutputs().get('lcd') as LcdScreen).characters);
    return [text.slice(0, 16), text.slice(16)];
  };
  // As the Arduino sketch's map(cm, 0, 200, 180, 0).
  for (const [cm, angle] of [[120, 72], [30, 153]]) {
    circuit.setInput('sensor', cm);
    circuit.board.run(0.5);
    const [top, bottom] = lcdRows();
    expect(top.trim()).toBe('Distance:');
    const shown = Number(/^(\d+) cm/.exec(bottom)?.[1]);
    expect(Math.abs(shown - cm), `LCD shows "${bottom}" for ${cm} cm`).toBeLessThanOrEqual(2);
    const servoAngle = circuit.readOutputs().get('servo') as number;
    expect(Math.abs(servoAngle - angle), `servo at ${servoAngle}° for ${cm} cm`).toBeLessThanOrEqual(2);
  }
});

test('the counter shows 0, 1, 2 on the seven-segment display', () => {
  const { circuit } = runExample(PICO_COUNTER);
  const started = circuit.board.timeSeconds;
  const patterns = [0b0111111, 0b0000110, 0b1011011];
  for (const [digit, pattern] of patterns.entries()) {
    circuit.board.run(started + digit + 0.4 - circuit.board.timeSeconds);
    circuit.readOutputs();
    circuit.board.run(0.2);
    const lit = (circuit.readOutputs().get('display') as number[]).map((share) => share > 0.5);
    const expected = [...Array(7).keys()].map((segment) => ((pattern >> segment) & 1) === 1);
    expect(lit, `segments A–G and DP for ${digit}`).toEqual([...expected, false]);
  }
});
