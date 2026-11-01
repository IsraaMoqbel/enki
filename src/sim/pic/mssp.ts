import type { I2cDevice } from '../board';
import type { PicCore, PicPeripheral } from './picCpu';

// Section 9.0 (the MSSP module) of the PIC16F87XA datasheet (DS39582B), in I2C master mode. The PIC18F4550's MSSP
// works the same way at other addresses, with SSPCON called SSPCON1 (section 19.0 of DS39632E).

/** Where the MSSP's registers are. SSPIF is bit 3 of `pir1`. */
export interface MsspRegisters {
  pir1: number;
  sspbuf: number;
  sspcon: number;
  sspcon2: number;
  sspadd: number;
  sspstat: number;
}

export const PIC16_MSSP: MsspRegisters = {
  pir1: 0x0c,
  sspbuf: 0x13,
  sspcon: 0x14,
  sspcon2: 0x91,
  sspadd: 0x93,
  sspstat: 0x94,
};
export const PIC18_MSSP: MsspRegisters = {
  pir1: 0xf9e,
  sspbuf: 0xfc9,
  sspcon: 0xfc6,
  sspcon2: 0xfc5,
  sspadd: 0xfc8,
  sspstat: 0xfc7,
};

const SSPIF = 0x08;
// SSPCON bits in I2C mode.
const WCOL = 0x80;
const SSPOV = 0x40;
const SSPEN = 0x20;
const SSPM = 0x0f;
const I2C_MASTER = 0x08; // SSPM = 1000: clock = FOSC / (4 × (SSPADD + 1))
// SSPCON2 bits.
const ACKSTAT = 0x40; // 1: the device didn't acknowledge
const ACKEN = 0x10;
const RCEN = 0x08;
const PEN = 0x04;
const RSEN = 0x02;
const SEN = 0x01;
// SSPSTAT bits in I2C mode; all but SMP and CKE are read-only.
const P = 0x10;
const S = 0x08;
const R_W = 0x04; // in master mode: a byte is being sent
const BF = 0x01;

type Operation = 'start' | 'stop' | 'send' | 'receive' | 'acknowledge';

/**
 * The MSSP module as an I2C bus controller (master), which is how programs talk to I2C parts such as an LCD backpack.
 * Each operation (start, repeated start, stop, sending or receiving a byte, acknowledging) takes its time on the bus
 * at the clock SSPADD sets, then sets SSPIF. SPI and I2C device (slave) modes aren't simulated.
 */
export class Mssp implements PicPeripheral {
  readonly devices = new Map<number, I2cDevice>();
  private readonly cpu: PicCore;
  private readonly registers: MsspRegisters;
  private operation: Operation | null = null;
  private remaining = 0;
  /** The device the bus is talking to, and whether the next byte sent is an address. */
  private device: I2cDevice | undefined;
  private addressNext = false;
  private byte = 0;

  constructor(cpu: PicCore, registers = PIC16_MSSP) {
    this.cpu = cpu;
    this.registers = registers;
    const { sspbuf, sspcon, sspcon2, sspstat } = registers;
    cpu.writeHooks[sspcon2] = (value) => {
      const { data } = cpu;
      // ACKSTAT is read-only. Setting one of SEN, RSEN, PEN, RCEN or ACKEN starts that operation, if the bus is idle.
      data[sspcon2] = (value & ~ACKSTAT) | (data[sspcon2] & ACKSTAT);
      const requested = value & (SEN | RSEN | PEN | RCEN | ACKEN);
      if (!this.master() || this.operation || !requested) return true;
      if (requested & (SEN | RSEN)) this.begin('start', 1);
      else if (requested & PEN) this.begin('stop', 1);
      else if (requested & RCEN) this.begin('receive', 8);
      else this.begin('acknowledge', 1);
      return true;
    };
    cpu.writeHooks[sspstat] = (value) => {
      cpu.data[sspstat] = (value & 0xc0) | (cpu.data[sspstat] & 0x3f);
      return true;
    };
    cpu.writeHooks[sspbuf] = (value) => {
      if (!this.master()) return;
      // Writing while the bus is busy is a collision: WCOL is set and the byte is ignored.
      if (this.operation) {
        cpu.data[sspcon] |= WCOL;
        return true;
      }
      cpu.data[sspstat] |= BF | R_W;
      this.byte = value;
      this.begin('send', 9);
    };
    cpu.readHooks[sspbuf] = () => {
      cpu.data[sspstat] &= ~BF;
      return cpu.data[sspbuf];
    };
    this.reset();
  }

  tick(cycles: number): void {
    if (!this.operation) return;
    this.remaining -= cycles * 4;
    if (this.remaining <= 0) this.finish();
  }

  /** Table 14-6: SSPCON, SSPCON2 and SSPSTAT clear on every reset. */
  reset(): void {
    const { data } = this.cpu;
    data[this.registers.sspcon] = 0;
    data[this.registers.sspcon2] = 0;
    data[this.registers.sspstat] = 0;
    this.operation = null;
    this.device = undefined;
  }

  private master(): boolean {
    return (this.cpu.data[this.registers.sspcon] & (SSPEN | SSPM)) === (SSPEN | I2C_MASTER);
  }

  /** Starts an operation that takes `clocks` periods of the bus clock. */
  private begin(operation: Operation, clocks: number): void {
    this.operation = operation;
    this.remaining = clocks * 4 * (this.cpu.data[this.registers.sspadd] + 1);
  }

  private finish(): void {
    const { data } = this.cpu;
    const { pir1, sspbuf, sspcon, sspcon2, sspstat } = this.registers;
    const operation = this.operation;
    this.operation = null;
    switch (operation) {
      case 'start':
        // A repeated start also ends the transfer before it.
        this.device?.stop();
        this.device = undefined;
        this.addressNext = true;
        data[sspstat] = (data[sspstat] & ~P) | S;
        break;
      case 'stop':
        this.device?.stop();
        this.device = undefined;
        data[sspstat] = (data[sspstat] & ~S) | P;
        break;
      case 'send': {
        let acknowledged: boolean;
        if (this.addressNext) {
          this.addressNext = false;
          this.device = this.devices.get(this.byte >> 1);
          acknowledged = this.device?.connect((this.byte & 1) === 1) ?? false;
          if (!acknowledged) this.device = undefined;
        } else {
          acknowledged = this.device?.write(this.byte) ?? false;
        }
        data[sspstat] &= ~(BF | R_W);
        data[sspcon2] = acknowledged ? data[sspcon2] & ~ACKSTAT : data[sspcon2] | ACKSTAT;
        break;
      }
      case 'receive':
        // A byte received before the last one was read sets SSPOV.
        if (data[sspstat] & BF) data[sspcon] |= SSPOV;
        data[sspbuf] = this.device?.read() ?? 0xff;
        data[sspstat] |= BF;
        break;
      case 'acknowledge':
        break;
    }
    // The bit that started the operation clears when it's done.
    data[sspcon2] &= ~(SEN | RSEN | PEN | RCEN | ACKEN);
    data[pir1] |= SSPIF;
  }
}
