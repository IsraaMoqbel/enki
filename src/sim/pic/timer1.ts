import type { PicCore, PicPeripheral } from './picCpu';
import type { PicPorts } from './picPorts';

// Section 6.0 (Timer1) of the PIC16F87XA datasheet (DS39582B). The PIC18F4550's Timer1 and Timer3 work the same way
// (sections 12.0 and 14.0 of DS39632E), and also have a 16-bit read/write mode.

/** Where a Timer1-like timer's registers and overflow flag are. */
export interface Timer1Registers {
  /** TMRxL, TMRxH and TxCON. */
  low: number;
  high: number;
  control: number;
  /** The bits of TxCON the program can write. */
  writable: number;
  /** The register and bit of the overflow flag (TMRxIF). */
  flags: number;
  flag: number;
  /** The register and bit that run the Timer1 oscillator (T1OSCEN in T1CON), which Timer3 shares. */
  oscillator: [register: number, bit: number];
  /** Whether bit 7 of TxCON is RD16, which puts TMRxH behind a buffer read and written with TMRxL. */
  rd16: boolean;
}

export const PIC16_TIMER1: Timer1Registers = {
  low: 0x0e,
  high: 0x0f,
  control: 0x10,
  writable: 0x3f,
  flags: 0x0c,
  flag: 0x01,
  oscillator: [0x10, 0x08],
  rd16: false,
};
/** T1CON's T1RUN (bit 6) can only be read: Enki's chip never runs from the Timer1 oscillator. */
export const PIC18_TIMER1: Timer1Registers = {
  low: 0xfce,
  high: 0xfcf,
  control: 0xfcd,
  writable: 0xbf,
  flags: 0xf9e,
  flag: 0x01,
  oscillator: [0xfcd, 0x08],
  rd16: true,
};
/** T3CON's bits 6 and 3 (T3CCP2, T3CCP1) pick the CCP modules' timer instead of running an oscillator. */
export const PIC18_TIMER3: Timer1Registers = {
  low: 0xfb2,
  high: 0xfb3,
  control: 0xfb1,
  writable: 0xff,
  flags: 0xfa1,
  flag: 0x02,
  oscillator: [0xfcd, 0x08],
  rd16: true,
};

// TxCON bits (Register 6-1).
const RD16 = 0x80;
const CKPS = 0x30; // prescaler 1:1, 1:2, 1:4 or 1:8
const SYNC = 0x04; // 1: don't synchronize an external clock, so the timer keeps counting during SLEEP
const CS = 0x02; // 1: count an external clock (T1CKI on RC0, or the Timer1 oscillator), 0: instruction cycles
const ON = 0x01;
/** The Timer1 oscillator runs on a 32.768 kHz watch crystal between RC0 and RC1 (section 6.0). */
const CRYSTAL_HZ = 32_768;

/**
 * Timer1 (or a PIC18's Timer3): a 16-bit timer that counts instruction cycles, rising edges on T1CKI, or a 32.768 kHz
 * watch crystal, and sets its flag when it overflows. The pins stay ports while the Timer1 oscillator runs. The CCP
 * modules' capture and compare modes use it.
 */
export class Timer1 implements PicPeripheral {
  readonly registers: Timer1Registers;
  private readonly cpu: PicCore;
  private readonly clockHz: number;
  private prescaler = 0;
  /** Set by a write to TMRxL or TxCON: the cycle that writes doesn't count, as in MPLAB X. */
  private written = false;
  /** How far the crystal is into its next cycle, in oscillator cycles × CRYSTAL_HZ. */
  private crystalPhase = 0;
  /** With RD16, what TMRxH reads and writes: the high byte as TMRxL was last read, or as it's written next. */
  private buffer = 0;
  /** Set by a PIC18's special event trigger: the next count clears TMRx instead. */
  private clearing = false;
  private readonly countListeners: (() => void)[] = [];
  private readonly cycleListeners: (() => void)[] = [];
  private readonly writeListeners: ((value: number) => void)[] = [];

