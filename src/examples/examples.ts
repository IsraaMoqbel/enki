import { BOARD_IDS, type BoardId, type PicBoardId } from '../../shared/compileApi';
import { generateArduino } from '../flowchart/codegen';
import { EMPTY_FLOWCHART, changePins, type Block, type Flowchart } from '../flowchart/model';
import { generatePic } from '../flowchart/picCodegen';
import { generatePython } from '../flowchart/pythonCodegen';
import { usesI2c } from '../parts/lcd';
import { fitPartToBoard } from '../parts/partTypes';
import type { PartConfig } from '../parts/types';
import { BOARDS, samePin, serialPinsKeptFree, type BoardModel } from '../sim/boards';

// The examples in the app's Example menu. A flowchart example runs on every board it fits, its Code tab made from the
// flowchart for the board; a code example is an Arduino sketch, a C program for the PICs, or MicroPython for the Pico.
// An example and its versions for the other boards share an id, so the example stays open when the board changes.

export interface Example {
  id: string;
  name: string;
  /** The boards it runs on. Its parts are on the first one's pins, and move to the others' by Arduino number. */
  boards: readonly BoardId[];
  parts: PartConfig[];
  /** A flowchart example's flowchart. */
  flowchart?: Flowchart;
  /** A code example's program for a board it runs on: an Arduino sketch, C on a PIC, or MicroPython on the Pico. */
  code?(board: BoardId): string;
}

/** The ATmega boards, which have the pins and peripherals of an Arduino Uno or more. */
const ATMEGA_BOARDS: BoardId[] = ['uno', 'nano', 'mega', 'leonardo', 'atmega328p', 'atmega328p8'];

/** `example` on `board`: its flowchart and parts on the board's pins, and the program its Code tab starts with. */
export function exampleOn(example: Example, board: BoardModel): { flowchart: Flowchart; parts: PartConfig[]; code: string } {
  const home = BOARDS[example.boards[0]].pins;
  // Parts that move to free pins keep off the serial port's, the I2C bus's if a part is on it, and each other's.
  const i2c = example.parts.some(usesI2c) && board.i2c ? [board.i2c.sda, board.i2c.scl] : [];
  const taken = new Set([...serialPinsKeptFree(board), ...i2c]);
  const parts = example.parts.map((part) => fitPartToBoard(part, board.pins, home, taken));
  const flowchart = changePins(example.flowchart ?? EMPTY_FLOWCHART, (pin) => samePin(pin, home, board.pins) ?? pin);
  const code =
    example.code?.(board.id) ??
    (board.language === 'c'
      ? generatePic(flowchart, parts, { pins: board.pins, chip: board.id as PicBoardId }).code
      : board.language === 'python'
        ? generatePython(flowchart, parts, { pins: board.pins }).code
        : generateArduino(flowchart, parts, { pins: board.pins, usbSerial: board.serial === 'usb' }).code);
  return { flowchart, parts, code };
}

/** The examples that run on `board`, flowcharts first. */
export function examplesFor(board: BoardId): Example[] {
  const runs = EXAMPLES.filter((example) => example.boards.includes(board));
  return [...runs.filter((example) => example.flowchart), ...runs.filter((example) => !example.flowchart)];
}

/**
 * A knob dims an LED and a button plays a note. The LED is on pin 6, which every board dims while a tone plays: on
 * the Leonardo, tone() takes the timer that dims pin 5.
 */
export const STARTER: Example = {
  id: 'starter',
  name: 'Knob, LED and button',
  boards: ATMEGA_BOARDS,
  code: () => `// Turn the knob to dim the LED. Hold the button to play a note.
const int LED_PIN = 6;      // a ~ (PWM) pin, so analogWrite can dim it
const int BUTTON_PIN = 2;
const int KNOB_PIN = A0;
const int BUZZER_PIN = 8;

bool wasPressed = false;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
}

void loop() {
  int knob = analogRead(KNOB_PIN);   // 0 to 1023
  analogWrite(LED_PIN, knob / 4);    // 0 to 255

  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed && !wasPressed) tone(BUZZER_PIN, 440);
  if (!pressed && wasPressed) noTone(BUZZER_PIN);
  wasPressed = pressed;
}
`,
  parts: [
    { id: 'led', kind: 'led', name: 'led', pins: { pin: '6' } },
    { id: 'button', kind: 'button', name: 'button', pins: { pin: '2' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'A0' }, value: 512 },
    { id: 'buzzer', kind: 'buzzer', name: 'buzzer', pins: { pin: '8' } },
  ],
};

