import {
  ATtinyTimer1,
  AVRADC,
  AVRIOPort,
  AVRTimer,
  AVRTWI,
  AVRUSART,
  CPU,
  PinState,
  avrInstruction,
  type ADCConfig,
  type TWIEventHandler,
} from 'avr8js';
import { SKIP_WAIT, addressMarks, type Board, type I2cDevice, type PinInfo, type PinLevel, type PinName } from '../board';
import type { HidKeyboard, HidMouse } from '../hid';
import { I2cPinBus } from '../i2cPins';
import { FLOAT_SECONDS, SUPPLY_VOLTS, inputVolts, readsHigh } from '../inputs';
import { loadIntelHex } from '../intelHex';
import { EIGHT_N_ONE, UartReceiver, UartTransmitter, frameBits, type UartFormat } from '../uart';
import type { AvrChip } from './chips';
import { AvrComparator } from './comparator';
import { AvrEeprom } from './eeprom';
import { AvrPll } from './pll';
import { SoftwareSerialPort } from './softwareSerial';
import { AvrSpi } from './spi';
import { AvrTimer4 } from './timer4';
import { AvrUsb } from './usb';
import { UsbHost, type UsbDevice } from './usbHost';
import { AvrUsi } from './usi';

const LEVELS: Record<PinState, PinLevel> = {
  [PinState.High]: 'high',
  [PinState.Low]: 'low',
  [PinState.Input]: 'input',
  [PinState.InputPullUp]: 'input',
};

export interface AvrPin {
  name: PinName;
  /** Port letter and bit; absent on analog-only pins such as the Nano's A6 and A7. */
  port?: string;
  bit?: number;
  adcChannel?: number;
  pwm: boolean;
  /** How Arduino code refers to the pin, if not by its name (see PinInfo). */
  code?: string;
  analogCode?: string;
}

export interface AvrBoardSpec {
  chip: AvrChip;
  clockHz: number;
  pins: AvrPin[];
}

/**
 * Builds a pin table from codes in the board's pin order: "D3" is port D bit 3, and a trailing "~" marks a PWM pin.
 * Analog codes are A0, A1, … in order and continue the digital numbering (A0 is pin 14 on the Uno). Each reads the
 * ADC channel of its place, or the one after a colon ("F7:7" is ADC7, the Leonardo's A0). "-" is an analog-only pin
 * with no port.
 */
export function avrPins(digital: string, analog: string): AvrPin[] {
  const pins: AvrPin[] = digital.split(' ').map((code, number) => ({
    name: String(number),
    port: code[0],
    bit: Number(code[1]),
    pwm: code.endsWith('~'),
  }));
  analog.split(' ').forEach((code, place) => {
    const port = code === '-' ? {} : { port: code[0], bit: Number(code[1]) };
    const channel = code.includes(':') ? Number(code.split(':')[1]) : place;
    pins.push({ name: `A${place}`, ...port, adcChannel: channel, pwm: false });
  });
  return pins;
}

export function pinInfo(pin: AvrPin): PinInfo {
  const analog = pin.adcChannel !== undefined;
  return {
    name: pin.name,
    digital: pin.port !== undefined,
    analog,
    pwm: pin.pwm,
    code: pin.code ?? pin.name,
    ...(analog && { analogCode: pin.analogCode ?? pin.name }),
  };
}

