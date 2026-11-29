import { toFiveVolts } from '../parts/basic';
import { wiredToPins } from '../parts/lcd';
import { matrixModules } from '../parts/ledMatrix';
import type { PartKind } from '../parts/types';
import type { CodePart } from './partCode';

// What each part's actions and readings (partCode.ts) are in MicroPython on the Pico, with Enki's LCD module
// (src/sim/pico/python/lcd.py). A part's pins are its GPIO numbers, and the part is an object named after it, made
// once at the start: a Pin, a PWM output, an ADC or an LCD.

export interface PythonContext {
  /** Whether the flowchart sets this part's brightness, so its pin is a PWM output rather than a plain one. */
  dimmed: boolean;
  /** Marks a name the code uses as imported: one of machine's (Pin), a module (time), or Enki's LCD. */
  use(name: string): void;
}

/** A function the generated code needs, written once, with the names it uses (see PythonContext.use). */
export interface PythonHelper {
  code: string;
  uses?: string[];
}

export interface PythonPartCode {
  /** The part's object: `led1 = Pin(13, Pin.OUT)`. */
  globals(part: CodePart, context: PythonContext): string[];
  /** Lines at the start of Setup, before the flowchart's own blocks. */
  setup?(part: CodePart): string[];
  /**
   * Statements for each action, given its settings as Python by setting id: a value as a whole number, or text to
   * show as the other boards show it. `outer` is how tightly the code around the setting binds (see pythonCodegen.ts).
   */
  actions: Record<string, (part: CodePart, value: (id: string, outer?: number) => string, context: PythonContext) => string[]>;
  readings: Record<string, (part: CodePart) => { code: string; precedence?: number }>;
  /** Functions the part's code calls, by name. */
  helpers?: Record<string, PythonHelper>;
}

/** Python's operators' precedence, as pythonCodegen.ts numbers it: `x == 0` and `x // 64`. */
const COMPARISON = 4;
const SUM = 5;
const PRODUCT = 6;

const pin = (part: CodePart) => part.pins.pin;
const commonAnode = (part: CodePart) => (part.variant === 'anode' ? 'True' : 'False');
const trig = (part: CodePart) => `${part.name}_trig`;
const echo = (part: CodePart) => `${part.name}_echo`;

const TURN_SERVO = `def turn_servo(servo, degrees):
    # Turns a servo to 0 to 180 degrees, with the pulses Arduino's Servo library sends: 544 to 2400 microseconds.
    degrees = min(max(degrees, 0), 180)
    servo.duty_ns((544 + degrees * (2400 - 544) // 180) * 1000)`;

const READ_DISTANCE = `def read_distance_cm(trig, echo):
    # Measures distance in cm with an HC-SR04 ultrasonic sensor. 0 means no echo came back.
    trig.value(0)
    time.sleep_us(2)
    trig.value(1)
    time.sleep_us(10)
    trig.value(0)
    return max(time_pulse_us(echo, 1, 30000), 0) // 58`;

const SHOW_DIGIT = `def show_digit(pins, digit, common_anode):
    # Shows digit 0 to 9 on a seven-segment display; any other number blanks it. pins are segments A to G and the
    # decimal point.
    digits = (0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F)
    segments = digits[digit] if 0 <= digit <= 9 else 0
    for i, pin in enumerate(pins):
        pin.value((segments >> i & 1) != common_anode)`;

const MATRIX_SEND = `def matrix_send(pins, modules, module, address, value):
    # Sends one module of an LED matrix's row of MAX7219s one of its registers and the value for it, a bit at a time,
    # and the others a no-op; module -1 sends it to every module. pins are DIN, CLK and CS. Module 0 is the one wired
    # to them, and what's sent first goes on along the row to the last.
    din, clk, cs = pins
    cs.value(0)
    for m in range(modules - 1, -1, -1):
        word = address << 8 | value if module < 0 or m == module else 0
        for bit in range(15, -1, -1):
            din.value(word >> bit & 1)
            clk.value(1)
            clk.value(0)
    cs.value(1)`;

const MATRIX_ROW = `def matrix_row(pins, rows, module, row, dots):
    # Shows a row of one module of an LED matrix, 0 to 7 from the top: dots is 0 to 255, 128 for the left dot. rows
    # keeps what each module's rows show, 8 to a module.
    modules = len(rows) // 8
    if 0 <= module < modules and 0 <= row <= 7:
        rows[module * 8 + row] = dots & 0xFF
        matrix_send(pins, modules, module, row + 1, rows[module * 8 + row])`;

