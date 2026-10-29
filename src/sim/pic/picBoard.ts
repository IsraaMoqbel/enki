import type { Board, PinInfo, PinLevel, PinName } from '../board';
import type { PicChip } from './chips';
import { PicCpu } from './picCpu';
import type { PicProgram } from './picHex';
import { PicPorts } from './picPorts';
import { Timer0 } from './timer0';
import { Timer1 } from './timer1';
import { Timer2 } from './timer2';

export interface PicBoardSpec {
  chip: PicChip;
  /** The crystal's frequency. One instruction cycle is four of its cycles. */
  clockHz: number;
}

/**
 * A PIC chip on a breadboard with a crystal, running a program, as parts see it. Pins are named by port (RB0).
 *
 * Not simulated yet: the ADC, PWM, the serial port and I2C (week 12), and debugging flowcharts (week 15). The program
 * starts at once, without the power-up timer's or oscillator start-up timer's delay.
 */
export class PicBoard implements Board {
  readonly pins: readonly PinInfo[];
  readonly cpu: PicCpu;
  private readonly clockHz: number;
  private readonly ports: PicPorts;
  /** Callbacks waiting for a time, in oscillator cycles, soonest first. */
  private readonly events: { at: number; callback: () => void }[] = [];

  constructor(spec: PicBoardSpec, program: PicProgram) {
    const { chip, clockHz } = spec;
    this.cpu = new PicCpu(chip, program);
    this.clockHz = clockHz;
    this.ports = new PicPorts(this.cpu, chip);
    this.cpu.peripherals.push(this.ports, new Timer0(this.cpu, clockHz, this.ports));
    if (chip.timer1) this.cpu.peripherals.push(new Timer1(this.cpu, clockHz, this.ports));
    if (chip.timer2) this.cpu.peripherals.push(new Timer2(this.cpu));
    this.pins = this.ports.pins.map(({ name }) => ({ name, digital: true, analog: false, pwm: false, code: name }));
  }

  get timeSeconds(): number {
    return this.cpu.cycles / this.clockHz;
  }

  run(seconds: number): boolean {
    const end = this.cpu.cycles + Math.round(seconds * this.clockHz);
    while (this.cpu.cycles < end) {
      this.cpu.step();
      while (this.events.length && this.events[0].at <= this.cpu.cycles) this.events.shift()!.callback();
    }
    return false;
  }

  /** Flowchart debugging on PIC comes in week 15. */
  onBlock(): void {}

  readMemory(address: number, length: number): Uint8Array {
    return this.cpu.data.slice(address, address + length);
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

  setVoltage(pin: PinName): void {
    throw new RangeError(`Pin ${pin} is not an analog input`);
  }

  after(seconds: number, callback: () => void): void {
    const at = this.cpu.cycles + Math.max(1, Math.round(seconds * this.clockHz));
    const index = this.events.findIndex((event) => event.at > at);
    this.events.splice(index === -1 ? this.events.length : index, 0, { at, callback });
  }

  /** The I2C bus comes in week 12. */
  addI2cDevice(): () => void {
    return () => {};
  }
}
