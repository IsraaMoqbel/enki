import { beforeAll, describe, expect, test } from 'vitest';
import type { LcdScreen } from '../../parts/hd44780';
import type { PartConfig } from '../../parts/types';
import { BOARDS } from '../boards';
import { Circuit } from '../circuit';
import { pythonProgramHex, type LittleFsModule } from './flash';
import { loadPicoForTests } from './testAssets';
import { programError } from './traceback';

// Roadmap week 44: the Phase 1 parts on the Pico, driven by MicroPython.

let littlefs: LittleFsModule;
beforeAll(async () => {
  littlefs = await loadPicoForTests();
});

/** `main` running on a Pico with `parts`, and what it has printed. */
function circuit(main: string, parts: PartConfig[]) {
  const running = new Circuit(BOARDS.pico.create(pythonProgramHex(littlefs, main)), parts);
  let output = '';
  running.board.onSerialOutput((byte) => (output += String.fromCharCode(byte)));
  return { running, output: () => output.replaceAll('\r', '') };
}

/** What the parts show after `seconds` more, measured over the second half so a change in the first doesn't blur it. */
function settle(running: Circuit, seconds = 0.1) {
  running.board.run(seconds / 2);
  running.readOutputs();
  running.board.run(seconds / 2);
  return running.readOutputs();
}

// Which segments light for each digit on a seven-segment display: bit 0 is A.
const SEGMENTS = [0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110, 0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111];

function digitShown(shares: number[]): number | undefined {
  const lit = shares.slice(0, 7).reduce((bits, share, segment) => bits | (share > 0.5 ? 1 << segment : 0), 0);
  const digit = SEGMENTS.indexOf(lit);
  return digit < 0 ? undefined : digit;
}

function lcdText(running: Circuit, id: string): [string, string] {
  const text = String.fromCharCode(...(running.readOutputs().get(id) as LcdScreen).characters);
  return [text.slice(0, 16), text.slice(16)];
}

