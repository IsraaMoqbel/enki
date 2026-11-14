import { describe, expect, test } from 'vitest';
import { EIGHT_N_ONE, UartReceiver, UartTransmitter, frameBits } from './uart';

// Roadmap week 61: serial bytes as levels on a line, sent and read at each end's own rate.

const bytes = (text: string) => [...new TextEncoder().encode(text)];

/** A clock that runs what's scheduled in time order. */
function clock() {
  const events: { time: number; callback: () => void }[] = [];
  const at = { now: 0 };
  return {
    at,
    schedule: (seconds: number, callback: () => void) => {
      events.push({ time: at.now + seconds, callback });
      events.sort((a, b) => a.time - b.time);
    },
    run() {
      while (events.length) {
        const event = events.shift()!;
        at.now = event.time;
        event.callback();
      }
    },
  };
}

/** What a receiver at `readBaud` reads of `text` sent at `sendBaud`. */
function sendAndRead(text: string, sendBaud: number, readBaud: number): number[] {
  const { at, schedule, run } = clock();
  const read: number[] = [];
  const receiver = new UartReceiver(schedule, () => readBaud, (byte) => read.push(byte));
  const transmitter = new UartTransmitter(schedule, () => sendBaud, (high) => receiver.change(at.now, high));
  transmitter.send([...new TextEncoder().encode(text)]);
  run();
  return read;
}

describe('a serial line', () => {
  test('a frame is a low start bit, the data bits lowest first, then a high stop bit', () => {
    expect(frameBits(0x41)).toEqual([false, true, false, false, false, false, false, true, false, true]);
    expect(frameBits(0x03, { dataBits: 7, parity: 'even', stopBits: 2 })).toEqual([
      false, true, true, false, false, false, false, false, false, true, true,
    ]);
    expect(frameBits(0x01, { ...EIGHT_N_ONE, parity: 'odd' }).at(-2)).toBe(false);
  });

  test('read at the rate it was sent at, the bytes come through, a frame’s time each', () => {
    for (const baud of [300, 9600, 115200]) expect(sendAndRead('Hello, Enki!\n', baud, baud)).toEqual(bytes('Hello, Enki!\n'));
  });

  test('a rate a few percent off still reads, as a real UART’s does', () => {
    expect(sendAndRead('Hello', 9600, 9600 * 1.03)).toEqual(bytes('Hello'));
  });

  test('read at another rate, the bytes come out as others, as on a real board', () => {
    const fast = sendAndRead('Hello', 9600, 115200);
    const slow = sendAndRead('Hello', 115200, 9600);
    expect(fast).not.toEqual(bytes('Hello'));
    expect(slow).not.toEqual(bytes('Hello'));
    expect(slow.length).toBeLessThan(5);
  });

  test('a low glitch shorter than half a bit isn’t a start bit', () => {
    const { at, schedule, run } = clock();
    const read: number[] = [];
    const receiver = new UartReceiver(schedule, () => 9600, (byte) => read.push(byte));
    receiver.change(0, false);
    at.now = 10e-6;
    receiver.change(at.now, true);
    run();
    expect(read).toEqual([]);
  });
});
