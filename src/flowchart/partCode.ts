import { toFiveVolts } from '../parts/basic';
import { wiredToPins } from '../parts/lcd';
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
  /** What kind of value it is, as a variable's type. */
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
};

/** Whether a "text" setting holds quoted text rather than a value. */
export function isQuotedText(text: string): boolean {
  return text.trim().startsWith('"');
}