/** An ultrasonic sensor measures distance; the LCD shows it and a servo points at it. */
export const DISTANCE_METER: Example = {
  id: 'distance',
  name: 'Distance meter',
  boards: ATMEGA_BOARDS,
  code: () => `// Measures distance with an ultrasonic sensor and shows it on the LCD.
// The servo turns further the closer something is.
#include <LiquidCrystal_I2C.h>
#include <Servo.h>

const int TRIG_PIN = 9;
const int ECHO_PIN = 10;
const int SERVO_PIN = 6;

LiquidCrystal_I2C lcd(0x27, 16, 2);   // I2C address, columns, rows
Servo pointer;

void setup() {
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pointer.attach(SERVO_PIN);
  lcd.init();
  lcd.backlight();
  lcd.print("Distance:");
}

long readDistanceCm() {
  // A 10 microsecond pulse on TRIG starts a measurement.
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  // ECHO stays HIGH for 58 microseconds per centimetre. 0 means no echo.
  long echoMicros = pulseIn(ECHO_PIN, HIGH, 30000);
  return echoMicros / 58;
}

void loop() {
  long cm = readDistanceCm();

  lcd.setCursor(0, 1);
  lcd.print(cm);
  lcd.print(" cm    ");   // spaces wipe out leftover digits

  pointer.write(map(constrain(cm, 0, 200), 0, 200, 180, 0));
  delay(100);
}
`,
  parts: [
    { id: 'sensor', kind: 'ultrasonic', name: 'sensor', pins: { trig: '9', echo: '10' }, value: 120 },
    { id: 'servo', kind: 'servo', name: 'pointer', pins: { signal: '6' } },
    { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' },
  ],
};

/** A seven-segment display counts from 0 to 9. */
export const COUNTER: Example = {
  id: 'counter',
  name: 'Seven-segment counter',
  boards: ATMEGA_BOARDS,
  code: () => `// Counts from 0 to 9 on a seven-segment display, one step per second.

// Board pins for segments A, B, C, D, E, F, G.
const int SEGMENT_PINS[7] = {2, 3, 4, 5, 6, 7, 8};

// Which segments light for each digit: bit 0 is A, bit 1 is B, and so on.
const byte DIGITS[10] = {
  0b0111111,  // 0
  0b0000110,  // 1
  0b1011011,  // 2
  0b1001111,  // 3
  0b1100110,  // 4
  0b1101101,  // 5
  0b1111101,  // 6
  0b0000111,  // 7
  0b1111111,  // 8
  0b1101111,  // 9
};

void setup() {
  for (int i = 0; i < 7; i++) pinMode(SEGMENT_PINS[i], OUTPUT);
}

void loop() {
  for (int digit = 0; digit < 10; digit++) {
    for (int segment = 0; segment < 7; segment++) {
      digitalWrite(SEGMENT_PINS[segment], bitRead(DIGITS[digit], segment));
    }
    delay(1000);
  }
}
`,
  parts: [
    {
      id: 'display',
      kind: 'sevenSegment',
      name: 'display',
      pins: { a: '2', b: '3', c: '4', d: '5', e: '6', f: '7', g: '8', dp: '9' },
      variant: 'cathode',
    },
  ],
};

/** The Leonardo as a USB keyboard: each press of the button types the knob's reading, then Enter. */
export const TYPING: Example = {
  id: 'typing',
  name: 'Typing readings',
  boards: ['leonardo'],
  code: () => `// The Leonardo can be a USB keyboard. Press the button and it types the
// knob's reading, then Enter, as if you'd typed them: into a spreadsheet,
// each reading goes in the next row. A real Leonardo types into whichever
// window is in front, so open an empty one first.
#include <Keyboard.h>

const int BUTTON_PIN = 2;
const int KNOB_PIN = A0;

bool wasPressed = false;

void setup() {
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  Keyboard.begin();
}

void loop() {
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  if (pressed && !wasPressed) {
    int reading = analogRead(KNOB_PIN);   // 0 to 1023
    Keyboard.println(reading);            // its digits, then Enter
  }
  wasPressed = pressed;
  delay(10);   // a real button bounces for a few milliseconds
}
`,
  parts: [
    { id: 'button', kind: 'button', name: 'button', pins: { pin: '2' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'A0' }, value: 512 },
  ],
};

// Flowchart examples. Their Code tab starts with the code made from the flowchart for the board.

/** Any kind of block, without its id. */
type BlockFields = Block extends infer B ? (B extends Block ? Omit<B, 'id'> : never) : never;

let lastId = 0;
const block = (fields: BlockFields) => ({ id: `example-${++lastId}`, ...fields }) as Block;
const act = (partId: string, action: string, settings: Record<string, string> = {}) =>
  block({ type: 'partAction', partId, action, settings });
const wait = (milliseconds: string) => block({ type: 'delay', milliseconds });
const set = (variable: string, value: string) => block({ type: 'setVariable', variable, value });
const print = (text: string, newLine = true) => block({ type: 'print', text, newLine });

/** Green, yellow, red, again and again. */
export const TRAFFIC_LIGHT: Example = {
  id: 'traffic-light',
  name: 'Traffic light (flowchart)',
  boards: BOARD_IDS,
  parts: [
    { id: 'red', kind: 'led', name: 'red', pins: { pin: '4' }, variant: 'red' },
    { id: 'yellow', kind: 'led', name: 'yellow', pins: { pin: '3' }, variant: 'yellow' },
    { id: 'green', kind: 'led', name: 'green', pins: { pin: '2' }, variant: 'green' },
  ],
  flowchart: {
    variables: [],
    setup: [],
    loop: [
      act('green', 'on'),
      wait('3000'),
      act('green', 'off'),
      act('yellow', 'on'),
      wait('1000'),
      act('yellow', 'off'),
      act('red', 'on'),
      wait('3000'),
      act('red', 'off'),
    ],
  },
};

/**
 * Pressing the button rings a two-note bell and lights the porch lamp. Enki's tone() and the pin functions it uses
 * need more program memory and RAM than the PIC16F84A has.
 */
export const DOORBELL: Example = {
  id: 'doorbell',
  name: 'Doorbell (flowchart)',
  boards: BOARD_IDS.filter((id) => id !== 'pic16f84a'),
  parts: [
    { id: 'button', kind: 'button', name: 'button', pins: { pin: '2' } },
    { id: 'bell', kind: 'buzzer', name: 'bell', pins: { pin: '3' } },
    { id: 'lamp', kind: 'led', name: 'lamp', pins: { pin: '4' }, variant: 'yellow' },
  ],
  flowchart: {
    variables: [],
    setup: [],
    loop: [
      block({
        type: 'if',
        condition: 'button.pressed',
        then: [
          act('lamp', 'on'),
          act('bell', 'note', { frequency: '880', milliseconds: '300' }),
          act('bell', 'note', { frequency: '660', milliseconds: '500' }),
          act('lamp', 'off'),
        ],
        else: [],
      }),
    ],
  },
};

/** Each press of the button switches the lamp on or off, as a light switch does. */
export const LIGHT_SWITCH: Example = {
  id: 'light-switch',
  name: 'Light switch (flowchart)',
  boards: BOARD_IDS,
  parts: [
    { id: 'button', kind: 'button', name: 'button', pins: { pin: '2' } },
    { id: 'lamp', kind: 'led', name: 'lamp', pins: { pin: '4' }, variant: 'yellow' },
  ],
  flowchart: {
    variables: [
      { name: 'lampOn', type: 'boolean', initial: 'false' },
      { name: 'wasPressed', type: 'boolean', initial: 'false' },
    ],
    setup: [],
    loop: [
      // Switches when the button goes down, not every time round while it's held.
      block({ type: 'if', condition: 'button.pressed and not wasPressed', then: [set('lampOn', 'not lampOn')], else: [] }),
      set('wasPressed', 'button.pressed'),
      block({ type: 'if', condition: 'lampOn', then: [act('lamp', 'on')], else: [act('lamp', 'off')] }),
      // A real button bounces for a few milliseconds, which would switch it more than once.
      wait('20'),
    ],
  },
};

/** The knob sets the LED's brightness. Needs an A/D converter and PWM, which the PIC16F84A hasn't got. */
export const DIMMER: Example = {
  id: 'dimmer',
  name: 'Dimmer (flowchart)',
  boards: BOARD_IDS.filter((id) => id !== 'pic16f84a'),
  // The LED comes first, so on the ATtiny85, where neither pin has a place by number, it gets the first PWM pin.
  parts: [
    { id: 'lamp', kind: 'led', name: 'lamp', pins: { pin: '5' }, variant: 'white' },
    { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'A0' }, value: 512 },
  ],
  flowchart: {
    variables: [],
    setup: [],
    // position is 0 to 1023 and brightness 0 to 255.
    loop: [act('lamp', 'brightness', { level: 'knob.position / 4' })],
  },
};

