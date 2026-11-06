import type { AVRIOPort, CPU } from 'avr8js';

// avr8js doesn't export the type of its interrupts.
type AVRInterruptConfig = Parameters<CPU['setInterruptFlag']>[0];

// avr8js's PinOverrideMode, which it doesn't export: what a peripheral does to a pin's output.
type PinOverrideMode = Parameters<AVRIOPort['timerOverridePin']>[1];
const RELEASE = 0 as PinOverrideMode;
const SET = 2 as PinOverrideMode;
const CLEAR = 3 as PinOverrideMode;

// USICR bits.
const USISIE = 1 << 7;
const USIOIE = 1 << 6;
const USICS1 = 1 << 3;
const USICS0 = 1 << 2;
const USICLK = 1 << 1;
const USITC = 1 << 0;
// USISR bits.
const USISIF = 1 << 7;
const USIOIF = 1 << 6;
const USIPF = 1 << 5;
const USIDC = 1 << 4;
const USICNT = 0x0f;

/** Where the USI's registers are in data memory, its interrupt vectors, and its pins. */
export interface UsiConfig {
  USICR: number;
  USISR: number;
  USIDR: number;
  USIBR: number;
  startInterrupt: number;
  overflowInterrupt: number;
  /** The PIN register of the port its pins are on. */
  PIN: number;
  /** Their bits: DI, which is SDA in two-wire mode; DO; and USCK, which is SCL. */
  pins: { input: number; output: number; clock: number };
}

/**
 * The Universal Serial Interface of the ATtiny25/45/85, from the datasheet, as avr8js's has bugs: it reads the clock
 * source and wire mode from the wrong bits of USICR, and writes the shifted-out bit into PORTB. ATTinyCore's Wire
 * library works I2C with it (Atmel's AVR310: two-wire mode), and its SPI library SPI (three-wire mode).
 *
 * USIDR shifts left one bit at each clock, taking DI (SDA) into bit 0; its top bit goes out on DO (three-wire) or SDA
 * (two-wire) through a latch that holds it while the clock is in its second half, so it changes on the opposite edge
 * to the one it's sampled on. The clock is a strobe written to USICLK, or the edges of the USCK (SCL) pin, which
 * writing USITC toggles; the 4-bit counter in USISR counts those edges (or the USITC strobes, with USICLK set) and
 * at 16 sets USIOIF and copies USIDR to USIBR. In two-wire mode SDA and SCL are open drain: SDA is pulled low while
 * PORTB or the latch says 0, and is otherwise let go, as SCL is while PORTB says 1. SDA falling while SCL is high
 * sets USISIF (a start), and rising sets USIPF (a stop). The flags are cleared by writing 1 to them.
 *
 * Not simulated: Timer0's compare match as the clock (USICS1:0 = 01), and holding SCL low after a start or an
 * overflow, which only matters to a chip that's an I2C device rather than the controller.
 */
export class AvrUsi {
  private readonly cpu: CPU;
  private readonly config: UsiConfig;
  private readonly port: AVRIOPort;
  private readonly start: AVRInterruptConfig;
  private readonly overflow: AVRInterruptConfig;
  /** What the output latch holds: USIDR's top bit when it last let it through. */
  private latch = 1;
  /** The bit of the pin the latch drives, while a wire mode is on. */
  private driving: number | null = null;
  private clock = false;
  private data = false;

  constructor(cpu: CPU, config: UsiConfig, port: AVRIOPort) {
    this.cpu = cpu;
    this.config = config;
    this.port = port;
    const { USICR, USISR, USIDR } = config;
    // The flags stay set until written with 1, so an enabled interrupt comes again until its handler clears them.
    this.start = interrupt(config.startInterrupt, USISR, USISIF, USICR, USISIE);
    this.overflow = interrupt(config.overflowInterrupt, USISR, USIOIF, USICR, USIOIE);

    cpu.writeHooks[USICR] = (value) => this.writeControl(value);
    cpu.writeHooks[USISR] = (value) => {
      cpu.clearInterruptByFlag(this.start, value);
      cpu.clearInterruptByFlag(this.overflow, value);
      if (value & USIPF) cpu.data[USISR] &= ~USIPF;
      cpu.data[USISR] = (cpu.data[USISR] & ~USICNT) | (value & USICNT);
      return true;
    };
    cpu.readHooks[USISR] = () => {
      // USIDC: SDA is low though the latch lets it go, so something else on the bus holds it.
      const collision = this.twoWire && this.latch === 1 && !this.pin(config.pins.input);
      return (cpu.data[USISR] & ~USIDC) | (collision ? USIDC : 0);
    };
    cpu.writeHooks[USIDR] = (value) => {
      cpu.data[USIDR] = value;
      this.updateOutput();
      return true;
    };
    // USIBR is read only.
    cpu.writeHooks[config.USIBR] = () => true;
    // The board's own listener, added before this one, has set PIN to what each pin reads.
    port.addListener(() => this.pinsChanged());
  }