/** A board with an AVR chip, simulated by avr8js. */
export class AvrBoard implements Board {
  readonly pins: readonly PinInfo[];
  private readonly chip: AvrChip;
  private readonly cpu: CPU;
  private readonly clockHz: number;
  /** Program memory's size in words, which the program counter wraps round. */
  private readonly flashWords: number;
  private readonly adc: AVRADC;
  /** The devices on the I2C bus, by address, on chips with I2C (see addI2cDevice). */
  private readonly i2cDevices = new Map<number, I2cDevice>();
  private readonly hasI2c: boolean;
  /**
   * On a chip that works I2C a bit at a time (the ATtiny85's USI), the devices as its SDA and SCL pins show them, and
   * those pins.
   */
  private readonly i2cWires: { bus: I2cPinBus; sda: AvrPin; scl: AvrPin } | null = null;
  /**
   * The serial ports, by Arduino's number for each (0 for Serial, 1 for Serial1): the USARTs, on chips with USB Serial
   * over USB, and on the ATtiny85 the Serial ATTinyCore does in software.
   */
  private readonly serialPorts = new Map<number, SerialConnection>();
  /** The analog comparator, on chips Enki has one for. */
  private readonly comparator: AvrComparator | null = null;
  /** On chips with USB, the computer at the other end of the cable, whose serial port is Arduino's Serial. */
  private readonly usbHost: UsbHost | null = null;
  private readonly ports = new Map<string, AVRIOPort>();
  private readonly pinTable = new Map<PinName, AvrPin>();
  private readonly pinsByPort = new Map<string, AvrPin[]>();
  /** Analog-only pins, such as the Nano's A6 and A7. */
  private readonly portless: AvrPin[] = [];
  /** Levels that parts connect pins to, as a pressed button does. */
  private readonly driven = new Map<PinName, boolean>();
  /** Voltages that parts apply to analog pins. */
  private readonly applied = new Map<PinName, number>();
  /** What each port pin's input last read, by port letter and bit, for its Schmitt trigger's hysteresis. */
  private readonly inputHigh = new Map<string, boolean>();
  /** The voltage at each port's pins, by port letter and bit (`B1`), for the comparator (see updateInputs). */
  private readonly volts = new Map<string, number>();
  /** Levels the serial monitor drives pins to as it sends, by port letter and bit, over what parts do. */
  private readonly monitorDriven = new Map<string, boolean>();
  /**
   * Levels the serial monitor holds USARTs' RXD pins at, by port letter and bit: high while it isn't sending, and each
   * bit as it sends. It holds them through a resistor, as an Uno's USB-serial chip does pin 0 through 1 kΩ, so a part
   * that connects the pin outweighs it, and it outweighs a knob and the pull-up.
   */
  private readonly lines = new Map<string, boolean>();
  /** What reads each of those pins' levels as they change: its USART's receiver. */
  private readonly lineReaders = new Map<string, (high: boolean) => void>();
  /** Each port pin's name, by port letter and bit. */
  private readonly pinNames = new Map<string, PinName>();
  /** What each pin floats at while nothing holds it (see BoardModel.create). */
  private readonly floating = new Map<PinName, number>();
  /**
   * Pins a USART has taken from their port, by port letter and bit (`D1`): driven high or low whatever DDR says (TXD),
   * or an input whatever it says (RXD, null).
   */
  private readonly taken = new Map<string, boolean | null>();
  /** The watch listeners on each port, by its letter, which a taken pin's change calls as the port's own do. */
  private readonly watchers = new Map<string, Set<() => void>>();
  /** The rate the serial monitor reads and sends at, or null for the program's own (setMonitorBaud)... */
  private monitorBaud: number | null = null;
  /** ...and on the ports given their own, by number. */
  private readonly portBauds = new Map<number, number | null>();
  private blockListener: ((index: number) => boolean) | null = null;
  private addressListener: ((address: number) => boolean) | null = null;
  /** 1 at each program memory word the address listener is called at, or null without one (see onAddress). */
  private addressMarks: Uint8Array | null = null;
  private pauseRequested = false;
  /** GPIOR0, where the program reports blocks and its Waits look for SKIP_WAIT (see codegen.ts). */
  private readonly reportRegister: number;

