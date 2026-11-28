// A serial line's bytes as levels over time, as a UART sends and reads them: the line idles high, and each byte is a
// frame of bits at the baud rate, a start bit (low), the data bits lowest first, a parity bit if any, then one or two
// stop bits (high). The chips' USARTs and the computer at the other end of the serial port (the serial monitor) each
// send and read at their own rate, so bytes sent at one rate and read at another come out as other bytes, as on real
// boards.

/** The rates the serial monitor can read and send at, as Arduino's offers. */
export const BAUD_RATES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 250000] as const;
/** The rate the serial monitor starts at on each port, as Arduino's does. */
export const MONITOR_BAUD = 9600;

/** How a UART frames each byte. */
export interface UartFormat {
  dataBits: number;
  parity: 'none' | 'even' | 'odd';
  stopBits: number;
}

/** 8 data bits, no parity, 1 stop bit: Arduino's Serial.begin, Enki's serial_begin, and the serial monitor. */
export const EIGHT_N_ONE: UartFormat = { dataBits: 8, parity: 'none', stopBits: 1 };

/** The levels of a frame carrying `byte`, one a bit: true for high. */
export function frameBits(byte: number, format: UartFormat = EIGHT_N_ONE): boolean[] {
  const data = Array.from({ length: format.dataBits }, (_, bit) => ((byte >> bit) & 1) === 1);
  const ones = data.filter(Boolean).length;
  const parity = format.parity === 'none' ? [] : [(ones % 2 === 1) === (format.parity === 'even')];
  return [false, ...data, ...parity, ...Array<boolean>(format.stopBits).fill(true)];
}

/** Calls `callback` once `seconds` more of chip time have run (Board.after). */
export type Schedule = (seconds: number, callback: () => void) => void;

/**
 * A UART's receiver, told each time its line changes level, at what time in seconds. A fall while the line is idle
 * starts a frame; it reads each bit in its middle, at the rate `baud()` gives as the frame starts, and gives the
 * byte at the middle of the stop bit. A start bit that's high again by its middle was a glitch, and gives nothing.
 */
export class UartReceiver {
  private readonly schedule: Schedule;
  private readonly baud: () => number;
  private readonly onByte: (byte: number) => void;
  private readonly format: () => UartFormat;
  private high = true;
  /** The frame being read: when it started, and the line's changes since. */
  private frame: { start: number; changes: { time: number; high: boolean }[] } | null = null;

  constructor(schedule: Schedule, baud: () => number, onByte: (byte: number) => void, format = () => EIGHT_N_ONE) {
    this.schedule = schedule;
    this.baud = baud;
    this.onByte = onByte;
    this.format = format;
  }

  /** The line went to `high` at `time`, which is now. */
  change(time: number, high: boolean): void {
    if (high === this.high) return;
    this.high = high;
    if (this.frame) {
      this.frame.changes.push({ time, high });
      return;
    }
    if (high) return;
    const baud = this.baud();
    if (!(baud > 0)) return;
    const format = this.format();
    const frame = { start: time, changes: [{ time, high: false }] };
    this.frame = frame;
    const bit = 1 / baud;
    const stop = 1 + format.dataBits + (format.parity === 'none' ? 0 : 1);
    this.schedule((stop + 0.5) * bit, () => this.finish(frame, bit, format));
  }

  private finish(frame: NonNullable<UartReceiver['frame']>, bit: number, format: UartFormat): void {
    this.frame = null;
    const levelAt = (index: number) => {
      const time = frame.start + (index + 0.5) * bit;
      let level = false;
      for (const change of frame.changes) if (change.time <= time) level = change.high;
      return level;
    };
    if (levelAt(0)) return;
    let byte = 0;
    for (let i = 0; i < format.dataBits; i++) if (levelAt(1 + i)) byte |= 1 << i;
    this.onByte(byte);
  }
}

/**
 * A UART's transmitter: sends bytes one frame after another at the rate `baud()` gives as each starts, calling
 * `onLevel` each time the line changes, and `onIdle` once the last frame has ended. The line is high while idle.
 */
export class UartTransmitter {
  private readonly schedule: Schedule;
  private readonly baud: () => number;
  private readonly onLevel: (high: boolean) => void;
  private readonly onIdle: () => void;
  private readonly queue: number[] = [];
  private sending = false;

  constructor(schedule: Schedule, baud: () => number, onLevel: (high: boolean) => void, onIdle = () => {}) {
    this.schedule = schedule;
    this.baud = baud;
    this.onLevel = onLevel;
    this.onIdle = onIdle;
  }

  send(bytes: readonly number[]): void {
    this.queue.push(...bytes);
    if (!this.sending) this.next();
  }

  private next(): void {
    const byte = this.queue.shift();
    const baud = this.baud();
    this.sending = byte !== undefined && baud > 0;
    if (!this.sending) {
      this.queue.length = 0;
      this.onIdle();
      return;
    }
    const bits = frameBits(byte!);
    const send = (index: number) => {
      if (index === bits.length) return this.next();
      if (index === 0 || bits[index] !== bits[index - 1]) this.onLevel(bits[index]);
      this.schedule(1 / baud, () => send(index + 1));
    };
    send(0);
  }
}
