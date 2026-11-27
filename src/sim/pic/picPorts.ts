import type { PinLevel, PinName } from '../board';
import { SUPPLY_VOLTS, inputVolts, readsHigh, type InputBuffer } from '../inputs';
import type { PicChip } from './chips';
import { INTCON, OPTION_REG, type PicCore, type PicPeripheral } from './picCpu';

// Section 4.0 (I/O ports) of the PIC16F87XA datasheet (DS39582B), and Figure 14-10 for PORTB's interrupts. A PIC18's
// ports also have LAT registers, which the outputs come from (section 10.0 of DS39632E).

const PORTB = 1;
const LETTERS = 'ABCDE';
/** PORTB pins that interrupt on change (section 4.2), with RBIF in INTCON. */
const RB_CHANGE_PINS = 0xf0;
const RBIF = 0x01;

/**
 * The PICs' input levels at 5 V (decision 62), the same on the PIC16F877A (section 17.2), the PIC16F84A (9.2) and the
 * PIC18F4550 (28.3): a TTL input is LOW to 0.8 V and HIGH from 2.0 V, and switches at 1.4 V, the middle, as the
 * datasheets give no one level; a Schmitt trigger input is LOW to 0.2 VDD and HIGH from 0.8 VDD, and switches there.
 */
export const TTL_INPUT: InputBuffer = { rising: 1.4, falling: 1.4 };
export const SCHMITT_INPUT: InputBuffer = { rising: 0.8 * SUPPLY_VOLTS, falling: 0.2 * SUPPLY_VOLTS };

/** How a chip's I/O ports are laid out and set up, for PicPorts. */
export interface PortsLayout {
  /** The I/O ports in order from PORTA, each as the pins it has: 0x3F is RA0–RA5. */
  ports: number[];
  /** A port's registers: PORTx, TRISx, and LATx where a PIC18 keeps its outputs (null on a PIC16, which uses PORTx). */
  registers(port: number): { port: number; tris: number; lat: number | null };
  /** The bits a write to TRISx keeps, by port. A pin without one is an input only. */
  trisBits: Record<number, number>;
  /** Bits of PORTx that are settings rather than pins, by port (a PIC18F4550's RDPU in PORTE). */
  controlBits: Record<number, number>;
  /** Pins whose output can only pull low. Written high, they float. */
  openDrain: PinName[];
  /** Whether `pin`'s input is a Schmitt trigger now, rather than TTL, from the registers that can make it one. */
  schmitt(data: Uint8Array, pin: PinName): boolean;
  /** INTCON, for RBIF. */
  intcon: number;
  /** Which pins of `port` have their weak pull-up on, from the registers that turn them on. */
  pullUps(data: Uint8Array, port: number): number;
  /** The registers whose writes turn pull-ups on and off, besides PORTx. */
  pullUpRegisters: number[];
  /** External interrupt pins: each one's flag, and the register and bit that pick a rising edge (set) or falling one. */
  interrupts: { pin: PinName; flags: number; flag: number; edge: [register: number, bit: number] }[];
  /** The A/D's port configuration, on chips that have one: analog pins read as 0 from their port. */
  analog?: {
    /** ADCON1's address, the bits the program can write, and its value after a reset. */
    adcon1: number;
    writable: number;
    reset: number;
    /** The pin on each channel, from AN0. */
    channels: PinName[];
    /** Which channels ADCON1 makes analog (bit n for channel n). */
    analogChannels(adcon1: number): number;
  };
}