  /**
   * `random` makes pins with nothing holding them float (see BoardModel.create); without it, they're at 0 V. The data
   * EEPROM is `eeprom`, which the program writes to, or else erased.
   */
  constructor(spec: AvrBoardSpec, hex: string, random: (() => number) | null = null, eeprom?: Uint8Array) {
    const { chip } = spec;
    this.chip = chip;
    const flash = new Uint16Array(chip.flashBytes / 2);
    loadIntelHex(hex, new Uint8Array(flash.buffer));
    this.cpu = new CPU(flash, chip.sramBytes);
    this.flashWords = flash.length;
    this.clockHz = spec.clockHz;
    this.pins = spec.pins.map(pinInfo);
    for (const pin of spec.pins) {
      this.pinTable.set(pin.name, pin);
      if (pin.port) this.pinsByPort.set(pin.port, [...(this.pinsByPort.get(pin.port) ?? []), pin]);
      if (pin.port) this.pinNames.set(`${pin.port}${pin.bit}`, pin.name);
      else this.portless.push(pin);
    }

    // Peripherals hook into the CPU when constructed. Arduino's millis() and delay() need timer 0.
    for (const config of chip.timers) new AVRTimer(this.cpu, config);
    if (chip.attinyTimer1) new ATtinyTimer1(this.cpu, chip.attinyTimer1);
    if (chip.timer4) new AvrTimer4(this.cpu, chip.timer4);
    if (chip.pll) new AvrPll(this.cpu, chip.pll);
    new AvrEeprom(this.cpu, spec.clockHz, chip.eeprom, eeprom);
    this.adc = new AVRADC(this.cpu, chip.adc);
    if (chip.adcMux5Bit !== undefined) moveMux5(this.cpu, chip.adc, chip.adcMux5Bit);
    if (chip.comparator) {
      this.comparator = new AvrComparator(this.cpu, chip.comparator, {
        pinVolts: (port, bit) => this.volts.get(`${port}${bit}`) ?? 0,
        channelVolts: (channel) => this.adc.channelValues[channel] ?? 0,
      });
    }
    if (chip.twi) {
      const twi = new AVRTWI(this.cpu, chip.twi, spec.clockHz);
      twi.eventHandler = new AvrI2cBus(twi, this.i2cDevices);
    }
    for (const [number, config] of Object.entries(chip.usarts ?? {})) {
      const pins = chip.usartPins?.[Number(number)];
      const take = pins && {
        tx: (high: boolean | undefined) => this.takePin(pins.port, pins.tx, high),
        rx: (input: boolean) => this.takePin(pins.port, pins.rx, input ? null : undefined),
        line: (high: boolean) => this.holdLine(pins.port, pins.rx, high),
        onRx: (reader: (high: boolean) => void) => void this.lineReaders.set(`${pins.port}${pins.rx}`, reader),
      };
      const usart = new UsartPort(this.cpu, config, spec.clockHz, () => this.monitorBaudOf(Number(number)), take ?? null);
      this.serialPorts.set(Number(number), usart);
    }
    const software = chip.softwareSerial && this.comparator && { ...chip.softwareSerial, comparator: this.comparator };
    const softwareSerial =
      software &&
      new SoftwareSerialPort({
        now: () => this.timeSeconds,
        schedule: (seconds, callback) => this.cpu.addClockEvent(callback, Math.round(seconds * spec.clockHz)),
        monitorBaud: () => this.monitorBaudOf(0),
        on: () => software.comparator.interrupting,
        driveRx: (high) => this.monitorDrive(software.port, software.rx, high),
      });
    if (softwareSerial) this.serialPorts.set(0, softwareSerial);
    if (chip.usb) {
      const usbHost = new UsbHost(this.cpu, new AvrUsb(this.cpu, chip.usb), spec.clockHz);
      const port: SerialConnection = { listeners: new Set(), send: (bytes) => usbHost.sendSerial(bytes) };
      usbHost.onSerialData = (bytes) => {
        for (const byte of bytes) port.listeners.forEach((listener) => listener(byte));
      };
      this.usbHost = usbHost;
      this.serialPorts.set(0, port);
    }
    for (const [letter, config] of Object.entries(chip.ports)) {
      const port = new AVRIOPort(this.cpu, config);
      // A write to PORT can switch a pull-up on or off.
      port.addListener(() => this.updateInputs(letter));
      this.ports.set(letter, port);
    }
    // The serial monitor has held the USARTs' RXD pins high from the start.
    for (const letter of new Set(Object.values(chip.usartPins ?? {}).map((pins) => pins.port))) this.updateInputs(letter);
    if (software && softwareSerial) {
      const port = this.ports.get(software.port)!;
      port.addListener(() => softwareSerial.tx(port.pinState(software.tx) !== PinState.Low));
    }
    // The SPI controller's and the USI's pins are on port B. They listen to it after the board, which sets PIN.
    if (chip.spi && chip.spiPins) {
      new AvrSpi(this.cpu, chip.spi, spec.clockHz, this.ports.get('B')!, chip.ports.B.PIN, chip.spiPins);
    }
    if (chip.usi) {
      new AvrUsi(this.cpu, chip.usi, this.ports.get('B')!);
      const pinAt = (bit: number) => spec.pins.find((pin) => pin.port === 'B' && pin.bit === bit)!;
      const { input, clock } = chip.usi.pins;
      this.i2cWires = { bus: new I2cPinBus(this.i2cDevices), sda: pinAt(input), scl: pinAt(clock) };
    }
    this.hasI2c = chip.twi !== undefined || this.i2cWires !== null;

    // Code made from a flowchart in debug mode reports each block it reaches through the general-purpose I/O
    // registers, which Arduino cores leave alone: the block number goes in GPIOR1 (low byte) and GPIOR2 (high byte),
    // then a write to GPIOR0 says it's ready (see codegen.ts).
    const [GPIOR0, GPIOR1, GPIOR2] = chip.gpior;
    this.reportRegister = GPIOR0;
    // The write is stored, so a report ends skipWait's SKIP_WAIT.
    this.cpu.writeHooks[GPIOR0] = () => {
      const index = this.cpu.data[GPIOR1] | (this.cpu.data[GPIOR2] << 8);
      if (this.blockListener?.(index)) this.pauseRequested = true;
      return false;
    };

    if (random) {
      const float = () => {
        for (const name of this.pinTable.keys()) this.floating.set(name, random() * SUPPLY_VOLTS);
        for (const letter of this.ports.keys()) this.updateInputs(letter);
        this.updateInputs(null);
        this.cpu.addClockEvent(float, Math.round(FLOAT_SECONDS * this.clockHz));
      };
      float();
    }
  }

