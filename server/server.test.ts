import { describe, expect, test } from 'vitest';
import {
  COMPILED_BOARD_IDS,
  type BoardId,
  type CompileResponse,
  PIC_CLOCK_HZ,
  type PicBoardId,
} from '../shared/compileApi.ts';
import { LIBRARIES, librariesFor } from '../shared/libraries.ts';
import type { ProgramFile } from '../shared/programFiles.ts';
import {
  BUTTON_COUNTER,
  COUNTER,
  DICE,
  DIMMER,
  DISTANCE_FLOWCHART,
  DISTANCE_METER,
  DOORBELL,
  exampleOn,
  examplesFor,
  LIGHT_SWITCH,
  NIGHT_LIGHT,
  PIC_COUNTER,
  PIC_DISTANCE_METER,
  PIC_STARTER,
  picHeader,
  picStarter,
  STARTER,
  TRAFFIC_LIGHT,
  TYPING,
  type Example,
} from '../src/examples/examples.ts';
import { softwarePorts } from '../src/editor/sketchCode.ts';
import { softwareRxPins } from '../src/editor/softwareRx.ts';
import { generateArduino } from '../src/flowchart/codegen.ts';
import { generatePic } from '../src/flowchart/picCodegen.ts';
import { generatePython } from '../src/flowchart/pythonCodegen.ts';
import { changePins, type Block, type Flowchart } from '../src/flowchart/model.ts';
import { placeCompileErrors, validateChart } from '../src/flowchart/validate.ts';
import { readingsNow } from '../src/flowchart/watch.ts';
import type { LcdScreen } from '../src/parts/hd44780.ts';
import { fitPartToBoard, newPart } from '../src/parts/partTypes.ts';
import type { PartConfig } from '../src/parts/types.ts';
import type { AvrBoard } from '../src/sim/avr/avrBoard.ts';
import type { Board, PinLevel, PinName } from '../src/sim/board.ts';
import { BOARDS, samePin, serialPinsKeptFree, serialPorts } from '../src/sim/boards.ts';
import { Circuit } from '../src/sim/circuit.ts';
import { CodeDebugger } from '../src/sim/codeDebugger.ts';
import { globalVariables } from '../src/sim/declarations.ts';
import { erasedEeprom } from '../src/sim/eeprom.ts';
import { FlowchartDebugger } from '../src/sim/flowchartDebugger.ts';
import { pinToggleTimes } from '../src/sim/measure.ts';
import { PIC18F4550 } from '../src/sim/pic18/chips.ts';
import { pythonProgramHex } from '../src/sim/pico/flash.ts';
import { loadPicoForTests } from '../src/sim/pico/testAssets.ts';
import { Pic18Cpu } from '../src/sim/pic18/pic18Cpu.ts';
import { loadPic18Hex } from '../src/sim/pic18/pic18Hex.ts';

const SERVER = process.env.COMPILE_SERVER_URL ?? 'http://localhost:3001';
const serverUp = await fetch(`${SERVER}/api/health`).then(
  (response) => response.ok,
  () => false,
);
// The Pico's firmware, and littlefs for writing its programs' file systems.
const littlefs = await loadPicoForTests();