const MATRIX_DOT = `def matrix_dot(pins, rows, row, column, lit):
    # Lights a dot of an LED matrix, or turns it off: row is 0 to 7 from the top, and column 0 on the left, on along
    # the modules, 8 to each.
    modules = len(rows) // 8
    if 0 <= row <= 7 and 0 <= column < modules * 8:
        module = column // 8
        mask = 0x80 >> column % 8
        dots = rows[module * 8 + row]
        matrix_row(pins, rows, module, row, dots | mask if lit else dots & ~mask)`;

const MATRIX_CLEAR = `def matrix_clear(pins, rows):
    # Turns off every dot of an LED matrix, each row on every module at once.
    for i in range(len(rows)):
        rows[i] = 0
    for row in range(8):
        matrix_send(pins, len(rows) // 8, -1, row + 1, 0)`;

const MATRIX_START = `def matrix_start(pins, rows):
    # Sets up an LED matrix's MAX7219s: display test off, all 8 rows, no digit font, half brightness; then clears it
    # and brings it out of shutdown.
    for address, value in ((0x0F, 0), (0x0B, 7), (0x09, 0), (0x0A, 7)):
        matrix_send(pins, len(rows) // 8, -1, address, value)
    matrix_clear(pins, rows)
    matrix_send(pins, len(rows) // 8, -1, 0x0C, 1)`;

const matrixRows = (part: CodePart) => `${part.name}_rows`;
/** A matrix's pins and the rows it shows, as its functions take them. */
const matrix = (part: CodePart) => `${part.name}, ${matrixRows(part)}`;

/** Starts a tone on a buzzer, a PWM output: its frequency, on half the time. */
const startTone = (part: CodePart, frequency: string) => [`${part.name}.freq(${frequency})`, `${part.name}.duty_u16(32768)`];