  get timeSeconds(): number {
    return this.cpu.cycles / this.clockHz;
  }

  /** On a chip with USB, the board as the computer at the other end of the cable enumerated it. */
  get usbDevice(): UsbDevice | null {
    return this.usbHost?.device ?? null;
  }

  get keyboard(): HidKeyboard | null {
    return this.usbHost?.keyboard ?? null;
  }

  get mouse(): HidMouse | null {
    return this.usbHost?.mouse ?? null;
  }

  /** The stack grows down from the top of RAM. */
  get callDepth(): number {
    return 0x10000 - this.cpu.SP;
  }

  run(seconds: number): boolean {
    const end = this.cpu.cycles + Math.round(seconds * this.clockHz);
    const marks = this.addressMarks;
    const words = this.flashWords;
    this.pauseRequested = false;
    // Addresses are checked after each instruction, so a run that stopped at one starts by running it.
    while (this.cpu.cycles < end) {
      avrInstruction(this.cpu);
      // An RJMP or RCALL can go past either end of program memory and wrap round to the other, which the linker has
      // it do on chips with 8 KB or less, as they have no JMP or CALL; avr8js doesn't wrap the program counter.
      if (this.cpu.pc < 0 || this.cpu.pc >= words) this.cpu.pc = (this.cpu.pc + words) % words;
      this.cpu.tick();
      if (this.pauseRequested) return true;
      if (marks?.[this.cpu.pc] && this.addressListener!(this.cpu.pc)) return true;
    }
    return false;
  }

  onBlock(listener: ((index: number) => boolean) | null): void {
    this.blockListener = listener;
  }

  onAddress(listener: ((address: number) => boolean) | null, addresses: readonly number[] = []): void {
    this.addressListener = listener;
    this.addressMarks = listener && addressMarks(addresses);
  }

  skipWait(): void {
    // A program reports with 1, so a real chip, which nothing else writes GPIOR0 on, never skips.
    this.cpu.data[this.reportRegister] = SKIP_WAIT;
  }

  readMemory(address: number, length: number): Uint8Array {
    return this.cpu.data.slice(address, address + length);
  }

  level(name: PinName): PinLevel {
    const { port, letter, bit } = this.digitalPin(name);
    return this.pinLevel(port, letter, bit);
  }

  isHigh(name: PinName): boolean {
    return this.level(name) === 'high';
  }

