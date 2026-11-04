import type { AVRIOPort, CPU } from 'avr8js';

// avr8js doesn't export the type of its interrupts.
type AVRInterruptConfig = Parameters<CPU['setInterruptFlag']>[0];

type Channel = 'A' | 'B' | 'D';
const CHANNELS: readonly Channel[] = ['A', 'B', 'D'];

/** A pin: its port's PORT address and its bit. */
interface OutputPin {
  port: number;
  bit: number;
}

/** Where Timer4's registers are in data memory, its interrupt vectors (in words), and its compare outputs' pins. */
export interface Timer4Config {
  TCNT: number;
  TC4H: number;
  TCCRA: number;
  TCCRB: number;
  TCCRC: number;
  TCCRD: number;
  OCRA: number;
  OCRB: number;
  OCRC: number;
  OCRD: number;
  TIMSK: number;
  TIFR: number;
  compAInterrupt: number;
  compBInterrupt: number;
  compDInterrupt: number;
  ovfInterrupt: number;
  /** Each compare output's pin (OC4x) and its complement's (~OC4x). */
  outputs: Record<Channel, { pin: OutputPin; inverse: OutputPin }>;
}

// avr8js's PinOverrideMode, which it doesn't export: what a timer's compare output does to a pin.
type PinOverrideMode = Parameters<AVRIOPort['timerOverridePin']>[1];
const RELEASE = 0 as PinOverrideMode;
const SET = 2 as PinOverrideMode;
const CLEAR = 3 as PinOverrideMode;

// TIMSK4 and TIFR4 bits.
const FLAGS: Record<Channel | 'overflow', number> = { A: 1 << 6, B: 1 << 5, D: 1 << 7, overflow: 1 << 2 };
// CS43:0 picks the clock: stopped, then the system clock divided by 1, 2, 4, … 16384.
const CS_MASK = 0x0f;
const PSR4 = 1 << 6;
// TCCR4C's COM4A and COM4B bits are shadows of TCCR4A's.
const SHADOW_MASK = 0xf0;

/**
 * The ATmega32U4's 10-bit high-speed Timer/Counter4, which Arduino's core uses for PWM on the Leonardo's pins 13
 * (OC4A) and 6 (OC4D), from the datasheet. It counts on the system clock up to TOP (OCR4C), then back to 0 (single
 * slope, WGM41:40 = 00 or 10) or down to 0 (dual slope, 01 or 11). A channel with its PWM4x bit set makes PWM: in
 * fast PWM, OC4x is high from 0 to its compare value; in phase and frequency correct PWM, while the counter is below
 * it (or at it, counting down); COM4x1:0 = 11 inverts it, and 01 drives ~OC4x with its inverse too. A channel without
 * its PWM4x bit toggles, clears or sets OC4x at a compare match. Each compare match and each overflow (TOP to 0, or
 * reaching 0 counting down) sets its flag in TIFR4 and interrupts if TIMSK4 says so. In PWM modes the compare values
 * take effect at the next overflow. A byte written to TC4H gives a 10-bit write to TCNT4 or OCR4x its top two bits,
 * and reading TCNT4 or OCR4x leaves theirs there.
 *
 * Not simulated: the PLL's faster clock for it (PLLFRQ's PLLTM), dead time, the PWM6 modes' steering of one
 * waveform to six pins, fault protection, enhanced mode and forced compare matches (FOC4x).
 *
 * The counter is worked out from the clock cycles that have passed, and the timer wakes only when it reaches a value
 * where something happens: a compare value, the one after it, TOP or 0.
 */
export class AvrTimer4 {
  private readonly cpu: CPU;
  private readonly config: Timer4Config;
  private readonly interrupts: Record<Channel | 'overflow', AVRInterruptConfig>;
  private tcnt = 0;
  private down = false;
  /** The cycle the counter last counted at (or started from), and the cycles each count takes; 0 while stopped. */
  private lastCycle = 0;
  private divider = 0;
  /**
   * The compare values in use, and those written that take effect at the next overflow in PWM modes. OCR4C, TOP,
   * starts at its highest 8-bit value.
   */
  private readonly ocr: Record<Channel | 'C', number> = { A: 0, B: 0, C: 0xff, D: 0 };
  private readonly nextOcr: Record<Channel | 'C', number> = { A: 0, B: 0, C: 0xff, D: 0 };
  /** Each channel's output while it doesn't make PWM, which compare matches toggle, clear or set. */
  private readonly latched: Record<Channel, boolean> = { A: false, B: false, D: false };
  /** The pins the timer drives, by "port bit", with the level it last gave each. */
  private readonly driven = new Map<string, boolean>();