/**
 * The lamp comes on while it's dark, as a night light does, and the light level shows in the serial monitor: set the
 * light on the sensor to try it. Needs an A/D converter, which the PIC16F84A hasn't got.
 */
export const NIGHT_LIGHT: Example = {
  id: 'night-light',
  name: 'Night light (flowchart)',
  boards: BOARD_IDS.filter((id) => id !== 'pic16f84a'),
  parts: [
    { id: 'light', kind: 'lightSensor', name: 'light', pins: { do: '2', ao: 'A0' }, value: 500 },
    { id: 'lamp', kind: 'led', name: 'lamp', pins: { pin: '4' }, variant: 'yellow' },
  ],
  flowchart: {
    variables: [],
    setup: [],
    loop: [
      // The sensor's DO goes HIGH below about 100 lux, where its comparator is set.
      block({ type: 'if', condition: 'light.dark', then: [act('lamp', 'on')], else: [act('lamp', 'off')] }),
      // 0 to 1023, higher in brighter light.
      print('"Light level: "', false),
      print('light.level'),
      wait('500'),
    ],
  },
};

/**
 * Hold the button to roll: the face counts 1 to 6 over and over, too fast to pick, and stops where it is when you let
 * go. The ATtiny85 hasn't the pins, and the PIC16F84A hasn't the RAM for Enki's seven-segment function.
 */