/** A PIC16's ports, from its description. */
export function pic16Ports(chip: PicChip): PortsLayout {
  const analog = chip.analogInputs;
  return {
    ports: chip.ports,
    registers: (port) => ({ port: 0x05 + port, tris: 0x85 + port, lat: null }),
    trisBits: Object.fromEntries(chip.ports.map((bits, port) => [port, chip.trisBits?.[port] ?? bits])),
    controlBits: {},
    openDrain: chip.openDrain,
    // RB0/INT's input is a Schmitt trigger while it's the external interrupt (INTCON's INTE).
    schmitt: (data, pin) => chip.schmittPins.includes(pin) || (pin === 'RB0' && (data[INTCON] & 0x10) !== 0),
    intcon: INTCON,
    // OPTION_REG's RBPU (Register 2-2) turns on PORTB's pull-ups when clear.
    pullUps: (data, port) => (port === PORTB && !(data[OPTION_REG] & 0x80) ? 0xff : 0),
    pullUpRegisters: [OPTION_REG],
    // RB0/INT sets INTF, on the edge OPTION_REG's INTEDG picks.
    interrupts: [{ pin: 'RB0', flags: INTCON, flag: 0x02, edge: [OPTION_REG, 0x40] }],
    ...(analog && {
      analog: {
        adcon1: 0x9f,
        writable: 0xcf,
        reset: 0,
        channels: analog.channels,
        analogChannels: (adcon1) => analog.byPcfg[adcon1 & 0x0f],
      },
    }),
  };
}

interface PortPin {
  name: PinName;
  port: number;
  bit: number;
  openDrain: boolean;
}

/**
 * The I/O ports. A write to PORTx sets the output latch (LATx on a PIC18); a read gives the pins' levels, so BSF and
 * BCF on PORTx can change other bits of the latch (read-modify-write). Also raises the external and PORTB change
 * interrupts.
 */
export class PicPorts implements PicPeripheral {
  readonly pins: PortPin[] = [];
  private readonly cpu: PicCore;
  private readonly layout: PortsLayout;
  private readonly byName = new Map<PinName, PortPin>();
  private readonly byPort: PortPin[][];
  /** Levels that parts apply to pins from outside. */
  private readonly driven = new Map<PinName, boolean>();
  /**
   * Levels the serial monitor holds pins at through a resistor, as a USB-serial adapter does the RX pin (see setLine):
   * weaker than a part that connects the pin, stronger than a knob or the pull-up.
   */
  private readonly lines = new Map<PinName, boolean>();
  /** Voltages that parts apply to analog pins. */
  private readonly voltages = new Map<PinName, number>();
  /** What each pin floats at while nothing holds it (see float); 0 V until then. */
  private readonly floating = new Map<PinName, number>();
  /** Voltages the chip puts on its own pins as analog outputs: CVREF on RA2 (see setInternalVoltage). */
  private readonly internalVoltages = new Map<PinName, number>();
  /** Pins the comparators make analog inputs, as well as those ADCON1 does. */
  private comparatorAnalog: readonly PinName[] = [];
  /** Pins a peripheral drives in place of the port latch (see setPeripheralOutput). */
  private readonly peripheralOutputs = new Map<PinName, { high: boolean; overridesTris: boolean }>();
  /** What each port's pins are at, as the input buffers see them (before analog pins are masked off). */
  private readonly inputs: number[];
  /** Pins configured as analog by ADCON1 or the comparators, by port: they read as 0. */
  private readonly analog: number[];
  private readonly levels = new Map<PinName, PinLevel>();
  private readonly watchers = new Map<PinName, Set<(level: PinLevel) => void>>();
  private readonly inputListeners = new Map<PinName, ((high: boolean) => void)[]>();
  /** PORTB<7:4> as the program last read it, for the change interrupt. */
  private rbLastRead = 0;