  constructor(cpu: CPU, config: Timer4Config) {
    this.cpu = cpu;
    this.config = config;
    const interrupt = (address: number, mask: number): AVRInterruptConfig => ({
      address,
      flagRegister: config.TIFR,
      flagMask: mask,
      enableRegister: config.TIMSK,
      enableMask: mask,
    });
    this.interrupts = {
      A: interrupt(config.compAInterrupt, FLAGS.A),
      B: interrupt(config.compBInterrupt, FLAGS.B),
      D: interrupt(config.compDInterrupt, FLAGS.D),
      overflow: interrupt(config.ovfInterrupt, FLAGS.overflow),
    };
    cpu.data[config.OCRC] = 0xff;

    const { data, readHooks, writeHooks } = cpu;
    const tenBits = (low: number) => ((data[config.TC4H] & 0x03) << 8) | low;
    readHooks[config.TCNT] = () => {
      this.sync();
      data[config.TC4H] = this.tcnt >> 8;
      return this.tcnt & 0xff;
    };
    writeHooks[config.TCNT] = (value) => {
      this.sync();
      this.tcnt = tenBits(value) % (this.top + 1);
      this.update();
      return true;
    };
    for (const name of ['A', 'B', 'C', 'D'] as const) {
      const address = config[`OCR${name}`];
      readHooks[address] = () => {
        data[config.TC4H] = this.nextOcr[name] >> 8;
        return this.nextOcr[name] & 0xff;
      };
      writeHooks[address] = (value) => {
        this.sync();
        this.nextOcr[name] = tenBits(value);
        if (!this.pwm) this.ocr[name] = this.nextOcr[name];
        data[address] = value;
        this.update();
        return true;
      };
    }
    writeHooks[config.TCCRA] = (value) => {
      this.sync();
      data[config.TCCRA] = value;
      data[config.TCCRC] = (data[config.TCCRC] & ~SHADOW_MASK) | (value & SHADOW_MASK);
      this.update();
      return true;
    };
    writeHooks[config.TCCRC] = (value) => {
      this.sync();
      data[config.TCCRC] = value;
      data[config.TCCRA] = (data[config.TCCRA] & ~SHADOW_MASK) | (value & SHADOW_MASK);
      this.update();
      return true;
    };
    writeHooks[config.TCCRB] = (value) => {
      this.sync();
      const cs = value & CS_MASK;
      const divider = cs ? 2 ** (cs - 1) : 0;
      // PSR4 restarts the prescaler, and clears itself.
      if (divider !== this.divider || value & PSR4) this.lastCycle = cpu.cycles;
      this.divider = divider;
      data[config.TCCRB] = value & ~PSR4;
      this.update();
      return true;
    };
    writeHooks[config.TCCRD] = (value) => {
      this.sync();
      data[config.TCCRD] = value;
      // A counter past TOP or going the wrong way for the new mode starts over.
      if (!this.dualSlope) this.down = false;
      this.update();
      return true;
    };
    writeHooks[config.TIMSK] = (value) => {
      data[config.TIMSK] = value;
      for (const interrupt of Object.values(this.interrupts)) cpu.updateInterruptEnable(interrupt, value);
      return true;
    };
    // Writing 1 to a flag clears it.
    writeHooks[config.TIFR] = (value) => {
      for (const interrupt of Object.values(this.interrupts)) cpu.clearInterruptByFlag(interrupt, value);
      return true;
    };
  }

  private get top(): number {
    return this.ocr.C;
  }

  private get dualSlope(): boolean {
    return (this.cpu.data[this.config.TCCRD] & 0x01) !== 0;
  }

  /** Whether any channel makes PWM, so compare values wait for the next overflow. */
  private get pwm(): boolean {
    const { data } = this.cpu;
    return (data[this.config.TCCRA] & 0x03) !== 0 || (data[this.config.TCCRC] & 0x01) !== 0;
  }

  /** Channel `channel`'s COM4x1:0 bits, and whether it makes PWM. */
  private mode(channel: Channel): { com: number; pwm: boolean } {
    const { data } = this.cpu;
    const a = data[this.config.TCCRA];
    if (channel === 'A') return { com: a >> 6, pwm: (a & 0x02) !== 0 };
    if (channel === 'B') return { com: (a >> 4) & 0x03, pwm: (a & 0x01) !== 0 };
    const c = data[this.config.TCCRC];
    return { com: (c >> 2) & 0x03, pwm: (c & 0x01) !== 0 };
  }