  watch(name: PinName, listener: (level: PinLevel) => void): () => void {
    const { port, letter, bit } = this.digitalPin(name);
    let level = this.pinLevel(port, letter, bit);
    const onPortChange = () => {
      const now = this.pinLevel(port, letter, bit);
      if (now === level) return;
      level = now;
      listener(now);
    };
    port.addListener(onPortChange);
    const watchers = this.watchers.get(letter) ?? new Set();
    this.watchers.set(letter, watchers.add(onPortChange));
    return () => {
      port.removeListener(onPortChange);
      watchers.delete(onPortChange);
    };
  }

  drive(name: PinName, level: boolean | null): void {
    const { letter } = this.digitalPin(name);
    if (level === null) this.driven.delete(name);
    else this.driven.set(name, level);
    this.updateInputs(letter);
  }

  setVoltage(name: PinName, volts: number | null): void {
    const pin = this.pinTable.get(name);
    if (pin?.adcChannel === undefined) throw new RangeError(`Pin ${name} is not an analog input`);
    if (volts === null) this.applied.delete(name);
    else this.applied.set(name, volts);
    this.updateInputs(pin.port ?? null);
  }

  after(seconds: number, callback: () => void): void {
    this.cpu.addClockEvent(callback, Math.max(1, Math.round(seconds * this.clockHz)));
  }

  addI2cDevice(address: number, device: I2cDevice): () => void {
    if (!this.hasI2c) return () => {};
    const devices = this.i2cDevices;
    // With a device on it, the bus's pull-ups hold SDA and SCL high (see updateInputs).
    const updateWires = () => this.i2cWires && this.updateInputs(this.i2cWires.sda.port!);
    devices.set(address, device);
    updateWires();
    return () => {
      if (devices.get(address) === device) devices.delete(address);
      updateWires();
    };
  }

