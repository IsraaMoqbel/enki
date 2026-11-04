import { beforeAll, describe, expect, test } from 'vitest';
import { BOARDS } from '../boards';
import { pythonProgramHex, type LittleFsModule } from './flash';
import { PICO_LED, type PicoBoard } from './picoBoard';
import { loadPicoForTests } from './testAssets';
import { programError } from './traceback';

let littlefs: LittleFsModule;
beforeAll(async () => {
  littlefs = await loadPicoForTests();
});

/** A Pico running `main` as main.py, and what it has sent to the computer so far. */
function runPython(main: string) {
  const board = BOARDS.pico.create(pythonProgramHex(littlefs, main)) as PicoBoard;
  let output = '';
  board.onSerialOutput((byte) => (output += String.fromCharCode(byte)));
  return { board, output: () => output.replaceAll('\r', '') };
}

describe('the Pico running MicroPython', () => {
  test('main.py blinks the LED on GP25 on time, and reads back what it drives', () => {
    const { board, output } = runPython(`from machine import Pin
import time
led = Pin(25, Pin.OUT)
while True:
    led.toggle()
    print(led.value())
    time.sleep_ms(250)
`);
    const changes: number[] = [];
    board.watch(PICO_LED, (level) => level !== 'input' && changes.push(board.timeSeconds));
    board.run(2);
    expect(board.level(PICO_LED)).not.toBe('input');
    const gaps = changes.slice(2).map((time, index) => time - changes[index + 1]);
    expect(gaps.length).toBeGreaterThanOrEqual(5);
    for (const gap of gaps) expect(gap).toBeCloseTo(0.25, 2);
    expect(output()).toMatch(/^1\n0\n1\n0\n1\n0\n/);
  });

  test('a minute of sleeping takes little time to simulate', () => {
    const { board } = runPython('import time\ntime.sleep(60)\n');
    const start = performance.now();
    board.run(60);
    expect(board.timeSeconds).toBeCloseTo(60, 6);
    expect(performance.now() - start).toBeLessThan(5000);
  });

  test('print() reaches the computer, and a line typed at the prompt runs', () => {
    const { board, output } = runPython('print("hello from main.py")\n');
    board.run(0.5);
    expect(output()).toContain('hello from main.py\n');
    expect(output()).toMatch(/MicroPython v1\.29\.0 .*Raspberry Pi Pico.*\n.*\n>>> $/);
    board.sendSerial('print(6 * 7)\r');
    board.run(0.1);
    expect(output()).toMatch(/>>> print\(6 \* 7\)\n42\n>>> $/);
  });

  test('a button on GP15 reads its pull-up until pressed', () => {
    const { board, output } = runPython(`from machine import Pin
import time
button = Pin(15, Pin.IN, Pin.PULL_UP)
while True:
    print(button.value())
    time.sleep_ms(100)
`);
    board.run(0.35);
    board.drive('GP15', false);
    board.run(0.3);
    board.drive('GP15', null);
    board.run(0.3);
    const values = output().split('\n').filter((line) => line === '0' || line === '1');
    expect(values.join('')).toMatch(/^1+0+1+$/);
  });

  test('the A/D reads a knob on GP26 as a share of 3.3 V', () => {
    const { board, output } = runPython(`from machine import ADC
import time
knob = ADC(26)
time.sleep_ms(10)
print("reading", knob.read_u16())
`);
    board.setVoltage('GP26', 2.5);
    board.run(0.5);
    const reading = Number(/reading (\d+)/.exec(output())?.[1]);
    expect(reading).toBeGreaterThan(32000);
    expect(reading).toBeLessThan(33600);
  });

  test('an error in main.py is reported with its line', () => {
    const { board, output } = runPython('x = 1\nprint(y)\n');
    board.run(0.5);
    expect(output()).toContain('File "main.py", line 2, in <module>\nNameError: name \'y\' isn\'t defined');
    expect(programError(output())).toMatchObject({ line: 2, message: "NameError: name 'y' isn't defined" });
  });

  test('input() reads a line typed in the serial monitor, whatever it ends with', () => {
    for (const ending of ['\n', '\r', '\r\n']) {
      const { board, output } = runPython('name = input("Name? ")\nprint("Hi", name)\n');
      board.run(0.3);
      expect(output()).toMatch(/Name\? $/);
      board.sendSerial(`Ann${ending}`);
      board.run(0.2);
      expect(output()).toMatch(/^Name\? Ann\nHi Ann\n/);
    }
  });

  test('a run starts afresh: what one run typed and set is gone in the next', () => {
    const program = 'import machine\nprint(machine.reset_cause(), "count" in globals())\n';
    const first = runPython(program);
    first.board.run(0.3);
    first.board.sendSerial('count = 5\r');
    first.board.run(0.1);
    const second = runPython(program);
    second.board.run(0.3);
    expect(second.output()).toMatch(/^\d+ False\n/);
  });
});