export const DICE: Example = {
  id: 'dice',
  name: 'Dice (flowchart)',
  boards: BOARD_IDS.filter((id) => id !== 'attiny85' && id !== 'pic16f84a'),
  parts: [
    { id: 'roll', kind: 'button', name: 'roll', pins: { pin: '2' } },
    {
      id: 'die',
      kind: 'sevenSegment',
      name: 'die',
      pins: { a: '3', b: '4', c: '5', d: '6', e: '7', f: '8', g: '9', dp: '10' },
      variant: 'cathode',
    },
  ],
  flowchart: {
    variables: [{ name: 'face', type: 'whole', initial: '1' }],
    setup: [],
    loop: [
      block({
        type: 'if',
        condition: 'roll.pressed',
        then: [set('face', 'face + 1'), block({ type: 'if', condition: 'face > 6', then: [set('face', '1')], else: [] })],
        else: [],
      }),
      act('die', 'show', { digit: 'face' }),
      wait('20'),
    ],
  },
};

/** Counts button presses and prints the count in the serial monitor. */
export const BUTTON_COUNTER: Example = {
  id: 'presses',
  name: 'Button counter (flowchart)',
  boards: BOARD_IDS.filter((id) => BOARDS[id].serial),
  parts: [{ id: 'button', kind: 'button', name: 'button', pins: { pin: '2' } }],
  flowchart: {
    variables: [
      { name: 'presses', type: 'whole', initial: '0' },
      { name: 'wasPressed', type: 'boolean', initial: 'false' },
    ],
    setup: [print('"Press the button."')],
    loop: [
      // Counts when the button goes down, not every time round while it's held.
      block({
        type: 'if',
        condition: 'button.pressed and not wasPressed',
        then: [set('presses', 'presses + 1'), print('"Presses: "', false), print('presses')],
        else: [],
      }),
      set('wasPressed', 'button.pressed'),
      // A real button bounces for a few milliseconds, which would count as more presses.
      wait('20'),
    ],
  },
};

/** The distance meter again, built from blocks. */
export const DISTANCE_FLOWCHART: Example = {
  id: 'distance-flowchart',
  name: 'Distance meter (flowchart)',
  // The ATtiny85's five pins just fit it, with the LCD on I2C.
  boards: [...ATMEGA_BOARDS, 'attiny85', 'pic16f877a', 'pic18f4550', 'pico'],
  parts: DISTANCE_METER.parts,
  flowchart: {
    variables: [{ name: 'cm', type: 'whole', initial: '0' }],
    setup: [act('lcd', 'print', { text: '"Distance:"', column: '0', row: '0' })],
    loop: [
      set('cm', 'sensor.distance'),
      act('lcd', 'print', { text: 'cm', column: '0', row: '1' }),
      // Spaces wipe out digits left over from a longer number.
      act('lcd', 'print', { text: '" cm    "', column: '', row: '' }),
      act('servo', 'turn', { angle: 'map(constrain(cm, 0, 200), 0, 200, 180, 0)' }),
      wait('100'),
    ],
  },
};

