import { CPU } from 'avr8js';
import { expect, test } from 'vitest';
import { ATTINY85 } from './chips';
import { AvrComparator } from './comparator';

// Roadmap week 62: the AVRs' analog comparator, as the ATtiny85's datasheet describes it.

const config = ATTINY85.comparator!;
const { ACSR, ADCSRA, ADCSRB, ADMUX } = config;
const ACBG = 0x40;
const ACO = 0x20;
const ACI = 0x10;
const ACIE = 0x08;
const ACD = 0x80;
const ACME = 0x40;

/** A comparator whose AIN0 and AIN1 are at `pins` volts, and A/D channels at `channels`; `update` after changing them. */
function comparator() {
  const cpu = new CPU(new Uint16Array(0x1000), ATTINY85.sramBytes);
  const volts = { ain0: 0, ain1: 0, channels: [0, 0, 0, 0] };
  const chip = new AvrComparator(cpu, config, {
    pinVolts: (_port, bit) => (bit === 0 ? volts.ain0 : volts.ain1),
    channelVolts: (channel) => volts.channels[channel],
  });
  const set = (change: Partial<typeof volts>) => {
    Object.assign(volts, change);
    chip.update();
  };
  const status = () => cpu.data[ACSR];
  const pending = () => cpu.nextInterrupt === config.interrupt;
  return { cpu, chip, set, status, pending };
}

test('ACO is high while AIN0, or with ACBG the bandgap’s 1.1 V, is above AIN1', () => {
  const { cpu, set, status } = comparator();
  set({ ain0: 3, ain1: 2 });
  expect(status() & ACO).toBe(ACO);
  set({ ain1: 4 });
  expect(status() & ACO).toBe(0);
  cpu.writeData(ACSR, ACBG);
  set({ ain1: 1 });
  expect(status() & ACO).toBe(ACO);
  set({ ain1: 1.2 });
  expect(status() & ACO).toBe(0);
});

test('ACI is set on the edges ACIS chooses, interrupts with ACIE, and clears when 1 is written to it', () => {
  const { cpu, set, status, pending } = comparator();
  // Rising edges only (ACIS = 11).
  cpu.writeData(ACSR, ACBG | 3);
  set({ ain1: 0.5 });
  expect(status() & ACI).toBe(ACI);
  expect(pending()).toBe(false);
  cpu.writeData(ACSR, status() | ACI);
  expect(status() & ACI).toBe(0);
  set({ ain1: 2 });
  expect(status() & ACI).toBe(0);
  cpu.writeData(ACSR, ACBG | ACIE | 3);
  set({ ain1: 0.5 });
  expect(pending()).toBe(true);
  // Writing 0 to ACI leaves it set.
  cpu.writeData(ACSR, (status() & ~ACI) | ACIE);
  expect(status() & ACI).toBe(ACI);

  // Falling edges only (ACIS = 10), then either (00).
  const falling = comparator();
  falling.cpu.writeData(ACSR, ACBG | 2);
  falling.set({ ain1: 0.5 });
  expect(falling.status() & ACI).toBe(0);
  falling.set({ ain1: 2 });
  expect(falling.status() & ACI).toBe(ACI);
  const either = comparator();
  either.cpu.writeData(ACSR, ACBG);
  either.set({ ain1: 0.5 });
  expect(either.status() & ACI).toBe(ACI);
});

test('with ACME set and the A/D off, ADMUX picks an A/D channel for the negative input', () => {
  const { cpu, set, status } = comparator();
  cpu.writeData(ACSR, ACBG);
  set({ ain1: 4, channels: [0, 0, 0.5, 0] });
  cpu.writeData(ADMUX, 2);
  expect(status() & ACO).toBe(0);
  cpu.writeData(ADCSRB, ACME);
  expect(status() & ACO).toBe(ACO);
  // With the A/D on, it's AIN1 again.
  cpu.writeData(ADCSRA, 0x80);
  expect(status() & ACO).toBe(0);
});

test('ACD switches it off: ACO is low and no flag is set; it says when it’s on with its interrupt', () => {
  const { cpu, chip, set, status } = comparator();
  cpu.writeData(ACSR, ACD | ACBG | ACIE);
  set({ ain1: 0.5 });
  expect(status() & (ACO | ACI)).toBe(0);
  expect(chip.interrupting).toBe(false);
  cpu.writeData(ACSR, ACBG | ACIE);
  expect(status() & ACO).toBe(ACO);
  expect(chip.interrupting).toBe(true);
});
