import { CPU } from 'avr8js';
import { expect, test } from 'vitest';
import { ATMEGA32U4 } from './chips';
import { AvrUsb } from './usb';

// The ATmega32U4's USB controller, driven as Arduino's core drives it (USBCore.cpp).
const config = ATMEGA32U4.usb!;
const { UENUM, UEINTX, UECONX, UECFG0X, UECFG1X, UEIENX, UEDATX, UEBCLX, UDINT, UDIEN, UDADDR } = config;
const TXINI = 1 << 0;
const RXOUTI = 1 << 2;
const RXSTPI = 1 << 3;
const RWAL = 1 << 5;
const FIFOCON = 1 << 7;

/** A controller on the bus after a reset, with endpoint 0 set up as Arduino's core does at the end of reset. */
function attached() {
  const cpu = new CPU(new Uint16Array(0x4000), ATMEGA32U4.sramBytes);
  const usb = new AvrUsb(cpu, config);
  cpu.writeData(config.USBCON, 0x90); // USBE and OTGPADE, clock running
  cpu.writeData(config.UDCON, 0); // attached
  usb.reset();
  cpu.writeData(UENUM, 0);
  cpu.writeData(UECONX, 1);
  cpu.writeData(UECFG0X, 0);
  cpu.writeData(UECFG1X, 0x32); // 64 bytes, one bank, allocated
  cpu.writeData(UEIENX, RXSTPI);
  return { cpu, usb };
}

const read = (cpu: CPU, count: number) => Array.from({ length: count }, () => cpu.readData(UEDATX));

test('the end of a reset and each start of frame interrupt while UDIEN enables them', () => {
  const cpu = new CPU(new Uint16Array(0x4000), ATMEGA32U4.sramBytes);
  const usb = new AvrUsb(cpu, config);
  expect(usb.attached).toBe(false);
  cpu.writeData(config.USBCON, 0x90);
  cpu.writeData(config.UDCON, 0);
  expect(usb.attached).toBe(true);
  cpu.writeData(UDIEN, (1 << 3) | (1 << 2));
  usb.reset();
  expect(cpu.readData(UDINT)).toBe(1 << 3);
  expect(cpu.nextInterrupt).toBe(config.generalInterrupt);
  // The program clears the flag by writing 0 to it, and the interrupt ends.
  cpu.writeData(UDINT, cpu.readData(UDINT) & ~(1 << 3));
  expect(cpu.nextInterrupt).toBe(-1);
  usb.frame();
  expect(cpu.readData(UDINT)).toBe(1 << 2);
  expect(cpu.readData(config.UDFNUML)).toBe(1);
});

test('endpoint 0 takes a SETUP, then sends its reply in packets as the program clears TXINI', () => {
  const { cpu, usb } = attached();
  const setup = [0x80, 6, 0, 1, 0, 0, 18, 0];
  expect(usb.setup(0, setup)).toBe(true);
  expect(cpu.readData(UEINTX) & RXSTPI).toBe(RXSTPI);
  expect(cpu.nextInterrupt).toBe(config.endpointInterrupt);
  expect(read(cpu, 8)).toEqual(setup);
  // ClearSetupInt: the SETUP is taken, and the IN bank is free for the reply.
  cpu.writeData(UEINTX, ~(RXSTPI | RXOUTI | TXINI) & 0xff);
  expect(cpu.nextInterrupt).toBe(-1);
  expect(cpu.readData(UEINTX) & TXINI).toBe(TXINI);
  expect(usb.in(0, 0)).toBe('nak');
  for (const byte of [18, 1, 0, 2]) cpu.writeData(UEDATX, byte);
  cpu.writeData(UEINTX, ~TXINI & 0xff);
  expect(cpu.readData(UEINTX) & TXINI).toBe(0);
  expect(usb.in(0, 0)).toEqual([18, 1, 0, 2]);
  expect(cpu.readData(UEINTX) & TXINI).toBe(TXINI);
});