  /**
   * Counts up to now, then sets the outputs and wakes at the next value where something happens. avr8js unlinks a
   * clock event after calling it, so this one mustn't clear itself.
   */
  private readonly wake = () => {
    this.sync();
    this.update(false);
  };

  /** Counts the clock cycles since it last counted, doing what happens at each value it reaches on the way. */
  private sync() {
    if (!this.divider) return;
    let counts = Math.floor((this.cpu.cycles - this.lastCycle) / this.divider);
    this.lastCycle += counts * this.divider;
    while (counts > 0) {
      const next = this.countsToNext();
      if (next > counts) {
        this.move(counts);
        return;
      }
      this.move(next);
      counts -= next;
      this.arrive();
    }
  }

  /** The position along the counter's cycle: 0 to TOP counting up, then on to 2 × TOP counting down. */
  private get position(): number {
    return this.down ? 2 * this.top - this.tcnt : this.tcnt;
  }

  /** Counts on by `counts`, which don't reach a value where something happens unless the last does. */
  private move(counts: number) {
    const { top } = this;
    if (!this.dualSlope) {
      this.tcnt = (this.tcnt + counts) % (top + 1);
      return;
    }
    // Counting up and down to a TOP of 0 stays at 0.
    if (top === 0) return;
    const position = (this.position + counts) % (2 * top);
    this.down = position >= top;
    this.tcnt = this.down ? 2 * top - position : position;
  }

  /** How many counts until the counter reaches a value where something happens, at least 1. */
  private countsToNext(): number {
    const { top, ocr } = this;
    const values = [0, top];
    for (const channel of CHANNELS) values.push(ocr[channel], ocr[channel] + 1);
    let best = Infinity;
    for (const value of values) {
      if (value > top) continue;
      if (this.dualSlope) {
        if (top === 0) continue;
        const cycle = 2 * top;
        for (const at of [value, cycle - value]) {
          best = Math.min(best, (at - this.position + cycle) % cycle || cycle);
        }
      } else {
        best = Math.min(best, (value - this.tcnt + top + 1) % (top + 1) || top + 1);
      }
    }
    return best;
  }

  /** What happens as the counter reaches its value: an overflow, and compare matches. */
  private arrive() {
    const { cpu, interrupts } = this;
    if (this.tcnt === 0 && (!this.dualSlope || !this.down)) {
      cpu.setInterruptFlag(interrupts.overflow);
      Object.assign(this.ocr, this.nextOcr);
    }
    for (const channel of CHANNELS) {
      if (this.tcnt !== this.ocr[channel]) continue;
      cpu.setInterruptFlag(interrupts[channel]);
      const { com, pwm } = this.mode(channel);
      if (pwm) continue;
      if (com === 1) this.latched[channel] = !this.latched[channel];
      else if (com === 2) this.latched[channel] = false;
      else if (com === 3) this.latched[channel] = true;
    }
  }

  /**
   * Sets the pins the compare outputs drive, and wakes at the next value where something happens, instead of when it
   * was going to wake unless it's waking now.
   */
  private update(replace = true) {
    const drive = new Map<string, boolean>();
    for (const channel of CHANNELS) {
      const { com, pwm } = this.mode(channel);
      if (!com) continue;
      const { pin, inverse } = this.config.outputs[channel];
      if (!pwm) {
        drive.set(`${pin.port} ${pin.bit}`, this.latched[channel]);
        continue;
      }
      const ocr = this.ocr[channel];
      const high = this.dualSlope ? (this.down ? this.tcnt <= ocr : this.tcnt < ocr) : this.tcnt <= ocr;
      drive.set(`${pin.port} ${pin.bit}`, com === 3 ? !high : high);
      if (com === 1) drive.set(`${inverse.port} ${inverse.bit}`, !high);
    }
    for (const [key, level] of drive) {
      if (this.driven.get(key) !== level) this.override(key, level ? SET : CLEAR);
      this.driven.set(key, level);
    }
    for (const key of this.driven.keys()) {
      if (drive.has(key)) continue;
      this.override(key, RELEASE);
      this.driven.delete(key);
    }

    if (replace) this.cpu.clearClockEvent(this.wake);
    if (!this.divider) return;
    const next = this.countsToNext();
    if (next === Infinity) return;
    this.cpu.addClockEvent(this.wake, this.lastCycle + next * this.divider - this.cpu.cycles);
  }

  private override(key: string, mode: PinOverrideMode) {
    const [port, bit] = key.split(' ').map(Number);
    this.cpu.gpioByPort[port]?.timerOverridePin(bit, mode);
  }
}
