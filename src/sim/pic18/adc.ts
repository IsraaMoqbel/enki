import type { PicCore, PicPeripheral } from '../pic/picCpu';
import type { PicPorts } from '../pic/picPorts';

// Section 21.0 (the A/D converter) of the PIC18F4550 datasheet (DS39632E).

const ADRESL = 0xfc3;
const ADRESH = 0xfc4;
const ADCON0 = 0xfc2;
const ADCON1 = 0xfc1;
const ADCON2 = 0xfc0;
const PIR1 = 0xf9e;
const ADIF = 0x40;
// ADCON0 bits (Register 21-1).
const CHS = 0x3c; // channel
const GO = 0x02; // set to start a conversion; cleared when it's done
const ADON = 0x01;
// ADCON1 bits (Register 21-2).
const VCFG1 = 0x20; // 1: VREF− from AN2, 0: VSS
const VCFG0 = 0x10; // 1: VREF+ from AN3, 0: VDD
// ADCON2 bits (Register 21-3).
const ADFM = 0x80; // 1: the result is right justified in ADRESH:ADRESL
const ACQT = 0x38; // the acquisition time before a conversion, in TAD
const ADCS = 0x07; // the conversion clock
/** TAD of acquisition for each ACQT. */
const ACQUISITION_TADS = [0, 2, 4, 6, 8, 12, 16, 20];
/** Oscillator cycles per TAD for each ADCS, or 0 for the A/D's own RC oscillator. */
const CLOCK_DIVIDERS = [2, 8, 32, 0, 4, 16, 64, 0];
/** TAD on the A/D's RC oscillator: 2.5 µs typical (parameter 130 in section 28.0). */
const RC_TAD_SECONDS = 2.5e-6;
/**
 * A conversion ends 12 TAD and one instruction cycle (4 oscillator cycles) after the acquisition time, as in MPLAB X:
 * Figure 21-3 has 11 TAD of conversion after a start of up to one TAD, then the result loading at the next Q4.
 */
const TADS_PER_CONVERSION = 12;
const END_CLOCKS = 4;
const SUPPLY_VOLTS = 5;

/**
 * A PIC18's 10-bit A/D converter. Setting GO waits ADCON2's acquisition time, samples the selected channel's voltage,
 * and 12 TAD and a cycle later puts the result in ADRESH:ADRESL, clears GO and sets ADIF. On its RC clock it goes on
 * during Sleep and can wake the chip.
 */
export class Adc implements PicPeripheral {
  private readonly cpu: PicCore;
  private readonly clockHz: number;
  private readonly ports: PicPorts;
  /** The pin on each channel, from AN0. */
  private readonly channels: string[];
  /** Oscillator cycles left before sampling, and in the conversion after it, and the result. */
  private acquiring = 0;
  private remaining = 0;
  private result = 0;

  constructor(cpu: PicCore, clockHz: number, ports: PicPorts, channels: string[]) {
    this.cpu = cpu;
    this.clockHz = clockHz;
    this.ports = ports;
    this.channels = channels;
    cpu.writeHooks[ADCON0] = (value) => {
      const converting = this.busy();
      cpu.data[ADCON0] = value & 0x3f;
      // Clearing GO or ADON stops a conversion without a result.
      if (converting && (value & (GO | ADON)) !== (GO | ADON)) this.acquiring = this.remaining = 0;
      if (!converting && (value & (GO | ADON)) === (GO | ADON)) this.start();
      return true;
    };
    cpu.writeHooks[ADCON2] = (value) => {
      cpu.data[ADCON2] = value & 0xbf;
      return true;
    };
    this.reset();
  }

  tick(cycles: number): void {
    if (!this.busy()) return;
    const rcClock = this.tad() === 0;
    // On another clock, Sleep stops the conversion.
    if (this.cpu.clockStopped && !rcClock) {
      this.acquiring = this.remaining = 0;
      this.cpu.data[ADCON0] &= ~GO;
      return;
    }
    let clocks = cycles * 4;
    if (this.acquiring > 0) {
      const spent = Math.min(clocks, this.acquiring);
      this.acquiring -= spent;
      clocks -= spent;
      if (this.acquiring > 0) return;
      this.sample();
    }
    this.remaining -= clocks;
    if (this.remaining <= 0) this.finish();
  }

  /** Table 4-4: ADCON0 and ADCON2 clear on every reset; PicPorts resets ADCON1. */
  reset(): void {
    this.cpu.data[ADCON0] = 0;
    this.cpu.data[ADCON2] = 0;
    this.acquiring = this.remaining = 0;
  }

  /** Starts a conversion, as setting GO does or CCP2's special event trigger. Does nothing while the A/D is off. */
  start(): void {
    const { data } = this.cpu;
    if (!(data[ADCON0] & ADON) || this.busy()) return;
    data[ADCON0] |= GO;
    const tad = this.tad() || Math.round(RC_TAD_SECONDS * this.clockHz);
    this.acquiring = ACQUISITION_TADS[(data[ADCON2] & ACQT) >> 3] * tad;
    this.remaining = TADS_PER_CONVERSION * tad + END_CLOCKS;
    if (!this.acquiring) this.sample();
  }

  private busy(): boolean {
    return this.acquiring > 0 || this.remaining > 0;
  }

  /** Oscillator cycles per TAD, or 0 on the RC oscillator. */
  private tad(): number {
    return CLOCK_DIVIDERS[this.cpu.data[ADCON2] & ADCS];
  }

  /** The 10-bit result for the selected channel's voltage between the references, as avr8js converts. */
  private sample(): void {
    const { data } = this.cpu;
    const pin = this.channels[(data[ADCON0] & CHS) >> 2];
    const high = data[ADCON1] & VCFG0 ? this.ports.voltage(this.channels[3]) : SUPPLY_VOLTS;
    const low = data[ADCON1] & VCFG1 ? this.ports.voltage(this.channels[2]) : 0;
    if (!pin || high <= low) {
      this.result = 0;
      return;
    }
    const value = Math.floor(((this.ports.voltage(pin) - low) / (high - low)) * 1024);
    this.result = Math.min(Math.max(value, 0), 1023);
  }

  private finish(): void {
    const { data } = this.cpu;
    this.remaining = 0;
    if (data[ADCON2] & ADFM) {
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
