import { toFiveVolts } from '../parts/basic';
import { wiredToPins } from '../parts/lcd';
import { matrixModules } from '../parts/ledMatrix';
import type { PartConfig, PartKind } from '../parts/types';
import type { VariableType } from './model';
import type { CodePart } from './partCode';

// What each part's actions and readings (partCode.ts) are in C for the PIC, with Enki's library (server/pic/include
// /enki.h). A part's pins are named as the chip names them (RB0); analogPins hold A/D channel numbers.

export interface PicPartCode {
  /** Statements for each action, given its settings already written as C ('' when left empty). */
  actions: Record<string, (part: CodePart, values: Record<string, string>, context: PicContext) => string[]>;
  readings: Record<string, (part: CodePart) => { code: string; precedence?: number }>;
  /** Global declarations, such as the pin a servo is on. */
  globals?(part: CodePart): string[];
  /** Lines for setup(), before the flowchart's own Setup blocks. The same line from two parts is written once. */
  setup?(part: CodePart): string[];
}

export interface PicContext {
  /** The kind of value each of the action's settings holds, or 'text' for quoted text. */
  types: Record<string, VariableType | 'text'>;
  /** Whether the flowchart sets this part's brightness, which takes its pin over with PWM. */
  dimmed: boolean;
  /** The bit that sets a pin's output: RB0, or on a PIC18 its latch, LATB0. */
  output: (pin: string) => string;
}

/** A pin as a number for Enki's library: PIN_RB0. */
export const pinNumber = (pin: string) => `PIN_${pin}`;
/** A pin's TRIS bit: TRISB0 for RB0. */
export const trisBit = (pin: string) => `TRIS${pin.slice(1)}`;

const pin = (part: PartConfig) => part.pins.pin;
const segmentPins = (part: PartConfig) => `${part.name}Pins`;
/** The LCD's print for each kind of value; whole numbers and true/false print as numbers, as in Arduino. */
const PRINT: Partial<Record<VariableType | 'text', string>> = { text: 'lcd_print_text', decimal: 'lcd_print_decimal' };
const commonAnode = (part: PartConfig) => String(part.variant === 'anode');
/** A matrix's pins, how many modules it has and the rows they show, as Enki's library takes them. */
const matrix = (part: PartConfig) => `${part.name}Pins, ${part.name}Modules, ${part.name}Rows`;

