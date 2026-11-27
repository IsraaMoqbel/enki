import { describe, expect, test } from 'vitest';
import { exampleOn, examplesFor } from '../examples/examples';
import { BOARDS } from '../sim/boards';
import { pwmClashes } from './pwmClashes';

// Roadmap week 67: MicroPython on the Pico is told when two PWM outputs can't have their own frequencies, as
// flowcharts are.

const warnings = (source: string, files: { name: string; text: string }[] = []) =>
  pwmClashes(source, files, BOARDS.pico).map(({ file, line, column, message }) => ({ file, line, column, message }));

describe('PWM outputs on the Pico that can’t have their own frequencies', () => {
  test('a tone on GP8 and a servo on GP9 share slice 4, and both are warned', () => {
    const source = `from machine import Pin, PWM
import time

buzzer = PWM(Pin(8), freq=440, duty_u16=0)
servo = PWM(Pin(9), freq=50, duty_ns=1_500_000)

for note in (262, 330, 392):
    buzzer.freq(note)
    buzzer.duty_u16(32768)
    time.sleep_ms(200)
`;
    const share = (pins: string, names: string) =>
      `On the Pico, ${pins} share a PWM slice, which has one frequency, so ${names} can’t have their own. Move one ` +
      'of them off GP8 and GP9.';
    expect(warnings(source)).toEqual([
      { file: undefined, line: 4, column: 1, message: share('GP8 and GP9', 'buzzer and servo') },
      { file: undefined, line: 5, column: 1, message: share('GP9 and GP8', 'servo and buzzer') },
    ]);
  });

  test('two outputs of a slice at the same one frequency, such as two dimmed LEDs, are fine', () => {
    const source = 'from machine import Pin, PWM\nred = PWM(Pin(10), freq=1000)\ngreen = PWM(Pin(11))\ngreen.freq(1000)';
    expect(warnings(source)).toEqual([]);
  });

  test('pins in other slices are fine, whatever their frequencies', () => {
    const source = 'buzzer = PWM(Pin(8), freq=440)\nservo = PWM(Pin(10), freq=50)';
    expect(warnings(source)).toEqual([]);
  });

  test('pins as "GPn" and names for them, machine.PWM, and outputs in a file of the user’s own', () => {
    const source = [
      'import machine',
      'from motors import arm',
      'SPEAKER = const(2)',
      'speaker = machine.PWM(machine.Pin(SPEAKER))',
      'speaker.freq(440)',
    ].join('\n');
    const files = [{ name: 'motors.py', text: 'from machine import Pin, PWM\nARM_PIN = "GP3"\narm = PWM(Pin(ARM_PIN), freq=50)' }];
    expect(warnings(source, files).map(({ file, line }) => ({ file, line }))).toEqual([
      { file: undefined, line: 4 },
      { file: 'motors.py', line: 3 },
    ]);
  });

  test('GPn and GPn+16 are one output, so even at one frequency they can’t both be used', () => {
    const source = 'a = PWM(Pin(4), freq=1000)\nb = PWM(Pin(20), freq=1000)';
    expect(warnings(source).map(({ message }) => message)).toEqual([
      'On the Pico, GP4 and GP20 are one PWM output, so a and b can’t both use it. Move one of them to another pin.',
      'On the Pico, GP20 and GP4 are one PWM output, so b and a can’t both use it. Move one of them to another pin.',
    ]);
  });

  test('outputs in comments aren’t read, and other boards aren’t warned', () => {
    expect(warnings('buzzer = PWM(Pin(8), freq=440)\n# servo = PWM(Pin(9), freq=50)')).toEqual([]);
    expect(pwmClashes('buzzer = PWM(Pin(8), freq=440)\nservo = PWM(Pin(9), freq=50)', [], BOARDS.uno)).toEqual([]);
  });
});

test('none of the Pico’s examples is warned', () => {
  for (const example of examplesFor('pico')) {
    const { code } = exampleOn(example, BOARDS.pico);
    expect(pwmClashes(code, [], BOARDS.pico), example.name).toEqual([]);
  }
});