  onSerialOutput(listener: (byte: number) => void, port = 0): () => void {
    const listeners = this.serialPorts.get(port)?.listeners;
    if (!listeners) return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  sendSerial(text: string, port = 0): void {
    this.serialPorts.get(port)?.send([...new TextEncoder().encode(text)]);
  }

  setMonitorBaud(baud: number | null, port?: number): void {
    if (port !== undefined) {
      this.portBauds.set(port, baud);
      return;
    }
    this.monitorBaud = baud;
    this.portBauds.clear();
  }

  /** The rate the serial monitor reads and sends at on port `port` (setMonitorBaud). */
  private monitorBaudOf(port: number): number | null {
    return this.portBauds.has(port) ? this.portBauds.get(port)! : this.monitorBaud;
  }

  addSoftwareSerial(number: number, pins: { tx: PinName; rx: PinName }): void {
    const tx = this.digitalPin(pins.tx);
    const rx = this.digitalPin(pins.rx);
    // SoftwareSerial makes TX an output as the port is made, and sends on it until end().
    const on = () => [PinState.High, PinState.Low].includes(tx.port.pinState(tx.bit));
    const port = new SoftwareSerialPort({
      now: () => this.timeSeconds,
      schedule: (seconds, callback) => this.cpu.addClockEvent(callback, Math.round(seconds * this.clockHz)),
      monitorBaud: () => this.monitorBaudOf(number),
      on,
      driveRx: (high) => this.monitorDrive(rx.letter, rx.bit, high),
    });
    tx.port.addListener(() => port.tx(tx.port.pinState(tx.bit) !== PinState.Low));
    this.serialPorts.set(number, port);
  }

  serialBaud(port = 0): number | null {
    return this.serialPorts.get(port)?.baud?.() ?? null;
  }

  /**
   * A pin's level: a USART's while it has taken the pin, else its port's; an input the serial monitor holds is at the
   * monitor's level unless a part connects it, as a part on it sees it.
   */
  private pinLevel(port: AVRIOPort, letter: string, bit: number): PinLevel {
    const key = `${letter}${bit}`;
    const taken = this.taken.get(key);
    const level = taken === undefined ? LEVELS[port.pinState(bit)] : taken === null ? 'input' : taken ? 'high' : 'low';
    const line = this.lines.get(key);
    if (level !== 'input' || line === undefined || this.driven.has(this.pinNames.get(key)!)) return level;
    return line ? 'high' : 'low';
  }

  /** The serial monitor holds a USART's RXD pin at `high` (see lines). */
  private holdLine(letter: string, bit: number, high: boolean): void {
    const key = `${letter}${bit}`;
    if (this.lines.get(key) === high) return;
    this.lines.set(key, high);
    // The ports are made after the USARTs, and then see the line.
    if (!this.ports.has(letter)) return;
    this.updateInputs(letter);
    this.watchers.get(letter)?.forEach((watcher) => watcher());
  }

  /** The serial monitor drives a pin high or low, over what parts do, or lets it go (null). */
  private monitorDrive(letter: string, bit: number, high: boolean | null): void {
    const key = `${letter}${bit}`;
    if (high === null) this.monitorDriven.delete(key);
    else this.monitorDriven.set(key, high);
    this.updateInputs(letter);
  }

  /** A USART takes a pin, drives it (true or false), makes it an input (null) or gives it back (undefined). */
  private takePin(letter: string, bit: number, state: boolean | null | undefined): void {
    const key = `${letter}${bit}`;
    if (this.taken.get(key) === state) return;
    if (state === undefined) this.taken.delete(key);
    else this.taken.set(key, state);
    // The ports are made after the USARTs, which take nothing until the program turns them on.
    if (!this.ports.has(letter)) return;
    this.updateInputs(letter);
    this.watchers.get(letter)?.forEach((watcher) => watcher());
  }

  /**
   * Works out the voltage at each pin of a port (null: the analog-only pins), for what it reads as an input and what
   * the A/D and the comparator measure: what the program drives it to, else what the serial monitor does as it sends,
   * else what's connected to it (see inputVolts).
   */
  private updateInputs(letter: string | null) {
    const port = letter === null ? undefined : this.ports.get(letter)!;
    const pins = letter === null ? this.portless : (this.pinsByPort.get(letter) ?? []);
    const wires = port && this.i2cDevices.size && this.i2cWires?.sda.port === letter ? this.i2cWires : null;
    if (wires) this.updateI2cWires(port!, wires);
    for (const pin of pins) {
      const taken = letter === null ? undefined : this.taken.get(`${letter}${pin.bit}`);
      let state = port ? port.pinState(pin.bit!) : PinState.Input;
      // A USART's TXD reads as it drives it; its RXD is an input, with the pull-up PORT gives it.
      if (taken !== undefined) {
        const pulled = (this.cpu.data[this.chip.ports[letter!].PORT] >> pin.bit!) & 1;
        state = taken === null ? (pulled ? PinState.InputPullUp : PinState.Input) : taken ? PinState.High : PinState.Low;
      }
      const pullUp = state === PinState.InputPullUp;
      const key = letter === null ? undefined : `${letter}${pin.bit}`;
      const sent = key === undefined ? undefined : this.monitorDriven.get(key);
      const line = key === undefined ? undefined : this.lines.get(key);
      const driven = sent ?? this.driven.get(pin.name) ?? line;
      let volts = inputVolts(driven, this.applied.get(pin.name), pullUp, this.floating.get(pin.name));
      if (state === PinState.High) volts = SUPPLY_VOLTS;
      if (state === PinState.Low) volts = 0;
      // With a device on the bus, SDA and SCL have its pull-ups: high unless the chip, or a device, holds them low.
      if (wires && (pin === wires.sda || pin === wires.scl)) {
        volts = state === PinState.Low || (pin === wires.sda && wires.bus.holdingSda) ? 0 : SUPPLY_VOLTS;
      }
      if (key !== undefined) {
        const high = readsHigh(volts, this.inputHigh.get(key) ?? false, this.chip.inputs);
        this.inputHigh.set(key, high);
        port?.setPin(pin.bit!, high);
        this.volts.set(key, volts);
        this.lineReaders.get(key)?.(high);
      }
      if (pin.adcChannel !== undefined) this.adc.channelValues[pin.adcChannel] = volts;
    }
    this.comparator?.update();
  }

  /** Tells the I2C bus the wires' levels. A device holding SDA low changes them, so it goes round until SDA settles. */
  private updateI2cWires(port: AVRIOPort, { bus, sda, scl }: { bus: I2cPinBus; sda: AvrPin; scl: AvrPin }) {
    const low = (pin: AvrPin) => port.pinState(pin.bit!) === PinState.Low;
    for (let held = !bus.holdingSda; held !== bus.holdingSda; ) {
      held = bus.holdingSda;
      bus.update(!low(sda) && !held, !low(scl));
    }
  }

  private digitalPin(name: PinName) {
    const pin = this.pinTable.get(name);
    const port = pin?.port ? this.ports.get(pin.port) : undefined;
    if (!pin?.port || !port) throw new RangeError(`Pin ${name} is not a digital pin on this board`);
    return { port, letter: pin.port, bit: pin.bit! };
  }
}

// The bit avr8js reads MUX5 from.
const AVR8JS_MUX5 = 1 << 3;

/**
 * Makes avr8js's A/D see MUX5 at `bit` of ADCSRB. It picks the input as a write to ADCSRA starts a conversion, so for
 * that write it's shown ADCSRB with MUX5 where it looks; the program reads ADCSRB as it wrote it.
 */
function moveMux5(cpu: CPU, { ADCSRA, ADCSRB }: ADCConfig, bit: number) {
  const startConversion = cpu.writeHooks[ADCSRA];
  cpu.writeHooks[ADCSRA] = (...args) => {
    const written = cpu.data[ADCSRB];
    cpu.data[ADCSRB] = (written & ~AVR8JS_MUX5) | (written & (1 << bit) ? AVR8JS_MUX5 : 0);
    const handled = startConversion(...args);
    cpu.data[ADCSRB] = written;
    return handled;
  };
}

/** A serial port as the serial monitor sees it: what it sends, and what's sent to it, and at what rate (null: any). */
export interface SerialConnection {
  readonly listeners: Set<(byte: number) => void>;
  send(bytes: readonly number[]): void;
  baud?(): number | null;
}

// avr8js doesn't export the type of its USART configurations.
type USARTConfig = ConstructorParameters<typeof AVRUSART>[1];

/**
 * What a USART does with its pins: drives TXD (or gives it back, undefined), and makes RXD an input or not; and how
 * the serial monitor reaches RXD: it holds the line there (`line`), and the USART reads the pin's level (`onRx`).
 */
interface UsartPins {
  tx(high: boolean | undefined): void;
  rx(input: boolean): void;
  line(high: boolean): void;
  onRx(reader: (high: boolean) => void): void;
}

// UCSRA's U2X, which doubles the baud rate.
const U2X = 0x02;

/**
 * A USART with the serial monitor at its pins. While its transmitter is on, it takes TXD, which idles high, and sends
 * each byte the program writes as a frame of bits at its baud rate (UBRR and U2X) in the format UCSRC sets, which the
 * serial monitor reads at its own rate (`monitorBaud`, or else the program's). The serial monitor holds RXD high, and
 * sends there at its own rate, a bit at a time, which parts on the pin see. While its receiver is on, the USART takes
 * RXD as an input and reads the pin at its own rate, so a part that connects the pin is read instead; while it's off,
 * what comes is lost, as on a real chip.
 */
class UsartPort implements SerialConnection {
  readonly listeners = new Set<(byte: number) => void>();
  private readonly cpu: CPU;
  private readonly config: USARTConfig;
  private readonly usart: AVRUSART;
  private readonly clockHz: number;
  private readonly pins: UsartPins | null;
  /** The serial monitor's end of the line: what it reads from TXD, and what it sends to RXD. */
  private readonly monitorReads: UartReceiver;
  private readonly monitorSends: UartTransmitter;
  /** The USART's receiver, reading what the serial monitor sends. */
  private readonly usartReads: UartReceiver;
  /** Whether the USART has TXD, and the clock cycle its last frame ends at. */
  private sending = false;
  private sentUntil = 0;