export const PIC_PART_CODE: Record<PartKind, PicPartCode> = {
  led: {
    setup: (part) => [`${trisBit(pin(part))} = 0;  // ${part.name}'s pin is an output`],
    // Once its brightness is set, PWM drives the pin, so on and off are full and no brightness.
    actions: {
      on: (part, _, { dimmed, output }) => [
        dimmed ? `analog_write(${pinNumber(pin(part))}, 255);` : `${output(pin(part))} = HIGH;`,
      ],
      off: (part, _, { dimmed, output }) => [
        dimmed ? `analog_write(${pinNumber(pin(part))}, 0);` : `${output(pin(part))} = LOW;`,
      ],
      brightness: (part, v) => [`analog_write(${pinNumber(pin(part))}, ${v.level});`],
    },
    readings: {},
  },
  button: {
    setup: (part) =>
      toFiveVolts(part)
        ? [`${trisBit(pin(part))} = 1;  // ${part.name}'s pin is an input`]
        : ['nRBPU = 0;  // PORTB\'s pull-ups, for buttons'],
    actions: {},
    readings: { pressed: (part) => ({ code: `${pin(part)} == ${toFiveVolts(part) ? 'HIGH' : 'LOW'}`, precedence: 3 }) },
  },
  potentiometer: {
    actions: {},
    readings: { position: (part) => ({ code: `analog_read(${part.analogPins.pin})` }) },
  },
  buzzer: {
    actions: {
      tone: (part, v) => [`tone(${pinNumber(pin(part))}, ${v.frequency});`],
      note: (part, v) => [
        `tone(${pinNumber(pin(part))}, ${v.frequency});`,
        `delay(${v.milliseconds});`,
        `no_tone(${pinNumber(pin(part))});`,
      ],
      stop: (part) => [`no_tone(${pinNumber(pin(part))});`],
    },
    readings: {},
  },
  servo: {
    globals: (part) => [`const unsigned char ${part.name} = ${pinNumber(part.pins.signal)};  // ${part.name}'s signal pin`],
    setup: (part) => [`servo_attach(${part.name});`],
    actions: { turn: (part, v) => [`servo_write(${part.name}, ${v.angle});`] },
    readings: {},
  },
  ultrasonic: {
    actions: {},
    readings: {
      distance: (part) => ({ code: `read_distance_cm(${pinNumber(part.pins.trig)}, ${pinNumber(part.pins.echo)})` }),
    },
  },
  sevenSegment: {
    globals: (part) => {
      const pins = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].map((id) => pinNumber(part.pins[id]));
      return [`__code const unsigned char ${segmentPins(part)}[8] = {${pins.join(', ')}};  // A to G, decimal point`];
    },
    setup: (part) => [`show_digit(${segmentPins(part)}, -1, ${commonAnode(part)});`],
    actions: {
      show: (part, v) => [`show_digit(${segmentPins(part)}, ${v.digit}, ${commonAnode(part)});`],
      clear: (part) => [`show_digit(${segmentPins(part)}, -1, ${commonAnode(part)});`],
    },
    readings: {},
  },
  lcd: {
    globals: (part) => [
      wiredToPins(part)
        ? `const unsigned char ${part.name} = LCD_PINS;  // ${part.name} is wired to pins, not I2C`
        : `const unsigned char ${part.name} = ${part.variant ?? '0x27'};  // ${part.name}'s I2C address`,
    ],
    setup: (part) => {
      if (!wiredToPins(part)) return [`lcd_init(${part.name});`];
      const pins = ['rs', 'e', 'd4', 'd5', 'd6', 'd7'].map((id) => pinNumber(part.pins[id]));
      return [`lcd_init_pins(${pins.join(', ')});  // RS, E, D4 to D7`];
    },
    actions: {
      // C has no print that takes any type, so the value's type picks the function.
      print: (part, v, { types }) => [
        ...(v.column && v.row ? [`lcd_set_cursor(${part.name}, ${v.column}, ${v.row});`] : []),
        `${PRINT[types.text] ?? 'lcd_print_number'}(${part.name}, ${v.text});`,
      ],
      clear: (part) => [`lcd_clear(${part.name});`],
    },
    readings: {},
  },
  ledMatrix: {
    globals: (part) => {
      const pins = ['din', 'clk', 'cs'].map((id) => pinNumber(part.pins[id]));
      return [
        `__code const unsigned char ${part.name}Pins[3] = {${pins.join(', ')}};  // DIN, CLK, CS`,
        `#define ${part.name}Modules ${matrixModules(part)}  // in a row, from 0, the one wired to the board, on the left`,
        `unsigned char ${part.name}Rows[8 * ${part.name}Modules];  // the dots each row of each module shows`,
      ];
    },
    setup: (part) => [`matrix_start(${matrix(part)});`],
    actions: {
      dot: (part, v) => [`matrix_dot(${matrix(part)}, ${v.row}, ${v.column}, true);`],
      undot: (part, v) => [`matrix_dot(${matrix(part)}, ${v.row}, ${v.column}, false);`],
      row: (part, v) => [`matrix_row(${matrix(part)}, ${v.module || '0'}, ${v.row}, ${v.dots});`],
      clear: (part) => [`matrix_clear(${matrix(part)});`],
    },
    readings: {},
  },
  lightSensor: {
    setup: (part) => [`${trisBit(part.pins.do)} = 1;  // ${part.name}'s DO is an input, HIGH while it's dark`],
    actions: {},
    readings: {
      // AO's voltage falls as the light rises, so the level is what analog_read gives taken from 1023.
      level: (part) => ({ code: `1023 - analog_read(${part.analogPins.ao})`, precedence: 5 }),
      dark: (part) => ({ code: `${part.pins.do} == HIGH`, precedence: 3 }),
    },
  },
};
