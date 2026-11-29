import { toFiveVolts } from '../parts/basic';
import { wiredToPins } from '../parts/lcd';
import { matrixModules } from '../parts/ledMatrix';
import { isDark, lightLevel } from '../parts/lightSensor';
import type { PinInfo } from '../sim/board';
import type { PartConfig, PartKind } from '../parts/types';
import type { VariableType } from './model';

// What each kind of part can do in a flowchart, and the Arduino code that does it.

/** A part as the code generator sees it: its pins named the way Arduino code refers to them (see PinInfo.code). */
export interface CodePart extends PartConfig {
  /** How analogRead refers to each of the part's analog pins. */
  analogPins: Record<string, string>;
}

export interface ActionSetting {
  id: string;
  label: string;
  /** A value (an expression), or text to show: "quoted text" or a value. */
  kind: 'value' | 'text';
  initial: string;
  /** Optional settings may be left empty. */
  optional?: boolean;
}

/** Something a flowchart block can make a part do. */
export interface PartAction {
  id: string;
  label: string;
  settings: ActionSetting[];
  /** C++ statements for the action, given each setting already turned into C++ ('' when left empty). */
  code(part: CodePart, values: Record<string, string>): string[];
  /** How the block reads in the flowchart, given the settings as typed. Defaults to the label and settings in order. */
  summary?(typed: Record<string, string>): string;
  /** Why the action can't be used with this part as wired, if it can't. */
  problem?(part: PartConfig, pins: readonly PinInfo[]): string | undefined;
}

/** Something a part measures, used in expressions as <part name>.<reading id>. */
export interface PartReading {
  id: string;
  description: string;
  /**
   * What kind of value it is, as a variable's type. A whole reading is never below 0: the Pico's code divides it with
   * Python's // and %, which round down, so they'd differ from C's below 0.
   */
  type: VariableType;
  code(part: CodePart): string;
  /** How tightly the code's top operator binds (see codegen.ts), if it has one; a function call needs no parentheses. */
  precedence?: number;
  /**
   * What the reading gives with the part's input as it is now (a knob's position, 1 while a button is pressed, a
   * distance), for the debugger's watch; undefined input is before the part has had one.
   */
  now(input: number | undefined): number | boolean | undefined;
}

export interface PartCode {
  actions: PartAction[];
  readings: PartReading[];
  /** Headers the part's code needs, such as <Servo.h>. */
  includes?(part: CodePart): string[];
  /** Global declarations, such as a Servo object. */
  globals?(part: CodePart): string[];
  /** Lines for setup(), before the flowchart's own Setup blocks. */
  setup?(part: CodePart): string[];
  /** Functions the generated code needs, by name, so each is written once. */
  helpers?: Record<string, string>;
}

const pin = (part: PartConfig) => part.pins.pin;
const playing = (part: PartConfig) => `${part.name}Playing`;

const START_TONE = `// Plays frequency on a buzzer. If it's already playing that note it carries on, since restarting makes it warble.
void startTone(int pin, unsigned int frequency, unsigned int &playing) {
  if (frequency == playing) return;
  tone(pin, frequency);
  playing = frequency;
}`;

const STOP_TONE = `// Silences a buzzer.
void stopTone(int pin, unsigned int &playing) {
  noTone(pin);
  playing = 0;
}`;
const segmentPins = (part: PartConfig) => `${part.name}Pins`;
const commonAnode = (part: PartConfig) => String(part.variant === 'anode');

const READ_DISTANCE = `// Measures distance in cm with an HC-SR04 ultrasonic sensor. 0 means no echo came back.
long readDistanceCm(int trigPin, int echoPin) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  return pulseIn(echoPin, HIGH, 30000) / 58;
}`;

const SHOW_DIGIT = `// Shows digit 0 to 9 on a seven-segment display; any other number blanks it.
// pins are segments A to G and the decimal point.
void showDigit(const byte pins[8], int digit, bool commonAnode) {
  static const byte DIGITS[10] = {
    0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110,
    0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111,
  };
  byte segments = (digit >= 0 && digit <= 9) ? DIGITS[digit] : 0;
  for (int i = 0; i < 8; i++) {
    bool lit = bitRead(segments, i);
    digitalWrite(pins[i], lit != commonAnode ? HIGH : LOW);
  }
}`;

const matrixPins = (part: PartConfig) => `${part.name}Pins`;
const matrixModulesName = (part: PartConfig) => `${part.name}Modules`;
const matrixRows = (part: PartConfig) => `${part.name}Rows`;
/** A matrix's pins, how many modules it has and the rows they show, as its functions take them. */
const matrix = (part: PartConfig) => `${matrixPins(part)}, ${matrixModulesName(part)}, ${matrixRows(part)}`;

