import type { AdcInputs } from './chips';
import type { PicCore, PicPeripheral } from './picCpu';
import type { PicPorts } from './picPorts';

// Section 11.0 (the A/D converter) of the PIC16F87XA datasheet (DS39582B).

const ADRESH = 0x1e;
const ADCON0 = 0x1f;
const ADRESL = 0x9e;
const ADCON1 = 0x9f;
const PIR1 = 0x0c;
const ADIF = 0x40;
// ADCON0 bits (Register 11-1).
const ADCS = 0xc0; // with ADCON1's ADCS2, the conversion clock
const CHS = 0x38; // channel
const GO = 0x04; // set to start a conversion; cleared when it's done
const ADON = 0x01;
// ADCON1 bits (Register 11-2).
const ADFM = 0x80; // 1: the result is right justified in ADRESH:ADRESL
const ADCS2 = 0x40;
/** Oscillator cycles per TAD for ADCS2:ADCS1:ADCS0, or 0 for the A/D's own RC oscillator. */
const CLOCK_DIVIDERS = [2, 8, 32, 0, 4, 16, 64, 0];
/** TAD on the A/D's RC oscillator: 4 µs typical (parameter 130 in section 17.0). */
const RC_TAD_SECONDS = 4e-6;
/** A conversion ends 11.5 TAD after GO is set, as in MPLAB X; the datasheet allows 12 TAD. */
const TADS_PER_CONVERSION = 11.5;
const SUPPLY_VOLTS = 5;

/**
 * The 10-bit A/D converter. Setting GO samples the selected channel's voltage, and 11.5 TAD later the result is in
 * ADRESH:ADRESL, GO is clear and ADIF is set. On its RC clock it goes on during SLEEP and can wake the chip.
 */
export class Adc implements PicPeripheral {
  private readonly cpu: PicCore;
  private readonly clockHz: number;
  private readonly ports: PicPorts;
  private readonly inputs: AdcInputs;
  /** Oscillator cycles left in the conversion under way, and its result. */
  private remaining = 0;
  private result = 0;

  constructor(cpu: PicCore, clockHz: number, ports: PicPorts, inputs: AdcInputs) {
    this.cpu = cpu;
    this.clockHz = clockHz;
    this.ports = ports;
    this.inputs = inputs;
    cpu.writeHooks[ADCON0] = (value) => {
      const converting = this.remaining > 0;
      cpu.data[ADCON0] = value & 0xfd;
      // Clearing GO or ADON stops a conversion without a result.
      if (converting && (value & (GO | ADON)) !== (GO | ADON)) this.remaining = 0;
      if (!converting && (value & (GO | ADON)) === (GO | ADON)) this.start();
      return true;
    };
    this.reset();
  }

  tick(cycles: number): void {
    if (this.remaining <= 0) return;
    const rcClock = this.divider() === 0;
    // On another clock, SLEEP stops the conversion.
    if (this.cpu.clockStopped && !rcClock) {
      this.remaining = 0;
      this.cpu.data[ADCON0] &= ~GO;
      return;
    }
    this.remaining -= cycles * 4;
    if (this.remaining <= 0) this.finish();
  }

  reset(): void {
    this.cpu.data[ADCON0] = 0;
    this.remaining = 0;
  }

  /** Starts a conversion, as setting GO does or CCP2's special event trigger. Does nothing while the A/D is off. */
  start(): void {
    const { data } = this.cpu;
    if (!(data[ADCON0] & ADON) || this.remaining > 0) return;
    data[ADCON0] |= GO;
    const divider = this.divider();
    this.remaining = TADS_PER_CONVERSION * (divider || Math.round(RC_TAD_SECONDS * this.clockHz));
    this.result = this.convert((data[ADCON0] & CHS) >> 3);
  }

  private divider(): number {
    const { data } = this.cpu;
    return CLOCK_DIVIDERS[((data[ADCON1] & ADCS2) >> 4) | ((data[ADCON0] & ADCS) >> 6)];
  }

  /** The 10-bit result for `channel`'s voltage between the references, as avr8js converts for the AVR boards. */
  private convert(channel: number): number {
    const pin = this.inputs.channels[channel];
    if (!pin) return 0;
    const pcfg = this.cpu.data[ADCON1] & 0x0f;
    const high = this.inputs.vrefPlus.includes(pcfg) ? this.ports.voltage(this.inputs.channels[3]) : SUPPLY_VOLTS;
    const low = this.inputs.vrefMinus.includes(pcfg) ? this.ports.voltage(this.inputs.channels[2]) : 0;
    if (high <= low) return 0;
    const value = Math.floor(((this.ports.voltage(pin) - low) / (high - low)) * 1024);
    return Math.min(Math.max(value, 0), 1023);
  }

  private finish(): void {
    const { data } = this.cpu;
    this.remaining = 0;
    if (data[ADCON1] & ADFM) {
      data[ADRESH] = this.result >> 8;
      data[ADRESL] = this.result & 0xff;
    } else {
      data[ADRESH] = this.result >> 2;
      data[ADRESL] = (this.result & 0x03) << 6;
    }
    data[ADCON0] &= ~GO;
    data[PIR1] |= ADIF;
  }
}