  constructor(cpu: CPU, config: USARTConfig, clockHz: number, monitorBaud: () => number | null, pins: UsartPins | null) {
    this.cpu = cpu;
    this.config = config;
    this.clockHz = clockHz;
    this.pins = pins;
    this.usart = new AVRUSART(cpu, config, clockHz);
    const schedule = (seconds: number, callback: () => void) => cpu.addClockEvent(callback, Math.round(seconds * clockHz));
    const monitorRate = () => monitorBaud() ?? this.rate;
    // Set to the program's rate, the monitor reads its format too.
    const monitorFormat = () => (monitorBaud() === null ? this.format : EIGHT_N_ONE);
    const deliver = (byte: number) => this.listeners.forEach((listener) => listener(byte));
    this.monitorReads = new UartReceiver(schedule, monitorRate, deliver, monitorFormat);
    const receive = (byte: number) => this.usart.rxEnable && this.usart.writeByte(byte, true);
    this.usartReads = new UartReceiver(schedule, () => this.rate, receive, () => this.format);
    const sendLevel = pins ? (high: boolean) => pins.line(high) : (high: boolean) => this.usartReads.change(this.now, high);
    this.monitorSends = new UartTransmitter(schedule, monitorRate, sendLevel);
    if (pins) {
      pins.onRx((high) => this.usartReads.change(this.now, high));
      pins.line(true);
    }
    this.usart.onByteTransmit = (byte) => this.transmit(byte);
    this.usart.onConfigurationChange = () => this.takePins();
  }

