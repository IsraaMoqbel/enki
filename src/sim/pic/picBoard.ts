import type { Board, I2cDevice, PinInfo, PinLevel, PinName } from '../board';
import { Adc } from './adc';
import { Ccp } from './ccp';
import type { PicChip } from './chips';
import { Mssp } from './mssp';
import { PicCpu } from './picCpu';
import type { PicProgram } from './picHex';
import { PicPorts } from './picPorts';
import { Timer0 } from './timer0';
import { Timer1 } from './timer1';
import { Timer2 } from './timer2';
import { Usart } from './usart';

/**
 * The Arduino Uno pins the PIC16F877A's pins stand in for when a project moves between boards: the serial pins, the
 * PWM pins 5 and 6 on CCP1 and CCP2, pin 2 (an interrupt pin) on RB0/INT, and A0–A5 on AN0–AN5.
 */
const ARDUINO_PINS: Record<PinName, string> = {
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

/**
 * A PIC chip on a breadboard with a crystal, running a program, as parts see it. Pins are named by port (RB0), and
 * analog pins also by channel (AN0).
 *
 * The program starts at once, without the power-up timer's or oscillator start-up timer's delay.
 */
export class PicBoard implements Board {
  readonly pins: readonly PinInfo[];
  readonly cpu: PicCpu;
  private readonly clockHz: number;
  private readonly ports: PicPorts;
  private readonly usart: Usart | null;
  private readonly mssp: Mssp | null;
  /** Callbacks waiting for a time, in oscillator cycles, soonest first. */
  private readonly events: { at: number; callback: () => void }[] = [];
  private blockListener: ((index: number) => boolean) | null = null;
  private pauseRequested = false;

  constructor(spec: PicBoardSpec, program: PicProgram) {
    const { chip, clockHz } = spec;
    this.cpu = new PicCpu(chip, program);
    this.clockHz = clockHz;
    const cpu = this.cpu;
    const ports = (this.ports = new PicPorts(cpu, chip));
    const timer1 = chip.timer1 ? new Timer1(cpu, clockHz, ports) : null;
    const timer2 = chip.timer2 ? new Timer2(cpu) : null;
    const adc = chip.analogInputs ? new Adc(cpu, clockHz, ports, chip.analogInputs) : null;
    const ccps = timer1 && timer2 ? chip.ccp.map((module) => new Ccp(cpu, ports, [timer1, timer2], module, adc)) : [];
    this.usart = chip.usart ? new Usart(cpu, ports, chip.usart) : null;
    this.mssp = chip.mssp ? new Mssp(cpu) : null;
    // Peripherals tick in this order: the CCP modules after the timers they follow.
    const timer0 = new Timer0(cpu, clockHz, ports);
    for (const peripheral of [ports, timer0, timer1, timer2, adc, ...ccps, this.usart, this.mssp]) {
      if (peripheral) cpu.peripherals.push(peripheral);
    }
    this.pins = picPins(chip);

    // Code made from a flowchart in debug mode reports each block it reaches at the chip's debug port: the block
    // number's low byte, its high byte, then a write that says it's ready (see picCodegen.ts).
    let low = 0;
    let high = 0;
    cpu.writeHooks[chip.debugPort] = (value) => void (low = value);
    cpu.writeHooks[chip.debugPort + 1] = (value) => void (high = value);
    cpu.writeHooks[chip.debugPort + 2] = () => {
      if (this.blockListener?.(low | (high << 8))) this.pauseRequested = true;
    };
  }

  get timeSeconds(): number {
    return this.cpu.cycles / this.clockHz;
  }

  run(seconds: number): boolean {
    const end = this.cpu.cycles + Math.round(seconds * this.clockHz);
    this.pauseRequested = false;
    while (this.cpu.cycles < end) {
      this.cpu.step();
      while (this.events.length && this.events[0].at <= this.cpu.cycles) this.events.shift()!.callback();
      if (this.pauseRequested) return true;
    }
    return false;
  }

  onBlock(listener: ((index: number) => boolean) | null): void {
    this.blockListener = listener;
  }

  readMemory(address: number, length: number): Uint8Array {
    return Uint8Array.from({ length }, (_, offset) => this.cpu.peek(address + offset));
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

  setVoltage(pin: PinName, volts: number): void {
    if (!this.pins.find((info) => info.name === pin)?.analog) throw new RangeError(`Pin ${pin} is not an analog input`);
    this.ports.setVoltage(pin, volts);
  }

  after(seconds: number, callback: () => void): void {
    const at = this.cpu.cycles + Math.max(1, Math.round(seconds * this.clockHz));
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

  /**
   * Calls `listener` with each byte the program sends from its serial port (USART). Returns a function that stops it.
   * Week 16's serial monitor moves this into Board.
   */
  onSerialOutput(listener: (byte: number) => void): () => void {
    return this.usart?.onTransmit(listener) ?? (() => {});
  }

  /** Sends `text` to the program's serial port, as a serial monitor would, one byte per character. */
  sendSerial(text: string): void {
    for (const character of text) this.usart?.receive(character.charCodeAt(0) & 0xff);
  }
}
