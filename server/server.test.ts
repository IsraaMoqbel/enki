import { describe, expect, test } from 'vitest';
import { BOARD_IDS, type BoardId, type CompileResponse } from '../shared/compileApi.ts';
import { STARTER_PARTS, STARTER_SKETCH } from '../src/examples/starter.ts';
import { BOARDS } from '../src/sim/boards.ts';
import { Circuit } from '../src/sim/circuit.ts';
import { pinToggleTimes } from '../src/sim/measure.ts';

const SERVER = process.env.COMPILE_SERVER_URL ?? 'http://localhost:3001';
const serverUp = await fetch(`${SERVER}/api/health`).then(
  (response) => response.ok,
  () => false,
);

async function post(body: unknown): Promise<{ status: number; result: CompileResponse }> {
  const response = await fetch(`${SERVER}/api/compile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, result: (await response.json()) as CompileResponse };
}

async function compile(board: BoardId, source: string): Promise<string> {
  const { result } = await post({ board, source });
  if (!result.ok) throw new Error(result.output);
  return result.hex;
}

const BLINK = `
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;

// Raises every digital pin in turn, in Arduino pin-number order.
const PIN_SWEEP = `
void setup() {
  for (uint8_t pin = 0; pin < NUM_DIGITAL_PINS; pin++) pinMode(pin, OUTPUT);
  for (uint8_t pin = 0; pin < NUM_DIGITAL_PINS; pin++) {
    digitalWrite(pin, HIGH);
    digitalWrite(pin, LOW);
  }
}

void loop() {}
`;

// Copies whether each analog input reads high onto its own digital output.
const ANALOG_TO_DIGITAL = `
#if defined(__AVR_ATmega2560__)
const uint8_t FIRST_OUTPUT = 22;
#else
const uint8_t FIRST_OUTPUT = 2;
#endif

void setup() {
  for (uint8_t i = 0; i < NUM_ANALOG_INPUTS; i++) pinMode(FIRST_OUTPUT + i, OUTPUT);
}

void loop() {
  for (uint8_t i = 0; i < NUM_ANALOG_INPUTS; i++) {
    digitalWrite(FIRST_OUTPUT + i, analogRead(A0 + i) > 512 ? HIGH : LOW);
  }
}
`;

// Toggles pin 13 on each press of a button on pin 2, using an interrupt.
const BUTTON_INTERRUPT = `
volatile unsigned int presses = 0;

void onPress() {
  presses++;
}

void setup() {
  pinMode(13, OUTPUT);
  pinMode(2, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(2), onPress, FALLING);
}

void loop() {
  digitalWrite(13, presses % 2);
}
`;

// These run only while the compile server is up (`npm run server`).
describe.skipIf(!serverUp)('compile server', () => {
  test('compiles Arduino blink into a program that toggles pin 13 every 500 ms', async () => {
    const toggles = pinToggleTimes(BOARDS.uno.create(await compile('uno', BLINK)), '13', 1.6);

    expect(toggles.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < toggles.length; i++) {
      expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 2);
    }
  });

  test('reports compile errors with their line', async () => {
    const source = 'void setup() {\n  pinModee(13, OUTPUT);\n}\n\nvoid loop() {}\n';
    const { result } = await post({ board: 'uno', source });

    expect(result.ok).toBe(false);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ line: 2, severity: 'error', message: expect.stringContaining('pinModee') }),
    );
  });

  test('rejects an unknown board', async () => {
    const { status } = await post({ board: 'toaster', source: '' });
    expect(status).toBe(400);
  });

  describe.each(BOARD_IDS)('on the %s', (boardId) => {
    test('the starter project: the knob dims the LED and the button plays 440 Hz', async () => {
      const circuit = new Circuit(BOARDS[boardId].create(await compile(boardId, STARTER_SKETCH)), STARTER_PARTS);
      const settle = () => {
        circuit.board.run(0.05);
        circuit.readOutputs(); // Discard the measurement that spans the change.
        circuit.board.run(0.05);
        return circuit.readOutputs();
      };

      for (const [knob, brightness] of [[0, 0], [512, 0.5], [1023, 1]]) {
        circuit.setInput('knob', knob);
        expect(settle().get('led'), `LED brightness with the knob at ${knob}`).toBeCloseTo(brightness, 1);
      }

      expect(settle().get('buzzer')).toBe(0);
      circuit.setInput('button', 1);
      expect(settle().get('buzzer')).toBeCloseTo(440, 0);
      circuit.setInput('button', 0);
      expect(settle().get('buzzer')).toBe(0);
    });

    test('digital pins are numbered like the Arduino core', async () => {
      const board = BOARDS[boardId].create(await compile(boardId, PIN_SWEEP));
      const digital = board.pins.filter((pin) => pin.digital).map((pin) => pin.name);
      const rises: string[] = [];
      for (const pin of digital) board.watch(pin, (high) => high && rises.push(pin));

      board.run(0.01);
      expect(rises).toEqual(digital);
    });

    test('analog pins are numbered like the Arduino core', async () => {
      const board = BOARDS[boardId].create(await compile(boardId, ANALOG_TO_DIGITAL));
      const analog = board.pins.filter((pin) => pin.analog).map((pin) => pin.name);
      const firstOutput = boardId === 'mega' ? 22 : 2;

      for (const input of analog) {
        for (const pin of analog) board.setVoltage(pin, pin === input ? 5 : 0);
        board.run(0.01);
        const outputs = analog.map((_, i) => board.isHigh(String(firstOutput + i)));
        expect(outputs, `with 5 V on ${input}`).toEqual(analog.map((pin) => pin === input));
      }
    });

    test('attachInterrupt on pin 2 sees button presses', async () => {
      const board = BOARDS[boardId].create(await compile(boardId, BUTTON_INTERRUPT));
      board.run(0.01);
      expect(board.isHigh('13')).toBe(false);

      for (const expected of [true, false, true]) {
        board.drive('2', false);
        board.run(0.01);
        board.drive('2', null);
        board.run(0.01);
        expect(board.isHigh('13')).toBe(expected);
      }
    });
  });
});
