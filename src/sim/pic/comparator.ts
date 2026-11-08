import type { PinName } from '../board';
import { SUPPLY_VOLTS } from '../inputs';
import type { PicCore, PicPeripheral } from './picCpu';
import type { PicPorts } from './picPorts';

// Sections 12.0 and 13.0 of the PIC16F87XA datasheet (DS39582B), and 22.0 and 23.0 of the PIC18F4550's (DS39632E),
// whose comparators are the same but for CVRCON's CVRSS. What the datasheets leave open is as the simulator in MPLAB X
// does it.

// CMCON bits.
const C2OUT = 0x80;
const C1OUT = 0x40;
const OUTPUTS = C2OUT | C1OUT;
const C2INV = 0x20;
const C1INV = 0x10;
const CIS = 0x08;
const CM = 0x07;
// CVRCON bits.
const CVREN = 0x80;
const CVROE = 0x40;
const CVRR = 0x20;
const CVRSS = 0x10;
const CVR = 0x0f;
/** CMCON after every reset: the comparators off. */
const OFF = 0x07;

/** Where a chip's comparators and their voltage reference are. Both chips have them on RA0–RA5. */
export interface ComparatorConfig {
  cmcon: number;
  cvrcon: number;
  /** The bits CVRCON has: the PIC18F4550's CVRSS too. */
  cvrconBits: number;
  /** The register and bit of CMIF. */
  flags: number;
  flag: number;
  /**
   * Whether an output is 1 when its inputs are equal, which the datasheets leave open: MPLAB X makes it 1 on the
   * PIC16F877A and 0 on the PIC18F4550.
   */
  highWhenEqual: boolean;
}

/** What a comparator compares: a pin, or the voltage reference (CVREF). */
type Input = PinName | 'cvref';

/** How a mode wires the comparators: each one's VIN- and VIN+ (null when it's off), and which drive RA4 and RA5. */
interface Wiring {
  c1: [minus: Input, plus: Input] | null;
  c2: [minus: Input, plus: Input] | null;
  outputs: [c1: boolean, c2: boolean];
  /** The pins the mode makes analog inputs, which read as 0 from PORTA. */
  analog: PinName[];
}

/** Figure 12-1 (Figure 22-1 on the PIC18F4550), by CM2:CM0. CIS only matters in mode 110. */
function wiring(mode: number, cis: boolean): Wiring {
  const all: PinName[] = ['RA0', 'RA1', 'RA2', 'RA3'];
  switch (mode) {
    case 0: // Comparators reset: both off, their pins analog.
      return { c1: null, c2: null, outputs: [false, false], analog: all };
    case 1: // One independent comparator, with its output.
      return { c1: ['RA0', 'RA3'], c2: null, outputs: [true, false], analog: ['RA0', 'RA3'] };
    case 2: // Two independent comparators.
    case 3: // ... with their outputs.
      return { c1: ['RA0', 'RA3'], c2: ['RA1', 'RA2'], outputs: [mode === 3, mode === 3], analog: all };
    case 4: // Two comparators with a common reference on RA3.
    case 5: // ... with their outputs.
      return {
        c1: ['RA0', 'RA3'],
        c2: ['RA1', 'RA3'],
        outputs: [mode === 5, mode === 5],
        analog: ['RA0', 'RA1', 'RA3'],
      };
    case 6: // Four inputs multiplexed to two comparators, each against CVREF.
      return {
        c1: [cis ? 'RA3' : 'RA0', 'cvref'],
        c2: [cis ? 'RA2' : 'RA1', 'cvref'],
        outputs: [false, false],
        analog: all,
      };
    default: // Comparators off, their pins digital.
      return { c1: null, c2: null, outputs: [false, false], analog: [] };
  }
}

/**
 * The two analog comparators and their voltage reference. CMCON's mode wires each comparator's inputs to RA0–RA3 or
 * CVREF, makes those pins analog inputs, which read as 0 from PORTA, and can send the outputs to RA4 and RA5, while
 * their TRISA bits make them outputs. A comparator's output is 1 while its VIN+ is above its VIN- (or equal to it, on
 * chips where MPLAB X has it so), inverted by CxINV; one that's off reads 0. The outputs follow the inputs at once,
 * without the datasheet's response time.
 *
 * CMIF is set while the outputs differ from what the program last read or wrote in CMCON (the mismatch), again after
 * it's cleared, as the datasheet has it; so a mode change can set it. (MPLAB X v6.35 sets it once for each change.)
 * The comparators go on in SLEEP, and CMIF can wake the chip.
 *
 * CVREF is a 16-step ladder from CVRCON: VR/24 of the supply with CVRR set, or 1/4 of it plus VR/32, or 0 V with CVREN
 * clear. On the PIC18F4550, CVRSS makes the supply VREF+ (RA3) less VREF- (RA2), as the datasheet's equations have it,
 * without adding VREF-. CVROE puts CVREF on RA2.
 */