async function post(body: unknown): Promise<{ status: number; result: CompileResponse }> {
  const response = await fetch(`${SERVER}/api/compile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, result: (await response.json()) as CompileResponse };
}

async function compile(board: BoardId, source: string, files: ProgramFile[] = []): Promise<string> {
  const { status, result } = await post({ board, source, files });
  // A refusal such as "busy" has no compiler output, so show the whole reply.
  if (!result.ok) throw new Error(result.output ?? `${status} ${JSON.stringify(result)}`);
  return result.hex;
}

/**
 * A sketch's start that uses each library, after its #include lines: something of it that needs its code, on pins
 * every Arduino board here has, the ATtiny85's 0 to 4 among them.
 */
const LIBRARY_USES: Record<string, string> = {
  Servo: 'Servo servo;\nvoid setup() { servo.attach(1); }',
  LiquidCrystal: 'LiquidCrystal lcd(0, 1, 2, 3, 4, 0);\nvoid setup() { lcd.begin(16, 2); lcd.print("hi"); }',
  'LiquidCrystal I2C': 'LiquidCrystal_I2C lcd(0x27, 16, 2);\nvoid setup() { lcd.init(); lcd.print("hi"); }',
  Ultrasonic: 'Ultrasonic sensor(3, 4);\nvoid setup() { sensor.read(); }',
  Bounce2: 'Bounce2::Button button;\nvoid setup() { button.attach(2, INPUT_PULLUP); button.update(); }',
  ezButton: 'ezButton button(2);\nvoid setup() { button.loop(); }',
  LedControl:
    'LedControl matrix(0, 1, 2, 1);\nvoid setup() { matrix.shutdown(0, false); matrix.setLed(0, 1, 2, true); }',
  SevSeg:
    'SevSeg display;\nvoid setup() { byte digits[] = {0}; byte segments[] = {1, 2, 3, 4, 1, 2, 3, 4};\n' +
    '  display.begin(COMMON_CATHODE, 1, digits, segments); display.setNumber(1); display.refreshDisplay(); }',
  TimerOne: 'void tick() {}\nvoid setup() { Timer1.initialize(1000); Timer1.attachInterrupt(tick); }',
  elapsedMillis: 'elapsedMillis since;\nvoid setup() { since = 0; }',
  Keyboard: 'void setup() { Keyboard.begin(); Keyboard.print("hi"); }',
  Mouse: 'void setup() { Mouse.begin(); Mouse.move(1, 1); }',
  Wire: 'void setup() { Wire.begin(); Wire.beginTransmission(0x27); Wire.endTransmission(); }',
  SPI: 'void setup() { SPI.begin(); SPI.transfer(1); }',
  SoftwareSerial: 'SoftwareSerial port(3, 4);\nvoid setup() { port.begin(9600); port.print("hi"); }',
  EEPROM: 'void setup() { EEPROM.write(0, EEPROM.read(1)); }',
};

/** The code made from a flowchart for the board: Arduino C++, C on a PIC, or MicroPython on the Pico. */
function generateFor(board: BoardId, chart: Flowchart, parts: PartConfig[], debug = false) {
  const { pins, language, serial } = BOARDS[board];
  if (language === 'python') return generatePython(chart, parts, { pins, debug });
  return language === 'c'
    ? generatePic(chart, parts, { pins, chip: board as PicBoardId, debug })
    : generateArduino(chart, parts, { pins, debug, usbSerial: serial === 'usb' });
}

/**
 * Checks a flowchart has no problems on the board, then compiles the code made from it. On the Pico, the code is
 * MicroPython, which runs as it is: its program is the file system with it as main.py.
 */
async function compileFlowchart(board: BoardId, chart: Flowchart, parts: PartConfig[]): Promise<string> {
  const problems = validateChart(chart, BOARDS[board], parts);
  expect([...problems.blocks.values(), ...problems.variables.values(), ...problems.parts.values()]).toEqual([]);
  const { code } = generateFor(board, chart, parts);
  return board === 'pico' ? pythonProgramHex(littlefs, code) : compile(board, code);
}

/** `example` compiled for the board and running with its parts, as the app opens it there. */
async function runExample(boardId: BoardId, example: Example): Promise<Circuit> {
  const { flowchart, parts, code } = exampleOn(example, BOARDS[boardId]);
  const hex = example.flowchart ? await compileFlowchart(boardId, flowchart, parts) : await compile(boardId, code);
  return circuitOn(boardId, hex, parts);
}

/** Chip time from power on until the Pico runs main.py: MicroPython's start, then Enki's boot.py (about 66 ms). */
const PICO_BOOT_SECONDS = 0.1;

/** `hex` running on the board with `parts`, once its program has started: on the Pico, once MicroPython has. */
function circuitOn(boardId: BoardId, hex: string, parts: PartConfig[]): Circuit {
  const circuit = new Circuit(BOARDS[boardId].create(hex), parts);
  sentSincePowerOn.set(circuit.board, serialText(circuit.board));
  if (boardId === 'pico') circuit.board.run(PICO_BOOT_SECONDS);
  return circuit;
}

/** What the parts show after `seconds` more, measured over the second half so a change in the first doesn't blur it. */
function settle(circuit: Circuit, seconds = 0.1) {
  circuit.board.run(seconds / 2);
  circuit.readOutputs();
  circuit.board.run(seconds / 2);
  return circuit.readOutputs();
}

// Which segments light for each digit on a seven-segment display: bit 0 is A.
const SEGMENTS = [0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110, 0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111];

/** The digit a seven-segment display shows, or undefined for none. */
function digitShown(shares: number[]): number | undefined {
  const lit = shares.slice(0, 7).reduce((bits, share, segment) => bits | (share > 0.5 ? 1 << segment : 0), 0);
  const digit = SEGMENTS.indexOf(lit);
  return digit < 0 ? undefined : digit;
}

/**
 * Examples and tests are written for the Uno. On other boards their pins move to the same Arduino numbers, as the app
 * moves them, and parts with no such pin to free pins. The ATtiny85 has five pins, so tests that need more skip it; the
 * PIC16F84A has no Timer1, CCP, A/D or I2C, and too little RAM for an LCD, so tests of parts that need them skip it too.
 */
function onBoardOf(boardId: BoardId) {
  const uno = BOARDS.uno.pins;
  const pins = BOARDS[boardId].pins;
  return {
    pin: (name: string) => samePin(name, uno, pins) ?? name,
    onBoard: (parts: PartConfig[]) => {
      const taken = new Set(serialPinsKeptFree(BOARDS[boardId]));
      return parts.map((part) => fitPartToBoard(part, pins, uno, taken));
    },
    chartOnBoard: (chart: Flowchart) => changePins(chart, (name) => samePin(name, uno, pins) ?? name),
    /** `parts` with the LCD `id` wired to pins: the first free ones that fit, as newPart picks them. */
    wiredToPins: (parts: PartConfig[], id: string) => {
      const taken = new Set([...serialPinsKeptFree(BOARDS[boardId]), ...parts.flatMap((part) => Object.values(part.pins))]);
      const lcdPins = newPart('lcd', pins, taken, new Set(), 'pins').pins;
      return parts.map((part) => (part.id === id ? { ...part, variant: 'pins', pins: lcdPins } : part));
    },
    tiny: boardId === 'attiny85',
    bare: boardId === 'pic16f84a',
  };
}

/**
 * Compiles a flowchart in debug mode, as the app does, and starts a debugger on it. On the Pico there's nothing to
 * compile, and the code says where it keeps its variables' values.
 */
async function debugFlowchart(board: BoardId, chart: Flowchart, parts: PartConfig[]) {
  const generated = generateFor(board, chart, parts, true);
  const { hex, symbols } =
    board === 'pico'
      ? { hex: pythonProgramHex(littlefs, generated.code), symbols: undefined }
      : await post({ board, source: generated.code, symbols: true }).then(({ result }) => {
          if (!result.ok) throw new Error(result.output);
          return result;
        });
  const circuit = new Circuit(BOARDS[board].create(hex), parts);
  const variables = chart.variables.map((v, index) => ({
    name: v.name,
    type: v.type,
    location: generated.variableLocations?.[index] ?? symbols?.[v.name],
  }));
  return { circuit, debug: new FlowchartDebugger(circuit.board, { blockIds: generated.blockIds, variables }) };
}

/**
 * Compiles typed code for the debugger, as the Code tab does, and starts a debugger on it, which runs up to `seconds`
 * of chip time for a step.
 */
async function debugCode(board: BoardId, source: string, parts: PartConfig[] = [], seconds = 5, files: ProgramFile[] = []) {
  const { result } = await post({ board, source, lines: true, symbols: true, files });
  if (!result.ok) throw new Error(result.output);
  const circuit = new Circuit(BOARDS[board].create(result.hex), parts);
  const globals = globalVariables(source, result.symbols);
  const debug = new CodeDebugger(circuit.board, { lines: result.lines!, globals, functions: result.functions });
  /** Runs until the debugger pauses, up to `seconds` of chip time, and says the line it paused at. */
  const untilPaused = () => {
    for (let i = 0; i < seconds * 20 && debug.mode !== 'paused'; i++) debug.run(0.05);
    return debug.current;
  };
  const stepping = (start: () => void) => () => {
    start();
    return untilPaused();
  };
  return {
    board: circuit.board,
    debug,
    lines: result.lines!,
    untilPaused,
    step: stepping(() => debug.step()),
    stepOver: stepping(() => debug.stepOver()),
    stepOut: stepping(() => debug.stepOut()),
  };
}

/** The watch's variables, by name: globals, then the locals of the function paused in. */
function watched(debug: CodeDebugger) {
  const { globals, locals } = debug.readWatch();
  return {
    globals: Object.fromEntries(globals.map(({ name, value }) => [name, value])),
    function: locals?.function,
    locals: Object.fromEntries((locals?.variables ?? []).map(({ name, value }) => [name, value])),
  };
}

// Adds up notes in a for loop, for the variable watch: line 16 works out half once count has its next note. The
// compiler leaves out a global that nothing reads, and one that nothing changes.
const ADDING = `
int count = 0;
float half;
byte notes[] = {60, 62, 64};
char greeting[6] = "hey";
bool done;

void setup() {
  greeting[0] = 'H';
}

void loop() {
  if (done && half > 1000) count = 0;
  for (int i = 0; i < 3; i++) {
    count += notes[i];
    half = count / 2.0;
    delay(10);
  }
  done = greeting[0] == 'h';
}
`;

// Adds up 1 to n in a function setup() and loop() call, for Step over and Step out: total is 6 after setup(), then
// grows by 10 and 1 each turn.
const SUMMING = `
int total = 0;

int addUp(int times) {
  int sum = 0;
  for (int i = 1; i <= times; i++) sum += i;
  return sum;
}

void setup() {
  total = addUp(3);
}

void loop() {
  total += addUp(4);
  delay(1000);
  total++;
}
`;

/** The number of the first line of `source` with `text` on it, after line `after`. */
function lineWith(source: string, text: string, after = 0): number {
  return source.split('\n').findIndex((line, index) => index >= after && line.includes(text)) + 1;
}

// Counts up with three kinds of variable, for the debugger's variable watch.
const COUNTING: Flowchart = {
  variables: [
    { name: 'count', type: 'whole', initial: '-3' },
    { name: 'half', type: 'decimal', initial: '0' },
    { name: 'even', type: 'boolean', initial: 'true' },
  ],
  setup: [],
  loop: [
    { id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' },
    { id: 'halve', type: 'setVariable', variable: 'half', value: 'count / 2.0' },
    { id: 'parity', type: 'setVariable', variable: 'even', value: 'count % 2 == 0' },
    { id: 'wait', type: 'delay', milliseconds: '100' },
  ],
};

/**
 * Collects what `board` sends from its serial port, as text: from now, or from power on for a board circuitOn
 * started.
 */
function serialText(board: Board): () => string {
  const sent = sentSincePowerOn.get(board);
  if (sent) return sent;
  let text = '';
  board.onSerialOutput((byte) => (text += String.fromCharCode(byte)));
  return () => text;
}
const sentSincePowerOn = new WeakMap<Board, () => string>();

// Answers what it's sent in capitals, after saying it's ready. On the Leonardo, Serial is USB, and what's sent
// before the computer opens it is lost.
const ARDUINO_ECHO = `
void setup() {
  Serial.begin(9600);
  while (!Serial);
  Serial.println("Ready");
}

void loop() {
  if (Serial.available()) Serial.write(toupper(Serial.read()));
}
`;
// The ATtiny85's Serial is half duplex (see softwareSerial.ts): it doesn't see a byte come while it sends one. So it
// answers once nothing more has come for 5 ms.
const TINY_ECHO = `
char line[32];
byte length;
unsigned long last;

void setup() {
  Serial.begin(9600);
  Serial.println("Ready");
}

void loop() {
  if (Serial.available()) {
    if (length < sizeof line) line[length++] = toupper(Serial.read());
    last = millis();
  } else if (length && millis() - last > 5) {
    Serial.write(line, length);
    length = 0;
  }
}
`;
const PIC_ECHO = `
#include <enki.h>

void main(void) {
  int received;
  enki_start();
  serial_begin(9600);
  serial_print_text("Ready");
  serial_new_line();
  while (1) {
    received = serial_read();
    if (received >= 'a' && received <= 'z') received -= 'a' - 'A';
    if (received >= 0) serial_write(received);
  }
}
`;

/** The program that answers in capitals on `boardId`. */
function echoFor(boardId: BoardId): string {
  if (BOARDS[boardId].language === 'c') return `${picHeader(boardId as PicBoardId)}${PIC_ECHO}`;
  return boardId === 'attiny85' ? TINY_ECHO : ARDUINO_ECHO;
}

function lcdText(circuit: Circuit, id: string): [string, string] {
  const text = String.fromCharCode(...(circuit.readOutputs().get(id) as LcdScreen).characters);
  return [text.slice(0, 16), text.slice(16)];
}

/** The dots an LED matrix lights, as a row of # and . for each row from the top, on its module `module`. */
function matrixRows(circuit: Circuit, id: string, module = 0): string[] {
  const dots = (circuit.readOutputs().get(id) as number[]).slice(module * 64, module * 64 + 64);
  return [0, 1, 2, 3, 4, 5, 6, 7].map((row) =>
    dots
      .slice(row * 8, row * 8 + 8)
      .map((dot) => (dot > 0 ? '#' : '.'))
      .join(''),
  );
}

// An LED matrix's registers sent with SPI.transfer: set up, then three rows lit. CS is pin `cs`.
const SPI_MATRIX = (cs: string) => `#include <SPI.h>

const int CS = ${cs};

void send(byte address, byte value) {
  digitalWrite(CS, LOW);
  SPI.transfer(address);
  SPI.transfer(value);
  digitalWrite(CS, HIGH);
}

void setup() {
  pinMode(CS, OUTPUT);
  digitalWrite(CS, HIGH);
  SPI.begin();
  send(0x0F, 0);  // display test off
  send(0x0B, 7);  // all 8 rows
  send(0x09, 0);  // no digit font
  send(0x0A, 15);  // full brightness
  for (int row = 1; row <= 8; row++) send(row, 0);
  send(0x0C, 1);  // out of shutdown
  send(1, 0b10000001);
  send(4, 0b00111100);
  send(8, 0xFF);
}

void loop() {}
`;

// Every kind of part block and reading in one flowchart. A common-anode display, so its segments light on LOW.
const ALL_PART_BLOCKS: { chart: Flowchart; parts: PartConfig[] } = {
  parts: [
    { id: 'led', kind: 'led', name: 'lamp', pins: { pin: '5' } },
    { id: 'button', kind: 'button', name: 'button1', pins: { pin: '2' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'A0' }, value: 0 },
    { id: 'buzzer', kind: 'buzzer', name: 'beeper', pins: { pin: '8' } },
    {
      id: 'display',
      kind: 'sevenSegment',
      name: 'digit',
      pins: { a: '3', b: '4', c: '6', d: '7', e: '9', f: '10', g: '11', dp: '12' },
      variant: 'anode',
    },
    { id: 'light', kind: 'lightSensor', name: 'light1', pins: { do: 'A2', ao: 'A1' }, value: 500 },
  ],
  chart: {
    variables: [],
    setup: [],
    loop: [
      { id: 'dim', type: 'partAction', partId: 'led', action: 'brightness', settings: { level: 'knob1.position / 4' } },
      // In the dark, the display shows the light level instead of the knob's position.
      {
        id: 'show',
        type: 'if',
        condition: 'light1.dark',
        then: [{ id: 'level', type: 'partAction', partId: 'display', action: 'show', settings: { digit: 'light1.level / 103' } }],
        else: [{ id: 'position', type: 'partAction', partId: 'display', action: 'show', settings: { digit: 'knob1.position / 103' } }],
      },
      {
        id: 'beep',
        type: 'if',
        condition: 'button1.pressed',
        then: [{ id: 'tone', type: 'partAction', partId: 'buzzer', action: 'tone', settings: { frequency: '440' } }],
        else: [{ id: 'quiet', type: 'partAction', partId: 'buzzer', action: 'stop', settings: {} }],
      },
    ],
  },
};

// Roadmap week 51: every LED matrix block, on three pins.
const matrixBlock = (id: string, action: string, settings: Record<string, string>): Block => ({
  id,
  type: 'partAction',
  partId: 'matrix',
  action,
  settings,
});
const MATRIX_BLOCKS: { chart: Flowchart; parts: PartConfig[] } = {
  parts: [{ id: 'matrix', kind: 'ledMatrix', name: 'matrix1', pins: { din: '2', cs: '3', clk: '4' } }],
  chart: {
    variables: [{ name: 'bottom', type: 'whole', initial: '7' }],
    setup: [
      matrixBlock('full', 'row', { row: '0', dots: '255' }),
      matrixBlock('clear', 'clear', {}),
      matrixBlock('edges', 'row', { row: '0', dots: '129' }),
      matrixBlock('middle', 'dot', { row: '3', column: '4' }),
      matrixBlock('left', 'dot', { row: 'bottom', column: '0' }),
      matrixBlock('next', 'dot', { row: 'bottom', column: '1' }),
      matrixBlock('off', 'undot', { row: 'bottom', column: '0' }),
    ],
    loop: [],
  },
};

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

// Reads each analog input in turn into readings, A0 first.
const ANALOG_READINGS = `
volatile int readings[NUM_ANALOG_INPUTS];

void setup() {}

void loop() {
  for (uint8_t i = 0; i < NUM_ANALOG_INPUTS; i++) readings[i] = analogRead(A0 + i);
}
`;

// Toggles the built-in LED pin (13, or PB1 on the ATtiny85) on each press of a button on pin 2, using an interrupt.
const BUTTON_INTERRUPT = `
volatile unsigned int presses = 0;

void onPress() {
  presses++;
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(2, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(2), onPress, FALLING);
}

void loop() {
  digitalWrite(LED_BUILTIN, presses % 2);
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

  // Roadmap week 37.
  test('Blink runs on the Leonardo, once Arduino’s core has seen its PLL lock', async () => {
    const toggles = pinToggleTimes(BOARDS.leonardo.create(await compile('leonardo', BLINK)), '13', 1.6);

    expect(toggles.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < toggles.length; i++) {
      expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 2);
    }
  });

  test('a knob on the Leonardo’s A0 dims an LED on pin 9', async () => {
    const source = `void setup() {}

void loop() {
  analogWrite(9, analogRead(A0) / 4);
}
`;
    const parts: PartConfig[] = [
      { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'A0' }, value: 0 },
      { id: 'led', kind: 'led', name: 'led', pins: { pin: '9' } },
    ];
    const circuit = new Circuit(BOARDS.leonardo.create(await compile('leonardo', source)), parts);
    for (const [knob, brightness] of [[0, 0], [256, 0.25], [768, 0.75], [1023, 1]]) {
      circuit.setInput('knob', knob);
      expect(settle(circuit).get('led'), `brightness with the knob at ${knob}`).toBeCloseTo(brightness, 1);
    }
  });

  // Roadmap week 38.
  test('the Phase 1 parts work on the Leonardo, with an LED dimming on pin 13', async () => {
    const source = `#include <LiquidCrystal_I2C.h>
#include <Servo.h>

// The knob dims the LED and turns the servo, the button plays a note, the LCD shows the distance, and the display
// counts the presses.
const byte SEGMENTS[] = {0, 1, 6, 10, 11, 12, A1, A2};  // a to g, then dp
const byte DIGITS[] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f};

LiquidCrystal_I2C lcd(0x27, 16, 2);
Servo pointer;
int presses = 0;
bool wasPressed = false;

void setup() {
  pinMode(7, INPUT_PULLUP);
  pinMode(4, OUTPUT);
  pinMode(5, INPUT);
  for (byte pin : SEGMENTS) pinMode(pin, OUTPUT);
  pointer.attach(9);
  lcd.init();
  lcd.backlight();
}

void loop() {
  int knob = analogRead(A0);
  analogWrite(13, knob / 4);
  pointer.write(map(knob, 0, 1023, 0, 180));

  bool pressed = digitalRead(7) == LOW;
  if (pressed && !wasPressed) {
    presses++;
    tone(8, 440);
  }
  if (!pressed && wasPressed) noTone(8);
  wasPressed = pressed;
  for (byte i = 0; i < 8; i++) digitalWrite(SEGMENTS[i], DIGITS[presses % 10] >> i & 1);

  digitalWrite(4, HIGH);
  delayMicroseconds(10);
  digitalWrite(4, LOW);
  long cm = pulseIn(5, HIGH, 30000) / 58;
  lcd.setCursor(0, 0);
  lcd.print(cm);
  lcd.print(" cm   ");
  delay(20);
}
`;
    const parts: PartConfig[] = [
      { id: 'led', kind: 'led', name: 'led', pins: { pin: '13' } },
      { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'A0' }, value: 0 },
      { id: 'button', kind: 'button', name: 'button', pins: { pin: '7' } },
      { id: 'buzzer', kind: 'buzzer', name: 'buzzer', pins: { pin: '8' } },
      { id: 'servo', kind: 'servo', name: 'servo', pins: { signal: '9' } },
      { id: 'sensor', kind: 'ultrasonic', name: 'sensor', pins: { trig: '4', echo: '5' }, value: 120 },
      {
        id: 'display',
        kind: 'sevenSegment',
        name: 'display',
        pins: { a: '0', b: '1', c: '6', d: '10', e: '11', f: '12', g: 'A1', dp: 'A2' },
        variant: 'cathode',
      },
      { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' },
    ];
    const circuit = new Circuit(BOARDS.leonardo.create(await compile('leonardo', source)), parts);
    // LiquidCrystal_I2C's init() waits a second.
    circuit.board.run(1.5);

    for (const [knob, brightness, angle] of [[0, 0, 0], [256, 0.25, 45], [768, 0.75, 135], [1023, 1, 180]]) {
      circuit.setInput('knob', knob);
      const outputs = settle(circuit);
      expect(outputs.get('led'), `brightness with the knob at ${knob}`).toBeCloseTo(brightness, 1);
      expect(Math.abs((outputs.get('servo') as number) - angle), `servo with the knob at ${knob}`).toBeLessThanOrEqual(2);
    }
    for (const cm of [120, 30]) {
      circuit.setInput('sensor', cm);
      circuit.board.run(0.2);
      const [shown] = lcdText(circuit, 'lcd');
      expect(Math.abs(Number(/^(\d+) cm/.exec(shown)?.[1]) - cm), `LCD shows "${shown}" for ${cm} cm`).toBeLessThanOrEqual(2);
    }
    expect(settle(circuit).get('buzzer')).toBe(0);
    expect(digitShown(settle(circuit).get('display') as number[])).toBe(0);
    for (const presses of [1, 2]) {
      circuit.setInput('button', 1);
      expect(settle(circuit).get('buzzer')).toBeCloseTo(440, 0);
      circuit.setInput('button', 0);
      expect(settle(circuit).get('buzzer')).toBe(0);
      expect(digitShown(settle(circuit).get('display') as number[])).toBe(presses);
    }
  });

  // Roadmap week 39.
  test('the computer enumerates the Leonardo and opens its serial port, as Serial.println shows and Serial.read gets', async () => {
    const source = `void setup() {
  Serial.begin(9600);
  Serial.println("Too soon");  // before the computer opens the port, so it's lost
  while (!Serial);
  Serial.print("Opened at ");
  Serial.print(millis());
  Serial.println(" ms");
}

void loop() {
  if (Serial.available()) Serial.write(toupper(Serial.read()));
}
`;
    const board = BOARDS.leonardo.create(await compile('leonardo', source)) as AvrBoard;
    const text = serialText(board);
    board.run(0.3);
    expect(board.usbDevice).toMatchObject({
      vendorId: 0x2341,
      productId: 0x8036,
      manufacturer: 'Arduino LLC',
      product: 'Arduino Leonardo',
    });
    // USB has the computer wait 100 ms after the board attaches, then reset it for 10 ms and give it 10 ms more.
    const opened = Number(/^Opened at (\d+) ms\r\n$/.exec(text())?.[1]);
    expect(opened, text()).toBeGreaterThan(120);
    expect(opened).toBeLessThan(200);

    // Typed text in more than one packet's worth, while the sketch answers.
    const typed = 'the quick brown fox jumps over the lazy dog, '.repeat(4);
    board.sendSerial(typed);
    board.run(0.2);
    expect(text().split('\r\n')[1]).toBe(typed.toUpperCase());
  });

  // Roadmap week 40.
  test('a button on pin 2 that runs Keyboard.print("hello") types hello on the computer', async () => {
    const source = `#include <Keyboard.h>

bool wasPressed = false;

void setup() {
  pinMode(2, INPUT_PULLUP);
  Keyboard.begin();
  Serial.begin(9600);
}

void loop() {
  bool pressed = digitalRead(2) == LOW;
  if (pressed && !wasPressed) Keyboard.print("hello");
  wasPressed = pressed;
  delay(10);
}
`;
    const parts: PartConfig[] = [{ id: 'button', kind: 'button', name: 'button', pins: { pin: '2' } }];
    const circuit = new Circuit(BOARDS.leonardo.create(await compile('leonardo', source)), parts);
    const board = circuit.board as AvrBoard;
    board.run(0.3);
    // The board is a serial port and a keyboard at once.
    expect(board.usbDevice?.interfaces.map((i) => i.class)).toEqual([0x02, 0x0a, 0x03]);
    expect(board.keyboard?.text).toBe('');
    for (const typed of ['hello', 'hellohello']) {
      circuit.setInput('button', 1);
      board.run(0.1);
      circuit.setInput('button', 0);
      board.run(0.1);
      expect(board.keyboard?.text).toBe(typed);
    }
    expect(board.mouse).toBeNull();
  });

  test('the computer reads the Leonardo’s keys, shortcuts, held keys and mouse', async () => {
    const source = `#include <Keyboard.h>
#include <Mouse.h>

void setup() {
  Keyboard.begin();
  Mouse.begin();
  delay(300);
  Keyboard.println("Hi!");
  Keyboard.print("abcx");
  Keyboard.write(KEY_BACKSPACE);
  Keyboard.press(KEY_LEFT_CTRL);
  Keyboard.press(KEY_LEFT_ALT);
  Keyboard.press(KEY_DELETE);
  Keyboard.releaseAll();
  Mouse.move(100, -50);
  Mouse.click();
  Mouse.move(0, 0, 3);
  Mouse.press(MOUSE_RIGHT);
  // Held: the computer repeats it after half a second, 30 times a second.
  Keyboard.press('z');
  delay(600);
  Keyboard.releaseAll();
}

void loop() {}
`;
    const board = BOARDS.leonardo.create(await compile('leonardo', source)) as AvrBoard;
    board.run(1.2);
    expect(board.keyboard?.text).toMatch(/^Hi!\nabcz{4,5}$/);
    expect(board.keyboard?.lastKey).toBe('Ctrl+Alt+Delete');
    expect(board.mouse).toMatchObject({ x: 420, y: 130, wheel: 3, buttons: 2 });
    expect(board.mouse?.clicks).toEqual([
      { x: 420, y: 130, button: 1 },
      { x: 420, y: 130, button: 2 },
    ]);
  });

  // Roadmap week 36.
  test('a sketch that fits the ATtiny85 only compiled as usual runs without the debugger', async () => {
    // 60 functions like this take about 7 KB of the 8 KB compiled as usual, and over 10 KB with -Og.
    const steps = Array.from({ length: 60 }, (_, i) => i);
    const source = `volatile int counter;
${steps.map((i) => `void step${i}(int v) {
  long t = millis() + v * ${i + 3}L;
  if ((t % ${i + 7}) > ${i}) digitalWrite(${i % 5}, HIGH); else digitalWrite(${i % 5}, LOW);
  counter += (int)(t / ${i + 11});
}`).join('\n')}
void setup() {}
void loop() {
${steps.map((i) => `  step${i}(analogRead(A1));`).join('\n')}
}
`;
    const { result } = await post({ board: 'attiny85', source, lines: true, symbols: true });
    expect(result).toMatchObject({ ok: true, tooBigToDebug: true });
    expect(result.ok && [result.lines, result.functions]).toEqual([undefined, undefined]);
    expect(result.ok && result.symbols?.counter).toBeDefined();
  }, 120_000);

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

  describe.each(COMPILED_BOARD_IDS.filter((id): id is PicBoardId => Object.hasOwn(PIC_CLOCK_HZ, id)))('on the %s', (boardId) => {
    const create = async (source: string) => BOARDS[boardId].create(await compile(boardId, source));

    // Roadmap week 72: Enki's library keeps what comes until the program reads it, as Arduino's Serial keeps 63 bytes.
    test.runIf(BOARDS[boardId].serial)('what comes while the program is busy waits for it, 31 bytes or on a PIC18 63', async () => {
      const source = `${picHeader(boardId)}#include <enki.h>

void main(void) {
  int received;
  enki_start();
  serial_begin(9600);
  serial_available();  // what comes is kept from here on
  delay(1000);
  while ((received = serial_read()) >= 0) serial_write(received);
  while (1);
}
`;
      const board = await create(source);
      const text = serialText(board);
      board.run(0.1);
      const sent = '0123456789'.repeat(7);
      board.sendSerial(sent);
      board.run(1.2);
      expect(text()).toBe(sent.slice(0, boardId === 'pic18f4550' ? 63 : 31));
    });

    // Roadmap week 53.
    test.skipIf(boardId === 'pic16f84a')('a knob’s voltage compared with CVREF turns an LED on and off', async () => {
      const led = boardId === 'pic18f4550' ? 'LATB0' : 'RB0';
      const source = `${picHeader(boardId)}
void main(void) {
  TRISB0 = 0;
  CVRCON = 0xAC;  // CVREF on, at 12/24 of 5 V: 2.5 V
  CMCON = 0x16;   // C1 compares RA0 with CVREF, and C1INV makes C1OUT 1 while RA0 is above it
  while (1) ${led} = C1OUT;
}
`;
      const parts: PartConfig[] = [
        { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'RA0' }, value: 0 },
        { id: 'led', kind: 'led', name: 'led', pins: { pin: 'RB0' } },
      ];
      const circuit = circuitOn(boardId, await compile(boardId, source), parts);
      const lit = [100, 480, 560, 1000, 200].map((knob) => {
        circuit.setInput('knob', knob);
        return settle(circuit, 0.02).get('led');
      });
      expect(lit).toEqual([0, 0, 1, 1, 0]);
    });

    // Roadmap week 52.
    test('a count kept in the EEPROM by Enki’s library is still there when the program runs again', async () => {
      const source = `${picHeader(boardId)}#include <enki.h>

void main(void) {
  unsigned char count = eeprom_read(10);
  if (count == 255) count = 0;
  count++;
  eeprom_write(10, count);
  eeprom_write(11, count + 100);
  TRISB = 0;
  PORTB = eeprom_read(11) - 100;
  while (1);
}
`;
      const hex = await compile(boardId, source);
      const eeprom = erasedEeprom(BOARDS[boardId].eepromBytes!);
      const shown = () => {
        // Stop and Run: a new board, with the EEPROM of the last.
        const board = BOARDS[boardId].create(hex, undefined, eeprom);
        board.run(0.03);
        return ['RB0', 'RB1', 'RB2'].reduce((total, pin, bit) => total + (board.isHigh(pin) ? 1 << bit : 0), 0);
      };
      expect([shown(), shown(), shown()]).toEqual([1, 2, 3]);
      expect([eeprom[10], eeprom[11]]).toEqual([3, 103]);
    });

    // Roadmap week 35.
    test('debugging typed code: the watch shows globals as declared, and main()’s locals', async () => {
      const source = `${picHeader(boardId)}
int count = 0;
unsigned char notes[] = {60, 62, 64};
char greeting[4] = "hey";

void main(void) {
  unsigned char i;
  greeting[0] = 'H';
  TRISB = 0;
  while (1) {
    for (i = 0; i < 3; i++) {
      count += notes[i];
      PORTB = count;
    }
    if (greeting[0] == 'h') count = 0;
  }
}
`;
      const { debug, untilPaused } = await debugCode(boardId, source);
      debug.breakpoints = new Set([lineWith(source, 'PORTB = count')]);
      const turns = [0, 1, 2].map(() => {
        debug.resume();
        untilPaused();
        return watched(debug);
      });
      expect(turns.map((turn) => [turn.function, turn.locals.i, turn.globals.count])).toEqual([
        ['main', '0', '60'],
        ['main', '1', '122'],
        ['main', '2', '186'],
      ]);
      expect(turns[0].globals).toEqual({ count: '60', notes: '{60, 62, 64}', greeting: '"Hey"' });
    });

    // Roadmap week 36.
    test('debugging typed code: locals show, Step over runs a call, and Step out returns from one', async () => {
      const source = `${picHeader(boardId)}
int total;

int add(int a, int b) {
  int sum = a + b;
  return sum;
}

void main(void) {
  unsigned char n = 0;
  unsigned char notes[3] = {60, 62, 64};
  TRISB = 0;
  while (1) {
    total = add(total, notes[n]);
    n++;
    if (n == 3) n = 0;
    PORTB = n;
  }
}
`;
      const { debug, untilPaused, step, stepOver, stepOut } = await debugCode(boardId, source);
      const [adding, counting] = [lineWith(source, 'total = add('), lineWith(source, 'n++')];
      debug.breakpoints = new Set([lineWith(source, 'PORTB = n')]);
      const turns = [0, 1].map(() => {
        debug.resume();
        untilPaused();
        return watched(debug);
      });
      expect(turns).toEqual([
        { globals: { total: '60' }, function: 'main', locals: { n: '1', notes: '{60, 62, 64}' } },
        { globals: { total: '122' }, function: 'main', locals: { n: '2', notes: '{60, 62, 64}' } },
      ]);

      debug.breakpoints = new Set([adding]);
      debug.resume();
      untilPaused();
      expect(debug.canStepOut).toBe(false);
      expect(stepOver()).toBe(counting);
      expect(watched(debug).globals.total).toBe('186');

      // Into add(): its opening line receives its parameters, which show from the next line.
      debug.resume();
      untilPaused();
      expect(step()).toBe(lineWith(source, 'int add('));
      expect(debug.canStepOut).toBe(true);
      expect(watched(debug)).toMatchObject({ function: 'add', locals: { a: null, b: null } });
      // The PIC14 port keeps half of b only in W, so b may not show.
      expect(step()).toBe(lineWith(source, 'int sum'));
      expect(watched(debug).locals.a).toBe('186');
      expect(step()).toBe(lineWith(source, 'return sum'));
      expect(watched(debug).locals).toMatchObject({ sum: '246' });
      expect(stepOut()).toBe(counting);
      expect([debug.canStepOut, watched(debug).globals.total]).toEqual([false, '246']);
    });

    // Roadmap week 34.
    test('debugging typed code: Step goes a line at a time, and a breakpoint pauses before its line', async () => {
      const source = picStarter(boardId);
      const { board, debug, step, untilPaused } = await debugCode(boardId, source);
      const output = lineWith(source, 'TRISB0 = 0');
      const [on, firstWait] = [lineWith(source, ' = 1;'), lineWith(source, 'delay_ms(500)')];
      const off = lineWith(source, ' = 0;', output);
      const secondWait = lineWith(source, 'delay_ms(500)', off);

      expect([step(), step(), step()]).toEqual([output, on, firstWait]);
      expect(board.timeSeconds).toBeLessThan(0.01);

      // A breakpoint on turning RB0 off pauses after it has been on 500 ms.
      debug.breakpoints = new Set([off]);
      debug.resume();
      expect(untilPaused()).toBe(off);
      expect(board.timeSeconds).toBeCloseTo(0.5, 2);
      expect(board.isHigh('RB0')).toBe(true);
      expect(step()).toBe(secondWait);
      expect(board.isHigh('RB0')).toBe(false);

      // Stepping over the second delay_ms(500) runs it, then the loop starts again; Continue pauses at the breakpoint.
      for (let i = 0; i < 3 && debug.current !== on; i++) step();
      expect(debug.current).toBe(on);
      expect(board.timeSeconds).toBeCloseTo(1, 2);
      debug.resume();
      expect(untilPaused()).toBe(off);
      expect(board.timeSeconds).toBeCloseTo(1.5, 2);
    });

    test('the starter program blinks RB0 every 500 ms', async () => {
      // The first is RB0 going high as the program starts.
      const toggles = pinToggleTimes(await create(picStarter(boardId)), 'RB0', 2.1);
      expect(toggles).toHaveLength(5);
      for (let i = 1; i < toggles.length; i++) expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 3);
    });

    test.runIf(PIC_COUNTER.boards.includes(boardId))('the counter in C shows 0, 1, 2 on the seven-segment display', async () => {
      const circuit = await runExample(boardId, PIC_COUNTER);
      for (const digit of [0, 1, 2]) {
        circuit.board.run(digit + 0.4 - circuit.board.timeSeconds);
        expect(digitShown(settle(circuit, 0.4).get('display') as number[])).toBe(digit);
      }
    });

    test.runIf(PIC_STARTER.boards.includes(boardId))('the starter project in C: the knob dims the LED and the button plays 440 Hz', async () => {
      const circuit = await runExample(boardId, PIC_STARTER);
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

    test.runIf(PIC_DISTANCE_METER.boards.includes(boardId))('the distance meter in C shows the distance on the LCD and turns the servo', async () => {
      const circuit = await runExample(boardId, PIC_DISTANCE_METER);
      circuit.board.run(0.2);
      for (const [cm, angle] of [[120, 72], [30, 153]]) {
        circuit.setInput('sensor', cm);
        circuit.board.run(0.5);
        const [top, bottom] = lcdText(circuit, 'lcd');
        expect(top.trim()).toBe('Distance:');
        const shown = Number(/^(\d+) cm/.exec(bottom)?.[1]);
        expect(Math.abs(shown - cm), `LCD shows "${bottom}" for ${cm} cm`).toBeLessThanOrEqual(2);
        const servoAngle = circuit.readOutputs().get('servo') as number;
        expect(Math.abs(servoAngle - angle), `servo at ${servoAngle}° for ${cm} cm`).toBeLessThanOrEqual(2);
      }
    });

    // Roadmap week 25. Every PIC has RB0–RB5, but the PIC16F84A has too little RAM for an LCD.
    test.skipIf(boardId === 'pic16f84a')('Enki’s library shows text and numbers on an LCD wired to pins', async () => {
      const source = `#include <enki.h>
void main(void) {
  enki_start();
  lcd_init_pins(PIN_RB0, PIN_RB1, PIN_RB2, PIN_RB3, PIN_RB4, PIN_RB5);
  lcd_print_text(LCD_PINS, "Hello");
  lcd_set_cursor(LCD_PINS, 3, 1);
  lcd_print_number(LCD_PINS, -42);
  while (1);
}
`;
      const pins = { rs: 'RB0', e: 'RB1', d4: 'RB2', d5: 'RB3', d6: 'RB4', d7: 'RB5' };
      const circuit = new Circuit(await create(source), [{ id: 'lcd', kind: 'lcd', name: 'lcd', pins, variant: 'pins' }]);
      circuit.board.run(0.2);
      expect(lcdText(circuit, 'lcd')).toEqual(['Hello           ', '   -42          ']);
    });

    test('delay_ms and delay_us wait as long as they say, to within 3 µs', async () => {
      // RB0 goes high and low around each delay, in turn.
      const delays: [string, number][] = [
        ['delay_us', 100],
        ['delay_us', 255],
        ['delay_us', 256],
        ['delay_us', 544],
        ['delay_us', 2400],
        ['delay_us', 20000],
        ['delay_ms', 1],
        ['delay_ms', 250],
      ];
      const steps = delays.map(([delay, amount], index) => `    RB0 = ${1 - (index % 2)}; ${delay}(${amount});`);
      const source = `${picHeader(boardId)}void main(void) {\n  TRISB0 = 0;\n${steps.join('\n')}\n  while (1);\n}\n`;
      const board = await create(source);
      const changes: number[] = [];
      board.watch('RB0', () => changes.push(board.timeSeconds));
      board.run(0.6);
      // The first change is RB0 becoming an output.
      const waited = changes.slice(2).map((time, index) => (time - changes[index + 1]) * 1e6);
      const asked = delays.slice(0, -1).map(([delay, amount]) => (delay === 'delay_ms' ? amount * 1000 : amount));
      for (const [index, micros] of asked.entries()) {
        expect(Math.abs(waited[index] - micros), `${delays[index][0]}(${delays[index][1]}) took ${waited[index]} µs`).toBeLessThanOrEqual(3);
      }
    });
  });

  describe('on the pic18f4550', () => {
    const CONFIG = '#pragma config FOSC = XT_XT, WDT = OFF, LVP = OFF, PBADEN = OFF, XINST = OFF\n';

    /** A program running on the PIC18F4550 board with its parts. */
    const circuit = async (source: string, parts: PartConfig[]) =>
      new Circuit(BOARDS.pic18f4550.create(await compile('pic18f4550', CONFIG + source)), parts);

    test('the Phase 1 parts: an LED blinks every 500 ms, and a button lights a lamp', async () => {
      const running = await circuit(
        `#include <enki.h>
void main(void) {
  enki_start();
  nRBPU = 0;  // PORTB's pull-ups, for the button
  TRISD0 = 0;
  TRISD1 = 0;
  while (1) {
    LATD0 = (millis() / 500) % 2;
    LATD1 = !RB0;  // the button reads 0 while pressed
  }
}
`,
        [
          { id: 'blink', kind: 'led', name: 'blink', pins: { pin: 'RD0' } },
          { id: 'lamp', kind: 'led', name: 'lamp', pins: { pin: 'RD1' } },
          { id: 'button', kind: 'button', name: 'button', pins: { pin: 'RB0' } },
        ],
      );
      // The first change is RD0 going low as it becomes an output.
      const toggles = pinToggleTimes(running.board, 'RD0', 2.1);
      expect(toggles.length).toBeGreaterThanOrEqual(4);
      for (let i = 2; i < toggles.length; i++) expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.5, 2);
      expect(settle(running).get('lamp')).toBe(0);
      running.setInput('button', 1);
      expect(settle(running).get('lamp')).toBe(1);
    });

    test('the Phase 1 parts: the knob dims the LED, and the button plays 440 Hz on the buzzer', async () => {
      const running = await circuit(
        `#include <enki.h>
void main(void) {
  enki_start();
  nRBPU = 0;
  ADCON1 = 0x0E;  // AN0 analog, the other pins digital
  while (1) {
    analog_write(PIN_RC2, analog_read(0) >> 2);
    if (RB0) no_tone(PIN_RD2);
    else tone(PIN_RD2, 440);
  }
}
`,
        [
          { id: 'led', kind: 'led', name: 'led', pins: { pin: 'RC2' } },
          { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'RA0' }, value: 512 },
          { id: 'button', kind: 'button', name: 'button', pins: { pin: 'RB0' } },
          { id: 'buzzer', kind: 'buzzer', name: 'buzzer', pins: { pin: 'RD2' } },
        ],
      );
      for (const [knob, brightness] of [[0, 0], [512, 0.5], [1023, 1]]) {
        running.setInput('knob', knob);
        expect(settle(running).get('led'), `LED brightness with the knob at ${knob}`).toBeCloseTo(brightness, 1);
      }
      expect(settle(running).get('buzzer')).toBe(0);
      running.setInput('button', 1);
      expect(settle(running).get('buzzer')).toBeCloseTo(440, 0);
      running.setInput('button', 0);
      expect(settle(running).get('buzzer')).toBe(0);
    });

    test('the Phase 1 parts: the distance shows on the LCD, and the servo turns to it', async () => {
      const running = await circuit(
        `#include <enki.h>
void main(void) {
  long cm;
  enki_start();
  lcd_init(0x27);
  servo_attach(PIN_RB5);
  lcd_print_text(0x27, "Distance:");
  while (1) {
    cm = read_distance_cm(PIN_RD4, PIN_RD5);
    lcd_set_cursor(0x27, 0, 1);
    lcd_print_number(0x27, cm);
    lcd_print_text(0x27, " cm   ");
    servo_write(PIN_RB5, cm > 180 ? 180 : (int)cm);
    delay(100);
  }
}
`,
        [
          { id: 'sensor', kind: 'ultrasonic', name: 'sensor', pins: { trig: 'RD4', echo: 'RD5' }, value: 120 },
          { id: 'servo', kind: 'servo', name: 'pointer', pins: { signal: 'RB5' } },
          { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' },
        ],
      );
      running.board.run(0.2);
      for (const cm of [120, 30]) {
        running.setInput('sensor', cm);
        running.board.run(0.5);
        const [top, bottom] = lcdText(running, 'lcd');
        expect(top.trim()).toBe('Distance:');
        const shown = Number(/^(\d+) cm/.exec(bottom)?.[1]);
        expect(Math.abs(shown - cm), `LCD shows "${bottom}" for ${cm} cm`).toBeLessThanOrEqual(2);
        const angle = running.readOutputs().get('servo') as number;
        expect(Math.abs(angle - shown), `servo at ${angle}° for ${shown} cm`).toBeLessThanOrEqual(2);
      }
    });

    test('the Phase 1 parts: the seven-segment display counts 0, 1, 2', async () => {
      const running = await circuit(
        `#include <enki.h>
const unsigned char DIGIT_PINS[8] = {PIN_RD0, PIN_RD1, PIN_RD2, PIN_RD3, PIN_RD4, PIN_RD5, PIN_RD6, PIN_RD7};
void main(void) {
  int digit = 0;
  enki_start();
  while (1) {
    show_digit(DIGIT_PINS, digit, false);
    delay(1000);
    digit = (digit + 1) % 10;
  }
}
`,
        [
          {
            id: 'display',
            kind: 'sevenSegment',
            name: 'display',
            pins: { a: 'RD0', b: 'RD1', c: 'RD2', d: 'RD3', e: 'RD4', f: 'RD5', g: 'RD6', dp: 'RD7' },
            variant: 'cathode',
          },
        ],
      );
      for (const digit of [0, 1, 2]) {
        running.board.run(digit + 0.4 - running.board.timeSeconds);
        expect(digitShown(settle(running, 0.4).get('display') as number[])).toBe(digit);
      }
    });

    /** Runs a program until it settles in a loop on itself, such as `while (1);`. */
    function runToEnd(cpu: Pic18Cpu): Pic18Cpu {
      for (let steps = 0; steps < 1_000_000; steps++) {
        const pc = cpu.pc;
        cpu.step();
        if (cpu.pc === pc) return cpu;
      }
      throw new Error('The program never stopped');
    }

    test('a C program runs: start values, cleared variables, tables in program memory and SDCC’s arithmetic', async () => {
      const source = `#include <pic18f4550.h>
int counter = 5;
unsigned char table[3] = {1, 2, 3};
long total = -100000;
float half = 2.5;
const unsigned char SQUARES[] = {0, 1, 4, 9, 16, 25};
unsigned int zero;
long product, quotient, remainder;
int scaled;

long times_over(long a, long b, long c) { return a * b / c; }

void main(void) {
  unsigned char i;
  TRISB = 0;
  LATB = table[1] + counter + SQUARES[4];
  product = times_over(counter, 7000, 3);
  quotient = total / 7;
  remainder = total % 7;
  scaled = (int)(half * 4.0);
  for (i = 0; i < 3; i++) table[i] *= 10;
  LATD = zero;
  while (1);
}
`;
      const { result } = await post({ board: 'pic18f4550', source: CONFIG + source, symbols: true });
      if (!result.ok) throw new Error(result.output);
      const cpu = runToEnd(new Pic18Cpu(PIC18F4550, loadPic18Hex(result.hex, PIC18F4550)));
      const value = (name: string, signed = true) => {
        const { address, size } = result.symbols![name];
        const bytes = Array.from({ length: size }, (_, offset) => cpu.peek(address + offset));
        const unsigned = bytes.reduceRight((sum, byte) => sum * 256 + byte, 0);
        return signed && bytes[size - 1] & 0x80 ? unsigned - 2 ** (8 * size) : unsigned;
      };
      expect([cpu.peek(0xf8a), cpu.peek(0xf93), cpu.peek(0xf8c)]).toEqual([2 + 5 + 16, 0, 0]);
      expect(value('counter')).toBe(5);
      expect([value('product'), value('quotient'), value('remainder'), value('scaled')]).toEqual([11666, -14285, -5, 10]);
      expect(result.symbols!.table.size).toBe(3);
      expect([0, 1, 2].map((index) => cpu.peek(result.symbols!.table.address + index))).toEqual([10, 20, 30]);
      expect(value('zero')).toBe(0);
    });

    test('every function of Enki’s library compiles and links', async () => {
      const source = `#include <enki.h>
const unsigned char DIGIT_PINS[8] = {PIN_RD0, PIN_RD1, PIN_RD2, PIN_RD3, PIN_RD4, PIN_RD5, PIN_RD6, PIN_RD7};
void main(void) {
  enki_start();
  delay(micros() + millis() + random(0, 10));
  analog_write(PIN_RC2, analog_read(0) >> 2);
  tone(PIN_RB3, 440);
  no_tone(PIN_RB3);
  servo_attach(PIN_RB4);
  servo_write(PIN_RB4, 90);
  show_digit(DIGIT_PINS, (int)read_distance_cm(PIN_RB5, PIN_RB6), false);
  lcd_init(0x27);
  lcd_clear(0x27);
  lcd_set_cursor(0x27, 0, 1);
  lcd_print_text(0x27, "Hi");
  lcd_print_number(0x27, -42);
  lcd_print_decimal(0x27, 3.14);
  lcd_init_pins(PIN_RD0, PIN_RD1, PIN_RD2, PIN_RD3, PIN_RD4, PIN_RD5);
  lcd_print_text(LCD_PINS, "Hi");
  serial_begin(9600);
  serial_print_text("Hi");
  serial_print_number(-42);
  serial_print_decimal(3.14);
  serial_new_line();
  if (serial_available()) serial_write(serial_read());
  eeprom_write(0, eeprom_read(1));
  while (1);
}
`;
      await expect(compile('pic18f4550', CONFIG + source)).resolves.toMatch(/^:/);
    });

    test('reports compile errors with their line, and a program too big for its RAM', async () => {
      const wrong = await post({ board: 'pic18f4550', source: 'void main(void) {\n  PORTX = 1;\n}\n' });
      expect(wrong.result.ok).toBe(false);
      expect(wrong.result.diagnostics).toContainEqual(
        expect.objectContaining({ line: 2, severity: 'error', message: expect.stringContaining('PORTX') }),
      );
      const big = await post({ board: 'pic18f4550', source: 'unsigned char a[300], b[300], c[300], d[300], e[300], f[300], g[300];\nvoid main(void) { a[0] = b[1] + c[2] + d[3] + e[4] + f[5] + g[6]; }\n' });
      expect(big.result.ok).toBe(false);
      expect(!big.result.ok && big.result.output).toMatch(/^The program needs more RAM than the PIC18F4550 has \(2048 bytes\)/);
    });
  });

  describe('on the pic16f877a', () => {
    test('reports compile errors with their line', async () => {
      const { result } = await post({ board: 'pic16f877a', source: 'void main(void) {\n  PORTX = 1;\n}\n' });
      expect(result.ok).toBe(false);
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({ line: 2, severity: 'error', message: expect.stringContaining('PORTX') }),
      );
    });

    test('decimals print as Arduino prints them: two places, rounded', async () => {
      // Exact halves of a hundredth are left out: Arduino's own float arithmetic prints 0.125 as 0.12, where the PIC
      // rounds it to 0.13.
      const values = ['0.0', '0.5', '3.14159', '-2.5', '123.456', '9999.994', '0.126', '-0.004', '42.0'];
      const sketch = `void setup() {\n  Serial.begin(9600);\n${values.map((v) => `  Serial.println(${v});`).join('\n')}\n}\nvoid loop() {}\n`;
      const lines = values.map((v) => `  serial_print_decimal(${v});\n  serial_new_line();`).join('\n');
      const program = `${picHeader('pic16f877a')}#include <enki.h>\nvoid main(void) {\n  serial_begin(9600);\n${lines}\n  while (1);\n}\n`;
      const printed = async (board: BoardId, source: string) => {
        const running = BOARDS[board].create(await compile(board, source));
        const text = serialText(running);
        running.run(0.2);
        return text();
      };
      const arduino = await printed('uno', sketch);
      expect(arduino.split('\r\n')).toContain('123.46');
      expect(await printed('pic16f877a', program)).toBe(arduino);
    });

    // Roadmap week 72: Enki's library prints a number's digits by subtracting powers of ten, without SDCC's long divide.
    test('whole numbers print as Arduino prints them', async () => {
      const values = ['0', '7', '-7', '10', '1000000000', '2147483647', '-2147483647 - 1'];
      const sketch = `void setup() {\n  Serial.begin(9600);\n${values.map((v) => `  Serial.println((long)(${v}));`).join('\n')}\n}\nvoid loop() {}\n`;
      const lines = values.map((v) => `  serial_print_number(${v});\n  serial_new_line();`).join('\n');
      const program = `${picHeader('pic16f877a')}#include <enki.h>\nvoid main(void) {\n  serial_begin(9600);\n${lines}\n  while (1);\n}\n`;
      const printed = async (board: BoardId, source: string) => {
        const running = BOARDS[board].create(await compile(board, source));
        const text = serialText(running);
        running.run(0.2);
        return text();
      };
      const arduino = await printed('uno', sketch);
      expect(arduino.split('\r\n')).toEqual(['0', '7', '-7', '10', '1000000000', '2147483647', '-2147483648', '']);
      expect(await printed('pic16f877a', program)).toBe(arduino);
    });
  });

  describe.each(COMPILED_BOARD_IDS.filter((id) => BOARDS[id].serial))('the serial monitor on the %s', (boardId) => {
    test('shows what the program sends, and sends it text', async () => {
      const source = echoFor(boardId);
      const board = BOARDS[boardId].create(await compile(boardId, source));
      const text = serialText(board);
      board.run(0.2);
      expect(text()).toBe('Ready\r\n');
      board.sendSerial('Hello, PIC!\n');
      board.run(0.1);
      expect(text()).toBe('Ready\r\nHELLO, PIC!\n');
    });

    // Roadmap week 61.
    test.runIf(BOARDS[boardId].serial !== 'usb')(
      'the serial port takes its pins: TX idles high and shows each bit, and the monitor reads and sends at its rate',
      async () => {
        const source = echoFor(boardId);
        const board = BOARDS[boardId].create(await compile(boardId, source));
        const { tx } = BOARDS[boardId].serial as { tx: PinName };
        const changes: [number, PinLevel][] = [];
        board.watch(tx, (level) => changes.push([board.timeSeconds, level]));
        const text = serialText(board);
        board.run(0.2);
        expect(text()).toBe('Ready\r\n');
        // 9600 baud, as near as the chip's clock makes it: 9615 from a USART at 16 MHz, and 9547 from ATTinyCore's Serial
        // at 8 MHz, whose bits take 838 cycles, where 833 would make 9600.
        const baud = board.serialBaud!(0)!;
        expect(Math.abs(baud / 9600 - 1)).toBeLessThan(0.006);
        // ATTinyCore's Serial.begin makes TX an output before it sets it high, so it's low for a moment first.
        const on = changes.findIndex(([, level]) => level === 'high');
        expect(on).toBe(boardId === 'attiny85' ? 1 : 0);
        expect(board.level(tx)).toBe('high');
        // From the first start bit on: the change before is the port turning on.
        const bits = changes.slice(on + 1);
        const shortest = Math.min(...bits.slice(1).map(([time], i) => time - bits[i][0]));
        expect(shortest).toBeCloseTo(1 / baud, 5);

        // At twice the rate, what goes each way comes out as other bytes; at the program's, as it was.
        board.setMonitorBaud!(19200);
        board.sendSerial('abc');
        board.run(0.1);
        board.setMonitorBaud!(9600);
        board.sendSerial('ok');
        board.run(0.1);
        expect(text().startsWith('Ready\r\n')).toBe(true);
        expect(text().endsWith('OK')).toBe(true);
        expect(text()).not.toBe('Ready\r\nABCOK');
      },
    );

    // Roadmap week 50: the Mega's Serial1–3 and the Leonardo's Serial1, each at a speed of its own.
    test.runIf(BOARDS[boardId].moreSerial)('Serial1 and on get what’s typed to them, and send on their own', async () => {
      const ports = serialPorts(BOARDS[boardId]).slice(1);
      const speeds = [9600, 115200, 38400];
      const source = `void setup() {
  Serial.begin(9600);
  while (!Serial);
${ports.map(({ name }, index) => `  ${name}.begin(${speeds[index]});`).join('\n')}
}

void loop() {
${ports
  .map(
    ({ name }) => `  if (${name}.available()) {
    char c = ${name}.read();
    Serial.write(c);            // copied to Serial
    ${name}.write(toupper(c));  // and answered on its own port
  }`,
  )
  .join('\n')}
}
`;
      const board = BOARDS[boardId].create(await compile(boardId, source));
      const copied = serialText(board);
      const answers = ports.map(({ number }) => {
        let text = '';
        board.onSerialOutput((byte) => (text += String.fromCharCode(byte)), number);
        return () => text;
      });
      // The Leonardo's Serial is USB, which the computer opens a moment after it starts.
      board.run(0.3);
      for (const { name, number } of ports) {
        board.sendSerial(`hi ${name} `, number);
        board.run(0.05);
      }
      expect(copied()).toBe(ports.map(({ name }) => `hi ${name} `).join(''));
      expect(answers.map((answer) => answer())).toEqual(ports.map(({ name }) => `HI ${name.toUpperCase()} `));
    });
  });

  // Roadmap weeks 65–66: a sketch's SoftwareSerial port in the serial monitor, found from the sketch.
  describe.each(COMPILED_BOARD_IDS.filter((id) => BOARDS[id].language === 'arduino'))('SoftwareSerial on the %s', (boardId) => {
    // RX needs a pin change interrupt: the ATtiny85 has one on each pin, the others on 10.
    const [rx, tx] = boardId === 'attiny85' ? [3, 4] : [10, 11];
    const source = `#include <SoftwareSerial.h>
#define LINK_RX ${rx}
SoftwareSerial link(LINK_RX, ${tx});

void setup() {
  link.begin(4800);
  link.println("Ready");
}

void loop() {
  if (link.available()) link.write(toupper(link.read()));
}
`;

    test('the monitor reads and answers it on its pins, garbled until it’s at the port’s rate', async () => {
      const model = BOARDS[boardId];
      const software = softwarePorts(source, [], model);
      expect(software.map(({ name }) => name)).toEqual(['link']);
      const port = serialPorts(model, software).find(({ software }) => software)!;
      const board = model.create(await compile(boardId, source));
      board.addSoftwareSerial!(port.number, software[0]);
      let text = '';
      board.onSerialOutput((byte) => (text += String.fromCharCode(byte)), port.number);
      board.setMonitorBaud!(9600);
      board.run(0.1);
      expect(text).not.toContain('Ready');
      const baud = board.serialBaud!(port.number)!;
      expect(Math.abs(baud - 4800) / 4800).toBeLessThan(0.025);

      text = '';
      board.setMonitorBaud!(4800);
      for (const byte of 'ok') {
        board.sendSerial(byte, port.number);
        board.run(0.01);
      }
      expect(text).toBe('OK');
    });
  });

  // Roadmap week 74: SoftwareSerial receives only on pins the core gives a pin change interrupt, which the Code tab
  // warns of where the board has pins without one.
  describe('SoftwareSerial’s RX', () => {
    const ports: { boardId: BoardId; rx: string; tx: string }[] = [
      { boardId: 'mega', rx: '2', tx: '3' },
      { boardId: 'mega', rx: '14', tx: '15' },
      { boardId: 'mega', rx: '10', tx: '11' },
      { boardId: 'mega', rx: 'A8', tx: 'A9' },
      { boardId: 'leonardo', rx: '2', tx: '3' },
      { boardId: 'leonardo', rx: '8', tx: '9' },
    ];
    test.each(ports)('on the $boardId’s pin $rx reads what’s typed only where the Code tab doesn’t warn', async ({ boardId, rx, tx }) => {
      const source = `#include <SoftwareSerial.h>
SoftwareSerial link(${rx}, ${tx});

void setup() {
  link.begin(4800);
  link.println("Ready");
}

void loop() {
  if (link.available()) link.write(toupper(link.read()));
}
`;
      const model = BOARDS[boardId];
      const software = softwarePorts(source, [], model);
      const port = serialPorts(model, software).find(({ software }) => software)!;
      const board = model.create(await compile(boardId, source));
      board.addSoftwareSerial!(port.number, software[0]);
      let text = '';
      board.onSerialOutput((byte) => (text += String.fromCharCode(byte)), port.number);
      board.setMonitorBaud!(4800);
      board.run(0.1);
      // TX works on any pin.
      expect(text).toBe('Ready\r\n');
      text = '';
      for (const byte of 'ok') {
        board.sendSerial(byte, port.number);
        board.run(0.01);
      }
      const receives = model.softwareRx!.includes(rx);
      expect(text).toBe(receives ? 'OK' : '');
      expect(softwareRxPins(source, [], model)).toHaveLength(receives ? 0 : 1);
    });
  });

  // Roadmap week 62: ATTinyCore's Serial, which it does in software on PB0 and PB1.
  describe('the ATtiny85’s Serial', () => {
    test('the program’s rate comes from how long TX’s bits are, and the monitor at another reads it garbled', async () => {
      const source = 'void setup() { Serial.begin(4800); }\nvoid loop() { Serial.println("Hi"); delay(20); }\n';
      const board = BOARDS.attiny85.create(await compile('attiny85', source));
      board.setMonitorBaud!(4800);
      const text = serialText(board);
      board.run(0.002);
      // Before there have been a few pulses, there's no rate to give.
      expect(board.serialBaud!(0)).toBeNull();
      board.run(0.1);
      expect(Math.abs(board.serialBaud!(0)! / 4800 - 1)).toBeLessThan(0.002);
      // A line takes 8 ms, then 20 more.
      expect(text()).toBe('Hi\r\n'.repeat(4));
      board.setMonitorBaud!(9600);
      const later = serialText(board);
      board.run(0.1);
      expect(later()).not.toContain('Hi');
    });

    test('Serial.end gives TX back as a pin, and what the monitor sends then is lost', async () => {
      const source = `void setup() {
  Serial.begin(9600);
  Serial.print("Bye");
  Serial.end();
  pinMode(0, OUTPUT);
}

void loop() {
  digitalWrite(0, !digitalRead(0));
  delay(1);
  if (Serial.available()) digitalWrite(3, HIGH);
}
`;
      const board = BOARDS.attiny85.create(await compile('attiny85', source));
      const text = serialText(board);
      let changes = 0;
      board.watch('PB0', () => changes++);
      board.run(0.05);
      board.sendSerial('x');
      board.run(0.05);
      expect(text()).toBe('Bye');
      expect(changes).toBeGreaterThan(50);
      expect(board.serialBaud!(0)).toBeNull();
      expect(board.isHigh('PB3')).toBe(false);
    });
  });

  // Roadmap week 62: the AVRs' analog comparator, with the A/D's multiplexer giving it a knob's voltage.
  describe.each([
    ['uno', ['13', '12'], 'A0', 0],
    ['mega', ['13', '12'], 'A0', 0],
    ['attiny85', ['PB3', 'PB4'], 'PB2', 1],
  ] as const)('the analog comparator on the %s', (boardId, [output, risen], knob, channel) => {
    test('compares the bandgap’s 1.1 V with a knob’s voltage, and interrupts as its output rises', async () => {
      const pin = (name: string) => BOARDS[boardId].pins.find((p) => p.name === name)!.code;
      const source = `volatile byte rises;

ISR(${boardId === 'attiny85' ? 'ANA_COMP_vect' : 'ANALOG_COMP_vect'}) { rises++; }

void setup() {
  pinMode(${pin(output)}, OUTPUT);
  pinMode(${pin(risen)}, OUTPUT);
  ADCSRA &= ~_BV(ADEN);                  // with the A/D off, ACME lets ADMUX pick the negative input
  ADCSRB |= _BV(ACME);
  ADMUX = (ADMUX & 0xf0) | ${channel};
  ACSR = _BV(ACBG) | _BV(ACIS1) | _BV(ACIS0);
  ACSR |= _BV(ACI);
  ACSR |= _BV(ACIE);
}

void loop() {
  digitalWrite(${pin(output)}, ACSR & _BV(ACO) ? HIGH : LOW);
  digitalWrite(${pin(risen)}, rises & 1);
}
`;
      const board = BOARDS[boardId].create(await compile(boardId, source));
      const shown = (volts: number) => {
        board.setVoltage(knob, volts);
        board.run(0.01);
        return [board.isHigh(output), board.isHigh(risen)];
      };
      expect([shown(3), shown(0.5), shown(1.5), shown(1), shown(4.9)]).toEqual([
        [false, false],
        [true, true],
        [false, true],
        [true, false],
        [false, false],
      ]);
    });
  });

  // Code made from a flowchart without problems compiles, so these flowcharts skip the checks.
  // Roadmap week 49: each library a sketch can use, on each board it's listed for.
  describe.each(COMPILED_BOARD_IDS.filter((id) => BOARDS[id].language === 'arduino'))('libraries on the %s', (boardId) => {
    test.each(librariesFor(boardId).map((library) => [library.name] as const))('a sketch using %s compiles', async (name) => {
      const library = LIBRARIES.find((known) => known.name === name)!;
      const includes = library.includes.map((header) => `#include <${header}>\n`).join('');
      const { result } = await post({ board: boardId, source: `${includes}${LIBRARY_USES[name]}\nvoid loop() {}\n` });
      expect(result.ok, result.ok ? '' : result.output).toBe(true);
    }, 30_000);
  });

  describe('libraries on the Uno', () => {
    // Roadmap week 51. LedControl sends a bit at a time with shiftOut, so any pins do.
    test('LedControl lights the LED matrix', async () => {
      const source = `#include <LedControl.h>

LedControl matrix(2, 4, 3, 1);  // DIN, CLK, CS, one matrix

void setup() {
  matrix.shutdown(0, false);
  matrix.setIntensity(0, 8);
  matrix.clearDisplay(0);
  matrix.setLed(0, 0, 0, true);
  matrix.setLed(0, 7, 7, true);
  matrix.setRow(0, 3, 0b01010101);
  matrix.setColumn(0, 5, 0b11000000);
}

void loop() {}
`;
      const parts: PartConfig[] = [
        { id: 'matrix', kind: 'ledMatrix', name: 'matrix', pins: { din: '2', clk: '4', cs: '3' } },
      ];
      const circuit = new Circuit(BOARDS.uno.create(await compile('uno', source)), parts);
      circuit.board.run(0.1);
      expect(matrixRows(circuit, 'matrix')).toEqual([
        '#....#..',
        '.....#..',
        '........',
        // setColumn sets each row's dot in column 5, so it turns off row 3's.
        '.#.#...#',
        '........',
        '........',
        '........',
        '.......#',
      ]);
      expect((circuit.readOutputs().get('matrix') as number[])[0]).toBe(17 / 32);
    });

    // Roadmap week 75: LedControl's devices are the modules of a row, device 0 the one wired to the board.
    test('LedControl lights a different dot on each of four modules in a row', async () => {
      const source = `#include <LedControl.h>

LedControl matrix(2, 4, 3, 4);  // DIN, CLK, CS, four matrices

void setup() {
  for (int device = 0; device < 4; device++) {
    matrix.shutdown(device, false);
    matrix.setLed(device, device, device, true);
  }
}

void loop() {}
`;
      const parts: PartConfig[] = [
        { id: 'matrix', kind: 'ledMatrix', name: 'matrix', pins: { din: '2', clk: '4', cs: '3' }, variant: '4' },
      ];
      const circuit = new Circuit(BOARDS.uno.create(await compile('uno', source)), parts);
      circuit.board.run(0.1);
      const lit = [0, 1, 2, 3].map((module) =>
        matrixRows(circuit, 'matrix', module).flatMap((row, y) => [...row].flatMap((dot, x) => (dot === '#' ? [`${y},${x}`] : []))),
      );
      expect(lit).toEqual([['0,0'], ['1,1'], ['2,2'], ['3,3']]);
    });

    test('Ultrasonic reads the distance from the sensor', async () => {
      const source = `#include <Ultrasonic.h>

Ultrasonic sensor(4, 5);

void setup() {
  Serial.begin(9600);
}

void loop() {
  Serial.println(sensor.read());
  delay(100);
}
`;
      const parts: PartConfig[] = [{ id: 'sensor', kind: 'ultrasonic', name: 'sensor', pins: { trig: '4', echo: '5' }, value: 120 }];
      const circuit = circuitOn('uno', await compile('uno', source), parts);
      const sent = serialText(circuit.board);
      circuit.board.run(0.25);
      circuit.setInput('sensor', 30);
      circuit.board.run(0.3);
      const readings = sent().trim().split(/\s+/).map(Number);
      // The library divides the echo's length by 56 µs a cm, where sound takes 58.3, so it reads 4% long, as it does
      // with a real sensor.
      expect(readings[0]).toBe(125);
      expect(readings.at(-1)).toBe(31);
    });

    test.each([
      ['Bounce2', '#include <Bounce2.h>\n\nBounce2::Button button;\n', 'button.attach(2, INPUT_PULLUP);\n  button.setPressedState(LOW);', 'button.update();\n  if (button.pressed())'],
      ['ezButton', '#include <ezButton.h>\n\nezButton button(2);\n', 'button.setDebounceTime(10);', 'button.loop();\n  if (button.isPressed())'],
    ])('%s counts the presses of a button', async (_name, declare, start, pressed) => {
      const source = `${declare}int presses;

void setup() {
  Serial.begin(9600);
  ${start}
}

void loop() {
  ${pressed} Serial.println(++presses);
}
`;
      const parts: PartConfig[] = [{ id: 'button', kind: 'button', name: 'button', pins: { pin: '2' } }];
      const circuit = circuitOn('uno', await compile('uno', source), parts);
      const sent = serialText(circuit.board);
      circuit.board.run(0.05);
      for (let press = 0; press < 3; press++) {
        circuit.setInput('button', 1);
        circuit.board.run(0.1);
        circuit.setInput('button', 0);
        circuit.board.run(0.1);
      }
      expect(sent()).toBe('1\r\n2\r\n3\r\n');
    });

    test('SevSeg shows a number on the seven-segment display', async () => {
      // Pin 13 for the common pin, which the display here doesn't have.
      const source = `#include <SevSeg.h>

SevSeg display;

void setup() {
  byte digits[] = {13};
  byte segments[] = {3, 4, 6, 7, 9, 10, 11, 12};
  display.begin(COMMON_CATHODE, 1, digits, segments, true);
  display.setNumber(7);
}

void loop() {
  display.refreshDisplay();
}
`;
      const parts: PartConfig[] = [
        { id: 'display', kind: 'sevenSegment', name: 'digit', pins: { a: '3', b: '4', c: '6', d: '7', e: '9', f: '10', g: '11', dp: '12' } },
      ];
      const circuit = circuitOn('uno', await compile('uno', source), parts);
      expect(digitShown(settle(circuit).get('display') as number[])).toBe(7);
    });

    test('TimerOne calls a function every 250 ms, and elapsedMillis counts', async () => {
      const source = `#include <TimerOne.h>
#include <elapsedMillis.h>

elapsedMillis sinceStart;

void toggle() {
  digitalWrite(13, !digitalRead(13));
}

void setup() {
  Serial.begin(9600);
  pinMode(13, OUTPUT);
  Timer1.initialize(250000);
  Timer1.attachInterrupt(toggle);
  sinceStart = 0;
}

void loop() {
  if (sinceStart >= 1000) {
    Serial.println("a second");
    sinceStart -= 1000;
  }
}
`;
      const board = BOARDS.uno.create(await compile('uno', source));
      const sent = serialText(board);
      const toggles = pinToggleTimes(board, '13', 1.6);
      expect(toggles.length).toBeGreaterThanOrEqual(5);
      for (let i = 1; i < toggles.length; i++) expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.25, 3);
      expect(sent()).toBe('a second\r\n');
    });

    test('a library Enki doesn’t have says which it has, and one with its capitals wrong says which it meant', async () => {
      const source = '#include <Adafruit_GFX.h>\n#include <servo.h>\n\nvoid setup() {}\nvoid loop() {}\n';
      const { result } = await post({ board: 'uno', source });
      expect(result.ok).toBe(false);
      const [missing] = result.diagnostics;
      expect(missing).toMatchObject({ line: 1, severity: 'error' });
      expect(missing.message).toMatch(/^There’s no Adafruit_GFX\.h, beside the sketch or in a library Enki has\. Enki has these libraries: Servo, LiquidCrystal, /);
      const capitals = await post({ board: 'uno', source: source.replace('#include <Adafruit_GFX.h>\n', '') });
      expect(capitals.result.diagnostics[0]).toMatchObject({ line: 1, message: 'There’s no servo.h: did you mean Servo.h? Capitals count.' });
    });
  });

  // Roadmap week 48.
  describe.each(['uno', 'pic16f877a', 'pic16f84a', 'pic18f4550'] as const)('files of the user’s own on the %s', (boardId) => {
    const arduino = boardId === 'uno';
    const pin = arduino ? '13' : 'RB0';
    // A program that flashes an LED with a function in a file of its own, and counts the flashes.
    const source = arduino
      ? `#include "blink.h"

int flashes;

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  flash(LED);
  flashes++;
}
`
      : `${picHeader(boardId as PicBoardId)}#include "blink.h"

int flashes;

void main(void) {
  TRISB0 = 0;
  while (1) {
    flash();
    flashes++;
  }
}
`;
    const header = arduino
      ? '#pragma once\n#include <Arduino.h>\n\nconst int LED = 13;\n\nvoid flash(int pin);\n'
      : '#pragma once\n\nvoid flash(void);\n';
    const latch = boardId === 'pic18f4550' ? 'LATB0' : 'RB0';
    const code = (body: string) =>
      arduino
        ? `#include "blink.h"\n\nvoid flash(int pin) {\n${body}}\n`
        : `#include <${boardId}.h>\n#include <delay.h>\n#include "blink.h"\n\nvoid flash(void) {\n${body}}\n`;
    const on = arduino ? 'digitalWrite(pin, HIGH)' : `${latch} = 1`;
    const off = arduino ? 'digitalWrite(pin, LOW)' : `${latch} = 0`;
    const wait = arduino ? 'delay(250)' : 'delay_ms(250)';
    const files = (body = `  ${on};\n  ${wait};\n  ${off};\n  ${wait};\n`, blinkH = header): ProgramFile[] => [
      { name: 'blink.h', text: blinkH },
      { name: arduino ? 'blink.cpp' : 'blink.c', text: code(body) },
    ];

    test('a program that includes a header of its own compiles and runs, with the code beside it', async () => {
      const toggles = pinToggleTimes(BOARDS[boardId].create(await compile(boardId, source, files())), pin, 1.6);
      expect(toggles.length).toBeGreaterThanOrEqual(4);
      for (let i = 1; i < toggles.length; i++) expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.25, 2);
    });

    test('an error in a file of the user’s own is at its line in that file, once for a header both include', async () => {
      const broken = await post({ board: boardId, source, files: files(undefined, `${header}int broken = ;\n`) });
      expect(broken.result.ok).toBe(false);
      const brokenLine = header.split('\n').length;
      expect(broken.result.diagnostics.map(({ file, line, severity }) => ({ file, line, severity }))).toEqual([
        { file: 'blink.h', line: brokenLine, severity: 'error' },
      ]);

      const body = `  ${on};\n  missing = 1;\n`;
      const undeclared = await post({ board: boardId, source, files: files(body) });
      const name = arduino ? 'blink.cpp' : 'blink.c';
      expect(undeclared.result.diagnostics.filter((d) => d.severity === 'error').map(({ file, line }) => ({ file, line }))).toEqual([
        { file: name, line: lineWith(code(body), 'missing') },
      ]);
    });

    // Roadmap week 60.
    test('debugging steps into a function in a file of its own, out of it, and stops at a breakpoint there', async () => {
      const { debug, lines, untilPaused, step, stepOut } = await debugCode(boardId, source, [], 5, files());
      const [file, text] = [files()[1].name, files()[1].text];
      expect(new Set(lines.map((line) => line.file))).toEqual(new Set([undefined, file]));
      debug.breakpoints = new Set([lineWith(source, 'flash(')]);
      expect(untilPaused()).toBe(lineWith(source, 'flash('));
      // Into flash(): at its opening line, or its first statement.
      const into = step();
      expect(debug.currentFile).toBe(file);
      expect([lineWith(text, 'void flash'), lineWith(text, on)]).toContain(into);
      expect([stepOut(), debug.currentFile]).toEqual([lineWith(source, 'flashes++'), null]);
      expect(watched(debug).globals.flashes).toBe('0');
      debug.breakpoints = new Set();
      debug.fileBreakpoints = new Map([[file, new Set([lineWith(text, off)])]]);
      debug.resume();
      expect([untilPaused(), debug.currentFile]).toEqual([lineWith(text, off), file]);
    });
  });

  describe.each(['uno', 'pic16f877a'] as const)('compiler errors on the %s', (boardId) => {
    const errorsIn = async (chart: Flowchart) => {
      const generated = generateFor(boardId, chart, [], true);
      const { result } = await post({ board: boardId, source: generated.code, symbols: true });
      expect(result.ok).toBe(false);
      return placeCompileErrors(result.diagnostics, generated.lineOwners, chart);
    };

    test('go on the variable whose name the board’s code already uses', async () => {
      // Each is a macro in the board's headers: an AVR register, and a pin number in Enki's library.
      const name = boardId === 'uno' ? 'TCCR1A' : 'PIN_RB0';
      const { problems, unplaced } = await errorsIn({ variables: [{ name, type: 'whole', initial: '0' }], setup: [], loop: [] });
      expect(problems.variables.get(0)).toContain(`“${name}” may already mean something in the board’s code`);
      expect(unplaced).toEqual([]);
    });

    test('go on the block whose code has them', async () => {
      const loop: Flowchart['loop'] = [
        { id: 'fine', type: 'delay', milliseconds: '10' },
        { id: 'loop', type: 'while', condition: 'true', body: [{ id: 'wait', type: 'delay', milliseconds: 'later' }] },
      ];
      const { problems, unplaced } = await errorsIn({ variables: [], setup: [], loop });
      expect([...problems.blocks.keys()]).toEqual(['wait']);
      expect(problems.blocks.get('wait')).toMatch(/^The compiler says: .*later/);
      expect(unplaced).toEqual([]);
    });
  });

  // Roadmap week 36.
  describe.each(COMPILED_BOARD_IDS)('debugging typed code on the %s', (boardId) => {
    test('every example’s code steps through: over, into and out', async () => {
      const examples = examplesFor(boardId).map((example) => ({ example, ...exampleOn(example, BOARDS[boardId]) }));
      // Two at a time, as the server compiles for one address.
      const compiled = [];
      for (let i = 0; i < examples.length; i += 2) {
        const pair = examples.slice(i, i + 2);
        // Stepping over loop() where main() calls it, as in a PIC flowchart's code, runs a whole turn of it.
        compiled.push(...(await Promise.all(pair.map(({ code, parts }) => debugCode(boardId, code, parts, 20)))));
      }
      for (const [index, { debug, lines, step, stepOver, stepOut }] of compiled.entries()) {
        const { example, code } = examples[index];
        const withCode = new Set(lines.map(({ line }) => line));
        const program = code.split('\n').length;
        const expectPaused = (line: number | null) => {
          expect(debug.mode, `${example.name}, at line ${line}`).toBe('paused');
          expect(line !== null && withCode.has(line) && line <= program, `${example.name}: line ${line}`).toBe(true);
          debug.readWatch();
          return line;
        };
        // A loop on one line, such as waiting for the Leonardo's USB serial port to open, steps over a turn at a time.
        const over: (number | null)[] = [];
        while (over.length < 10 || (new Set(over).size < 3 && over.length < 30)) over.push(expectPaused(stepOver()));
        expect(new Set(over).size, `${example.name}: ${over.join(', ')}`).toBeGreaterThanOrEqual(3);
        // Into one of the program's own functions, if it calls one, and back out.
        for (let i = 0; i < 30 && !debug.canStepOut; i++) expectPaused(step());
        if (debug.canStepOut) {
          expectPaused(stepOut());
          expect(debug.canStepOut, example.name).toBe(false);
        }
      }
    }, 600_000);
  });

  describe.each(COMPILED_BOARD_IDS.filter((id) => BOARDS[id].language === 'arduino'))('on the %s', (boardId) => {
    const { pin, tiny } = onBoardOf(boardId);
    const ledBuiltin = tiny ? 'PB1' : pin('13');

    // Roadmap week 57.
    test('Arduino’s EEPROM library keeps what the sketch saved for its next run, and each write takes 3.4 ms', async () => {
      const led = BOARDS[boardId].pins.find((info) => info.name === ledBuiltin)!.code;
      const source = `#include <EEPROM.h>

struct Saved {
  int count;
  float level;
};

void setup() {
  Saved saved;
  EEPROM.get(20, saved);
  if (saved.count < 0) saved = {0, 0.5};
  saved.count++;
  saved.level *= 2;
  EEPROM.put(20, saved);
  int last = EEPROM.length() - 1;
  EEPROM.update(last, EEPROM.read(last) - 1);
  pinMode(${led}, OUTPUT);
  while (!eeprom_is_ready());
  digitalWrite(${led}, HIGH);
  for (int i = 0; i < 10; i++) EEPROM.write(i, saved.count);
  while (!eeprom_is_ready());
  digitalWrite(${led}, LOW);
}

void loop() {}
`;
      const hex = await compile(boardId, source);
      const eeprom = erasedEeprom(BOARDS[boardId].eepromBytes!);
      const writing = [1, 2, 3].map(() => {
        // Stop and Run: a new board, with the EEPROM of the last.
        const board = BOARDS[boardId].create(hex, undefined, eeprom);
        let [from, to] = [0, 0];
        board.watch(ledBuiltin, (level) => {
          if (level === 'high') from = board.timeSeconds;
          else if (level === 'low') to = board.timeSeconds;
        });
        board.run(0.2);
        return to - from;
      });
      const saved = new DataView(eeprom.buffer);
      expect([saved.getInt16(20, true), saved.getFloat32(22, true)]).toEqual([3, 4]);
      expect([...eeprom.subarray(0, 10)]).toEqual(Array(10).fill(3));
      expect(eeprom.at(-1)).toBe(0xfc);
      for (const seconds of writing) expect(seconds).toBeCloseTo(10 * 3.4e-3, 4);
    });

    test.runIf(STARTER.boards.includes(boardId))('the starter project: the knob dims the LED and the button plays 440 Hz', async () => {
      const circuit = await runExample(boardId, STARTER);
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

    // Roadmap week 35.
    test('debugging typed code: the watch shows globals as declared, and the locals where it paused', async () => {
      const { debug, untilPaused, step } = await debugCode(boardId, ADDING);
      debug.breakpoints = new Set([16]);
      const turns = [0, 1, 2].map(() => {
        debug.resume();
        untilPaused();
        return watched(debug);
      });
      expect(turns.map((turn) => [turn.function, turn.locals.i, turn.globals.count])).toEqual([
        ['loop', '0', '60'],
        ['loop', '1', '122'],
        ['loop', '2', '186'],
      ]);
      expect(turns[1].globals).toMatchObject({ half: '30', notes: '{60, 62, 64}', greeting: '"Hey"', done: 'false' });

      // Past the loop, i isn't in scope; while running, no locals show.
      debug.breakpoints = new Set();
      for (let i = 0; i < 10 && debug.current !== 19; i++) step();
      expect(watched(debug)).toMatchObject({ function: 'loop', locals: {}, globals: { count: '186', half: '93' } });
      debug.resume();
      debug.run(0.01);
      expect(watched(debug).function).toBeUndefined();
    });

    // Roadmap week 36.
    test('debugging typed code: Step over runs a call and a delay, and Step out returns from a call', async () => {
      const { board, debug, step, stepOver, stepOut, untilPaused } = await debugCode(boardId, SUMMING);
      const [adding, waiting] = [lineWith(SUMMING, 'total += addUp(4)'), lineWith(SUMMING, 'delay(1000)')];
      debug.breakpoints = new Set([adding]);
      debug.resume();
      expect(untilPaused()).toBe(adding);
      expect(debug.canStepOut).toBe(false);
      expect(stepOver()).toBe(waiting);
      expect(watched(debug).globals.total).toBe('16');
      const before = board.timeSeconds;
      expect(stepOver()).toBe(lineWith(SUMMING, 'total++'));
      expect(board.timeSeconds - before).toBeCloseTo(1, 2);

      // Into addUp(4) on the next turn, then out of it.
      debug.resume();
      expect(untilPaused()).toBe(adding);
      expect(step()).toBeGreaterThan(0);
      expect([debug.canStepOut, watched(debug).function, watched(debug).locals.times]).toEqual([true, 'addUp', '4']);
      expect(stepOut()).toBe(waiting);
      expect([debug.canStepOut, watched(debug).globals.total]).toEqual([false, '27']);
    });

    // Roadmap week 33.
    test('debugging typed code: Step goes a line at a time, and a breakpoint pauses before its line', async () => {
      const { board, debug, step, untilPaused } = await debugCode(boardId, BLINK);

      // setup()'s pinMode, its closing brace, then loop()'s first line.
      expect([step(), step(), step()]).toEqual([3, 4, 7]);
      expect(board.timeSeconds).toBeLessThan(0.01);

      // A breakpoint on digitalWrite(LED_BUILTIN, LOW) pauses after the LED has been on 500 ms, before it goes off.
      debug.breakpoints = new Set([9]);
      debug.resume();
      expect(untilPaused()).toBe(9);
      expect(board.timeSeconds).toBeCloseTo(0.5, 2);
      expect(board.isHigh(ledBuiltin)).toBe(true);
      expect(step()).toBe(10);
      expect(board.isHigh(ledBuiltin)).toBe(false);

      // Stepping over delay(500) runs it, then loop() starts again; Continue pauses at the breakpoint once more.
      for (let i = 0; i < 3 && debug.current !== 7; i++) step();
      expect(debug.current).toBe(7);
      expect(board.timeSeconds).toBeCloseTo(1, 2);
      debug.resume();
      expect(untilPaused()).toBe(9);
      expect(board.timeSeconds).toBeCloseTo(1.5, 2);
    });

    test('digital pins are numbered like the Arduino core', async () => {
      const board = BOARDS[boardId].create(await compile(boardId, PIN_SWEEP));
      const digital = board.pins.filter((pin) => pin.digital).map((pin) => pin.name);
      const rises: string[] = [];
      for (const pin of digital) board.watch(pin, (level) => level === 'high' && rises.push(pin));

      board.run(0.01);
      // The Leonardo's core numbers A6–A11 24–29, which are pins 4, 6, 8, 9, 10 and 12 again.
      const again = boardId === 'leonardo' ? ['4', '6', '8', '9', '10', '12'] : [];
      expect(rises).toEqual([...digital, ...again]);
    });

    // Roadmap week 38.
    test('tone() and the Servo library take the timers of the PWM pins the board says', async () => {
      const model = BOARDS[boardId];
      const pwm = model.pins.filter((p) => p.pwm);
      // The tone or the servo goes on a digital pin without PWM, past the serial port's.
      const other = model.pins.find((p) => p.digital && !p.pwm && !['0', '1'].includes(p.code))!;
      /** The PWM pins that don't dim an LED half way once `start` has run. */
      const notDimming = async (start: string, before = '') => {
        const source = `${before}
void setup() {
  ${start}
${pwm.map((p) => `  analogWrite(${p.code}, 128);`).join('\n')}
}

void loop() {}
`;
        const parts = pwm.map((p): PartConfig => ({ id: p.name, kind: 'led', name: `led${p.name}`, pins: { pin: p.name } }));
        const circuit = new Circuit(model.create(await compile(boardId, source)), parts);
        // ATTinyCore's servo.attach() waits a second first.
        if (tiny) circuit.board.run(1);
        const outputs = settle(circuit);
        return pwm.filter((p) => Math.abs((outputs.get(p.name) as number) - 0.5) > 0.05).map((p) => p.name);
      };
      const { tone, servo } = model.timers!;
      expect(await notDimming(`tone(${other.code}, 440);`), 'while a tone plays').toEqual(tone.pins);
      if (servo) {
        expect(await notDimming(`servo.attach(${other.code});`, '#include <Servo.h>\nServo servo;'), 'with a servo').toEqual(servo.pins);
      }
    });

    // Roadmap week 51. The ATtiny85's SPI is its USI, with DO as MOSI.
    test.runIf(BOARDS[boardId].spi)('the LED matrix lights from SPI.transfer on the SPI pins', async () => {
      const { mosi, sck } = BOARDS[boardId].spi!;
      // CS on the first other pin past 0 and 1, which are the serial port's, or on the ATtiny85, DI's.
      const taken = [mosi, sck, '0', '1'];
      const cs = BOARDS[boardId].pins.find((p) => p.digital && !taken.includes(p.name) && !taken.includes(p.code))!;
      const parts: PartConfig[] = [
        { id: 'matrix', kind: 'ledMatrix', name: 'matrix', pins: { din: mosi, clk: sck, cs: cs.name } },
      ];
      const circuit = new Circuit(BOARDS[boardId].create(await compile(boardId, SPI_MATRIX(cs.code))), parts);
      circuit.board.run(0.1);
      expect(matrixRows(circuit, 'matrix')).toEqual([
        '#......#',
        '........',
        '........',
        '..####..',
        '........',
        '........',
        '........',
        '########',
      ]);
      expect((circuit.readOutputs().get('matrix') as number[])[0]).toBe(31 / 32);
    });

    test.skipIf(tiny)('analog pins are numbered like the Arduino core', async () => {
      const { result } = await post({ board: boardId, source: ANALOG_READINGS, symbols: true });
      if (!result.ok) throw new Error(result.output);
      const board = BOARDS[boardId].create(result.hex);
      const analog = board.pins.filter((pin) => pin.analog);
      const { address } = result.symbols!.readings;

      for (const input of analog) {
        for (const pin of analog) board.setVoltage(pin.name, pin === input ? 5 : 0);
        board.run(0.01);
        // readings[n] is what analogRead(An) read.
        const bytes = board.readMemory(address, 2 * analog.length);
        const high = analog.map(({ analogCode }) => {
          const n = Number(analogCode!.slice(1));
          return (bytes[2 * n] | (bytes[2 * n + 1] << 8)) > 512;
        });
        expect(high, `with 5 V on ${input.name}`).toEqual(analog.map((pin) => pin === input));
      }
    });

    test.runIf(DISTANCE_METER.boards.includes(boardId))('the distance meter shows the distance on the LCD and turns the servo', async () => {
      const { parts, code } = exampleOn(DISTANCE_METER, BOARDS[boardId]);
      const board = BOARDS[boardId].create(await compile(boardId, code));
      const circuit = new Circuit(board, parts);
      const lcdRows = () => {
        const text = String.fromCharCode(...(circuit.readOutputs().get('lcd') as LcdScreen).characters);
        return [text.slice(0, 16), text.slice(16)];
      };

      // LiquidCrystal_I2C's init() waits a full second before it sets up the LCD.
      board.run(1.2);

      // The servo angle comes from map(cm, 0, 200, 180, 0) in the sketch.
      for (const [cm, angle] of [[120, 72], [30, 153]]) {
        circuit.setInput('sensor', cm);
        board.run(0.5);
        const [top, bottom] = lcdRows();
        expect(top.trim()).toBe('Distance:');
        const shown = Number(/^(\d+) cm/.exec(bottom)?.[1]);
        expect(Math.abs(shown - cm), `LCD shows "${bottom}" for ${cm} cm`).toBeLessThanOrEqual(2);
        const servoAngle = circuit.readOutputs().get('servo') as number;
        expect(Math.abs(servoAngle - angle), `servo at ${servoAngle}° for ${cm} cm`).toBeLessThanOrEqual(2);
      }

      // Adding a part while running leaves the LCD connected, so it keeps its text.
      circuit.connect([...parts, { id: 'extra', kind: 'led', name: 'extra', pins: { pin: pin('13') } }]);
      expect(lcdRows()[0].trim()).toBe('Distance:');

      // At another address the LCD stops getting updates but keeps its text; back at 0x27 it updates again.
      const atAddress = (variant: string) =>
        parts.map((part) => (part.kind === 'lcd' ? { ...part, variant } : part));
      const frozen = lcdRows()[1];
      circuit.connect(atAddress('0x3F'));
      circuit.setInput('sensor', 60);
      board.run(0.5);
      expect(lcdRows()[1]).toBe(frozen);
      circuit.connect(atAddress('0x27'));
      board.run(0.5);
      expect(lcdRows()[1]).toMatch(/^(58|59|60) cm/);
    });

    test.runIf(COUNTER.boards.includes(boardId))('the counter shows 0, 1, 2 on the seven-segment display', async () => {
      const circuit = await runExample(boardId, COUNTER);
      const { board } = circuit;
      const patterns = [0b0111111, 0b0000110, 0b1011011];

      for (const [digit, pattern] of patterns.entries()) {
        board.run(digit + 0.4 - board.timeSeconds);
        circuit.readOutputs();
        board.run(0.2);
        const lit = (circuit.readOutputs().get('display') as number[]).map((share) => share > 0.5);
        const expected = [...Array(7).keys()].map((segment) => ((pattern >> segment) & 1) === 1);
        expect(lit, `segments A–G and DP for ${digit}`).toEqual([...expected, false]);
      }
    });

    // Roadmap week 41.
    test.runIf(TYPING.boards.includes(boardId))('typing readings: each press types the knob’s reading, then Enter', async () => {
      const circuit = await runExample(boardId, TYPING);
      const { board } = circuit;
      board.run(0.3);
      for (const knob of [512, 1023, 0]) {
        circuit.setInput('knob', knob);
        circuit.setInput('button', 1);
        board.run(0.1);
        circuit.setInput('button', 0);
        board.run(0.1);
      }
      expect(board.keyboard?.text).toBe('512\n1023\n0\n');
    });

    test.runIf(tiny)('a knob, LED, button and buzzer flowchart fits in five pins', async () => {
      const parts: PartConfig[] = [
        { id: 'led', kind: 'led', name: 'lamp', pins: { pin: 'PB0' } },
        { id: 'button', kind: 'button', name: 'button1', pins: { pin: 'PB2' } },
        { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'PB3' }, value: 0 },
        { id: 'buzzer', kind: 'buzzer', name: 'beeper', pins: { pin: 'PB4' } },
      ];
      const chart: Flowchart = { ...ALL_PART_BLOCKS.chart, loop: ALL_PART_BLOCKS.chart.loop.filter((block) => block.id !== 'show') };
      const circuit = new Circuit(BOARDS[boardId].create(await compileFlowchart(boardId, chart, parts)), parts);
      const settle = () => {
        circuit.board.run(0.05);
        circuit.readOutputs();
        circuit.board.run(0.05);
        return circuit.readOutputs();
      };

      circuit.setInput('knob', 512);
      expect(settle().get('led')).toBeCloseTo(0.5, 1);
      circuit.setInput('button', 1);
      expect(settle().get('buzzer')).toBeCloseTo(440, -1);
      circuit.setInput('button', 0);
      expect(settle().get('buzzer')).toBe(0);
    });

    test('attachInterrupt on pin 2 sees button presses', async () => {
      const board = BOARDS[boardId].create(await compile(boardId, BUTTON_INTERRUPT));
      board.run(0.01);
      expect(board.isHigh(ledBuiltin)).toBe(false);

      for (const expected of [true, false, true]) {
        board.drive(pin('2'), false);
        board.run(0.01);
        board.drive(pin('2'), null);
        board.run(0.01);
        expect(board.isHigh(ledBuiltin)).toBe(expected);
      }
    });
  });
});