// The code examples in C for the PICs, written straight to the chip's registers as in a PIC course: Enki's library
// (enki.h), which code made from flowcharts uses, is left out. The PIC18F4550 writes outputs to its latches (LATB0),
// as a PIC18 course does: writing a PIC18's port reads its pins first.

/** The PIC18F4550, whose C differs from the PIC16s'. */
const isPic18 = (board: BoardId) => board === 'pic18f4550';

/** What C for `board` writes a pin or port's output to: itself (RB0, PORTB), or on the PIC18F4550 its latch (LATB0). */
const output = (board: BoardId, name: string) => (isPic18(board) ? name.replace(/^(PORT|R)/, 'LAT') : name);

/** The configuration on each PIC: what it sets, and the line that sets it. */
const PIC_CONFIG: Record<PicBoardId, string> = {
  pic16f877a: `// The configuration word: XT oscillator for the crystal, and the watchdog timer, brown-out reset and
// low-voltage programming off. Leave it out and the watchdog resets the chip every 2.3 seconds.
__code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF;`,
  pic16f84a: `// The configuration word: XT oscillator for the crystal, and the watchdog timer off. Leave it out and the
// watchdog resets the chip every 2.3 seconds.
__code unsigned int __at(_CONFIG) config = _XT_OSC & _WDT_OFF & _PWRTE_ON;`,
  pic18f4550: `// The configuration: XT oscillator for the crystal, and the watchdog timer, low-voltage programming, PORTB's
// analog inputs and the extended instruction set off. Leave it out and RB0 to RB4 start as analog inputs, which
// read 0, and the watchdog resets the chip every 2 minutes.
#pragma config FOSC = XT_XT, WDT = OFF, LVP = OFF, PBADEN = OFF, XINST = OFF`,
};

/** The start of a C program for a PIC: the chip's register header, delays, and its configuration. */
export function picHeader(board: PicBoardId): string {
  const header = `${board}.h`;
  return `#include <${header}>${' '.repeat(Math.max(1, 14 - header.length))}// the chip's registers: PORTB, TRISB, RB0 and so on
#include <delay.h>       // delay_ms and delay_us, timed for the board's 4 MHz crystal

${PIC_CONFIG[board]}
`;
}

/** The program the Code tab starts with on a PIC chip. */
export function picStarter(board: PicBoardId): string {
  const rb0 = output(board, 'RB0');
  return `// Blinks an LED on RB0 (pin ${board === 'pic16f84a' ? 6 : 33}) once a second.
${picHeader(board)}
void main(void) {
  TRISB0 = 0;  // RB0 is an output
  while (1) {
    ${rb0} = 1;${isPic18(board) ? '  // RB0\'s output latch' : ''}
    delay_ms(500);
    ${rb0} = 0;
    delay_ms(500);
  }
}
`;
}

/**
 * The starter project in C: the knob on AN0 dims the LED on RC2 (CCP1's PWM), and holding the button on RB0 plays
 * 440 Hz on the buzzer on RC1 (CCP2's PWM). Both PWMs run at Timer2's 440 Hz: PR2 = 141 with a 1:16 prescaler.
 */
