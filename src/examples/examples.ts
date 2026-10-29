import type { PicBoardId } from '../../shared/compileApi';
import { generateArduino } from '../flowchart/codegen';
import type { Block, Flowchart } from '../flowchart/model';
import type { PartConfig } from '../parts/types';

export interface Example {
  id: string;
  name: string;
  sketch: string;
  /** Examples with a flowchart open on the Flowchart tab. */
  flowchart?: Flowchart;
  /** Parts on pins that every board has. */
  parts: PartConfig[];
}

/** A knob dims an LED and a button plays a note. */
export const STARTER: Example = {
  id: 'starter',
  name: 'Knob, LED and button',
  sketch: `// Turn the knob to dim the LED. Hold the button to play a note.
const int LED_PIN = 5;      // a ~ (PWM) pin, so analogWrite can dim it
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
    { id: 'led', kind: 'led', name: 'led', pins: { pin: '5' } },
    { id: 'button', kind: 'button', name: 'button', pins: { pin: '2' } },
    { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'A0' }, value: 512 },
    { id: 'buzzer', kind: 'buzzer', name: 'buzzer', pins: { pin: '8' } },
  ],
};

/** An ultrasonic sensor measures distance; the LCD shows it and a servo points at it. */
export const DISTANCE_METER: Example = {
  id: 'distance',
  name: 'Distance meter',
  sketch: `// Measures distance with an ultrasonic sensor and shows it on the LCD.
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
  sketch: `// Counts from 0 to 9 on a seven-segment display, one step per second.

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

// Flowchart examples. Their Code tab starts with the code made from the flowchart.

/** Any kind of block, without its id. */
type BlockFields = Block extends infer B ? (B extends Block ? Omit<B, 'id'> : never) : never;

let lastId = 0;
const block = (fields: BlockFields) => ({ id: `example-${++lastId}`, ...fields }) as Block;
const act = (partId: string, action: string, settings: Record<string, string> = {}) =>
  block({ type: 'partAction', partId, action, settings });
const wait = (milliseconds: string) => block({ type: 'delay', milliseconds });

function flowchartExample(fields: Omit<Example, 'sketch'> & { flowchart: Flowchart }): Example {
  return { ...fields, sketch: generateArduino(fields.flowchart, fields.parts).code };
}

/** Green, yellow, red, again and again. */
export const TRAFFIC_LIGHT = flowchartExample({
  id: 'traffic-light',
  name: 'Traffic light (flowchart)',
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
});

/** The distance meter again, built from blocks. */
export const DISTANCE_FLOWCHART = flowchartExample({
  id: 'distance-flowchart',
  name: 'Distance meter (flowchart)',
  parts: DISTANCE_METER.parts,
  flowchart: {
    variables: [{ name: 'cm', type: 'whole', initial: '0' }],
    setup: [act('lcd', 'print', { text: '"Distance:"', column: '0', row: '0' })],
    loop: [
      block({ type: 'setVariable', variable: 'cm', value: 'sensor.distance' }),
      act('lcd', 'print', { text: 'cm', column: '0', row: '1' }),
      // Spaces wipe out digits left over from a longer number.
      act('lcd', 'print', { text: '" cm    "', column: '', row: '' }),
      act('servo', 'turn', { angle: 'map(constrain(cm, 0, 200), 0, 200, 180, 0)' }),
      wait('100'),
    ],
  },
});

export const EXAMPLES: Example[] = [TRAFFIC_LIGHT, STARTER, DISTANCE_METER, DISTANCE_FLOWCHART, COUNTER];

/** The program the Code tab starts with on a PIC chip: C for SDCC, with Enki's register header and delays. */
export function picStarter(board: PicBoardId): string {
  const [header, pin, settings, config] =
    board === 'pic16f84a'
      ? [
          'pic16f84a.h',
          '6',
          'and the watchdog timer off. Leave it out and the\n// watchdog resets the chip every 2.3 seconds.',
          '_XT_OSC & _WDT_OFF & _PWRTE_ON',
        ]
      : [
          'pic16f877a.h',
          '33',
          'and the watchdog timer, brown-out reset and\n// low-voltage programming off. Leave it out and the watchdog resets the chip every 2.3 seconds.',
          '_XT_OSC & _WDT_OFF & _PWRTE_ON & _BOREN_OFF & _LVP_OFF',
        ];
  return `// Blinks an LED on RB0 (pin ${pin}) once a second.
#include <${header}>${' '.repeat(Math.max(1, 14 - header.length))}// the chip's registers: PORTB, TRISB, RB0 and so on
#include <delay.h>       // delay_ms and delay_us, timed for the board's 4 MHz crystal

// The configuration word: XT oscillator for the crystal, ${settings}
__code unsigned int __at(_CONFIG) config = ${config};

void main(void) {
  TRISB0 = 0;  // RB0 is an output
  while (1) {
    RB0 = 1;
    delay_ms(500);
    RB0 = 0;
    delay_ms(500);
  }
}
`;
}

export const PIC_STARTER = picStarter('pic16f877a');