  constructor(cpu: PicCore, clockHz: number, ports: PicPorts, registers = PIC16_TIMER1) {
    this.cpu = cpu;
    this.clockHz = clockHz;
    this.registers = registers;
    const { low, high, control, writable } = registers;
    // A write to TMRxL or TMRxH clears the prescaler.
    cpu.writeHooks[low] = (value) => {
      this.prescaler = 0;
      this.written = true;
      this.clearing = false;
      if (this.rd16()) cpu.data[high] = this.buffer;
      this.writeListeners.forEach((listener) => listener((cpu.data[high] << 8) | value));
    };
    cpu.writeHooks[high] = (value) => {
      this.prescaler = 0;
      this.clearing = false;
      if (this.rd16()) {
        this.buffer = value;
        return true;
      }
      this.writeListeners.forEach((listener) => listener((value << 8) | cpu.data[low]));
    };
    cpu.readHooks[low] = () => {
      if (this.rd16()) this.buffer = cpu.data[high];
      return cpu.data[low];
    };
    cpu.readHooks[high] = () => (this.rd16() ? this.buffer : cpu.data[high]);
    cpu.writeHooks[control] = (value) => {
      cpu.data[control] = (value & writable) | (cpu.data[control] & ~writable);
      this.written = true;
      return true;
    };
    ports.onInput('RC0', (high) => {
      if (high && (cpu.data[control] & (ON | CS)) === (ON | CS) && !this.oscillatorRuns()) this.external();
    });
    this.reset();
  }

  tick(cycles: number): void {
    for (const listener of this.cycleListeners) listener();
    const control = this.cpu.data[this.registers.control];
    const skip = this.written ? 1 : 0;
    this.written = false;
    if (!(control & ON)) return;
    if (!(control & CS)) {
      if (!this.cpu.clockStopped) for (let cycle = skip; cycle < cycles; cycle++) this.count();
      return;
    }
    if (!this.oscillatorRuns()) return;
    this.crystalPhase += cycles * 4 * CRYSTAL_HZ;
    while (this.crystalPhase >= this.clockHz) {
      this.crystalPhase -= this.clockHz;
      this.external();
    }
  }

  /** TxCON, TMRxH and TMRxL keep their values on a reset other than power-on (Table 14-6). */
  reset(): void {
    this.prescaler = 0;
  }

  /** TMRx's count. */
  get value(): number {
    return (this.cpu.data[this.registers.high] << 8) | this.cpu.data[this.registers.low];
  }

  /** Calls `listener` each time TMRx counts, for the CCP modules' compare mode. */
  onCount(listener: () => void): void {
    this.countListeners.push(listener);
  }

  /**
   * Calls `listener` at the end of each instruction cycle, before TMRx counts: its value is then what the cycle's
   * instruction left it.
   */
  onCycle(listener: () => void): void {
    this.cycleListeners.push(listener);
  }

  /** Calls `listener` with TMRx's new value each time the program writes it. */
  onWrite(listener: (value: number) => void): void {
    this.writeListeners.push(listener);
  }

  /** Clears TMRx and its prescaler, as a PIC16 CCP module's special event trigger does (as in MPLAB X). */
  clear(): void {
    this.cpu.data[this.registers.low] = 0;
    this.cpu.data[this.registers.high] = 0;
    this.prescaler = 0;
  }

  /** Makes the next count clear TMRx instead, as a PIC18 CCP module's special event trigger does (as in MPLAB X). */
  clearAtNextCount(): void {
    this.clearing = true;
  }

  private rd16(): boolean {
    return this.registers.rd16 && (this.cpu.data[this.registers.control] & RD16) !== 0;
  }

  private oscillatorRuns(): boolean {
    const [register, bit] = this.registers.oscillator;
    return (this.cpu.data[register] & bit) !== 0;
  }

  /** One external clock. Synchronized to the instruction clock, it stops during SLEEP. */
  private external(): void {
    if (this.cpu.clockStopped && !(this.cpu.data[this.registers.control] & SYNC)) return;
    this.count();
  }

  private count(): void {
    const { data } = this.cpu;
    const { low, high, control, flags, flag } = this.registers;
    this.prescaler++;
    if (this.prescaler < 1 << ((data[control] & CKPS) >> 4)) return;
    this.prescaler = 0;
    if (this.clearing) {
      this.clearing = false;
      data[low] = 0;
      data[high] = 0;
    } else {
      data[low] = (data[low] + 1) & 0xff;
      if (!data[low]) {
        data[high] = (data[high] + 1) & 0xff;
        if (!data[high]) data[flags] |= flag;
      }
    }
    for (const listener of this.countListeners) listener();
  }
}
