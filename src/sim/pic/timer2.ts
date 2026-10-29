import type { PicCpu, PicPeripheral } from './picCpu';

// Section 7.0 (Timer2) of the PIC16F87XA datasheet (DS39582B).

const TMR2 = 0x11;
const T2CON = 0x12;
const PR2 = 0x92;
const PIR1 = 0x0c;
const TMR2IF = 0x02;
// T2CON bits (Register 7-1).
const TOUTPS = 0x78; // postscaler 1:1 to 1:16
const TMR2ON = 0x04;
const T2CKPS = 0x03; // prescaler 1:1, 1:4 or 1:16
const PRESCALES = [1, 4, 16, 16];

/**
 * Timer2: an 8-bit timer that counts instruction cycles up to PR2, then starts again from 0. Each time it starts again
 * it clocks the postscaler, which sets TMR2IF, and starts a PWM period for the CCP modules.
 */
export class Timer2 implements PicPeripheral {
  private readonly cpu: PicCpu;
  private prescaler = 0;
  private postscaler = 0;
  /** Set by a write to TMR2 or T2CON: the cycle that writes doesn't count, as in MPLAB X. */
  private written = false;
  private readonly periodListeners: (() => void)[] = [];

  constructor(cpu: PicCpu) {
    this.cpu = cpu;
    // Writing TMR2 or T2CON clears the prescaler and postscaler (section 7.1).
    cpu.writeHooks[TMR2] = () => this.clearScalers();
    cpu.writeHooks[T2CON] = (value) => {
      this.clearScalers();
      cpu.data[T2CON] = value & 0x7f;
      return true;
    };
    this.reset();
  }

  tick(cycles: number): void {
    const { data } = this.cpu;
    const t2con = data[T2CON];
    const skip = this.written ? 1 : 0;
    this.written = false;
    if (!(t2con & TMR2ON) || this.cpu.sleeping) return;
    for (let cycle = skip; cycle < cycles; cycle++) {
      if (++this.prescaler < PRESCALES[t2con & T2CKPS]) continue;
      this.prescaler = 0;
      if (data[TMR2] !== data[PR2]) {
        data[TMR2] = (data[TMR2] + 1) & 0xff;
        continue;
      }
      data[TMR2] = 0;
      for (const listener of this.periodListeners) listener();
      if (++this.postscaler <= (t2con & TOUTPS) >> 3) continue;
      this.postscaler = 0;
      data[PIR1] |= TMR2IF;
    }
  }

  /** Calls `listener` each time TMR2 starts again from 0 after matching PR2: the start of a PWM period. */
  onPeriod(listener: () => void): void {
    this.periodListeners.push(listener);
  }

  /** Oscillator cycles per count of TMR2: 4 times the prescaler. */
  get clocksPerCount(): number {
    return 4 * PRESCALES[this.cpu.data[T2CON] & T2CKPS];
  }

  /** Table 14-6: TMR2 and T2CON clear and PR2 goes to FFh on every reset. */
  reset(): void {
    const { data } = this.cpu;
    data[TMR2] = 0;
    data[T2CON] = 0;
    data[PR2] = 0xff;
    this.clearScalers();
  }

  private clearScalers(): boolean {
    this.prescaler = 0;
    this.postscaler = 0;
    this.written = true;
    return false;
  }
}