export const PYTHON_PART_CODE: Record<PartKind, PythonPartCode> = {
  // Once its brightness is set, the LED's pin is a PWM output, so on and off are full and no brightness.
  led: {
    globals: (part, { dimmed, use }) => {
      use('Pin');
      if (!dimmed) return [`${part.name} = Pin(${pin(part)}, Pin.OUT)`];
      use('PWM');
      return [`${part.name} = PWM(Pin(${pin(part)}), freq=1000, duty_u16=0)  # brightness 0 to 65535`];
    },
    actions: {
      on: (part, _, { dimmed }) => [dimmed ? `${part.name}.duty_u16(65535)` : `${part.name}.value(1)`],
      off: (part, _, { dimmed }) => [dimmed ? `${part.name}.duty_u16(0)` : `${part.name}.value(0)`],
      // 0 to 255, as Arduino's analogWrite takes it.
      brightness: (part, value) => [`${part.name}.duty_u16(${value('level', PRODUCT)} * 257)`],
    },
    readings: {},
  },
  // Wired to GND, a button needs the pin's pull-up and reads 0 while pressed; wired to the supply, it has a pull-down
  // resistor and reads 1.
  button: {
    globals: (part, { use }) => {
      use('Pin');
      return [`${part.name} = Pin(${pin(part)}, Pin.IN${toFiveVolts(part) ? '' : ', Pin.PULL_UP'})`];
    },
    actions: {},
    readings: { pressed: (part) => ({ code: `${part.name}.value() == ${toFiveVolts(part) ? 1 : 0}`, precedence: COMPARISON }) },
  },
  potentiometer: {
    globals: (part, { use }) => {
      use('ADC');
      return [`${part.name} = ADC(${pin(part)})  # read_u16() // 64 is 0 to 1023, as Arduino's analogRead gives`];
    },
    actions: {},
    readings: { position: (part) => ({ code: `${part.name}.read_u16() // 64`, precedence: PRODUCT }) },
  },
  buzzer: {
    globals: (part, { use }) => {
      use('PWM');
      use('Pin');
      return [`${part.name} = PWM(Pin(${pin(part)}), freq=440, duty_u16=0)  # silent until a tone starts`];
    },
    actions: {
      tone: (part, value) => startTone(part, value('frequency')),
      note: (part, value, { use }) => {
        use('time');
        return [...startTone(part, value('frequency')), `time.sleep_ms(${value('milliseconds')})`, `${part.name}.duty_u16(0)`];
      },
      stop: (part) => [`${part.name}.duty_u16(0)`],
    },
    readings: {},
  },
  servo: {
    globals: (part, { use }) => {
      use('PWM');
      use('Pin');
      return [`${part.name} = PWM(Pin(${part.pins.signal}), freq=50, duty_ns=1_500_000)  # 90 degrees, as Arduino's Servo starts`];
    },
    actions: { turn: (part, value) => [`turn_servo(${part.name}, ${value('angle')})`] },
    readings: {},
    helpers: { turn_servo: { code: TURN_SERVO } },
  },
  ultrasonic: {
    globals: (part, { use }) => {
      use('Pin');
      return [`${trig(part)} = Pin(${part.pins.trig}, Pin.OUT, value=0)`, `${echo(part)} = Pin(${part.pins.echo}, Pin.IN)`];
    },
    actions: {},
    readings: { distance: (part) => ({ code: `read_distance_cm(${trig(part)}, ${echo(part)})` }) },
    helpers: { read_distance_cm: { code: READ_DISTANCE, uses: ['time', 'time_pulse_us'] } },
  },
  sevenSegment: {
    globals: (part, { use }) => {
      use('Pin');
      const pins = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].map((id) => part.pins[id]);
      return [`${part.name} = [Pin(n, Pin.OUT) for n in (${pins.join(', ')})]  # A to G, decimal point`];
    },
    setup: (part) => [`show_digit(${part.name}, -1, ${commonAnode(part)})`],
    actions: {
      show: (part, value) => [`show_digit(${part.name}, ${value('digit')}, ${commonAnode(part)})`],
      clear: (part) => [`show_digit(${part.name}, -1, ${commonAnode(part)})`],
    },
    readings: {},
    helpers: { show_digit: { code: SHOW_DIGIT } },
  },
  lcd: {
    globals: (part, { use }) => {
      use('LCD');
      if (wiredToPins(part)) {
        const { rs, e, d4, d5, d6, d7 } = part.pins;
        return [`${part.name} = LCD(rs=${rs}, e=${e}, d4=${d4}, d5=${d5}, d6=${d6}, d7=${d7})`];
      }
      use('I2C');
      return [`${part.name} = LCD(I2C(0), ${part.variant ?? '0x27'})  # I2C(0) is on GP4 (SDA) and GP5 (SCL)`];
    },
    actions: {
      print: (part, value) => [
        ...(value('column') && value('row') ? [`${part.name}.set_cursor(${value('column')}, ${value('row')})`] : []),
        `${part.name}.print(${value('text')})`,
      ],
      clear: (part) => [`${part.name}.clear()`],
    },
    readings: {},
  },
  ledMatrix: {
    globals: (part, { use }) => {
      use('Pin');
      const { din, clk, cs } = part.pins;
      const pins = [`Pin(${din}, Pin.OUT)`, `Pin(${clk}, Pin.OUT, value=0)`, `Pin(${cs}, Pin.OUT, value=1)`];
      return [
        `${part.name} = (${pins.join(', ')})  # DIN, CLK, CS`,
        `${matrixRows(part)} = bytearray(8 * ${matrixModules(part)})  # each row of each module, from 0, the one wired to the board, on the left`,
      ];
    },
    setup: (part) => [`matrix_start(${matrix(part)})`],
    actions: {
      dot: (part, value) => [`matrix_dot(${matrix(part)}, ${value('row')}, ${value('column')}, True)`],
      undot: (part, value) => [`matrix_dot(${matrix(part)}, ${value('row')}, ${value('column')}, False)`],
      row: (part, value) => [`matrix_row(${matrix(part)}, ${value('module') || '0'}, ${value('row')}, ${value('dots')})`],
      clear: (part) => [`matrix_clear(${matrix(part)})`],
    },
    readings: {},
    helpers: {
      matrix_send: { code: MATRIX_SEND },
      matrix_row: { code: MATRIX_ROW },
      matrix_dot: { code: MATRIX_DOT },
      matrix_clear: { code: MATRIX_CLEAR },
      matrix_start: { code: MATRIX_START },
    },
  },
  lightSensor: {
    globals: (part, { use }) => {
      use('ADC');
      use('Pin');
      return [
        `${part.name}_ao = ADC(${part.pins.ao})  # read_u16() // 64 is 0 to 1023, as Arduino's analogRead gives, less in brighter light`,
        `${part.name}_do = Pin(${part.pins.do}, Pin.IN)  # 1 while it's dark`,
      ];
    },
    actions: {},
    readings: {
      level: (part) => ({ code: `1023 - ${part.name}_ao.read_u16() // 64`, precedence: SUM }),
      dark: (part) => ({ code: `${part.name}_do.value() == 1`, precedence: COMPARISON }),
    },
  },
};
