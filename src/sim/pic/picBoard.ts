import { SKIP_WAIT, addressMarks, type Board, type I2cDevice, type PinInfo, type PinLevel, type PinName } from '../board';
import { FLOAT_SECONDS } from '../inputs';
import { EIGHT_N_ONE, UartReceiver, UartTransmitter } from '../uart';
import { Adc } from './adc';
import { Ccp } from './ccp';
import type { PicChip } from './chips';
import { Comparators } from './comparator';
import { DataEeprom } from './eeprom';
import { Mssp } from './mssp';
import { PicCpu, type PicCore } from './picCpu';
import type { PicProgram } from './picHex';
import { pic16Ports, PicPorts } from './picPorts';
import { Timer0 } from './timer0';
import { Timer1 } from './timer1';
import { Timer2 } from './timer2';
import { Usart } from './usart';

/**
 * The Arduino Uno pins the PIC16F877A's pins stand in for when a project moves between boards: the serial pins, the
 * PWM pins 5 and 6 on CCP1 and CCP2, pin 2 (an interrupt pin) on RB0/INT, and A0–A5 on AN0–AN5.
 */
export const ARDUINO_PINS: Record<PinName, string> = {
  RC7: '0', RC6: '1', RB0: '2', RB1: '3', RB2: '4', RC2: '5', RC1: '6', RB3: '7', RB4: '8', RB5: '9', RB6: '10',
  RB7: '11', RD0: '12', RD1: '13', RA0: 'A0', RA1: 'A1', RA2: 'A2', RA3: 'A3', RA5: 'A4', RE0: 'A5',
};

/**
 * The chip's port pins, named by port (RB0). Analog pins also give their channel (AN0); CCP pins do PWM; only PORTB
 * has pull-ups.
 */
export function picPins(chip: PicChip): PinInfo[] {
  const channels = chip.analogInputs?.channels ?? [];
  return chip.ports.flatMap((bits, port) =>
    Array.from({ length: 8 }, (_, bit) => bit)
      .filter((bit) => bits & (1 << bit))
      .map((bit) => {
        const name = `R${'ABCDE'[port]}${bit}`;
        const channel = channels.indexOf(name);
        return {
          name,
          digital: true,
          analog: channel >= 0,
          pwm: chip.ccp.some((module) => module.pin === name),
          code: name,
          ...(channel >= 0 && { analogCode: `AN${channel}` }),
          ...(ARDUINO_PINS[name] && { arduino: ARDUINO_PINS[name] }),
          pullUp: name.startsWith('RB'),
        };
      }),
  );
}

export interface PicBoardSpec {
  chip: PicChip;
  /** The crystal's frequency. One instruction cycle is four of its cycles. */
  clockHz: number;
}

/** What a PIC board is made of, whatever its family: the CPU, and the peripherals the board's methods go through. */
export interface PicBoardParts {
  /** `pc` is where the next instruction is: in words on a PIC16, in bytes on a PIC18. */
  cpu: PicCore & { pc: number; readonly callDepth: number; step(): void; peek(address: number): number };
  clockHz: number;
  pins: readonly PinInfo[];
  ports: PicPorts;
  usart: Usart | null;
  mssp: Mssp | null;
  /** Three unimplemented addresses where code made from a flowchart in debug mode reports each block. */
  debugPort: number;
  /** Makes pins with nothing holding them float (see BoardModel.create); without it, they're at 0 V, as in MPLAB X. */
  random: (() => number) | null;
}

/**
 * A PIC chip on a breadboard with a crystal, running a program, as parts see it, for either family: PicBoard builds a
 * PIC16, Pic18Board a PIC18. Pins are named by port (RB0), and analog pins also by channel (AN0).
 *
 * The program starts at once, without the power-up timer's or oscillator start-up timer's delay.
 */