test('endpoint 0 holds its reply while OUT data it hasn’t read is in its one bank', () => {
  const { cpu, usb } = attached();
  // SET_LINE_CODING: the program sends the status stage's empty packet before it reads the data.
  usb.setup(0, [0x21, 0x20, 0, 0, 0, 0, 7, 0]);
  read(cpu, 8);
  cpu.writeData(UEINTX, ~(RXSTPI | RXOUTI | TXINI) & 0xff);
  cpu.writeData(UEINTX, ~TXINI & 0xff);
  expect(usb.out(0, 0, [0x80, 0x25, 0, 0, 0, 0, 8])).toBe('ack');
  expect(usb.in(0, 0)).toBe('nak');
  expect(read(cpu, 7)).toEqual([0x80, 0x25, 0, 0, 0, 0, 8]);
  cpu.writeData(UEINTX, ~RXOUTI & 0xff);
  expect(usb.in(0, 0)).toEqual([]);
});

test('a stalled request answers STALL until the next SETUP', () => {
  const { cpu, usb } = attached();
  usb.setup(0, [0x80, 6, 0, 9, 0, 0, 9, 0]);
  read(cpu, 8);
  cpu.writeData(UEINTX, ~(RXSTPI | RXOUTI | TXINI) & 0xff);
  cpu.writeData(UECONX, (1 << 5) | 1);
  expect(usb.in(0, 0)).toBe('stall');
  usb.setup(0, [0x80, 6, 0, 1, 0, 0, 18, 0]);
  expect(cpu.readData(UECONX)).toBe(1);
});

test('the address takes effect once the program sets ADDEN', () => {
  const { cpu, usb } = attached();
  cpu.writeData(UDADDR, 5);
  expect(usb.address).toBe(0);
  cpu.writeData(UDADDR, 5 | 0x80);
  expect(usb.address).toBe(5);
  expect(usb.setup(0, [0, 9, 1, 0, 0, 0, 0, 0])).toBe(false);
  expect(usb.setup(5, [0, 9, 1, 0, 0, 0, 0, 0])).toBe(true);
});

test('a double-banked bulk IN endpoint takes two packets before the computer reads one', () => {
  const { cpu, usb } = attached();
  cpu.writeData(UENUM, 3);
  cpu.writeData(UECONX, 1);
  cpu.writeData(UECFG0X, 0x81); // bulk IN
  cpu.writeData(UECFG1X, 0x36); // 64 bytes, two banks
  const fill = (count: number) => {
    for (let i = 0; i < count; i++) cpu.writeData(UEDATX, i);
  };
  fill(64);
  expect(cpu.readData(UEINTX) & RWAL).toBe(0);
  expect(cpu.readData(UEBCLX)).toBe(64);
  // ReleaseTX
  cpu.writeData(UEINTX, 0x3a);
  expect(cpu.readData(UEINTX) & RWAL).toBe(RWAL);
  fill(3);
  cpu.writeData(UEINTX, 0x3a);
  expect(cpu.readData(UEINTX) & (RWAL | FIFOCON)).toBe(0);
  expect(usb.in(0, 3)).toHaveLength(64);
  expect(cpu.readData(UEINTX) & RWAL).toBe(RWAL);
  expect(usb.in(0, 3)).toEqual([0, 1, 2]);
  expect(usb.in(0, 3)).toBe('nak');
});

test('a bulk OUT endpoint gives the program each packet, and takes no more than it has banks for', () => {
  const { cpu, usb } = attached();
  cpu.writeData(UENUM, 2);
  cpu.writeData(UECONX, 1);
  cpu.writeData(UECFG0X, 0x80); // bulk OUT
  cpu.writeData(UECFG1X, 0x36);
  expect(cpu.readData(UEBCLX)).toBe(0);
  expect(usb.out(0, 2, [104, 105])).toBe('ack');
  expect(usb.out(0, 2, [33])).toBe('ack');
  expect(usb.out(0, 2, [63])).toBe('nak');
  expect(cpu.readData(UEINTX) & (RXOUTI | FIFOCON)).toBe(RXOUTI | FIFOCON);
  expect(cpu.readData(UEBCLX)).toBe(2);
  expect(read(cpu, 2)).toEqual([104, 105]);
  expect(cpu.readData(UEBCLX)).toBe(0);
  // ReleaseRX: the next packet is the program's to read, and there's room for another.
  cpu.writeData(UEINTX, 0x6b);
  expect(cpu.readData(UEBCLX)).toBe(1);
  expect(read(cpu, 1)).toEqual([33]);
  expect(usb.out(0, 2, [63])).toBe('ack');
});
