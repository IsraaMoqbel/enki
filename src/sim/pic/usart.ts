import type { PicChip } from './chips';
import type { PicCore, PicPeripheral } from './picCpu';
import type { PicPorts } from './picPorts';

// Section 10.0 (the USART) of the PIC16F87XA datasheet (DS39582B). The PIC18F4550's EUSART works the same way at other
// addresses (section 20.0 of DS39632E), and BAUDCON's BRG16 can make its baud rate generator 16 bits, with SPBRGH.

/** Where the serial port's registers are. TXIF and RCIF are bits 4 and 5 of `pir1`. */
export interface UsartRegisters {
  pir1: number;
  rcsta: number;
  txreg: number;
  rcreg: number;
  txsta: number;
  spbrg: number;
  /** The bits of TXSTA the program can write. */
  txstaWritable: number;
  /** A PIC18's EUSART: SPBRGH, and BAUDCON with BRG16. */
  spbrgh?: number;
  baudcon?: number;
}

export const PIC16_USART: UsartRegisters = {
  pir1: 0x0c,
  rcsta: 0x18,
  txreg: 0x19,
  rcreg: 0x1a,
  txsta: 0x98,
  spbrg: 0x99,
  txstaWritable: 0xf5,
};
/** TXSTA's SENDB (bit 3), which sends a break, has no effect here. */
export const PIC18_USART: UsartRegisters = {
  pir1: 0xf9e,
  rcsta: 0xfab,
  txreg: 0xfad,
  rcreg: 0xfae,
  txsta: 0xfac,
  spbrg: 0xfaf,
  txstaWritable: 0xfd,
  spbrgh: 0xfb0,
  baudcon: 0xfb8,
};

const TXIF = 0x10;
const RCIF = 0x20;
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
// BAUDCON bits (Register 20-3 of DS39632E).
const RCIDL = 0x40; // the receiver is idle; read-only
const BRG16 = 0x08;
/** RCREG holds two received bytes, and a third waits in the shift register (section 10.2.2). */
const RECEIVE_FIFO = 2;

/**
 * The USART in asynchronous mode: 8 or 9 data bits at the baud rate SPBRG and BRGH set. Bytes written to TXREG go out
 * to the serial listeners a frame's time later; bytes from outside arrive in RCREG. The TX pin is driven high while
 * the port is on, without showing the bits. Synchronous mode isn't simulated.
 */
export class Usart implements PicPeripheral {
  private readonly cpu: PicCore;
  private readonly registers: UsartRegisters;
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

  constructor(cpu: PicCore, ports: PicPorts, pins: NonNullable<PicChip['usart']>, registers = PIC16_USART) {
    this.cpu = cpu;
    this.registers = registers;
    this.ports = ports;
    this.pins = pins;
    const { pir1, rcsta, txreg, rcreg, txsta, txstaWritable, baudcon } = registers;
    cpu.writeHooks[txreg] = (value) => {
      this.transmitBuffer = value;
      this.updateFlags();
    };
    cpu.readHooks[rcreg] = () => {
      const byte = this.received.shift() ?? cpu.data[rcreg];
      cpu.data[rcreg] = byte;
      this.updateFlags();
      return byte;
    };
    cpu.writeHooks[txsta] = (value) => {
      cpu.data[txsta] = (value & txstaWritable) | (cpu.data[txsta] & TRMT);
      // Clearing TXEN stops a transmission and empties the transmitter.
      if (!(value & TXEN)) this.stopTransmitter();
      this.updateFlags();
      return true;
    };
    cpu.writeHooks[rcsta] = (value) => {
      // FERR, OERR and RX9D are read-only; clearing CREN clears OERR.
      const kept = value & CREN ? cpu.data[rcsta] & 0x07 : cpu.data[rcsta] & 0x05;
      cpu.data[rcsta] = (value & 0xf8) | kept;
      if (!(value & SPEN)) this.stopTransmitter();
      this.updateFlags();
      return true;
    };
    // TXIF and RCIF follow the buffers; the program can't write them.
    cpu.writeHooks[pir1] = (value) => {
      cpu.data[pir1] = (value & ~(TXIF | RCIF)) | (cpu.data[pir1] & (TXIF | RCIF));
      return true;
    };
    if (baudcon !== undefined) {
      cpu.writeHooks[baudcon] = (value) => {
        cpu.data[baudcon] = (value & 0xbb) | (cpu.data[baudcon] & RCIDL);
        return true;
      };
    }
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
    const { rcsta, txsta } = this.registers;
    const on = (data[rcsta] & SPEN) !== 0 && !(data[txsta] & SYNC);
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
    if (this.shifting === null && this.transmitBuffer !== null && on && data[txsta] & TXEN) {
      this.shifting = this.transmitBuffer;
      this.transmitBuffer = null;
      this.shiftCycles = this.frameCycles();
    }
    for (const incoming of this.incoming) incoming.cycles -= clocks;
    while (this.incoming.length && this.incoming[0].cycles <= 0) this.arrive(this.incoming.shift()!.byte);
    this.updateFlags();
  }

