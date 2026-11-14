import { expect, test } from 'vitest';
import { frameBits } from '../uart';
import { SoftwareSerialPort } from './softwareSerial';

// Roadmap week 62: ATTinyCore's Serial, which it does in software, as the serial monitor sees it.

/** A port on a clock that runs what's scheduled in time order, with Serial on or off as `state.on` says. */
function port() {
  const events: { time: number; callback: () => void }[] = [];
  const state = { now: 0, on: true, monitorBaud: 9600 as number | null, rx: [] as (boolean | null)[] };
  const schedule = (seconds: number, callback: () => void) => {
    events.push({ time: state.now + seconds, callback });
    events.sort((a, b) => a.time - b.time);
  };
  const serial = new SoftwareSerialPort({
    now: () => state.now,
    schedule,
    monitorBaud: () => state.monitorBaud,
    on: () => state.on,
    driveRx: (high) => state.rx.push(high),
  });
  const run = () => {
    while (events.length) {
      const event = events.shift()!;
      state.now = event.time;
      event.callback();
    }
  };
  const read: number[] = [];
  serial.listeners.add((byte) => read.push(byte));
  /**
   * The program sends `text` on TX, after what it sent before, with bits `low` and `high` seconds long, and a gap of
   * `gap` after each frame.
   */
  let sentUntil = 0;
  const send = (text: string, low: number, high: number, gap = 0) => {
    let after = Math.max(0, sentUntil - state.now);
    for (const byte of new TextEncoder().encode(text)) {
      for (const bit of frameBits(byte)) {
        schedule(after, () => serial.tx(bit));
        after += bit ? high : low;
      }
      after += gap;
    }
    sentUntil = state.now + after;
    run();
  };
  return { serial, state, read, send, run };
}

test('the monitor reads TX, and the program’s rate is a bit’s length, its shortest high and low pulses’ average', () => {
  const { serial, read, send } = port();
  // 838 and 840 cycles at 8 MHz, as ATTinyCore's 9600.
  send('Hi', 838 / 8e6, 840 / 8e6);
  expect(serial.baud(), 'too few pulses yet').toBeNull();
  send('\r\nHi\r\n', 838 / 8e6, 840 / 8e6, 1e-3);
  expect(String.fromCharCode(...read)).toBe('Hi\r\nHi\r\n');
  expect(serial.baud()).toBeCloseTo(8e6 / 839, 3);
});

test('while Serial is off, TX is a pin the monitor doesn’t read, and what it sends is lost', () => {
  const { serial, state, read, send, run } = port();
  state.on = false;
  send('Hi', 1 / 9600, 1 / 9600);
  serial.send([0x41]);
  run();
  expect(read).toEqual([]);
  expect(state.rx).toEqual([]);
  expect(serial.baud()).toBeNull();
});

test('the monitor drives RX as it sends, at its own rate, and lets it go after the last byte', () => {
  const { serial, state, run } = port();
  state.monitorBaud = 4800;
  serial.send([0x41, 0x42]);
  run();
  // Each change, then null as it lets go: 'A' (0x41) and 'B' (0x42) each go low and high three times.
  expect(state.rx).toEqual([...Array.from({ length: 6 }, () => [false, true]).flat(), null]);
  expect(state.now).toBeCloseTo(20 / 4800, 9);
});