  send(bytes: readonly number[]): void {
    this.monitorSends.send(bytes);
  }

  baud(): number | null {
    return this.usart.txEnable || this.usart.rxEnable ? this.rate : null;
  }

  private get now(): number {
    return this.cpu.cycles / this.clockHz;
  }

  /** Clock cycles a bit takes: 16 for each count of UBRR, or 8 with U2X. */
  private get bitCycles(): number {
    const { data } = this.cpu;
    const { UBRRH, UBRRL, UCSRA } = this.config;
    return (((data[UBRRH] << 8) | data[UBRRL]) + 1) * (data[UCSRA] & U2X ? 8 : 16);
  }

  private get rate(): number {
    return this.clockHz / this.bitCycles;
  }

  private get format(): UartFormat {
    const { usart } = this;
    const parity = !usart.parityEnabled ? 'none' : usart.parityOdd ? 'odd' : 'even';
    return { dataBits: usart.bitsPerChar, parity, stopBits: usart.stopBits };
  }

  /** The program wrote `byte` to UDR: with the transmitter on, it goes out after the frame before it. */
  private transmit(byte: number): void {
    if (!this.usart.txEnable) return;
    const { cpu } = this;
    const cycles = this.bitCycles;
    const bits = frameBits(byte, this.format);
    const start = Math.max(cpu.cycles, this.sentUntil);
    bits.forEach((high, i) => {
      if (i === 0 || high !== bits[i - 1]) cpu.addClockEvent(() => this.line(high), start + i * cycles - cpu.cycles);
    });
    this.sentUntil = start + bits.length * cycles;
  }

  private line(high: boolean): void {
    if (!this.sending) return;
    this.pins?.tx(high);
    this.monitorReads.change(this.now, high);
  }

  /** The program turned the transmitter or the receiver on or off: TXD idles high while it's on. */
  private takePins(): void {
    const { txEnable, rxEnable } = this.usart;
    if (txEnable !== this.sending) {
      this.sending = txEnable;
      this.pins?.tx(txEnable ? true : undefined);
      this.monitorReads.change(this.now, true);
      this.sentUntil = this.cpu.cycles;
    }
    this.pins?.rx(rxEnable);
  }
}

/** Passes the chip's I2C traffic to the device at the addressed address. An address with no device doesn't acknowledge. */
class AvrI2cBus implements TWIEventHandler {
  private readonly devices: ReadonlyMap<number, I2cDevice>;
  private readonly twi: AVRTWI;
  private current: I2cDevice | undefined;

  constructor(twi: AVRTWI, devices: ReadonlyMap<number, I2cDevice>) {
    this.twi = twi;
    this.devices = devices;
  }

  start(): void {
    this.twi.completeStart();
  }

  stop(): void {
    this.current?.stop();
    this.current = undefined;
    this.twi.completeStop();
  }

  connectToSlave(address: number, write: boolean): void {
    this.current = this.devices.get(address);
    this.twi.completeConnect(this.current?.connect(!write) ?? false);
  }

  writeByte(value: number): void {
    this.twi.completeWrite(this.current?.write(value) ?? false);
  }

  readByte(): void {
    this.twi.completeRead(this.current?.read() ?? 0xff);
  }
}