export const PIC_STARTER: Example = {
  id: 'starter',
  name: 'Knob, LED and button',
  boards: ['pic16f877a', 'pic18f4550'],
  code: (board) => `// Turn the knob to dim the LED. Hold the button to play a note.
// The A/D converter reads the knob; the CCP modules make PWM for the LED and the buzzer.
${picHeader(board as PicBoardId)}
void main(void) {
  unsigned int knob, duty;
  nRBPU = 0;           // PORTB's pull-ups, for the button
  TRISC1 = 0;
  TRISC2 = 0;
  PR2 = 141;
  T2CON = 0x06;        // Timer2 on, prescaler 1:16
  CCP1CON = 0x0C;      // PWM
  CCP2CON = 0x0C;
${
    isPic18(board)
      ? `  ADCON1 = 0x0E;       // AN0 analog
  ADCON2 = 0x89;       // right justified, 2 TAD to acquire, FOSC/8
  ADCON0 = 0x01;       // AN0, A/D on`
      : `  ADCON1 = 0x8E;       // right justified, AN0 analog
  ADCON0 = 0x41;       // FOSC/8, AN0, A/D on`
  }
  while (1) {
    GO_DONE = 1;
    while (GO_DONE);
    knob = (ADRESH << 8) | ADRESL;
    // A full period is (PR2 + 1) × 4 = 568 steps of the duty cycle.
    duty = (unsigned long)knob * 568 / 1023;
    CCPR1L = duty >> 2;
    CCP1CON = 0x0C | ((duty & 3) << 4);
    CCPR2L = RB0 ? 0 : 71;  // the button reads 0 while pressed: half of 568 / 4
  }
}
`,
  parts: [
    { id: 'led', kind: 'led', name: 'led', pins: { pin: 'RC2' } },
    { id: 'button', kind: 'button', name: 'button', pins: { pin: 'RB0' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'RA0' }, value: 512 },
    { id: 'buzzer', kind: 'buzzer', name: 'buzzer', pins: { pin: 'RC1' } },
  ],
};

/**
 * I2C through the MSSP module, and an LCD on a PCF8574 backpack at 0x27, as LiquidCrystal_I2C drives it. The PIC18 calls
 * SSPCON SSPCON1.
 */
const picLcd = (board: BoardId) => `
#define LCD_ADDRESS 0x27
#define BACKLIGHT 0x08
#define ENABLE 0x04
#define RS 0x01

static void i2c_wait(void) {
  while ((SSPCON2 & 0x1F) || R_nW);
}

/** Writes one byte to the backpack's outputs: a whole I2C transfer. */
static void expander(unsigned char value) {
  i2c_wait();
  SEN = 1;
  i2c_wait();
  SSPBUF = LCD_ADDRESS << 1;
  i2c_wait();
  SSPBUF = value | BACKLIGHT;
  i2c_wait();
  PEN = 1;
}

/** Sends the high four bits of value to D4–D7, latched by a pulse on E. */
static void nibble(unsigned char value) {
  expander(value | ENABLE);
  expander(value & ~ENABLE);
}

static void lcd_send(unsigned char value, unsigned char mode) {
  nibble((value & 0xF0) | mode);
  nibble((value << 4) | mode);
}

static void lcd_init(void) {
  ${isPic18(board) ? 'SSPCON1 = 0x28; ' : 'SSPCON = 0x28;  '}// I2C master
  SSPADD = 9;     // 100 kHz at 4 MHz
  delay_ms(50);
  nibble(0x30);
  delay_ms(5);
  nibble(0x30);
  delay_us(150);
  nibble(0x30);
  nibble(0x20);       // 4-bit mode
  lcd_send(0x28, 0);  // two lines
  lcd_send(0x0C, 0);  // display on
  lcd_send(0x01, 0);  // clear
  delay_ms(2);
  lcd_send(0x06, 0);  // left to right
}

static void lcd_print(const char *text) {
  while (*text) lcd_send(*text++, RS);
}

static void lcd_number(unsigned int number) {
  char digits[5];
  unsigned char count = 0;
  do {
    digits[count++] = '0' + number % 10;
    number /= 10;
  } while (number);
  while (count) lcd_send(digits[--count], RS);
}
`;

/**
 * The distance meter in C: the ultrasonic sensor (TRIG on RB4, ECHO on RB5) measures with Timer1, which counts
 * microseconds at 4 MHz; the LCD shows the distance, and the servo on RB3 turns further the closer something is.
 */
export const PIC_DISTANCE_METER: Example = {
  id: 'distance',
  name: 'Distance meter',
  boards: ['pic16f877a', 'pic18f4550'],
  code: (board) => `// Measures distance with an ultrasonic sensor and shows it on the LCD.
// The servo turns further the closer something is.
${picHeader(board as PicBoardId)}${picLcd(board)}
static unsigned int distance_cm(void) {
  ${output(board, 'RB4')} = 1;
  delay_us(10);
  ${output(board, 'RB4')} = 0;
  while (!RB5);
  TMR1H = 0;
  TMR1L = 0;
  TMR1ON = 1;
  while (RB5);
  TMR1ON = 0;
  return ((TMR1H << 8) | TMR1L) / 58;  // 58 µs per centimetre
}

/** One pulse to the servo: 544 µs is 0°, 2400 µs is 180°, as in Arduino's Servo library. */
static void servo_pulse(unsigned char angle) {
  unsigned int micros = 544 + (unsigned long)angle * 1856 / 180;
  ${output(board, 'RB3')} = 1;
  delay_us(micros);
  ${output(board, 'RB3')} = 0;
}

