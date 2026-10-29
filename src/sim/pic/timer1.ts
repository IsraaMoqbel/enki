import type { PicCpu, PicPeripheral } from './picCpu';
import type { PicPorts } from './picPorts';

// Section 6.0 (Timer1) of the PIC16F87XA datasheet (DS39582B).

const TMR1L = 0x0e;
const TMR1H = 0x0f;
const T1CON = 0x10;
const PIR1 = 0x0c;
const TMR1IF = 0x01;
// T1CON bits (Register 6-1).
const T1CKPS = 0x30; // prescaler 1:1, 1:2, 1:4 or 1:8
const T1OSCEN = 0x08; // the Timer1 oscillator runs
const T1SYNC = 0x04; // 1: don't synchronize an external clock, so Timer1 keeps counting during SLEEP
const TMR1CS = 0x02; // 1: count an external clock (T1CKI on RC0, or the Timer1 oscillator), 0: instruction cycles
const TMR1ON = 0x01;
/** The Timer1 oscillator runs on a 32.768 kHz watch crystal between RC0 and RC1 (section 6.0). */
const CRYSTAL_HZ = 32_768;

/**
 * Timer1: a 16-bit timer that counts instruction cycles, rising edges on T1CKI, or a 32.768 kHz watch crystal, and sets
 * TMR1IF when it overflows. The pins stay ports while the Timer1 oscillator runs. The CCP modules' capture and
 * compare modes use it.
 */
export class Timer1 implements PicPeripheral {
  private readonly cpu: PicCpu;
  private readonly clockHz: number;
  private prescaler = 0;
  /** Set by a write to TMR1L or T1CON: the cycle that writes doesn't count, as in MPLAB X. */
  private written = false;
  /** How far the crystal is into its next cycle, in oscillator cycles × CRYSTAL_HZ. */
  private crystalPhase = 0;
  private readonly countListeners: (() => void)[] = [];
  private readonly writeListeners: ((value: number) => void)[] = [];

  constructor(cpu: PicCpu, clockHz: number, ports: PicPorts) {
    this.cpu = cpu;
    this.clockHz = clockHz;
    // A write to TMR1L or TMR1H clears the prescaler.
    cpu.writeHooks[TMR1L] = (value) => {
      this.prescaler = 0;
      this.written = true;
      this.writeListeners.forEach((listener) => listener((cpu.data[TMR1H] << 8) | value));
    };
    cpu.writeHooks[TMR1H] = (value) => {
      this.prescaler = 0;
      this.writeListeners.forEach((listener) => listener((value << 8) | cpu.data[TMR1L]));
    };
    cpu.writeHooks[T1CON] = (value) => {
      cpu.data[T1CON] = value & 0x3f;
      this.written = true;
      return true;
    };
    ports.onInput('RC0', (high) => {
      if (high && (cpu.data[T1CON] & (TMR1ON | TMR1CS | T1OSCEN)) === (TMR1ON | TMR1CS)) this.external();
    });
    this.reset();
  }

  tick(cycles: number): void {
    const t1con = this.cpu.data[T1CON];
    const skip = this.written ? 1 : 0;
    this.written = false;
    if (!(t1con & TMR1ON)) return;
    if (!(t1con & TMR1CS)) {
      if (!this.cpu.sleeping) for (let cycle = skip; cycle < cycles; cycle++) this.count();
      return;
    }
    if (!(t1con & T1OSCEN)) return;
    this.crystalPhase += cycles * 4 * CRYSTAL_HZ;
    while (this.crystalPhase >= this.clockHz) {
      this.crystalPhase -= this.clockHz;
      this.external();
    }
  }

  /** T1CON, TMR1H and TMR1L keep their values on a reset other than power-on (Table 14-6). */
  reset(): void {
    this.prescaler = 0;
  }

  /** Calls `listener` each time TMR1 counts, for the CCP modules' compare mode. */
  onCount(listener: () => void): void {
    this.countListeners.push(listener);
  }

  /** Calls `listener` with TMR1's new value each time the program writes TMR1L or TMR1H. */
  onWrite(listener: (value: number) => void): void {
    this.writeListeners.push(listener);
  }

  /** Clears TMR1 and its prescaler, as a CCP module's special event trigger does (as in MPLAB X). */
  clear(): void {
    this.cpu.data[TMR1L] = 0;
    this.cpu.data[TMR1H] = 0;
    this.prescaler = 0;
  }

  /** One external clock. Synchronized to the instruction clock, it stops during SLEEP. */
  private external(): void {
    if (this.cpu.sleeping && !(this.cpu.data[T1CON] & T1SYNC)) return;
    this.count();
  }

  private count(): void {
    const { data } = this.cpu;
    this.prescaler++;
    if (this.prescaler < 1 << ((data[T1CON] & T1CKPS) >> 4)) return;
    this.prescaler = 0;
    data[TMR1L] = (data[TMR1L] + 1) & 0xff;
    if (!data[TMR1L]) {
      data[TMR1H] = (data[TMR1H] + 1) & 0xff;
      if (!data[TMR1H]) data[PIR1] |= TMR1IF;
    }
    for (const listener of this.countListeners) listener();
  }
}
