import type { PicChip } from './chips';
import type { PicCpu, PicPeripheral } from './picCpu';
import type { PicPorts } from './picPorts';

// Section 10.0 (the USART) of the PIC16F87XA datasheet (DS39582B).

const PIR1 = 0x0c;
const TXIF = 0x10;
const RCIF = 0x20;
const RCSTA = 0x18;
const TXREG = 0x19;
const RCREG = 0x1a;
const TXSTA = 0x98;
const SPBRG = 0x99;
// TXSTA bits (Register 10-1).
const TX9 = 0x40;
const TXEN = 0x20;
const SYNC = 0x10;
const BRGH = 0x04;
const TRMT = 0x02; // the transmit shift register is empty
// RCSTA bits (Register 10-2).
const SPEN = 0x80; // the serial port is on: RC6 and RC7 are TX and RX
const RX9 = 0x40;
const CREN = 0x10;
const OERR = 0x02;
/** RCREG holds two received bytes, and a third waits in the shift register (section 10.2.2). */
const RECEIVE_FIFO = 2;

/**
 * The USART in asynchronous mode: 8 or 9 data bits at the baud rate SPBRG and BRGH set. Bytes written to TXREG go out
 * to the serial listeners a frame's time later; bytes from outside arrive in RCREG. The TX pin is driven high while
 * the port is on, without showing the bits. Synchronous mode isn't simulated.
 */
export class Usart implements PicPeripheral {
  private readonly cpu: PicCpu;
  private readonly ports: PicPorts;
  private readonly pins: NonNullable<PicChip['usart']>;
  private readonly listeners = new Set<(byte: number) => void>();
  /** The byte waiting in TXREG, and the one in the transmit shift register with the oscillator cycles it has left. */
  private transmitBuffer: number | null = null;
  private shifting: number | null = null;
  private shiftCycles = 0;
  /** Bytes on their way in, with the oscillator cycles each has left, and received bytes waiting in RCREG. */
  private incoming: { byte: number; cycles: number }[] = [];
  private received: number[] = [];

  constructor(cpu: PicCpu, ports: PicPorts, pins: NonNullable<PicChip['usart']>) {
    this.cpu = cpu;
    this.ports = ports;
    this.pins = pins;
    cpu.writeHooks[TXREG] = (value) => {
      this.transmitBuffer = value;
      this.updateFlags();
    };
    cpu.readHooks[RCREG] = () => {
      const byte = this.received.shift() ?? cpu.data[RCREG];
      cpu.data[RCREG] = byte;
      this.updateFlags();
      return byte;
    };
    cpu.writeHooks[TXSTA] = (value) => {
      cpu.data[TXSTA] = (value & 0xf5) | (cpu.data[TXSTA] & TRMT);
      // Clearing TXEN stops a transmission and empties the transmitter.
      if (!(value & TXEN)) this.stopTransmitter();
      this.updateFlags();
      return true;
    };
    cpu.writeHooks[RCSTA] = (value) => {
      // FERR, OERR and RX9D are read-only; clearing CREN clears OERR.
      const kept = value & CREN ? cpu.data[RCSTA] & 0x07 : cpu.data[RCSTA] & 0x05;
      cpu.data[RCSTA] = (value & 0xf8) | kept;
      if (!(value & SPEN)) this.stopTransmitter();
      this.updateFlags();
      return true;
    };
    // TXIF and RCIF follow the buffers; the program can't write them.
    cpu.writeHooks[PIR1] = (value) => {
      cpu.data[PIR1] = (value & ~(TXIF | RCIF)) | (cpu.data[PIR1] & (TXIF | RCIF));
      return true;
    };
    this.reset();
  }

  /** Calls `listener` with each byte the program sends. Returns a function that stops it. */
  onTransmit(listener: (byte: number) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Sends `byte` to the chip's RX pin. It arrives a frame's time later, if the receiver is on then. */
  receive(byte: number): void {
    const last = this.incoming.at(-1);
    this.incoming.push({ byte, cycles: (last?.cycles ?? 0) + this.frameCycles() });
  }

  tick(cycles: number): void {
    // An idle USART has nothing to do; the register hooks keep its flags up to date.
    if (this.shifting === null && this.transmitBuffer === null && !this.incoming.length) return;
    const { data } = this.cpu;
    const on = (data[RCSTA] & SPEN) !== 0 && !(data[TXSTA] & SYNC);
    const clocks = cycles * 4;
    if (this.shifting !== null) {
      this.shiftCycles -= clocks;
      if (this.shiftCycles <= 0) {
        const byte = this.shifting;
        this.shifting = null;
        this.listeners.forEach((listener) => listener(byte));
      }
    }
    // TXREG moves to the empty shift register within an instruction cycle (section 10.2.1).
    if (this.shifting === null && this.transmitBuffer !== null && on && data[TXSTA] & TXEN) {
      this.shifting = this.transmitBuffer;
      this.transmitBuffer = null;
      this.shiftCycles = this.frameCycles();
    }
    for (const incoming of this.incoming) incoming.cycles -= clocks;
    while (this.incoming.length && this.incoming[0].cycles <= 0) this.arrive(this.incoming.shift()!.byte);
    this.updateFlags();
  }

  /** Table 14-6: TXSTA goes to 0000 -010, RCSTA to 0000 000x, and the transmitter and receiver empty. */
  reset(): void {
    const { data } = this.cpu;
    data[TXSTA] = TRMT;
    data[RCSTA] &= 0x01;
    data[SPBRG] = 0;
    this.stopTransmitter();
    this.received = [];
    this.updateFlags();
  }

  private stopTransmitter(): void {
    this.transmitBuffer = null;
    this.shifting = null;
  }

  /** Oscillator cycles a frame takes: start bit, 8 or 9 data bits, stop bit, at 64 or 16 cycles per BRG count. */
  private frameCycles(): number {
    const { data } = this.cpu;
    const bits = data[TXSTA] & TX9 || data[RCSTA] & RX9 ? 11 : 10;
    return bits * (data[TXSTA] & BRGH ? 16 : 64) * (data[SPBRG] + 1);
  }

  private arrive(byte: number): void {
    const { data } = this.cpu;
    if (!(data[RCSTA] & SPEN) || !(data[RCSTA] & CREN) || data[RCSTA] & OERR) return;
    // A byte that finds the buffer full is lost, and OERR stops the receiver until CREN is cleared.
    if (this.received.length >= RECEIVE_FIFO) data[RCSTA] |= OERR;
    else this.received.push(byte);
  }

  private updateFlags(): void {
    const { data } = this.cpu;
    const on = (data[RCSTA] & SPEN) !== 0;
    data[TXSTA] = this.shifting === null ? data[TXSTA] | TRMT : data[TXSTA] & ~TRMT;
    const txif = data[TXSTA] & TXEN && this.transmitBuffer === null;
    const rcif = this.received.length > 0;
    data[PIR1] = (data[PIR1] & ~(TXIF | RCIF)) | (txif ? TXIF : 0) | (rcif ? RCIF : 0);
    // While the port is on, TX idles high whatever TRISC says; RX stays an input.
    this.ports.setPeripheralOutput(this.pins.tx, on ? true : null, true);
  }
}
