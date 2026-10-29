import {
  AVRIOPort,
  AVRTimer,
  CPU,
  PinState,
  avrInstruction,
  portBConfig,
  portCConfig,
  portDConfig,
  timer0Config,
  timer1Config,
  timer2Config,
} from 'avr8js';
import { loadIntelHex } from './intelHex';

export const UNO_CLOCK_HZ = 16_000_000;
const FLASH_BYTES = 0x8000;

type PortName = 'B' | 'C' | 'D';

/** Maps an Arduino Uno pin number (0–13, A0–A5 as 14–19) to its ATmega328P port and bit. */
function unoPin(pin: number): { port: PortName; bit: number } {
  if (pin >= 0 && pin <= 7) return { port: 'D', bit: pin };
  if (pin >= 8 && pin <= 13) return { port: 'B', bit: pin - 8 };
  if (pin >= 14 && pin <= 19) return { port: 'C', bit: pin - 14 };
  throw new RangeError(`The Arduino Uno has no pin ${pin}`);
}

/** A simulated Arduino Uno running a compiled program. */
export class Uno {
  readonly cpu: CPU;
  private readonly ports: Record<PortName, AVRIOPort>;

  constructor(hex: string) {
    const flash = new Uint16Array(FLASH_BYTES / 2);
    loadIntelHex(hex, new Uint8Array(flash.buffer));
    this.cpu = new CPU(flash);
    // Peripherals hook into the CPU when constructed. Arduino's millis() and delay() need timer 0.
    new AVRTimer(this.cpu, timer0Config);
    new AVRTimer(this.cpu, timer1Config);
    new AVRTimer(this.cpu, timer2Config);
    this.ports = {
      B: new AVRIOPort(this.cpu, portBConfig),
      C: new AVRIOPort(this.cpu, portCConfig),
      D: new AVRIOPort(this.cpu, portDConfig),
    };
  }

  /** Chip time simulated so far. */
  get timeSeconds(): number {
    return this.cpu.cycles / UNO_CLOCK_HZ;
  }

  /** Simulates the next `seconds` of chip time. */
  run(seconds: number): void {
    const end = this.cpu.cycles + Math.round(seconds * UNO_CLOCK_HZ);
    while (this.cpu.cycles < end) {
      avrInstruction(this.cpu);
      this.cpu.tick();
    }
  }

  /** Whether the program is driving `pin` high. */
  isHigh(pin: number): boolean {
    const { port, bit } = unoPin(pin);
    return this.ports[port].pinState(bit) === PinState.High;
  }
}