void main(void) {
  unsigned int cm;
  unsigned char angle;
  TRISB3 = 0;
  TRISB4 = 0;
  lcd_init();
  lcd_print("Distance:");
  while (1) {
    cm = distance_cm();
    if (cm > 200) cm = 200;
    lcd_send(0xC0, 0);  // the second line
    lcd_number(cm);
    lcd_print(" cm    ");
    // In a variable of its own: SDCC 4.5.0 crashes on this expression as an argument.
    angle = (200 - cm) * 9 / 10;
    servo_pulse(angle);
    delay_ms(20);
  }
}
`,
  parts: [
    { id: 'sensor', kind: 'ultrasonic', name: 'sensor', pins: { trig: 'RB4', echo: 'RB5' }, value: 120 },
    { id: 'servo', kind: 'servo', name: 'pointer', pins: { signal: 'RB3' } },
    { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' },
  ],
};

/** The counter in C: 0 to 9 on a seven-segment display on PORTB, one digit a second. Every PIC has PORTB. */
export const PIC_COUNTER: Example = {
  id: 'counter',
  name: 'Seven-segment counter',
  boards: ['pic16f877a', 'pic16f84a', 'pic18f4550'],
  code: (board) => `// Counts from 0 to 9 on a seven-segment display, one step per second.
${picHeader(board as PicBoardId)}
// Which segments light for each digit: bit 0 is A on RB0, bit 1 is B on RB1, and so on.
static __code const unsigned char DIGITS[10] = {
  0b0111111,  // 0
  0b0000110,  // 1
  0b1011011,  // 2
  0b1001111,  // 3
  0b1100110,  // 4
  0b1101101,  // 5
  0b1111101,  // 6
  0b0000111,  // 7
  0b1111111,  // 8
  0b1101111,  // 9
};

void main(void) {
  unsigned char digit = 0;
  TRISB = 0;  // all of PORTB is outputs
  while (1) {
    ${output(board, 'PORTB')} = DIGITS[digit];  // one write sets all seven segments
    delay_ms(1000);
    digit = digit == 9 ? 0 : digit + 1;
  }
}
`,
  parts: [
    {
      id: 'display',
      kind: 'sevenSegment',
      name: 'display',
      pins: { a: 'RB0', b: 'RB1', c: 'RB2', d: 'RB3', e: 'RB4', f: 'RB5', g: 'RB6', dp: 'RB7' },
      variant: 'cathode',
    },
  ],
};

/** MicroPython's blink: the Pico's own LED and one on GP15, with what they do printed. */
export const PICO_BLINK: Example = {
  id: 'pico-blink',
  name: 'Blink',
  boards: ['pico'],
  code: () => `# Blink the Pico's own LED, and an LED on GP15, once a second.
from machine import Pin
import time

led = Pin("LED", Pin.OUT)   # the LED on the Pico itself (GP25)
lamp = Pin(15, Pin.OUT)     # an LED wired to GP15

while True:
    led.toggle()
    lamp.value(led.value())
    print("on" if led.value() else "off")
    time.sleep(0.5)
`,
  parts: [{ id: 'lamp', kind: 'led', name: 'lamp', pins: { pin: 'GP15' } }],
};

/**
 * The starter project in MicroPython: the knob on GP26 dims the LED on GP6, and holding the button on GP2 plays 440 Hz
 * on the buzzer on GP8. The LED and the buzzer are in different PWM slices, so each keeps its own frequency.
 */
export const PICO_STARTER: Example = {
  id: 'starter',
  name: 'Knob, LED and button',
  boards: ['pico'],
  code: () => `# Turn the knob to dim the LED. Hold the button to play a note.
from machine import ADC, PWM, Pin
import time

led = PWM(Pin(6), freq=1000, duty_u16=0)     # PWM dims the LED
button = Pin(2, Pin.IN, Pin.PULL_UP)         # reads 0 while pressed
knob = ADC(26)                               # GP26 is ADC0
buzzer = PWM(Pin(8), freq=440, duty_u16=0)   # silent until the button is pressed

was_pressed = False
while True:
    led.duty_u16(knob.read_u16())   # both 0 to 65535

    pressed = button.value() == 0
    if pressed and not was_pressed:
        buzzer.duty_u16(32768)      # on half the time: a 440 Hz note
    if not pressed and was_pressed:
        buzzer.duty_u16(0)
    was_pressed = pressed
    time.sleep_ms(10)               # check 100 times a second