export class Comparators implements PicPeripheral {
  private readonly cpu: PicCore;
  private readonly ports: PicPorts;
  private readonly config: ComparatorConfig;
  private wiring = wiring(OFF, false);
  /** The outputs, as CMCON's C2OUT and C1OUT bits. */
  private outputs = 0;
  /** The outputs when the program last read or wrote CMCON. */
  private latched = 0;
  /** The voltage CVROE puts on RA2, or null when it's off. */
  private onRa2: number | null = null;

  constructor(cpu: PicCore, ports: PicPorts, config: ComparatorConfig) {
    this.cpu = cpu;
    this.ports = ports;
    this.config = config;
    cpu.readHooks[config.cmcon] = () => {
      this.latched = this.outputs;
      return cpu.data[config.cmcon];
    };
    cpu.writeHooks[config.cmcon] = (value) => {
      cpu.data[config.cmcon] = value & ~OUTPUTS;
      this.updateMode();
      // A write ends the mismatch, after the outputs have changed with the mode.
      if (this.outputs !== this.latched) cpu.data[config.flags] |= config.flag;
      this.latched = this.outputs;
      return true;
    };
    cpu.writeHooks[config.cvrcon] = (value) => {
      cpu.data[config.cvrcon] = value & config.cvrconBits;
      this.update();
      return true;
    };
    this.reset();
  }

  tick(): void {
    if (!this.wiring.c1 && !this.wiring.c2 && this.onRa2 === null) return;
    this.update();
    if (this.outputs !== this.latched) this.cpu.data[this.config.flags] |= this.config.flag;
  }

  /** Comparators off and the reference powered down, after every reset (Tables 12-1 and 13-1). */
  reset(): void {
    const { data } = this.cpu;
    data[this.config.cmcon] = OFF;
    data[this.config.cvrcon] = 0;
    this.latched = 0;
    this.updateMode();
  }

  /** CVREF, from CVRCON. */
  private reference(): number {
    const cvrcon = this.cpu.data[this.config.cvrcon];
    if (!(cvrcon & CVREN)) return 0;
    const source = cvrcon & CVRSS ? this.ports.voltage('RA3') - this.ports.voltage('RA2') : SUPPLY_VOLTS;
    const step = cvrcon & CVR;
    return cvrcon & CVRR ? (step / 24) * source : source / 4 + (step / 32) * source;
  }

  private updateMode(): void {
    const cmcon = this.cpu.data[this.config.cmcon];
    this.wiring = wiring(cmcon & CM, (cmcon & CIS) !== 0);
    this.ports.setComparatorAnalog(this.wiring.analog);
    this.update();
  }

  /** Works out CVREF and the outputs from the inputs, and sends them where CVRCON and CMCON say. */
  private update(): void {
    const { data } = this.cpu;
    const { cmcon, cvrcon } = this.config;
    const reference = this.reference();
    const onRa2 = data[cvrcon] & CVROE ? reference : null;
    if (onRa2 !== this.onRa2) {
      this.onRa2 = onRa2;
      this.ports.setInternalVoltage('RA2', onRa2);
    }
    const control = data[cmcon];
    const volts = (input: Input) => (input === 'cvref' ? reference : this.ports.voltage(input));
    const { highWhenEqual } = this.config;
    const above = (plus: number, minus: number) => plus > minus || (highWhenEqual && plus === minus);
    const output = (inputs: Wiring['c1'], inverted: boolean) =>
      inputs !== null && above(volts(inputs[1]), volts(inputs[0])) !== inverted;
    const c1 = output(this.wiring.c1, (control & C1INV) !== 0);
    const c2 = output(this.wiring.c2, (control & C2INV) !== 0);
    this.outputs = (c1 ? C1OUT : 0) | (c2 ? C2OUT : 0);
    data[cmcon] = (control & ~OUTPUTS) | this.outputs;
    this.ports.setPeripheralOutput('RA4', this.wiring.outputs[0] ? c1 : null);
    this.ports.setPeripheralOutput('RA5', this.wiring.outputs[1] ? c2 : null);
  }
}