  constructor(cpu: PicCore, layout: PortsLayout) {
    this.cpu = cpu;
    this.layout = layout;
    this.byPort = layout.ports.map((bits, port) => {
      const pins: PortPin[] = [];
      for (let bit = 0; bit < 8; bit++) {
        if (!(bits & (1 << bit))) continue;
        const name = `R${LETTERS[port]}${bit}`;
        const pin = { name, port, bit, openDrain: layout.openDrain.includes(name) };
        pins.push(pin);
        this.pins.push(pin);
        this.byName.set(name, pin);
      }
      return pins;
    });
    this.inputs = layout.ports.map(() => 0);
    this.analog = layout.ports.map(() => 0);

    layout.ports.forEach((bits, port) => {
      const registers = layout.registers(port);
      const control = layout.controlBits[port] ?? 0;
      cpu.readHooks[registers.port] = () => this.read(port);
      cpu.writeHooks[registers.port] = (value) => {
        // A PIC18 keeps the outputs in LATx, and settings such as RDPU in PORTx; a PIC16 keeps the outputs in PORTx.
        if (registers.lat === null) {
          cpu.data[registers.port] = value & bits;
          this.update(port);
          return true;
        }
        cpu.data[registers.lat] = value & bits;
        const settingsChanged = (cpu.data[registers.port] ^ value) & control;
        cpu.data[registers.port] = value & control;
        if (settingsChanged) this.updatePullUps();
        else this.update(port);
        return true;
      };
      if (registers.lat !== null) {
        const lat = registers.lat;
        cpu.writeHooks[lat] = (value) => {
          cpu.data[lat] = value & bits;
          this.update(port);
          return true;
        };
      }
      cpu.writeHooks[registers.tris] = (value) => {
        cpu.data[registers.tris] = value & layout.trisBits[port];
        this.update(port);
        return true;
      };
    });
    for (const register of layout.pullUpRegisters) {
      cpu.writeHooks[register] = (value) => {
        cpu.data[register] = value;
        this.updatePullUps();
        return true;
      };
    }
    const analog = layout.analog;
    if (analog) {
      cpu.writeHooks[analog.adcon1] = (value) => {
        cpu.data[analog.adcon1] = value & analog.writable;
        this.updateAnalog();
        return true;
      };
    }
    for (const { pin, flags, flag, edge } of layout.interrupts) {
      this.onInput(pin, (high) => {
        if (high === ((cpu.data[edge[0]] & edge[1]) !== 0)) cpu.data[flags] |= flag;
      });
    }
    this.reset();
    this.rbLastRead = this.inputs[PORTB];
  }

  tick(): void {
    // A PORTB<7:4> input that differs from when PORTB was last read sets RBIF, again and again until a read of
    // PORTB ends the mismatch (section 4.2).
    const tris = this.cpu.data[this.layout.registers(PORTB).tris];
    const mismatch = (this.inputs[PORTB] ^ this.rbLastRead) & RB_CHANGE_PINS & tris;
    if (mismatch) this.cpu.data[this.layout.intcon] |= RBIF;
  }

