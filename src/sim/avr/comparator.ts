import type { CPU } from 'avr8js';

// avr8js doesn't export the type of its interrupts.
type AVRInterruptConfig = Parameters<CPU['queueInterrupt']>[0];

// The analog comparator of the ATtiny85, ATmega328P and ATmega2560, which work alike: the Analog Comparator sections
// of their datasheets. avr8js hasn't got one. ATTinyCore's Serial on the ATtiny85 needs it: it interrupts as a start
// bit begins at RX (see softwareSerial.ts).

/** Where a chip's analog comparator is. */
export interface AvrComparatorConfig {
  /** Data addresses of ACSR, and of the A/D's ADCSRA, ADCSRB and ADMUX, with which ACME picks the negative input. */
  ACSR: number;
  ADCSRA: number;
  ADCSRB: number;
  ADMUX: number;
  /** ADMUX's bits that pick an A/D channel, and on the ATmega2560 ADCSRB's MUX5, which adds 8. */
  muxMask: number;
  mux5Bit?: number;
  /** The interrupt's address, as avr8js counts it. */
  interrupt: number;
  /** The positive input AIN0 and the negative input AIN1: port letter and bit. */
  ain0: { port: string; bit: number };
  ain1: { port: string; bit: number };
}

/** What the comparator compares: the voltage at a port's pin, and at an A/D channel. */
export interface ComparatorInputs {
  pinVolts(port: string, bit: number): number;
  channelVolts(channel: number): number;
}

// ACSR bits.
const ACD = 1 << 7;
const ACBG = 1 << 6;
const ACO = 1 << 5;
const ACI = 1 << 4;
const ACIE = 1 << 3;
const ACIS = 3;
// ADCSRA's ADEN and ADCSRB's ACME.
const ADEN = 1 << 7;
const ACME = 1 << 6;
/** The bandgap reference, which ACBG puts at the positive input instead of AIN0. */
const BANDGAP_VOLTS = 1.1;
/** ACIS's modes: interrupt on either edge of the output, on its fall, or on its rise. The fourth is reserved. */
const TOGGLE = 0;
const FALLING = 2;
const RISING = 3;

/**
 * The analog comparator. ACO is high while the positive input, AIN0 or with ACBG the bandgap's 1.1 V, is above the
 * negative one: AIN1, or with ACME set and the A/D off (ADEN clear) the A/D channel ADMUX picks. ACI is set on the
 * output's edges that ACIS chooses, and interrupts with ACIE set; the interrupt clears it, and so does writing 1 to
 * it. ACD switches the comparator off, which leaves ACO low and sets no flag. It's on from reset, comparing AIN0 with
 * AIN1. Its output changes as soon as its inputs do, without the datasheet's response time.
 */
export class AvrComparator {
  private readonly cpu: CPU;
  private readonly config: AvrComparatorConfig;
  private readonly inputs: ComparatorInputs;
  private readonly interrupt: AVRInterruptConfig;

  constructor(cpu: CPU, config: AvrComparatorConfig, inputs: ComparatorInputs) {
    this.cpu = cpu;
    this.config = config;
    this.inputs = inputs;
    const { ACSR } = config;
    this.interrupt = { address: config.interrupt, flagRegister: ACSR, flagMask: ACI, enableRegister: ACSR, enableMask: ACIE };
    cpu.writeHooks[ACSR] = (value) => {
      this.control(value);
      return true;
    };
    // The A/D's registers can change the negative input. They keep their own hooks, as the A/D's are.
    for (const address of [config.ADCSRA, config.ADCSRB, config.ADMUX]) {
      const hook = cpu.writeHooks[address];
      cpu.writeHooks[address] = (value, oldValue, addr, mask) => {
        if (!hook?.(value, oldValue, addr, mask)) cpu.data[address] = value;
        this.update();
        return true;
      };
    }
  }

  /** Whether the comparator and its interrupt are on, as ATTinyCore's Serial.begin turns them on for RX. */
  get interrupting(): boolean {
    return (this.cpu.data[this.config.ACSR] & (ACD | ACIE)) === ACIE;
  }

  /** Works out the output again, as the inputs may have changed. */
  update(): void {
    const { cpu, config, inputs } = this;
    const { data } = cpu;
    const status = data[config.ACSR];
    const on = !(status & ACD);
    let output = false;
    if (on) {
      const plus = status & ACBG ? BANDGAP_VOLTS : inputs.pinVolts(config.ain0.port, config.ain0.bit);
      const muxed = data[config.ADCSRB] & ACME && !(data[config.ADCSRA] & ADEN);
      const mux5 = config.mux5Bit !== undefined && data[config.ADCSRB] & (1 << config.mux5Bit) ? 8 : 0;
      const minus = muxed
        ? inputs.channelVolts(mux5 + (data[config.ADMUX] & config.muxMask))
        : inputs.pinVolts(config.ain1.port, config.ain1.bit);
      output = plus > minus;
    }
    if (output === ((status & ACO) !== 0)) return;
    data[config.ACSR] = output ? status | ACO : status & ~ACO;
    if (!on) return;
    const mode = status & ACIS;
    if (mode === TOGGLE || (mode === FALLING && !output) || (mode === RISING && output)) cpu.setInterruptFlag(this.interrupt);
  }

  /** The program writes `value` to ACSR. ACO is the comparator's to set, and writing 1 to ACI clears it. */
  private control(value: number): void {
    const { cpu, config } = this;
    const old = cpu.data[config.ACSR];
    cpu.data[config.ACSR] = (value & ~(ACO | ACI)) | (old & ACO) | (old & ~value & ACI);
    if (value & ACI) cpu.clearInterrupt(this.interrupt, false);
    cpu.updateInterruptEnable(this.interrupt, cpu.data[config.ACSR]);
    this.update();
  }
}
