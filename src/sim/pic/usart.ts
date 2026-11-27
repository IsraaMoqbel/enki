import { frameBits, type UartFormat } from '../uart';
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
 * The USART in asynchronous mode: 8 or 9 data bits at the baud rate SPBRG and BRGH set. While the port is on, it drives
 * the TX pin, whatever TRISC says: high while idle, and each byte written to TXREG as a frame of bits, which the line
 * listeners see (onLine). Bytes from outside arrive in RCREG (arrive). Synchronous mode isn't simulated.
 */
export class Usart implements PicPeripheral {
  private readonly cpu: PicCore;
  private readonly registers: UsartRegisters;
  private readonly ports: PicPorts;
  /** Its TX and RX pins. */
  readonly pins: NonNullable<PicChip['usart']>;
  private readonly lineListeners = new Set<(high: boolean) => void>();
  /**
   * The byte waiting in TXREG, and the one in the transmit shift register: its frame's bits, with the oscillator
   * cycles the frame takes and has left.
   */
  private transmitBuffer: number | null = null;
  private shifting: boolean[] | null = null;
  private frameLength = 0;
  private shiftCycles = 0;
  /** The TX pin's level while the port is on. */
  private txHigh = true;
  /** Received bytes waiting in RCREG. */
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

  /** Calls `listener` each time the TX pin's level changes while the port is on. Returns a function that stops it. */
  onLine(listener: (high: boolean) => void): () => void {
    this.lineListeners.add(listener);
    return () => this.lineListeners.delete(listener);
  }

  /** Oscillator cycles a bit takes at the baud rate the program set. */
  bitClocks(): number {
    return this.frameCycles() / this.frameBitCount();
  }

  /** How the program frames its bytes: 8 or 9 data bits (TX9, RX9), no parity, one stop bit. */
  format(): UartFormat {
    return { dataBits: this.frameBitCount() - 2, parity: 'none', stopBits: 1 };
  }

  /** Whether the serial port is on (SPEN), in asynchronous mode. */
  get on(): boolean {
    const { data } = this.cpu;
    return (data[this.registers.rcsta] & SPEN) !== 0 && !(data[this.registers.txsta] & SYNC);
  }

  /** A byte the receiver has read from the RX pin, which goes to RCREG if the receiver is on (CREN). */
  arrive(byte: number): void {
    const { data } = this.cpu;
    const { rcsta } = this.registers;
    if (!(data[rcsta] & SPEN) || !(data[rcsta] & CREN) || data[rcsta] & OERR) return;
    // A byte that finds the buffer full is lost, and OERR stops the receiver until CREN is cleared.
    if (this.received.length >= RECEIVE_FIFO) data[rcsta] |= OERR;
    else this.received.push(byte);
    this.updateFlags();
  }

  tick(cycles: number): void {
    // An idle USART has nothing to do; the register hooks keep its flags up to date.
    if (this.shifting === null && this.transmitBuffer === null) return;
    const { data } = this.cpu;
    const { txsta } = this.registers;
    if (this.shifting !== null) {
      this.shiftCycles -= cycles * 4;
      if (this.shiftCycles <= 0) this.shifting = null;
    }
    // TXREG moves to the empty shift register within an instruction cycle (section 10.2.1).
    if (this.shifting === null && this.transmitBuffer !== null && this.on && data[txsta] & TXEN) {
      this.shifting = frameBits(this.transmitBuffer, this.format());
      this.transmitBuffer = null;
      this.frameLength = this.shiftCycles = this.frameCycles();
    }
    // The bit going out now, or high between frames.
    const bits = this.shifting;
    const bit = bits && Math.floor(((this.frameLength - this.shiftCycles) * bits.length) / this.frameLength);
    this.updateFlags(bits ? bits[Math.min(bit!, bits.length - 1)] : true);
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
    this.txHigh = true;
  }

  /**
   * Oscillator cycles a frame takes: start bit, 8 or 9 data bits, stop bit, at 64 or 16 cycles per count of the 8-bit
   * baud rate generator, or with BRG16, 16 or 4 per count of the 16-bit one.
   */
  private frameCycles(): number {
    const { data } = this.cpu;
    const { txsta, spbrg, spbrgh, baudcon } = this.registers;
    const bits = this.frameBitCount();
    const high = data[txsta] & BRGH;
    if (baudcon !== undefined && spbrgh !== undefined && data[baudcon] & BRG16) {
      return bits * (high ? 4 : 16) * (((data[spbrgh] << 8) | data[spbrg]) + 1);
    }
    return bits * (high ? 16 : 64) * (data[spbrg] + 1);
  }

  /** Bits in a frame: start, 8 or 9 data bits, stop. */
  private frameBitCount(): number {
    const { data } = this.cpu;
    return data[this.registers.txsta] & TX9 || data[this.registers.rcsta] & RX9 ? 11 : 10;
  }

  /** Updates the flags, and the TX pin, at `txHigh` while the port is on. */
  private updateFlags(txHigh = this.txHigh): void {
    const { data } = this.cpu;
    const { rcsta, txsta, pir1 } = this.registers;
    const on = (data[rcsta] & SPEN) !== 0;
    data[txsta] = this.shifting === null ? data[txsta] | TRMT : data[txsta] & ~TRMT;
    const txif = data[txsta] & TXEN && this.transmitBuffer === null;
    const rcif = this.received.length > 0;
    data[pir1] = (data[pir1] & ~(TXIF | RCIF)) | (txif ? TXIF : 0) | (rcif ? RCIF : 0);
    // While the port is on, TX is the USART's whatever TRISC says; RX stays an input.
    this.ports.setPeripheralOutput(this.pins.tx, on ? txHigh : null, true);
    if (on && txHigh !== this.txHigh) {
      this.txHigh = txHigh;
      this.lineListeners.forEach((listener) => listener(txHigh));
    }
  }
}