  /** Every pin an input, and the analog pins as ADCON1 resets (Table 14-6). The output latches keep their values. */
  reset(): void {
    this.layout.ports.forEach((bits, port) => {
      this.cpu.data[this.layout.registers(port).tris] = bits & this.layout.trisBits[port];
    });
    if (this.layout.analog) this.cpu.data[this.layout.analog.adcon1] = this.layout.analog.reset;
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

  /**
   * The serial monitor holds `name` high or low through a resistor (see lines), or lets it go (null). While it's an
   * input that no part connects, the pin shows that level, as a part on it sees it.
   */
  setLine(name: PinName, high: boolean | null): void {
    const pin = this.pin(name);
    if ((this.lines.get(name) ?? null) === high) return;
    if (high === null) this.lines.delete(name);
    else this.lines.set(name, high);
    this.update(pin.port);
  }

  /** Applies a voltage to an analog pin, for the A/D and the input buffer, or takes it away (null). */
  setVoltage(name: PinName, volts: number | null): void {
    const pin = this.pin(name);
    if (volts === null) this.voltages.delete(name);
    else this.voltages.set(name, volts);
    this.update(pin.port);
  }

  /** Gives every pin a new voltage from `random` to float at while nothing holds it, as a board does now and then. */
  float(random: () => number): void {
    for (const pin of this.pins) this.floating.set(pin.name, random() * SUPPLY_VOLTS);
    this.layout.ports.forEach((_, port) => this.update(port));
  }

  /** The voltage at `name`: 5 V or 0 V where the chip drives it, else what's connected to it (see inputVolts). */
  voltage(name: PinName): number {
    const pin = this.pin(name);
    const level = this.levels.get(name);
    if (level !== 'input') return level === 'high' ? SUPPLY_VOLTS : 0;
    const tris = this.cpu.data[this.layout.registers(pin.port).tris] | ~this.layout.trisBits[pin.port];
    return this.inputVolts(pin, (this.layout.pullUps(this.cpu.data, pin.port) & tris & (1 << pin.bit)) !== 0);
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

  /**
   * Puts a voltage on `name` from inside the chip, as CVROE puts CVREF on RA2, or takes it away (null). An input pin is
   * at that voltage, whatever's connected to it.
   */
  setInternalVoltage(name: PinName, volts: number | null): void {
    const pin = this.pin(name);
    if (volts === null) this.internalVoltages.delete(name);
    else this.internalVoltages.set(name, volts);
    this.update(pin.port);
  }

  /** Makes `pins` analog inputs for the comparators, besides those ADCON1 makes analog, so they read as 0. */
  setComparatorAnalog(pins: readonly PinName[]): void {
    if (pins.join() === this.comparatorAnalog.join()) return;
    this.comparatorAnalog = pins;
    this.updateAnalog();
  }

  private pin(name: PinName): PortPin {
    const pin = this.byName.get(name);
    if (!pin) throw new RangeError(`Pin ${name} is not a digital pin on this chip`);
    return pin;
  }

  private read(port: number): number {
    if (port === PORTB) this.rbLastRead = this.inputs[PORTB];
    const control = this.layout.controlBits[port] ?? 0;
    return (this.inputs[port] & ~this.analog[port]) | (this.cpu.data[this.layout.registers(port).port] & control);
  }

  private inputVolts(pin: PortPin, pullUp: boolean): number {
    const internal = this.internalVoltages.get(pin.name);
    if (internal !== undefined) return internal;
    const driven = this.driven.get(pin.name) ?? this.lines.get(pin.name);
    return inputVolts(driven, this.voltages.get(pin.name), pullUp, this.floating.get(pin.name));
  }

  private updatePullUps(): void {
    this.layout.ports.forEach((_, port) => this.update(port));
  }

  /**
   * Works out what each pin of `port` does and is at, after something changed: an output drives its latch bit; an
   * input reads its voltage (see inputVolts). Tells watchers and input listeners what changed.
   */
  private update(port: number): void {
    const { data } = this.cpu;
    const registers = this.layout.registers(port);
    const latch = data[registers.lat ?? registers.port];
    // A pin without a TRIS bit is an input only.
    const tris = data[registers.tris] | ~this.layout.trisBits[port];
    // The pull-ups are off on pins that are outputs (section 4.2).
    const pullUps = this.layout.pullUps(data, port) & tris;
    const before = this.inputs[port];
    let inputs = 0;
    const changed: [PortPin, PinLevel][] = [];
    for (const pin of this.byPort[port]) {
      const bit = 1 << pin.bit;
      const peripheral = this.peripheralOutputs.get(pin.name);
      const outputHigh = peripheral ? peripheral.high : (latch & bit) !== 0;
      const output = (peripheral?.overridesTris || !(tris & bit)) && !(pin.openDrain && outputHigh);
      const buffer = this.layout.schmitt(data, pin.name) ? SCHMITT_INPUT : TTL_INPUT;
      const volts = this.inputVolts(pin, (pullUps & bit) !== 0);
      const high = output ? outputHigh : readsHigh(volts, (before & bit) !== 0, buffer);
      // An input the serial monitor holds, which no part connects, shows the monitor's level.
      const line = this.lines.has(pin.name) && !this.driven.has(pin.name) && !this.internalVoltages.has(pin.name);
      const level: PinLevel = output || line ? (high ? 'high' : 'low') : 'input';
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
    const analog = this.layout.analog;
    if (analog) {
      const channels = analog.analogChannels(this.cpu.data[analog.adcon1]);
      analog.channels.forEach((name, channel) => {
        const pin = this.byName.get(name);
        if (pin && channels & (1 << channel)) this.analog[pin.port] |= 1 << pin.bit;
      });
    }
    for (const name of this.comparatorAnalog) {
      const pin = this.byName.get(name);
      if (pin) this.analog[pin.port] |= 1 << pin.bit;
    }
    this.layout.ports.forEach((_, port) => this.update(port));
  }
}
