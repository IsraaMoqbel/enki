import type { CcpModule } from './chips';
import type { PicCore, PicPeripheral } from './picCpu';
import type { PicPorts } from './picPorts';
import type { Timer1 } from './timer1';
import type { Timer2 } from './timer2';

// Section 8.0 (the capture/compare/PWM modules) of the PIC16F87XA datasheet (DS39582B). The PIC18F4550's CCP1 and CCP2
// work the same way (sections 15.0 and 16.0 of DS39632E), and can also toggle their pin on a compare; T3CON picks
// whether each captures and compares with Timer1 or Timer3.

// CCPxCON bits (Register 8-1).
const DC_LOW_BITS = 0x30; // the PWM duty cycle's two low bits
const MODE = 0x0f;
// Modes.
const OFF = 0x0;
const COMPARE_TOGGLE = 0x2;
const CAPTURE_FALLING = 0x4; // 0x5 captures every rising edge
const CAPTURE_4TH_RISING = 0x6;
const CAPTURE_16TH_RISING = 0x7;
const COMPARE_SET = 0x8;
const COMPARE_CLEAR = 0x9;
const COMPARE_SPECIAL_EVENT = 0xb;
const PWM = 0xc; // 11xx

/**
 * A capture/compare/PWM module. Capture copies TMR1 into CCPRx on an edge at its pin; compare acts when TMR1 reaches
 * CCPRx (sets or clears the pin, or resets TMR1 as a special event); PWM drives the pin high at the start of each
 * Timer2 period and low after the duty cycle.
 */
export class Ccp implements PicPeripheral {
  private readonly cpu: PicCore;
  private readonly ports: PicPorts;
  /** The timer it captures and compares with now: Timer1, or on a PIC18 the one T3CON picks. */
  private readonly timer: () => Timer1;
  private readonly timer2: Timer2;
  private readonly adc: { start(): void } | null;
  private readonly module: CcpModule;
  /** The compare output, which drives the pin in modes 1000 and 1001. Clearing CCPxCON sets it low. */
  private compareOutput = false;
  private edges = 0;
  /** Instruction cycles until a special event trigger resets TMR1, or 0. */
  private specialEvent = 0;
  /** On a PIC18, whether the timer came to equal CCPRx as the last cycle ended (matchesWhenEqual). */
  private arrived = false;
  /** The PWM output, and the oscillator cycle at which it goes low. */
  private pwmHigh = false;
  private pwmFallsAt = 0;

  /**
   * `timers` are the timers it can capture and compare with, `timer` says which it uses now, and `pwm` is Timer2, which
   * times PWM.
   */
  constructor(
    cpu: PicCore,
    ports: PicPorts,
    timers: { capture: Timer1[]; timer: () => Timer1; pwm: Timer2 },
    module: CcpModule,
    adc: { start(): void } | null,
  ) {
    this.cpu = cpu;
    this.ports = ports;
    this.timer = timers.timer;
    this.timer2 = timers.pwm;
    this.module = module;
    this.adc = adc;
    const { con, low, high, writable } = module;
    cpu.writeHooks[con] = (value) => {
      const mode = value & MODE;
      if (mode !== (cpu.data[con] & MODE)) {
        this.edges = 0;
        this.specialEvent = 0;
        this.pwmHigh = false;
        if (mode === OFF) this.compareOutput = false;
      }
      cpu.data[con] = value & writable;
      this.updatePin();
      return true;
    };
    // CCPRxH holds the duty cycle in use, and the program can't write it, in PWM mode.
    cpu.writeHooks[high] = () => this.mode() >= PWM;
    for (const timer of timers.capture) {
      timer.onCount(() => {
        if (this.timer() === timer) this.compare();
      });
      if (module.matchesWhenEqual) timer.onCycle(() => this.hold(timer));
      // A write that moves the timer off CCPRx cancels a special event trigger that hasn't acted yet (as in MPLAB X).
      timer.onWrite((value) => {
        if (this.timer() === timer && value !== ((cpu.data[high] << 8) | cpu.data[low])) this.specialEvent = 0;
      });
    }
    this.timer2.onPeriod(() => this.startPwmPeriod());
    ports.onInput(module.pin, (high) => this.capture(high));
    this.reset();
  }

  tick(): void {
    // A PIC16's special event trigger acts in the cycle after TMR1 reaches CCPRx: TMR1 goes to 0, CCPxIF is set, and
    // CCP2 starts the A/D (as in MPLAB X). So TMR1 counts from 0 to CCPRx.
    if (this.specialEvent && --this.specialEvent === 0) {
      this.timer().clear();
      this.flag();
      if (this.module.startsAdc) this.adc?.start();
    }
    if (this.pwmHigh && this.cpu.cycles >= this.pwmFallsAt) {
      this.pwmHigh = false;
      this.updatePin();
    }
  }

