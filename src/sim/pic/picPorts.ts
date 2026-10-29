import type { PinLevel, PinName } from '../board';
import type { PicChip } from './chips';
import { INTCON, OPTION_REG, type PicCpu, type PicPeripheral } from './picCpu';

// Section 4.0 (I/O ports) of the PIC16F87XA datasheet (DS39582B), and Figure 14-10 for PORTB's interrupts.

const FIRST_PORT = 0x05;
const TRIS_OFFSET = 0x80;
const ADCON1 = 0x9f;
const PORTB = 1;
const LETTERS = 'ABCDE';

// OPTION_REG bits (Register 2-2).
const RBPU = 0x80; // 0 turns on PORTB's weak pull-ups
const INTEDG = 0x40; // 1: RB0/INT interrupts on a rising edge, 0: on a falling edge
// INTCON bits (Register 2-3).
const RBIF = 0x01;
const INTF = 0x02;
/** PORTB pins that interrupt on change (section 4.2). */
const RB_CHANGE_PINS = 0xf0;

interface PortPin {
  name: PinName;
  port: number;
  bit: number;
  openDrain: boolean;
}

/**
 * The I/O ports. A write to PORTx sets the output latch; a read gives the pins' levels, so BSF and BCF can change other
 * bits of the latch (read-modify-write). Also raises the RB0/INT and PORTB change interrupts.
 */
export class PicPorts implements PicPeripheral {
  readonly pins: PortPin[] = [];
  private readonly cpu: PicCpu;
  private readonly chip: PicChip;
  private readonly byName = new Map<PinName, PortPin>();
  private readonly byPort: PortPin[][];
  /** Levels that parts apply to pins from outside. */
  private readonly driven = new Map<PinName, boolean>();
  /** Voltages that parts apply to analog pins. */
  private readonly voltages = new Map<PinName, number>();
  /** Pins a peripheral drives in place of the port latch (see setPeripheralOutput). */
  private readonly peripheralOutputs = new Map<PinName, { high: boolean; overridesTris: boolean }>();
  /** What each port's pins are at, as the input buffers see them (before analog pins are masked off). */
  private readonly inputs: number[];
  /** Pins configured as analog by ADCON1, by port: they read as 0. */
  private readonly analog: number[];
  private readonly levels = new Map<PinName, PinLevel>();
  private readonly watchers = new Map<PinName, Set<(level: PinLevel) => void>>();
  private readonly inputListeners = new Map<PinName, ((high: boolean) => void)[]>();
  /** PORTB<7:4> as the program last read it, for the change interrupt. */
  private rbLastRead = 0;

  constructor(cpu: PicCpu, chip: PicChip) {
    this.cpu = cpu;
    this.chip = chip;
    this.byPort = chip.ports.map((bits, port) => {
      const pins: PortPin[] = [];
      for (let bit = 0; bit < 8; bit++) {
        if (!(bits & (1 << bit))) continue;
        const name = `R${LETTERS[port]}${bit}`;
        const pin = { name, port, bit, openDrain: chip.openDrain.includes(name) };
        pins.push(pin);
        this.pins.push(pin);
        this.byName.set(name, pin);
      }
      return pins;
    });
    this.inputs = chip.ports.map(() => 0);
    this.analog = chip.ports.map(() => 0);

    chip.ports.forEach((bits, port) => {
      const address = FIRST_PORT + port;
      cpu.readHooks[address] = () => this.read(port);
      cpu.writeHooks[address] = (value) => {
        cpu.data[address] = value & bits;
        this.update(port);
        return true;
      };
      cpu.writeHooks[address + TRIS_OFFSET] = (value) => {
        cpu.data[address + TRIS_OFFSET] = value & (chip.trisBits?.[port] ?? bits);
        this.update(port);
        return true;
      };
    });
    // The pull-ups follow RBPU.
    cpu.writeHooks[OPTION_REG] = (value) => {
      cpu.data[OPTION_REG] = value;
      this.update(PORTB);
      return true;
    };
    if (chip.analogInputs) {
      cpu.writeHooks[ADCON1] = (value) => {
        cpu.data[ADCON1] = value & 0xcf;
        this.updateAnalog();
        return true;
      };
    }
    this.onInput('RB0', (high) => {
      if (high === ((cpu.data[OPTION_REG] & INTEDG) !== 0)) cpu.data[INTCON] |= INTF;
    });
    this.reset();
    this.rbLastRead = this.inputs[PORTB];
  }

  tick(): void {
    // A PORTB<7:4> input that differs from when PORTB was last read sets RBIF, again and again until a read of
    // PORTB ends the mismatch (section 4.2).
    const mismatch = (this.inputs[PORTB] ^ this.rbLastRead) & RB_CHANGE_PINS & this.cpu.data[FIRST_PORT + PORTB + TRIS_OFFSET];
    if (mismatch) this.cpu.data[INTCON] |= RBIF;
  }