export class PicBoardBase implements Board {
  readonly pins: readonly PinInfo[];
  private readonly core: PicBoardParts['cpu'];
  private readonly clockHz: number;
  private readonly ports: PicPorts;
  private readonly usart: Usart | null;
  private readonly mssp: Mssp | null;
  /** Callbacks waiting for a time, in oscillator cycles, soonest first. */
  private readonly events: { at: number; callback: () => void }[] = [];
  private blockListener: ((index: number) => boolean) | null = null;
  private addressListener: ((address: number) => boolean) | null = null;
  /** 1 at each program memory address the address listener is called at, or null without one (see onAddress). */
  private addressMarks: Uint8Array | null = null;
  private pauseRequested = false;
  private skippingWait = false;
  /** The rate the serial monitor reads and sends at, or null for the program's own (setMonitorBaud). */
  private monitorBaud: number | null = null;
  private readonly serialListeners = new Set<(byte: number) => void>();
  /** The serial monitor's end of the serial port's line: what it sends to RX. */
  private readonly monitorSends: UartTransmitter | null = null;
  /** Whether the serial monitor's cable is off (unplugSerial). */
  private unplugged = false;

  constructor({ cpu, clockHz, pins, ports, usart, mssp, debugPort, random }: PicBoardParts) {
    this.core = cpu;
    this.clockHz = clockHz;
    this.pins = pins;
    this.ports = ports;
    this.usart = usart;
    this.mssp = mssp;

    // Code made from a flowchart in debug mode reports each block it reaches at the chip's debug port: the block
    // number's low byte, its high byte, then a write that says it's ready (see picCodegen.ts).
    let low = 0;
    let high = 0;
    cpu.writeHooks[debugPort] = (value) => void (low = value);
    cpu.writeHooks[debugPort + 1] = (value) => void (high = value);
    cpu.writeHooks[debugPort + 2] = () => {
      this.skippingWait = false;
      if (this.blockListener?.(low | (high << 8))) this.pauseRequested = true;
    };
    // A debug build's Waits read the third to see whether to skip (see skipWait). A real chip reads it as 0.
    cpu.readHooks[debugPort + 2] = () => (this.skippingWait ? SKIP_WAIT : 0);

    // The serial monitor reads the TX pin at its rate. It holds the RX pin high, as a USB-serial adapter does through a
    // resistor, and sends there at its rate, a bit at a time; the USART reads the pin at its own, so a part that
    // connects the pin is read instead.
    if (usart) {
      const schedule = (seconds: number, callback: () => void) => this.after(seconds, callback);
      const rate = () => clockHz / usart.bitClocks();
      const monitorRate = () => this.monitorBaud ?? rate();
      const monitorFormat = () => (this.monitorBaud === null ? usart.format() : EIGHT_N_ONE);
      const deliver = (byte: number) => this.serialListeners.forEach((listener) => listener(byte));
      const monitorReads = new UartReceiver(schedule, monitorRate, deliver, monitorFormat);
      usart.onLine((high) => monitorReads.change(this.timeSeconds, high));
      const usartReads = new UartReceiver(schedule, rate, (byte) => usart.arrive(byte), () => usart.format());
      ports.onInput(usart.pins.rx, (high) => usartReads.change(this.timeSeconds, high));
      this.monitorSends = new UartTransmitter(schedule, monitorRate, (high) => ports.setLine(usart.pins.rx, high));
      ports.setLine(usart.pins.rx, true);
    }

    if (random) {
      const float = () => {
        ports.float(random);
        this.after(FLOAT_SECONDS, float);
      };
      float();
    }
  }

  get timeSeconds(): number {
    return this.core.cycles / this.clockHz;
  }

  get callDepth(): number {
    return this.core.callDepth;
  }