  reset(): void {
    this.cpu.data[this.module.con] = 0;
    this.compareOutput = false;
    this.edges = 0;
    this.specialEvent = 0;
    this.pwmHigh = false;
    this.updatePin();
  }

  private mode(): number {
    return this.cpu.data[this.module.con] & MODE;
  }

  private flag(): void {
    this.cpu.data[this.module.flags] |= this.module.flag;
  }

  private updatePin(): void {
    const mode = this.mode();
    const compares = mode === COMPARE_SET || mode === COMPARE_CLEAR || (mode === COMPARE_TOGGLE && this.module.toggles);
    const output = mode >= PWM ? this.pwmHigh : compares ? this.compareOutput : null;
    this.ports.setPeripheralOutput(this.module.pin, output);
  }

  private capture(high: boolean): void {
    const mode = this.mode();
    if (mode < CAPTURE_FALLING || mode > CAPTURE_16TH_RISING || high === (mode === CAPTURE_FALLING)) return;
    const every = mode === CAPTURE_4TH_RISING ? 4 : mode === CAPTURE_16TH_RISING ? 16 : 1;
    if (++this.edges < every) return;
    this.edges = 0;
    const { data } = this.cpu;
    const value = this.timer().value;
    data[this.module.low] = value & 0xff;
    data[this.module.high] = value >> 8;
    this.flag();
  }

  private ccpr(): number {
    return (this.cpu.data[this.module.high] << 8) | this.cpu.data[this.module.low];
  }

  /** Whether it's in a compare mode. */
  private comparing(): boolean {
    const mode = this.mode();
    return (mode === COMPARE_TOGGLE && this.module.toggles) || (mode >= COMPARE_SET && mode <= COMPARE_SPECIAL_EVENT);
  }

  /** Called after each count of the timer it compares with: a match as the timer comes to equal CCPRx. */
  private compare(): void {
    if (this.timer().value !== this.ccpr()) return;
    if (this.module.matchesWhenEqual) this.arrived = true;
    if (!this.comparing()) return;
    if (!this.module.matchesWhenEqual && this.mode() === COMPARE_SPECIAL_EVENT) this.specialEvent = 2;
    else this.match(true);
  }

  /**
   * A PIC18's match lasts the cycle after the timer comes to equal CCPRx, unless an instruction writes the timer in
   * it: the flag, a set or cleared pin and CCP2's start of the A/D hold through that cycle, so an instruction in it
   * can't clear the flag, and a conversion that ends in it is followed by another (as in MPLAB X). A compare mode set
   * in that cycle matches too. A toggle happens once, as the timer arrives.
   */
  private hold(timer: Timer1): void {
    if (!this.arrived || this.timer() !== timer) return;
    this.arrived = false;
    if (this.comparing() && timer.value === this.ccpr()) this.match(false);
  }

  /**
   * What a match does: sets CCPxIF, and sets, clears or (as the timer arrives) toggles the pin. A PIC18's special event
   * trigger clears the timer at its next count and has CCP2 start the A/D.
   */
  private match(arriving: boolean): void {
    const mode = this.mode();
    this.flag();
    if (mode === COMPARE_SPECIAL_EVENT) {
      if (arriving) this.timer().clearAtNextCount();
      if (this.module.startsAdc) this.adc?.start();
      return;
    }
    if (mode === COMPARE_TOGGLE) {
      if (!arriving) return;
      this.compareOutput = !this.compareOutput;
    } else if (mode === COMPARE_SET || mode === COMPARE_CLEAR) {
      this.compareOutput = mode === COMPARE_SET;
    } else {
      return;
    }
    this.updatePin();
  }

  /** TMR2 started a period: CCPRxL and the low bits become the duty cycle in use, and the pin goes high (section 8.3). */
  private startPwmPeriod(): void {
    if (this.mode() < PWM) return;
    const { data } = this.cpu;
    const { con, low, high } = this.module;
    data[high] = data[low];
    const duty = (data[low] << 2) | ((data[con] & DC_LOW_BITS) >> 4);
    // The duty cycle counts oscillator cycles through the prescaler: duty × TOSC × prescale.
    this.pwmFallsAt = this.cpu.cycles + (duty * this.timer2.clocksPerCount) / 4;
    this.pwmHigh = duty > 0;
    this.updatePin();
  }
}