  /** Every pin an input, and every analog pin analog (Table 14-6). The output latches keep their values. */
  reset(): void {
    this.chip.ports.forEach((bits, port) => (this.cpu.data[FIRST_PORT + port + TRIS_OFFSET] = bits));
    if (this.chip.analogInputs) this.cpu.data[ADCON1] = 0;
    this.updateAnalog();
  }

  level(name: PinName): PinLevel {
    return this.levels.get(this.pin(name).name)!;
  }

  /** Calls `listener` each time what the chip does with `name` changes. Returns a function that stops it. */
  watch(name: PinName, listener: (level: PinLevel) => void): () => void {
    this.pin(name);
    const listeners = this.watchers.get(name) ?? new Set();
    this.watchers.set(name, listeners);
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /** Calls `listener` when the level at pin `name` changes (true for high), for peripherals that count or catch edges. */
  onInput(name: PinName, listener: (high: boolean) => void): void {
    if (!this.byName.has(name)) return;
    this.inputListeners.set(name, [...(this.inputListeners.get(name) ?? []), listener]);
  }

  /** Connects `name` to 5 V (true) or ground (false), or disconnects it (null). */
  drive(name: PinName, level: boolean | null): void {
    const pin = this.pin(name);
    if (level === null) this.driven.delete(name);
    else this.driven.set(name, level);
    this.update(pin.port);
  }

  /** Applies a voltage to an analog pin, for the ADC. */
  setVoltage(name: PinName, volts: number): void {
    this.pin(name);
    this.voltages.set(name, volts);
  }

  /** The voltage at `name`: what a part applies, else 5 V or 0 V as the pin is high or low. */
  voltage(name: PinName): number {
    const pin = this.pin(name);
    return this.voltages.get(name) ?? (this.inputs[pin.port] & (1 << pin.bit) ? 5 : 0);
  }

  /**
   * Lets a peripheral drive `name` high or low in place of the port latch, such as CCP1 in PWM mode, or gives the pin
   * back to the port (null). The pin is an output only while its TRIS bit is clear, unless `overridesTris`.
   */
  setPeripheralOutput(name: PinName, high: boolean | null, overridesTris = false): void {
    const pin = this.pin(name);
    const before = this.peripheralOutputs.get(name);
    if (high === null ? !before : before?.high === high && before.overridesTris === overridesTris) return;
    if (high === null) this.peripheralOutputs.delete(name);
    else this.peripheralOutputs.set(name, { high, overridesTris });
    this.update(pin.port);
  }

  private pin(name: PinName): PortPin {
    const pin = this.byName.get(name);
    if (!pin) throw new RangeError(`Pin ${name} is not a digital pin on this chip`);
    return pin;
  }

  private read(port: number): number {
    if (port === PORTB) this.rbLastRead = this.inputs[PORTB];
    return this.inputs[port] & ~this.analog[port];
  }

  /**
   * Works out what each pin of `port` does and is at, after something changed: an output drives its latch bit; an
   * input is at what a part drives it to, else its pull-up, else low. Tells watchers and input listeners what changed.
   */
  private update(port: number): void {
    const { data } = this.cpu;
    const latch = data[FIRST_PORT + port];
    const tris = data[FIRST_PORT + port + TRIS_OFFSET];
    // The pull-ups are off on pins that are outputs (section 4.2).
    const pullUps = port === PORTB && !(data[OPTION_REG] & RBPU) ? tris : 0;
    const before = this.inputs[port];
    let inputs = 0;
    const changed: [PortPin, PinLevel][] = [];
    for (const pin of this.byPort[port]) {
      const bit = 1 << pin.bit;
      const peripheral = this.peripheralOutputs.get(pin.name);
      const outputHigh = peripheral ? peripheral.high : (latch & bit) !== 0;
      const output = (peripheral?.overridesTris || !(tris & bit)) && !(pin.openDrain && outputHigh);
      const level: PinLevel = output ? (outputHigh ? 'high' : 'low') : 'input';
      const high = output ? level === 'high' : (this.driven.get(pin.name) ?? (pullUps & bit) !== 0);
      if (high) inputs |= bit;
      if (this.levels.get(pin.name) !== level) {
        this.levels.set(pin.name, level);
        changed.push([pin, level]);
      }
    }
    this.inputs[port] = inputs;
    for (const [pin, level] of changed) this.watchers.get(pin.name)?.forEach((listener) => listener(level));
    for (const pin of this.byPort[port]) {
      const bit = 1 << pin.bit;
      if ((before ^ inputs) & bit) this.inputListeners.get(pin.name)?.forEach((listener) => listener((inputs & bit) !== 0));
    }
  }

  private updateAnalog(): void {
    this.analog.fill(0);
    const analogInputs = this.chip.analogInputs;
    if (analogInputs) {
      const channels = analogInputs.byPcfg[this.cpu.data[ADCON1] & 0x0f];
      analogInputs.channels.forEach((name, channel) => {
        const pin = this.byName.get(name)!;
        if (channels & (1 << channel)) this.analog[pin.port] |= 1 << pin.bit;
      });
    }
    this.chip.ports.forEach((_, port) => this.update(port));
  }
}
