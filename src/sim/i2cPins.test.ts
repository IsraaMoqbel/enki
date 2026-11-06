import { expect, test } from 'vitest';
import type { I2cDevice } from './board';
import { I2cPinBus } from './i2cPins';

/**
 * A controller that works the bus's wires itself, as the ATtiny85's USI or SoftI2C does: each wire is low while the
 * controller or a device holds it low.
 */
function controller(devices: Map<number, I2cDevice>) {
  const bus = new I2cPinBus(devices);
  let sda = true;
  let scl = true;
  const update = () => bus.update(sda && !bus.holdingSda, scl);
  const set = (wire: 'sda' | 'scl', high: boolean) => {
    if (wire === 'sda') sda = high;
    else scl = high;
    // A device that starts or stops holding SDA changes what the bus sees, so it's told again.
    for (let held = !bus.holdingSda; held !== bus.holdingSda; ) {
      held = bus.holdingSda;
      update();
    }
  };
  /** Clocks one bit out, and reads SDA while SCL is high. */
  const bit = (high: boolean) => {
    set('sda', high);
    set('scl', true);
    const read = sda && !bus.holdingSda;
    set('scl', false);
    return read;
  };
  return {
    start() {
      set('sda', true);
      set('scl', true);
      set('sda', false);
      set('scl', false);
    },
    stop() {
      set('sda', false);
      set('scl', true);
      set('sda', true);
    },
    /** Sends a byte, and says whether it was acknowledged. */
    write(byte: number) {
      for (let n = 7; n >= 0; n--) bit(((byte >> n) & 1) === 1);
      return !bit(true);
    },
    /** Reads a byte, then acknowledges it if `more` are wanted. */
    read(more: boolean) {
      let byte = 0;
      for (let n = 0; n < 8; n++) byte = (byte << 1) | (bit(true) ? 1 : 0);
      bit(!more);
      return byte;
    },
  };
}

/** A device that records what it's told and answers reads from `replies`. */
function recorder(replies: number[] = []) {
  const events: string[] = [];
  const device: I2cDevice = {
    connect: (read) => (events.push(read ? 'read' : 'write'), true),
    write: (byte) => (events.push(`0x${byte.toString(16)}`), byte !== 0xee),
    read: () => replies.shift() ?? 0xff,
    stop: () => events.push('stop'),
  };
  return { device, events };
}

// Roadmap week 51.
test('a controller working the wires writes to a device and reads from it', () => {
  const { device, events } = recorder([0x5a, 0xc3]);
  const bus = controller(new Map([[0x27, device]]));

  bus.start();
  expect(bus.write(0x27 << 1)).toBe(true);
  expect(bus.write(0x08)).toBe(true);
  expect(bus.write(0xff)).toBe(true);
  // The device says no to this byte.
  expect(bus.write(0xee)).toBe(false);
  bus.stop();
  expect(events).toEqual(['write', '0x8', '0xff', '0xee', 'stop']);

  events.length = 0;
  bus.start();
  expect(bus.write((0x27 << 1) | 1)).toBe(true);
  expect(bus.read(true)).toBe(0x5a);
  expect(bus.read(false)).toBe(0xc3);
  bus.stop();
  expect(events).toEqual(['read', 'stop']);
});

test('an address with no device isn’t acknowledged, and a repeated start addresses another', () => {
  const { device, events } = recorder([0x42]);
  const bus = controller(new Map([[0x3f, device]]));

  bus.start();
  expect(bus.write(0x27 << 1)).toBe(false);
  // Nothing answers what follows until the next start.
  expect(bus.write(0x12)).toBe(false);
  bus.start();
  expect(bus.write((0x3f << 1) | 1)).toBe(true);
  expect(bus.read(false)).toBe(0x42);
  bus.stop();
  expect(events).toEqual(['read', 'stop']);
});
