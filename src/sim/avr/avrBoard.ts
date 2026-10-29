import { AVRADC, AVRIOPort, AVRTimer, CPU, PinState, avrInstruction } from 'avr8js';
import type { Board, PinInfo, PinName } from '../board';
import { loadIntelHex } from '../intelHex';
import type { AvrChip } from './chips';

export interface AvrPin {
  name: PinName;
  /** Port letter and bit; absent on analog-only pins such as the Nano's A6 and A7. */
  port?: string;
  bit?: number;
  adcChannel?: number;
  pwm: boolean;
}

export interface AvrBoardSpec {
  chip: AvrChip;
  clockHz: number;
  pins: AvrPin[];
}

/**
 * Builds a pin table from codes in the board's pin order: "D3" is port D bit 3, and a trailing "~" marks a PWM pin.
 * Analog codes are A0, A1, … in order and continue the digital numbering (A0 is pin 14 on the Uno).
 * "-" is an analog-only pin with no port.
 */
export function avrPins(digital: string, analog: string): AvrPin[] {
  const pins: AvrPin[] = digital.split(' ').map((code, number) => ({
    name: String(number),
    port: code[0],
    bit: Number(code[1]),
    pwm: code.endsWith('~'),
  }));
  analog.split(' ').forEach((code, channel) => {
    const port = code === '-' ? {} : { port: code[0], bit: Number(code[1]) };
    pins.push({ name: `A${channel}`, ...port, adcChannel: channel, pwm: false });
  });
  return pins;
}

export function pinInfo(pin: AvrPin): PinInfo {
  return { name: pin.name, digital: pin.port !== undefined, analog: pin.adcChannel !== undefined, pwm: pin.pwm };
}

/** A board with an AVR chip, simulated by avr8js. */
export class AvrBoard implements Board {
  readonly pins: readonly PinInfo[];
  private readonly cpu: CPU;
  private readonly clockHz: number;
  private readonly adc: AVRADC;
  private readonly ports = new Map<string, AVRIOPort>();
  private readonly pinTable = new Map<PinName, AvrPin>();
  private readonly pinsByPort = new Map<string, AvrPin[]>();
  /** Levels that parts apply to pins. Other input pins read their pull-up. */
  private readonly driven = new Map<PinName, boolean>();

  constructor(spec: AvrBoardSpec, hex: string) {
    const { chip } = spec;
    const flash = new Uint16Array(chip.flashBytes / 2);
    loadIntelHex(hex, new Uint8Array(flash.buffer));
    this.cpu = new CPU(flash, chip.sramBytes);
    this.clockHz = spec.clockHz;
    this.pins = spec.pins.map(pinInfo);
    for (const pin of spec.pins) {
      this.pinTable.set(pin.name, pin);
      if (pin.port) this.pinsByPort.set(pin.port, [...(this.pinsByPort.get(pin.port) ?? []), pin]);
    }

    // Peripherals hook into the CPU when constructed. Arduino's millis() and delay() need timer 0.
    for (const config of chip.timers) new AVRTimer(this.cpu, config);
    this.adc = new AVRADC(this.cpu, chip.adc);
    for (const [letter, config] of Object.entries(chip.ports)) {
      const port = new AVRIOPort(this.cpu, config);
      // A write to PORT can switch a pull-up on or off.
      port.addListener(() => this.updateInputs(letter));
      this.ports.set(letter, port);
    }
  }

  get timeSeconds(): number {
    return this.cpu.cycles / this.clockHz;
  }

  run(seconds: number): void {
    const end = this.cpu.cycles + Math.round(seconds * this.clockHz);
    while (this.cpu.cycles < end) {
      avrInstruction(this.cpu);
      this.cpu.tick();
    }
  }

  isHigh(name: PinName): boolean {
    const { port, bit } = this.digitalPin(name);
    return port.pinState(bit) === PinState.High;
  }

  watch(name: PinName, listener: (high: boolean) => void): () => void {
    const { port, bit } = this.digitalPin(name);
    let high = port.pinState(bit) === PinState.High;
    const onPortChange = () => {
      const now = port.pinState(bit) === PinState.High;
      if (now === high) return;
      high = now;
      listener(now);
    };
    port.addListener(onPortChange);
    return () => port.removeListener(onPortChange);
  }

  drive(name: PinName, level: boolean | null): void {
    const { letter } = this.digitalPin(name);
    if (level === null) this.driven.delete(name);
    else this.driven.set(name, level);
    this.updateInputs(letter);
  }

  setVoltage(name: PinName, volts: number): void {
    const channel = this.pinTable.get(name)?.adcChannel;
    if (channel === undefined) throw new RangeError(`Pin ${name} is not an analog input`);
    this.adc.channelValues[channel] = volts;
  }

  /** Sets what each pin on a port reads as an input: the level a part drives, else its pull-up, else low. */
  private updateInputs(letter: string) {
    const port = this.ports.get(letter)!;
    for (const pin of this.pinsByPort.get(letter) ?? []) {
      const level = this.driven.get(pin.name) ?? port.pinState(pin.bit!) === PinState.InputPullUp;
      port.setPin(pin.bit!, level);
    }
  }

  private digitalPin(name: PinName) {
    const pin = this.pinTable.get(name);
    const port = pin?.port ? this.ports.get(pin.port) : undefined;
    if (!pin?.port || !port) throw new RangeError(`Pin ${name} is not a digital pin on this board`);
    return { port, letter: pin.port, bit: pin.bit! };
  }
}