  run(seconds: number): boolean {
    const end = this.core.cycles + Math.round(seconds * this.clockHz);
    const marks = this.addressMarks;
    this.pauseRequested = false;
    // Addresses are checked after each instruction, so a run that stopped at one starts by running it.
    while (this.core.cycles < end) {
      this.core.step();
      while (this.events.length && this.events[0].at <= this.core.cycles) this.events.shift()!.callback();
      if (this.pauseRequested) return true;
      if (marks?.[this.core.pc] && this.addressListener!(this.core.pc)) return true;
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
    this.skippingWait = true;
  }

  readMemory(address: number, length: number): Uint8Array {
    return Uint8Array.from({ length }, (_, offset) => this.core.peek(address + offset));
  }

  level(pin: PinName): PinLevel {
    return this.ports.level(pin);
  }

  isHigh(pin: PinName): boolean {
    return this.ports.level(pin) === 'high';
  }

  watch(pin: PinName, listener: (level: PinLevel) => void): () => void {
    return this.ports.watch(pin, listener);
  }

  drive(pin: PinName, level: boolean | null): void {
    this.ports.drive(pin, level);
  }

  setVoltage(pin: PinName, volts: number | null): void {
    if (!this.pins.find((info) => info.name === pin)?.analog) throw new RangeError(`Pin ${pin} is not an analog input`);
    this.ports.setVoltage(pin, volts);
  }

  after(seconds: number, callback: () => void): void {
    const at = this.core.cycles + Math.max(1, Math.round(seconds * this.clockHz));
    const index = this.events.findIndex((event) => event.at > at);
    this.events.splice(index === -1 ? this.events.length : index, 0, { at, callback });
  }

  addI2cDevice(address: number, device: I2cDevice): () => void {
    const devices = this.mssp?.devices;
    if (!devices) return () => {};
    devices.set(address, device);
    return () => {
      if (devices.get(address) === device) devices.delete(address);
    };
  }

  // A PIC has one serial port.
  onSerialOutput(listener: (byte: number) => void, port = 0): () => void {
    if (port !== 0 || !this.usart) return () => {};
    this.serialListeners.add(listener);
    return () => this.serialListeners.delete(listener);
  }

  sendSerial(text: string, port = 0): void {
    if (port === 0 && !this.unplugged) this.monitorSends?.send([...new TextEncoder().encode(text)]);
  }

  /**
   * Takes the serial monitor's cable off the chip, so nothing holds its RX pin, as in MPLAB X's simulator, which the
   * comparison programs are checked against. What the monitor sends after that is lost.
   */
  unplugSerial(): void {
    this.unplugged = true;
    if (this.usart) this.ports.setLine(this.usart.pins.rx, null);
  }

  setMonitorBaud(baud: number | null, port?: number): void {
    // A PIC has one serial port, Serial.
    if (port === undefined || port === 0) this.monitorBaud = baud;
  }

  serialBaud(port = 0): number | null {
    return port === 0 && this.usart?.on ? this.clockHz / this.usart.bitClocks() : null;
  }
}

/**
 * A PIC16 on a breadboard: PIC16F877A or PIC16F84A. Its data EEPROM is `eeprom` if given, which keeps what the program
 * writes for the next board it's given to, or else erased.
 */
export class PicBoard extends PicBoardBase {
  readonly cpu: PicCpu;
  readonly eeprom: DataEeprom;

  constructor(spec: PicBoardSpec, program: PicProgram, random: (() => number) | null = null, eeprom?: Uint8Array) {
    const { chip, clockHz } = spec;
    const cpu = new PicCpu(chip, program);
    const ports = new PicPorts(cpu, pic16Ports(chip));
    const timer1 = chip.timer1 ? new Timer1(cpu, clockHz, ports) : null;
    const timer2 = chip.timer2 ? new Timer2(cpu) : null;
    const adc = chip.analogInputs ? new Adc(cpu, clockHz, ports, chip.analogInputs) : null;
    const ccps =
      timer1 && timer2
        ? chip.ccp.map(
            (module) => new Ccp(cpu, ports, { capture: [timer1], timer: () => timer1, pwm: timer2 }, module, adc),
          )
        : [];
    const usart = chip.usart ? new Usart(cpu, ports, chip.usart) : null;
    const mssp = chip.mssp ? new Mssp(cpu) : null;
    const dataEeprom = new DataEeprom(cpu, clockHz, chip.eeprom, eeprom);
    const comparators = chip.comparators ? new Comparators(cpu, ports, chip.comparators) : null;
    // Peripherals tick in this order: the CCP modules after the timers they follow.
    const timer0 = new Timer0(cpu, clockHz, ports);
    const peripherals = [ports, timer0, timer1, timer2, adc, ...ccps, usart, mssp, dataEeprom, comparators];
    for (const peripheral of peripherals) if (peripheral) cpu.peripherals.push(peripheral);
    super({ cpu, clockHz, pins: picPins(chip), ports, usart, mssp, debugPort: chip.debugPort, random });
    this.cpu = cpu;
    this.eeprom = dataEeprom;
  }
}