// The same flowcharts on every board: the PICs, and the Pico, whose MicroPython runs the code made from them as it is,
// so it needs no compile server. Roadmap week 45: the Pico.
describe.skipIf(!serverUp).each(COMPILED_BOARD_IDS)('flowcharts on the %s', flowchartTests);
describe.each(['pico'] as const)('flowcharts on the %s', flowchartTests);

function flowchartTests(boardId: BoardId) {
  const { pin, onBoard, chartOnBoard, wiredToPins, tiny, bare } = onBoardOf(boardId);
  const print = (id: string, text: string, newLine: boolean): Block => ({ id, type: 'print', text, newLine });

  test.runIf(BOARDS[boardId].serial)('Print blocks show in the serial monitor', async () => {
    const chart: Flowchart = {
      variables: [{ name: 'count', type: 'whole', initial: '0' }],
      setup: [{ id: 'hello', type: 'print', text: '"Counting"', newLine: true }],
      loop: [
        { id: 'label', type: 'print', text: '"count "', newLine: false },
        { id: 'count', type: 'print', text: 'count', newLine: false },
        { id: 'between', type: 'print', text: '", half "', newLine: false },
        { id: 'half', type: 'print', text: 'count / 2.0', newLine: true },
        { id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' },
        { id: 'wait', type: 'delay', milliseconds: '100' },
      ],
    };
    const board = BOARDS[boardId].create(await compileFlowchart(boardId, chart, []));
    const text = serialText(board);
    board.run(0.5);
    expect(text().split('\r\n').slice(0, 4)).toEqual(['Counting', 'count 0, half 0.00', 'count 1, half 0.50', 'count 2, half 1.00']);
  });

  // Roadmap week 76: whole numbers divide and give remainders toward 0, as C's / and % do, and a Repeat works its count
  // out once, as it starts, on every board.
  test.runIf(BOARDS[boardId].serial)('-7 / 2, -7 % 2, and a Repeat that changes its own count work out the same', async () => {
    const chart: Flowchart = {
      variables: [
        { name: 'number', type: 'whole', initial: '-7' },
        { name: 'times', type: 'whole', initial: '3' },
        { name: 'turns', type: 'whole', initial: '0' },
      ],
      setup: [
        print('half', 'number / 2', true),
        print('left', 'number % 2', true),
        print('both', 'number / -2', true),
        print('positive', '-number % -2', true),
        {
          id: 'count',
          type: 'repeat',
          times: 'times',
          body: [
            { id: 'fewer', type: 'setVariable', variable: 'times', value: 'times - 1' },
            { id: 'turn', type: 'setVariable', variable: 'turns', value: 'turns + 1' },
          ],
        },
        print('turns', 'turns', true),
      ],
      loop: [],
    };
    const board = BOARDS[boardId].create(await compileFlowchart(boardId, chart, []));
    const text = serialText(board);
    board.run(0.3);
    expect(text().split('\r\n')).toEqual(['-3', '-1', '3', '1', '3', '']);
  });

  // Decision 70: a number less a reading is below 0 where the reading is bigger, and right where it goes on as a long,
  // printed, compared and waited on, as on the Uno: on the PICs, Enki's analog_read gives an int, and SDCC's PIC14
  // port is patched (server/sdcc). The PIC16F877A printed 56 and 211 here, and the PIC18F4550 65336 for 100 - 300.
  test.runIf(BOARDS[boardId].serial && !bare)('a number less a knob’s position works out as on the Uno', async () => {
    const parts = onBoard([
      { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'A0' }, value: 300 },
      // The ATtiny85 has no pin 13, and its first free pin, PB0, is Serial's TX.
      { id: 'led', kind: 'led', name: 'lamp', pins: { pin: tiny ? '3' : '13' } },
    ]);
    const lamp = (id: string, action: 'on' | 'off'): Block => ({ id, type: 'partAction', partId: 'led', action, settings: {} });
    const chart: Flowchart = {
      variables: [{ name: 'limit', type: 'whole', initial: '700' }],
      setup: [
        print('less', '100 - knob1.position', true),
        print('more', '1023 - knob1.position', true),
        { id: 'below', type: 'if', condition: '100 - knob1.position < 0', then: [print('negative', '"below 0"', true)], else: [] },
        { id: 'over', type: 'if', condition: '1023 - knob1.position > limit', then: [print('over', '"over the limit"', true)], else: [] },
      ],
      loop: [
        lamp('on', 'on'),
        { id: 'lit', type: 'delay', milliseconds: '1023 - knob1.position' },
        lamp('off', 'off'),
        { id: 'dark', type: 'delay', milliseconds: '1023 - knob1.position' },
      ],
    };
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, chart, parts), parts);
    const text = serialText(circuit.board);
    const toggles = pinToggleTimes(circuit.board, parts[1].pins.pin, 2.3);
    expect(text().split('\r\n')).toEqual(['-200', '723', 'below 0', 'over the limit', '']);
    expect(toggles.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < toggles.length; i++) expect(toggles[i] - toggles[i - 1]).toBeCloseTo(0.723, 2);
  }, 30_000);

  // Roadmap week 26. Lines come while the flowchart waits, as they would on a real board.
  test.runIf(BOARDS[boardId].serial)('a flowchart turns an LED on when you type “on”, whatever the line ending', async () => {
    // The ATtiny85 has no pin 13, and its first free pin, PB0, is Serial's TX.
    const parts = onBoard([{ id: 'led', kind: 'led', name: 'lamp', pins: { pin: tiny ? '3' : '13' } }]);
    const chart: Flowchart = {
      variables: [],
      setup: [],
      loop: [
        { id: 'on', type: 'if', condition: 'typed == "on"', then: [{ id: 'lit', type: 'partAction', partId: 'led', action: 'on', settings: {} }], else: [] },
        { id: 'off', type: 'if', condition: 'typed == "off"', then: [{ id: 'dark', type: 'partAction', partId: 'led', action: 'off', settings: {} }], else: [] },
        { id: 'any', type: 'if', condition: 'typed != ""', then: [print('label', '"You typed: "', false), print('line', 'typed', true)], else: [] },
        { id: 'wait', type: 'delay', milliseconds: '300' },
      ],
    };
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, chart, parts), parts);
    const text = serialText(circuit.board);
    const lit = () => circuit.board.isHigh(parts[0].pins.pin);
    circuit.board.run(0.1);
    // A line without an ending ends 100 ms after its last character, which the flowchart sees on a pass after that: up
    // to two 300 ms Waits and the passes' own time, more than 0.6 s on the ATtiny85 at 8 MHz.
    for (const ending of ['\n', '\r', '\r\n', '']) {
      circuit.board.sendSerial(`on${ending}`);
      circuit.board.run(0.7);
      expect(lit(), `after on${JSON.stringify(ending)}`).toBe(true);
      circuit.board.sendSerial(`off${ending}`);
      circuit.board.run(0.7);
      expect(lit(), `after off${JSON.stringify(ending)}`).toBe(false);
    }
    // A line keeps its first 16 characters.
    circuit.board.sendSerial('this line is far too long\n');
    circuit.board.run(0.7);
    expect(text()).toBe(`${'You typed: on\r\nYou typed: off\r\n'.repeat(4)}You typed: this line is far\r\n`);
    // About 4.5 s on an AVR board, for 6.4 s of chip time.
  }, 15_000);

  test.runIf(BOARDS[boardId].serial)('a While loop reads typed each time round, so it can wait for a line', async () => {
    const chart: Flowchart = {
      variables: [],
      setup: [{ id: 'wait', type: 'while', condition: 'typed != "go"', body: [] }, print('go', '"Going"', true)],
      loop: [],
    };
    const board = BOARDS[boardId].create(await compileFlowchart(boardId, chart, []));
    const text = serialText(board);
    board.run(0.3);
    board.sendSerial('stop\n');
    board.run(0.3);
    expect(text()).toBe('');
    board.sendSerial('go\n');
    board.run(0.3);
    expect(text()).toBe('Going\r\n');
  });

  // Roadmap week 72: what's typed waits until the program reads it, on a PIC as on an Arduino.
  test.runIf(BOARDS[boardId].serial)('two lines typed one right after the other while the program waits are both read', async () => {
    const chart: Flowchart = {
      variables: [],
      setup: [],
      loop: [
        { id: 'any', type: 'if', condition: 'typed != ""', then: [print('line', 'typed', true)], else: [] },
        { id: 'wait', type: 'delay', milliseconds: '500' },
      ],
    };
    const board = BOARDS[boardId].create(await compileFlowchart(boardId, chart, []));
    const text = serialText(board);
    board.run(0.2);
    board.sendSerial('red\n');
    board.sendSerial('green light\n');
    board.run(1.5);
    expect(text()).toBe('red\r\ngreen light\r\n');
  }, 20_000);

  // Roadmap weeks 70–71: a number variable set to typed gets the number the line starts with, as Arduino's toInt() and
  // toFloat() read it, on every board. Reading both kinds and multiplying both doesn't fit the PIC16F877A's RAM, so the
  // two are apart, as a flowchart there would be.
  describe.runIf(BOARDS[boardId].serial)('a number typed in the serial monitor', () => {
    /** A flowchart that sets `variable` to each line typed and prints it doubled, and what it prints for each line. */
    async function doubled(type: 'whole' | 'decimal', lines: Record<string, string>) {
      const chart: Flowchart = {
        variables: [{ name: 'number', type, initial: '0' }],
        setup: [],
        loop: [
          {
            id: 'any',
            type: 'if',
            condition: 'typed != ""',
            then: [{ id: 'set', type: 'setVariable', variable: 'number', value: 'typed' }, print('twice', 'number * 2', true)],
            else: [],
          },
        ],
      };
      const board = BOARDS[boardId].create(await compileFlowchart(boardId, chart, []));
      const text = serialText(board);
      board.run(0.1);
      for (const line of Object.keys(lines)) {
        board.sendSerial(`${line}\n`);
        board.run(0.3);
      }
      expect(text().split('\r\n')).toEqual([...Object.values(lines), '']);
    }

    // About 10 s on the Pico, whose MicroPython runs slower than real time while it waits for lines.
    test('a whole number variable gets the whole number the line starts with, and 0 if none', async () => {
      await doubled('whole', { '21': '42', ' -7 apples': '-14', abc: '0', '2.5': '4', '-.25': '0', '+1': '2' });
    }, 30_000);

    test('a decimal variable gets the decimal the line starts with, and 0 if none', async () => {
      await doubled('decimal', { '21': '42.00', ' -7 apples': '-14.00', abc: '0.00', '2.5': '5.00', '-.25': '-0.50', '+1.125': '2.25' });
    }, 30_000);
  });

  test('the traffic light flowchart: green for 3 s, yellow for 1 s, red for 3 s, then again', async () => {
    const { board } = await runExample(boardId, TRAFFIC_LIGHT);
    const lights = ['2', '3', '4'].map(pin);
    const litAt = (seconds: number) => {
      board.run(seconds - board.timeSeconds);
      return lights.filter((light) => board.isHigh(light));
    };
    expect(litAt(1.5)).toEqual([lights[0]]);
    expect(litAt(3.5)).toEqual([lights[1]]);
    expect(litAt(5.5)).toEqual([lights[2]]);
    expect(litAt(8.5)).toEqual([lights[0]]);
  }, 30_000);

  test('the light switch: each press turns the lamp on or off', async () => {
    const circuit = await runExample(boardId, LIGHT_SWITCH);
    const lamp = () => settle(circuit).get('lamp');
    expect(lamp()).toBe(0);
    for (const [state, expected] of [[1, 1], [0, 1], [1, 0], [0, 0], [1, 1]] as const) {
      circuit.setInput('button', state);
      expect(lamp(), `button ${state ? 'down' : 'up'}`).toBeCloseTo(expected, 1);
    }
  });

  test.runIf(DOORBELL.boards.includes(boardId))('the doorbell rings two notes and lights the lamp when the button is pressed', async () => {
    const circuit = await runExample(boardId, DOORBELL);
    const near = (hz: number) => (measured: unknown) => Math.abs((measured as number) - hz) <= hz * 0.02;
    expect(settle(circuit).get('bell')).toBe(0);
    // Pressed for a moment: the whole ring plays, 880 Hz for 300 ms, then 660 Hz for 500 ms.
    circuit.setInput('button', 1);
    let outputs = settle(circuit, 0.2);
    expect(outputs.get('bell'), `${outputs.get('bell')} Hz`).toSatisfy(near(880));
    expect(outputs.get('lamp')).toBeCloseTo(1, 1);
    circuit.setInput('button', 0);
    circuit.board.run(0.2);
    outputs = settle(circuit, 0.2);
    expect(outputs.get('bell'), `${outputs.get('bell')} Hz`).toSatisfy(near(660));
    expect(outputs.get('lamp')).toBeCloseTo(1, 1);
    circuit.board.run(0.3);
    outputs = settle(circuit);
    expect([outputs.get('bell'), outputs.get('lamp')]).toEqual([0, 0]);
  }, 30_000);

  test.runIf(DIMMER.boards.includes(boardId))('the dimmer: the knob sets the lamp’s brightness', async () => {
    const circuit = await runExample(boardId, DIMMER);
    for (const [knob, brightness] of [[0, 0], [512, 0.5], [1023, 1]]) {
      circuit.setInput('knob', knob);
      expect(settle(circuit).get('lamp'), `brightness with the knob at ${knob}`).toBeCloseTo(brightness, 1);
    }
  });

  // Roadmap week 77: the light sensor's level from AO, and whether it's dark from DO, which goes HIGH below about 100 lux.
  test.runIf(NIGHT_LIGHT.boards.includes(boardId))('the night light: the lamp is on while it’s dark, and the light level is printed', async () => {
    const circuit = await runExample(boardId, NIGHT_LIGHT);
    const lamp = exampleOn(NIGHT_LIGHT, BOARDS[boardId]).parts.find((part) => part.id === 'lamp')!.pins.pin;
    const text = serialText(circuit.board);
    // 1023 less what a 10-bit A/D converter reads at AO, which every board's gives alike at these.
    for (const [lux, level, dark] of [[500, 773, false], [50, 390, true], [2000, 912, false], [2, 62, true]] as const) {
      circuit.setInput('light', lux);
      circuit.board.run(0.8);
      expect(text().split('\r\n').at(-2), `at ${lux} lux`).toBe(`Light level: ${level}`);
      expect(circuit.board.isHigh(lamp), `the lamp at ${lux} lux`).toBe(dark);
    }
  });

  test.runIf(DICE.boards.includes(boardId))('the dice rolls while the button is held and stops on 1 to 6', async () => {
    const circuit = await runExample(boardId, DICE);
    const face = () => digitShown(settle(circuit, 0.04).get('die') as number[]);
    expect(face()).toBe(1);
    circuit.setInput('roll', 1);
    const rolled = new Set(Array.from({ length: 12 }, () => face()));
    expect(rolled.size, `faces while rolling: ${[...rolled]}`).toBeGreaterThan(1);
    circuit.setInput('roll', 0);
    circuit.board.run(0.05);
    const stopped = face();
    expect([1, 2, 3, 4, 5, 6]).toContain(stopped);
    circuit.board.run(0.5);
    expect(face()).toBe(stopped);
  });

  test.runIf(BUTTON_COUNTER.boards.includes(boardId))('the button counter prints each press', async () => {
    const circuit = await runExample(boardId, BUTTON_COUNTER);
    const text = serialText(circuit.board);
    circuit.board.run(0.1);
    for (let press = 0; press < 3; press++) {
      circuit.setInput('button', 1);
      circuit.board.run(0.1);
      circuit.setInput('button', 0);
      circuit.board.run(0.1);
    }
    expect(text()).toBe('Press the button.\r\nPresses: 1\r\nPresses: 2\r\nPresses: 3\r\n');
  });

  test.runIf(DISTANCE_FLOWCHART.boards.includes(boardId))('the distance meter flowchart shows the distance and turns the servo', async () => {
    const circuit = await runExample(boardId, DISTANCE_FLOWCHART);
    const { board } = circuit;
    // LiquidCrystal_I2C's init() waits a second; on the ATtiny85, ATTinyCore's servo.attach() waits one first.
    board.run(tiny ? 2.2 : 1.2);
    // ATTinyCore's Servo library makes pulses about 26 µs short: 2.5°.
    const servoMargin = tiny ? 3 : 2;

    for (const [cm, angle] of [[120, 72], [30, 153]]) {
      circuit.setInput('sensor', cm);
      board.run(0.5);
      const [top, bottom] = lcdText(circuit, 'lcd');
      expect(top.trim()).toBe('Distance:');
      const shown = Number(/^(\d+) cm/.exec(bottom)?.[1]);
      expect(Math.abs(shown - cm), `LCD shows "${bottom}" for ${cm} cm`).toBeLessThanOrEqual(2);
      const servoAngle = circuit.readOutputs().get('servo') as number;
      expect(Math.abs(servoAngle - angle), `servo at ${servoAngle}° for ${cm} cm`).toBeLessThanOrEqual(servoMargin);
    }
  });

  // Roadmap week 25. The LCD wired to the first free pins, which the ATtiny85 hasn't enough of.
  const distanceOnPins = DISTANCE_FLOWCHART.boards.includes(boardId) && !tiny;
  test.runIf(distanceOnPins)('the distance meter flowchart shows on an LCD wired to pins', async () => {
    const { flowchart, parts: onI2c } = exampleOn(DISTANCE_FLOWCHART, BOARDS[boardId]);
    const parts = wiredToPins(onI2c, 'lcd');
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, flowchart, parts), parts);
    circuit.board.run(1.2);

    // On a PIC, a reading can be a few cm off when the servo's interrupt comes as the echo starts or ends, so this
    // takes the middle one of 5 readings, 150 ms apart (each pass of the loop waits 100 ms).
    for (const cm of [120, 30]) {
      circuit.setInput('sensor', cm);
      circuit.board.run(0.5);
      const readings = Array.from({ length: 5 }, () => {
        circuit.board.run(0.15);
        const [top, bottom] = lcdText(circuit, 'lcd');
        expect(top.trim()).toBe('Distance:');
        return Number(/^(\d+) cm/.exec(bottom)?.[1]);
      });
      const middle = [...readings].sort((a, b) => a - b)[2];
      expect(Math.abs(middle - cm), `LCD shows ${readings.join(', ')} cm for ${cm} cm`).toBeLessThanOrEqual(2);
      // The servo turns to the last reading: map(cm, 0, 200, 180, 0).
      const servoAngle = circuit.readOutputs().get('servo') as number;
      const last = 180 - 0.9 * readings[4];
      expect(Math.abs(servoAngle - last), `servo at ${servoAngle}° for ${readings[4]} cm`).toBeLessThanOrEqual(2);
    }
  });

  // Roadmap week 51. On three pins, so it fits the ATtiny85; Enki's matrix functions don't fit the PIC16F84A.
  test.skipIf(bare)('the LED matrix’s blocks light its dots', async () => {
    const parts = onBoard(MATRIX_BLOCKS.parts);
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, MATRIX_BLOCKS.chart, parts), parts);
    circuit.board.run(0.5);
    expect(matrixRows(circuit, 'matrix')).toEqual([
      '#......#',
      '........',
      '........',
      '....#...',
      '........',
      '........',
      '........',
      '.#......',
    ]);
  });

  // Roadmap week 75: four modules in a row, their columns counted along them from the left.
  test.skipIf(bare)('the LED matrix’s blocks light the dots of four modules in a row', async () => {
    const parts = onBoard([{ ...MATRIX_BLOCKS.parts[0], variant: '4' }]);
    const chart: Flowchart = {
      variables: [{ name: 'column', type: 'whole', initial: '0' }],
      setup: [
        {
          id: 'along',
          type: 'repeat',
          times: '32',
          body: [matrixBlock('dot', 'dot', { row: '0', column: 'column' }), { id: 'next', type: 'setVariable', variable: 'column', value: 'column + 1' }],
        },
        matrixBlock('off', 'undot', { row: '0', column: '9' }),
        matrixBlock('edges', 'row', { row: '7', dots: '129', module: '3' }),
        matrixBlock('first', 'row', { row: '7', dots: '24', module: '' }),
      ],
      loop: [],
    };
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, chart, parts), parts);
    // Bit by bit along four modules, 32 dots take a while on the Pico's MicroPython and on a PIC at 4 MHz.
    circuit.board.run(boardId === 'pico' ? 3 : BOARDS[boardId].language === 'c' ? 2 : 0.5);
    const rows = [0, 1, 2, 3].map((module) => matrixRows(circuit, 'matrix', module));
    const empty = Array<string>(6).fill('........');
    expect(rows).toEqual([
      ['########', ...empty, '...##...'],
      ['#.######', ...empty, '........'],
      ['########', ...empty, '........'],
      ['########', ...empty, '#......#'],
    ]);
  }, 30_000);

  test.skipIf(tiny || bare)('an LCD wired to pins counts', async () => {
    const parts = wiredToPins([{ id: 'lcd', kind: 'lcd', name: 'screen', pins: {} }], 'lcd');
    const chart: Flowchart = {
      variables: [{ name: 'count', type: 'whole', initial: '0' }],
      setup: [{ id: 'title', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: '"Count"', column: '0', row: '0' } }],
      loop: [
        { id: 'show', type: 'partAction', partId: 'lcd', action: 'print', settings: { text: 'count', column: '0', row: '1' } },
        { id: 'add', type: 'setVariable', variable: 'count', value: 'count + 1' },
        { id: 'wait', type: 'delay', milliseconds: '100' },
      ],
    };
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, chart, parts), parts);
    circuit.board.run(0.45);
    const [top, bottom] = lcdText(circuit, 'lcd');
    expect(top.trim()).toBe('Count');
    // LiquidCrystal's begin() takes 50 ms or so, and each pass prints, then waits 100 ms.
    expect(['3', '4']).toContain(bottom.trim());
  });

  // Roadmap week 24: a button to 5 V brings its own pull-down resistor, so it works on pins without a pull-up.
  test('a button wired to 5 V lights an LED while it’s pressed', async () => {
    const parts = onBoard([
      { id: 'button', kind: 'button', name: 'button1', pins: { pin: '12' }, variant: '5v' },
      { id: 'led', kind: 'led', name: 'lamp', pins: { pin: '13' } },
    ]);
    const chart: Flowchart = {
      variables: [],
      setup: [],
      loop: [
        {
          id: 'check',
          type: 'if',
          condition: 'button1.pressed',
          then: [{ id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} }],
          else: [{ id: 'off', type: 'partAction', partId: 'led', action: 'off', settings: {} }],
        },
      ],
    };
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, chart, parts), parts);
    /** Whether the LED is lit every 50 ms for half a second, past several changes of a floating pin. */
    const lit = () =>
      Array.from({ length: 10 }, () => {
        circuit.board.run(0.05);
        return circuit.board.isHigh(parts[1].pins.pin);
      });

    for (const pressed of [false, true, false, true]) {
      circuit.setInput('button', Number(pressed));
      expect(lit(), `pressed: ${pressed}, on ${parts[0].pins.pin}`).toEqual(Array(10).fill(pressed));
    }
  }, 30_000);

  test.skipIf(bare)('digitalRead on a knob’s pin reads HIGH turned up, and LOW turned down', async () => {
    const parts = onBoard([
      { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'A0' }, value: 0 },
      { id: 'led', kind: 'led', name: 'lamp', pins: { pin: '13' } },
    ]);
    const knobPin = parts[0].pins.pin;
    const chart: Flowchart = {
      variables: [],
      setup: [],
      loop: [
        {
          id: 'check',
          type: 'if',
          condition: `digitalRead(${knobPin}) == HIGH`,
          then: [{ id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} }],
          else: [{ id: 'off', type: 'partAction', partId: 'led', action: 'off', settings: {} }],
        },
      ],
    };
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, chart, parts), parts);

    // About 3.4 V and 0.7 V, past every chip's levels (decision 62): in between, an input keeps what it read last.
    for (const [position, high] of [[0, false], [700, true], [150, false], [1023, true]] as const) {
      circuit.setInput('knob', position);
      circuit.board.run(0.1);
      expect(circuit.board.isHigh(parts[1].pins.pin), `knob at ${position} on ${knobPin}`).toBe(high);
    }
  });

  test.skipIf(tiny || bare)('every kind of part block and reading works', async () => {
    // On the Leonardo, tone() takes timer 3, which dims pin 5, so the lamp goes on pin 13 (timer 4).
    const parts = onBoard(ALL_PART_BLOCKS.parts).map((part) =>
      boardId === 'leonardo' && part.id === 'led' ? { ...part, pins: { pin: '13' } } : part,
    );
    const circuit = circuitOn(boardId, await compileFlowchart(boardId, ALL_PART_BLOCKS.chart, parts), parts);
    const settle = () => {
      circuit.board.run(0.05);
      circuit.readOutputs();
      circuit.board.run(0.05);
      return circuit.readOutputs();
    };

    circuit.setInput('knob', 512);
    let outputs = settle();
    expect(outputs.get('led')).toBeCloseTo(0.5, 1);
    // 512 / 103 is 4: segments B, C, F and G.
    const lit = (outputs.get('display') as number[]).map((share) => share > 0.5);
    expect(lit).toEqual([false, true, true, false, false, true, true, false]);
    expect(outputs.get('buzzer')).toBe(0);
    // At 50 lux it's dark, and the light level, 390, over 103 is 3.
    circuit.setInput('light', 50);
    expect(digitShown(settle().get('display') as number[])).toBe(3);

    circuit.setInput('button', 1);
    outputs = settle();
    expect(outputs.get('buzzer')).toBeCloseTo(440, 0);
    circuit.setInput('button', 0);
    expect(settle().get('buzzer')).toBe(0);
  });

  test('debugging: a breakpoint pauses before its block, and Step runs one block at a time', async () => {
    const flowchart = chartOnBoard(TRAFFIC_LIGHT.flowchart!);
    const { circuit, debug } = await debugFlowchart(boardId, flowchart, onBoard(TRAFFIC_LIGHT.parts));
    const lights = ['2', '3', '4'].map(pin);
    // Green on, wait, green off, yellow on, wait, yellow off, …
    const [greenOn, , , yellowOn, waitYellow, yellowOff] = flowchart.loop.map((block) => block.id);
    // Timed from the first block, as the Pico's MicroPython takes a moment to start.
    debug.breakpoints = new Set([greenOn]);
    for (let i = 0; i < 100 && debug.mode !== 'paused'; i++) debug.run(0.05);
    const started = circuit.board.timeSeconds;
    debug.breakpoints = new Set([yellowOn]);
    debug.resume();

    // Runs green for 3 s, then pauses before turning yellow on: green is already off.
    for (let i = 0; i < 100 && debug.mode !== 'paused'; i++) debug.run(0.05);
    expect(debug.mode).toBe('paused');
    expect(debug.current).toBe(yellowOn);
    expect(circuit.board.timeSeconds - started).toBeCloseTo(3, 1);
    expect(lights.filter((light) => circuit.board.isHigh(light))).toEqual([]);

    // While paused, no chip time passes.
    const pausedAt = circuit.board.timeSeconds;
    debug.run(0.5);
    expect(circuit.board.timeSeconds).toBe(pausedAt);

    // Each step runs one block: yellow on, then the 1 s wait, which a step doesn't wait out, then yellow off.
    const stepToNextBlock = () => {
      debug.step();
      for (let i = 0; i < 100 && debug.mode !== 'paused'; i++) debug.run(0.05);
      return debug.current;
    };
    expect(stepToNextBlock()).toBe(waitYellow);
    expect(circuit.board.isHigh(lights[1])).toBe(true);
    expect(stepToNextBlock()).toBe(yellowOff);
    expect(circuit.board.timeSeconds - pausedAt).toBeLessThan(0.02);

    // Continue runs to the breakpoint again, waiting out red's 3 s and green's 3 s.
    debug.resume();
    for (let i = 0; i < 200 && debug.mode !== 'paused'; i++) debug.run(0.05);
    expect(debug.current).toBe(yellowOn);
    expect(circuit.board.timeSeconds - pausedAt).toBeCloseTo(6, 1);
  }, 30_000);

  // Roadmap week 27. The PIC16F84A has no A/D for a knob.
  test.skipIf(bare)('debugging: Step over a 3 s Wait takes no time, and the knob’s position shows in the watch', async () => {
    const parts = onBoard([
      { id: 'knob', kind: 'potentiometer', name: 'knob1', pins: { pin: 'A0' }, value: 100 },
      { id: 'led', kind: 'led', name: 'lamp', pins: { pin: '13' } },
    ]);
    const chart: Flowchart = {
      variables: [],
      setup: [],
      loop: [
        {
          id: 'check',
          type: 'if',
          condition: 'knob1.position > 500',
          then: [{ id: 'on', type: 'partAction', partId: 'led', action: 'on', settings: {} }],
          else: [{ id: 'off', type: 'partAction', partId: 'led', action: 'off', settings: {} }],
        },
        { id: 'wait', type: 'delay', milliseconds: '3000' },
      ],
    };
    const { circuit, debug } = await debugFlowchart(boardId, chart, parts);
    const runUntilPaused = () => {
      for (let i = 0; i < 200 && debug.mode !== 'paused'; i++) debug.run(0.05);
      return debug.current;
    };
    const watch = () => readingsNow(chart, parts, Object.fromEntries(circuit.inputs));
    debug.breakpoints = new Set(['wait']);
    expect(runUntilPaused()).toBe('wait');
    expect(watch()).toEqual([{ name: 'knob1.position', value: 100 }]);

    // Turned while paused, the knob shows what the If will read.
    circuit.setInput('knob', 700);
    expect(watch()).toEqual([{ name: 'knob1.position', value: 700 }]);
    const pausedAt = circuit.board.timeSeconds;
    debug.step();
    expect(runUntilPaused()).toBe('check');
    expect(circuit.board.timeSeconds - pausedAt).toBeLessThan(0.02);
    debug.step();
    expect(runUntilPaused()).toBe('on');
    debug.step();
    expect(runUntilPaused()).toBe('wait');
    expect(circuit.board.isHigh(parts[1].pins.pin)).toBe(true);

    // Continue waits the 3 s out.
    debug.resume();
    expect(runUntilPaused()).toBe('wait');
    expect(circuit.board.timeSeconds - pausedAt).toBeCloseTo(3, 1);
  }, 30_000);

  test.skipIf(bare)('debugging: the variable watch reads whole, decimal and true/false variables', async () => {
    const { circuit, debug } = await debugFlowchart(boardId, COUNTING, []);
    debug.breakpoints = new Set(['wait']);
    const pauseAtWait = () => {
      debug.resume();
      for (let i = 0; i < 100 && debug.mode !== 'paused'; i++) debug.run(0.05);
    };

    pauseAtWait();
    expect(debug.readVariables()).toEqual({ count: -2, half: -1, even: true });
    pauseAtWait();
    expect(debug.readVariables()).toEqual({ count: -1, half: -0.5, even: false });
    for (let i = 0; i < 5; i++) pauseAtWait();
    expect(debug.readVariables()).toEqual({ count: 4, half: 2, even: true });
    expect(circuit.board.timeSeconds).toBeGreaterThan(0.6);
  });

  // The PIC16F84A has 68 bytes of RAM and 1K words of program memory: no room for decimals, or for SDCC's % on whole
  // numbers.
  test.runIf(bare)('debugging: the variable watch reads a whole number and a true/false', async () => {
    const chart: Flowchart = {
      variables: COUNTING.variables.filter((v) => v.type !== 'decimal'),
      setup: [],
      loop: [COUNTING.loop[0], { id: 'flip', type: 'setVariable', variable: 'even', value: 'not even' }, COUNTING.loop[3]],
    };
    const { debug } = await debugFlowchart(boardId, chart, []);
    debug.breakpoints = new Set(['wait']);
    const pauseAtWait = () => {
      debug.resume();
      for (let i = 0; i < 100 && debug.mode !== 'paused'; i++) debug.run(0.05);
    };
    pauseAtWait();
    expect(debug.readVariables()).toEqual({ count: -2, even: false });
    for (let i = 0; i < 6; i++) pauseAtWait();
    expect(debug.readVariables()).toEqual({ count: 4, even: false });
  });

  test.runIf(bare)('a flowchart too big for it says what it ran out of', async () => {
    const { result } = await post({ board: boardId, source: generateFor(boardId, COUNTING, []).code });
    if (result.ok) throw new Error('It compiled');
    expect(result.output).toMatch(/^The program doesn't fit in the PIC16F84A's program memory \(1024 words\)/);
  });
}
