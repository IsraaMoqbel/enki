import { describe, expect, test } from 'vitest';
import { BOARDS } from '../sim/boards';
import { timerClashes } from './timerClashes';

// Roadmap week 59: typed code is told when tone() or a servo takes the timer of a pin it dims, as flowcharts are.

const lines = (source: string, board = BOARDS.uno) =>
  timerClashes(source, [], board).map(({ line, column, message }) => ({ line, column, message }));

describe('analogWrite on a pin whose timer is taken', () => {
  test('tone() takes timer 2 from pins 3 and 11 on the Uno, and the warning is at the analogWrite', () => {
    const warnings = timerClashes(
      `void setup() {
  tone(8, 440);
  analogWrite(3, 128);
  analogWrite(5, 128);
    analogWrite(11, 64);
}
void loop() {}
`,
      [],
      BOARDS.uno,
    );
    expect(warnings).toEqual([
      {
        line: 3,
        column: 3,
        severity: 'warning',
        message:
          'On the Arduino Uno, tone() and analogWrite on pin 3 both need timer 2, so the pin doesn’t dim while a tone ' +
          'plays. Use another ~ pin.',
      },
      expect.objectContaining({ line: 5, column: 5 }),
    ]);
  });

  test('a servo, once attached, takes timer 1 from pins 9 and 10, named by #define or a constant', () => {
    const warnings = lines(`#include <Servo.h>
#define LED 9
const int OTHER_LED = 10;
const byte DIM = 6;
int ledPin = LED;
Servo arm;
void setup() {
  arm.attach(7);
  analogWrite(LED, 100);
  analogWrite(OTHER_LED, 100);
  analogWrite(DIM, 100);
  analogWrite(ledPin, 50);
}
void loop() {}
`);
    expect(warnings.map(({ line }) => line)).toEqual([9, 10, 12]);
    expect(warnings[0].message).toBe(
      'On the Arduino Uno, the Servo library and analogWrite on pin 9 both need timer 1, so the pin doesn’t dim once a ' +
        'servo is attached. Use another ~ pin.',
    );
  });

  test('a servo that’s never attached, a tone in a comment or a string, and noTone take nothing', () => {
    expect(
      lines(`#include <Servo.h>
Servo arm;
// tone(8, 440);
/* tone(8, 440); */
const char *help = "tone(8, 440)";
void setup() { noTone(8); analogWrite(9, 1); analogWrite(3, 1); }
void loop() {}
`),
    ).toEqual([]);
  });

  test('each board’s own timers: the Mega’s, the Leonardo’s, the ATtiny85’s and a bare ATmega328P’s', () => {
    const sketch = (pins: string[]) =>
      `#include <Servo.h>\nServo s[2];\nvoid setup() { s[0].attach(2); tone(7, 440);\n${pins
        .map((pin) => `analogWrite(${pin}, 1);`)
        .join('\n')}\n}\n`;
    const warned = (board: keyof typeof BOARDS, pins: string[]) =>
      lines(sketch(pins), BOARDS[board]).map(({ line }) => pins[line - 4]);
    expect(warned('mega', ['9', '10', '44', '45', '46', '3', '11'])).toEqual(['9', '10', '44', '45', '46']);
    expect(warned('leonardo', ['5', '9', '10', '3', '6', '13'])).toEqual(['5', '9', '10']);
    expect(warned('attiny85', ['0', '1', '4'])).toEqual(['1', '4']);
    expect(warned('atmega328p', ['3', '11', '9', '10', '5', '6'])).toEqual(['3', '11', '9', '10']);
    expect(lines(sketch(['1']), BOARDS.attiny85)[0].message).toContain('on pin 1 (PB1) both need timer 1');
    expect(lines(sketch(['9']), BOARDS.atmega328p)[0].message).toMatch(/^On the ATmega328P, the Servo library .* pin 9 \(PB1\)/);
  });

  test('a file of the user’s own gets the warnings for its own analogWrites', () => {
    const files = [{ name: 'lights.cpp', text: '#include <Arduino.h>\nvoid dim() {\n  analogWrite(11, 7);\n}\n' }];
    expect(timerClashes('void setup() { tone(8, 440); }\nvoid loop() {}\n', files, BOARDS.uno)).toEqual([
      expect.objectContaining({ file: 'lights.cpp', line: 3, column: 3 }),
    ]);
  });

  test('the PICs and the Pico have no such warnings', () => {
    for (const board of [BOARDS.pic16f877a, BOARDS.pico]) expect(timerClashes('tone(8, 440); analogWrite(3, 1);', [], board)).toEqual([]);
  });
});