  /**
   * Table 14-6: TXSTA goes to 0000 -010, RCSTA to 0000 000x, and the transmitter and receiver empty. On a PIC18,
   * SPBRGH clears too, and BAUDCON goes to 0100 0-00 (Table 4-4 of DS39632E).
   */
  reset(): void {
    const { data } = this.cpu;
    const { txsta, rcsta, spbrg, spbrgh, baudcon } = this.registers;
    data[txsta] = TRMT;
    data[rcsta] &= 0x01;
    data[spbrg] = 0;
    if (spbrgh !== undefined) data[spbrgh] = 0;
    if (baudcon !== undefined) data[baudcon] = RCIDL;
    this.stopTransmitter();
    this.received = [];
    this.updateFlags();
  }

  private stopTransmitter(): void {
    this.transmitBuffer = null;
    this.shifting = null;
  }

  /**
   * Oscillator cycles a frame takes: start bit, 8 or 9 data bits, stop bit, at 64 or 16 cycles per count of the 8-bit
   * baud rate generator, or with BRG16, 16 or 4 per count of the 16-bit one.
   */
  private frameCycles(): number {
    const { data } = this.cpu;
    const { txsta, rcsta, spbrg, spbrgh, baudcon } = this.registers;
    const bits = data[txsta] & TX9 || data[rcsta] & RX9 ? 11 : 10;
    const high = data[txsta] & BRGH;
    if (baudcon !== undefined && spbrgh !== undefined && data[baudcon] & BRG16) {
      return bits * (high ? 4 : 16) * (((data[spbrgh] << 8) | data[spbrg]) + 1);
    }
    return bits * (high ? 16 : 64) * (data[spbrg] + 1);
  }

  private arrive(byte: number): void {
    const { data } = this.cpu;
    const { rcsta } = this.registers;
    if (!(data[rcsta] & SPEN) || !(data[rcsta] & CREN) || data[rcsta] & OERR) return;
    // A byte that finds the buffer full is lost, and OERR stops the receiver until CREN is cleared.
    if (this.received.length >= RECEIVE_FIFO) data[rcsta] |= OERR;
    else this.received.push(byte);
  }

  private updateFlags(): void {
    const { data } = this.cpu;
    const { rcsta, txsta, pir1 } = this.registers;
    const on = (data[rcsta] & SPEN) !== 0;
    data[txsta] = this.shifting === null ? data[txsta] | TRMT : data[txsta] & ~TRMT;
    const txif = data[txsta] & TXEN && this.transmitBuffer === null;
    const rcif = this.received.length > 0;
    data[pir1] = (data[pir1] & ~(TXIF | RCIF)) | (txif ? TXIF : 0) | (rcif ? RCIF : 0);
    // While the port is on, TX idles high whatever TRISC says; RX stays an input.
    this.ports.setPeripheralOutput(this.pins.tx, on ? true : null, true);
  }
}
