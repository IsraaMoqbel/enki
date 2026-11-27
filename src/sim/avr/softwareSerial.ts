import { UartReceiver, UartTransmitter, type Schedule } from '../uart';
import type { SerialConnection } from './avrBoard';

/** The rate the serial monitor reads and sends at when it's told none (as in tests): Arduino's usual one. */
const UNTOLD_BAUD = 9600;
/** How many of TX's latest pulses the program's rate is worked out from, and how many it needs first. */
const PULSES_KEPT = 64;
const PULSES_NEEDED = 16;

/** What the software Serial needs of the board. */
export interface SoftwareSerialPins {
  /** The time, in seconds of chip time. */
  now(): number;
  schedule: Schedule;
  /** The rate the serial monitor reads and sends at, or null for the program's own. */
  monitorBaud(): number | null;
  /** Whether the program has the port on: on the ATtiny85, whether the comparator and its interrupt are on. */
  on(): boolean;
  /** Drives RX high or low, as the serial monitor sends, or lets it go (null). */
  driveRx(high: boolean | null): void;
}

/**
 * A serial port done in software, with the serial monitor at its pins. It's ATTinyCore's Serial on the ATtiny85, and
 * Arduino's SoftwareSerial on any AVR board (AvrBoard.addSoftwareSerial), which also sends a bit at a time with
 * interrupts off and reads at a pin change interrupt on RX; there, it's on while TX is an output.
 *
 * ATTinyCore's Serial on the ATtiny85, which it does in software (TinySoftwareSerial in its core): the program sends
 * each byte by setting TX (PB0) high and low a bit at a time, with interrupts off, and reads one as the analog
 * comparator, comparing RX (PB1) with the bandgap, interrupts at a start bit's fall. It's on while the comparator and
 * its interrupt are, as Serial.begin turns them on and Serial.end off; while it's off, TX is a pin like any other.
 *
 * The serial monitor reads TX at its own rate, and drives RX while it sends at that rate, letting it go after the last
 * byte, so RX's pull-up, which Serial.begin turns on, holds it high. Told no rate, it reads and sends at 9600, as no
 * register gives the program's. That's worked out, for the monitor to say when it differs, from how long TX's shortest
 * pulses of late were, once there have been a few: a bit, high or low, which the program's loop can make a cycle or
 * two longer one way than the other, so it's their average. Serial is half duplex, as ATTinyCore says: while the program
 * sends a byte, it doesn't see a start bit, so what the monitor sends then comes out garbled, as on a real chip.
 */
export class SoftwareSerialPort implements SerialConnection {
  readonly listeners = new Set<(byte: number) => void>();
  private readonly pins: SoftwareSerialPins;
  private readonly monitorReads: UartReceiver;
  private readonly monitorSends: UartTransmitter;
  /**
   * The line's level as the monitor reads it, when it last changed (null: not yet), and how long its latest pulses
   * were, and at what level.
   */
  private high = true;
  private changed: number | null = null;
  private readonly pulses: { seconds: number; high: boolean }[] = [];

  constructor(pins: SoftwareSerialPins) {
    this.pins = pins;
    const rate = () => pins.monitorBaud() ?? UNTOLD_BAUD;
    const deliver = (byte: number) => this.listeners.forEach((listener) => listener(byte));
    this.monitorReads = new UartReceiver(pins.schedule, rate, deliver);
    this.monitorSends = new UartTransmitter(pins.schedule, rate, pins.driveRx, () => pins.driveRx(null));
  }

  send(bytes: readonly number[]): void {
    if (this.pins.on()) this.monitorSends.send(bytes);
  }

  baud(): number | null {
    if (!this.pins.on() || this.pulses.length < PULSES_NEEDED) return null;
    const shortest = (high: boolean) => Math.min(...this.pulses.filter((pulse) => pulse.high === high).map((pulse) => pulse.seconds));
    // A frame has both: a start bit's low, and a stop bit's high.
    return 2 / (shortest(true) + shortest(false));
  }

  /** TX is now high (or an input, which the monitor reads as high), or low. While Serial is off, the line idles. */
  tx(high: boolean): void {
    const level = high || !this.pins.on();
    if (level === this.high) return;
    const now = this.pins.now();
    if (this.changed !== null) this.pulses.push({ seconds: now - this.changed, high: this.high });
    if (this.pulses.length > PULSES_KEPT) this.pulses.shift();
    this.high = level;
    this.changed = now;
    this.monitorReads.change(now, level);
  }
}