`,
  parts: [
    { id: 'led', kind: 'led', name: 'led', pins: { pin: 'GP6' } },
    { id: 'button', kind: 'button', name: 'button', pins: { pin: 'GP2' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'GP26' }, value: 512 },
    { id: 'buzzer', kind: 'buzzer', name: 'buzzer', pins: { pin: 'GP8' } },
  ],
};

/**
 * The distance meter in MicroPython, with Enki's LCD module (src/sim/pico/python/lcd.py): the ultrasonic sensor on GP9
 * and GP10, the servo on GP6, and the LCD on I2C(0).
 */
export const PICO_DISTANCE_METER: Example = {
  id: 'distance',
  name: 'Distance meter',
  boards: ['pico'],
  code: () => `# Measures distance with an ultrasonic sensor and shows it on the LCD.
# The servo turns further the closer something is.
from machine import I2C, PWM, Pin, time_pulse_us
import time
from lcd import LCD   # Enki's LCD module, beside main.py

trig = Pin(9, Pin.OUT, value=0)
echo = Pin(10, Pin.IN)
pointer = PWM(Pin(6), freq=50)   # a servo wants a pulse 50 times a second
lcd = LCD(I2C(0), 0x27)          # I2C(0): SDA on GP4, SCL on GP5


def read_distance_cm():
    # A 10 microsecond pulse on TRIG starts a measurement.
    trig.value(1)
    time.sleep_us(10)
    trig.value(0)
    # ECHO stays high for 58 microseconds per centimetre. Below 0 means no echo.
    echo_us = time_pulse_us(echo, 1, 30000)
    return max(echo_us, 0) // 58


def point_at(degrees):
    # 544 microseconds is 0 degrees and 2400 is 180, as in Arduino's Servo library.
    pointer.duty_ns((544 + degrees * 1856 // 180) * 1000)


lcd.print("Distance:")
while True:
    cm = read_distance_cm()
    lcd.set_cursor(0, 1)
    lcd.print(str(cm) + " cm    ")   # spaces wipe out leftover digits
    point_at(180 - min(cm, 200) * 180 // 200)
    time.sleep_ms(100)
`,
  parts: [
    { id: 'sensor', kind: 'ultrasonic', name: 'sensor', pins: { trig: 'GP9', echo: 'GP10' }, value: 120 },
    { id: 'servo', kind: 'servo', name: 'pointer', pins: { signal: 'GP6' } },
    { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' },
  ],
};

/** The counter in MicroPython: 0 to 9 on a seven-segment display on GP2 to GP8, one digit a second. */
export const PICO_COUNTER: Example = {
  id: 'counter',
  name: 'Seven-segment counter',
  boards: ['pico'],
  code: () => `# Counts from 0 to 9 on a seven-segment display, one step per second.
from machine import Pin
import time

# Pins for segments A, B, C, D, E, F, G.
segments = [Pin(n, Pin.OUT) for n in (2, 3, 4, 5, 6, 7, 8)]

# Which segments light for each digit: bit 0 is A, bit 1 is B, and so on.
DIGITS = [
    0b0111111,  # 0
    0b0000110,  # 1
    0b1011011,  # 2
    0b1001111,  # 3
    0b1100110,  # 4
    0b1101101,  # 5
    0b1111101,  # 6
    0b0000111,  # 7
    0b1111111,  # 8
    0b1101111,  # 9
]

while True:
    for digit in range(10):
        for segment, pin in enumerate(segments):
            pin.value(DIGITS[digit] >> segment & 1)
        time.sleep(1)
`,
  parts: [
    {
      id: 'display',
      kind: 'sevenSegment',
      name: 'display',
      pins: { a: 'GP2', b: 'GP3', c: 'GP4', d: 'GP5', e: 'GP6', f: 'GP7', g: 'GP8', dp: 'GP9' },
      variant: 'cathode',
    },
  ],
};

export const EXAMPLES: Example[] = [
  TRAFFIC_LIGHT,
  LIGHT_SWITCH,
  DOORBELL,
  DIMMER,
  NIGHT_LIGHT,
  DICE,
  BUTTON_COUNTER,
  DISTANCE_FLOWCHART,
  STARTER,
  DISTANCE_METER,
  COUNTER,
  TYPING,
  PIC_STARTER,
  PIC_DISTANCE_METER,
  PIC_COUNTER,
  PICO_BLINK,
  PICO_STARTER,
  PICO_DISTANCE_METER,
  PICO_COUNTER,
];