const MATRIX_SEND = `// Sends one module of an LED matrix's row of MAX7219s one of its registers and the value for it, a bit at a time,
// and the others a no-op; module -1 sends it to every module. pins are DIN, CLK and CS. Module 0 is the one wired to
// them, and what's sent first goes on along the row to the last.
void matrixSend(const byte pins[3], int modules, int module, byte address, byte value) {
  digitalWrite(pins[2], LOW);
  for (int m = modules - 1; m >= 0; m--) {
    bool sent = module < 0 || m == module;
    shiftOut(pins[0], pins[1], MSBFIRST, sent ? address : 0);
    shiftOut(pins[0], pins[1], MSBFIRST, sent ? value : 0);
  }
  digitalWrite(pins[2], HIGH);
}`;

const MATRIX_ROW = `// Shows a row of one module of an LED matrix, 0 to 7 from the top: dots is 0 to 255, 128 for the left dot.
// rows keeps what each module's rows show, 8 to a module.
void matrixRow(const byte pins[3], int modules, byte rows[], int module, int row, int dots) {
  if (module < 0 || module >= modules || row < 0 || row > 7) return;
  rows[module * 8 + row] = dots;
  matrixSend(pins, modules, module, row + 1, dots);
}`;

const MATRIX_DOT = `// Lights a dot of an LED matrix, or turns it off: row is 0 to 7 from the top, and column 0 on the left, on along the
// modules, 8 to each.
void matrixDot(const byte pins[3], int modules, byte rows[], int row, int column, bool lit) {
  if (row < 0 || row > 7 || column < 0 || column >= modules * 8) return;
  int module = column / 8;
  bitWrite(rows[module * 8 + row], 7 - column % 8, lit);
  matrixSend(pins, modules, module, row + 1, rows[module * 8 + row]);
}`;

const MATRIX_CLEAR = `// Turns off every dot of an LED matrix, each row on every module at once.
void matrixClear(const byte pins[3], int modules, byte rows[]) {
  for (int i = 0; i < modules * 8; i++) rows[i] = 0;
  for (int row = 0; row < 8; row++) matrixSend(pins, modules, -1, row + 1, 0);
}`;

const MATRIX_START = `// Sets up an LED matrix's MAX7219s: all 8 rows shown as dots, at half brightness, and cleared.
void matrixStart(const byte pins[3], int modules, byte rows[]) {
  for (int i = 0; i < 3; i++) pinMode(pins[i], OUTPUT);
  digitalWrite(pins[2], HIGH);
  matrixSend(pins, modules, -1, 0x0F, 0);  // display test off
  matrixSend(pins, modules, -1, 0x0B, 7);  // scan all 8 rows
  matrixSend(pins, modules, -1, 0x09, 0);  // no digit font
  matrixSend(pins, modules, -1, 0x0A, 7);  // brightness, 0 to 15
  matrixClear(pins, modules, rows);
  matrixSend(pins, modules, -1, 0x0C, 1);  // out of shutdown
}`;

const ROW_AND_COLUMN: ActionSetting[] = [
  { id: 'row', label: 'Row (0 to 7)', kind: 'value', initial: '0' },
  { id: 'column', label: 'column (0 on the left, 8 to a module)', kind: 'value', initial: '0' },
];

/** An LED matrix's Show row settings: the row, its dots, and which module, if the matrix has more than one. */
export const MATRIX_ROW_SETTINGS: ActionSetting[] = [
  { id: 'row', label: 'Row (0 to 7)', kind: 'value', initial: '0' },
  { id: 'dots', label: 'dots (0 to 255, 128 the left one)', kind: 'value', initial: '255' },
  { id: 'module', label: 'on module (0 on the left, empty for 0)', kind: 'value', initial: '', optional: true },
];