  private get control(): number {
    return this.cpu.data[this.config.USICR];
  }

  /** USIWM1:0: 00 off, 01 three-wire, 10 and 11 two-wire. */
  private get mode(): number {
    return (this.control >> 4) & 3;
  }

  private get twoWire(): boolean {
    return this.mode >= 2;
  }

  /** The pin the latch drives: DO in three-wire mode, SDA in two-wire mode. */
  private get outputPin(): number {
    return this.twoWire ? this.config.pins.input : this.config.pins.output;
  }

  private pin(bit: number): boolean {
    return (this.cpu.data[this.config.PIN] & (1 << bit)) !== 0;
  }

  private writeControl(value: number): boolean {
    const { cpu } = this;
    const external = (value & USICS1) !== 0;
    // USITC always reads 0, and so does USICLK as a strobe; with an external clock, it says the counter counts USITC.
    cpu.data[this.config.USICR] = value & ~USITC & (external ? 0xff : ~USICLK);
    cpu.updateInterruptEnable(this.start, value);
    cpu.updateInterruptEnable(this.overflow, value);
    this.updateMode();
    if (!external && !(value & USICS0) && value & USICLK) {
      this.shift();
      this.count();
    }
    if (value & USITC) {
      // Writing 1 to a bit of PIN toggles PORT's.
      const { PIN, pins } = this.config;
      cpu.writeHooks[PIN](1 << pins.clock, cpu.data[PIN], PIN, 0xff);
      if (external && value & USICLK) this.count();
    }
    this.updateOutput();
    return true;
  }

  /** Makes SDA and SCL open drain in two-wire mode. */
  private updateMode() {
    const { input, clock } = this.config.pins;
    this.port.openCollector = this.twoWire ? (1 << input) | (1 << clock) : 0;
  }

  /** The latch lets USIDR's top bit through while the clock is in its first half, and always with an internal clock. */
  private updateOutput() {
    const control = this.control;
    const open = !(control & USICS1) || this.clock === ((control & USICS0) !== 0);
    if (open) this.latch = this.cpu.data[this.config.USIDR] >> 7;
    const pin = this.mode === 0 ? null : this.outputPin;
    // A pin the USI no longer drives goes back to PORTB, or to a timer's PWM.
    if (this.driving !== null && this.driving !== pin) this.port.timerOverridePin(this.driving, RELEASE);
    this.driving = pin;
    if (pin === null) return;
    // In two-wire mode a 1 lets SDA go (it follows PORTB, open drain); in three-wire mode DO is driven either way.
    this.port.timerOverridePin(pin, this.latch ? (this.twoWire ? RELEASE : SET) : CLEAR);
  }

  private pinsChanged() {
    const { input, clock: clockBit } = this.config.pins;
    const clock = this.pin(clockBit);
    const data = this.pin(input);
    const wasClock = this.clock;
    const wasData = this.data;
    this.clock = clock;
    this.data = data;
    if (this.twoWire && clock && wasClock && data !== wasData) {
      if (data) this.cpu.data[this.config.USISR] |= USIPF;
      else this.cpu.setInterruptFlag(this.start);
    }
    const control = this.control;
    if (clock !== wasClock && control & USICS1) {
      // Bits are sampled on the rising edge (USICS0 = 0) or the falling one.
      if (clock === !(control & USICS0)) this.shift();
      if (!(control & USICLK)) this.count();
    }
    if (clock !== wasClock) this.updateOutput();
  }

  private shift() {
    const { USIDR, pins } = this.config;
    this.cpu.data[USIDR] = ((this.cpu.data[USIDR] << 1) | (this.pin(pins.input) ? 1 : 0)) & 0xff;
  }

  private count() {
    const { USISR, USIDR, USIBR } = this.config;
    const counter = (this.cpu.data[USISR] + 1) & USICNT;
    this.cpu.data[USISR] = (this.cpu.data[USISR] & ~USICNT) | counter;
    if (counter === 0) {
      this.cpu.data[USIBR] = this.cpu.data[USIDR];
      this.cpu.setInterruptFlag(this.overflow);
    }
  }
}

function interrupt(
  address: number,
  flagRegister: number,
  flagMask: number,
  enableRegister: number,
  enableMask: number,
): AVRInterruptConfig {
  return { address, flagRegister, flagMask, enableRegister, enableMask, constant: true };
}
