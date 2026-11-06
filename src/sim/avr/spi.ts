import { AVRSPI, type AVRIOPort, type CPU, type SPIConfig } from 'avr8js';

// avr8js's PinOverrideMode, which it doesn't export: what a peripheral does to a pin's output.
type PinOverrideMode = Parameters<AVRIOPort['timerOverridePin']>[1];
const RELEASE = 0 as PinOverrideMode;
const SET = 2 as PinOverrideMode;
const CLEAR = 3 as PinOverrideMode;

// SPCR bits.
const SPE = 1 << 6;
const MSTR = 1 << 4;
const CPOL = 1 << 3;
const CPHA = 1 << 2;

/** The bits of the SPI pins on their port. */
export interface SpiPins {
  sck: number;
  mosi: number;
  miso: number;
}

/**
 * avr8js's SPI controller, with its pins: as a controller (MSTR), it clocks each byte out on SCK and MOSI a bit at a
 * time, at the rate SPCR and SPSR set, reading MISO, as the chip does, so a part wired to them sees the bytes go by.
 * SCK rests at CPOL's level while the controller is on. With CPHA = 0, MOSI has each bit before SCK's leading edge,
 * where MISO is read, and changes at its trailing edge; with CPHA = 1, it changes at the leading edge and MISO is read
 * at the trailing one. The pins only show it while DDRB makes them outputs, as on the chip. A chip that's an SPI device
 * rather than the controller gets 0xFF back for each byte; nothing drives its pins.
 */
export class AvrSpi {
  private readonly cpu: CPU;
  private readonly spi: AVRSPI;
  private readonly port: AVRIOPort;
  private readonly PIN: number;
  private readonly pins: SpiPins;
  private readonly SPCR: number;

  constructor(cpu: CPU, config: SPIConfig, clockHz: number, port: AVRIOPort, PIN: number, pins: SpiPins) {
    this.cpu = cpu;
    this.spi = new AVRSPI(cpu, config, clockHz);
    this.port = port;
    this.PIN = PIN;
    this.pins = pins;
    this.SPCR = config.SPCR;
    const enable = cpu.writeHooks[config.SPCR];
    cpu.writeHooks[config.SPCR] = (value, ...rest) => {
      enable(value, ...rest);
      cpu.data[config.SPCR] = value;
      this.rest();
      return true;
    };
    this.spi.onByte = (byte) => this.transfer(byte);
  }

  private get controller(): boolean {
    const control = this.cpu.data[this.SPCR];
    return (control & SPE) !== 0 && (control & MSTR) !== 0;
  }

  /** SCK rests at CPOL's level while the controller is on; off, the pins go back to PORTB. */
  private rest() {
    if (this.controller) {
      this.drive(this.pins.sck, (this.cpu.data[this.SPCR] & CPOL) !== 0);
    } else {
      this.port.timerOverridePin(this.pins.sck, RELEASE);
      this.port.timerOverridePin(this.pins.mosi, RELEASE);
    }
  }

  private drive(bit: number, high: boolean) {
    this.port.timerOverridePin(bit, high ? SET : CLEAR);
  }

  private transfer(byte: number) {
    const { cpu, spi } = this;
    if (!this.controller) {
      cpu.addClockEvent(() => spi.completeTransfer(0xff), spi.transferCycles);
      return;
    }
    const control = cpu.data[this.SPCR];
    const idle = (control & CPOL) !== 0;
    const changeOnLeading = (control & CPHA) !== 0;
    const lsbFirst = spi.dataOrder === 'lsbFirst';
    const half = spi.clockDivider / 2;
    const bitOf = (n: number) => ((lsbFirst ? byte >> n : byte >> (7 - n)) & 1) === 1;
    let received = 0;
    // Edges 0, 2, … 14 are leading, 1, 3, … 15 trailing; edge 2n and 2n + 1 are bit n's.
    let edge = 0;
    const step = () => {
      const bit = edge >> 1;
      const leading = (edge & 1) === 0;
      this.drive(this.pins.sck, leading !== idle);
      if (leading === changeOnLeading) {
        if (leading) this.drive(this.pins.mosi, bitOf(bit));
        else if (bit < 7) this.drive(this.pins.mosi, bitOf(bit + 1));
      } else {
        const miso = (cpu.data[this.PIN] >> this.pins.miso) & 1;
        received = lsbFirst ? received | (miso << bit) : (received << 1) | miso;
      }
      edge++;
      if (edge < 16) cpu.addClockEvent(step, half);
      else spi.completeTransfer(received);
    };
    if (!changeOnLeading) this.drive(this.pins.mosi, bitOf(0));
    cpu.addClockEvent(step, half);
  }
}