describe('the Phase 1 parts on the Pico', () => {
  test('a knob dims an LED and turns a servo, a button plays a note and counts on a display, an LCD shows a distance', () => {
    const { running, output } = circuit(
      `from machine import ADC, I2C, PWM, Pin, time_pulse_us
import time
from lcd import LCD

# The knob dims the LED and turns the servo, the button plays a note, the LCD shows the distance, and the display
# counts the presses.
SEGMENTS = [Pin(n, Pin.OUT) for n in (0, 1, 6, 10, 11, 12, 16, 17)]  # a to g, then dp
DIGITS = [0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F]

knob = ADC(26)
led = PWM(Pin(13), freq=1000, duty_u16=0)
servo = PWM(Pin(9), freq=50, duty_u16=0)
buzzer = PWM(Pin(18), freq=440, duty_u16=0)  # not GP8: it shares GP9's PWM slice, so the servo's frequency
button = Pin(7, Pin.IN, Pin.PULL_UP)
trig = Pin(14, Pin.OUT, value=0)
echo = Pin(15, Pin.IN)
lcd = LCD(I2C(0), 0x27)

presses = 0
was_pressed = False
while True:
    position = knob.read_u16()
    led.duty_u16(position)
    servo.duty_ns(544_000 + position * 1_856_000 // 65535)  # 0 to 180 degrees

    pressed = button.value() == 0
    if pressed and not was_pressed:
        presses += 1
        buzzer.duty_u16(32768)
    if not pressed and was_pressed:
        buzzer.duty_u16(0)
    was_pressed = pressed
    for bit, segment in enumerate(SEGMENTS):
        segment.value(DIGITS[presses % 10] >> bit & 1)

    trig.value(1)
    time.sleep_us(10)
    trig.value(0)
    cm = time_pulse_us(echo, 1, 30000) // 58
    lcd.set_cursor(0, 0)
    lcd.print(str(cm) + " cm   ")
    time.sleep_ms(20)
`,
      [
        { id: 'led', kind: 'led', name: 'led', pins: { pin: 'GP13' } },
        { id: 'knob', kind: 'potentiometer', name: 'knob', pins: { pin: 'GP26' }, value: 0 },
        { id: 'button', kind: 'button', name: 'button', pins: { pin: 'GP7' } },
        { id: 'buzzer', kind: 'buzzer', name: 'buzzer', pins: { pin: 'GP18' } },
        { id: 'servo', kind: 'servo', name: 'servo', pins: { signal: 'GP9' } },
        { id: 'sensor', kind: 'ultrasonic', name: 'sensor', pins: { trig: 'GP14', echo: 'GP15' }, value: 120 },
        {
          id: 'display',
          kind: 'sevenSegment',
          name: 'display',
          pins: { a: 'GP0', b: 'GP1', c: 'GP6', d: 'GP10', e: 'GP11', f: 'GP12', g: 'GP16', dp: 'GP17' },
          variant: 'cathode',
        },
        { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' },
      ],
    );
    running.board.run(0.5);
    expect(programError(output())).toBeNull();

    for (const [knob, brightness, angle] of [[0, 0, 0], [256, 0.25, 45], [768, 0.75, 135], [1023, 1, 180]]) {
      running.setInput('knob', knob);
      const outputs = settle(running);
      expect(outputs.get('led'), `brightness with the knob at ${knob}`).toBeCloseTo(brightness, 1);
      expect(Math.abs((outputs.get('servo') as number) - angle), `servo with the knob at ${knob}`).toBeLessThanOrEqual(2);
    }
    for (const cm of [120, 30]) {
      running.setInput('sensor', cm);
      running.board.run(0.2);
      const [shown] = lcdText(running, 'lcd');
      expect(Math.abs(Number(/^(\d+) cm/.exec(shown)?.[1]) - cm), `LCD shows "${shown}" for ${cm} cm`).toBeLessThanOrEqual(2);
    }
    expect(settle(running).get('buzzer')).toBe(0);
    expect(digitShown(settle(running).get('display') as number[])).toBe(0);
    for (const presses of [1, 2]) {
      running.setInput('button', 1);
      expect(settle(running).get('buzzer')).toBeCloseTo(440, 0);
      running.setInput('button', 0);
      expect(settle(running).get('buzzer')).toBe(0);
      expect(digitShown(settle(running).get('display') as number[])).toBe(presses);
    }
  });

  test('an LCD wired to six pins, and a button wired to 5 V with its own pull-down', () => {
    const { running, output } = circuit(
      `from machine import Pin
import time
from lcd import LCD

lcd = LCD(rs=12, e=11, d4=5, d5=4, d6=3, d7=2)
button = Pin(7, Pin.IN)
lcd.print("Hello, Pico")
while True:
    lcd.set_cursor(0, 1)
    lcd.print("pressed " if button.value() else "released")
    time.sleep_ms(20)
`,
      [
        { id: 'lcd', kind: 'lcd', name: 'lcd', pins: { rs: 'GP12', e: 'GP11', d4: 'GP5', d5: 'GP4', d6: 'GP3', d7: 'GP2' }, variant: 'pins' },
        { id: 'button', kind: 'button', name: 'button', pins: { pin: 'GP7' }, variant: '5v' },
      ],
    );
    running.board.run(0.5);
    expect(programError(output())).toBeNull();
    expect(lcdText(running, 'lcd')).toEqual(['Hello, Pico     ', 'released        ']);
    running.setInput('button', 1);
    running.board.run(0.1);
    expect(lcdText(running, 'lcd')[1]).toBe('pressed         ');
  });

  test('an LCD on I2C answers only on the pins it’s wired to, GP4 and GP5', () => {
    const lcd: PartConfig = { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' };
    expect(BOARDS.pico.i2c).toEqual({ sda: 'GP4', scl: 'GP5' });
    const wrong = circuit('from machine import I2C, Pin\nprint(I2C(0, sda=Pin(0), scl=Pin(1)).scan())\n', [lcd]);
    const right = circuit('from machine import I2C, Pin\nprint(I2C(0, sda=Pin(4), scl=Pin(5)).scan())\n', [lcd]);
    wrong.running.board.run(0.3);
    right.running.board.run(0.3);
    expect(wrong.output()).toMatch(/^\[\]\n/);
    expect(right.output()).toMatch(/^\[39\]\n/);
  });

  // Roadmap week 51: the I2C bus answers data sent a bit at a time, as the ATtiny85's USI sends it.
  test('an LCD on I2C shows what SoftI2C sends it on GP4 and GP5', () => {
    const lcd: PartConfig = { id: 'lcd', kind: 'lcd', name: 'lcd', pins: {}, variant: '0x27' };
    const main = `from machine import SoftI2C, Pin
from lcd import LCD

lcd = LCD(SoftI2C(sda=Pin(4), scl=Pin(5)), 0x27)
lcd.print("soft")
`;
    const { running, output } = circuit(main, [lcd]);
    running.board.run(1);
    expect(output()).not.toMatch(/Traceback/);
    expect(lcdText(running, 'lcd')).toEqual(['soft            ', '                ']);
  });
});