export const PART_CODE: Record<PartKind, PartCode> = {
  led: {
    setup: (part) => [`pinMode(${pin(part)}, OUTPUT);`],
    actions: [
      { id: 'on', label: 'Turn on', settings: [], code: (part) => [`digitalWrite(${pin(part)}, HIGH);`] },
      { id: 'off', label: 'Turn off', settings: [], code: (part) => [`digitalWrite(${pin(part)}, LOW);`] },
      {
        id: 'brightness',
        label: 'Set brightness',
        settings: [{ id: 'level', label: 'Brightness (0 to 255)', kind: 'value', initial: '128' }],
        code: (part, v) => [`analogWrite(${pin(part)}, ${v.level});`],
        problem: (part, pins) =>
          pins.find((p) => p.name === pin(part))?.pwm ? undefined : `Brightness needs the LED on a ~ pin; ${part.name} is on ${pin(part)}`,
      },
    ],
    readings: [],
  },
  // Wired to GND, a button needs the pin's pull-up and reads LOW while pressed; wired to 5 V, it has a pull-down
  // resistor and reads HIGH.
  button: {
    setup: (part) => [`pinMode(${pin(part)}, ${toFiveVolts(part) ? 'INPUT' : 'INPUT_PULLUP'});`],
    actions: [],
    readings: [
      {
        id: 'pressed',
        description: 'true while pressed',
        type: 'boolean',
        code: (part) => `digitalRead(${pin(part)}) == ${toFiveVolts(part) ? 'HIGH' : 'LOW'}`,
        precedence: 3,
        now: (input) => input === 1,
      },
    ],
  },
  potentiometer: {
    actions: [],
    readings: [
      { id: 'position', description: '0 to 1023', type: 'whole', code: (part) => `analogRead(${part.analogPins.pin})`, now: (input) => input },
    ],
  },
  buzzer: {
    // Flowcharts often start a tone on every pass through Loop. Calling tone() again restarts the note, which makes
    // it warble, so the code remembers what each buzzer is playing.
    globals: (part) => [`unsigned int ${playing(part)} = 0;  // Hz ${part.name} is playing, 0 for silent`],
    helpers: { startTone: START_TONE, stopTone: STOP_TONE },
    actions: [
      {
        id: 'tone',
        label: 'Start a tone',
        settings: [{ id: 'frequency', label: 'Hz', kind: 'value', initial: '440' }],
        code: (part, v) => [`startTone(${pin(part)}, ${v.frequency}, ${playing(part)});`],
        summary: (t) => `Start a ${t.frequency} Hz tone`,
      },
      {
        id: 'note',
        label: 'Play a note',
        settings: [
          { id: 'frequency', label: 'Hz', kind: 'value', initial: '440' },
          { id: 'milliseconds', label: 'for ms', kind: 'value', initial: '500' },
        ],
        code: (part, v) => [
          `startTone(${pin(part)}, ${v.frequency}, ${playing(part)});`,
          `delay(${v.milliseconds});`,
          `stopTone(${pin(part)}, ${playing(part)});`,
        ],
        summary: (t) => `Play ${t.frequency} Hz for ${t.milliseconds} ms`,
      },
      { id: 'stop', label: 'Stop', settings: [], code: (part) => [`stopTone(${pin(part)}, ${playing(part)});`] },
    ],
    readings: [],
  },
  servo: {
    includes: () => ['<Servo.h>'],
    globals: (part) => [`Servo ${part.name};`],
    setup: (part) => [`${part.name}.attach(${part.pins.signal});`],
    actions: [
      {
        id: 'turn',
        label: 'Turn to',
        settings: [{ id: 'angle', label: 'degrees (0 to 180)', kind: 'value', initial: '90' }],
        code: (part, v) => [`${part.name}.write(${v.angle});`],
        summary: (t) => `Turn to ${t.angle}°`,
      },
    ],
    readings: [],
  },
  ultrasonic: {
    setup: (part) => [`pinMode(${part.pins.trig}, OUTPUT);`, `pinMode(${part.pins.echo}, INPUT);`],
    helpers: { readDistanceCm: READ_DISTANCE },
    actions: [],
    readings: [
      {
        id: 'distance',
        description: 'in cm',
        type: 'whole',
        code: (part) => `readDistanceCm(${part.pins.trig}, ${part.pins.echo})`,
        now: (input) => input,
      },
    ],
  },
  sevenSegment: {
    globals: (part) => {
      const pins = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].map((id) => part.pins[id]);
      return [`const byte ${segmentPins(part)}[8] = {${pins.join(', ')}};  // A to G, decimal point`];
    },
    setup: (part) => [
      `for (int i = 0; i < 8; i++) pinMode(${segmentPins(part)}[i], OUTPUT);`,
      `showDigit(${segmentPins(part)}, -1, ${commonAnode(part)});`,
    ],
    helpers: { showDigit: SHOW_DIGIT },
    actions: [
      {
        id: 'show',
        label: 'Show digit',
        settings: [{ id: 'digit', label: '0 to 9', kind: 'value', initial: '0' }],
        code: (part, v) => [`showDigit(${segmentPins(part)}, ${v.digit}, ${commonAnode(part)});`],
      },
      { id: 'clear', label: 'Clear', settings: [], code: (part) => [`showDigit(${segmentPins(part)}, -1, ${commonAnode(part)});`] },
    ],
    readings: [],
  },
  lcd: {
    includes: (part) => [wiredToPins(part) ? '<LiquidCrystal.h>' : '<LiquidCrystal_I2C.h>'],
    globals: (part) => {
      if (!wiredToPins(part)) return [`LiquidCrystal_I2C ${part.name}(${part.variant ?? '0x27'}, 16, 2);`];
      const { rs, e, d4, d5, d6, d7 } = part.pins;
      return [`LiquidCrystal ${part.name}(${rs}, ${e}, ${d4}, ${d5}, ${d6}, ${d7});  // RS, E, D4 to D7`];
    },
    setup: (part) =>
      wiredToPins(part) ? [`${part.name}.begin(16, 2);`] : [`${part.name}.init();`, `${part.name}.backlight();`],
    actions: [
      {
        id: 'print',
        label: 'Print',
        settings: [
          { id: 'text', label: 'Text or value', kind: 'text', initial: '"Hello"' },
          { id: 'column', label: 'at column', kind: 'value', initial: '0', optional: true },
          { id: 'row', label: 'row', kind: 'value', initial: '0', optional: true },
        ],
        code: (part, v) => [
          ...(v.column && v.row ? [`${part.name}.setCursor(${v.column}, ${v.row});`] : []),
          `${part.name}.print(${v.text});`,
        ],
        summary: (t) => `Print ${t.text}${t.column?.trim() && t.row?.trim() ? ` at ${t.column}, ${t.row}` : ''}`,
      },
      { id: 'clear', label: 'Clear', settings: [], code: (part) => [`${part.name}.clear();`] },
    ],
    readings: [],
  },
  // Sent a bit at a time with shiftOut, so it works on any pins of every board.
  ledMatrix: {
    globals: (part) => {
      const { din, clk, cs } = part.pins;
      const modules = matrixModules(part);
      return [
        `const byte ${matrixPins(part)}[3] = {${din}, ${clk}, ${cs}};  // DIN, CLK, CS`,
        `const int ${matrixModulesName(part)} = ${modules};  // in a row, from 0, the one wired to the board, on the left`,
        `byte ${matrixRows(part)}[8 * ${matrixModulesName(part)}];  // the dots each row of each module shows`,
      ];
    },
    setup: (part) => [`matrixStart(${matrix(part)});`],
    helpers: {
      matrixSend: MATRIX_SEND,
      matrixRow: MATRIX_ROW,
      matrixDot: MATRIX_DOT,
      matrixClear: MATRIX_CLEAR,
      matrixStart: MATRIX_START,
    },
    actions: [
      {
        id: 'dot',
        label: 'Light dot',
        settings: ROW_AND_COLUMN,
        code: (part, v) => [`matrixDot(${matrix(part)}, ${v.row}, ${v.column}, true);`],
        summary: (t) => `Light dot ${t.row}, ${t.column}`,
      },
      {
        id: 'undot',
        label: 'Turn off dot',
        settings: ROW_AND_COLUMN,
        code: (part, v) => [`matrixDot(${matrix(part)}, ${v.row}, ${v.column}, false);`],
        summary: (t) => `Turn off dot ${t.row}, ${t.column}`,
      },
      {
        id: 'row',
        label: 'Show row',
        settings: MATRIX_ROW_SETTINGS,
        code: (part, v) => [`matrixRow(${matrix(part)}, ${v.module || '0'}, ${v.row}, ${v.dots});`],
        summary: (t) => `Show row ${t.row} as ${t.dots}${t.module?.trim() ? ` on module ${t.module.trim()}` : ''}`,
      },
      {
        id: 'clear',
        label: 'Clear',
        settings: [],
        code: (part) => [`matrixClear(${matrix(part)});`],
      },
    ],
    readings: [],
  },
  lightSensor: {
    setup: (part) => [`pinMode(${part.pins.do}, INPUT);  // ${part.name}'s DO, HIGH while it's dark`],
    actions: [],
    readings: [
      {
        id: 'level',
        description: '0 to 1023, higher in brighter light',
        type: 'whole',
        // AO's voltage falls as the light rises, so the level is what analogRead gives taken from 1023.
        code: (part) => `1023 - analogRead(${part.analogPins.ao})`,
        precedence: 5,
        now: (lux) => (lux === undefined ? undefined : lightLevel(lux)),
      },
      {
        id: 'dark',
        description: 'true while it’s darker than about 100 lux',
        type: 'boolean',
        code: (part) => `digitalRead(${part.pins.do}) == HIGH`,
        precedence: 3,
        now: (lux) => (lux === undefined ? undefined : isDark(lux)),
      },
    ],
  },
};

/** Whether a "text" setting holds quoted text rather than a value. */
export function isQuotedText(text: string): boolean {
  return text.trim().startsWith('"');
}
