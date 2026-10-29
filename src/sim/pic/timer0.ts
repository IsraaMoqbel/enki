import { INTCON, OPTION_REG, type PicCpu, type PicPeripheral } from './picCpu';
import type { PicPorts } from './picPorts';

// Section 5.0 (Timer0) and section 14.13 (watchdog timer) of the PIC16F87XA datasheet (DS39582B).

export const TMR0 = 0x01;
const TMR0IF = 0x04; // INTCON
// OPTION_REG bits (Register 2-2).
const T0CS = 0x20; // 1: count edges on T0CKI (RA4), 0: count instruction cycles
const T0SE = 0x10; // 1: count falling edges on T0CKI, 0: rising edges
const PSA = 0x08; // 1: the prescaler is the watchdog's, 0: it is Timer0's
const PS = 0x07;
/** Config word bit: the watchdog timer runs (Register 14-1). */
const WDTE = 0x04;
/** The watchdog's period without the postscaler: 18 ms typical (parameter 31 in section 17.0), from its own RC oscillator. */
const WATCHDOG_SECONDS = 0.018;
/** Instruction cycles a write to TMR0 holds it still: its own and the two after it (section 5.0). */
const WRITE_INHIBIT = 3;

/**
 * Timer0 and the watchdog timer, which share one prescaler: OPTION_REG's PSA gives it to one, and the other runs 1:1.
 * Timer0 counts instruction cycles or edges on T0CKI and sets TMR0IF when it overflows. The watchdog, when the config
 * word turns it on, resets the chip (or wakes it from SLEEP) unless CLRWDT runs in time.
 */
export class Timer0 implements PicPeripheral {
  private readonly cpu: PicCpu;
  /** Oscillator cycles per watchdog period. */
  private readonly watchdogPeriod: number;
  private prescaler = 0;
  private inhibit = 0;
  /** Oscillator cycles since the watchdog was last cleared. */
  private watchdogCycles = 0;

  constructor(cpu: PicCpu, clockHz: number, ports: PicPorts) {
    this.cpu = cpu;
    this.watchdogPeriod = Math.round(WATCHDOG_SECONDS * clockHz);
    cpu.writeHooks[TMR0] = () => {
      // A write also clears the prescaler while Timer0 has it.
      this.inhibit = WRITE_INHIBIT;
      if (!(cpu.data[OPTION_REG] & PSA)) this.prescaler = 0;
    };
    // The postscaler, when the watchdog has it, is cleared too: watchdogCycles counts through it.
    cpu.onClearWatchdog = () => (this.watchdogCycles = 0);
    ports.onInput('RA4', (high) => {
      const option = cpu.data[OPTION_REG];
      // T0CKI is synchronized to the instruction clock, which stops during SLEEP.
      if (option & T0CS && !cpu.sleeping && high === !(option & T0SE)) this.count();
    });
  }

  tick(cycles: number): void {
    const option = this.cpu.data[OPTION_REG];
    for (let cycle = 0; cycle < cycles; cycle++) {
      if (this.inhibit > 0) this.inhibit--;
      else if (!(option & T0CS) && !this.cpu.sleeping) this.count();
    }
    if (this.cpu.config & WDTE) this.watchdog(cycles);
  }

  reset(): void {
    // OPTION_REG and TMR0IF are the CPU's to reset; TMR0 keeps its value.
    this.prescaler = 0;
    this.inhibit = 0;
    this.watchdogCycles = 0;
  }

  /** One clock for Timer0, through the prescaler if Timer0 has it (1:2 to 1:256). */
  private count(): void {
    const option = this.cpu.data[OPTION_REG];
    if (!(option & PSA)) {
      this.prescaler = (this.prescaler + 1) & 0xff;
      if (this.prescaler & ((2 << (option & PS)) - 1)) return;
    }
    const value = (this.cpu.data[TMR0] + 1) & 0xff;
    this.cpu.data[TMR0] = value;
    if (value === 0) this.cpu.data[INTCON] |= TMR0IF;
  }

  /** Runs the watchdog, through the postscaler if it has it (1:1 to 1:128). */
  private watchdog(cycles: number): void {
    const option = this.cpu.data[OPTION_REG];
    const postscale = option & PSA ? 1 << (option & PS) : 1;
    this.watchdogCycles += cycles * 4; // four oscillator cycles to an instruction cycle
    if (this.watchdogCycles < this.watchdogPeriod * postscale) return;
    this.watchdogCycles = 0;
    this.cpu.watchdogTimeout();
  }
}
